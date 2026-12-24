import 'package:flutter/material.dart';
import '../features/workspace/state/media_access.dart';
import '../l10n/app_text.dart';
import 'app_anchored_menu.dart';
import 'app_anchored_menu_items.dart';
import 'app_dialog.dart';
import 'app_toast.dart';
import 'session_detail/session_add_sheet.dart';

export '../features/workspace/state/media_access.dart';

enum _MediaMenu { avatar, state, directory }

Future<SessionAddAction?> _menu(BuildContext context, _MediaMenu menu) {
  final rows = switch (menu) {
    _MediaMenu.avatar => [
      (SessionAddAction.album, Icons.photo_library_outlined, '从相册选择'),
      (SessionAddAction.camera, Icons.camera_alt_outlined, '拍照'),
    ],
    _MediaMenu.state => [
      (SessionAddAction.album, Icons.photo_library_outlined, '从相册选择'),
      (SessionAddAction.files, Icons.folder_open_rounded, '从文件选择'),
    ],
    _MediaMenu.directory => [
      (SessionAddAction.files, Icons.folder_open_rounded, '选择文件'),
      (SessionAddAction.album, Icons.photo_library_outlined, '从相册选图'),
    ],
  };
  return showAppAnchoredMenu<SessionAddAction>(
    context: context,
    menuKey: const ValueKey('media-picker-menu'),
    minWidth: 184,
    maxWidth: 224,
    builder: (ctx) => AppAnchoredMenuList(
      children: [
        for (final row in rows)
          AppAnchoredMenuItem(
            value: row.$1,
            icon: Icon(row.$2),
            title: ctx.tr(row.$3),
          ),
      ],
    ),
  );
}

Future<void> _failure(BuildContext context, AppMediaPickerException e) async {
  if (!context.mounted) return;
  if (e.code != 'camera_permission_denied') {
    AppToast.showError(context, e.toString());
    return;
  }
  final settings = await showAppConfirmDialog(
    context,
    title: context.tr('未开启相机权限'),
    message: context.tr('请在系统设置中开启相机权限后重试。'),
    icon: Icons.photo_camera_outlined,
    confirmLabel: context.tr('去设置'),
    cancelLabel: context.tr('取消'),
  );
  if (settings == true &&
      !await const AppMediaPickerService().openAppSettings() &&
      context.mounted) {
    AppToast.showError(context, context.tr('无法打开系统设置'));
  }
}

AppMediaPickerService _service(BuildContext context) => AppMediaPickerService(
  onSkipped: (code) {
    if (context.mounted) {
      AppToast.show(
        context,
        context.tr(code == 'empty_file' ? '所选文件为空，已跳过' : '部分文件过大或无法读取，已跳过'),
      );
    }
  },
);

Future<List<PickedFileItem>> pickChatAttachments(
  BuildContext context, {
  required int remaining,
  SessionAddAction? action,
}) async {
  final choice =
      action ?? await showAttachmentMenu(context, remaining: remaining);
  if (!context.mounted || choice == null) return [];
  final service = _service(context);
  try {
    switch (choice) {
      case SessionAddAction.album:
        return await service.pickImages(maxCount: remaining);
      case SessionAddAction.camera:
        return [?await service.capturePhoto()];
      case SessionAddAction.files:
        return await service.pickFiles();
      case SessionAddAction.workspaceReference:
        return [];
    }
  } on AppMediaPickerException catch (e) {
    if (context.mounted) await _failure(context, e);
    return [];
  }
}

Future<PickedFileItem?> pickAvatarMedia(
  BuildContext context, {
  bool state = false,
}) async {
  final choice = await _menu(
    context,
    state ? _MediaMenu.state : _MediaMenu.avatar,
  );
  if (!context.mounted || choice == null) return null;
  const service = AppMediaPickerService();
  try {
    if (choice == SessionAddAction.files) {
      return (await service.pickFiles(
        allowMultiple: false,
        allowedExtensions: const [
          'png',
          'jpg',
          'jpeg',
          'webp',
          'gif',
          'mp4',
          'webm',
        ],
      )).firstOrNull;
    }
    if (choice == SessionAddAction.camera) {
      return await service.capturePhoto(
        maxSide: 1024,
        maxBytes: 2 * 1024 * 1024,
      );
    }
    return await service.pickSingleImage(
      maxSide: 1024,
      maxBytes: (state ? 4 : 2) * 1024 * 1024,
      preserveGif: state,
    );
  } on AppMediaPickerException catch (e) {
    if (context.mounted) await _failure(context, e);
    return null;
  }
}

Future<List<PickedFileItem>> pickDirectoryItems(BuildContext context) async {
  final choice = await _menu(context, _MediaMenu.directory);
  if (!context.mounted || choice == null) return [];
  final service = _service(context);
  try {
    if (choice == SessionAddAction.album) {
      return await service.pickImages(
        maxCount: 20,
        maxSide: 4096,
        maxBytes: 20 * 1024 * 1024,
      );
    }
    return await service.pickFiles();
  } on AppMediaPickerException catch (e) {
    if (context.mounted) await _failure(context, e);
    return [];
  }
}
