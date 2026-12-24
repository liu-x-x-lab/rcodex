part of 'botgroup_create_template_view.dart';

extension on BotGroupTemplateCreateView {
  Widget _buildSelectedHighlightCard(
    BuildContext context,
    OrgBlueprintDetailResponse detail,
  ) {
    final tokens = context.appThemeTokens;
    final bp = detail.blueprint;
    final hasWorkspace = workspacePath.trim().isNotEmpty;
    final hasReusable = detail.reusableBots.isNotEmpty;
    final newBotCount = _countNewBotsToCreate(detail);
    final needsModel = newBotCount > 0;
    final missingWorkspace = bp.requiresWorkspace && !hasWorkspace;
    final canApply =
        !submitting &&
        groupNameController.text.trim().isNotEmpty &&
        !missingWorkspace &&
        (!needsModel || (hasEnabledModel && !loadingModelCatalog));

    return Container(
      key: const ValueKey('botgroup-template-selected-card'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: tokens.primarySoft.withValues(alpha: 0.48),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
          color: tokens.primary.withValues(alpha: 0.32),
          width: 0.9,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  bp.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.titleSmall?.copyWith(
                    color: tokens.textPrimary,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              IconButton(
                key: const ValueKey('botgroup-template-collapse-btn'),
                tooltip: context.tr('收起'),
                onPressed: submitting ? null : onCollapseSelected,
                constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
                padding: EdgeInsets.zero,
                icon: Icon(
                  Icons.close_rounded,
                  size: 18,
                  color: tokens.textMuted,
                ),
              ),
            ],
          ),
          TextField(
            key: const ValueKey('botgroup-template-group-name-input'),
            controller: groupNameController,
            enabled: !submitting,
            decoration: InputDecoration(
              labelText: context.tr('协作群名称 *'),
              hintText: context.tr('例如：产品研发群'),
              filled: true,
              fillColor: tokens.surface,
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
          if (needsModel) ...[
            const SizedBox(height: 8),
            TaskBotCreateSelectorTile(
              key: const ValueKey('botgroup-template-model-picker'),
              icon: Icons.auto_awesome_outlined,
              label: context.tr('默认模型'),
              value: loadingModelCatalog
                  ? context.tr('正在加载模型目录…')
                  : modelSummary,
              placeholder: context.tr('未选择模型'),
              busy: submitting || loadingModelCatalog,
              onTap: hasEnabledModel ? onPickModel : null,
            ),
          ],
          const SizedBox(height: 8),
          TaskBotCreateSelectorTile(
            key: const ValueKey('botgroup-template-workspace-picker'),
            icon: Icons.folder_outlined,
            label: bp.requiresWorkspace
                ? context.tr('项目目录 *')
                : context.tr('项目目录（可选）'),
            value: formatShortWorkspacePath(workspacePath),
            placeholder: bp.requiresWorkspace
                ? context.tr('必选 · 点击选择项目目录')
                : context.tr('未绑定'),
            busy: submitting || pickingDirectory,
            highlightWarning: missingWorkspace,
            onTap: onPickWorkspace,
            onClear: !bp.requiresWorkspace && hasWorkspace
                ? onClearWorkspace
                : null,
          ),
          if (missingWorkspace) ...[
            const SizedBox(height: 4),
            Text(
              context.tr('该模板需要绑定项目目录'),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: tokens.warning,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
          if (hasWorkspace) ...[
            const SizedBox(height: 8),
            BotGroupWorktreeToggleRow(
              worktreeMode: worktreeMode,
              disabled: submitting,
              onHighlightCard: true,
              onChanged: onWorktreeModeChanged,
            ),
          ],
          const SizedBox(height: 10),
          Row(
            children: [
              Flexible(
                child: Text(
                  hasReusable
                      ? '${context.tr('成员方案')}（${bp.members.length}）'
                      : '${context.tr('成员方案')} · ${context.tr('将新建')} ${bp.members.length}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: tokens.textSecondary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              if (hasReusable) ...[
                const SizedBox(width: 8),
                BotGroupMiniSegmentedPill<String>(
                  value: reuseStrategy,
                  disabled: submitting,
                  onHighlightCard: true,
                  options: [
                    (
                      value: 'reuse',
                      label: context.tr('优先复用'),
                      key: const ValueKey('botgroup-template-strategy-reuse'),
                    ),
                    (
                      value: 'create_new',
                      label: context.tr('全部新建'),
                      key: const ValueKey(
                        'botgroup-template-strategy-create_new',
                      ),
                    ),
                  ],
                  onChanged: onReuseStrategyChanged,
                ),
              ],
            ],
          ),
          const SizedBox(height: 6),
          Container(
            decoration: BoxDecoration(
              color: tokens.surface,
              borderRadius: BorderRadius.circular(12),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                for (var i = 0; i < bp.members.length; i += 1) ...[
                  _buildSlotRow(
                    context,
                    slot: bp.members[i],
                    reusable: reuseStrategy == 'reuse'
                        ? detail.reusableBots[bp.members[i].memberKey]
                        : null,
                  ),
                  if (i + 1 < bp.members.length)
                    Divider(
                      height: 0.5,
                      thickness: 0.5,
                      color: tokens.border.withValues(alpha: 0.55),
                    ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 12),
          FilledButton(
            key: const ValueKey('botgroup-template-apply-btn'),
            onPressed: canApply ? onApplyBlueprint : null,
            style: FilledButton.styleFrom(
              minimumSize: const Size(double.infinity, 44),
              shape: const StadiumBorder(),
            ),
            child: submitting
                ? const SizedBox.square(
                    dimension: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : Text(context.tr('使用模板创建')),
          ),
        ],
      ),
    );
  }

  Widget _buildSlotRow(
    BuildContext context, {
    required OrgBlueprintMemberPreviewModel slot,
    required OrgBlueprintReusableBotModel? reusable,
  }) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      child: Row(
        children: [
          TaskBotAvatar(avatar: reusable?.avatar ?? slot.avatar, size: 28),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        slot.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: tokens.textPrimary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    if (slot.isLead) ...[
                      const SizedBox(width: 6),
                      BotGroupSemanticBadge(
                        label: context.tr('负责人'),
                        tone: BotGroupBadgeTone.lead,
                      ),
                    ],
                  ],
                ),
                if (slot.handle.isNotEmpty)
                  Text(
                    '@${slot.handle}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(
                      context,
                    ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 6),
          Flexible(
            flex: 0,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 112),
              child: BotGroupSemanticBadge(
                label: reusable != null
                    ? '${context.tr('复用')} · ${reusable.name}'
                    : context.tr('将新建'),
                tone: reusable != null
                    ? BotGroupBadgeTone.reuse
                    : BotGroupBadgeTone.create,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildAvatarStack(
    BuildContext context,
    OrgBlueprintSummaryModel item,
  ) {
    final tokens = context.appThemeTokens;
    final previews = item.memberPreviews.take(4).toList(growable: false);
    if (previews.isEmpty) return const SizedBox.shrink();
    final extra = item.memberCount - previews.length;
    final stackWidth =
        22.0 + (previews.length - 1) * 14.0 + (extra > 0 ? 16 : 0);

    return SizedBox(
      width: stackWidth,
      height: 22,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          for (var i = 0; i < previews.length; i += 1)
            Positioned(
              left: i * 14.0,
              child: Container(
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(color: tokens.surfaceSoft, width: 1.5),
                ),
                child: TaskBotAvatar(avatar: previews[i].avatar, size: 19),
              ),
            ),
          if (extra > 0)
            Positioned(
              left: previews.length * 14.0,
              child: Container(
                width: 22,
                height: 22,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: tokens.surfaceRaised,
                  shape: BoxShape.circle,
                  border: Border.all(color: tokens.surfaceSoft, width: 1.5),
                ),
                child: Text(
                  '+$extra',
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    fontSize: 9.5,
                    fontWeight: FontWeight.w700,
                    color: tokens.textSecondary,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
