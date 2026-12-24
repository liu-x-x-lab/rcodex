part of 'botgroup_create_ai_view.dart';

extension on _BotGroupAiCreateViewState {
  Widget _buildPreview(BuildContext context) {
    final tokens = context.appThemeTokens;
    final creating = widget.phase == BotGroupAiPhase.creating;
    final isCommitFailed = widget.phase == BotGroupAiPhase.commitFailed;
    final selectedMembers = widget.members
        .where((m) => m.selected)
        .toList(growable: false);
    final selectedCount = selectedMembers.length;
    final selectedNewCount = selectedMembers.where((m) => !m.isReuse).length;
    final hasValidMembers =
        selectedCount > 0 &&
        (selectedNewCount == 0 ||
            (widget.hasEnabledModel && !widget.loadingModelCatalog));
    final canCommit =
        !creating &&
        widget.groupNameController.text.trim().isNotEmpty &&
        hasValidMembers;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (!widget.loadingModelCatalog &&
            !widget.hasEnabledModel &&
            selectedNewCount > 0) ...[
          const BotGroupNoModelBanner(
            key: ValueKey('botgroup-ai-no-model-banner'),
          ),
          const SizedBox(height: 10),
        ],
        Row(
          children: [
            Expanded(
              child: Text(
                context.tr('方案预览'),
                style: Theme.of(context).textTheme.labelLarge?.copyWith(
                  color: tokens.textSecondary,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            TextButton(
              key: const ValueKey('botgroup-ai-edit-prompt-btn'),
              onPressed: creating ? null : widget.onBackToEditPrompt,
              style: TextButton.styleFrom(
                visualDensity: VisualDensity.compact,
                minimumSize: const Size(44, 36),
              ),
              child: Text(context.tr('修改需求')),
            ),
          ],
        ),
        if (widget.warnings.isNotEmpty) ...[
          Container(
            margin: const EdgeInsets.only(bottom: 10),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: tokens.warningSoft,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Row(
              children: [
                Icon(
                  Icons.warning_amber_rounded,
                  size: 16,
                  color: tokens.warning,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    widget.warnings.join(' · '),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: tokens.warning,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
        TextField(
          key: const ValueKey('botgroup-ai-group-name-input'),
          controller: widget.groupNameController,
          enabled: !creating,
          decoration: InputDecoration(
            labelText: context.tr('协作群名称 *'),
            hintText: context.tr('例如：全栈产品研发群'),
            filled: true,
            fillColor: tokens.surfaceSoft,
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide(
                color: tokens.border.withValues(alpha: 0.72),
                width: 0.8,
              ),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide(
                color: tokens.border.withValues(alpha: 0.72),
                width: 0.8,
              ),
            ),
          ),
        ),
        if (_hasWorkspace) ...[
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(
              children: [
                Icon(
                  Icons.folder_outlined,
                  size: 15,
                  color: tokens.textSecondary,
                ),
                const SizedBox(width: 7),
                Expanded(
                  child: Text(
                    formatShortWorkspacePath(widget.workspacePath),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: tokens.textSecondary,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 8),
          BotGroupWorktreeToggleRow(
            worktreeMode: widget.worktreeMode,
            disabled: creating,
            onChanged: widget.onWorktreeModeChanged,
          ),
        ],
        const SizedBox(height: 10),
        Container(
          decoration: BoxDecoration(
            color: tokens.surfaceSoft,
            borderRadius: BorderRadius.circular(14),
          ),
          clipBehavior: Clip.antiAlias,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 10, 12, 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        '${context.tr('团队成员')} · ${context.tr('已选')} $selectedCount/${widget.members.length}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.labelMedium
                            ?.copyWith(
                              color: tokens.textSecondary,
                              fontWeight: FontWeight.w600,
                            ),
                      ),
                    ),
                    if (selectedNewCount >= botGroupMaxAiNewBots)
                      Text(
                        '${context.tr('新建')} $selectedNewCount/$botGroupMaxAiNewBots',
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                  ],
                ),
              ),
              Divider(
                height: 0.5,
                thickness: 0.5,
                color: tokens.border.withValues(alpha: 0.6),
              ),
              for (var i = 0; i < widget.members.length; i += 1) ...[
                _buildAiMemberTile(
                  context,
                  index: i,
                  item: widget.members[i],
                  selectedCount: selectedCount,
                  creating: creating,
                ),
                if (i + 1 < widget.members.length)
                  Divider(
                    height: 0.5,
                    thickness: 0.5,
                    color: tokens.border.withValues(alpha: 0.55),
                  ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 16),
        if (creating)
          FilledButton.icon(
            onPressed: null,
            style: FilledButton.styleFrom(
              minimumSize: const Size(double.infinity, 44),
              shape: const StadiumBorder(),
            ),
            icon: const SizedBox.square(
              dimension: 15,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
            label: Text(context.tr('正在创建…')),
          )
        else
          Row(
            children: [
              Expanded(
                flex: 4,
                child: OutlinedButton(
                  key: const ValueKey('botgroup-ai-regenerate-btn'),
                  onPressed: widget.onGenerate,
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 44),
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    shape: const StadiumBorder(),
                  ),
                  child: Text(
                    context.tr('重新生成'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                flex: 6,
                child: FilledButton(
                  key: const ValueKey('botgroup-ai-commit-btn'),
                  onPressed: canCommit ? widget.onCommit : null,
                  style: FilledButton.styleFrom(
                    minimumSize: const Size(0, 44),
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    shape: const StadiumBorder(),
                  ),
                  child: Text(
                    isCommitFailed ? context.tr('重试创建') : context.tr('确认创建协作群'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ),
            ],
          ),
      ],
    );
  }
}
