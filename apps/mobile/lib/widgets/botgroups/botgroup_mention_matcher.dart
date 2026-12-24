import '../../models/botgroup.dart';
import 'botgroup_delegation_matcher.dart';

const List<String> _allMentionAliases = ['全体成员', '所有人', 'all'];
const Set<String> _allMentionKeywordSet = {'all', '所有人', '全体成员'};

final RegExp _leftBlockedCharRe = RegExp(r'[A-Za-z0-9._%+@\-]');
final RegExp _asciiWordTailRe = RegExp(r'[A-Za-z0-9_-]$');
final RegExp _asciiWordCharRe = RegExp(r'[A-Za-z0-9_-]');

/// 判断给定 token 是否属于全体成员广播词。
bool isBotGroupAllMentionKeyword(String token) {
  return _allMentionKeywordSet.contains(
    token.trim().replaceFirst(RegExp(r'^@+'), '').toLowerCase(),
  );
}

class BotGroupMentionTextMatch {
  const BotGroupMentionTextMatch({
    required this.start,
    required this.end,
    required this.token,
    required this.isAll,
    this.member,
  });

  /// `@` 字符在原文中的下标。
  final int start;

  /// 提及文本结束下标（不含）。
  final int end;

  /// 命中的原文 token（不含前导 `@`）。
  final String token;

  final bool isAll;
  final BotGroupMemberModel? member;
}

class _CompiledMentionAlias {
  const _CompiledMentionAlias({
    required this.lower,
    required this.length,
    required this.endsWithAsciiWord,
    required this.isAll,
    this.member,
  });

  final String lower;
  final int length;
  final bool endsWithAsciiWord;
  final bool isAll;
  final BotGroupMemberModel? member;
}

/// 群成员 `@` 提及最长前缀匹配器：
/// - 覆盖成员全称（含空格与中点 `·`）、`handle`、`botId` 与全员广播词；
/// - 仅在匹配位置局部做小写比对，避免长文本解析时重复全量 `toLowerCase()`；
/// - 严格校验邮箱左侧边界与 ASCII 单词右侧边界，防止误匹配与前缀截断。
class BotGroupMentionMatcher {
  BotGroupMentionMatcher._(this._entries, this.maxAliasLength);

  factory BotGroupMentionMatcher.fromMembers(List<BotGroupMemberModel> members) {
    final seenLower = <String>{};
    final compiled = <_CompiledMentionAlias>[];

    void addAlias(String? raw, {required bool isAll, BotGroupMemberModel? member}) {
      final trimmed = raw?.trim() ?? '';
      if (trimmed.isEmpty) return;
      final lower = trimmed.toLowerCase();
      if (!seenLower.add(lower)) return;
      compiled.add(
        _CompiledMentionAlias(
          lower: lower,
          length: lower.length,
          endsWithAsciiWord: _asciiWordTailRe.hasMatch(lower),
          isAll: isAll,
          member: member,
        ),
      );
    }

    for (final alias in _allMentionAliases) {
      addAlias(alias, isAll: true);
    }
    for (final member in members) {
      addAlias(member.displayName, isAll: false, member: member);
      addAlias(member.name, isAll: false, member: member);
      addAlias(member.handle, isAll: false, member: member);
      addAlias(member.botId, isAll: false, member: member);
    }

    compiled.sort((a, b) => b.length.compareTo(a.length));
    final maxLen = compiled.isEmpty ? 0 : compiled.first.length;
    return BotGroupMentionMatcher._(List.unmodifiable(compiled), maxLen);
  }

  final List<_CompiledMentionAlias> _entries;
  final int maxAliasLength;

  bool get isEmpty => _entries.isEmpty;

  static bool canStartMentionAt(String source, int atIndex) {
    if (atIndex <= 0) return true;
    return !_leftBlockedCharRe.hasMatch(source[atIndex - 1]);
  }

  /// 在 `source[atIndex] == '@'` 处尝试执行最长前缀匹配，未命中返回 null。
  BotGroupMentionTextMatch? matchAt(String source, int atIndex) {
    if (_entries.isEmpty) return null;
    if (atIndex < 0 || atIndex >= source.length) return null;
    if (source.codeUnitAt(atIndex) != 0x40) return null;
    if (!canStartMentionAt(source, atIndex)) return null;

    final bodyStart = atIndex + 1;
    if (bodyStart >= source.length) return null;

    final sliceEnd = bodyStart + maxAliasLength > source.length
        ? source.length
        : bodyStart + maxAliasLength;
    final lowerSlice = source.substring(bodyStart, sliceEnd).toLowerCase();

    for (final entry in _entries) {
      if (lowerSlice.length < entry.length) continue;
      if (!lowerSlice.startsWith(entry.lower)) continue;
      final end = bodyStart + entry.length;
      if (entry.endsWithAsciiWord && end < source.length) {
        if (_asciiWordCharRe.hasMatch(source[end])) {
          continue;
        }
      }
      return BotGroupMentionTextMatch(
        start: atIndex,
        end: end,
        token: source.substring(bodyStart, end),
        isAll: entry.isAll,
        member: entry.member,
      );
    }
    return null;
  }

  /// 线性扫描文本中的全部合法 `@` 提及区间。
  List<BotGroupMentionTextMatch> findAllMatches(String text) {
    if (text.isEmpty || _entries.isEmpty || !text.contains('@')) {
      return const [];
    }
    final matches = <BotGroupMentionTextMatch>[];
    var scanFrom = 0;
    while (scanFrom < text.length) {
      final atIndex = text.indexOf('@', scanFrom);
      if (atIndex < 0) break;
      final matched = matchAt(text, atIndex);
      if (matched == null) {
        scanFrom = atIndex + 1;
        continue;
      }
      matches.add(matched);
      scanFrom = matched.end;
    }
    return matches;
  }
}

/// 解析纯单个行内代码包裹的 `@成员`（例如 `` `@资深后端开发工程师 · Backend` ``）。
/// 限制最大长度并禁止换行，避免误伤普通代码片段。
String? extractBotGroupInlineCodeMentionToken(
  String rawInsideBackticks,
  List<BotGroupMemberModel> members,
) {
  final trimmed = rawInsideBackticks.trim();
  if (!trimmed.startsWith('@') || trimmed.length <= 1 || trimmed.length > 64) {
    return null;
  }
  if (trimmed.contains('\n') || trimmed.contains('\r')) return null;
  final token = trimmed.substring(1).trim();
  if (token.isEmpty) return null;
  if (isBotGroupAllMentionKeyword(token)) return token;
  final member = resolveGroupMemberByToken(token, members);
  return member != null ? token : null;
}
