import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import 'desktop_avatar.dart';
import 'desktop_icon.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

/// `.rc-prose` 排版尺寸基线（与 `apps/console/src/index.css` 1:1 对齐）。
abstract final class DesktopProseMetrics {
  static const double bodyFontSize = 14.0;
  static const double bodyLineHeight = 1.65;
  static const double blockSpacing = 8.0;
  static const double h1FontSize = 16.8;
  static const double h2FontSize = 15.4;
  static const double h3FontSize = 14.4;
  static const double h4FontSize = 14.0;
  static const double inlineCodeFontSize = 13.0;
  static const double inlineCodeRadius = 5.6;
  static const double listIndent = 20.0;
  static const double tableFontSize = 13.0;
}

/// 从 Markdown 正文提取出的本地文件或交付制品链接。
@immutable
final class DesktopExtractedLink {
  const DesktopExtractedLink({required this.label, required this.href});

  final String label;
  final String href;
}

/// Markdown URL 净化、本地文件路径识别、制品与网址提取策略。
abstract final class DesktopMarkdownPolicy {
  static final _externalProtocolRe = RegExp(
    r'^(https?:|mailto:|tel:)',
    caseSensitive: false,
  );
  static final _blockedProtocolRe = RegExp(
    r'^(javascript:|vbscript:|data:)',
    caseSensitive: false,
  );
  static final _schemePrefixRe = RegExp(r'^([a-zA-Z][a-zA-Z0-9+.-]*):');
  static final _lineColSuffixRe = RegExp(r':(\d+)(?::(\d+))?$');
  static final _windowsDriveRe = RegExp(r'^[a-zA-Z]:[\\/]');
  static final _httpUrlRe = RegExp(r'https?://[^\s<>()\[\]]+', caseSensitive: false);
  static final _mdLinkRe = RegExp(r'(?<!!)\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)');

  static bool isExternalHref(String href) =>
      _externalProtocolRe.hasMatch(href.trim());

  static bool isBlockedHref(String href) =>
      _blockedProtocolRe.hasMatch(href.trim());

  static bool isLocalFileHref(String href) {
    final trimmed = href.trim();
    if (trimmed.isEmpty || trimmed.startsWith('#')) return false;
    if (isExternalHref(trimmed) || isBlockedHref(trimmed)) return false;
    if (RegExp(r'^file:', caseSensitive: false).hasMatch(trimmed)) return true;
    if (_windowsDriveRe.hasMatch(trimmed)) return true;
    final scheme = _schemePrefixRe.firstMatch(trimmed);
    // 排除未知协议（如 custom://），但保留 `file.ts:12:3` 这类带行号的相对路径。
    if (scheme != null && !_lineColSuffixRe.hasMatch(trimmed)) {
      return false;
    }
    return true;
  }

  /// 阻止 `javascript:/vbscript:/data:` 注入，保留外链、`#锚点`、`file://` 与本地相对路径。
  static String safeMarkdownUrlTransform(String? url) {
    final trimmed = (url ?? '').trim();
    if (trimmed.isEmpty) return '';
    if (isBlockedHref(trimmed)) return '';
    if (isExternalHref(trimmed) || trimmed.startsWith('#')) return trimmed;
    if (isLocalFileHref(trimmed)) return trimmed;
    return '';
  }

  static ({String path, int? line, int? column}) parseFileLinkTarget(
    String href,
  ) {
    var normalized = href.trim();
    if (RegExp(r'^file://', caseSensitive: false).hasMatch(normalized)) {
      final cleanHref = normalized.split('#').first.split('?').first.trim();
      final parsed = Uri.tryParse(cleanHref);
      if (parsed != null && parsed.scheme.toLowerCase() == 'file') {
        if (parsed.host.isEmpty || parsed.host.toLowerCase() == 'localhost') {
          try {
            normalized = Uri(
              scheme: 'file',
              pathSegments: parsed.pathSegments,
            ).toFilePath();
          } catch (_) {
            normalized = Uri.decodeFull(parsed.path);
          }
        } else {
          final afterScheme = cleanHref.replaceFirst(
            RegExp(r'^file://', caseSensitive: false),
            '',
          );
          try {
            normalized = '/${Uri.decodeFull(afterScheme)}';
          } catch (_) {
            normalized = '/$afterScheme';
          }
        }
      } else {
        normalized = cleanHref.replaceFirst(
          RegExp(r'^file://', caseSensitive: false),
          '',
        );
      }
    }
    final match = _lineColSuffixRe.firstMatch(normalized);
    if (match == null) {
      return (path: normalized, line: null, column: null);
    }
    final line = int.tryParse(match.group(1) ?? '');
    final column = int.tryParse(match.group(2) ?? '');
    final filePath = normalized.substring(0, match.start);
    return (path: filePath, line: line, column: column);
  }

