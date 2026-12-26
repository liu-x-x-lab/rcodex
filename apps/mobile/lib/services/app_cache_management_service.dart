import 'inline_image_loader.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../di/service_registry.dart';
import '../features/usage/leaderboard/data/leaderboard_avatar_service.dart';
import '../models/app_cache_usage.dart';
import 'attachment_file_cache_service.dart';
import 'bot_avatar_cache_service.dart';
import 'external_favicon_cache_service.dart';
import 'generated_image_cache_service.dart';

abstract interface class AppCacheManagement {
  Future<AppCacheUsage> loadUsage({required String namespaceId});

  Future<void> clearNamespace(String namespaceId);

  Future<void> clearAll();
}

class AppCacheClearException implements Exception {
  const AppCacheClearException();
}

class AppCacheManagementService implements AppCacheManagement {
  AppCacheManagementService({
    GeneratedImageCacheService? imageCache,
    AttachmentFileCacheService? attachmentCache,
    BotAvatarCacheService? avatarCache,
    ExternalFaviconCacheService? faviconCache,
    LeaderboardAvatarService? leaderboardAvatarCache,
    Future<SharedPreferences> Function()? preferencesProvider,
    DateTime Function()? clock,
  }) : _imageCache = imageCache ?? ServiceRegistry.generatedImageCache,
       _attachmentCache =
           attachmentCache ?? ServiceRegistry.attachmentFileCache,
       _avatarCache = avatarCache ?? ServiceRegistry.botAvatarCache,
       _faviconCache = faviconCache ?? ServiceRegistry.externalFaviconCache,
       _leaderboardAvatarCache =
           leaderboardAvatarCache ?? ServiceRegistry.leaderboardAvatarService,
       _preferencesProvider =
           preferencesProvider ?? SharedPreferences.getInstance,
       _clock = clock ?? DateTime.now;

  static const String _lastClearedAtKey = 'app_cache_last_cleared_at_v1';

  final AttachmentFileCacheService _attachmentCache;
  final GeneratedImageCacheService _imageCache;
  final BotAvatarCacheService _avatarCache;
  final ExternalFaviconCacheService _faviconCache;
  final LeaderboardAvatarService _leaderboardAvatarCache;
  final Future<SharedPreferences> Function() _preferencesProvider;
  final DateTime Function() _clock;

  @override
  Future<AppCacheUsage> loadUsage({required String namespaceId}) async {
    final results = await Future.wait<Object?>([
      _imageCache.getUsage(),
      _imageCache.getUsage(namespaceId: namespaceId),
      _avatarCache.getUsage(),
      _faviconCache.getUsage(),
      _loadLastClearedAt(),
      _attachmentCache.getUsage(),
      _attachmentCache.getUsage(namespaceId: namespaceId),
      InlineImageLoader.cache.getUsage(),
      InlineImageLoader.cache.getUsage(namespaceId: namespaceId),
    ]);
    final thumbs = results[7] as GeneratedImageCacheUsage;
    final currentThumbs = results[8] as GeneratedImageCacheUsage;
    final images = results[0] as GeneratedImageCacheUsage;
    final namespaceImages = results[1] as GeneratedImageCacheUsage;
    final avatars = results[2] as ({int bytes, int fileCount});
    final favicons = results[3] as ({int bytes, int fileCount});
    final files = results[5] as AttachmentFileCacheUsage;
    final current = results[6] as AttachmentFileCacheUsage;
    return AppCacheUsage(
      attachmentBytes: files.bytes,
      attachmentFileCount: files.fileCount,
      currentNamespaceAttachmentBytes: current.bytes,
      currentNamespaceAttachmentFileCount: current.fileCount,
      imageBytes: images.bytes + thumbs.bytes,
      imageFileCount: images.fileCount + thumbs.fileCount,
      currentNamespaceImageBytes: namespaceImages.bytes + currentThumbs.bytes,
      currentNamespaceImageFileCount: namespaceImages.fileCount + currentThumbs.fileCount,
      lastClearedAt: results[4] as DateTime?,
      avatarBytes: avatars.bytes,
      avatarFileCount: avatars.fileCount,
      faviconBytes: favicons.bytes,
      faviconFileCount: favicons.fileCount,
    );
  }

  @override
  Future<void> clearNamespace(String namespaceId) async {
    await _clearWithTimestamp(() async {
      await Future.wait([
        _imageCache.clearNamespace(namespaceId),
        InlineImageLoader.cache.clearNamespace(namespaceId),
        _attachmentCache.clearNamespace(namespaceId),
      ]);
    });
  }

  @override
  Future<void> clearAll() async {
    await _clearWithTimestamp(() async {
      await Future.wait([
        _imageCache.clearAll(),
        InlineImageLoader.cache.clearAll(),
        _attachmentCache.clearAll(),
        _avatarCache.clearAll(),
        _faviconCache.clearAll(),
        _leaderboardAvatarCache.clearAll(),
      ]);
    });
  }

  Future<void> _clearWithTimestamp(Future<void> Function() clearAction) async {
    var failed = false;
    try {
      await clearAction();
    } catch (_) {
      failed = true;
    }
    if (failed) {
      throw const AppCacheClearException();
    }
    final preferences = await _preferencesProvider();
    await preferences.setString(
      _lastClearedAtKey,
      _clock().toUtc().toIso8601String(),
    );
  }

  Future<DateTime?> _loadLastClearedAt() async {
    final preferences = await _preferencesProvider();
    return DateTime.tryParse(preferences.getString(_lastClearedAtKey) ?? '');
  }
}
