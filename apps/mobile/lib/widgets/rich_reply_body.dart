import 'dart:convert';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:markdown/markdown.dart' as md;
import '../features/session_detail/state/conversation_access.dart';
import '../l10n/app_text.dart';
import '../theme/app_text_scale.dart';
import '../models/auth_config.dart';
import '../models/latex_syntax.dart';
import '../models/reply_strong_syntax.dart';
import '../models/reply_text_style.dart';
import '../models/reply_html.dart';
import '../screens/botgroup_html_preview_screen.dart';
import '../screens/drawio_preview_screen.dart';
import 'latex_math_view.dart';
import 'reply_code_block.dart';
import 'reply_markdown_ast.dart';
import 'reply_markdown_table.dart';

class RichReplyBody extends StatefulWidget {
  const RichReplyBody({
    super.key,
    required this.text,
    required this.styleSheet,
    required this.onTapLink,
    required this.builders,
    required this.sizedImageBuilder,
    required this.ink,
    required this.paper,
    required this.allowHtmlPreview,
    this.gatewayConfig,
    this.gatewayApi = const GatewayApi(),
    this.htmlWebViewBuilder,
    this.drawioBundleFetcher,
    this.extraInlineSyntaxes = const [],
    this.syntaxCacheKey,
    this.selectable = true,
  });
  final String text;
  final MarkdownStyleSheet styleSheet;
  final MarkdownTapLinkCallback onTapLink;
  final Map<String, MarkdownElementBuilder> builders;
  final MarkdownSizedImageBuilder sizedImageBuilder;
  final Color ink, paper;
  final bool allowHtmlPreview;
  final AuthConfig? gatewayConfig;
  final GatewayApi gatewayApi;
  final BotGroupHtmlWebViewBuilder? htmlWebViewBuilder;
  final DrawioBundleFetcher? drawioBundleFetcher;
  final List<md.InlineSyntax> extraInlineSyntaxes;
  final String? syntaxCacheKey;
  final bool selectable;
  @override
  State<RichReplyBody> createState() => _RichReplyBodyState();
}

