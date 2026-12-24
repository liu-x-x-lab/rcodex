import 'dart:async';
import 'package:flutter/material.dart';
import '../../../models/taskbot.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import 'package:flutter/services.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_window_layout.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/message_meta_formatters.dart';
import '../../../widgets/plan/archived_plan_card.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/taskbots/taskbot_chat_cards.dart';

Widget buildTaskBotMessageTile(
  BuildContext context,
  TaskBotChatMessage msg, {
  required TaskBotModel bot,
  required TaskBotDeliveryReceipt? receipt,
  required Widget Function() markdown,
  required Widget Function() attachments,
  required VoidCallback tick,
  required VoidCallback dispatch,
  required VoidCallback reedit,
  required bool interruptible,
}) {
  String taskEventLabel(String? event) {
    return switch (event) {
      'submitted' => context.tr('群任务'),
      'confirmed' => context.tr('确认执行'),
      'revised' => context.tr('补充重析'),
      'cancelled' => context.tr('取消任务'),
      'plan_ready' => context.tr('分析方案'),
      'completed' => context.tr('已完成交付'),
      'failed' => context.tr('执行失败'),
      _ => context.tr('任务'),
    };
  }

  Future<void> showMessageActions(TaskBotChatMessage msg) async {
    final hasText = msg.content.trim().isNotEmpty;
    if (!hasText) return;
    tick();
    await showAppModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      maxHeightRatio: AppModalStyle.lightMenuSheetMaxHeightRatio,
      builder: (sheetCtx) => SingleChildScrollView(
        child: Column(
          key: ValueKey('taskbot-msg-menu-${msg.id}'),
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.send_outlined),
              title: Text(context.tr('转到协作群')),
              onTap: () async {
                Navigator.pop(sheetCtx);
                dispatch();
              },
            ),
            if (msg.isUser)
              ConstrainedBox(
                constraints: BoxConstraints(
                  maxHeight: MediaQuery.sizeOf(context).height * .22,
                ),
                child: SingleChildScrollView(
                  child: SelectableText(msg.content),
                ),
              ),
            if (msg.isUser)
              ListTile(
                minTileHeight: 48,
                leading: const Icon(Icons.edit_outlined),
                title: Text(context.tr(interruptible ? '中止并重编' : '编辑重发')),
                onTap: () {
                  Navigator.pop(sheetCtx);
                  reedit();
                },
              ),
            ListTile(
              leading: const Icon(Icons.copy_rounded),
              title: Text(context.tr('复制全文')),
              onTap: () {
                Navigator.of(sheetCtx).pop();
                Clipboard.setData(ClipboardData(text: msg.content));
                tick();
                AppToast.showSuccess(context, context.tr('已复制'));
              },
            ),
            const SizedBox(height: 16),
          ],
        ),
      ),
    );
  }

  final tokens = context.appThemeTokens;
  final timeLabel = formatBotGroupMessageClock(msg.createdAt);
  final hasCopyableText = msg.content.trim().isNotEmpty;
  if (msg.isUser) {
    final hasUserHeader =
        msg.taskId != null || timeLabel.isNotEmpty || hasCopyableText;
    return Align(
      alignment: Alignment.centerRight,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: AppPaneMetricsScope.widthOf(context) * 0.82,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            if (hasUserHeader)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onLongPress: hasCopyableText
                      ? () => unawaited(showMessageActions(msg))
                      : null,
                  child: Wrap(
                    alignment: WrapAlignment.end,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    spacing: 6,
                    runSpacing: 2,
                    children: [
                      if (msg.taskId != null)
                        Text(
                          [
                            taskEventLabel(msg.taskEvent),
                            if (msg.sourceLabel != null &&
                                msg.sourceLabel!.isNotEmpty)
                              msg.sourceLabel!,
                            msg.taskId!,
                          ].join(' · '),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: tokens.primary,
                                fontWeight: FontWeight.w600,
                              ),
                        ),
                      if (timeLabel.isNotEmpty)
                        Text(
                          timeLabel,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: tokens.textMuted,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                        ),
                      if (hasCopyableText)
                        InkWell(
                          key: ValueKey('taskbot-msg-actions-${msg.id}'),
                          borderRadius: BorderRadius.circular(999),
                          onTap: () => unawaited(showMessageActions(msg)),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 4,
                              vertical: 2,
                            ),
                            child: Icon(
                              Icons.more_horiz_rounded,
                              size: 16,
                              color: tokens.textMuted,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            if (hasCopyableText)
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 10,
                ),
                decoration: BoxDecoration(
                  color: tokens.primary.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(16),
                ),
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onLongPress: () => unawaited(showMessageActions(msg)),
                  child: Text(
                    msg.content,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: tokens.textPrimary,
                      height: 1.48,
                    ),
                  ),
                ),
              ),
            if (msg.attachments.isNotEmpty) attachments(),
            if (msg.deliveryMode == 'steered' || msg.deliveryMode == 'queued')
              TaskBotMessageDeliveryBadge(
                steered: msg.deliveryMode == 'steered',
                queueDetail: receipt,
              ),
          ],
        ),
      ),
    );
  }

  final modelAndEffort = formatBotGroupModelAndEffort(
    model: msg.model,
    provider: msg.provider,
    reasoningEffort: msg.reasoningEffort,
  );
  final usage = msg.usage;
  final usageLabel = usage != null ? formatBotGroupUsageLabel(usage) : '';

  return Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          TaskBotAvatar(avatar: bot.avatar, size: 22),
          const SizedBox(width: 8),
          Expanded(
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onLongPress: hasCopyableText
                  ? () => unawaited(showMessageActions(msg))
                  : null,
              child: Wrap(
                spacing: 6,
                runSpacing: 2,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    bot.name,
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                      color: tokens.textSecondary,
                    ),
                  ),
                  if (msg.taskId != null)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 7,
                        vertical: 1,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text(
                        taskEventLabel(msg.taskEvent),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: tokens.textSecondary,
                        ),
                      ),
                    ),
                  if (modelAndEffort != null)
                    Text(
                      modelAndEffort,
                      style: Theme.of(
                        context,
                      ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                    ),
                  if (usage != null && usageLabel.isNotEmpty)
                    Tooltip(
                      message: formatBotGroupUsageTooltip(context, usage),
                      child: Text(
                        usageLabel,
                        key: ValueKey('taskbot-msg-usage-${msg.id}'),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: tokens.textMuted,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  if (timeLabel.isNotEmpty)
                    Text(
                      timeLabel,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.textMuted,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  if (hasCopyableText)
                    InkWell(
                      key: ValueKey('taskbot-msg-actions-${msg.id}'),
                      borderRadius: BorderRadius.circular(999),
                      onTap: () => unawaited(showMessageActions(msg)),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 4,
                          vertical: 2,
                        ),
                        child: Icon(
                          Icons.more_horiz_rounded,
                          size: 16,
                          color: tokens.textMuted,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ],
      ),
      if (!msg.isUser && msg.plan != null && !msg.plan!.isEmpty)
        Padding(
          padding: const EdgeInsets.only(left: 30, top: 4),
          child: ArchivedPlanCard(plan: msg.plan!),
        ),
      if (hasCopyableText) ...[
        const SizedBox(height: 4),
        Padding(
          padding: const EdgeInsets.only(left: 30),
          child: SelectionArea(
            contextMenuBuilder: (selectionContext, selectableRegionState) {
              final buttonItems = [
                ...selectableRegionState.contextMenuButtonItems,
                ContextMenuButtonItem(
                  label: selectionContext.tr('更多操作'),
                  onPressed: () {
                    ContextMenuController.removeAny();
                    unawaited(showMessageActions(msg));
                  },
                ),
              ];
              return AdaptiveTextSelectionToolbar.buttonItems(
                anchors: selectableRegionState.contextMenuAnchors,
                buttonItems: buttonItems,
              );
            },
            child: markdown(),
          ),
        ),
      ],
      if (msg.attachments.isNotEmpty || msg.changedFiles.isNotEmpty)
        attachments(),
    ],
  );
}
