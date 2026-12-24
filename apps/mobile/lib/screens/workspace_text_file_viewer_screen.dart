import '../features/workspace/state/workspace_text_file_viewer_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/remote_document.dart';
import '../models/reply_html.dart';
import '../models/session_file_link.dart';
import '../theme/app_settings_style.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';
import '../widgets/app_toast.dart';
import '../widgets/code_document_view.dart';
import '../widgets/markdown_external_link_chip.dart';
import '../widgets/markdown_message_content.dart';
import 'botgroup_html_preview_screen.dart';
import 'drawio_preview_screen.dart';
import 'reply_preview_screen.dart';

typedef WorkspaceFileDownloadCallback =
    Future<void> Function(BuildContext context);

class WorkspaceTextFileViewerScreen extends StatefulWidget {
  const WorkspaceTextFileViewerScreen({
    super.key,
    required this.document,
    required this.path,
    this.gatewayConfig,
    this.sessionId,
    this.botGroupId,
    this.taskBotId,
    this.namespaceId,
    this.gatewayApi = const GatewayApi(),
    this.allowHtmlPreview = false,
    this.externalLinkOpener,
    this.externalLinkFaviconBuilder,
    this.fileSaver,
    this.imagePreviewOpener,
    this.htmlWebViewBuilder,
    this.drawioBundleFetcher,
    this.drawioWebViewBuilder,
    this.onDownload,
  });

  final RemoteDocumentModel document;
  final String path;
  final AuthConfig? gatewayConfig;
  final String? sessionId;
  final String? botGroupId;
  final String? taskBotId;
  final String? namespaceId;
  final GatewayApi gatewayApi;
  final bool allowHtmlPreview;
  final MarkdownExternalLinkOpener? externalLinkOpener;
  final MarkdownExternalLinkFaviconBuilder? externalLinkFaviconBuilder;
  final MarkdownSessionFileSaver? fileSaver;
  final MarkdownSessionImagePreviewOpener? imagePreviewOpener;
  final BotGroupHtmlWebViewBuilder? htmlWebViewBuilder;
  final DrawioBundleFetcher? drawioBundleFetcher;
  final DrawioWebViewBuilder? drawioWebViewBuilder;
  final WorkspaceFileDownloadCallback? onDownload;

  @override
  State<WorkspaceTextFileViewerScreen> createState() =>
      _WorkspaceTextFileViewerScreenState();
}