  static bool isHtmlFileName(String nameOrHref) {
    final lower = nameOrHref.trim().toLowerCase().split('#').first.split('?').first;
    return lower.endsWith('.html') || lower.endsWith('.htm');
  }

  /// 提取文本中的独立 `http/https` 网址（最多 [maxCount] 条，剥离尾随标点）。
  static List<String> extractHttpUrls(String text, {int maxCount = 5}) {
    if (text.isEmpty || !text.contains('http')) return const [];
    final seen = <String>{};
    final urls = <String>[];
    for (final match in _httpUrlRe.allMatches(text)) {
      final raw = match.group(0) ?? '';
      final cleaned = raw.replaceFirst(RegExp(r'''[.,;:!?'"`]+$'''), '');
      if (cleaned.isEmpty || !seen.add(cleaned)) continue;
      urls.add(cleaned);
      if (urls.length >= maxCount) break;
    }
    return List<String>.unmodifiable(urls);
  }

  /// 提取 Markdown 正文内指向本地文件/制品的链接，按 HTML 与非 HTML 分类去重。
  static ({
    List<DesktopExtractedLink> fileLinks,
    List<DesktopExtractedLink> htmlLinks,
  })
  extractMarkdownLinks(
    String markdown, {
    int maxFileLinks = 4,
    int maxHtmlLinks = 4,
  }) {
    if (markdown.isEmpty || !markdown.contains('](')) {
      return (fileLinks: const [], htmlLinks: const []);
    }
    final seenFiles = <String>{};
    final seenHtml = <String>{};
    final fileLinks = <DesktopExtractedLink>[];
    final htmlLinks = <DesktopExtractedLink>[];

    for (final match in _mdLinkRe.allMatches(markdown)) {
      final label = (match.group(1) ?? '').trim();
      final href = (match.group(2) ?? '').trim();
      if (!isLocalFileHref(href)) continue;
      final item = DesktopExtractedLink(
        label: label.isEmpty ? href : label,
        href: href,
      );
      if (isHtmlFileName(href) || isHtmlFileName(label)) {
        if (htmlLinks.length < maxHtmlLinks && seenHtml.add(href)) {
          htmlLinks.add(item);
        }
      } else {
        if (fileLinks.length < maxFileLinks && seenFiles.add(href)) {
          fileLinks.add(item);
        }
      }
    }
    return (
      fileLinks: List<DesktopExtractedLink>.unmodifiable(fileLinks),
      htmlLinks: List<DesktopExtractedLink>.unmodifiable(htmlLinks),
    );
  }
}

/// `@` 提及成员目标。
@immutable
final class DesktopMentionTarget {
  const DesktopMentionTarget({
    required this.botId,
    required this.name,
    this.handle = '',
    this.avatar,
  });

  final String botId;
  final String name;
  final String handle;
  final DesktopAvatarConfig? avatar;
}

@immutable
final class DesktopMentionMatch {
  const DesktopMentionMatch({
    required this.start,
    required this.end,
    required this.token,
  });

  final int start;
  final int end;
  final String token;
}

final class _CompiledMentionAlias {
  const _CompiledMentionAlias({
    required this.lower,
    required this.endsWithAsciiWord,
  });

  final String lower;
  final bool endsWithAsciiWord;
}

/// 按别名长度降序的确定性 `@` 前缀匹配器（移植自 `botgroup-mention-matcher.ts`）。
final class DesktopMentionMatcher {
  DesktopMentionMatcher._(this._entries);

