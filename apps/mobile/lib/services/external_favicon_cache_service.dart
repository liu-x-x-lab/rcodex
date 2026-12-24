import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as path;

typedef FaviconCacheRootProvider = Future<Directory> Function();
typedef FaviconBytesFetcher = Future<Uint8List?> Function(Uri uri);

/// 外部链接站点 Favicon 内存 + 磁盘缓存服务（60 天 / 16 MB / 512 图标）。
class ExternalFaviconCacheService {
  ExternalFaviconCacheService({
    FaviconCacheRootProvider? rootDirectoryProvider,
    DateTime Function()? clock,
    this.fetcher,
    this.maxMemoryEntries = defaultMaxMemoryEntries,
    this.maxMemoryBytes = defaultMaxMemoryBytes,
    this.maxDiskBytes = defaultMaxDiskBytes,
    this.maxDiskFiles = defaultMaxDiskFiles,
    this.maxAge = defaultMaxAge,
    this.failureCooldown = defaultFailureCooldown,
  }) : _rootDirectoryProvider =
           rootDirectoryProvider ?? _defaultRootDirectoryProvider,
       _clock = clock ?? DateTime.now;

  static const int defaultMaxMemoryEntries = 128;
  static const int defaultMaxMemoryBytes = 4 * 1024 * 1024;
  static const int defaultMaxDiskBytes = 16 * 1024 * 1024;
  static const int defaultMaxDiskFiles = 512;
  static const int maxSingleFaviconBytes = 512 * 1024;
  static const Duration defaultMaxAge = Duration(days: 60);
  static const Duration defaultFailureCooldown = Duration(minutes: 10);
  static const String _cacheDirectoryName = 'external-favicons-v1';

  final FaviconCacheRootProvider _rootDirectoryProvider;
  final DateTime Function() _clock;
  final FaviconBytesFetcher? fetcher;
  final int maxMemoryEntries;
  final int maxMemoryBytes;
  final int maxDiskBytes;
  final int maxDiskFiles;
  final Duration maxAge;
  final Duration failureCooldown;

  final Map<String, Uint8List> _memory = <String, Uint8List>{};
  int _memoryBytes = 0;
  final Map<String, Future<Uint8List?>> _inFlight =
      <String, Future<Uint8List?>>{};
  final Map<String, DateTime> _failedAt = <String, DateTime>{};
  Future<void> _diskMutation = Future<void>.value();
  DateTime? _lastPrunedAt;

  static Future<Directory> _defaultRootDirectoryProvider() async {
    return Directory.systemTemp;
  }

  Uint8List? peekMemoryBytes(Uri uri) {
    final key = _cacheKey(uri);
    final hit = _memory.remove(key);
    if (hit == null) return null;
    _memory[key] = hit;
    return hit;
  }

  Future<Uint8List?> loadFaviconBytes(Uri uri) {
    final key = _cacheKey(uri);
    final memoryHit = peekMemoryBytes(uri);
    if (memoryHit != null) {
      return Future<Uint8List?>.value(memoryHit);
    }

    final existing = _inFlight[key];
    if (existing != null) return existing;

    late final Future<Uint8List?> request;
    request = _loadInternal(uri, key).whenComplete(() {
      if (identical(_inFlight[key], request)) {
        _inFlight.remove(key);
      }
    });
    _inFlight[key] = request;
    return request;
  }

  Future<Uint8List?> _loadInternal(Uri uri, String key) async {
    final diskHit = await _readDisk(key);
    if (diskHit != null) {
      _putMemory(key, diskHit);
      return diskHit;
    }

    final failedAt = _failedAt[key];
    if (failedAt != null && _clock().difference(failedAt) < failureCooldown) {
      return null;
    }

    final downloaded = await _fetchBytes(uri);
    if (downloaded == null ||
        downloaded.isEmpty ||
        downloaded.length > maxSingleFaviconBytes) {
      _failedAt[key] = _clock();
      return null;
    }

    _failedAt.remove(key);
    _putMemory(key, downloaded);
    await _writeDisk(key, downloaded);
    return downloaded;
  }

  Future<Uint8List?> _fetchBytes(Uri uri) async {
    if (fetcher != null) {
      try {
        return await fetcher!(uri);
      } catch (_) {
        return null;
      }
    }
    final client = http.Client();
    final timer = Timer(const Duration(seconds: 6), client.close);
    try {
      final response = await client
          .get(uri)
          .timeout(const Duration(seconds: 6));
      if (response.statusCode < 200 || response.statusCode >= 300) {
        return null;
      }
      final bytes = response.bodyBytes;
      if (bytes.isEmpty || bytes.length > maxSingleFaviconBytes) {
        return null;
      }
      return bytes;
    } catch (_) {
      return null;
    } finally {
      timer.cancel();
      client.close();
    }
  }

