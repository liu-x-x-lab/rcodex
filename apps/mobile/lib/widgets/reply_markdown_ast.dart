import 'package:flutter/material.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:markdown/markdown.dart' as md;
import '../models/reply_text_style.dart';
import '../models/reply_html.dart';

const replyAlerts = {
  'note': ('提示', Icons.info_outline, 0x24639a),
  'tip': ('建议', Icons.lightbulb_outline, 0x24714b),
  'important': ('重要', Icons.priority_high, 0x71459b),
  'warning': ('警告', Icons.warning_amber, 0x955900),
  'caution': ('注意', Icons.error_outline, 0xa23535),
};

class ReplyFenceSyntax extends md.FencedCodeBlockSyntax {
  const ReplyFenceSyntax();
  @override
  md.Node parse(md.BlockParser parser) {
    final marker = RegExp(
      r'^ {0,3}(`{3,}|~{3,})',
    ).firstMatch(parser.current.content)?.group(1);
    final node = super.parse(parser);
    if (marker == null || node is! md.Element) return node;
    // CommonMark 对未闭合围栏也生成 pre；记录解析器实际消耗的结束行，避免误给预览。
    parser.retreat();
    final last = parser.current.content;
    parser.advance();
    if (RegExp(
          r'^ {0,3}(`{3,}|~{3,})[ \t]*$',
        ).firstMatch(last)?.group(1)?.startsWith(marker) ==
        true) {
      node.attributes['reply-fence-closed'] = 'true';
    }
    return node;
  }
}

/// flutter_markdown 的块构建器仍会遍历子行内节点；源码由代码组件独占，不再交给它二次遍历。
class ReplyCodeElement extends md.Element {
  ReplyCodeElement(
    this.source,
    this.language,
    this.closed, {
    this.isMathBlock = false,
  }) : super.empty('pre');
  final String source, language;
  final bool closed;
  final bool isMathBlock;
}

/// 用现成的块级 section 占位；表内行内节点由 MarkdownBuilder 渲染一次。
class ReplyTableElement extends md.Element {
  ReplyTableElement(this.table) : super.empty('section');
  final md.Element table;
}

bool withinReplyBudget(String text) {
  if (text.length > 262144) return false;
  var lines = 0, rows = 0, width = 0, priorCells = 0;
  for (final line in text.split('\n')) {
    if (++lines > 4096 || _deepQuote.hasMatch(line)) return false;
    if (!line.contains('|')) {
      priorCells += rows * width;
      rows = 0;
      width = 0;
      continue;
    }
    var count = 0;
    for (final c in line.codeUnits) {
      if (c == 124 && ++count > 64) return false;
    }
    if (count > width) width = count;
    if (priorCells + ++rows * width > 6000) return false;
  }
  return true;
}

final _deepQuote = RegExp(r'^(?: {0,3}>[ \t]?){49}');

