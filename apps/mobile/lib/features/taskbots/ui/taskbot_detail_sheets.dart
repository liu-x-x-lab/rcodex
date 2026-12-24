import '../../computer_use/ui/browser_host.dart';
import '../../../widgets/session_window_shell.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/taskbot.dart';
import '../../../screens/chat_background_settings_screen.dart';
import '../../../di/app_scope.dart';
import '../../../theme/app_floating_style.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_system_ui.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_action_sheet_kit.dart';
import '../../../widgets/app_dialog.dart';
import '../../../widgets/app_floating_surface.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/target_schedules_sheet.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../state/taskbot_avatar_state_resolver.dart';
import 'taskbot_center_stage.dart';
import '../../../routing/app_router.dart';
import '../../../utils/app_haptics.dart';
part 'taskbot_detail_app_bar.dart';

/// 清空智能体对话确认弹窗（Tier 2 危险确认 Dialog，支持异步提交锁与失败内联重试）。
Future<bool> showClearTaskBotChatConfirmDialog(
  BuildContext context, {
  required String botName,
  Future<void> Function()? onConfirm,
}) async {
  return showAppConfirmDialog(
    context,
    title: context.tr('清空对话记录'),
    icon: Icons.delete_sweep_outlined,
    destructive: true,
    cancelLabel: context.tr('取消'),
    confirmLabel: context.tr('清空'),
    confirmingLabel: context.tr('清空中…'),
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
                    const TextSpan(
                      text: 'Clear chat history and reset context for ',
                    ),
                    TextSpan(text: '"$botName"', style: highlightStyle),
                    const TextSpan(text: '? This cannot be undone.'),
                  ],
                )
              : TextSpan(
                  style: baseStyle,
                  children: [
                    const TextSpan(text: '将清空 '),
                    TextSpan(text: botName, style: highlightStyle),
                    const TextSpan(text: ' 的历史消息并重置对话上下文，确认继续？'),
                  ],
                ),
        );
      },
    ),
  );
}

