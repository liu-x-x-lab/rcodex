import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as path;

typedef CacheRootDirectoryProvider = Future<Directory> Function();

class GeneratedImageCacheUsage {
  const GeneratedImageCacheUsage({
    required this.bytes,
    required this.fileCount,
  });

  final int bytes;
  final int fileCount;
}

class GeneratedImageCacheService {
  GeneratedImageCacheService({
    CacheRootDirectoryProvider? rootDirectoryProvider,
    this.maxBytes = defaultMaxBytes,
    this.maxAge = defaultMaxAge,
    this.maxFiles = defaultMaxFiles,
    DateTime Function()? clock,
  }) : _rootDirectoryProvider =
           rootDirectoryProvider ?? _defaultRootDirectoryProvider,
       _clock = clock ?? DateTime.now;

  static const int defaultMaxBytes = 512 * 1024 * 1024;
  static const int defaultMaxFiles = 2048;
  static const Duration defaultMaxAge = Duration(days: 60);
  static const String _cacheVersionDirectory = 'generated-images-v1';

  final CacheRootDirectoryProvider _rootDirectoryProvider;
  final DateTime Function() _clock;
  final int maxBytes;
  final int maxFiles;
  final Duration maxAge;
  int _generation = 0;
  int get generation => _generation;
  int _pendingBytes = 0;
  int _pendingFiles = 0;
  DateTime? _lastPruned;
  int _knownBytes = 0, _knownFiles = 0;
  Future<void> _mutation = Future.value();

  // 清理与落盘串行，清理期间到达的旧下载不能重新创建缓存。
  Future<T> _serialize<T>(Future<T> Function() action) {
    final next = _mutation.then((_) => action());
    _mutation = next.then<void>((_) {}, onError: (Object _, StackTrace _) {});
    return next;
  }

  void _checkGeneration(int expected) {
    if (expected != generation) throw StateError('图片缓存已清理');
  }

  /// 来源索引与图片目录放在同一私有缓存空间，清理空间时一并删除。
  Future<File> metadataFile({
    required String namespaceId,
    required String sessionId,
    required String key,
  }) async {
    final root = await _cacheRoot();
    return File(
      path.join(
        root.path,
        _stableSegment(namespaceId),
        _stableSegment(sessionId),
        '.metadata',
        '${_stableSegment(key)}.json',
      ),
    );
  }

  Future<Map<String, dynamic>?> readMetadata({
    required String namespaceId,
    required String sessionId,
    required String key,
    int maxBytes = 4096,
  }) async {
    try {
      // 离开页面后立即重开也需等候上一页面已排队的目录落盘。
      await _mutation;
      final file = await metadataFile(
        namespaceId: namespaceId,
        sessionId: sessionId,
        key: key,
      );
      if (!await file.exists() || await file.length() > maxBytes) return null;
      final bytes = BytesBuilder(copy: false);
      await for (final chunk in file.openRead(0, maxBytes + 1)) {
        bytes.add(chunk);
      }
      if (bytes.length > maxBytes) return null;
      return (jsonDecode(utf8.decode(bytes.takeBytes())) as Map)
          .cast<String, dynamic>();
    } catch (_) {
      return null;
    }
  }

  Future<void> writeMetadata({
    required String namespaceId,
    required String sessionId,
    required String key,
    required Map<String, dynamic> value,
    int? expectedGeneration,
  }) {
    final expected = expectedGeneration ?? generation;
    return _serialize(() async {
      _checkGeneration(expected);
      final file = await metadataFile(
        namespaceId: namespaceId,
        sessionId: sessionId,
        key: key,
      );
      await file.parent.create(recursive: true);
      final temporary = File(
        '${file.path}.$pid-${DateTime.now().microsecondsSinceEpoch}.tmp',
      );
      try {
        await temporary.writeAsString(jsonEncode(value), flush: true);
        _checkGeneration(expected);
        await temporary.rename(file.path);
      } finally {
        await _deleteIfExists(temporary);
      }
    });
  }

  static Future<Directory> _defaultRootDirectoryProvider() async {
    // Android/iOS 的 systemTemp 位于应用私有缓存区域，系统可在空间不足时安全回收。
    return Directory.systemTemp;
  }

