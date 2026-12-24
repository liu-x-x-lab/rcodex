import 'dart:async';

import 'package:flutter/material.dart';

import '../routing/app_router.dart';
import '../features/session_detail/state/preview_access.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/chat_image.dart';
import '../models/content_preview_kind.dart';
import '../models/reply_html.dart';
import '../models/remote_document.dart';
import '../models/session_attachment.dart';
import '../models/session_file_link.dart';
import '../models/taskbot_worklog.dart';
import '../screens/botgroup_html_preview_screen.dart';
import '../screens/drawio_preview_screen.dart';
import '../screens/workspace_text_file_viewer_screen.dart';
import '../utils/navigation_guard.dart';
import 'app_dialog.dart';
import 'app_toast.dart';
import 'botgroups/botgroup_file_actions.dart';
import 'chat_image_viewer.dart';
import 'markdown_external_link_chip.dart';
import 'markdown_message_content.dart';
import 'remote_content_preview_navigator.dart';

part 'taskbots/taskbot_file_preview.dart';

/// 构造带 Gateway 鉴权头的远程文件图片源，供目录图片预览共用。
ChatImageSourceModel buildGatewayPathImageSource({
  required AuthConfig config,
  required String originalSource,
  required String displayLabel,
  required String apiPath,
  Map<String, String>? queryParameters,
}) {
  return ChatImageSourceModel(
    originalSource: originalSource,
    displayLabel: displayLabel,
    uri: GatewayEndpoint.buildHttpUri(
      config,
      apiPath,
      queryParameters: queryParameters,
    ),
    headers: {'Authorization': 'Bearer ${config.token}'},
  );
}

final AsyncActionGate _previewNavigationGate = AsyncActionGate();

/// 只移除自己创建的路由。用户返回或列表被销毁时，迟到的响应不能关闭会话。
class FilePreviewLoading {
  FilePreviewLoading(BuildContext context)
    : nav = Navigator.of(context, rootNavigator: true) {
    _route = DialogRoute<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AppDialog(
        title: Row(
          children: [
            const SizedBox.square(
              dimension: 20,
              child: CircularProgressIndicator(strokeWidth: 2.2),
            ),
            const SizedBox(width: 12),
            Flexible(child: Text(ctx.tr('正在加载文件'))),
          ],
        ),
      ),
    );
    unawaited(AppRouter.pushRootDialog<void>(context, _route));
  }
  final NavigatorState nav;
  late final DialogRoute<void> _route;
  bool get isCurrent => _route.isCurrent;
  bool finish() {
    final active = isCurrent;
    close();
    return active;
  }

  void close() {
    if (_route.isActive) nav.removeRoute(_route);
  }
}

