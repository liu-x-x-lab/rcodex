import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:markdown/markdown.dart' as md;
import '../routing/app_router.dart';
import '../features/session_detail/state/preview_access.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/mermaid_svg_renderer.dart';
import '../models/reply_html.dart';
import '../screens/botgroup_html_preview_screen.dart';
import '../screens/drawio_preview_screen.dart';
import '../utils/app_haptics.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'code_page_content.dart' show codeScopeColor;
import 'latex_math_view.dart';
import 'reply_diagram_block.dart';
import 'reply_markdown_ast.dart' show ReplyCodeElement;

class ReplyCodeBuilder extends MarkdownElementBuilder {
  ReplyCodeBuilder(
    this.style, {
    required this.allowHtmlPreview,
    required this.foregroundColor,
    this.gatewayConfig,
    this.gatewayApi = const GatewayApi(),
    this.htmlWebViewBuilder,
    this.drawioBundleFetcher,
  });
  final TextStyle? style;
  final bool allowHtmlPreview;
  final Color foregroundColor;
  final AuthConfig? gatewayConfig;
  final GatewayApi gatewayApi;
  final BotGroupHtmlWebViewBuilder? htmlWebViewBuilder;
  final DrawioBundleFetcher? drawioBundleFetcher;
  int _blocks = 0;
  int _diagrams = 0;
  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    if (element is! ReplyCodeElement) return null;
    final language = element.language, raw = element.source;

    if (element.isMathBlock ||
        (element.closed &&
            isLatexFenceLanguage(language) &&
            raw.trim().isNotEmpty)) {
      return LatexMathBlockCard(
        latex: raw,
        foregroundColor: foregroundColor,
        codeStyle: style,
        showHeader: !element.isMathBlock,
        languageLabel: language,
      );
    }

    if (element.closed &&
        isPreviewableSvgFence(language, raw) &&
        _diagrams < 6) {
      _diagrams += 1;
      return ReplyDiagramBlock(
        kind: InlineDiagramKind.svg,
        source: raw,
        language: language,
        codeStyle: style,
      );
    }

    if (element.closed &&
        isMermaidFenceLanguage(language) &&
        withinMermaidBudget(raw) &&
        _diagrams < 6) {
      _diagrams += 1;
      return ReplyDiagramBlock(
        kind: InlineDiagramKind.mermaid,
        source: raw,
        language: language,
        codeStyle: style,
      );
    }

    final drawioPreview =
        element.closed && isPreviewableDrawioFence(language, raw);
    final htmlPreview =
        allowHtmlPreview &&
        element.closed &&
        isPreviewableHtmlFence(language, raw);

    final lang =
        codeLanguageForPath('x.$language') ??
        switch (language) {
          'javascript' ||
          'typescript' ||
          'python' ||
          'rust' ||
          'kotlin' ||
          'csharp' ||
          'markdown' => language,
          'drawio' || 'mxfile' => 'xml',
          _ => null,
        };
    final allowHighlight = ++_blocks <= 12 && raw.length <= 16384;
    return ReplyCodeBlock(
      source: raw,
      language: language,
      highlight: allowHighlight ? lang : null,
      style: style,
      preview: htmlPreview,
      htmlWrapFragment: htmlPreview && !completeHtmlDocument(raw),
      drawioPreview: drawioPreview,
      gatewayConfig: gatewayConfig,
      gatewayApi: gatewayApi,
      htmlWebViewBuilder: htmlWebViewBuilder,
      drawioBundleFetcher: drawioBundleFetcher,
    );
  }
}

