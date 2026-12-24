import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../routing/app_router.dart';
import '../l10n/app_text.dart';
import '../models/mermaid_svg_renderer.dart';
import '../screens/mermaid_preview_screen.dart';
import '../screens/svg_preview_screen.dart';
import '../theme/app_theme_tokens.dart';
import 'app_toast.dart';

enum InlineDiagramKind { svg, mermaid }

/// 消息气泡内嵌的 SVG / Mermaid 渲染块：
/// 默认展示紧凑可视化预览（点击可进入全屏缩放），并支持一键切换源码与复制。
class ReplyDiagramBlock extends StatefulWidget {
  const ReplyDiagramBlock({
    super.key,
    required this.kind,
    required this.source,
    required this.language,
    this.codeStyle,
  });

  final InlineDiagramKind kind;
  final String source;
  final String language;
  final TextStyle? codeStyle;

  @override
  State<ReplyDiagramBlock> createState() => _ReplyDiagramBlockState();
}

class _ReplyDiagramBlockState extends State<ReplyDiagramBlock> {
  bool _showSource = false;

  void _openFullscreen(BuildContext context) {
    if (widget.kind == InlineDiagramKind.svg) {
      unawaited(
        AppRouter.pushPage<void>(
          context,
          (_) => SvgPreviewScreen(
            title: 'SVG',
            pathLabel: 'diagram.svg',
            svgContent: widget.source,
          ),
        ),
      );
      return;
    }
    unawaited(
      AppRouter.pushPage<void>(
        context,
        (_) => MermaidPreviewScreen(
          title: 'Mermaid',
          pathLabel: 'diagram.mmd',
          mermaidSource: widget.source,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final label = widget.language.isEmpty
        ? (widget.kind == InlineDiagramKind.svg ? 'svg' : 'mermaid')
        : widget.language;

    MermaidRenderResult? mermaidResult;
    String? svgPayload;
    String? unavailableReason;
    if (!_showSource) {
      if (widget.kind == InlineDiagramKind.svg) {
        svgPayload = widget.source;
      } else {
        mermaidResult = renderMermaidToSvg(widget.source, dark: dark);
        if (mermaidResult.supported && mermaidResult.svg != null) {
          svgPayload = mermaidResult.svg;
        } else {
          unavailableReason = mermaidResult.errorMessage;
        }
      }
    }

    return Container(
      margin: const EdgeInsets.symmetric(vertical: 4),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: tokens.textMuted,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              IconButton(
                tooltip: _showSource ? context.tr('预览') : context.tr('源码'),
                visualDensity: VisualDensity.compact,
                icon: Icon(
                  _showSource ? Icons.visibility_outlined : Icons.code_rounded,
                  size: 18,
                  color: tokens.textSecondary,
                ),
                onPressed: () => setState(() => _showSource = !_showSource),
              ),
              if (svgPayload != null)
                IconButton(
                  tooltip: context.tr('全屏查看'),
                  visualDensity: VisualDensity.compact,
                  icon: Icon(
                    Icons.open_in_full_rounded,
                    size: 17,
                    color: tokens.textSecondary,
                  ),
                  onPressed: () => _openFullscreen(context),
                ),
              IconButton(
                tooltip: context.tr('复制代码'),
                visualDensity: VisualDensity.compact,
                icon: Icon(
                  Icons.copy_outlined,
                  size: 17,
                  color: tokens.textSecondary,
                ),
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: widget.source));
                  if (context.mounted) {
                    AppToast.showSuccess(context, context.tr('已复制'));
                  }
                },
              ),
            ],
          ),
          if (_showSource)
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
              child: SelectableText(
                widget.source,
                style:
                    widget.codeStyle ??
                    TextStyle(
                      fontFamily: 'JetBrainsMono',
                      fontFamilyFallback: const ['monospace'],
                      color: tokens.textPrimary,
                    ),
              ),
            )
          else if (svgPayload != null)
            InkWell(
              borderRadius: const BorderRadius.vertical(
                bottom: Radius.circular(10),
              ),
              onTap: () => _openFullscreen(context),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(10, 0, 10, 10),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(
                    minHeight: 72,
                    maxHeight: 260,
                  ),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: SvgPicture.string(
                      svgPayload,
                      fit: BoxFit.contain,
                      errorBuilder: (ctx, error, stack) => Padding(
                        padding: const EdgeInsets.all(14),
                        child: Text(
                          ctx.tr('无法解析此图形，可切换源码查看。'),
                          textAlign: TextAlign.center,
                          style: Theme.of(ctx).textTheme.bodySmall?.copyWith(
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            )
          else
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 2, 12, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    context.tr(unavailableReason ?? '暂不支持在线预览此图表类型，可切换查看源码。'),
                    style: Theme.of(
                      context,
                    ).textTheme.bodySmall?.copyWith(color: tokens.textMuted),
                  ),
                  const SizedBox(height: 8),
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: SelectableText(
                      widget.source,
                      style: widget.codeStyle,
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
