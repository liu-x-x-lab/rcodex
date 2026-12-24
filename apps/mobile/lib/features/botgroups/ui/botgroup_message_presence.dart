part of 'botgroup_message_card.dart';

extension _MessagePresence on BotGroupMessageCard {
  Widget _stageEvent(BuildContext context, AppThemeTokens tokens) {
    final isBotProgress =
        message.senderType == 'bot' && message.senderName.isNotEmpty;
    return Center(
      child: Container(
        margin: const EdgeInsets.symmetric(vertical: 4),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        decoration: BoxDecoration(
          color: isBotProgress
              ? tokens.primary.withValues(alpha: 0.07)
              : tokens.surfaceSoft,
          borderRadius: BorderRadius.circular(14),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (isBotProgress) ...[
              Builder(
                builder: (context) {
                  final sender = resolveBotGroupMemberByToken(
                    message.senderBotId ?? message.senderName,
                    members,
                  );
                  final avatar = TaskBotAvatarScope.resolveAvatar(
                    context,
                    direct: message.senderAvatar,
                    member: sender?.avatar,
                    botId: message.senderBotId ?? sender?.botId,
                  );
                  if (avatar != null) {
                    return TaskBotAvatar(avatar: avatar, size: 18);
                  }
                  return CircleAvatar(
                    radius: 9,
                    backgroundColor: tokens.primary.withValues(alpha: 0.16),
                    child: Text(
                      message.senderName.substring(0, 1),
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.primary,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  );
                },
              ),
              const SizedBox(width: 6),
            ],
            Flexible(
              child: Text(
                '${isBotProgress ? '${message.senderName} · ' : ''}${message.content}',
                textAlign: isBotProgress ? TextAlign.start : TextAlign.center,
                style: Theme.of(
                  context,
                ).textTheme.labelSmall?.copyWith(color: tokens.textSecondary),
              ),
            ),
          ],
        ),
      ),
    );
  }

  AgentPresenceState _resolveBotMessagePresence({
    required bool isUser,
    required BotGroupMemberModel? senderMember,
  }) {
    if (isUser || liveActivities.isEmpty) {
      return AgentPresenceState.idle;
    }
    final targetBotId = (message.senderBotId?.trim().isNotEmpty == true)
        ? message.senderBotId!.trim()
        : senderMember?.botId;
    if (targetBotId == null || targetBotId.isEmpty) {
      return AgentPresenceState.idle;
    }

    BotGroupLiveActivityModel? active;
    for (final act in liveActivities) {
      if (act.botId == targetBotId) {
        active = act;
        break;
      }
    }
    if (active == null) {
      return AgentPresenceState.idle;
    }

    // 仅对当前活跃 Bot 在消息流里的最新一条非事件消息挂状态环，历史静态消息不挂动画。
    int latestSeq = -1;
    for (final m in allMessages) {
      if (m.senderType == 'user' || m.kind == 'stage_event') continue;
      final mBotId = (m.senderBotId?.trim().isNotEmpty == true)
          ? m.senderBotId!.trim()
          : resolveBotGroupMemberByToken(m.senderName, members)?.botId;
      if (mBotId == targetBotId && m.seq > latestSeq) {
        latestSeq = m.seq;
      }
    }
    if (latestSeq > 0 && message.seq != latestSeq) {
      return AgentPresenceState.idle;
    }

    return active.status == 'waiting_approval'
        ? AgentPresenceState.error
        : AgentPresenceState.working;
  }
}
