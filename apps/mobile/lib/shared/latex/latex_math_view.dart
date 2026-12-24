import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../l10n/app_text.dart';
import '../../models/latex_math_parser.dart';
import '../../theme/app_theme_tokens.dart';
import '../../widgets/app_toast.dart';

part 'latex_node_renderer.dart';
part 'latex_math_decorations.dart';

/// 离线 LaTeX 数学公式渲染组件（支持行内与块级公式）。
class LatexMathView extends StatelessWidget {
  const LatexMathView({
    super.key,
    required this.latex,
    required this.color,
    this.fontSize = 15.0,
    this.inline = false,
  });

  final String latex;
  final Color color;
  final double fontSize;
  final bool inline;

  @override
  Widget build(BuildContext context) {
    final ast = parseLatexMath(latex);
    return _LatexNodeWidget(
      node: ast,
      color: color,
      fontSize: fontSize,
      inline: inline,
    );
  }
}

/// 块级 LaTeX 公式容器：横向防溢出滚动、支持复制源码与源码切换。
class LatexMathBlockCard extends StatefulWidget {
  const LatexMathBlockCard({
    super.key,
    required this.latex,
    required this.foregroundColor,
    required this.codeStyle,
    this.showHeader = false,
    this.languageLabel = 'math',
  });

  final String latex;
  final Color foregroundColor;
  final TextStyle? codeStyle;
  final bool showHeader;
  final String languageLabel;

  @override
  State<LatexMathBlockCard> createState() => _LatexMathBlockCardState();
}

class _LatexMathBlockCardState extends State<LatexMathBlockCard> {
  bool _showSource = false;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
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
                  widget.showHeader ? widget.languageLabel : 'LaTeX',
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
                  _showSource ? Icons.functions_rounded : Icons.code_rounded,
                  size: 17,
                  color: tokens.textSecondary,
                ),
                onPressed: () => setState(() => _showSource = !_showSource),
              ),
              IconButton(
                tooltip: context.tr('复制代码'),
                visualDensity: VisualDensity.compact,
                icon: Icon(
                  Icons.copy_outlined,
                  size: 16,
                  color: tokens.textSecondary,
                ),
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: widget.latex));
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
                widget.latex,
                style:
                    widget.codeStyle ??
                    TextStyle(
                      fontFamily: 'JetBrainsMono',
                      fontFamilyFallback: const ['monospace'],
                      color: widget.foregroundColor,
                    ),
              ),
            )
          else
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(14, 2, 14, 14),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minWidth: 180),
                child: Align(
                  alignment: Alignment.center,
                  child: LatexMathView(
                    latex: widget.latex,
                    color: widget.foregroundColor,
                    fontSize: 16.5,
                    inline: false,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