/// 在已解析的 AST 上配对颜色标记；代码和转义字符不会被第二次当成标记处理。
class ReplyMarkdownAst {
  ReplyMarkdownAst(
    this.sheet,
    this.foreground,
    this.surface,
    this.dark,
    this.document,
  );
  final MarkdownStyleSheet sheet;
  final md.Document document;
  final Color foreground, surface;
  final bool dark;
  int _styles = 0, _nodes = 0;
  List<md.Node> convert(
    List<md.Node> nodes, {
    Color? ink,
    Color? paper,
    int depth = 0,
  }) {
    if (depth > 48) throw const FormatException('reply_depth');
    final out = <md.Node>[];
    final stack = [
      (tag: '', children: out, fg: ink ?? foreground, bg: paper ?? surface),
    ];
    for (final n in nodes) {
      if (++_nodes > 6000) throw const FormatException('reply_size');
      final p = stack.last;
      if (n is md.Text && depth == 0) {
        final raw = n.textContent;
        if (startsHtmlDocument(raw)) {
          p.children.add(ReplyCodeElement(raw, 'html', true));
        } else if (completeSvgDocument(raw)) {
          p.children.add(ReplyCodeElement(raw, 'svg', true));
        } else {
          // markdown 把块级 HTML 作为顶层文本返回，Flutter 默认会忽略它。至少保留可读源码。
          final opening = RegExp(
            r'^\s*(<[^<>\n]{1,240}>)',
          ).firstMatch(raw)?.group(1);
          final styled =
              opening != null && parseReplyDecoration(opening) != null;
          p.children.add(
            md.Element(
              'p',
              styled
                  ? convert(document.parseInline(raw), depth: 1)
                  : [md.Text(raw)],
            ),
          );
        }
        continue;
      }
      if (n is md.Element && n.tag == 'rc-math-block') {
        p.children.add(
          ReplyCodeElement(
            n.attributes['latex'] ?? '',
            'math',
            true,
            isMathBlock: true,
          ),
        );
        continue;
      }
      if (n is md.Element && n.tag == 'rc-math-inline') {
        p.children.add(n);
        continue;
      }
      if (n is! md.Element || n.tag == 'code') {
        p.children.add(n);
        continue;
      }
      final code = n.children?.firstOrNull;
      if (n.tag == 'pre' && code is md.Element) {
        p.children.add(
          ReplyCodeElement(
            code.textContent.replaceFirst(RegExp(r'\n$'), ''),
            (code.attributes['class'] ?? '')
                .replaceFirst('language-', '')
                .split(' ')
                .first
                .toLowerCase(),
            n.attributes['reply-fence-closed'] == 'true',
          ),
        );
        continue;
      }
      if (n.tag == 'rc-style-marker') {
        final raw = n.textContent, d = parseReplyDecoration(raw);
        if (d == null ||
            (d.close && p.tag != d.tag) ||
            (!d.close && stack.length >= 17)) {
          p.children.add(md.Text(raw));
          continue;
        }
        if (d.close) {
          stack.removeLast();
          continue;
        }
        final bg =
            d.bg ??
            (d.tag == 'mark'
                ? (dark ? const Color(0xff594519) : const Color(0xffffedaa))
                : p.bg);
        final colored = d.fg != null || d.bg != null || d.tag == 'mark';
        final fg = colored ? readableReplyColor(d.fg ?? p.fg, bg) : p.fg;
        final tag = 'rc-inline-${_styles++}', children = <md.Node>[];
        sheet.styles[tag] = TextStyle(
          color: colored ? fg : null,
          backgroundColor: d.bg != null || d.tag == 'mark' ? bg : null,
          fontWeight: d.bold ? FontWeight.bold : null,
          fontStyle: {'i', 'em'}.contains(d.tag) ? FontStyle.italic : null,
          decoration: {'del', 's'}.contains(d.tag)
              ? TextDecoration.lineThrough
              : d.tag == 'u'
              ? TextDecoration.underline
              : null,
        );
        p.children.add(md.Element(tag, children));
        stack.add((tag: d.tag, children: children, fg: fg, bg: bg));
        continue;
      }
      final children = n.children;
      if (children == null) {
        p.children.add(n);
        continue;
      }
      final cls = n.attributes['class'] ?? '';
      final quote = sheet.blockquoteDecoration;
      final quoteBg = quote is BoxDecoration && quote.color != null
          ? Color.alphaBlend(quote.color!, p.bg)
          : p.bg;
      if (n.tag == 'div' && cls.startsWith('markdown-alert markdown-alert-')) {
        final tone = cls.split('-').last;
        if (replyAlerts.containsKey(tone)) {
          p.children.add(
            md.Element('blockquote', [
              md.Element('p', [md.Element.text('rc-alert', tone)]),
              ...convert(
                children.skip(1).toList(),
                ink: p.fg,
                paper: quoteBg,
                depth: depth + 1,
              ),
            ]),
          );
          continue;
        }
      }
      final e = md.Element(
        // 避免自定义 a builder 跳过 flutter_markdown 内部链接手势出栈。
        n.tag == 'a' ? 'rc-link' : n.tag,
        convert(
          children,
          ink: p.fg,
          paper: n.tag == 'blockquote' ? quoteBg : p.bg,
          depth: depth + 1,
        ),
      );
      e.attributes.addAll(n.attributes);
      p.children.add(e.tag == 'table' ? ReplyTableElement(e) : e);
    }
    return out;
  }
}
