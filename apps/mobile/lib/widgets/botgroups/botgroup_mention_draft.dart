import 'package:flutter/material.dart';

import '../../models/botgroup.dart';
import '../../utils/app_haptics.dart';
import '../../theme/app_theme_tokens.dart';
import 'botgroup_mention_matcher.dart';
import 'botgroup_mention_widgets.dart' show extractBotGroupMentions;

class BotGroupMentionDraft extends TextEditingController {
  BotGroupMentionDraft(this.members);
  final List<BotGroupMemberModel> Function() members;
  String get body => text;
  bool restoring = false;
  List<BotGroupMemberModel>? _lastMembers;
  late BotGroupMentionMatcher _matcher;
  BotGroupMentionMatcher get matcher {
    final list = members();
    if (!identical(_lastMembers, list)) {
      _lastMembers = list;
      _matcher = BotGroupMentionMatcher.fromMembers(list);
    }
    return _matcher;
  }

  String get content => text.trim();
  List<String> get handles => extractBotGroupMentions(text, members()).handles;

  void _write(String plain, int cursor) {
    restoring = true;
    try {
      super.value = TextEditingValue(
        text: plain,
        selection: TextSelection.collapsed(offset: cursor),
      );
    } finally {
      restoring = false;
    }
  }

  void mentionFromAvatar(BotGroupMemberModel member) {
    if (matcher.findAllMatches(text).any((hit) => hit.member?.botId == member.botId)) {
      selection = TextSelection.collapsed(offset: text.length);
      return;
    }
    add(member);
  }

  void add(BotGroupMemberModel? member, {int? start, int? end}) {
    if (member?.available == false || !value.composing.isCollapsed) return;
    final pos =
        start ?? (selection.isValid ? selection.extentOffset : text.length);
    final space = start == null && pos > 0 && text[pos - 1].trim().isNotEmpty
        ? ' '
        : '';
    final token = '$space@${member?.displayName ?? '全体成员'} ';
    _write(text.replaceRange(pos, end ?? pos, token), pos + token.length);
  }

  @override
  void clear() => _write('', 0);

  void restore(String source) => _write(source, source.length);

  @override
  set value(TextEditingValue next) {
    final old = super.value;
    if (!next.composing.isCollapsed || !old.composing.isCollapsed) {
      super.value = next;
      return;
    }
    if (next.text.length < old.text.length &&
        next.selection.isCollapsed &&
        old.selection.isCollapsed) {
      final end = old.selection.extentOffset;
      final start = next.selection.extentOffset;
      if (start >= 0 &&
          end == start + 1 &&
          old.text.replaceRange(start, end, '') == next.text) {
        for (final match in matcher.findAllMatches(old.text)) {
          // 只吞掉插入时附带的一格空格，保留后续正文。
          final tail = match.end < old.text.length && old.text[match.end] == ' '
              ? match.end + 1
              : match.end;
          if (match.end == end || tail == end) {
            AppHaptics.tick();
            super.value = TextEditingValue(
              text: old.text.replaceRange(match.start, tail, ''),
              selection: TextSelection.collapsed(offset: match.start),
            );
            return;
          }
        }
      }
    }
    super.value = next;
  }

  @override
  TextSpan buildTextSpan({
    required BuildContext context,
    TextStyle? style,
    required bool withComposing,
  }) {
    if (!value.composing.isCollapsed || !text.contains('@')) {
      return super.buildTextSpan(
        context: context,
        style: style,
        withComposing: withComposing,
      );
    }
    final spans = <TextSpan>[];
    var from = 0;
    for (final match in matcher.findAllMatches(text)) {
      spans.add(TextSpan(text: text.substring(from, match.start)));
      spans.add(
        TextSpan(
          text: text.substring(match.start, match.end),
          style: TextStyle(
            color: context.appThemeTokens.primary,
            backgroundColor: context.appThemeTokens.primarySoft,
            fontWeight: FontWeight.w600,
          ),
        ),
      );
      from = match.end;
    }
    spans.add(TextSpan(text: text.substring(from)));
    return TextSpan(style: style, children: spans);
  }
}
