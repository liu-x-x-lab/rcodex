import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/botgroup.dart';
import '../../../models/taskbot.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import 'botgroup_mention_rich_text.dart';

enum _QuickMentionMemberStatus { idle, running, waitingApproval, unavailable }

/// 输入框上方快捷成员 @ 头像条（高 34dp）：
/// - 单点一键添加/取消 @昵称，实时高亮已选成员；
/// - 头像右下角叠加状态点：运行中 = 主色点、待审批 = 琥珀点、不可用 = 置灰禁用。
class BotGroupQuickMentionStrip extends StatelessWidget {
  const BotGroupQuickMentionStrip({
    super.key,
    required this.members,
    required this.draftText,
    required this.onToggleMember,
    required this.onToggleAll,
    this.liveActivities = const [],
    this.onUnavailableTap,
  });

  final List<BotGroupMemberModel> members;
  final String draftText;
  final ValueChanged<BotGroupMemberModel> onToggleMember;
  final VoidCallback onToggleAll;
  final List<BotGroupLiveActivityModel> liveActivities;
  final ValueChanged<BotGroupMemberModel>? onUnavailableTap;

  @override
  Widget build(BuildContext context) {
    if (members.isEmpty) return const SizedBox.shrink();
    final tokens = context.appThemeTokens;
    final extracted = extractBotGroupMentions(draftText, members);
    final liveByBotId = {for (final a in liveActivities) a.botId: a};

    return SizedBox(
      key: const ValueKey('botgroup-quick-mention-strip'),
      height: 34,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.only(bottom: 4),
        children: [
          for (final member in members) ...[
            Builder(
              builder: (context) {
                final live = liveByBotId[member.botId];
                final status = !member.available
                    ? _QuickMentionMemberStatus.unavailable
                    : live?.status == 'waiting_approval'
                    ? _QuickMentionMemberStatus.waitingApproval
                    : live != null
                    ? _QuickMentionMemberStatus.running
                    : _QuickMentionMemberStatus.idle;
                return _QuickMentionChip(
                  key: ValueKey('botgroup-quick-mention-${member.botId}'),
                  label: member.displayName,
                  avatar: TaskBotAvatarScope.resolveAvatar(
                    context,
                    direct: member.avatar,
                    botId: member.botId,
                  ),
                  selected: extracted.botIds.contains(member.botId),
                  status: status,
                  onTap: () {
                    if (!member.available) {
                      onUnavailableTap?.call(member);
                      return;
                    }
                    onToggleMember(member);
                  },
                );
              },
            ),
            const SizedBox(width: 6),
          ],
          _QuickMentionChip(
            key: const ValueKey('botgroup-quick-mention-all'),
            label: context.tr('全体成员'),
            icon: Icons.groups_rounded,
            selected: extracted.hasAll,
            status: _QuickMentionMemberStatus.idle,
            onTap: onToggleAll,
            fallbackColor: tokens.primary,
          ),
        ],
      ),
    );
  }
}

class _QuickMentionChip extends StatelessWidget {
  const _QuickMentionChip({
    super.key,
    required this.label,
    required this.selected,
    required this.status,
    required this.onTap,
    this.avatar,
    this.icon,
    this.fallbackColor,
  });

  final String label;
  final bool selected;
  final _QuickMentionMemberStatus status;
  final VoidCallback onTap;
  final TaskBotAvatarConfig? avatar;
  final IconData? icon;
  final Color? fallbackColor;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final unavailable = status == _QuickMentionMemberStatus.unavailable;
    final accent = fallbackColor ?? tokens.primary;

    Color? dotColor;
    if (status == _QuickMentionMemberStatus.running) {
      dotColor = tokens.primary;
    } else if (status == _QuickMentionMemberStatus.waitingApproval) {
      dotColor = tokens.warning;
    }

    return Opacity(
      opacity: unavailable ? 0.48 : 1,
      child: Material(
        color: selected && !unavailable
            ? accent.withValues(alpha: 0.14)
            : tokens.surface,
        shape: StadiumBorder(
          side: BorderSide(
            color: selected && !unavailable
                ? accent.withValues(alpha: 0.45)
                : tokens.border,
          ),
        ),
        child: InkWell(
          onTap: onTap,
          customBorder: const StadiumBorder(),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(5, 3, 9, 3),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Stack(
                  clipBehavior: Clip.none,
                  children: [
                    if (avatar != null)
                      TaskBotAvatar(avatar: avatar!, size: 18)
                    else if (icon != null)
                      Icon(
                        icon,
                        size: 14,
                        color: selected ? accent : tokens.textSecondary,
                      )
                    else
                      CircleAvatar(
                        radius: 9,
                        backgroundColor: accent.withValues(alpha: 0.16),
                        child: Text(
                          label.isNotEmpty ? label.substring(0, 1) : 'B',
                          style: TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w700,
                            color: accent,
                          ),
                        ),
                      ),
                    if (dotColor != null)
                      Positioned(
                        right: -1,
                        bottom: -1,
                        child: Container(
                          width: 6,
                          height: 6,
                          decoration: BoxDecoration(
                            color: dotColor,
                            shape: BoxShape.circle,
                            border: Border.all(color: tokens.surface, width: 1),
                          ),
                        ),
                      ),
                  ],
                ),
                const SizedBox(width: 5),
                Text(
                  label,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: unavailable
                        ? tokens.textMuted
                        : selected
                        ? accent
                        : tokens.textSecondary,
                    fontWeight: selected && !unavailable
                        ? FontWeight.w700
                        : FontWeight.w500,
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