  Future<File?> find({
    required String namespaceId,
    required String sessionId,
    required String sha256Value,
    required String mimeType,
  }) async {
    final normalizedHash = _normalizeSha256(sha256Value);
    if (normalizedHash == null) {
      return null;
    }

    final file = await _cacheFile(
      namespaceId: namespaceId,
      sessionId: sessionId,
      sha256Value: normalizedHash,
      mimeType: mimeType,
    );
    if (!await file.exists()) {
      return null;
    }

    try {
      if ((await sha256.bind(file.openRead()).first).toString() !=
          normalizedHash) {
        await file.delete();
        return null;
      }
      await file.setLastModified(_clock());
      return file;
    } catch (_) {
      await _deleteIfExists(file);
      return null;
    }
  }

  Future<File> putBytes({
    required String namespaceId,
    required String sessionId,
    required String sha256Value,
    required String mimeType,
    required List<int> bytes,
    bool pruneAfterWrite = true,
    int? expectedGeneration,
  }) {
    final expected = expectedGeneration ?? generation;
    return _serialize(() async {
      _checkGeneration(expected);
      final normalizedHash = _normalizeSha256(sha256Value);
      if (normalizedHash == null ||
          sha256.convert(bytes).toString() != normalizedHash) {
        throw const FormatException('生成图片缓存 SHA256 校验失败');
      }

      final file = await _cacheFile(
        namespaceId: namespaceId,
        sessionId: sessionId,
        sha256Value: normalizedHash,
        mimeType: mimeType,
      );
      await file.parent.create(recursive: true);
      // 显式重试会跳过 find；旧文件存在不代表内容完整，必须校验后才复用。
      // 校验和替换均在写入队列内，避免新下载再次返回同一路径的损坏文件。
      var reusable = false;
      if (await file.exists()) {
        try {
          reusable =
              (await sha256.bind(file.openRead()).first).toString() ==
              normalizedHash;
        } catch (_) {
          // 无法读取的缓存也由本次完整下载替换。
        }
      }
      if (!reusable) {
        final temporaryFile = File(
          '${file.path}.$pid-${_clock().microsecondsSinceEpoch}.tmp',
        );
        try {
          await temporaryFile.writeAsBytes(bytes, flush: true);
          _checkGeneration(expected);
          await temporaryFile.rename(file.path);
        } finally {
          await _deleteIfExists(temporaryFile);
        }
      }
      await file.setLastModified(_clock());

      _pendingBytes += bytes.length;
      _pendingFiles++;
      if (pruneAfterWrite &&
          (_lastPruned == null ||
              _pendingBytes >= min(maxBytes, 8 * 1024 * 1024) ||
              _pendingFiles >= min(maxFiles, 16) ||
              _knownBytes + _pendingBytes > maxBytes ||
              _knownFiles + _pendingFiles > maxFiles ||
              _clock().difference(_lastPruned!) > const Duration(minutes: 1))) {
        await _prune();
      }
      _checkGeneration(expected);
      return file;
    });
  }

  Future<void> clearNamespace(String namespaceId) {
    _generation++;
    return _serialize(() async {
      final root = await _cacheRoot();
      final directory = Directory(
        path.join(root.path, _stableSegment(namespaceId)),
      );
      if (await directory.exists()) {
        await directory.delete(recursive: true);
      }
      _lastPruned = null;
    });
  }

  Future<void> clearAll() {
    _generation++;
    return _serialize(() async {
      final root = await _cacheRoot();
      if (await root.exists()) {
        await root.delete(recursive: true);
      }
      _lastPruned = null;
    });
  }

  Future<GeneratedImageCacheUsage> getUsage({String? namespaceId}) async {
    final root = await _cacheRoot();
    final target = namespaceId == null
        ? root
        : Directory(path.join(root.path, _stableSegment(namespaceId)));
    if (!await target.exists()) {
      return const GeneratedImageCacheUsage(bytes: 0, fileCount: 0);
    }

    var bytes = 0;
    var fileCount = 0;
    await for (final entity in target.list(
      recursive: true,
      followLinks: false,
    )) {
      if (entity is! File ||
          entity.path.endsWith('.tmp') ||
          entity.path.endsWith('.json')) {
        continue;
      }
      try {
        final stat = await entity.stat();
        bytes += stat.size;
        fileCount += 1;
      } catch (_) {
        // 系统可能同时回收缓存文件，统计时跳过已消失的单个文件即可。
      }
    }
    return GeneratedImageCacheUsage(bytes: bytes, fileCount: fileCount);
  }

