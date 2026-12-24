part of 'botgroup_delegation_cards.dart';

Widget _buildSubtaskCard(
  BuildContext context,
  BotGroupDelegationCards widget,
  _ResolvedHandoff item,
  int index, {
  required bool taskExpanded,
  required VoidCallback onToggle,
}) {
  final tokens = context.appThemeTokens;
  final state = item.state;
  final live = item.liveAct;
  final reply = item.replyMsg;
  final branchModelAndEffort = formatBotGroupModelAndEffort(
    model: reply?.senderModel ?? item.member?.model,
    provider: item.member?.provider,
    reasoningEffort: reply != null
        ? reply.senderReasoningEffort
        : item.member?.reasoningEffort,
  );

  VoidCallback? cardTap;
  if (state == _HandoffCardState.waitingApproval ||
      state == _HandoffCardState.running) {
    final botId = item.targetBotId;
    if (botId != null && botId.isNotEmpty && widget.onOpenLiveDetail != null) {
      cardTap = () => widget.onOpenLiveDetail!(botId);
    }
  } else if (state == _HandoffCardState.completed &&
      reply != null &&
      widget.onJumpToReply != null) {
    cardTap = () => widget.onJumpToReply!(reply.seq);
  }

  String? latestStep;
  if (live != null) {
    if (live.steps.isNotEmpty) {
      latestStep = live.steps.last.title;
    } else if (live.preview != null && live.preview!.trim().isNotEmpty) {
      latestStep = live.preview!.trim();
    } else if (live.label.trim().isNotEmpty) {
      latestStep = live.label.trim();
    }
  }
  final elapsed = live != null
      ? formatBotGroupElapsed(live.startedAt ?? live.updatedAt)
      : '';

  return Material(
    color: Colors.transparent,
    child: InkWell(
      key: ValueKey('botgroup-handoff-subcard-${widget.dispatchSeq}-$index'),
      onTap: cardTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                if (item.member?.avatar != null)
                  TaskBotAvatar(avatar: item.member!.avatar!, size: 20)
                else
                  CircleAvatar(
                    radius: 10,
                    backgroundColor: tokens.primary.withValues(alpha: 0.14),
                    child: Text(
                      item.displayName.isNotEmpty
                          ? item.displayName.substring(0, 1)
                          : 'B',
                      style: TextStyle(
                        fontSize: 9,
                        fontWeight: FontWeight.w700,
                        color: tokens.primary,
                      ),
                    ),
                  ),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        item.displayName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.labelMedium
                            ?.copyWith(
                              fontWeight: FontWeight.w700,
                              color: tokens.textPrimary,
                            ),
                      ),
                      if (branchModelAndEffort != null)
                        Text(
                          branchModelAndEffort,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(color: tokens.textMuted),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                _buildSubcardStatus(context, state),
              ],
            ),
            if (item.handoff.task.isNotEmpty) ...[
              const SizedBox(height: 6),
              GestureDetector(
                onTap: onToggle,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.handoff.task,
                      maxLines: taskExpanded ? null : 2,
                      overflow: taskExpanded
                          ? TextOverflow.visible
                          : TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.textSecondary,
                        height: 1.4,
                      ),
                    ),
                    if (!taskExpanded && item.handoff.task.length > 72)
                      Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Text(
                          context.tr('展开'),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: tokens.primary,
                                fontWeight: FontWeight.w600,
                              ),
                        ),
                      ),
                  ],
                ),
              ),
            ],
            if (live != null && (latestStep != null || elapsed.isNotEmpty)) ...[
              const SizedBox(height: 6),
              Row(
                children: [
                  if (latestStep != null && latestStep.isNotEmpty)
                    Expanded(
                      child: Container(
                        padding: const EdgeInsets.only(left: 7),
                        decoration: BoxDecoration(
                          border: Border(
                            left: BorderSide(
                              width: 2.0,
                              color: state == _HandoffCardState.waitingApproval
                                  ? tokens.warning
                                  : tokens.motion.opticalAccent.withValues(
                                      alpha: 0.65,
                                    ),
                            ),
                          ),
                        ),
                        child: Text(
                          latestStep,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                fontFamily: 'monospace',
                                fontSize: 11.5,
                                color:
                                    state == _HandoffCardState.waitingApproval
                                    ? tokens.warning
                                    : tokens.textSecondary,
                              ),
                        ),
                      ),
                    )
                  else
                    const Spacer(),
                  if (elapsed.isNotEmpty) ...[
                    const SizedBox(width: 8),
                    Text(
                      elapsed,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.textMuted,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ],
        ),
      ),
    ),
  );
}

