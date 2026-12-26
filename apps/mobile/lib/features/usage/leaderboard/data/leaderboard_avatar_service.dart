import 'dart:async';
import 'dart:collection';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:crypto/crypto.dart' show sha256;
import 'package:path/path.dart' as path;
import 'package:rcodex_protocol/models/account_profile.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import '../../../../l10n/app_text.dart';

typedef LeaderboardThumbnailEncoder =
    Future<({Uint8List bytes, String contentType})?> Function(
      Uint8List sourceBytes,
    );

typedef LeaderboardAvatarFetcher =
    Future<Uint8List?> Function(AuthConfig config, String avatarHash);

/// 排行榜自定义头像缓存与缩略图同步服务（独立命名空间，不放开任意媒体路径）。
class LeaderboardAvatarService {
  LeaderboardAvatarService({
    GatewayApi? gatewayApi,
    Future<Directory> Function()? cacheDirectoryProvider,
    LeaderboardThumbnailEncoder? thumbnailEncoder,
    this.avatarFetcher,
    this.maxMemoryEntries = 64,
    this.maxDiskFiles = 128,
    this.maxDiskBytes = 4 * 1024 * 1024,
    this.maxConcurrentDownloads = 4,
  }) : _gatewayApi = gatewayApi ?? const GatewayApi(),
       cacheDirectoryProvider =
           cacheDirectoryProvider ?? _defaultCacheDirectoryProvider,
       _thumbnailEncoder = thumbnailEncoder ?? defaultEncode96PngThumbnail;

  static Future<Directory> _defaultCacheDirectoryProvider() async {
    return Directory.systemTemp;
  }

  static const int maxSourceImageBytes = 2 * 1024 * 1024;
  static const int maxThumbnailBytes = 32768;
  static const int maxDecodeEdgePx = 4096;

  final GatewayApi _gatewayApi;
  final Future<Directory> Function()? cacheDirectoryProvider;
  final LeaderboardThumbnailEncoder _thumbnailEncoder;
  final LeaderboardAvatarFetcher? avatarFetcher;
  final int maxMemoryEntries;
  final int maxDiskFiles;
  final int maxDiskBytes;
  final int maxConcurrentDownloads;

  final LinkedHashMap<String, Uint8List> _memory =
      LinkedHashMap<String, Uint8List>();
  final Map<String, Future<Uint8List?>> _inFlight =
      <String, Future<Uint8List?>>{};
  final Queue<Completer<void>> _downloadWaiters = Queue<Completer<void>>();
  int _activeDownloads = 0;

  /// 记录每个身份最后一次已同步成功的 `(avatarVersion, hash)`，避免同图重复上传。
  final Map<String, ({int avatarVersion, String hash})> _lastSyncedByIdentity =
      <String, ({int avatarVersion, String hash})>{};

  Uint8List? peekMemory({String? avatarHash, String? avatarUrl}) {
    final validPath = validateLeaderboardAvatarProxyPath(
      avatarHash: avatarHash,
      avatarUrl: avatarUrl,
    );
    if (validPath == null) return null;
    final hash = avatarHash!.trim();
    final hit = _memory.remove(hash);
    if (hit != null) {
      _memory[hash] = hit;
    }
    return hit;
  }

  /// 按严格代理路径校验加载自定义头像，内存 64 张 + 磁盘 128 张/4 MiB，下载并发 <= 4，同 hash 合并。
  Future<Uint8List?> loadAvatar(
    AuthConfig config, {
    required String? avatarHash,
    required String? avatarUrl,
  }) async {
    if (config.isDemo) return null;
    final validPath = validateLeaderboardAvatarProxyPath(
      avatarHash: avatarHash,
      avatarUrl: avatarUrl,
    );
    if (validPath == null) return null;
    final hash = avatarHash!.trim();

    final memHit = peekMemory(avatarHash: hash, avatarUrl: avatarUrl);
    if (memHit != null) return memHit;

    final existing = _inFlight[hash];
    if (existing != null) return existing;

    final future = _fetchAndCache(config, hash);
    _inFlight[hash] = future;
    try {
      return await future;
    } finally {
      if (identical(_inFlight[hash], future)) {
        _inFlight.remove(hash);
      }
    }
  }

  Future<Uint8List?> _fetchAndCache(AuthConfig config, String hash) async {
    final diskHit = await _readDisk(hash);
    if (diskHit != null) {
      _putMemory(hash, diskHit);
      return diskHit;
    }

    await _acquireDownloadSlot();
    try {
      Uint8List? bytes;
      if (avatarFetcher != null) {
        bytes = await avatarFetcher!(config, hash);
        if (bytes != null &&
            (bytes.length > maxThumbnailBytes ||
                sha256.convert(bytes).toString() != hash)) {
          bytes = null;
        }
      } else {
        final binary = await _gatewayApi.fetchLeaderboardAvatar(config, hash);
        bytes = binary.bytes;
      }
      if (bytes == null || bytes.isEmpty) return null;
      _putMemory(hash, bytes);
      unawaited(_writeDisk(hash, bytes));
      return bytes;
    } catch (_) {
      return null;
    } finally {
      _releaseDownloadSlot();
    }
  }