class _WorkspaceTextFileViewerScreenState
    extends State<WorkspaceTextFileViewerScreen>
    with
        TargetControllerState<
          WorkspaceTextFileViewerScreen,
          WorkspaceTextFileViewerController
        > {
  WorkspaceTextFileViewerController get c => controller;
  @override
  Object identityOf(WorkspaceTextFileViewerScreen page) => (
    page.path,
    page.document.markdown,
    page.gatewayConfig,
    page.sessionId,
    page.botGroupId,
    page.taskBotId,
    page.namespaceId,
  );
  @override
  WorkspaceTextFileViewerController createController() =>
      WorkspaceTextFileViewerController(
        initialSource: !_isMarkdown || !_withinMarkdownBudget,
      );
  Future<void> _handleDownload() async {
    final callback = widget.onDownload;
    if (callback != null) await c.download(() => callback(context));
  }

  bool get _isMarkdown => isMarkdownFilePath(widget.path);

  bool get _withinMarkdownBudget =>
      isWithinMarkdownPreviewBudget(widget.document.markdown);

  bool get _isEmptyContent => widget.document.markdown.trim().isEmpty;

  String get _title {
    final normalized = stripFilePathSuffix(widget.path).replaceAll('\\', '/');
    final segments = normalized.split('/').where((item) => item.isNotEmpty);
    return segments.isEmpty ? widget.document.title : segments.last;
  }

  Future<void> _copyPath(BuildContext context) async {
    await Clipboard.setData(ClipboardData(text: widget.path));
    if (!context.mounted) {
      return;
    }
    AppToast.showSuccess(context, context.tr('已复制路径'));
  }

  @override
  Widget buildPage(BuildContext context, WorkspaceTextFileViewerController c) {
    final useFloatingOverlay =
        _isMarkdown &&
        !c.showSource &&
        _withinMarkdownBudget &&
        !_isEmptyContent;

    return AppFloatingScaffold(
      scrollBodyBehindAppBar: useFloatingOverlay,
      appBar: AppFloatingAppBar(
        title: Text(_title, overflow: TextOverflow.ellipsis),
        actions: [
          if (_isMarkdown)
            IconButton(
              tooltip: c.showSource ? context.tr('预览') : context.tr('源码'),
              constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
              style: IconButton.styleFrom(minimumSize: const Size(44, 44)),
              onPressed: () => c.toggleSource(),
              icon: Icon(
                c.showSource ? Icons.visibility_outlined : Icons.code_rounded,
              ),
            ),
          if (!_isMarkdown &&
              isHtmlFilePreview(widget.path, widget.document.markdown))
            IconButton(
              tooltip: context.tr('网页预览'),
              icon: const Icon(Icons.web_asset_outlined),
              onPressed: () =>
                  openReplyPreview(context, widget.document.markdown),
            ),
          IconButton(
            onPressed: () => _copyPath(context),
            icon: const Icon(Icons.copy_rounded),
            tooltip: context.tr('复制路径'),
          ),
          if (widget.onDownload != null)
            IconButton(
              tooltip: context.tr('下载到本地'),
              onPressed: c.downloading
                  ? null
                  : () => unawaited(_handleDownload()),
              icon: c.downloading
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.download_outlined),
            ),
        ],
      ),
      body: Builder(builder: _buildBody),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (!_isMarkdown || c.showSource) {
      return SafeArea(
        top: false,
        child: CodeDocumentView(
          content: widget.document.markdown,
          path: widget.path,
        ),
      );
    }

    if (!_withinMarkdownBudget) {
      return _buildOverBudgetNotice(context);
    }

    final colorScheme = Theme.of(context).colorScheme;
    if (_isEmptyContent) {
      return SafeArea(
        top: false,
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  Icons.description_outlined,
                  size: 40,
                  color: colorScheme.outline,
                ),
                const SizedBox(height: 12),
                Text(
                  context.tr('暂无内容'),
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }

    final topInset = AppFloatingBodyInsets.maybeOf(context)?.topInset ?? 0;
    final mediaPadding = MediaQuery.paddingOf(context);
    final availableWidth =
        MediaQuery.sizeOf(context).width - mediaPadding.horizontal;
    final horizontalPadding =
        ((availableWidth - AppSettingsStyle.contentMaxWidth) / 2).clamp(
          16.0,
          double.infinity,
        );

    return SafeArea(
      top: false,
      bottom: false,
      child: SelectionArea(
        child: SingleChildScrollView(
          padding: EdgeInsets.fromLTRB(
            horizontalPadding,
            topInset + 12,
            horizontalPadding,
            mediaPadding.bottom + 24,
          ),
          child: MarkdownMessageContent(
            text: widget.document.markdown,
            foregroundColor: colorScheme.onSurface,
            codeBackgroundColor: colorScheme.surfaceContainerHigh.withValues(
              alpha: 0.68,
            ),
            quoteAccentColor: colorScheme.primary,
            gatewayConfig: widget.gatewayConfig,
            sessionId: widget.sessionId,
            botGroupId: widget.botGroupId,
            taskBotId: widget.taskBotId,
            namespaceId: widget.namespaceId,
            gatewayApi: widget.gatewayApi,
            externalLinkOpener: widget.externalLinkOpener,
            externalLinkFaviconBuilder: widget.externalLinkFaviconBuilder,
            fileSaver: widget.fileSaver,
            imagePreviewOpener: widget.imagePreviewOpener,
            htmlWebViewBuilder: widget.htmlWebViewBuilder,
            drawioBundleFetcher: widget.drawioBundleFetcher,
            drawioWebViewBuilder: widget.drawioWebViewBuilder,
            allowHtmlPreview: widget.allowHtmlPreview,
            // 外层 SelectionArea 托管跨段落文本选区，避免与内层 SelectableText 嵌套冲突。
            selectable: false,
          ),
        ),
      ),
    );
  }

  Widget _buildOverBudgetNotice(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return SafeArea(
      top: false,
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 360),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  Icons.insert_drive_file_outlined,
                  size: 42,
                  color: colorScheme.outline,
                ),
                const SizedBox(height: 12),
                Text(
                  context.tr('该 Markdown 文件超过 512 KB 预览上限，已自动切换为源码视图。'),
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
                const SizedBox(height: 16),
                Wrap(
                  spacing: 10,
                  runSpacing: 8,
                  alignment: WrapAlignment.center,
                  children: [
                    OutlinedButton.icon(
                      onPressed: () => c.sourceOnly(),
                      icon: const Icon(Icons.code_rounded, size: 18),
                      label: Text(context.tr('源码')),
                    ),
                    if (widget.onDownload != null)
                      FilledButton.icon(
                        onPressed: c.downloading
                            ? null
                            : () => unawaited(_handleDownload()),
                        icon: const Icon(Icons.download_outlined, size: 18),
                        label: Text(context.tr('下载')),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
