import '../features/workspace/state/mermaid_preview_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../l10n/app_text.dart';
import '../models/mermaid_svg_renderer.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';
import '../widgets/code_document_view.dart';

typedef MermaidPreviewDownloadCallback =
    Future<void> Function(BuildContext context);

/// Mermaid 离线图表交互预览页：支持缩放拖拽、明暗主题适配、源码切换与下载。
class MermaidPreviewScreen extends StatefulWidget {
  const MermaidPreviewScreen({
    super.key,
    required this.title,
    required this.pathLabel,
    required this.mermaidSource,
    this.onDownload,
  });

  final String title;
  final String pathLabel;
  final String mermaidSource;
  final MermaidPreviewDownloadCallback? onDownload;

  @override
  State<MermaidPreviewScreen> createState() => _MermaidPreviewScreenState();
}

class _MermaidPreviewScreenState extends State<MermaidPreviewScreen>
    with TargetControllerState<MermaidPreviewScreen, MermaidPreviewController> {
  MermaidPreviewController get c => controller;
  @override
  Object identityOf(MermaidPreviewScreen page) =>
      (page.pathLabel, page.mermaidSource);
  @override
  MermaidPreviewController createController() => MermaidPreviewController();
  Future<void> _handleDownload() async {
    final callback = widget.onDownload;
    if (callback != null) await c.download(() => callback(context));
  }

  @override
  Widget buildPage(BuildContext context, MermaidPreviewController c) {
    final displayTitle = widget.title.trim().isNotEmpty
        ? widget.title.trim()
        : widget.pathLabel.replaceAll('\\', '/').split('/').last;

    return AppFloatingScaffold(
      appBar: AppFloatingAppBar(
        title: Text(displayTitle, overflow: TextOverflow.ellipsis),
        actions: [
          IconButton(
            tooltip: c.showSource ? context.tr('预览') : context.tr('源码'),
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            onPressed: () => c.toggleSource(),
            icon: Icon(
              c.showSource ? Icons.visibility_outlined : Icons.code_rounded,
            ),
          ),
          if (!c.showSource)
            IconButton(
              tooltip: context.tr('重置缩放'),
              onPressed: () => c.transformController.value = Matrix4.identity(),
              icon: const Icon(Icons.fit_screen_rounded),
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
      body: SafeArea(top: false, child: _buildBody(context)),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (c.showSource) {
      return CodeDocumentView(
        content: widget.mermaidSource,
        path: widget.pathLabel,
      );
    }

    final dark = Theme.of(context).brightness == Brightness.dark;
    final rendered = renderMermaidToSvg(widget.mermaidSource, dark: dark);
    if (!rendered.supported || rendered.svg == null) {
      return Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 360),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  Icons.account_tree_outlined,
                  size: 42,
                  color: Theme.of(context).colorScheme.outline,
                ),
                const SizedBox(height: 12),
                Text(
                  context.tr(rendered.errorMessage ?? '暂不支持在线预览此图表类型，可切换查看源码。'),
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
      );
    }

    final tokens = context.appThemeTokens;
    return ColoredBox(
      color: tokens.surfaceSoft,
      child: InteractiveViewer(
        transformationController: c.transformController,
        minScale: 0.25,
        maxScale: 5.0,
        boundaryMargin: const EdgeInsets.all(160),
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: SvgPicture.string(
              rendered.svg!,
              width: rendered.width > 0 ? rendered.width : null,
              height: rendered.height > 0 ? rendered.height : null,
              fit: BoxFit.contain,
            ),
          ),
        ),
      ),
    );
  }
}
