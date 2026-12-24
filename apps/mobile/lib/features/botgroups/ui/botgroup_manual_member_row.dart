part of 'botgroup_manual_create_view.dart';

extension _ManualMemberRow on _BotGroupManualCreateViewState {
  Widget _buildStepperRow(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Row(
      children: [
        Expanded(
          child: Text(
            context.tr('最大接力步数'),
            style: Theme.of(
              context,
            ).textTheme.bodyMedium?.copyWith(color: tokens.textPrimary),
          ),
        ),
        IconButton(
          key: const ValueKey('botgroup-manual-hops-dec'),
          visualDensity: VisualDensity.compact,
          onPressed: !widget.submitting && widget.maxAutonomousHops > 1
              ? () => widget.onMaxHopsChanged(widget.maxAutonomousHops - 1)
              : null,
          icon: const Icon(Icons.remove_circle_outline_rounded, size: 20),
        ),
        SizedBox(
          width: 28,
          child: Text(
            '${widget.maxAutonomousHops}',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              fontWeight: FontWeight.w700,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ),
        IconButton(
          key: const ValueKey('botgroup-manual-hops-inc'),
          visualDensity: VisualDensity.compact,
          onPressed: !widget.submitting && widget.maxAutonomousHops < 30
              ? () => widget.onMaxHopsChanged(widget.maxAutonomousHops + 1)
              : null,
          icon: const Icon(Icons.add_circle_outline_rounded, size: 20),
        ),
      ],
    );
  }

  Widget _buildSelectedMemberRow(
    BuildContext context,
    BotGroupManualMemberDraftItem item,
  ) {
    final tokens = context.appThemeTokens;
    final expanded = _expandedBotId == item.bot.id;
    final canWrite =
        _hasWorkspace && isWritableBotGroupRole(item.role) && !item.isLead;
    final (String badgeLabel, BotGroupBadgeTone tone) = item.isLead
        ? (context.tr('负责人'), BotGroupBadgeTone.lead)
        : canWrite
        ? (context.tr('可改文件'), BotGroupBadgeTone.reuse)
        : (context.tr('仅协作'), BotGroupBadgeTone.neutral);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InkWell(
          key: ValueKey('botgroup-manual-member-row-${item.bot.id}'),
          onTap: widget.submitting
              ? null
              : () => _updateExpanded(() {
                  _expandedBotId = expanded ? null : item.bot.id;
                }),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 52),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              child: Row(
                children: [
                  TaskBotAvatar(avatar: item.bot.avatar, size: 32),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      item.bot.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: tokens.textPrimary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  BotGroupSemanticBadge(label: badgeLabel, tone: tone),
                  const SizedBox(width: 4),
                  Icon(
                    expanded
                        ? Icons.keyboard_arrow_up_rounded
                        : Icons.keyboard_arrow_down_rounded,
                    size: 18,
                    color: tokens.textMuted,
                  ),
                ],
              ),
            ),
          ),
        ),
        if (expanded)
          Padding(
            padding: const EdgeInsets.fromLTRB(54, 0, 12, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (!item.isLead)
                      ActionChip(
                        key: ValueKey(
                          'botgroup-manual-member-lead-${item.bot.id}',
                        ),
                        avatar: Icon(
                          Icons.stars_rounded,
                          size: 15,
                          color: tokens.primary,
                        ),
                        label: Text(context.tr('设为负责人')),
                        onPressed: widget.submitting
                            ? null
                            : () => widget.onPromoteLead(item),
                      ),
                    if (_hasWorkspace && !item.isLead)
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            context.tr('允许修改文件'),
                            style: Theme.of(context).textTheme.labelMedium
                                ?.copyWith(color: tokens.textSecondary),
                          ),
                          const SizedBox(width: 4),
                          Switch.adaptive(
                            key: ValueKey(
                              'botgroup-manual-member-write-${item.bot.id}',
                            ),
                            value: canWrite,
                            onChanged: widget.submitting
                                ? null
                                : (val) =>
                                      widget.onToggleMemberWritable(item, val),
                          ),
                        ],
                      ),
                    TextButton(
                      key: ValueKey(
                        'botgroup-manual-member-remove-${item.bot.id}',
                      ),
                      onPressed: widget.submitting
                          ? null
                          : () {
                              if (_expandedBotId == item.bot.id) {
                                _expandedBotId = null;
                              }
                              widget.onRemoveMember(item);
                            },
                      style: TextButton.styleFrom(
                        foregroundColor: tokens.danger,
                        visualDensity: VisualDensity.compact,
                      ),
                      child: Text(context.tr('移出')),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                TextField(
                  key: ValueKey('botgroup-manual-member-focus-${item.bot.id}'),
                  controller: item.focusController,
                  enabled: !widget.submitting,
                  maxLength: 300,
                  style: Theme.of(context).textTheme.bodySmall,
                  decoration: InputDecoration(
                    isDense: true,
                    counterText: '',
                    labelText: context.tr('职能专长'),
                    hintText: context.tr('例如：前端交互、API 设计与质量审查'),
                    filled: true,
                    fillColor: tokens.surface,
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(10),
                      borderSide: BorderSide.none,
                    ),
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}