/// 统一带加载弹窗的远程文本/Markdown/HTML/SVG/Mermaid/Draw.io 预览与不可预览回退下载。
Future<void> openRemoteTextDocumentPreview(
  BuildContext context, {
  required String fileName,
  required String filePath,
  required Future<RemoteDocumentModel> Function() fetchDocument,
  bool Function()? isTargetCurrent,
  required Future<void> Function() onFallbackDownload,
  AuthConfig? gatewayConfig,
  String? sessionId,
  String? botGroupId,
  String? taskBotId,
  String? namespaceId,
  GatewayApi gatewayApi = const GatewayApi(),
  MarkdownExternalLinkOpener? externalLinkOpener,
  MarkdownExternalLinkFaviconBuilder? externalLinkFaviconBuilder,
  MarkdownSessionFileSaver? fileSaver,
  MarkdownSessionImagePreviewOpener? imagePreviewOpener,
  BotGroupHtmlWebViewBuilder? htmlWebViewBuilder,
  DrawioBundleFetcher? drawioBundleFetcher,
  DrawioWebViewBuilder? drawioWebViewBuilder,
  WorkspaceFileDownloadCallback? onDownload,
}) async {
  if (!isCurrentRouteActive(context)) {
    return;
  }
  await _previewNavigationGate.run(() async {
    if (!isCurrentRouteActive(context)) return;
    final loading = FilePreviewLoading(context);
    bool finishLoading() =>
        loading.finish() &&
        context.mounted &&
        (isTargetCurrent?.call() ?? true);

    late final RemoteDocumentModel document;
    try {
      document = await fetchDocument();
    } on SessionFilePreviewUnavailableException {
      if (finishLoading() && context.mounted) await onFallbackDownload();
      return;
    } catch (error) {
      if (finishLoading() && context.mounted) {
        AppToast.showError(
          context,
          error.toString().replaceFirst('Exception: ', ''),
        );
      }
      return;
    }
    if (!finishLoading() || !context.mounted) return;
    try {
      final effectivePath = filePath.trim().isNotEmpty ? filePath : fileName;
      await openResolvedTextContentPreview(
        context,
        document: document,
        path: effectivePath,
        displayTitle: fileName,
        gatewayConfig: gatewayConfig,
        sessionId: sessionId,
        botGroupId: botGroupId,
        taskBotId: taskBotId,
        namespaceId: namespaceId,
        gatewayApi: gatewayApi,
        externalLinkOpener: externalLinkOpener,
        externalLinkFaviconBuilder: externalLinkFaviconBuilder,
        fileSaver: fileSaver,
        imagePreviewOpener: imagePreviewOpener,
        htmlWebViewBuilder: htmlWebViewBuilder,
        drawioBundleFetcher: drawioBundleFetcher,
        drawioWebViewBuilder: drawioWebViewBuilder,
        onDownload: onDownload ?? (_) => onFallbackDownload(),
        onOversizeFallbackDownload: onFallbackDownload,
      );
    } on SessionFilePreviewUnavailableException {
      if (!context.mounted || isTargetCurrent?.call() == false) return;

      await onFallbackDownload();
    } catch (error) {
      if (!context.mounted || isTargetCurrent?.call() == false) return;

      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    }
  });
}

/// 打开图片全屏预览页的统一快捷方法。
Future<void> openRemoteImageViewer(
  BuildContext context,
  ChatImageSourceModel source,
) async {
  if (!isCurrentRouteActive(context)) {
    return;
  }
  await _previewNavigationGate.run(() async {
    if (!isCurrentRouteActive(context)) return;
    _pushRemoteImage(context, source);
  });
}

void _pushRemoteImage(BuildContext context, ChatImageSourceModel source) {
  unawaited(
    AppRouter.pushPage<void>(
      context,
      (_) => ChatImageViewerScreen(source: source),
    ),
  );
}

/// 为小助手对话图片附件构造带 Gateway 鉴权头与空间/小助手隔离键的图片源模型。
ChatImageSourceModel buildTaskBotAttachmentImageSource({
  required AuthConfig config,
  required String botId,
  required SessionAttachmentModel attachment,
  String? namespaceId,
}) => ChatImageSourceModel.fromTaskBotAttachment(
  config: config,
  botId: botId,
  attachment: attachment,
  namespaceId: namespaceId,
);

/// 为小助手文件目录/消息链接中的图片构造带 Gateway 鉴权头与空间/小助手隔离键的图片源模型（inline=1）。
ChatImageSourceModel buildTaskBotFileImageSource({
  required AuthConfig config,
  required String botId,
  required TaskBotFileScope scope,
  required TaskBotFileEntryModel entry,
  String? namespaceId,
}) {
  final cleanBotId = botId.trim();
  final encodedBotId = Uri.encodeComponent(cleanBotId);
  return ChatImageSourceModel(
    originalSource:
        'taskbot-file://$cleanBotId/${scope.wireValue}/${entry.path}',
    displayLabel: entry.effectiveLabel,
    uri: GatewayEndpoint.buildHttpUri(
      config,
      '/taskbots/$encodedBotId/workspace-files/download',
      queryParameters: {
        'scope': scope.wireValue,
        'path': entry.path,
        'inline': '1',
      },
    ),
    headers: {'Authorization': 'Bearer ${config.token}'},
    namespaceId: ChatImageSourceModel.resolveGatewayIsolationKey(
      config,
      namespaceId: namespaceId,
    ),
    sessionId: 'taskbot:$cleanBotId:${scope.wireValue}',
    revalidateWithEtag: true,
  );
}

/// 导出公共二进制下载保存入口。
const downloadAndSaveRemoteFile = downloadAndSaveBotGroupBinary;
