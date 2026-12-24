part of 'botgroup_editor_sheet_view.dart';

extension _MemberOverview on _BotGroupEditorSheetState {
  Widget _buildMemberBadge(
    BuildContext context,
    BotGroupManualMemberDraftItem item,
  ) {
    final tokens = context.appThemeTokens;
    final isLead = item.role == 'lead';
    final canWrite = _c.hasWorkspace && isWritableMemberRole(item.role);
    final label = isLead
        ? context.tr('负责人')
        : canWrite
        ? context.tr('可改文件')
        : context.tr('仅协作');
    final bgColor = isLead
        ? tokens.primarySoft
        : canWrite
        ? tokens.successSoft
        : tokens.surfaceSoft;
    final fgColor = isLead
        ? tokens.primary
        : canWrite
        ? tokens.success
        : tokens.textSecondary;

    return Container(
      key: ValueKey('botgroup-member-badge-${item.bot.id}'),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: fgColor,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }

  Widget _memberList(List<BotGroupManualMemberDraftItem> selected) {
    final t = context.appThemeTokens;
    final lead = selected.where((m) => m.isLead).firstOrNull;
    final count = selected.where((m) => isWritableMemberRole(m.role)).length;
    final over = selected.length > botGroupMaxMembers;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          context.tr('群成员'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                      ),
                      const SizedBox(width: 6),
                      _pill(
                        '${selected.length}/$botGroupMaxMembers',
                        over ? t.warningSoft : t.surfaceSoft,
                        over ? t.warning : t.textSecondary,
                      ),
                    ],
                  ),
                  if (lead != null)
                    Text(
                      "${context.tr('负责人')} · ${lead.bot.name}${_c.hasWorkspace ? ' · $count ${context.tr('可改文件')}' : ''}",
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: _caption(t.textMuted),
                    ),
                ],
              ),
            ),
            TextButton.icon(
              key: const ValueKey('botgroup-editor-manage-members-btn'),
              onPressed: _c.loadingBots || _c.members.isEmpty
                  ? null
                  : _manageMembers,
              style: TextButton.styleFrom(
                backgroundColor: t.surfaceSoft,
                minimumSize: const Size(44, 34),
                padding: const EdgeInsets.symmetric(horizontal: 10),
              ),
              icon: const Icon(Icons.add, size: 18),
              label: Text(context.tr('管理成员')),
            ),
          ],
        ),
        AnimatedSize(
          key: _undoKey,
          duration: AppMotion.resolve(context, AppMotion.standard),
          child: _c.notice == null
              ? const SizedBox.shrink()
              : Container(
                  key: const ValueKey('botgroup-editor-undo-remove-bar'),
                  margin: const EdgeInsets.only(top: 8),
                  padding: const EdgeInsets.only(left: 10),
                  decoration: BoxDecoration(
                    color: Color.alphaBlend(t.warningSoft, t.surface),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.undo, size: 16, color: t.warning),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          _c.notice!,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: _caption(t.warning),
                        ),
                      ),
                      TextButton(
                        key: const ValueKey('botgroup-editor-undo-remove-btn'),
                        onPressed: _c.undo,
                        child: Text(context.tr('撤销')),
                      ),
                    ],
                  ),
                ),
        ),
        const SizedBox(height: 8),
        if (_c.loadingBots || selected.isEmpty)
          Material(
            color: t.surfaceSoft,
            borderRadius: BorderRadius.circular(16),
            clipBehavior: Clip.antiAlias,
            child: ListTile(
              leading: _c.loadingBots
                  ? const SizedBox.square(
                      dimension: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : null,
              title: Text(
                context.tr(
                  _c.loadingBots
                      ? '正在加载智能体…'
                      : _c.members.isEmpty
                      ? '暂无可用智能体，请先创建至少一个智能体。'
                      : '点击选择群成员',
                ),
              ),
              onTap: _c.loadingBots || _c.members.isEmpty
                  ? null
                  : _manageMembers,
            ),
          )
        else
          Material(
            color: t.surfaceSoft,
            borderRadius: BorderRadius.circular(16),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                for (final m in selected) ...[
                  if (m != selected.first)
                    Divider(
                      height: 0.5,
                      thickness: 0.5,
                      indent: 56,
                      color: AppModalStyle.innerDividerColor(t),
                    ),
                  Semantics(
                    key: ValueKey('botgroup-member-card-${m.bot.id}'),
                    hint: context.tr('配置权限与专长'),
                    child: InkWell(
                      key: ValueKey('botgroup-editor-member-row-${m.bot.id}'),
                      onTap: () => _editMember(m),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(minHeight: 58),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          child: Row(
                            children: [
                              TaskBotAvatar(avatar: m.bot.avatar, size: 32),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        Flexible(
                                          child: Text(
                                            m.bot.name,
                                            style: const TextStyle(
                                              fontSize: 14,
                                              fontWeight: FontWeight.w600,
                                            ),
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                          ),
                                        ),
                                        if (m.isLead || _c.hasWorkspace) ...[
                                          const SizedBox(width: 6),
                                          _buildMemberBadge(context, m),
                                        ],
                                      ],
                                    ),
                                    Text(
                                      [
                                        _model(m),
                                        m.focusController.text.trim(),
                                      ].where((s) => s.isNotEmpty).join(' · '),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: _caption(t.textMuted),
                                    ),
                                  ],
                                ),
                              ),
                              Icon(
                                Icons.chevron_right_rounded,
                                size: 18,
                                color: t.textMuted,
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
      ],
    );
  }
}
