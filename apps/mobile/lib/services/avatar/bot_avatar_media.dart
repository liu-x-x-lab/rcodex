part of '../bot_avatar_cache_service.dart';

extension on BotAvatarCacheService {
  Future<Uint8List?> _loadMediaInternal(
    AuthConfig? config,
    String normalizedPath, {
    GatewayApi? gatewayApi,
    required bool forceRefresh,
  }) async {
    if (!forceRefresh) {
      final diskHit = await _readDiskMedia(normalizedPath);
      if (diskHit != null) {
        _putMemoryMedia(normalizedPath, diskHit);
        return diskHit;
      }
    }

    if (config == null) return null;

    Uint8List? downloaded;
    try {
      final api = gatewayApi ?? _gatewayApi;
      downloaded = await (mediaFetcher != null
          ? mediaFetcher!(config, normalizedPath)
          : api.fetchTaskBotAvatarMediaBytes(config, normalizedPath));
    } catch (_) {
      return null;
    }

    if (downloaded == null ||
        downloaded.isEmpty ||
        downloaded.length > BotAvatarCacheService.maxSingleAvatarBytes) {
      return null;
    }

    _putMemoryMedia(normalizedPath, downloaded);
    await _writeDiskMedia(normalizedPath, downloaded);
    return downloaded;
  }

  void _putMemoryMedia(String normalizedPath, Uint8List bytes) {
    if (bytes.isEmpty || bytes.length > maxMemoryBytes) return;
    final previous = _memoryMedia.remove(normalizedPath);
    if (previous != null) {
      _memoryBytes -= previous.length;
    }
    _memoryMedia[normalizedPath] = bytes;
    _memoryBytes += bytes.length;
    while (_memoryMedia.length > maxMemoryEntries ||
        _memoryBytes > maxMemoryBytes) {
      final oldestKey = _memoryMedia.keys.first;
      final removed = _memoryMedia.remove(oldestKey);
      if (removed != null) {
        _memoryBytes -= removed.length;
      }
    }
  }
}
