part of 'markdown_message_content_view.dart';

extension _MarkdownStyle on MarkdownMessageContent {
  MarkdownStyleSheet _messageStyle(ThemeData theme) {
    // 这里基于当前主题派生 Markdown 样式，避免和现有聊天气泡风格脱节。
    return MarkdownStyleSheet.fromTheme(theme).copyWith(
      p: theme.textTheme.bodyMedium?.copyWith(
        color: foregroundColor,
        height: 1.46,
      ),
      h1: theme.textTheme.headlineSmall?.copyWith(
        color: foregroundColor,
        fontWeight: FontWeight.w700,
      ),
      h2: theme.textTheme.titleLarge?.copyWith(
        color: foregroundColor,
        fontWeight: FontWeight.w700,
      ),
      h3: theme.textTheme.titleMedium?.copyWith(
        color: foregroundColor,
        fontWeight: FontWeight.w700,
      ),
      h4: theme.textTheme.titleSmall?.copyWith(
        color: foregroundColor,
        fontWeight: FontWeight.w700,
      ),
      blockquote: theme.textTheme.bodyMedium?.copyWith(
        color: foregroundColor.withValues(alpha: 0.92),
        height: 1.46,
      ),
      blockquoteDecoration: BoxDecoration(
        color: codeBackgroundColor.withValues(alpha: 0.45),
        borderRadius: BorderRadius.circular(12),
        border: Border(left: BorderSide(color: quoteAccentColor, width: 4)),
      ),
      // 行内代码只叠加等宽字形，避免正文主题的常规字重覆盖外层 strong。
      code: TextStyle(
        fontFamily: codeFontFamily,
        fontFamilyFallback: codeFontFamilyFallback,
        height: 1.38,
      ),
      codeblockDecoration: BoxDecoration(
        color: codeBackgroundColor,
        borderRadius: BorderRadius.circular(8),
      ),
      codeblockPadding: const EdgeInsets.all(14),
      a: theme.textTheme.bodyMedium?.copyWith(
        color: theme.brightness == Brightness.dark
            ? theme.colorScheme.primary
            : const Color(0xFF2563EB),
        decoration: TextDecoration.underline,
        decorationColor:
            (theme.brightness == Brightness.dark
                    ? theme.colorScheme.primary
                    : const Color(0xFF2563EB))
                .withValues(alpha: 0.55),
      ),
      listBullet: theme.textTheme.bodyMedium?.copyWith(color: foregroundColor),
      tableHead: theme.textTheme.bodyMedium?.copyWith(
        color: foregroundColor,
        fontWeight: FontWeight.w700,
      ),
      tableBody: theme.textTheme.bodyMedium?.copyWith(color: foregroundColor),
      // 让解析器只生成表格单元格；可读列宽与横滑由表格自己的布局决定。
      tableColumnWidth: const FlexColumnWidth(),
      tableBorder: TableBorder.all(
        color: foregroundColor.withValues(alpha: 0.18),
        borderRadius: BorderRadius.circular(12),
      ),
      tableCellsPadding: const EdgeInsets.symmetric(
        horizontal: 12,
        vertical: 10,
      ),
      horizontalRuleDecoration: BoxDecoration(
        border: Border(
          top: BorderSide(color: foregroundColor.withValues(alpha: 0.18)),
        ),
      ),
    );
  }
}