  /// 账号自定义头像落库后尝试同步 96×96 <=32KiB 去 EXIF 缩略图至榜单。
  /// 每次 await 后核验身份、avatarVersion 与名片代际；失败静默返回 false，不撤销账号保存。
  Future<({bool uploaded, String? avatarHash, String? errorMessage})>
  syncAccountAvatarThumbnail({
    required String identityKey,
    required AuthConfig config,
    required AccountProfileModel profile,
    required Uint8List sourceBytes,
    required bool telemetryEnabled,
    required bool lockedByEnv,
    required bool isPublicOptIn,
    String? currentRemoteAvatarHash,
    required bool Function() isStillCurrent,
  }) async {
    if (config.isDemo) {
      return (uploaded: false, avatarHash: null, errorMessage: null);
    }
    if (profile.avatarMode != AccountAvatarMode.custom ||
        !telemetryEnabled ||
        lockedByEnv ||
        !isPublicOptIn) {
      return (uploaded: false, avatarHash: null, errorMessage: null);
    }
    if (!isSupportedRasterSource(sourceBytes)) {
      return (
        uploaded: false,
        avatarHash: null,
        errorMessage: AppText.current('头像图片超过 2 MiB 或格式不支持'),
      );
    }

    final encoded = await _thumbnailEncoder(sourceBytes);
    if (!isStillCurrent()) {
      return (uploaded: false, avatarHash: null, errorMessage: null);
    }
    if (encoded == null ||
        encoded.bytes.isEmpty ||
        encoded.bytes.length > maxThumbnailBytes) {
      return (
        uploaded: false,
        avatarHash: null,
        errorMessage: AppText.current('头像缩略图超过 32 KiB 上限，请重新选择更简洁的图片'),
      );
    }

    final hash = sha256.convert(encoded.bytes).toString();
    final lastSynced = _lastSyncedByIdentity[identityKey];
    if ((lastSynced != null &&
            lastSynced.avatarVersion == profile.avatarVersion &&
            lastSynced.hash == hash) ||
        (currentRemoteAvatarHash != null && currentRemoteAvatarHash == hash)) {
      return (uploaded: false, avatarHash: hash, errorMessage: null);
    }

    try {
      final result = await _gatewayApi.uploadLeaderboardAvatar(
        config,
        bytes: encoded.bytes,
        contentType: encoded.contentType,
      );
      if (!isStillCurrent()) {
        return (uploaded: false, avatarHash: null, errorMessage: null);
      }
      _lastSyncedByIdentity[identityKey] = (
        avatarVersion: profile.avatarVersion,
        hash: result.avatarHash,
      );
      _putMemory(result.avatarHash, encoded.bytes);
      unawaited(_writeDisk(result.avatarHash, encoded.bytes));
      return (uploaded: true, avatarHash: result.avatarHash, errorMessage: null);
    } catch (error) {
      return (
        uploaded: false,
        avatarHash: null,
        errorMessage: error.toString().replaceFirst('Exception: ', ''),
      );
    }
  }

  /// 登出或切换身份时清空内存缓存并异步清理磁盘命名空间。
  Future<void> clearAll() async {
    _memory.clear();
    _lastSyncedByIdentity.clear();
    final dir = await _resolveNamespaceDir();
    if (dir != null && await dir.exists()) {
      await dir.delete(recursive: true).catchError((_) => dir);
    }
  }

  void clearIdentitySyncState(String identityKey) {
    _lastSyncedByIdentity.remove(identityKey);
  }

  void _putMemory(String hash, Uint8List bytes) {
    _memory.remove(hash);
    _memory[hash] = bytes;
    while (_memory.length > maxMemoryEntries) {
      _memory.remove(_memory.keys.first);
    }
  }

  Future<void> _acquireDownloadSlot() async {
    if (_activeDownloads < maxConcurrentDownloads) {
      _activeDownloads += 1;
      return;
    }
    final waiter = Completer<void>();
    _downloadWaiters.add(waiter);
    await waiter.future;
  }

  void _releaseDownloadSlot() {
    if (_downloadWaiters.isNotEmpty) {
      _downloadWaiters.removeFirst().complete();
      return;
    }
    _activeDownloads = math.max(0, _activeDownloads - 1);
  }

  Future<Directory?> _resolveNamespaceDir() async {
    final provider = cacheDirectoryProvider;
    if (provider == null) return null;
    try {
      final root = await provider();
      return Directory(path.join(root.path, 'leaderboard_avatars'));
    } catch (_) {
      return null;
    }
  }

