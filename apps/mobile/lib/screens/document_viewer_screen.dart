import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/remote_document.dart';
import '../features/workspace/state/workspace_text_file_viewer_controller.dart';
import '../widgets/markdown_message_content.dart';
import '../widgets/settings_ui.dart';
import 'botgroup_html_preview_screen.dart';
import 'drawio_preview_screen.dart';

class DocumentViewerScreen extends StatelessWidget {
  const DocumentViewerScreen({
    super.key,
    required this.document,
    this.gatewayConfig,
    this.sessionId,
    this.botGroupId,
    this.taskBotId,
    this.namespaceId,
    this.gatewayApi = const GatewayApi(),
    this.allowHtmlPreview = false,
    this.htmlWebViewBuilder,
    this.drawioBundleFetcher,
    this.drawioWebViewBuilder,
  });

  final RemoteDocumentModel document;
  final AuthConfig? gatewayConfig;
  final String? sessionId;
  final String? botGroupId;
  final String? taskBotId;
  final String? namespaceId;
  final GatewayApi gatewayApi;
  final bool allowHtmlPreview;
  final BotGroupHtmlWebViewBuilder? htmlWebViewBuilder;
  final DrawioBundleFetcher? drawioBundleFetcher;
  final DrawioWebViewBuilder? drawioWebViewBuilder;

  String _bodyMarkdown() {
    final lines = document.markdown.replaceAll('\r\n', '\n').split('\n');
    final firstContentIndex = lines.indexWhere(
      (line) => line.trim().isNotEmpty,
    );
    if (firstContentIndex < 0) {
      return '';
    }

    final firstContent = lines[firstContentIndex].trimLeft();
    if (!firstContent.startsWith('# ') || firstContent.startsWith('## ')) {
      return document.markdown;
    }

    final nextIndex = firstContentIndex + 1;
    final removeBlankAfterTitle =
        nextIndex < lines.length && lines[nextIndex].trim().isEmpty;
    lines.removeRange(
      firstContentIndex,
      removeBlankAfterTitle ? nextIndex + 1 : nextIndex,
    );
    return lines.join('\n').trimLeft();
  }

  String _title(BuildContext context) {
    final rawTitle = document.title.trim();
    final sourcePath = Uri.tryParse(document.sourceUrl)?.path ?? '';
    if (sourcePath.endsWith('/releases/latest.html') ||
        rawTitle == 'latest.html') {
      return context.tr('更新说明');
    }
    return rawTitle.isEmpty ? context.tr('文档说明') : rawTitle;
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final title = _title(context);
    final bodyMarkdown = _bodyMarkdown();

    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(title)),
      body: SettingsPageBody(
        children: [
          MarkdownMessageContent(
            text: bodyMarkdown,
            foregroundColor: colorScheme.onSurface,
            codeBackgroundColor: colorScheme.surfaceContainerHigh.withValues(
              alpha: 0.68,
            ),
            quoteAccentColor: colorScheme.primary,
            gatewayConfig: gatewayConfig,
            sessionId: sessionId,
            botGroupId: botGroupId,
            taskBotId: taskBotId,
            namespaceId: namespaceId,
            gatewayApi: gatewayApi,
            allowHtmlPreview: allowHtmlPreview,
            htmlWebViewBuilder: htmlWebViewBuilder,
            drawioBundleFetcher: drawioBundleFetcher,
            drawioWebViewBuilder: drawioWebViewBuilder,
          ),
        ],
      ),
    );
  }
}
