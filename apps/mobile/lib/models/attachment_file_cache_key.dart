import 'auth_config.dart';
import 'chat_image.dart';
import 'session_attachment.dart';

enum AttachmentCacheScope { session, botgroup, taskbot }

class AttachmentFileCacheKey {
  const AttachmentFileCacheKey({
    required this.namespaceId,
    required this.scope,
    required this.targetId,
    required this.attachmentId,
    this.expectedSize,
  });
  final String namespaceId, targetId, attachmentId;
  final AttachmentCacheScope scope;
  final int? expectedSize;

  static AttachmentFileCacheKey? forMessage({
    required AuthConfig config,
    required AttachmentCacheScope scope,
    required String targetId,
    required SessionAttachmentModel attachment,
    String? namespaceId,
  }) {
    if (attachment.isImage ||
        attachment.id.trim().isEmpty ||
        targetId.trim().isEmpty) {
      return null;
    }
    return AttachmentFileCacheKey(
      namespaceId: ChatImageSourceModel.resolveGatewayIsolationKey(
        config,
        namespaceId: namespaceId,
      ),
      scope: scope,
      targetId: targetId.trim(),
      attachmentId: attachment.id,
      expectedSize: attachment.size > 0 ? attachment.size : null,
    );
  }
}