  void _putMemory(String key, Uint8List bytes) {
    if (bytes.isEmpty || bytes.length > maxMemoryBytes) return;
    final previous = _memory.remove(key);
    if (previous != null) {
      _memoryBytes -= previous.length;
    }
    _memory[key] = bytes;
    _memoryBytes += bytes.length;
    while (_memory.length > maxMemoryEntries || _memoryBytes > maxMemoryBytes) {
      final oldestKey = _memory.keys.first;
      final removed = _memory.remove(oldestKey);
      if (removed != null) {
        _memoryBytes -= removed.length;
      }
    }
  }

  String _cacheKey(Uri uri) =>
      sha256.convert(utf8.encode(uri.toString())).toString().substring(0, 32);

  Future<Directory> _cacheDir() async {
    final root = await _rootDirectoryProvider();
    return Directory(path.join(root.path, _cacheDirectoryName));
  }

  Future<File> _diskFile(String key) async {
    final dir = await _cacheDir();
    return File(path.join(dir.path, '$key.ico'));
  }

  Future<T> _serializeDisk<T>(Future<T> Function() action) {
    final next = _diskMutation.then((_) => action());
    _diskMutation = next.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return next;
  }

  Future<Uint8List?> _readDisk(String key) async {
    try {
      await _diskMutation;
      final file = await _diskFile(key);
      if (!await file.exists()) return null;
      final stat = await file.stat();
      final now = _clock();
      if (stat.size <= 0 ||
          stat.size > maxSingleFaviconBytes ||
          now.difference(stat.modified) > maxAge) {
        await _deleteIfExists(file);
        return null;
      }
      final bytes = await file.readAsBytes();
      if (bytes.isEmpty || bytes.length > maxSingleFaviconBytes) {
        await _deleteIfExists(file);
        return null;
      }
      if (now.difference(stat.modified) > const Duration(days: 1)) {
        unawaited(file.setLastModified(now).catchError((_) => file));
      }
      return bytes;
    } catch (_) {
      return null;
    }
  }

  Future<void> _writeDisk(String key, Uint8List bytes) {
    return _serializeDisk(() async {
      try {
        final file = await _diskFile(key);
        await file.parent.create(recursive: true);
        final tmp = File(
          '${file.path}.$pid-${_clock().microsecondsSinceEpoch}.tmp',
        );
        try {
          await tmp.writeAsBytes(bytes, flush: true);
          await tmp.rename(file.path);
        } finally {
          await _deleteIfExists(tmp);
        }
        await _pruneDiskIfNeeded(file.parent);
      } catch (_) {}
    });
  }

  Future<void> _pruneDiskIfNeeded(Directory dir) async {
    final now = _clock();
    if (_lastPrunedAt != null &&
        now.difference(_lastPrunedAt!) < const Duration(minutes: 5)) {
      return;
    }
    _lastPrunedAt = now;
    if (!await dir.exists()) return;

    final entries = <({File file, int size, DateTime modified})>[];
    var totalBytes = 0;
    await for (final entity in dir.list(followLinks: false)) {
      if (entity is! File) continue;
      if (entity.path.endsWith('.tmp')) {
        await _deleteIfExists(entity);
        continue;
      }
      try {
        final stat = await entity.stat();
        if (stat.size <= 0 || now.difference(stat.modified) > maxAge) {
          await _deleteIfExists(entity);
          continue;
        }
        entries.add((file: entity, size: stat.size, modified: stat.modified));
        totalBytes += stat.size;
      } catch (_) {}
    }

    if (entries.length <= maxDiskFiles && totalBytes <= maxDiskBytes) {
      return;
    }
    entries.sort((a, b) => a.modified.compareTo(b.modified));
    var count = entries.length;
    for (final entry in entries) {
      if (count <= maxDiskFiles && totalBytes <= maxDiskBytes) break;
      await _deleteIfExists(entry.file);
      count -= 1;
      totalBytes -= entry.size;
    }
  }

  Future<({int bytes, int fileCount})> getUsage() async {
    await _diskMutation;
    final dir = await _cacheDir();
    if (!await dir.exists()) return (bytes: 0, fileCount: 0);
    var totalBytes = 0;
    var count = 0;
    await for (final entity in dir.list(followLinks: false)) {
      if (entity is! File || entity.path.endsWith('.tmp')) continue;
      try {
        final stat = await entity.stat();
        totalBytes += stat.size;
        count += 1;
      } catch (_) {}
    }
    return (bytes: totalBytes, fileCount: count);
  }

  Future<void> clearAll() async {
    resetMemoryCache();
    await _serializeDisk(() async {
      final dir = await _cacheDir();
      if (await dir.exists()) {
        await dir.delete(recursive: true);
      }
      _lastPrunedAt = null;
    });
  }

  @visibleForTesting
  void resetMemoryCache() {
    _memory.clear();
    _memoryBytes = 0;
    _inFlight.clear();
    _failedAt.clear();
  }

  static Future<void> _deleteIfExists(File file) async {
    try {
      if (await file.exists()) {
        await file.delete();
      }
    } catch (_) {}
  }
}
