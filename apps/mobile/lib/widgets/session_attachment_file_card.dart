import 'package:flutter/material.dart';
import '../features/session_detail/state/preview_access.dart';
import '../models/attachment_file_cache_key.dart';
import '../models/auth_config.dart';
import '../models/session_attachment.dart';
import 'botgroups/botgroup_file_actions.dart';

class SessionAttachmentFileCard extends StatelessWidget {
  const SessionAttachmentFileCard({
    super.key,
    required this.attachment,
    required this.gatewayApi,
    required this.gatewayConfig,
    required this.namespaceId,
    required this.sessionId,
    required this.foregroundColor,
  });
  final SessionAttachmentModel attachment;
  final GatewayApi gatewayApi;
  final AuthConfig? gatewayConfig;
  final String namespaceId;
  final String? sessionId;
  final Color foregroundColor;
  @override
  Widget build(BuildContext context) => InkWell(
    borderRadius: BorderRadius.circular(8),
    onTap: gatewayConfig == null || sessionId?.trim().isNotEmpty != true
        ? null
        : () => downloadAndSaveBotGroupBinary(
            context,
            fileName: attachment.originalName,
            cacheKey: AttachmentFileCacheKey.forMessage(
              config: gatewayConfig!,
              scope: AttachmentCacheScope.session,
              targetId: sessionId!,
              namespaceId: namespaceId,
              attachment: attachment,
            ),
            download: (cancel, progress) => gatewayApi.downloadSessionFile(
              gatewayConfig!,
              sessionId: sessionId!,
              path: attachment.relativePath,
              cancellation: cancel,
              onProgress: progress,
            ),
          ),
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: foregroundColor.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: foregroundColor.withValues(alpha: 0.18)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            attachment.isImage
                ? Icons.image_outlined
                : Icons.insert_drive_file_outlined,
            color: foregroundColor.withValues(alpha: 0.82),
            size: 16,
          ),
          const SizedBox(width: 7),
          Expanded(
            child: Text(
              '${attachment.originalName} · ${attachment.readableSize}',
              maxLines: 3,
              softWrap: true,
              style: TextStyle(
                color: foregroundColor.withValues(alpha: 0.86),
                fontSize: 12,
                fontWeight: FontWeight.w700,
                height: 1.25,
              ),
            ),
          ),
        ],
      ),
    ),
  );
}
