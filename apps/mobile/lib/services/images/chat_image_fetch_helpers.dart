part of '../chat_image_loader.dart';

class ResolvedChatImage {
  const ResolvedChatImage({required this.provider, required this.saveSource});

  final ImageProvider provider;
  final ChatImageSaveSource saveSource;
}

class _LoadedChatImageResult {
  const _LoadedChatImageResult({
    required this.image,
    this.etag,
    this.sha256,
    this.fromNetwork = false,
  });

  final ResolvedChatImage image;
  final String? etag;
  final String? sha256;
  final bool fromNetwork;
}

String _suggestedChatImageFileName(ChatImageSourceModel source) {
  final hash = source.sha256?.trim() ?? '';
  if (hash.length >= 12) {
    return 'rCodex-${hash.substring(0, 12)}';
  }
  final label = source.displayLabel.trim();
  return label.isEmpty ? 'rCodex-image' : label;
}

String _chatImageMimeType(
  ChatImageSourceModel source,
  http.BaseResponse response,
) {
  final value = source.mimeType ?? response.headers['content-type'];
  final normalized = value?.split(';').first.trim().toLowerCase() ?? '';
  return normalized.startsWith('image/') ? normalized : 'image/png';
}

Future<void> _persistDirectChatImage(
  ChatImageSourceModel source,
  GeneratedImageCacheService cacheService,
  List<int> bytes,
  int generation,
) async {
  if (bytes.length > maxChatImageDiskCacheBytes) return;
  try {
    await cacheService.putBytes(
      namespaceId: source.namespaceId!,
      sessionId: source.sessionId!,
      sha256Value: source.sha256!,
      mimeType: source.mimeType ?? 'image/png',
      bytes: bytes,
      expectedGeneration: generation,
    );
  } catch (_) {
    // 实时图片已经可以展示，缓存失败不影响当前会话。
  }
}

Object _chatImageCacheKey(
  ChatImageSourceModel source,
  GeneratedImageCacheService cacheService,
) {
  final headers =
      source.headers.entries.map((e) => '${e.key}:${e.value}').toList()..sort();
  return (
    cacheService,
    cacheService.generation,
    source.namespaceId,
    source.sessionId,
    source.originalSource,
    source.uri,
    source.groupImageFallback,
    source.sha256,
    source.revalidateWithEtag,
    headers.join('\n'),
    source.sha256?.isNotEmpty == true ? null : source.bytes,
  );
}

Future<({Uint8List bytes, String mimeType, String? etag, bool notModified})?>
_downloadImageFromNetwork(
  ChatImageSourceModel source, {
  String? ifNoneMatch,
}) async {
  final uri = source.uri;
  if (uri == null) return null;

  final client = createRelayE2eeClient();
  // 总时限包含响应头和正文；超时主动关闭连接，而非仅放弃等待。
  final deadline = Timer(const Duration(seconds: 30), client.close);
  try {
    final request = http.Request('GET', uri)..headers.addAll(source.headers);
    if (ifNoneMatch != null && ifNoneMatch.trim().isNotEmpty) {
      request.headers['If-None-Match'] = ifNoneMatch.trim();
    }
    var response = await client
        .send(request)
        .timeout(const Duration(seconds: 30));
    final fallback = source.groupImageFallback;
    // 历史会话已清理时才请求同一网关的群工作区，不对鉴权失败重试。
    if (response.statusCode == 404 &&
        fallback != null &&
        uri.origin == fallback.origin) {
      await response.stream.drain<void>().timeout(const Duration(seconds: 30));
      response = await client
          .send(http.Request('GET', fallback)..headers.addAll(source.headers))
          .timeout(const Duration(seconds: 30));
    }
    if (response.statusCode == 304) {
      return (
        bytes: Uint8List(0),
        mimeType: source.mimeType ?? 'image/png',
        etag: response.headers['etag']?.trim() ?? ifNoneMatch,
        notModified: true,
      );
    }
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        (response.contentLength ?? 0) > _maxChatImageDownloadBytes) {
      return null;
    }
    final buffer = BytesBuilder(copy: false);
    await for (final chunk in response.stream.timeout(
      const Duration(seconds: 30),
    )) {
      if (buffer.length + chunk.length > _maxChatImageDownloadBytes) {
        return null;
      }
      buffer.add(chunk);
    }
    final bytes = buffer.takeBytes();
    if (bytes.isEmpty) return null;
    return (
      bytes: bytes,
      mimeType: _chatImageMimeType(source, response),
      etag: response.headers['etag']?.trim(),
      notModified: false,
    );
  } catch (_) {
    return null;
  } finally {
    deadline.cancel();
    client.close();
  }
}

Future<_LoadedChatImageResult> _buildAndPersistDownloadedImage(
  ChatImageSourceModel source,
  GeneratedImageCacheService cacheService, {
  required Uint8List bytes,
  required String mimeType,
  required String? etag,
  required String computedSha,
  required String suggestedFileName,
  required int generation,
}) async {
  final canPersistDisk =
      generation == cacheService.generation &&
      bytes.length <= maxChatImageDiskCacheBytes &&
      (source.cacheEligible || chatImageDiskKey(source) != null);

  if (canPersistDisk) {
    try {
      final file = source.cacheEligible
          ? await cacheService.putBytes(
              namespaceId: source.namespaceId!,
              sessionId: source.sessionId!,
              sha256Value: source.sha256!,
              mimeType: mimeType,
              bytes: bytes,
              expectedGeneration: generation,
            )
          : await persistChatImageSource(
              source,
              cacheService,
              bytes,
              mimeType,
              etag: etag,
              expectedGeneration: generation,
            );
      if (file != null && await file.exists()) {
        return _LoadedChatImageResult(
          image: ResolvedChatImage(
            provider: FileImage(file),
            saveSource: ChatImageSaveSource.file(
              file: file,
              mimeType: mimeType,
              suggestedFileName: suggestedFileName,
            ),
          ),
          etag: etag,
          sha256: computedSha,
          fromNetwork: true,
        );
      }
    } catch (_) {
      // 磁盘缓存失败或超限清理时仍使用已下载的内存数据完成当前预览。
    }
  }

  return _LoadedChatImageResult(
    image: ResolvedChatImage(
      provider: MemoryImage(bytes),
      saveSource: ChatImageSaveSource.bytes(
        bytes: bytes,
        mimeType: mimeType,
        suggestedFileName: suggestedFileName,
      ),
    ),
    etag: etag,
    sha256: computedSha,
    fromNetwork: true,
  );
}
