part of '../../../screens/taskbots_screen.dart';

extension on _TaskBotsScreenState {
  Widget _buildStatusBadge(BuildContext context, TaskBotModel bot) {
    final tokens = context.appThemeTokens;
    if (!bot.enabled) {
      return Padding(
        padding: const EdgeInsets.only(left: 6),
        child: Text(
          context.tr('已停用'),
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            fontSize: 11,
            fontWeight: FontWeight.w500,
            color: tokens.textMuted,
          ),
        ),
      );
    }
    if (bot.needsAttention) {
      return Padding(
        padding: const EdgeInsets.only(left: 6),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
          decoration: BoxDecoration(
            color: tokens.warning.withValues(alpha: 0.16),
            borderRadius: BorderRadius.circular(999),
          ),
          child: Text(
            bot.stats.awaitingConfirmation > 0
                ? (bot.stats.awaitingConfirmation > 1
                      ? '${context.tr('待确认')} ${bot.stats.awaitingConfirmation}'
                      : context.tr('待确认'))
                : (bot.stats.pendingInputCount > 1
                      ? '${context.tr('待回答')} ${bot.stats.pendingInputCount}'
                      : context.tr('待回答')),
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              fontSize: 10,
              fontWeight: FontWeight.w700,
              color: tokens.warning,
            ),
          ),
        ),
      );
    }
    return const SizedBox.shrink();
  }

  Widget _buildBotCard(BuildContext context, TaskBotModel bot) => Builder(
    key: ValueKey('taskbot-list-card-${bot.id}'),
    builder: (anchor) => _buildAnchoredCard(anchor, bot),
  );

  Widget _buildAnchoredCard(BuildContext context, TaskBotModel bot) {
    final tokens = context.appThemeTokens;
    final dirName = taskBotWorkspaceBasename(bot.workspacePath);
    final metaParts = <String>[
      if (bot.model != null && bot.model!.trim().isNotEmpty)
        bot.model!.trim()
      else if (bot.provider.trim().isNotEmpty)
        bot.provider.trim(),
      if (dirName.isNotEmpty) dirName,
    ];
    final metaText = metaParts.join(' · ');
    final sub = buildTaskBotListSubtitle(context, bot);
    final timeLabel = formatBotGroupListClock(
      taskBotConsoleSortScoreMs(bot) > 0 ? bot.lastMessageAt : null,
    );
    final needsAttention = bot.needsAttention;
    final cardColor = needsAttention ? tokens.warningSoft : tokens.surface;
    final subtitleColor = sub.attention
        ? tokens.warning
        : sub.highlight
        ? tokens.primary
        : tokens.textMuted;

    return Material(
      color: cardColor,
      borderRadius: BorderRadius.circular(16),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onLongPress: () => _pins.showActions(
          context,
          bot,
          widget.gatewayApi,
          widget.config,
          toastContext: this.context,
        ),
        onTap: () => unawaited(_openBot(bot)),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              TaskBotAvatarStatusBox(
                bot: bot,
                size: 44,
                cutoutColor: cardColor,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Row(
                            children: [
                              Flexible(
                                child: Text(
                                  bot.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.bodyMedium
                                      ?.copyWith(
                                        fontSize: 15,
                                        height: 1.25,
                                        fontWeight: FontWeight.w600,
                                        color: bot.enabled
                                            ? tokens.textPrimary
                                            : tokens.textMuted,
                                      ),
                                ),
                              ),
                              if (bot.isPinned)
                                Icon(
                                  Icons.push_pin_rounded,
                                  size: 13,
                                  color: tokens.textMuted,
                                  semanticLabel: context.tr('已置顶智能体'),
                                ),
                              _buildStatusBadge(context, bot),
                            ],
                          ),
                        ),
                        if (timeLabel.isNotEmpty) ...[
                          const SizedBox(width: 6),
                          Text(
                            timeLabel,
                            key: ValueKey('taskbot-list-time-${bot.id}'),
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(
                                  fontSize: 11.5,
                                  color: tokens.textMuted,
                                  fontFeatures: const [
                                    FontFeature.tabularFigures(),
                                  ],
                                ),
                          ),
                        ],
                      ],
                    ),
                    if (sub.text.isNotEmpty) ...[
                      const SizedBox(height: 3),
                      Text(
                        sub.text,
                        key: ValueKey('taskbot-list-subtitle-${bot.id}'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          fontSize: 13,
                          height: 1.3,
                          fontWeight: (sub.attention || sub.highlight)
                              ? FontWeight.w500
                              : FontWeight.w400,
                          color: subtitleColor,
                        ),
                      ),
                    ],
                    if (metaText.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        metaText,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          fontSize: 11.5,
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 6),
              Icon(Icons.chevron_right_rounded, color: tokens.textMuted),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _openBot(TaskBotModel bot) async {
    final list = _list;
    await AppRouter.openTaskBotDetail<void>(
      context,
      (_) => TaskBotDetailScreen(
        config: widget.config,
        bot: bot,
        pins: _pins,
        namespaceId: widget.namespaceId,
        gatewayApi: widget.gatewayApi,
        providerRepository: widget.providerRepository,
        fetchChat: widget.fetchChat,
        onBotUpdated: (snapshot) => list.applyBotSnapshot(bot.id, snapshot),
      ),
    );
    if (mounted) unawaited(list.refresh());
  }
}