  Future<Uint8List?> _readDisk(String hash) async {
    final dir = await _resolveNamespaceDir();
    if (dir == null) return null;
    final file = File(path.join(dir.path, '$hash.bin'));
    if (!await file.exists()) return null;
    try {
      final bytes = await file.readAsBytes();
      if (bytes.length > maxThumbnailBytes ||
          sha256.convert(bytes).toString() != hash) {
        await file.delete().catchError((_) => file);
        return null;
      }
      return bytes;
    } catch (_) {
      return null;
    }
  }

  Future<void> _writeDisk(String hash, Uint8List bytes) async {
    final dir = await _resolveNamespaceDir();
    if (dir == null) return;
    try {
      await dir.create(recursive: true);
      final file = File(path.join(dir.path, '$hash.bin'));
      await file.writeAsBytes(bytes, flush: true);
      await _pruneDisk(dir);
    } catch (_) {}
  }

  Future<void> _pruneDisk(Directory dir) async {
    final entries = <({File file, int size, DateTime modified})>[];
    var totalBytes = 0;
    await for (final entity in dir.list()) {
      if (entity is! File) continue;
      final stat = await entity.stat();
      totalBytes += stat.size;
      entries.add((file: entity, size: stat.size, modified: stat.modified));
    }
    if (entries.length <= maxDiskFiles && totalBytes <= maxDiskBytes) return;
    entries.sort((a, b) => a.modified.compareTo(b.modified));
    var count = entries.length;
    for (final entry in entries) {
      if (count <= maxDiskFiles && totalBytes <= maxDiskBytes) break;
      await entry.file.delete().catchError((_) => entry.file);
      count -= 1;
      totalBytes -= entry.size;
    }
  }

  /// 校验源图大小 <= 2 MiB 且魔数属于 PNG / JPEG / WebP。
  static bool isSupportedRasterSource(Uint8List bytes) {
    if (bytes.length < 12 || bytes.length > maxSourceImageBytes) return false;
    final isPng =
        bytes[0] == 0x89 &&
        bytes[1] == 0x50 &&
        bytes[2] == 0x4E &&
        bytes[3] == 0x47 &&
        bytes[4] == 0x0D &&
        bytes[5] == 0x0A &&
        bytes[6] == 0x1A &&
        bytes[7] == 0x0A;
    final isJpeg = bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF;
    final isWebp =
        bytes[0] == 0x52 &&
        bytes[1] == 0x49 &&
        bytes[2] == 0x46 &&
        bytes[3] == 0x46 &&
        bytes[8] == 0x57 &&
        bytes[9] == 0x45 &&
        bytes[10] == 0x42 &&
        bytes[11] == 0x50;
    return isPng || isJpeg || isWebp;
  }

  /// 使用 dart:ui 先读元数据拦截超分辨率图，再居中正方形裁切重绘为 96×96 无 EXIF PNG（超 32 KiB 降级 64×64）。
  static Future<({Uint8List bytes, String contentType})?>
  defaultEncode96PngThumbnail(Uint8List sourceBytes) async {
    if (!isSupportedRasterSource(sourceBytes)) return null;
    ui.ImmutableBuffer? buffer;
    ui.ImageDescriptor? descriptor;
    ui.Codec? codec;
    ui.Image? decoded;
    try {
      buffer = await ui.ImmutableBuffer.fromUint8List(sourceBytes);
      descriptor = await ui.ImageDescriptor.encoded(buffer);
      if (descriptor.width <= 0 ||
          descriptor.height <= 0 ||
          descriptor.width > maxDecodeEdgePx ||
          descriptor.height > maxDecodeEdgePx) {
        return null;
      }
      codec = await descriptor.instantiateCodec();
      final frame = await codec.getNextFrame();
      decoded = frame.image;

      final srcEdge = math.min(decoded.width, decoded.height).toDouble();
      final srcLeft = (decoded.width - srcEdge) / 2;
      final srcTop = (decoded.height - srcEdge) / 2;
      final srcRect = ui.Rect.fromLTWH(srcLeft, srcTop, srcEdge, srcEdge);

      for (final targetEdge in const <int>[96, 64]) {
        final recorder = ui.PictureRecorder();
        final canvas = ui.Canvas(recorder);
        canvas.drawImageRect(
          decoded,
          srcRect,
          ui.Rect.fromLTWH(0, 0, targetEdge.toDouble(), targetEdge.toDouble()),
          ui.Paint()..filterQuality = ui.FilterQuality.medium,
        );
        final picture = recorder.endRecording();
        final resized = await picture.toImage(targetEdge, targetEdge);
        picture.dispose();
        final byteData = await resized.toByteData(
          format: ui.ImageByteFormat.png,
        );
        resized.dispose();
        if (byteData != null) {
          final pngBytes = byteData.buffer.asUint8List();
          if (pngBytes.isNotEmpty && pngBytes.length <= maxThumbnailBytes) {
            return (bytes: pngBytes, contentType: 'image/png');
          }
        }
      }
      return null;
    } catch (_) {
      return null;
    } finally {
      decoded?.dispose();
      codec?.dispose();
      descriptor?.dispose();
      buffer?.dispose();
    }
  }
}
