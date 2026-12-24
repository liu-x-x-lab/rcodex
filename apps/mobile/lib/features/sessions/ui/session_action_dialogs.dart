import 'dart:async';
import 'package:flutter/material.dart';
import '../../../models/remote_session.dart';
import '../../../widgets/app_dialog.dart';
import '../../../widgets/settings_ui.dart';
import '../../../widgets/app_anchored_menu.dart';
import '../../../widgets/app_anchored_menu_items.dart';
import '../../../widgets/session_drawer_session_actions.dart';
import '../../../l10n/app_text.dart';

Future<bool> confirmSessionAction(
  BuildContext context, {
  required String title,
  required String message,
  required String confirmLabel,
  bool destructive = false,
}) async {
  return showSettingsConfirmDialog(
    context: context,
    title: title,
    message: message,
    confirmLabel: confirmLabel,
    destructive: destructive,
  );
}

Future<String?> showRenameSessionDialog(
  BuildContext context,
  RemoteSessionModel session,
) async {
  final controller = TextEditingController(
    text: session.displayName?.trim().isNotEmpty == true
        ? session.displayName!.trim()
        : session.displayTitle,
  );
  try {
    return await showDialog<String?>(
      context: context,
      builder: (context) {
        return AppDialog(
          icon: Icons.edit_outlined,
          title: Text(context.tr('重命名任务')),
          content: TextField(
            controller: controller,
            autofocus: true,
            maxLength: 80,
            textInputAction: TextInputAction.done,
            decoration: InputDecoration(
              labelText: context.tr('任务名称'),
              helperText: context.tr('留空将恢复默认标题。'),
            ),
            onSubmitted: (_) =>
                Navigator.of(context).pop(controller.text.trim()),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(context).pop(null),
              child: Text(context.tr('取消')),
            ),
            if (session.displayName?.trim().isNotEmpty == true)
              TextButton(
                onPressed: () => Navigator.of(context).pop(''),
                child: Text(context.tr('清除名称')),
              ),
            FilledButton(
              onPressed: () =>
                  Navigator.of(context).pop(controller.text.trim()),
              child: Text(context.tr('保存')),
            ),
          ],
        );
      },
    );
  } finally {
    controller.dispose();
  }
}

Future<String?> showDrawerCreateSessionQuickMenu(
  BuildContext context, {
  required bool preferAbove,
}) {
  return showAppAnchoredMenu<String>(
    context: context,
    menuKey: const ValueKey('drawer-create-menu'),
    minWidth: 184,
    maxWidth: 220,
    horizontalAlignment: AppAnchoredMenuHorizontalAlignment.end,
    preferAbove: preferAbove,
    builder: (ctx) => AppAnchoredMenuList(
      children: [
        AppAnchoredMenuItem(
          key: const ValueKey('drawer-session-menu-create'),
          value: 'create',
          icon: const Icon(Icons.add_rounded),
          title: ctx.tr('新会话'),
        ),
        AppAnchoredMenuItem(
          key: const ValueKey('drawer-session-menu-import'),
          value: 'import',
          icon: const Icon(Icons.file_download_outlined),
          title: ctx.tr('导入已有会话'),
        ),
      ],
    ),
  );
}

Future<String?> showDrawerSessionActionMenu(
  BuildContext anchorContext,
  RemoteSessionModel session, {
  required bool canManageHidden,
  required bool canBranch,
}) {
  return showSessionDrawerActions(
    context: anchorContext,
    session: session,
    canManageHidden: canManageHidden,
    canBranch: canBranch,
  );
}

Future<bool> confirmHideSession(BuildContext context) => confirmSessionAction(
  context,
  title: context.tr('隐藏任务'),
  message: context.tr('隐藏后，这条任务会从主列表移到“隐藏任务”区域，但历史和详情仍会保留。'),
  confirmLabel: context.tr('确认隐藏'),
);
Future<bool> confirmDeleteSession(BuildContext context) => confirmSessionAction(
  context,
  title: context.tr('删除任务'),
  message: context.tr('删除后，这条任务的会话记录、审批记录、选择题记录和事件历史都会一起清掉，且不能恢复。'),
  confirmLabel: context.tr('确认删除'),
  destructive: true,
);
