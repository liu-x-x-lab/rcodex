import 'dart:async';

import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';
import '../widgets/code_document_view.dart';
import '../features/workspace/state/drawio_preview_controller.dart';
export '../features/workspace/state/drawio_preview_controller.dart'
    show
        DrawioBundleFetcher,
        DrawioDownloadCallback,
        DrawioWebViewBuilder,
        DrawioPageTab;
export '../features/workspace/state/drawio_host.dart'
    show buildDrawioHostShellHtml;

/// - 支持多页签切换、纸面主题切换（净白/网格/暗色）、缩放适配、源码切换与本地下载。
class DrawioPreviewScreen extends StatefulWidget {
  const DrawioPreviewScreen({
    super.key,
    required this.title,
    required this.pathLabel,
    required this.diagramContent,
    this.gatewayConfig,
    this.gatewayApi = const GatewayApi(),
    this.bundleFetcher,
    this.onDownload,
    this.webViewBuilder,
  });

  final String title;
  final String pathLabel;
  final String diagramContent;
  final AuthConfig? gatewayConfig;
  final GatewayApi gatewayApi;
  final DrawioBundleFetcher? bundleFetcher;
  final DrawioDownloadCallback? onDownload;
  final DrawioWebViewBuilder? webViewBuilder;

  @override
  State<DrawioPreviewScreen> createState() => _DrawioPreviewScreenState();
}