class ReplyCodeBlock extends StatefulWidget {
  const ReplyCodeBlock({
    super.key,
    required this.source,
    required this.language,
    this.highlight,
    this.style,
    this.preview = false,
    this.htmlWrapFragment = false,
    this.drawioPreview = false,
    this.gatewayConfig,
    this.gatewayApi = const GatewayApi(),
    this.htmlWebViewBuilder,
    this.drawioBundleFetcher,
  });
  final String source, language;
  final String? highlight;
  final TextStyle? style;
  final bool preview;
  final bool htmlWrapFragment;
  final bool drawioPreview;
  final AuthConfig? gatewayConfig;
  final GatewayApi gatewayApi;
  final BotGroupHtmlWebViewBuilder? htmlWebViewBuilder;
  final DrawioBundleFetcher? drawioBundleFetcher;
  @override
  State<ReplyCodeBlock> createState() => _ReplyCodeBlockState();
}

class _ReplyCodeBlockState extends State<ReplyCodeBlock> {
  late List<CodeSyntaxToken> _tokens;
  void _highlight() {
    final lang = widget.highlight;
    _tokens = lang == null ? const [] : highlightCode(widget.source, lang);
  }

  @override
  void initState() {
    super.initState();
    _highlight();
  }

  @override
  void didUpdateWidget(ReplyCodeBlock oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.highlight != widget.highlight ||
        oldWidget.source != widget.source) {
      _highlight();
    }
  }

  @override
  Widget build(BuildContext context) {
    final source = widget.source,
        language = widget.language,
        preview = widget.preview,
        style = widget.style;
    final spans = <InlineSpan>[];
    var at = 0;
    for (final token in _tokens) {
      if (token.start > at) {
        spans.add(TextSpan(text: source.substring(at, token.start)));
      }
      spans.add(
        TextSpan(
          text: source.substring(token.start, token.end),
          style: TextStyle(
            color: codeScopeColor(token.scope, Theme.of(context).brightness),
          ),
        ),
      );
      at = token.end;
    }
    if (at < source.length) spans.add(TextSpan(text: source.substring(at)));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                language.isEmpty ? context.tr('代码') : language,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
            if (preview)
              IconButton(
                tooltip: context.tr('网页预览'),
                icon: const Icon(Icons.web_asset_outlined, size: 20),
                onPressed: () => unawaited(
                  AppRouter.pushPage<void>(
                    context,
                    (_) => BotGroupHtmlPreviewScreen(
                      title: context.tr('网页预览'),
                      pathLabel:
                          'preview.${language.isEmpty ? 'html' : language}',
                      htmlContent: source,
                      wrapFragment: widget.htmlWrapFragment,
                      webViewBuilder: widget.htmlWebViewBuilder,
                    ),
                  ),
                ),
              ),
            if (widget.drawioPreview)
              IconButton(
                tooltip: context.tr('图表预览'),
                icon: const Icon(Icons.account_tree_outlined, size: 20),
                onPressed: () => unawaited(
                  AppRouter.pushPage<void>(
                    context,
                    (_) => DrawioPreviewScreen(
                      title: 'Draw.io',
                      pathLabel: 'diagram.drawio',
                      diagramContent: source,
                      gatewayConfig: widget.gatewayConfig,
                      gatewayApi: widget.gatewayApi,
                      bundleFetcher: widget.drawioBundleFetcher,
                    ),
                  ),
                ),
              ),
            _AnimatedCodeCopyButton(source: source),
          ],
        ),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
          child: SelectableText.rich(TextSpan(style: style, children: spans)),
        ),
      ],
    );
  }
}

class _AnimatedCodeCopyButton extends StatefulWidget {
  const _AnimatedCodeCopyButton({required this.source});

  final String source;

  @override
  State<_AnimatedCodeCopyButton> createState() =>
      _AnimatedCodeCopyButtonState();
}

