import 'package:flutter/material.dart';
import '../../l10n/app_text.dart';
import '../../models/session_attachment.dart';
import '../app_anchored_menu.dart';
import '../app_anchored_menu_items.dart';
import '../app_toast.dart';

export '../../models/session_attachment.dart' show SessionAddAction;

Future<SessionAddAction?> showAttachmentMenu(
  BuildContext anchor, {
  required int remaining,
  bool showWorkspaceReference = false,
  bool canAttach = true,
}) {
  if (remaining <= 0) {
    AppToast.show(anchor, anchor.tr('单条消息最多附带 5 个附件'));
    return Future.value();
  }
  if (!canAttach) return Future.value();
  return showAppAnchoredMenu<SessionAddAction>(
    context: anchor,
    menuKey: const ValueKey('attachment-menu'),
    semanticLabel: anchor.tr('添加附件'),
    minWidth: 204,
    maxWidth: 228,
    preferAbove: true,
    preserveKeyboardFocus: true,
    horizontalAlignment: AppAnchoredMenuHorizontalAlignment.start,
    builder: (_) => SessionAddSheet(
      canAttach: canAttach,
      remaining: remaining,
      showWorkspaceReference: showWorkspaceReference,
    ),
  );
}

class SessionAddSheet extends StatelessWidget {
  const SessionAddSheet({
    super.key,
    required this.canAttach,
    this.showWorkspaceReference = true,
    this.remaining = 5,
  });
  final bool canAttach, showWorkspaceReference;
  final int remaining;
  @override
  Widget build(BuildContext context) => AppAttachmentPickerSheet(
    remaining: remaining,
    canAttach: canAttach,
    workspace: showWorkspaceReference,
  );
}

class AppAttachmentPickerSheet extends StatelessWidget {
  const AppAttachmentPickerSheet({
    super.key,
    required this.remaining,
    this.canAttach = true,
    this.workspace = false,
  });
  final int remaining;
  final bool canAttach, workspace;
  @override
  Widget build(BuildContext context) {
    final choices = [
      (SessionAddAction.album, Icons.photo_library_outlined, context.tr('相册')),
      (SessionAddAction.camera, Icons.camera_alt_outlined, context.tr('拍照')),
      (SessionAddAction.files, Icons.folder_open_rounded, context.tr('文件')),
    ];
    return AppAnchoredMenuList(
      children: [
        if (remaining < 5)
          AppAnchoredMenuHeader(
            context.tr('还可添加 N 个').replaceFirst('N', '$remaining'),
          ),
        for (final choice in choices)
          AppAnchoredMenuItem(
            value: choice.$1,
            icon: Icon(choice.$2),
            title: choice.$3,
            enabled: canAttach,
          ),
        if (workspace) ...[
          const AppAnchoredMenuDivider(),
          AppAnchoredMenuItem(
            value: SessionAddAction.workspaceReference,
            icon: const Icon(Icons.alternate_email_rounded),
            title: context.tr('文件引用'),
            enabled: canAttach,
          ),
        ],
      ],
    );
  }
}
