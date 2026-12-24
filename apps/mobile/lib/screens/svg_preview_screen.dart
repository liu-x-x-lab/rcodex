import '../features/workspace/state/svg_preview_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../l10n/app_text.dart';
import '../models/reply_html.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';
import '../widgets/code_document_view.dart';

export '../features/workspace/state/svg_preview_controller.dart'
    show SvgCanvasTone;

typedef SvgPreviewDownloadCallback =
    Future<void> Function(BuildContext context);

/// SVG 矢量图交互预览页：支持双指缩放拖拽、画布明暗底色切换、源码查看与下载。
class SvgPreviewScreen extends StatefulWidget {
  const SvgPreviewScreen({
    super.key,
    required this.title,
    required this.pathLabel,
    required this.svgContent,
    this.onDownload,
  });

  final String title;
  final String pathLabel;
  final String svgContent;
  final SvgPreviewDownloadCallback? onDownload;

  @override
  State<SvgPreviewScreen> createState() => _SvgPreviewScreenState();
}

class _SvgPreviewScreenState extends State<SvgPreviewScreen>
    with TargetControllerState<SvgPreviewScreen, SvgPreviewController> {
  SvgPreviewController get c => controller;
  @override
  Object identityOf(SvgPreviewScreen page) => (page.pathLabel, page.svgContent);
  @override
  SvgPreviewController createController() => SvgPreviewController();
  Future<void> _handleDownload() async {
    final callback = widget.onDownload;
    if (callback != null) await c.download(() => callback(context));
  }

  bool get _withinBudget =>
      withinByteBudget(widget.svgContent, maxInteractiveHtmlPreviewBytes);

  bool get _hasValidSvgRoot => widget.svgContent.toLowerCase().contains('<svg');

  @override
  Widget buildPage(BuildContext context, SvgPreviewController c) {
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
          if (!c.showSource && _withinBudget && _hasValidSvgRoot)
            IconButton(
              tooltip: context.tr('切换画布底色'),
              onPressed: c.cycleCanvasTone,
              icon: Icon(switch (c.canvasTone) {
                SvgCanvasTone.adaptive => Icons.contrast_rounded,
                SvgCanvasTone.light => Icons.light_mode_outlined,
                SvgCanvasTone.dark => Icons.dark_mode_outlined,
              }),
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
        content: widget.svgContent,
        path: widget.pathLabel,
      );
    }
    if (!_withinBudget) {
      return _buildNotice(
        context,
        icon: Icons.insert_drive_file_outlined,
        message: context.tr('该 SVG 文件超过 5 MB 预览上限，请查看源码或下载到本地打开。'),
      );
    }
    if (!_hasValidSvgRoot) {
      return _buildNotice(
        context,
        icon: Icons.broken_image_outlined,
        message: context.tr('无法解析此 SVG 图形，请切换源码查看。'),
      );
    }

    final tokens = context.appThemeTokens;
    final canvasBg = switch (c.canvasTone) {
      SvgCanvasTone.adaptive => tokens.surfaceSoft,
      SvgCanvasTone.light => Colors.white,
      SvgCanvasTone.dark => const Color(0xFF141820),
    };

    return ColoredBox(
      color: canvasBg,
      child: InteractiveViewer(
        transformationController: c.transformController,
        minScale: 0.25,
        maxScale: 6.0,
        boundaryMargin: const EdgeInsets.all(160),
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: SvgPicture.string(
              widget.svgContent,
              fit: BoxFit.contain,
              errorBuilder: (ctx, error, stack) => _buildNotice(
                ctx,
                icon: Icons.broken_image_outlined,
                message: ctx.tr('无法解析此 SVG 图形，请切换源码查看。'),
              ),
            ),
          ),
        ),
      ),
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
}
