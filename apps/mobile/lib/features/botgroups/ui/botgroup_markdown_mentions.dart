import 'package:flutter/material.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:markdown/markdown.dart' as md;

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/bot_memory_text.dart';
import '../../../models/botgroup.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/botgroups/botgroup_delegation_matcher.dart';
import '../../../widgets/botgroups/botgroup_mention_matcher.dart';
import '../../../widgets/botgroups/botgroup_mention_widgets.dart';
import '../../../widgets/botgroups/botgroup_workflow_cards.dart';
part 'botgroup_claim_card.dart';
part 'botgroup_claim_badges.dart';

/// 匹配行内代码形式 `` `@handle` `` 或 `` `@成员全称` `` 的成员提及，仅命中群成员或全体成员时替换，
/// 其他普通行内代码交回内置 CodeSyntax 正常渲染。
///
/// 注意：Dart `markdown` 包的 `InlineSyntax.tryMatch` 只要正则命中就会无条件返回 `true`
///（`onMatch` 返回 `false` 仅代表“自行移动了游标，勿再 consume”），若在 `onMatch` 中直接
/// `return false` 且未推进 `parser.pos` 会造成主线程死循环；因此必须在 `tryMatch` 前置判定，
/// 未命中时直接由 `tryMatch` 返回 `false`。
class BotGroupInlineCodeMentionSyntax extends md.InlineSyntax {
  BotGroupInlineCodeMentionSyntax(this.members)
    : super(
        // 仅作基类构造占位；实际匹配与游标控制完全由重写后的 tryMatch 接管。
        r'`@[^`\r\n]{1,64}`',
        startCharacter: 0x60,
      );

  static const int _maxInlineCodeLength = 66;

  final List<BotGroupMemberModel> members;

  @override
  bool tryMatch(md.InlineParser parser, [int? startMatchPos]) {
    final pos = startMatchPos ?? parser.pos;
    final source = parser.source;
    if (pos >= source.length || source.codeUnitAt(pos) != 0x60) {
      return false;
    }
    // 跳过多反引号定界符（如 `` 或 ``` 代码块），交由内置 CodeSyntax 处理。
    if (pos > 0 && source.codeUnitAt(pos - 1) == 0x60) {
      return false;
    }
    if (pos + 1 < source.length && source.codeUnitAt(pos + 1) == 0x60) {
      return false;
    }

    final searchLimit = pos + 1 + _maxInlineCodeLength < source.length
        ? pos + 1 + _maxInlineCodeLength
        : source.length;
    var closeIdx = -1;
    for (var i = pos + 1; i < searchLimit; i += 1) {
      final unit = source.codeUnitAt(i);
      if (unit == 0x0A || unit == 0x0D) return false;
      if (unit == 0x60) {
        closeIdx = i;
        break;
      }
    }
    if (closeIdx <= pos + 1) return false;
    if (closeIdx + 1 < source.length &&
        source.codeUnitAt(closeIdx + 1) == 0x60) {
      return false;
    }

    final inner = source.substring(pos + 1, closeIdx);
    final token = extractBotGroupInlineCodeMentionToken(inner, members);
    if (token == null) return false;

    parser.writeText();
    parser.addNode(md.Element.text('bg-mention', token));
    parser.consume(closeIdx + 1 - pos);
    return true;
  }

  @override
  bool onMatch(md.InlineParser parser, Match match) => false;
}

/// 匹配裸 `@handle`、`@成员全称`（含空格与中点 `·`）、`@全体成员` 的行内提及语法；
/// 跳过邮箱与非群成员，在 `tryMatch` 阶段前置过滤避免 `InlineParser` 原地死循环。
class BotGroupMentionInlineSyntax extends md.InlineSyntax {
  BotGroupMentionInlineSyntax(this.members)
    : _matcher = BotGroupMentionMatcher.fromMembers(members),
      super(r'@[^\s`]{1,32}', startCharacter: 0x40);

  final List<BotGroupMemberModel> members;
  final BotGroupMentionMatcher _matcher;

  @override
  bool tryMatch(md.InlineParser parser, [int? startMatchPos]) {
    final pos = startMatchPos ?? parser.pos;
    final matched = _matcher.matchAt(parser.source, pos);
    if (matched == null) return false;

    parser.writeText();
    parser.addNode(md.Element.text('bg-mention', matched.token));
    parser.consume(matched.end - pos);
    return true;
  }

  @override
  bool onMatch(md.InlineParser parser, Match match) => false;
}

/// 将 `bg-mention` AST 节点渲染为内联「头像 + 真实昵称」成员胶囊。
class BotGroupMentionElementBuilder extends MarkdownElementBuilder {
  BotGroupMentionElementBuilder(this.members);

  final List<BotGroupMemberModel> members;

  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    final token = element.textContent.trim();
    if (token.isEmpty) return null;
    final isAll = isAllMentionKeyword(token);
    final member = isAll ? null : resolveBotGroupMemberByToken(token, members);
    if (!isAll && member == null) return null;
    return Text.rich(
      WidgetSpan(
        alignment: PlaceholderAlignment.middle,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 2),
          child: BotGroupMentionPill(member: member, isAll: isAll),
        ),
      ),
    );
  }
}

/// 构造群聊 Markdown 成员提及扩展所需的缓存键，确保成员列表变更时刷新语法树。
String buildBotGroupMentionSyntaxCacheKey(List<BotGroupMemberModel> members) {
  if (members.isEmpty) return 'bg-mention:empty';
  return 'bg-mention:${members.map((m) => '${m.botId}:${m.handle}:${m.displayName}').join('|')}';
}

class BotGroupClaimDisplayInfo {
  const BotGroupClaimDisplayInfo({
    required this.member,
    required this.targetBotId,
    required this.displayName,
    required this.status,
  });

  final BotGroupMemberModel? member;
  final String targetBotId;
  final String displayName;
  final BotGroupClaimTurnStatus status;
}

/// 统一计算认领条目对应的成员信息与回合状态，供时间线过滤与单条渲染共用。
BotGroupClaimDisplayInfo resolveBotGroupClaimDisplay({
  required int userMessageSeq,
  required String? userCreatedAt,
  required BotGroupClaimItem claim,
  required int claimsCount,
  required List<BotGroupMemberModel> members,
  required List<BotGroupMessageModel> messages,
  required List<BotGroupLiveActivityModel> liveActivities,
  required bool isLatestUserTurn,
}) {
  BotGroupMemberModel? member;
  for (final m in members) {
    if (m.botId == claim.botId) {
      member = m;
      break;
    }
  }
  member ??= resolveBotGroupMemberByToken(
    claim.handle.isNotEmpty ? claim.handle : claim.name,
    members,
  );
  final targetBotId = member?.botId ?? claim.botId;
  final displayName =
      member?.displayName ??
      (claim.name.isNotEmpty
          ? claim.name
          : (claim.handle.isNotEmpty ? claim.handle : claim.botId));

  BotGroupLiveActivityModel? liveAct;
  for (final act in liveActivities) {
    if (act.botId == targetBotId) {
      liveAct = act;
      break;
    }
  }

  final resolution = resolveClaimTurnStatus(
    userMessageSeq: userMessageSeq,
    userCreatedAt: userCreatedAt,
    targetBotId: targetBotId,
    displayName: displayName,
    claimsCount: claimsCount,
    messages: messages,
    members: members,
    liveAct: liveAct,
    isLatestUserTurn: isLatestUserTurn,
  );

  return BotGroupClaimDisplayInfo(
    member: member,
    targetBotId: targetBotId,
    displayName: displayName,
    status: resolution.status,
  );
}
