import 'dart:async';

import 'package:flutter/material.dart';

import '../routing/app_router.dart';
import '../features/session_detail/state/preview_access.dart';
import '../models/auth_config.dart';
import '../models/content_preview_kind.dart';
import '../models/remote_document.dart';
import '../models/reply_html.dart';
import '../screens/botgroup_html_preview_screen.dart';
import '../screens/drawio_preview_screen.dart';
import '../screens/mermaid_preview_screen.dart';
import '../screens/svg_preview_screen.dart';
import '../screens/workspace_text_file_viewer_screen.dart';
import 'markdown_external_link_chip.dart';
import 'markdown_message_content.dart';

/// 统一将已加载文本内容（HTML/SVG/Mermaid/Draw.io/Markdown/普通源码）路由到对应原生预览页；
/// 超出预览上限时自动触发回退下载（若未提供下载回调则仍进入只读预览页显示超限提示与源码）。
Future<bool> openResolvedTextContentPreview(
  BuildContext context, {
  required RemoteDocumentModel document,
  required String path,
  String? displayTitle,
  AuthConfig? gatewayConfig,
  String? sessionId,
  String? botGroupId,
  String? taskBotId,
  String? namespaceId,
  GatewayApi gatewayApi = const GatewayApi(),
  bool allowHtmlPreview = true,
  MarkdownExternalLinkOpener? externalLinkOpener,
  MarkdownExternalLinkFaviconBuilder? externalLinkFaviconBuilder,
  MarkdownSessionFileSaver? fileSaver,
  MarkdownSessionImagePreviewOpener? imagePreviewOpener,
  BotGroupHtmlWebViewBuilder? htmlWebViewBuilder,
  DrawioBundleFetcher? drawioBundleFetcher,
  DrawioWebViewBuilder? drawioWebViewBuilder,
  Future<void> Function(BuildContext context)? onDownload,
  Future<void> Function()? onOversizeFallbackDownload,
}) async {
  final kind = resolveTextFilePreviewKind(path, fallbackName: displayTitle);
  final effectiveTitle = (displayTitle?.trim().isNotEmpty == true)
      ? displayTitle!.trim()
      : (document.title.trim().isNotEmpty
            ? document.title.trim()
            : path.replaceAll('\\', '/').split('/').last);

  switch (kind) {
    case ContentPreviewKind.html:
      if (!isWithinBotGroupHtmlPreviewBudget(document.markdown)) {
        if (onOversizeFallbackDownload != null) {
          await onOversizeFallbackDownload();
          return true;
        }
      }
      unawaited(
        AppRouter.pushPage<void>(
          context,
          (_) => BotGroupHtmlPreviewScreen(
            title: effectiveTitle,
            pathLabel: path,
            htmlContent: document.markdown,
            onDownload: onDownload,
            externalLinkOpener: externalLinkOpener,
            webViewBuilder: htmlWebViewBuilder,
          ),
        ),
      );
      return true;
    case ContentPreviewKind.svg:
      if (!withinByteBudget(
            document.markdown,
            maxInteractiveHtmlPreviewBytes,
          ) &&
          onOversizeFallbackDownload != null) {
        await onOversizeFallbackDownload();
        return true;
      }
      unawaited(
        AppRouter.pushPage<void>(
          context,
          (_) => SvgPreviewScreen(
            title: effectiveTitle,
            pathLabel: path,
            svgContent: document.markdown,
            onDownload: onDownload,
          ),
        ),
      );
      return true;
    case ContentPreviewKind.mermaid:
      unawaited(
        AppRouter.pushPage<void>(
          context,
          (_) => MermaidPreviewScreen(
            title: effectiveTitle,
            pathLabel: path,
            mermaidSource: document.markdown,
            onDownload: onDownload,
          ),
        ),
      );
      return true;
    case ContentPreviewKind.drawio:
      if (!withinByteBudget(
            document.markdown,
            maxInteractiveHtmlPreviewBytes,
          ) &&
          onOversizeFallbackDownload != null) {
        await onOversizeFallbackDownload();
        return true;
      }
      unawaited(
        AppRouter.pushPage<void>(
          context,
          (_) => DrawioPreviewScreen(
            title: effectiveTitle,
            pathLabel: path,
            diagramContent: document.markdown,
            gatewayConfig: gatewayConfig,
            gatewayApi: gatewayApi,
            bundleFetcher: drawioBundleFetcher,
            onDownload: onDownload,
            webViewBuilder: drawioWebViewBuilder,
          ),
        ),
      );
      return true;
    case ContentPreviewKind.markdown:
    case ContentPreviewKind.image:
    case ContentPreviewKind.text:
    case ContentPreviewKind.binary:
      unawaited(
        AppRouter.pushPage<void>(
          context,
          (_) => WorkspaceTextFileViewerScreen(
            document: document,
            path: path,
            gatewayConfig: gatewayConfig,
            sessionId: sessionId,
            botGroupId: botGroupId,
            taskBotId: taskBotId,
            namespaceId: namespaceId,
            gatewayApi: gatewayApi,
            allowHtmlPreview: allowHtmlPreview,
            externalLinkOpener: externalLinkOpener,
            externalLinkFaviconBuilder: externalLinkFaviconBuilder,
            fileSaver: fileSaver,
            imagePreviewOpener: imagePreviewOpener,
            htmlWebViewBuilder: htmlWebViewBuilder,
            drawioBundleFetcher: drawioBundleFetcher,
            drawioWebViewBuilder: drawioWebViewBuilder,
            onDownload: onDownload,
          ),
        ),
      );
      return true;
  }
}
