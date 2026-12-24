import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../app_anchored_menu.dart';
import '../app_anchored_menu_items.dart';

Future<bool?> showSessionMemoryModeSheet({
  required BuildContext context,
  required bool enabled,
  Rect? anchorRect,
}) {
  return showAppAnchoredMenu<bool>(
    context: context,
    anchorRect: anchorRect,
    menuKey: const ValueKey('session-memory-menu'),
    minWidth: 220,
    maxWidth: 260,
    horizontalAlignment: AppAnchoredMenuHorizontalAlignment.end,
    builder: (context) => AppAnchoredMenuList(
      children: [
        Builder(
          builder: (row) => AppAnchoredMenuSwitchItem(
            key: const ValueKey('session-memory-mode-switch'),
            title: row.tr('本会话使用记忆'),
            hint: row.tr('空间总开关关闭时不生效'),
            value: enabled,
            onChanged: (value) => AppAnchoredMenuList.select(row, value),
          ),
        ),
      ],
    ),
  );
}
