import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:markdown/markdown.dart' as md;

import 'reply_markdown_ast.dart' show ReplyTableElement;

class ReplyTableBuilder extends MarkdownElementBuilder {
  ReplyTableBuilder(this.sheet, this.buildTable);
  final MarkdownStyleSheet sheet;
  final Table Function(md.Element) buildTable;

  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    if (element is! ReplyTableElement) return null;
    final table = buildTable(element.table);
    final count = table.children.first.children.length;
    final weights = List.filled(count, 1);
    // 表头和前五行足以区分短标签与长说明；不逐格测量整张表的文字宽度。
    final rows = (element.table.children ?? [])
        .whereType<md.Element>()
        .expand((section) => section.children!.whereType<md.Element>())
        .take(6);
    for (final row in rows) {
      final cells = row.children!;
      for (var i = 0; i < count; i++) {
        weights[i] = math.max(weights[i], _sampleLength(cells[i], 48));
      }
    }
    final total = weights.reduce((a, b) => a + b);
    return Padding(
      padding: sheet.tablePadding ?? EdgeInsets.zero,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final font = (sheet.textScaler ?? MediaQuery.textScalerOf(context))
              .scale(sheet.tableBody?.fontSize ?? 14);
          final minColumn =
              (sheet.tableCellsPadding?.horizontal ?? 0) + font * 5;
          final overflow = count * minColumn > constraints.maxWidth;
          final width = overflow || !constraints.hasBoundedWidth
              ? math.max(minColumn, 148.0) * count
              : constraints.maxWidth;
          final spare = width - minColumn * count;
          final fitted = Table(
            border: table.border,
            defaultVerticalAlignment: table.defaultVerticalAlignment,
            columnWidths: {
              for (var i = 0; i < count; i++)
                i: FixedColumnWidth(minColumn + spare * weights[i] / total),
            },
            children: table.children,
          );
          return overflow ? _ScrollingTable(child: fitted) : fitted;
        },
      ),
    );
  }
}

int _sampleLength(md.Node node, int remaining) {
  if (node is md.Text) return math.min(remaining, node.text.length);
  var length = 0;
  if (node is md.Element && node.children != null) {
    for (final child in node.children!) {
      length += _sampleLength(child, remaining - length);
      if (length == remaining) break;
    }
  }
  return length;
}

class _ScrollingTable extends StatefulWidget {
  const _ScrollingTable({required this.child});
  final Widget child;
  @override
  State<_ScrollingTable> createState() => _ScrollingTableState();
}

class _ScrollingTableState extends State<_ScrollingTable> {
  final _controller = ScrollController();
  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scrollbar(
    controller: _controller,
    child: SingleChildScrollView(
      controller: _controller,
      scrollDirection: Axis.horizontal,
      child: widget.child,
    ),
  );
}
