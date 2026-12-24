part of '../chat_image_loader.dart';

Future<_LoadedChatImageResult?> _loadChatImage(
  Object key,
  ChatImageSourceModel source,
  GeneratedImageCacheService cacheService, {
  bool refresh = false,
  void Function(ResolvedChatImage updated)? onRevalidated,
}) async {
  final generation = cacheService.generation;
  final suggestedFileName = _suggestedChatImageFileName(source);
  final directBytes = source.bytes;
  if (directBytes != null && directBytes.isNotEmpty) {
    if (source.cacheEligible) {
      await _persistDirectChatImage(
        source,
        cacheService,
        directBytes,
        generation,
      );
    }
    return _LoadedChatImageResult(
      image: ResolvedChatImage(
        provider: MemoryImage(directBytes),
        saveSource: ChatImageSaveSource.bytes(
          bytes: directBytes,
          mimeType: source.mimeType ?? 'image/png',
          suggestedFileName: suggestedFileName,
        ),
      ),
      sha256: source.sha256,
    );
  }

  if (source.cacheEligible && !refresh) {
    try {
      final cached = await cacheService.find(
        namespaceId: source.namespaceId!,
        sessionId: source.sessionId!,
        sha256Value: source.sha256!,
        mimeType: source.mimeType ?? 'image/png',
      );
      if (cached != null) {
        return _LoadedChatImageResult(
          image: ResolvedChatImage(
            provider: FileImage(cached),
            saveSource: ChatImageSaveSource.file(
              file: cached,
              mimeType: source.mimeType ?? 'image/png',
              suggestedFileName: suggestedFileName,
            ),
          ),
          sha256: source.sha256,
        );
      }
    } catch (_) {
      // 缓存不可用时继续尝试 Gateway 图片代理。
    }
  }

  if (!source.cacheEligible && !refresh) {
    try {
      final cached = await findChatImageOnDisk(source, cacheService);
      if (cached != null) {
        final resolved = ResolvedChatImage(
          provider: FileImage(cached.file),
          saveSource: ChatImageSaveSource.file(
            file: cached.file,
            mimeType: cached.mimeType,
            suggestedFileName: suggestedFileName,
          ),
        );
        // 可变工作区/群文件图片先秒出本地缓存，再在后台走 ETag / 304 弱校验。
        if (source.revalidateWithEtag && source.uri != null) {
          unawaited(
            _revalidateCachedImage(
              key,
              source,
              cacheService,
              cachedEtag: cached.etag,
              generation: generation,
              onRevalidated: onRevalidated,
            ),
          );
        }
        return _LoadedChatImageResult(image: resolved, etag: cached.etag);
      }
    } catch (_) {
      /* 磁盘不可用时仍可联网预览。 */
    }
  }

  final downloaded = await _downloadImageFromNetwork(source);
  if (downloaded == null) return null;

  final computedSha = crypto.sha256.convert(downloaded.bytes).toString();
  if (source.groupImageFallback != null &&
      source.sha256 != null &&
      source.sha256 != computedSha) {
    return null;
  }
  return _buildAndPersistDownloadedImage(
    source,
    cacheService,
    bytes: downloaded.bytes,
    computedSha: computedSha,
    mimeType: downloaded.mimeType,
    etag: downloaded.etag,
    suggestedFileName: suggestedFileName,
    generation: generation,
  );
}