class _DrawioPreviewScreenState extends State<DrawioPreviewScreen> {
  late DrawioPreviewController _c;
  void _bind() {
    _c = DrawioPreviewController(
      title: widget.title,
      pathLabel: widget.pathLabel,
      diagramContent: widget.diagramContent,
      gatewayConfig: widget.gatewayConfig,
      gatewayApi: widget.gatewayApi,
      bundleFetcher: widget.bundleFetcher,
      customView: widget.webViewBuilder != null,
    );
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(covariant DrawioPreviewScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.title != widget.title ||
        oldWidget.pathLabel != widget.pathLabel ||
        oldWidget.diagramContent != widget.diagramContent ||
        oldWidget.gatewayConfig != widget.gatewayConfig ||
        (oldWidget.webViewBuilder == null) != (widget.webViewBuilder == null) ||
        oldWidget.gatewayApi != widget.gatewayApi) {
      _c.dispose();
      _bind();
      _c.start(Theme.of(context).brightness == Brightness.dark);
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _c.start(Theme.of(context).brightness == Brightness.dark);
  }

  Future<void> _handleDownload() =>
      _c.handleDownload(() => widget.onDownload!(context));
  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: _c, builder: _content);
  Widget _content(BuildContext context, Widget? child) {
    final displayTitle = widget.title.trim().isNotEmpty
        ? widget.title.trim()
        : widget.pathLabel.replaceAll('\\', '/').split('/').last;
    final dark = Theme.of(context).brightness == Brightness.dark;

    return AppFloatingScaffold(
      appBar: AppFloatingAppBar(
        title: Text(displayTitle, overflow: TextOverflow.ellipsis),
        actions: [
          IconButton(
            tooltip: _c.showSource ? context.tr('预览') : context.tr('源码'),
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            onPressed: () => _c.update(() => _c.showSource = !_c.showSource),
            icon: Icon(
              _c.showSource ? Icons.visibility_outlined : Icons.code_rounded,
            ),
          ),
          if (!_c.showSource &&
              _c.controller != null &&
              _c.errorMessage == null)
            IconButton(
              tooltip: context.tr('切换纸面风格'),
              onPressed: _c.cyclePaperMode,
              icon: Icon(switch (_c.paperMode) {
                'grid' => Icons.grid_on_rounded,
                'dark' => Icons.dark_mode_outlined,
                _ => Icons.article_outlined,
              }),
            ),
          if (!_c.showSource &&
              _c.withinBudget &&
              widget.webViewBuilder == null)
            IconButton(
              tooltip: context.tr('重新加载'),
              onPressed: _c.isLoading
                  ? null
                  : () => unawaited(_c.loadBundleAndInit(dark: dark)),
              icon: const Icon(Icons.refresh_rounded),
            ),
          if (widget.onDownload != null)
            IconButton(
              tooltip: context.tr('下载到本地'),
              onPressed: _c.downloading
                  ? null
                  : () => unawaited(_handleDownload()),
              icon: _c.downloading
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.download_outlined),
            ),
        ],
      ),
      body: SafeArea(top: false, child: _buildBody(context)),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (_c.showSource) {
      return CodeDocumentView(
        content: widget.diagramContent,
        path: widget.pathLabel,
      );
    }

    if (!_c.withinBudget) {
      return _buildNotice(
        context,
        icon: Icons.insert_drive_file_outlined,
        message: context.tr('该 Draw.io 文件超过 5 MB 预览上限，请查看源码或下载到本地打开。'),
      );
    }

    if (_c.errorMessage != null) {
      return _buildNotice(
        context,
        icon: Icons.account_tree_outlined,
        message: _c.errorMessage!,
      );
    }

    final customBuilder = widget.webViewBuilder;
    if (customBuilder != null && _c.bundleHtml != null) {
      return customBuilder(context, _c.bundleHtml!, widget.diagramContent);
    }

    final controller = _c.controller;
    final tokens = context.appThemeTokens;
    return Column(
      children: [
        if (_c.isLoading) const LinearProgressIndicator(minHeight: 2),
        if (_c.pages.length > 1)
          Container(
            height: 40,
            color: tokens.surface,
            padding: const EdgeInsets.symmetric(horizontal: 10),
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: _c.pages.length,
              separatorBuilder: (_, _) => const SizedBox(width: 6),
              itemBuilder: (context, index) {
                final active = index == _c.activePageIndex;
                return Center(
                  child: ChoiceChip(
                    label: Text(_c.pages[index].name),
                    selected: active,
                    onSelected: (_) {
                      _c.update(() => _c.activePageIndex = index);
                      unawaited(
                        _c.sendViewerCommand('host:select-page', {
                          'pageIndex': index,
                        }),
                      );
                    },
                  ),
                );
              },
            ),
          ),
        Expanded(
          child: Stack(
            children: [
              Positioned.fill(
                child: controller == null
                    ? const Center(child: CircularProgressIndicator())
                    : WebViewWidget(controller: controller),
              ),
              if (controller != null && !_c.isLoading)
                Positioned(
                  right: 12,
                  bottom: 12,
                  child: Material(
                    color: tokens.surface.withValues(alpha: 0.92),
                    borderRadius: BorderRadius.circular(999),
                    elevation: 2,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        IconButton(
                          tooltip: context.tr('缩小'),
                          icon: const Icon(Icons.remove_rounded, size: 18),
                          onPressed: () => unawaited(
                            _c.sendViewerCommand('host:zoom', {
                              'action': 'out',
                            }),
                          ),
                        ),
                        IconButton(
                          tooltip: context.tr('适应画布'),
                          icon: const Icon(Icons.fit_screen_rounded, size: 18),
                          onPressed: () => unawaited(
                            _c.sendViewerCommand('host:zoom', {
                              'action': 'fit',
                            }),
                          ),
                        ),
                        IconButton(
                          tooltip: context.tr('放大'),
                          icon: const Icon(Icons.add_rounded, size: 18),
                          onPressed: () => unawaited(
                            _c.sendViewerCommand('host:zoom', {'action': 'in'}),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildNotice(
    BuildContext context, {
    required IconData icon,
    required String message,
  }) {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 360),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                icon,
                size: 42,
                color: Theme.of(context).colorScheme.outline,
              ),
              const SizedBox(height: 12),
              Text(
                message,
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
                    onPressed: () => _c.update(() => _c.showSource = true),
                    icon: const Icon(Icons.code_rounded, size: 18),
                    label: Text(context.tr('源码')),
                  ),
                  if (widget.onDownload != null)
                    FilledButton.icon(
                      onPressed: _c.downloading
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
    );
  }
}
