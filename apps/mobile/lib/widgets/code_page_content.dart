import 'package:flutter/material.dart';

import '../features/workspace/state/document_access.dart';
import '../theme/app_theme_tokens.dart';

/// 行号与正文分离，选区和系统复制菜单只处理代码。
class CodePageContent extends StatelessWidget {
  const CodePageContent({
    super.key,
    required this.document,
    required this.pageIndex,
    required this.vertical,
    required this.horizontal,
  });

  final CodeReadDocument document;
  final int pageIndex;
  final ScrollController vertical;
  final ScrollController horizontal;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tokens = context.appThemeTokens;
    final style = TextStyle(
      fontFamily: 'JetBrainsMono',
      fontFamilyFallback: const ['AlibabaPuHuiTi', 'monospace'],
      fontSize: 13,
      height: 1.5,
      color: theme.colorScheme.onSurface,
    );
    final strut = StrutStyle.fromTextStyle(style, forceStrutHeight: true);
    final page = document.pages[pageIndex];
    final rows = document.rows(pageIndex);
    final spans = <InlineSpan>[];
    if (document.isDiff) {
      for (final row in rows) {
        final (color, background) = switch (row.kind) {
          CodeLineKind.added => (tokens.success, tokens.successSoft),
          CodeLineKind.removed => (tokens.danger, tokens.dangerSoft),
          CodeLineKind.hunk => (tokens.commandDiff, tokens.surfaceSoft),
          CodeLineKind.metadata => (tokens.textSecondary, null),
          _ => (null, null),
        };
        spans.add(
          TextSpan(
            text: document.content.substring(row.start, row.end),
            style: TextStyle(color: color, backgroundColor: background),
          ),
        );
      }
    } else {
      var offset = page.start;
      for (final token in document.tokens) {
        if (token.end <= page.start) continue;
        if (token.start >= page.end) break;
        final start = token.start.clamp(page.start, page.end);
        final end = token.end.clamp(page.start, page.end);
        if (start > offset) {
          spans.add(TextSpan(text: document.content.substring(offset, start)));
        }
        spans.add(
          TextSpan(
            text: document.content.substring(start, end),
            style: TextStyle(
              color: codeScopeColor(token.scope, theme.brightness),
            ),
          ),
        );
        offset = end;
      }
      if (offset < page.end) {
        spans.add(TextSpan(text: document.content.substring(offset, page.end)));
      }
    }
    final digits = rows.fold(1, (n, row) {
      final oldLength = (row.oldLine ?? 0).toString().length;
      final newLength = (row.newLine ?? 0).toString().length;
      return [n, oldLength, newLength].reduce((a, b) => a > b ? a : b);
    });
    String gutter(bool old) => rows
        .map((row) {
          final number = old ? row.oldLine : row.newLine;
          return (number?.toString() ?? '').padLeft(digits);
        })
        .join('\n');

    return Directionality(
      textDirection: TextDirection.ltr,
      child: SelectionArea(
        key: ValueKey('code-page-$pageIndex'),
        child: Scrollbar(
          controller: vertical,
          child: SingleChildScrollView(
            key: const ValueKey('code-vertical-scroll'),
            controller: vertical,
            padding: const EdgeInsets.only(top: 8, bottom: 24),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(left: 10, right: 12),
                  child: SelectionContainer.disabled(
                    child: ExcludeSemantics(
                      child: Text(
                        document.isDiff
                            ? [
                                for (var i = 0; i < rows.length; i++)
                                  '${(rows[i].oldLine?.toString() ?? '').padLeft(digits)} ${(rows[i].newLine?.toString() ?? '').padLeft(digits)}',
                              ].join('\n')
                            : gutter(false),
                        key: const ValueKey('code-line-numbers'),
                        style: style.copyWith(color: tokens.textMuted),
                        strutStyle: strut,
                      ),
                    ),
                  ),
                ),
                Expanded(
                  child: Scrollbar(
                    controller: horizontal,
                    notificationPredicate: (notification) =>
                        notification.depth == 0,
                    child: SingleChildScrollView(
                      key: const ValueKey('code-horizontal-scroll'),
                      controller: horizontal,
                      scrollDirection: Axis.horizontal,
                      padding: const EdgeInsets.only(right: 16, bottom: 10),
                      child: Text.rich(
                        TextSpan(children: spans),
                        key: const ValueKey('code-page-text'),
                        softWrap: false,
                        style: style,
                        strutStyle: strut,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

Color? codeScopeColor(String scope, Brightness brightness) {
  final dark = brightness == Brightness.dark;
  return switch (scope.split('.').first) {
    'comment' ||
    'quote' => dark ? const Color(0xff8b949e) : const Color(0xff65717f),
    'keyword' ||
    'selector-tag' ||
    'literal' => dark ? const Color(0xffff9eb4) : const Color(0xffa626a4),
    'string' ||
    'regexp' ||
    'attribute' => dark ? const Color(0xff9ed7a1) : const Color(0xff287339),
    'number' ||
    'symbol' ||
    'bullet' => dark ? const Color(0xffefc184) : const Color(0xff98621b),
    'title' ||
    'function' ||
    'type' ||
    'built_in' => dark ? const Color(0xff9ecbff) : const Color(0xff1461b2),
    'attr' || 'name' || 'tag' || 'selector-class' =>
      dark ? const Color(0xffd0b0f3) : const Color(0xff7950a1),
    _ => null,
  };
}
