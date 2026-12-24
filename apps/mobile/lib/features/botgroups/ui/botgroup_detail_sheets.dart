import '../../../widgets/session_window_shell.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/session_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/botgroup.dart';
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
import '../../../widgets/botgroups/botgroup_workflow_cards.dart';
import '../../../routing/app_router.dart';
import '../../../utils/app_haptics.dart';
part 'botgroup_members_sheet.dart';
part 'botgroup_detail_app_bar.dart';

/// 展示 BOT 群次级操作底部弹窗（Tier 1 真悬浮操作菜单标杆）：
/// 双列高频快捷磁贴 + 带状态胶囊工作流卡 + 设置外观卡 + 14dp 独立危险隔离区。
Future<void> showBotGroupActionsSheet(
  BuildContext context, {
  required BotGroupModel group,
  VoidCallback? onOpenTodos,
  int ready = 0,
  VoidCallback? onOpenFiles,
  VoidCallback? onOpenSchedules,
  VoidCallback? onOpenMembers,
  required VoidCallback onResetContext,
  required VoidCallback onEditGroup,
  required VoidCallback onDeleteGroup,
}) async {
  AppHaptics.tick();
  await showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (ctx) {
      final tokens = ctx.appThemeTokens;
      var acted = false;
      void runOnce(VoidCallback action) {
        if (acted) return;
        acted = true;
        Navigator.of(ctx).pop();
        action();
      }

      final quickItems = <AppActionSheetQuickItem>[
        if (onOpenTodos != null)
          AppActionSheetQuickItem(
            tileKey: const ValueKey('botgroup-todos'),
            icon: Icons.checklist_rounded,
            label: "${ctx.tr('待办池')}${ready > 0 ? ' · $ready' : ''}",
            onTap: () => runOnce(onOpenTodos),
          ),
        AppActionSheetQuickItem(
          tileKey: const ValueKey('botgroup-reset-context-button'),
          icon: Icons.add_comment_outlined,
          label: ctx.tr('新话题'),
          onTap: () => runOnce(onResetContext),
        ),
        if (onOpenFiles != null)
          AppActionSheetQuickItem(
            tileKey: const ValueKey('botgroup-files-button'),
            icon: Icons.folder_open_outlined,
            label: ctx.tr('文件/交付物'),
            onTap: () => runOnce(onOpenFiles),
          ),
        if (onOpenMembers != null && onOpenTodos != null)
          AppActionSheetQuickItem(
            icon: Icons.groups_outlined,
            label: ctx.tr('群成员'),
            onTap: () => runOnce(onOpenMembers),
          ),
      ];

      final scheduleParts = formatTargetScheduleMenuParts(
        ctx,
        activeCount: group.scheduleSummary?.activeCount ?? 0,
        runningCount: group.scheduleSummary?.runningCount ?? 0,
        nextRunAt: group.scheduleSummary?.nextRunAt,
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
                title: group.name,
                metaLabel: '${group.members.length} ${ctx.tr('成员')}',
                onMetaTap: onOpenMembers != null
                    ? () => runOnce(onOpenMembers)
                    : null,
              ),
              AppActionSheetQuickGrid(items: quickItems),
              if (onOpenSchedules != null) ...[
                const SizedBox(height: AppModalStyle.sheetSectionGap),
                AppActionSheetSection(
                  children: [
                    AppActionSheetRow(
                      rowKey: const ValueKey('botgroup-schedules-button'),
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
              ],
              const SizedBox(height: AppModalStyle.sheetSectionGap),
              AppActionSheetSection(
                children: [
                  AppActionSheetRow(
                    rowKey: const ValueKey('botgroup-edit-group-button'),
                    icon: Icons.tune_rounded,
                    title: ctx.tr('群设置'),
                    showChevron: true,
                    onTap: () => runOnce(onEditGroup),
                  ),
                  AppActionSheetRow(
                    rowKey: const ValueKey('botgroup-chat-bg-button'),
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
              const SizedBox(height: AppModalStyle.sheetDangerGap),
              AppActionSheetDangerTile(
                tileKey: const ValueKey('botgroup-delete-group-button'),
                icon: Icons.delete_outline_rounded,
                label: ctx.tr('删除协作群'),
                onTap: () => runOnce(onDeleteGroup),
              ),
              if (tokens.surface == Colors.transparent) const SizedBox.shrink(),
            ],
          ),
        ),
      );
    },
  );
}