  static const allMentionAliases = <String>['全体成员', '所有人', 'all'];
  static final _allMentionSet = allMentionAliases.toSet();
  static final _leftBlockedCharRe = RegExp(r'[a-zA-Z0-9._%+@\-]');
  static final _asciiWordTailRe = RegExp(r'[a-zA-Z0-9_-]$');
  static final _asciiWordCharRe = RegExp(r'[a-zA-Z0-9_-]');
  static final _fallbackShortTokenRe = RegExp(
    r'^([\p{L}\p{N}_.-]{1,32})',
    unicode: true,
  );
  static const int maxMentionQueryChars = 24;

  final List<_CompiledMentionAlias> _entries;

  factory DesktopMentionMatcher.fromTargets(
    Iterable<DesktopMentionTarget> targets,
  ) {
    final seenLower = <String>{};
    final rawAliases = <String>[];

    void pushAlias(String? raw) {
      final trimmed = raw?.trim() ?? '';
      if (trimmed.isEmpty) return;
      final lower = trimmed.toLowerCase();
      if (seenLower.add(lower)) rawAliases.add(lower);
    }

    for (final alias in allMentionAliases) {
      pushAlias(alias);
    }
    for (final member in targets) {
      pushAlias(member.name);
      pushAlias(member.handle);
      pushAlias(member.botId);
    }
    rawAliases.sort((a, b) => b.length.compareTo(a.length));
    return DesktopMentionMatcher._([
      for (final lower in rawAliases)
        _CompiledMentionAlias(
          lower: lower,
          endsWithAsciiWord: _asciiWordTailRe.hasMatch(lower),
        ),
    ]);
  }

  static bool isAllMentionToken(String token) {
    final clean = token.trim().replaceFirst(RegExp(r'^@+'), '').toLowerCase();
    return _allMentionSet.contains(clean);
  }

  static bool canStartMentionAt(String text, int atIndex) {
    if (atIndex <= 0) return true;
    return !_leftBlockedCharRe.hasMatch(text[atIndex - 1]);
  }

  /// 提取纯单个 `@成员` 行内代码包裹内的 token（长度受限且不含换行）。
  static String? extractInlineCodeMentionToken(String rawText) {
    final trimmed = rawText.trim();
    if (!trimmed.startsWith('@') ||
        trimmed.length <= 1 ||
        trimmed.length > 64) {
      return null;
    }
    if (trimmed.contains('\n') || trimmed.contains('\r')) return null;
    final token = trimmed.substring(1).trim();
    return token.isEmpty ? null : token;
  }

  /// 基于光标位置提取光标前 24 字符内的 `@query` 触发片段。
  static ({int atIndex, String query})? extractTriggerAtCaret(
    String text,
    int? caretPos,
  ) {
    final caret = (caretPos ?? text.length).clamp(0, text.length);
    if (caret == 0) return null;
    final scanStart = (caret - (maxMentionQueryChars + 1)).clamp(0, text.length);
    for (var i = caret - 1; i >= scanStart; i -= 1) {
      final ch = text[i];
      if (RegExp(r'\s').hasMatch(ch)) return null;
      if (ch == '@') {
        if (!canStartMentionAt(text, i)) return null;
        return (atIndex: i, query: text.substring(i + 1, caret));
      }
    }
    return null;
  }

  /// 在当前光标位原地替换或插入 `@成员 `，返回新草稿与新光标位。
  static ({String nextDraft, int nextCaret}) applySelectionAtCaret(
    String text,
    int? caretPos,
    String displayLabel,
  ) {
    final caret = (caretPos ?? text.length).clamp(0, text.length);
    final trigger = extractTriggerAtCaret(text, caret);
    if (trigger != null) {
      final before = text.substring(0, trigger.atIndex);
      final after = text.substring(caret);
      final inserted = '@$displayLabel ';
      return (
        nextDraft: '$before$inserted$after',
        nextCaret: before.length + inserted.length,
      );
    }
    final before = text.substring(0, caret);
    final after = text.substring(caret);
    final sep = before.isNotEmpty && !RegExp(r'\s$').hasMatch(before) ? ' ' : '';
    final inserted = '$sep@$displayLabel ';
    return (
      nextDraft: '$before$inserted$after',
      nextCaret: before.length + inserted.length,
    );
  }