Widget _buildSubcardStatus(BuildContext context, _HandoffCardState state) {
  final tokens = context.appThemeTokens;
  final reduced = AppMotion.isReduced(context);
  return switch (state) {
    _HandoffCardState.waitingApproval => Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(Icons.shield_outlined, size: 13, color: tokens.warning),
        const SizedBox(width: 4),
        Text(
          context.tr('待审批'),
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            color: tokens.warning,
            fontWeight: FontWeight.w600,
          ),
        ),
      ],
    ),
    _HandoffCardState.running => Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (reduced)
          Container(
            width: 11,
            height: 11,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              border: Border.all(
                color: tokens.motion.opticalAccent,
                width: 1.7,
              ),
            ),
          )
        else
          SizedBox(
            width: 11,
            height: 11,
            child: CircularProgressIndicator(
              strokeWidth: 1.7,
              color: tokens.motion.opticalAccent,
            ),
          ),
        const SizedBox(width: 5),
        Text(
          context.tr('工作中'),
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            color: tokens.textPrimary,
            fontWeight: FontWeight.w600,
          ),
        ),
      ],
    ),
    _HandoffCardState.completed => Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(
          Icons.check_circle_outline_rounded,
          size: 13,
          color: tokens.success.withValues(alpha: 0.88),
        ),
        const SizedBox(width: 3),
        Text(
          context.tr('已完成 · 看回复'),
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            color: tokens.success.withValues(alpha: 0.88),
            fontWeight: FontWeight.w600,
          ),
        ),
      ],
    ),
    _HandoffCardState.idle => Text(
      context.tr('已派发'),
      style: Theme.of(
        context,
      ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
    ),
  };
}

class _StackedTargetAvatars extends StatelessWidget {
  const _StackedTargetAvatars({required this.items, required this.cutoutColor});

  final List<_ResolvedHandoff> items;
  final Color cutoutColor;

  @override
  Widget build(BuildContext context) {
    final shown = items.take(3).toList(growable: false);
    final tokens = context.appThemeTokens;
    const size = 18.0;
    const step = 12.0;
    final width = shown.isEmpty ? 0.0 : size + (shown.length - 1) * step;

    return SizedBox(
      width: width,
      height: size,
      child: Stack(
        children: [
          for (var i = 0; i < shown.length; i += 1)
            Positioned(
              left: i * step,
              child: Container(
                width: size,
                height: size,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(color: cutoutColor, width: 1.2),
                ),
                child: shown[i].member?.avatar != null
                    ? ClipOval(
                        child: TaskBotAvatar(
                          avatar: shown[i].member!.avatar!,
                          size: size - 2.4,
                        ),
                      )
                    : CircleAvatar(
                        radius: (size - 2.4) / 2,
                        backgroundColor: tokens.primary.withValues(alpha: 0.16),
                        child: Text(
                          shown[i].displayName.isNotEmpty
                              ? shown[i].displayName.substring(0, 1)
                              : 'B',
                          style: TextStyle(
                            fontSize: 8,
                            fontWeight: FontWeight.w700,
                            color: tokens.primary,
                          ),
                        ),
                      ),
              ),
            ),
        ],
      ),
    );
  }
}
