import '../../../models/auth_config.dart';
import '../../../models/session_attachment.dart';
import '../../../services/gateway_api.dart';
import '../../../services/session_file_download_service.dart';

/// 沿用调用方注入的移动端网关，保留中继、鉴权与取消能力。
typedef BotGroupMessageApi = GatewayApi;

typedef BotGroupAttachmentDownload =
    Future<DownloadedSessionFile> Function(
      SessionFileDownloadCancellation cancellation,
      void Function(int received, int? total) onProgress,
    );

BotGroupAttachmentDownload attachmentDownload(
  BotGroupMessageApi api,
  AuthConfig config,
  String groupId,
  SessionAttachmentModel file,
) =>
    (cancellation, onProgress) => api.downloadBotGroupAttachment(
      config,
      groupId: groupId,
      attachmentId: file.id,
      fileName: file.originalName,
      cancellation: cancellation,
      onProgress: onProgress,
    );