  List<DesktopMentionMatch> findMatches(String text) {
    if (text.isEmpty || !text.contains('@')) return const [];
    final matches = <DesktopMentionMatch>[];
    final lowerText = text.toLowerCase();
    var scanFrom = 0;

    while (scanFrom < text.length) {
      final atIndex = text.indexOf('@', scanFrom);
      if (atIndex < 0) break;
      if (!canStartMentionAt(text, atIndex)) {
        scanFrom = atIndex + 1;
        continue;
      }
      final matched = _matchAt(text, lowerText, atIndex);
      if (matched == null) {
        scanFrom = atIndex + 1;
        continue;
      }
      matches.add(matched);
      scanFrom = matched.end;
    }
    return matches;
  }

  DesktopMentionMatch? _matchAt(String text, String lowerText, int atIndex) {
    final start = atIndex + 1;
    if (start >= text.length) return null;

    for (final entry in _entries) {
      if (!lowerText.startsWith(entry.lower, start)) continue;
      final end = start + entry.lower.length;
      if (entry.endsWithAsciiWord && end < text.length) {
        if (_asciiWordCharRe.hasMatch(text[end])) continue;
      }
      return DesktopMentionMatch(
        start: atIndex,
        end: end,
        token: text.substring(start, end),
      );
    }

    final sliceEnd = (start + 33).clamp(0, text.length);
    final fallback = _fallbackShortTokenRe.firstMatch(
      text.substring(start, sliceEnd),
    );
    final token = fallback?.group(1);
    if (token == null || token.isEmpty) return null;
    return DesktopMentionMatch(
      start: atIndex,
      end: start + token.length,
      token: token,
    );
  }
}

/// 正文内联 `@成员` 胶囊：严格 19px 行高、圆角 5px、primary/10 底色 + 14×14 头像。
final class DesktopMentionPill extends StatelessWidget {
  const DesktopMentionPill({
    super.key,
    this.member,
    this.isAll = false,
    this.fallbackLabel,
    this.imageHeaders,
  });

  final DesktopMentionTarget? member;
  final bool isAll;
  final String? fallbackLabel;
  final Map<String, String>? imageHeaders;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final label = isAll
        ? '@全体成员'
        : '@${(member?.name.trim().isNotEmpty == true ? member!.name : fallbackLabel ?? '协作者')}';

    return Container(
      height: 19,
      margin: const EdgeInsets.symmetric(horizontal: 2),
      padding: EdgeInsets.only(left: isAll || member == null ? 6 : 3, right: 6),
      decoration: BoxDecoration(
        color: tokens.primary.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(5),
        border: Border.all(color: tokens.primary.withValues(alpha: 0.16)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (isAll) ...[
            DesktopIcon(DesktopGlyph.group, size: 12, color: tokens.primary),
            const SizedBox(width: 4),
          ] else if (member != null) ...[
            DesktopBotAvatar(
              seed: member!.botId,
              avatar: member!.avatar,
              customDimension: 14,
              customRadius: 3,
              preferStatic: true,
              imageHeaders: imageHeaders,
            ),
            const SizedBox(width: 4),
          ],
          Text(
            label,
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: FontWeight.w500,
              height: 1.0,
              color: tokens.primary,
            ),
          ),
        ],
      ),
    );
  }
}

/// 群聊用户消息富文本：自动把 `@成员` / `@全体成员` 转为内联胶囊，裸 `http/https` 转为可点击链接。
final class DesktopMentionRichText extends StatelessWidget {
  const DesktopMentionRichText({
    super.key,
    required this.text,
    required this.members,
    this.style,
    this.onTapUrl,
    this.imageHeaders,
  });