/// 展示单个小助手的次级操作底部面板（Tier 1 同构复用：双列快捷磁贴 + 状态卡 + 外观 + 独立危险隔离区）。
Future<void> showTaskBotActionsSheet(
  BuildContext context, {
  required TaskBotModel bot,
  required bool heartbeatEnabled,
  bool heartbeatRunning = false,
  int? heartbeatEveryMinutes,
  TaskBotScheduleSummary? scheduleSummary,
  required bool canClearChat,
  required VoidCallback onOpenBrain,
  required VoidCallback onOpenHeartbeat,
  required VoidCallback onOpenSchedules,
  required VoidCallback onOpenFiles,
  required VoidCallback onOpenAvatarPicker,
  VoidCallback? onTogglePin,
  VoidCallback? onOpenSettings,
  VoidCallback? onOpenAvatarStates,
  VoidCallback? onOpenWebhook,
  required VoidCallback onClearChat,
}) async {
  final browser = BrowserScope.of(context);
  AppHaptics.tick();
  await showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (ctx) {
      var acted = false;
      void runOnce(VoidCallback action) {
        if (acted) return;
        acted = true;
        Navigator.of(ctx).pop();
        action();
      }

      final workspaceTail = bot.workspacePath?.trim().isNotEmpty == true
          ? bot.workspacePath!
                .trim()
                .split('/')
                .where((s) => s.isNotEmpty)
                .lastOrNull
          : null;
      final metaParts = <String>[
        if (bot.model?.trim().isNotEmpty == true) bot.model!.trim(),
        if (workspaceTail != null && workspaceTail.isNotEmpty) workspaceTail,
      ];

      final String? heartbeatStatus = heartbeatRunning
          ? ctx.tr('正在巡检')
          : (heartbeatEnabled ? ctx.tr('已开启') : null);
      final String? heartbeatIntervalSub =
          (heartbeatEnabled || heartbeatRunning) &&
              heartbeatEveryMinutes != null &&
              heartbeatEveryMinutes > 0
          ? (AppText.isCurrentEnglish
                ? 'Every ${heartbeatEveryMinutes}m'
                : '每 $heartbeatEveryMinutes 分钟')
          : null;

      final effectiveSchedule = scheduleSummary ?? bot.scheduleSummary;
      final scheduleParts = formatTargetScheduleMenuParts(
        ctx,
        activeCount: effectiveSchedule?.activeCount ?? 0,
        runningCount: effectiveSchedule?.runningCount ?? 0,
        nextRunAt: effectiveSchedule?.nextRunAt,
      );

      return ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(ctx).height * 0.72,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              AppActionSheetHeader(
                leading: TaskBotAvatar(avatar: bot.avatar, size: 36),
                title: bot.name,
                subtitle: metaParts.isNotEmpty ? metaParts.join(' · ') : null,
                metaLabel: ctx.tr('智能体'),
              ),
              if (onTogglePin != null)
                AppActionSheetRow(
                  icon: bot.isPinned
                      ? Icons.push_pin_rounded
                      : Icons.push_pin_outlined,
                  title: bot.isPinned ? ctx.tr('取消置顶') : ctx.tr('置顶智能体'),
                  showChevron: false,
                  onTap: () => runOnce(onTogglePin),
                ),
              AppActionSheetQuickGrid(
                items: [
                  if (browser != null && browser.available)
                    AppActionSheetQuickItem(
                      tileKey: const ValueKey('taskbot-action-browser'),
                      icon: Icons.language,
                      label: [
                        ctx.tr('浏览器'),
                        if (browser.badge != null) ctx.tr(browser.badge!),
                      ].join(' · '),
                      onTap: () => runOnce(browser.open),
                    ),
                  AppActionSheetQuickItem(
                    tileKey: const ValueKey('taskbot-action-files'),
                    icon: Icons.folder_open_outlined,
                    label: ctx.tr('工作区文件'),
                    onTap: () => runOnce(onOpenFiles),
                  ),
                  AppActionSheetQuickItem(
                    tileKey: const ValueKey('taskbot-action-avatar'),
                    icon: Icons.face_retouching_natural_outlined,
                    label: ctx.tr('更换头像'),
                    onTap: () => runOnce(onOpenAvatarPicker),
                  ),
                ],
              ),
              const SizedBox(height: AppModalStyle.sheetSectionGap),
              AppActionSheetSection(
                children: [
                  AppActionSheetRow(
                    rowKey: const ValueKey('taskbot-action-brain'),
                    icon: Icons.psychology_alt_outlined,
                    title: ctx.tr('记忆与人格'),
                    showChevron: true,
                    onTap: () => runOnce(onOpenBrain),
                  ),
                  AppActionSheetRow(
                    rowKey: const ValueKey('taskbot-action-heartbeat'),
                    icon: Icons.monitor_heart_outlined,
                    highlighted: heartbeatRunning,
                    title: ctx.tr('主动巡检'),
                    statusLabel: heartbeatStatus,
                    statusRunning: heartbeatRunning,
                    subtitle: heartbeatIntervalSub,
                    showChevron: true,
                    onTap: () => runOnce(onOpenHeartbeat),
                  ),
                  AppActionSheetRow(
                    rowKey: const ValueKey('taskbot-action-schedules'),
                    icon: Icons.schedule_rounded,
                    highlighted: scheduleParts.isRunning,
                    title: ctx.tr('定时任务'),
                    statusLabel: scheduleParts.statusLabel,
                    statusRunning: scheduleParts.isRunning,
                    subtitle: scheduleParts.nextRunLabel,
                    showChevron: true,
                    onTap: () => runOnce(onOpenSchedules),
                  ),
                ],
              ),
              const SizedBox(height: AppModalStyle.sheetSectionGap),
              AppActionSheetSection(
                children: [
                  if (onOpenSettings != null)
                    AppActionSheetRow(
                      rowKey: const ValueKey('taskbot-action-settings'),
                      icon: Icons.settings_outlined,
                      title: ctx.tr('智能体设置'),
                      showChevron: true,
                      onTap: () => runOnce(onOpenSettings),
                    ),
                  if (onOpenAvatarStates != null)
                    AppActionSheetRow(
                      rowKey: const ValueKey('taskbot-action-avatar-states'),
                      icon: Icons.animation_outlined,
                      title: ctx.tr('状态头像'),
                      showChevron: true,
                      onTap: () => runOnce(onOpenAvatarStates),
                    ),
                  if (onOpenWebhook != null)
                    AppActionSheetRow(
                      rowKey: const ValueKey('taskbot-action-webhook'),
                      icon: Icons.webhook_outlined,
                      title: ctx.tr('Hook 与 Webhook'),
                      showChevron: true,
                      onTap: () => runOnce(onOpenWebhook),
                    ),
                  AppActionSheetRow(
                    rowKey: const ValueKey('taskbot-action-chat-bg'),
                    icon: Icons.wallpaper_outlined,
                    title: ctx.tr('聊天背景'),
                    trailing: ExcludeSemantics(
                      child: ListenableBuilder(
                        listenable: AppScope.of(context).chatBackgroundSettings,
                        builder: (bgCtx, _) {
                          final brightness = Theme.of(bgCtx).brightness;
                          return ChatBackgroundThumbnailPreview(
                            config: AppScope.of(
                              context,
                            ).chatBackgroundSettings.configFor(brightness),
                            size: 22,
                            borderRadius: 7,
                          );
                        },
                      ),
                    ),
                    showChevron: true,
                    onTap: () => runOnce(
                      () => unawaited(
                        AppRouter.openChatBackgroundSettings(
                          context,
                          (_) => const ChatBackgroundSettingsScreen(),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              if (canClearChat) ...[
                const SizedBox(height: AppModalStyle.sheetDangerGap),
                AppActionSheetDangerTile(
                  tileKey: const ValueKey('taskbot-action-clear'),
                  icon: Icons.delete_outline_rounded,
                  label: ctx.tr('清空对话'),
                  onTap: () => runOnce(onClearChat),
                ),
              ],
            ],
          ),
        ),
      );
    },
  );
}
