import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/botgroup.dart';
import '../../../theme/app_text_scale.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/botgroups/botgroup_delegation_matcher.dart';
import '../../../widgets/botgroups/botgroup_mention_matcher.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';

bool isAllMentionKeyword(String token) => isBotGroupAllMentionKeyword(token);

/// 按 handle、昵称或 botId 统一解析成员，自动将历史 @ops 还原为头像与昵称。
BotGroupMemberModel? resolveBotGroupMemberByToken(
  String token,
  List<BotGroupMemberModel> members,
) {
  return resolveGroupMemberByToken(token, members);
}

class ExtractedBotGroupMentions {
  const ExtractedBotGroupMentions({
    required this.handles,
    required this.botIds,
    required this.hasAll,
  });

  final List<String> handles;
  final Set<String> botIds;
  final bool hasAll;
}

/// 从输入正文提取规范 handle 列表传给后端 mentions 字段，确保带空格/中点的 @成员全称 100% 精准路由。
ExtractedBotGroupMentions extractBotGroupMentions(
  String text,
  List<BotGroupMemberModel> members,
) {
  final handles = <String>[];
  final seenHandles = <String>{};
  final botIds = <String>{};
  var hasAll = false;

  final matcher = BotGroupMentionMatcher.fromMembers(members);
  for (final match in matcher.findAllMatches(text)) {
    if (match.isAll) {
      hasAll = true;
      if (seenHandles.add('all')) handles.add('all');
      continue;
    }
    final member = match.member;
    if (member == null) continue;
    botIds.add(member.botId);
    final canonical = member.handle.trim().isNotEmpty
        ? member.handle.trim()
        : member.botId;
    if (seenHandles.add(canonical)) handles.add(canonical);
  }
  return ExtractedBotGroupMentions(
    handles: handles,
    botIds: botIds,
    hasAll: hasAll,
  );
}

/// 用户气泡内联 @头像 + 昵称 渲染，自动把 @ops 与带空格/中点的 @成员全称 呈现为高亮成员胶囊。
class BotGroupUserMessageRichText extends StatelessWidget {
  const BotGroupUserMessageRichText({
    super.key,
    required this.content,
    required this.members,
    this.selectable = true,
  });

  final String content;
  final List<BotGroupMemberModel> members;
  final bool selectable;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final baseStyle = Theme.of(
      context,
    ).textTheme.bodyMedium?.copyWith(height: 1.45, color: tokens.textPrimary);

    final scaler = AppTextScale.bodyOf(context);
    final matcher = BotGroupMentionMatcher.fromMembers(members);
    final matches = matcher.findAllMatches(content);
    if (matches.isEmpty) {
      return selectable
          ? SelectableText(content, textScaler: scaler, style: baseStyle)
          : Text(content, textScaler: scaler, style: baseStyle);
    }

    final spans = <InlineSpan>[];
    var lastIndex = 0;

    for (final match in matches) {
      if (match.start > lastIndex) {
        spans.add(TextSpan(text: content.substring(lastIndex, match.start)));
      }
      spans.add(
        WidgetSpan(
          alignment: PlaceholderAlignment.middle,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 2),
            child: BotGroupMentionPill(
              member: match.member,
              isAll: match.isAll,
            ),
          ),
        ),
      );
      lastIndex = match.end;
    }

    if (lastIndex < content.length) {
      spans.add(TextSpan(text: content.substring(lastIndex)));
    }

    final rich = Text.rich(
      TextSpan(style: baseStyle, children: spans),
      textScaler: scaler,
    );
    return selectable ? SelectionArea(child: rich) : rich;
  }
}

class BotGroupMentionPill extends StatelessWidget {
  const BotGroupMentionPill({super.key, this.member, this.isAll = false});

  final BotGroupMemberModel? member;
  final bool isAll;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    // 严格固定 19dp 紧凑盒高 + 14dp 微缩头像，零描边柔底胶囊，避免撑高正文行距。
    final pillBg = Theme.of(context).brightness == Brightness.dark
        ? tokens.primary.withValues(alpha: 0.16)
        : tokens.primarySoft;
    return Container(
      height: 19,
      padding: EdgeInsets.fromLTRB(isAll ? 5 : 3, 0, 6, 0),
      decoration: BoxDecoration(
        color: pillBg,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          if (isAll)
            Icon(Icons.groups_rounded, size: 12, color: tokens.primary)
          else if (TaskBotAvatarScope.resolveAvatar(
                context,
                direct: member?.avatar,
                botId: member?.botId,
              )
              case final avatar?)
            TaskBotAvatar(avatar: avatar, size: 14)
          else
            CircleAvatar(
              radius: 7,
              backgroundColor: tokens.primary.withValues(alpha: 0.22),
              child: Text(
                (member?.displayName ?? 'B').substring(0, 1),
                style: TextStyle(
                  fontSize: 8.5,
                  height: 1.0,
                  fontWeight: FontWeight.w700,
                  color: tokens.primary,
                ),
              ),
            ),
          const SizedBox(width: 4),
          Text(
            isAll ? '@${context.tr('全体成员')}' : '@${member?.displayName ?? ''}',
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: tokens.primary,
              fontSize: 12,
              fontWeight: FontWeight.w600,
              height: 1.0,
            ),
          ),
        ],
      ),
    );
  }
}