  final String text;
  final List<DesktopMentionTarget> members;
  final TextStyle? style;
  final ValueChanged<String>? onTapUrl;
  final Map<String, String>? imageHeaders;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final baseStyle =
        style ??
        DesktopType.body.copyWith(
          fontSize: DesktopProseMetrics.bodyFontSize,
          height: DesktopProseMetrics.bodyLineHeight,
          color: tokens.textPrimary,
        );
    final matcher = DesktopMentionMatcher.fromTargets(members);
    final matches = matcher.findMatches(text);
    final spans = <InlineSpan>[];
    var cursor = 0;

    DesktopMentionTarget? resolveMember(String token) {
      final lower = token.trim().toLowerCase();
      for (final item in members) {
        if (item.name.trim().toLowerCase() == lower ||
            item.handle.trim().toLowerCase() == lower ||
            item.botId.trim().toLowerCase() == lower) {
          return item;
        }
      }
      return null;
    }

    void appendPlainWithUrls(String segment) {
      if (segment.isEmpty) return;
      final urlRe = RegExp(r'https?://[^\s<>()\[\]]+', caseSensitive: false);
      var pos = 0;
      for (final m in urlRe.allMatches(segment)) {
        if (m.start > pos) {
          spans.add(
            TextSpan(text: segment.substring(pos, m.start), style: baseStyle),
          );
        }
        final raw = m.group(0) ?? '';
        final clean = raw.replaceFirst(RegExp(r'''[.,;:!?'"`]+$'''), '');
        final trailing = raw.substring(clean.length);
        spans.add(
          TextSpan(
            text: clean,
            style: baseStyle.copyWith(
              color: tokens.primary,
              decoration: TextDecoration.underline,
            ),
            recognizer: onTapUrl == null
                ? null
                : (TapGestureRecognizer()..onTap = () => onTapUrl!(clean)),
          ),
        );
        if (trailing.isNotEmpty) {
          spans.add(TextSpan(text: trailing, style: baseStyle));
        }
        pos = m.end;
      }
      if (pos < segment.length) {
        spans.add(TextSpan(text: segment.substring(pos), style: baseStyle));
      }
    }

    for (final match in matches) {
      if (match.start < cursor) continue;
      final isAll = DesktopMentionMatcher.isAllMentionToken(match.token);
      final member = isAll ? null : resolveMember(match.token);
      if (!isAll && member == null) continue;
      if (match.start > cursor) {
        appendPlainWithUrls(text.substring(cursor, match.start));
      }
      spans.add(
        WidgetSpan(
          alignment: PlaceholderAlignment.middle,
          child: DesktopMentionPill(
            member: member,
            isAll: isAll,
            fallbackLabel: match.token,
            imageHeaders: imageHeaders,
          ),
        ),
      );
      cursor = match.end;
    }
    if (cursor < text.length) {
      appendPlainWithUrls(text.substring(cursor));
    }
    if (spans.isEmpty) {
      spans.add(TextSpan(text: text, style: baseStyle));
    }

    return Text.rich(TextSpan(children: spans, style: baseStyle));
  }
}

/// 宽表格横向滚动容器，防止长表格触发 RenderFlex 溢出。
final class DesktopProseTableWrapper extends StatelessWidget {
  const DesktopProseTableWrapper({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: child,
    ),
  );
}

/// 本地文件路径内联芯片，点击交由文件预览器或抽屉打开。
final class DesktopLocalFileChip extends StatelessWidget {
  const DesktopLocalFileChip({
    super.key,
    required this.label,
    required this.href,
    this.onTap,
  });

  final String label;
  final String href;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Tooltip(
      message: href,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(5),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
          decoration: BoxDecoration(
            color: onTap != null
                ? tokens.primary.withValues(alpha: 0.08)
                : Colors.transparent,
            borderRadius: BorderRadius.circular(5),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              DesktopIcon(
                DesktopGlyph.fileDiff,
                size: 13,
                color: onTap != null ? tokens.primary : tokens.textSecondary,
              ),
              const SizedBox(width: 4),
              Flexible(
                child: Text(
                  label,
                  style: DesktopType.body.copyWith(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w500,
                    color: onTap != null ? tokens.primary : tokens.textPrimary,
                    decoration: TextDecoration.underline,
                    decorationColor: tokens.primary.withValues(alpha: 0.45),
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