class _RichReplyBodyState extends State<RichReplyBody>
    implements MarkdownBuilderDelegate {
  final _links = <TapGestureRecognizer>[];
  String? _lastText;
  String? _lastSyntaxCacheKey;
  List<md.Node>? _ast;
  md.Document? _document;
  void _clearLinks() {
    for (final l in _links) {
      l.dispose();
    }
    _links.clear();
  }

  @override
  void dispose() {
    _clearLinks();
    super.dispose();
  }

  @override
  GestureRecognizer createLink(String text, String? href, String title) {
    final r = TapGestureRecognizer()
      ..onTap = () => widget.onTapLink(text, href, title);
    _links.add(r);
    return r;
  }

  // 独立代码块没有可继承的行内父节点，显式合并正文字号、字重和颜色。
  TextStyle? _blockCodeStyle(MarkdownStyleSheet sheet) =>
      sheet.p?.merge(sheet.code) ?? sheet.code;

  @override
  TextSpan formatText(MarkdownStyleSheet styleSheet, String code) =>
      TextSpan(text: code, style: _blockCodeStyle(styleSheet));
  @override
  Widget build(BuildContext context) {
    _clearLinks();
    // 仅给正文排版传入阅读字号，代码预览和复制等操作沿用控件字号。
    final scaler = AppTextScale.bodyOf(context);
    final text = widget.text,
        sheet = widget.styleSheet.copyWith(textScaler: scaler),
        dark = Theme.of(context).brightness == Brightness.dark;
    if (startsHtmlDocument(text)) {
      _ast = null;
      _document = null;
      _lastText = null;
      return ReplyCodeBlock(
        source: text,
        language: 'html',
        style: _blockCodeStyle(sheet),
        highlight: text.length <= 16384 ? 'xml' : null,
        preview: widget.allowHtmlPreview && completeHtmlDocument(text),
        gatewayConfig: widget.gatewayConfig,
        gatewayApi: widget.gatewayApi,
        htmlWebViewBuilder: widget.htmlWebViewBuilder,
        drawioBundleFetcher: widget.drawioBundleFetcher,
      );
    }
    try {
      // 每个气泡只缓存当前文本的一棵未着色语法树，主题、会话刷新或链接回调变化不触发重新解析。
      final effectiveSyntaxKey =
          widget.syntaxCacheKey ??
          (widget.extraInlineSyntaxes.isEmpty
              ? ''
              : '${widget.extraInlineSyntaxes.length}');
      if (_lastText != text || _lastSyntaxCacheKey != effectiveSyntaxKey) {
        _lastText = text;
        _lastSyntaxCacheKey = effectiveSyntaxKey;
        _ast = null;
        _document = null;
        if (withinReplyBudget(text)) {
          _document = md.Document(
            extensionSet: md.ExtensionSet.gitHubWeb,
            encodeHtml: false,
            blockSyntaxes: [
              const ReplyFenceSyntax(),
              const LatexBlockSyntax(),
            ],
            inlineSyntaxes: [
              ...widget.extraInlineSyntaxes,
              LatexInlineSyntax(),
              ReplyStyleSyntax(),
              ReplyAsteriskSyntax(),
            ],
          );
          _ast = _document!.parseLines(const LineSplitter().convert(text));
        }
      }
      if (_ast == null) {
        return widget.selectable
            ? SelectableText(text, textScaler: scaler)
            : Text(text, textScaler: scaler);
      }
      final nodes = ReplyMarkdownAst(
        sheet,
        widget.ink,
        widget.paper,
        dark,
        _document!,
      ).convert(_ast!);
      final builders = {
        ...widget.builders,
        'rc-alert': _AlertBuilder(widget.paper),
        'rc-math-inline': _LatexInlineBuilder(
          widget.ink,
          sheet.p?.fontSize ?? 14.5,
        ),
        'pre': ReplyCodeBuilder(
          _blockCodeStyle(sheet),
          allowHtmlPreview: widget.allowHtmlPreview,
          foregroundColor: widget.ink,
          gatewayConfig: widget.gatewayConfig,
          gatewayApi: widget.gatewayApi,
          htmlWebViewBuilder: widget.htmlWebViewBuilder,
          drawioBundleFetcher: widget.drawioBundleFetcher,
        ),
      };
      MarkdownBuilder newBuilder() => MarkdownBuilder(
        delegate: this,
        selectable: widget.selectable,
        styleSheet: sheet,
        imageDirectory: null,
        sizedImageBuilder: widget.sizedImageBuilder,
        checkboxBuilder: null,
        bulletBuilder: null,
        paddingBuilders: {},
        fitContent: false,
        softLineBreak: true,
        listItemCrossAxisAlignment: MarkdownListItemCrossAxisAlignment.start,
        builders: builders,
      );
      // 表格和正文共用样式、链接回调；独立 visitor 不会清空外层正在构建的段落。
      late final tableBuilder = newBuilder();
      builders['section'] = ReplyTableBuilder(
        sheet,
        (table) => tableBuilder.build([table]).single as Table,
      );
      final blocks = newBuilder().build(nodes);
      return Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: blocks,
      );
    } on FormatException {
      return SelectableText(text, textScaler: scaler);
    } on StackOverflowError {
      return SelectableText(text, textScaler: scaler);
    }
  }
}

class _AlertBuilder extends MarkdownElementBuilder {
  _AlertBuilder(this.paper);
  final Color paper;
  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    final alert = replyAlerts[element.textContent];
    if (alert == null) return null;
    final color = readableReplyColor(Color(0xff000000 | alert.$3), paper);
    return Text.rich(
      TextSpan(
        children: [
          WidgetSpan(
            alignment: PlaceholderAlignment.middle,
            child: Icon(alert.$2, size: 16, color: color),
          ),
          TextSpan(
            text: ' ${context.tr(alert.$1)}',
            style: TextStyle(color: color, fontWeight: FontWeight.bold),
          ),
        ],
      ),
    );
  }
}

class _LatexInlineBuilder extends MarkdownElementBuilder {
  _LatexInlineBuilder(this.color, this.fontSize);

  final Color color;
  final double fontSize;

  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    final latex = element.attributes['latex'] ?? '';
    if (latex.isEmpty) return null;
    final effectiveColor = preferredStyle?.color ?? parentStyle?.color ?? color;
    final effectiveSize =
        preferredStyle?.fontSize ?? parentStyle?.fontSize ?? fontSize;
    return Text.rich(
      WidgetSpan(
        alignment: PlaceholderAlignment.middle,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 2),
          child: LatexMathView(
            latex: latex,
            color: effectiveColor,
            fontSize: effectiveSize,
            inline: true,
          ),
        ),
      ),
    );
  }
}
