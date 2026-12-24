part of 'botgroup_markdown_mentions.dart';

extension on _BotGroupClaimMessageItemState {
  Widget _buildMemberAvatar(
    BuildContext context, {
    required AppThemeTokens tokens,
    required BotGroupMemberModel? member,
    required String displayName,
    required double size,
  }) {
    if (member?.avatar != null) {
      return TaskBotAvatar(avatar: member!.avatar!, size: size);
    }
    final radius = size / 2;
    return CircleAvatar(
      radius: radius,
      backgroundColor: tokens.primary.withValues(alpha: 0.14),
      child: Text(
        displayName.isNotEmpty ? displayName.substring(0, 1) : 'B',
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: tokens.primary,
          fontSize: size <= 20 ? 10 : 12,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }

  Widget _buildCompactEmptyNoteClaim(
    BuildContext context, {
    required AppThemeTokens tokens,
    required BotGroupMemberModel? member,
    required String targetBotId,
    required String displayName,
    required BotGroupClaimTurnStatus status,
  }) {
    if (status == BotGroupClaimTurnStatus.completed) {
      return const SizedBox.shrink();
    }

    final isLive =
        status == BotGroupClaimTurnStatus.running ||
        status == BotGroupClaimTurnStatus.waitingApproval;
    final dotColor = switch (status) {
      BotGroupClaimTurnStatus.running => tokens.primary,
      BotGroupClaimTurnStatus.waitingApproval => tokens.warning,
      BotGroupClaimTurnStatus.failed => tokens.danger,
      BotGroupClaimTurnStatus.interrupted => tokens.textMuted,
      BotGroupClaimTurnStatus.completed => tokens.textMuted,
    };
    final textColor = switch (status) {
      BotGroupClaimTurnStatus.running => tokens.textSecondary,
      BotGroupClaimTurnStatus.waitingApproval => tokens.warning,
      BotGroupClaimTurnStatus.failed => tokens.danger,
      BotGroupClaimTurnStatus.interrupted => tokens.textMuted,
      BotGroupClaimTurnStatus.completed => tokens.textMuted,
    };
    final statusCode = switch (status) {
      BotGroupClaimTurnStatus.running => 'running',
      BotGroupClaimTurnStatus.waitingApproval => 'waiting_approval',
      BotGroupClaimTurnStatus.failed => 'failed',
      BotGroupClaimTurnStatus.interrupted => 'interrupted',
      BotGroupClaimTurnStatus.completed => 'completed',
    };
    final lineText = BotMemoryText.botGroupClaimStatusLine(
      displayName,
      status: statusCode,
    );

    final rowContent = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 40),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
        child: Row(
          children: [
            _buildMemberAvatar(
              context,
              tokens: tokens,
              member: member,
              displayName: displayName,
              size: 20,
            ),
            const SizedBox(width: 8),
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(
                color: dotColor,
                shape: BoxShape.circle,
              ),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                lineText,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  fontSize: 12.5,
                  color: textColor,
                  fontWeight: status == BotGroupClaimTurnStatus.running
                      ? FontWeight.w500
                      : FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ),
    );

    final rowKey = ValueKey(
      'botgroup-claim-msg-${widget.userMessageSeq}-$targetBotId',
    );
    if (!isLive) {
      return KeyedSubtree(key: rowKey, child: rowContent);
    }

    final actionKey = ValueKey(
      status == BotGroupClaimTurnStatus.waitingApproval
          ? 'botgroup-claim-status-approval-$targetBotId'
          : 'botgroup-claim-status-running-$targetBotId',
    );
    return KeyedSubtree(
      key: rowKey,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: actionKey,
          borderRadius: BorderRadius.circular(10),
          onTap: widget.onOpenLiveSheet == null
              ? null
              : () => widget.onOpenLiveSheet!(targetBotId),
          child: rowContent,
        ),
      ),
    );
  }

  Widget _buildStatusBadge(
    BuildContext context,
    BotGroupClaimTurnStatus status,
    String targetBotId,
  ) {
    final tokens = context.appThemeTokens;
    switch (status) {
      case BotGroupClaimTurnStatus.completed:
        return const SizedBox.shrink();
      case BotGroupClaimTurnStatus.running:
        return InkWell(
          key: ValueKey('botgroup-claim-status-running-$targetBotId'),
          borderRadius: BorderRadius.circular(999),
          onTap: widget.onOpenLiveSheet == null
              ? null
              : () => widget.onOpenLiveSheet!(targetBotId),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    color: tokens.primary,
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 5),
                Text(
                  context.tr('处理中'),
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: tokens.primary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
        );
      case BotGroupClaimTurnStatus.waitingApproval:
        return InkWell(
          key: ValueKey('botgroup-claim-status-approval-$targetBotId'),
          borderRadius: BorderRadius.circular(999),
          onTap: widget.onOpenLiveSheet == null
              ? null
              : () => widget.onOpenLiveSheet!(targetBotId),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
            decoration: BoxDecoration(
              color: tokens.warning.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(999),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    color: tokens.warning,
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 5),
                Text(
                  context.tr('待审批'),
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: tokens.warning,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
        );
      case BotGroupClaimTurnStatus.failed:
        return Text(
          context.tr('回复失败'),
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            color: tokens.danger,
            fontWeight: FontWeight.w600,
          ),
        );
      case BotGroupClaimTurnStatus.interrupted:
        return Text(
          context.tr('已中断'),
          style: Theme.of(
            context,
          ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
        );
    }
  }
}