  Future<void> prune() => _serialize(_prune);

  Future<void> _prune() async {
    _lastPruned = _clock();
    _pendingBytes = 0;
    _pendingFiles = 0;
    final root = await _cacheRoot();
    if (!await root.exists()) {
      _knownBytes = _knownFiles = 0;
      return;
    }

    final now = _clock();
    final files = <_CacheFileEntry>[];
    final metadata = <_CacheFileEntry>[];
    await for (final entity in root.list(recursive: true, followLinks: false)) {
      if (entity is! File || entity.path.endsWith('.tmp')) {
        continue;
      }
      try {
        final stat = await entity.stat();
        if (now.difference(stat.modified) > maxAge) {
          await entity.delete();
          continue;
        }
        if (entity.path.endsWith('.json')) {
          metadata.add(
            _CacheFileEntry(
              file: entity,
              size: stat.size,
              lastUsedAt: stat.modified,
            ),
          );
          continue;
        }
        files.add(
          _CacheFileEntry(
            file: entity,
            size: stat.size,
            lastUsedAt: stat.modified,
          ),
        );
      } catch (_) {
        // 单个缓存文件损坏或被系统同时清理时，继续处理其它文件。
      }
    }

    files.sort((left, right) => left.lastUsedAt.compareTo(right.lastUsedAt));
    var totalBytes = files.fold<int>(0, (sum, entry) => sum + entry.size);
    var remainingFiles = files.length;
    for (final entry in files) {
      if (totalBytes <= max(0, maxBytes) &&
          remainingFiles <= max(0, maxFiles)) {
        break;
      }
      try {
        await entry.file.delete();
        totalBytes -= entry.size;
        remainingFiles -= 1;
      } catch (_) {
        // 缓存清理失败不影响聊天主流程，后续清理周期会再次处理。
      }
    }
    _knownBytes = totalBytes;
    _knownFiles = remainingFiles;

    // 索引也有界，避免大量已淘汰图片留下永久元数据；不会计入图片数量。
    metadata.sort((a, b) => b.lastUsedAt.compareTo(a.lastUsedAt));
    for (final entry in metadata.skip(maxFiles * 2 + 16)) {
      await _deleteIfExists(entry.file);
    }
  }

  Future<File> _cacheFile({
    required String namespaceId,
    required String sessionId,
    required String sha256Value,
    required String mimeType,
  }) async {
    final root = await _cacheRoot();
    return File(
      path.join(
        root.path,
        _stableSegment(namespaceId),
        _stableSegment(sessionId),
        '$sha256Value${_extensionForMimeType(mimeType)}',
      ),
    );
  }

  Future<Directory> _cacheRoot() async {
    final base = await _rootDirectoryProvider();
    return Directory(path.join(base.path, _cacheVersionDirectory));
  }

  String _stableSegment(String value) {
    return sha256.convert(utf8.encode(value.trim())).toString();
  }

  String? _normalizeSha256(String value) {
    final normalized = value.trim().toLowerCase();
    return RegExp(r'^[a-f0-9]{64}$').hasMatch(normalized) ? normalized : null;
  }

  String _extensionForMimeType(String mimeType) {
    return switch (mimeType.toLowerCase()) {
      'image/jpeg' || 'image/jpg' => '.jpg',
      'image/gif' => '.gif',
      'image/webp' => '.webp',
      _ => '.png',
    };
  }

  Future<void> _deleteIfExists(File file) async {
    try {
      if (await file.exists()) {
        await file.delete();
      }
    } catch (_) {
      // 临时文件清理失败由操作系统缓存回收兜底。
    }
  }
}

class _CacheFileEntry {
  const _CacheFileEntry({
    required this.file,
    required this.size,
    required this.lastUsedAt,
  });

  final File file;
  final int size;
  final DateTime lastUsedAt;
}