class _AnimatedCodeCopyButtonState extends State<_AnimatedCodeCopyButton>
    with SingleTickerProviderStateMixin {
  bool _copied = false;
  Timer? _resetTimer;
  late final AnimationController _rePulseController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 200),
  );

  @override
  void dispose() {
    _resetTimer?.cancel();
    _rePulseController.dispose();
    super.dispose();
  }

  Future<void> _handleCopy() async {
    await Clipboard.setData(ClipboardData(text: widget.source));
    if (!mounted) return;
    AppHaptics.confirm();
    if (_copied) {
      // 1.5s 确认期内再点仅静默更新剪贴板并微弹对勾，不重播反复翻转。
      _rePulseController.forward(from: 0);
      return;
    }
    setState(() => _copied = true);
    _resetTimer?.cancel();
    _resetTimer = Timer(const Duration(milliseconds: 1500), () {
      if (mounted) {
        setState(() => _copied = false);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final motion = tokens.motion;
    final reduced = AppMotion.isReduced(context);
    final swapDuration = AppMotion.resolveCrossFade(
      context,
      normal: AppMotion.bouncyDuration,
    );

    return Tooltip(
      message: context.tr('复制代码'),
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: _handleCopy,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              AnimatedSwitcher(
                duration: AppMotion.resolveCrossFade(
                  context,
                  normal: AppMotion.snappyDuration,
                ),
                switchInCurve: AppMotion.snappyCurve,
                switchOutCurve: AppMotion.exitCurve,
                transitionBuilder: (child, animation) {
                  if (reduced) {
                    return FadeTransition(opacity: animation, child: child);
                  }
                  return FadeTransition(
                    opacity: animation,
                    child: SlideTransition(
                      position: Tween<Offset>(
                        begin: const Offset(0.25, 0),
                        end: Offset.zero,
                      ).animate(animation),
                      child: child,
                    ),
                  );
                },
                child: _copied
                    ? Container(
                        key: const ValueKey('code-copy-pill'),
                        margin: const EdgeInsets.only(right: 6),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 7,
                          vertical: 2,
                        ),
                        decoration: ShapeDecoration(
                          color: tokens.successSoft,
                          shape: const StadiumBorder(),
                        ),
                        child: Text(
                          context.tr('已复制'),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                fontSize: 11.5,
                                color: motion.ringSuccess,
                                fontWeight: FontWeight.w600,
                              ),
                        ),
                      )
                    : const SizedBox.shrink(
                        key: ValueKey('code-copy-pill-empty'),
                      ),
              ),
              AnimatedBuilder(
                animation: _rePulseController,
                builder: (context, child) {
                  final pulse = _rePulseController.isAnimating
                      ? 1.0 +
                            0.15 * math.sin(_rePulseController.value * math.pi)
                      : 1.0;
                  return Transform.scale(scale: pulse, child: child);
                },
                child: AnimatedSwitcher(
                  duration: swapDuration,
                  switchInCurve: reduced
                      ? Curves.easeOut
                      : AppMotion.bouncyCurve,
                  switchOutCurve: AppMotion.exitCurve,
                  transitionBuilder: (child, animation) {
                    if (reduced) {
                      return FadeTransition(opacity: animation, child: child);
                    }
                    final isCheck =
                        child.key == const ValueKey('code-copy-check');
                    final scale = Tween<double>(
                      begin: 0.4,
                      end: 1.0,
                    ).animate(animation);
                    final turns = isCheck
                        ? Tween<double>(begin: -0.083, end: 0.0).animate(
                            animation,
                          ) // -30° -> 0°
                        : Tween<double>(
                            begin: 0.125,
                            end: 0.0,
                          ).animate(animation); // +45° out
                    return FadeTransition(
                      opacity: animation,
                      child: RotationTransition(
                        turns: turns,
                        child: ScaleTransition(scale: scale, child: child),
                      ),
                    );
                  },
                  child: _copied
                      ? Icon(
                          Icons.check_rounded,
                          key: const ValueKey('code-copy-check'),
                          size: 16,
                          color: motion.ringSuccess,
                        )
                      : Icon(
                          Icons.copy_outlined,
                          key: const ValueKey('code-copy-icon'),
                          size: 15,
                          color: tokens.textMuted,
                        ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
