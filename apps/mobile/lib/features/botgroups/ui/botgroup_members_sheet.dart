part of 'botgroup_detail_sheets.dart';

/// 展示 BOT 群成员清单底部弹窗（Tier 3 悬浮内容抽屉），支持点击成员快捷 @ 提及。
Future<void> showBotGroupMembersSheet(
  BuildContext context, {
  required AuthConfig config,
  required BotGroupModel group,
  required ValueChanged<BotGroupMemberModel> onMentionMember,
}) async {
  await showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    horizontalInset: AppModalStyle.processSheetHorizontalInset,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    builder: (ctx) {
      final tokens = ctx.appThemeTokens;
      final dividerColor = AppModalStyle.innerDividerColor(tokens);
      return TaskBotAvatarScope(
        config: config,
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(ctx).height * 0.72,
          ),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(4, 0, 0, 10),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '${ctx.tr('群成员')} (${group.members.length})',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(ctx).textTheme.titleMedium
                                  ?.copyWith(
                                    fontSize: 16.5,
                                    fontWeight: FontWeight.w700,
                                    color: tokens.textPrimary,
                                  ),
                            ),
                            if (group.workspacePath?.trim().isNotEmpty ==
                                true) ...[
                              const SizedBox(height: 2),
                              Text(
                                group.workspacePath!.trim(),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(ctx).textTheme.labelSmall
                                    ?.copyWith(color: tokens.textMuted),
                              ),
                            ],
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      IconButton(
                        onPressed: () => Navigator.of(ctx).pop(),
                        tooltip: MaterialLocalizations.of(
                          ctx,
                        ).closeButtonTooltip,
                        style: IconButton.styleFrom(
                          minimumSize: const Size(44, 44),
                          padding: EdgeInsets.zero,
                        ),
                        icon: Container(
                          width: 34,
                          height: 34,
                          decoration: BoxDecoration(
                            color: tokens.surfaceSoft,
                            shape: BoxShape.circle,
                          ),
                          child: Icon(
                            Icons.close_rounded,
                            size: 18,
                            color: tokens.textSecondary,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                Flexible(
                  child: Material(
                    color: tokens.surfaceSoft,
                    borderRadius: BorderRadius.circular(
                      AppModalStyle.sheetSectionRadius,
                    ),
                    clipBehavior: Clip.antiAlias,
                    child: ListView.separated(
                      shrinkWrap: true,
                      padding: EdgeInsets.zero,
                      itemCount: group.members.length,
                      separatorBuilder: (_, _) => Container(
                        height: 0.5,
                        margin: const EdgeInsets.only(left: 58, right: 12),
                        color: dividerColor,
                      ),
                      itemBuilder: (ctx, index) {
                        final m = group.members[index];
                        return InkWell(
                          highlightColor: tokens.textPrimary.withValues(
                            alpha: 0.05,
                          ),
                          onTap: m.available
                              ? () {
                                  HapticFeedback.selectionClick();
                                  Navigator.of(ctx).pop();
                                  onMentionMember(m);
                                }
                              : null,
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(minHeight: 54),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 12,
                                vertical: 10,
                              ),
                              child: Row(
                                children: [
                                  if (m.avatar != null)
                                    TaskBotAvatar(avatar: m.avatar!, size: 34)
                                  else
                                    CircleAvatar(
                                      radius: 17,
                                      backgroundColor: tokens.primary
                                          .withValues(alpha: 0.14),
                                      child: Text(
                                        m.displayName.substring(0, 1),
                                        style: Theme.of(ctx)
                                            .textTheme
                                            .labelMedium
                                            ?.copyWith(
                                              color: tokens.primary,
                                              fontWeight: FontWeight.w700,
                                            ),
                                      ),
                                    ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Flexible(
                                              child: Text(
                                                m.displayName,
                                                maxLines: 1,
                                                overflow: TextOverflow.ellipsis,
                                                style: Theme.of(ctx)
                                                    .textTheme
                                                    .bodyMedium
                                                    ?.copyWith(
                                                      fontWeight:
                                                          FontWeight.w600,
                                                      color: tokens.textPrimary,
                                                    ),
                                              ),
                                            ),
                                            const SizedBox(width: 6),
                                            Container(
                                              padding:
                                                  const EdgeInsets.symmetric(
                                                    horizontal: 6,
                                                    vertical: 1.5,
                                                  ),
                                              decoration: BoxDecoration(
                                                color:
                                                    AppModalStyle.statusPillColor(
                                                      tokens,
                                                    ),
                                                borderRadius:
                                                    BorderRadius.circular(999),
                                              ),
                                              child: Text(
                                                botGroupRoleLabel(m.role),
                                                style: Theme.of(ctx)
                                                    .textTheme
                                                    .labelSmall
                                                    ?.copyWith(
                                                      fontSize: 10.5,
                                                      color:
                                                          tokens.textSecondary,
                                                      fontWeight:
                                                          FontWeight.w600,
                                                    ),
                                              ),
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 2),
                                        Builder(
                                          builder: (_) {
                                            final modelAndEffort =
                                                formatBotGroupModelAndEffort(
                                                  model: m.model,
                                                  provider: m.provider,
                                                  reasoningEffort:
                                                      m.reasoningEffort,
                                                );
                                            return Text(
                                              '@${m.handle}${modelAndEffort != null ? ' · $modelAndEffort' : ''}',
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: Theme.of(ctx)
                                                  .textTheme
                                                  .labelSmall
                                                  ?.copyWith(
                                                    color: tokens.textMuted,
                                                  ),
                                            );
                                          },
                                        ),
                                      ],
                                    ),
                                  ),
                                  if (!m.available)
                                    Text(
                                      ctx.tr('不可用'),
                                      style: Theme.of(ctx).textTheme.labelSmall
                                          ?.copyWith(color: tokens.danger),
                                    )
                                  else
                                    Icon(
                                      Icons.alternate_email_rounded,
                                      size: 18,
                                      color: tokens.textMuted,
                                    ),
                                ],
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
}

/// 删除 BOT 群确认弹窗（Tier 2 危险确认 Dialog，支持异步提交锁与失败内联重试）。
Future<bool> showDeleteBotGroupConfirmDialog(
  BuildContext context, {
  required String groupName,
  Future<void> Function()? onConfirm,
}) async {
  return showAppConfirmDialog(
    context,
    title: context.tr('删除协作群'),
    icon: Icons.delete_outline_rounded,
    destructive: true,
    cancelLabel: context.tr('取消'),
    confirmLabel: SessionText.deleteActionLabel,
    confirmingLabel: context.tr('删除中…'),
    onConfirm: onConfirm,
    content: Builder(
      builder: (dialogCtx) {
        final tokens = dialogCtx.appThemeTokens;
        final baseStyle = Theme.of(dialogCtx).textTheme.bodyMedium?.copyWith(
          fontSize: 14,
          height: 1.55,
          color: tokens.textSecondary,
        );
        final highlightStyle = baseStyle?.copyWith(
          fontWeight: FontWeight.w600,
          color: tokens.textPrimary,
        );
        return Text.rich(
          AppText.isCurrentEnglish
              ? TextSpan(
                  style: baseStyle,
                  children: [
                    const TextSpan(text: 'Delete '),
                    TextSpan(text: '"$groupName"', style: highlightStyle),
                    const TextSpan(
                      text:
                          '? Group chat history and configuration cannot be recovered.',
                    ),
                  ],
                )
              : TextSpan(
                  style: baseStyle,
                  children: [
                    const TextSpan(text: '确定要删除 '),
                    TextSpan(text: groupName, style: highlightStyle),
                    const TextSpan(text: ' 吗？删除后群聊记录与协作配置将无法恢复。'),
                  ],
                ),
        );
      },
    ),
  );
}
