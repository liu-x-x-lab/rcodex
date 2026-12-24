import 'dart:io';

import '../models/auth_config.dart';
import '../models/chat_image.dart';
import '../models/session_attachment.dart';
import 'attachment_file_cache_service.dart';
import 'chat_image_disk_index.dart';
import 'chat_image_loader.dart';
import 'generated_image_cache_service.dart';

export '../models/attachment_file_cache_key.dart' show AttachmentCacheScope;

typedef AttachmentGeneration = ({int images, int files});

class AttachmentWriteThroughService {
  AttachmentWriteThroughService({
    required this.imageCache,
    required this.fileCache,
  });
  final GeneratedImageCacheService imageCache;
  final AttachmentFileCacheService fileCache;
  AttachmentGeneration get generation =>
      (images: imageCache.generation, files: fileCache.generation);

  // 在上传开始前捕获代次，使删除空间也能拦截尚未返回的上传请求。
  Future<List<SessionAttachmentModel>> upload({
    required AuthConfig config,
    required AttachmentCacheScope scope,
    required String targetId,
    required List<PendingSessionAttachmentModel> pending,
    required Future<List<SessionAttachmentModel>> Function() send,
    String? namespaceId,
  }) async {
    final epoch = generation;
    final uploaded = await send();
    try {
      await writeThroughUploadedAttachments(
        config: config,
        scope: scope,
        targetId: targetId,
        pending: pending,
        uploaded: uploaded,
        namespaceId: namespaceId,
        expectedGeneration: epoch,
      );
    } catch (_) {
      // 仅缓存失败可降级，上传本身的错误必须交回发送控制器。
    }
    return uploaded;
  }

  Future<void> writeThroughUploadedAttachments({
    required AuthConfig config,
    required AttachmentCacheScope scope,
    required String targetId,
    required List<PendingSessionAttachmentModel> pending,
    required List<SessionAttachmentModel> uploaded,
    String? namespaceId,
    AttachmentGeneration? expectedGeneration,
  }) async {
    if (pending.length != uploaded.length || targetId.trim().isEmpty) return;
    final epoch = expectedGeneration ?? generation;
    for (var i = 0; i < pending.length; i++) {
      try {
        final item = uploaded[i];
        final file = File(pending[i].path);
        if (!item.isImage) {
          final key = AttachmentFileCacheKey.forMessage(
            config: config,
            scope: scope,
            targetId: targetId,
            attachment: item,
            namespaceId: namespaceId,
          );
          if (key != null) {
            await fileCache.putFile(key, file, expectedGeneration: epoch.files);
          }
          continue;
        }
        if (epoch.images != imageCache.generation || item.id.trim().isEmpty) {
          continue;
        }
        final length = await file.length();
        if (length <= 0 ||
            length > maxChatImageDiskCacheBytes ||
            (item.size > 0 && item.size != length)) {
          continue;
        }
        final source = switch (scope) {
          AttachmentCacheScope.session =>
            ChatImageSourceModel.fromSessionAttachment(
              config: config,
              sessionId: targetId,
              attachment: item,
              namespaceId: namespaceId,
            ),
          AttachmentCacheScope.botgroup =>
            ChatImageSourceModel.fromBotGroupAttachment(
              config: config,
              groupId: targetId,
              attachment: item,
              namespaceId: namespaceId,
            ),
          AttachmentCacheScope.taskbot =>
            ChatImageSourceModel.fromTaskBotAttachment(
              config: config,
              botId: targetId,
              attachment: item,
              namespaceId: namespaceId,
            ),
        };
        final handle = await file.open();
        try {
          final bytes = await handle.read(length);
          if (bytes.length == length) {
            await persistChatImageSource(
              source,
              imageCache,
              bytes,
              item.mimeType,
              expectedGeneration: epoch.images,
            );
          }
        } finally {
          await handle.close();
        }
      } catch (_) {
        // 本地文件被系统回收或磁盘写满时，其余附件仍可继续缓存。
      }
    }
  }
}
