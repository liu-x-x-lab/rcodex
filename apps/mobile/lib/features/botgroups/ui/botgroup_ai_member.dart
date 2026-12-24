part of 'botgroup_create_ai_view.dart';

extension on _BotGroupAiCreateViewState {
  Widget _buildAiMemberTile(
    BuildContext context, {
    required int index,
    required BotGroupAiMemberDraftItem item,
    required int selectedCount,
    required bool creating,
  }) {
    final tokens = context.appThemeTokens;
    final expanded = _expandedMemberKey == item.keyId;
    final isLastSelected = item.selected && selectedCount <= 1;
    final canToggleWrite = _hasWorkspace && !item.isLead;
    final canWrite =
        _hasWorkspace && isWritableBotGroupRole(item.role) && !item.isLead;

    return AnimatedOpacity(
      duration: MediaQuery.disableAnimationsOf(context)
          ? Duration.zero
          : const Duration(milliseconds: 140),
      opacity: item.selected ? 1.0 : 0.48,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            key: ValueKey('botgroup-ai-member-row-$index'),
            onTap: creating || !item.selected
                ? null
                : () => _update(() {
                    _expandedMemberKey = expanded ? null : item.keyId;
                  }),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 52),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                child: Row(
                  children: [
                    Checkbox(
                      key: ValueKey('botgroup-ai-member-check-$index'),
                      value: item.selected,
                      visualDensity: VisualDensity.compact,
                      onChanged: creating || isLastSelected
                          ? null
                          : (checked) => widget.onToggleMemberSelected(
                              item,
                              checked == true,
                            ),
                    ),
                    TaskBotAvatar(avatar: item.avatar, size: 30),
                    const SizedBox(width: 9),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            item.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.bodyMedium
                                ?.copyWith(
                                  color: tokens.textPrimary,
                                  fontWeight: FontWeight.w600,
                                ),
                          ),
                          const SizedBox(height: 2),
                          Row(
                            children: [
                              Flexible(
                                child: Text(
                                  '@${item.handle}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.labelSmall
                                      ?.copyWith(color: tokens.textMuted),
                                ),
                              ),
                              const SizedBox(width: 6),
                              BotGroupSemanticBadge(
                                label: item.isReuse
                                    ? context.tr('复用')
                                    : context.tr('将新建'),
                                tone: item.isReuse
                                    ? BotGroupBadgeTone.reuse
                                    : BotGroupBadgeTone.create,
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 6),
                    if (item.isLead)
                      BotGroupSemanticBadge(
                        label: context.tr('负责人'),
                        tone: BotGroupBadgeTone.lead,
                      )
                    else if (item.selected)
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
          if (expanded && item.selected)
            Padding(
              padding: const EdgeInsets.fromLTRB(48, 0, 12, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (!item.isLead)
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        ActionChip(
                          key: ValueKey('botgroup-ai-member-lead-$index'),
                          avatar: Icon(
                            Icons.stars_rounded,
                            size: 15,
                            color: tokens.primary,
                          ),
                          label: Text(context.tr('设为负责人')),
                          onPressed: creating
                              ? null
                              : () => widget.onPromoteLead(item),
                        ),
                        if (canToggleWrite)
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
                                  'botgroup-ai-member-write-$index',
                                ),
                                value: canWrite,
                                onChanged: creating
                                    ? null
                                    : (val) => widget.onToggleMemberWritable(
                                        item,
                                        val,
                                      ),
                              ),
                            ],
                          ),
                      ],
                    ),
                  const SizedBox(height: 6),
                  TextField(
                    key: ValueKey('botgroup-ai-member-focus-$index'),
                    controller: item.focusController,
                    enabled: !creating,
                    maxLength: 300,
                    style: Theme.of(context).textTheme.bodySmall,
                    decoration: InputDecoration(
                      isDense: true,
                      counterText: '',
                      labelText: context.tr('职能焦点'),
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
      ),
    );
  }
}
