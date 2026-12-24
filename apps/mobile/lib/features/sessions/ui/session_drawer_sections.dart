import 'dart:async';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/drawer_category_tabs.dart';
import '../../../theme/app_floating_style.dart';
import '../../../widgets/session_drawer_floating_header.dart';
import '../../../widgets/app_brand_mark.dart';
import '../../../models/workspace_roots.dart';

Widget workspaceRootChips(
  BuildContext context, {
  required List<String> paths,
  required String currentWorkspace,
  required bool compact,
  required String Function(String) label,
  required bool creating,
  required ValueChanged<String> onSelect,
}) {
  final roots = paths
      .where((root) => root.trim().isNotEmpty)
      .toSet()
      .toList(growable: false);
  if (roots.length <= 1) {
    return const SizedBox.shrink();
  }

  return Padding(
    padding: EdgeInsets.only(top: compact ? 7 : 10),
    child: Wrap(
      spacing: 8,
      runSpacing: 8,
      children: roots.map((root) {
        final selected =
            currentWorkspace.isNotEmpty &&
            WorkspaceRootsModel.rootCoversPath(root, currentWorkspace);
        return ChoiceChip(
          label: Text(label(root)),
          selected: selected,
          tooltip: root,
          visualDensity: compact ? VisualDensity.compact : null,
          onSelected: creating
              ? null
              : (_) {
                  onSelect(root);
                },
        );
      }).toList(),
    ),
  );
}

Widget drawerErrorCard(
  BuildContext context, {
  required String? message,
  required VoidCallback retry,
  required VoidCallback settings,
}) {
  if (message == null) {
    return const SizedBox.shrink();
  }

  return Padding(
    padding: const EdgeInsets.all(2),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          context.tr('当前刷新失败'),
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 8),
        Text(message),
        const SizedBox(height: 14),
        Wrap(
          spacing: 10,
          runSpacing: 10,
          children: [
            FilledButton.icon(
              onPressed: retry,
              icon: const Icon(Icons.refresh),
              label: Text(context.tr('刷新')),
            ),
            OutlinedButton.icon(
              onPressed: settings,
              icon: const Icon(Icons.cloud_sync_outlined),
              label: Text(context.tr('网关连接')),
            ),
          ],
        ),
      ],
    ),
  );
}

Widget drawerCreateAction(
  BuildContext context, {
  required DrawerCategoryTab tab,
  required bool creating,
  required bool compact,
  required VoidCallback createSession,
  required Future<void> Function(BuildContext anchor) quickMenu,
  required Future<void> Function() createBot,
  required Future<void> Function() createGroup,
  required VoidCallback confirm,
}) {
  final tokens = context.appThemeTokens;
  final isDark =
      ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
      Brightness.dark;
  final foreground = isDark ? tokens.textPrimary : tokens.primary;

  final ({
    Key key,
    String label,
    bool busy,
    VoidCallback onTap,
    VoidCallback? onLongPress,
  })
  config = switch (tab) {
    DrawerCategoryTab.sessions => (
      key: const ValueKey('session-drawer-create-session'),
      label: context.tr('新会话'),
      busy: creating,
      onTap: () => createSession(),
      onLongPress: () => unawaited(quickMenu(context)),
    ),
    DrawerCategoryTab.taskbots => (
      key: const ValueKey('session-drawer-create-taskbot'),
      label: context.tr('新建智能体'),
      busy: false,
      onTap: () => unawaited(createBot()),
      onLongPress: null,
    ),
    DrawerCategoryTab.botgroups => (
      key: const ValueKey('session-drawer-create-botgroup'),
      label: context.tr('新建协作群'),
      busy: false,
      onTap: () => unawaited(createGroup()),
      onLongPress: null,
    ),
  };

  void create() {
    confirm();
    config.onTap();
  }

  final longPress = config.busy ? null : config.onLongPress;
  if (compact) {
    return SizedBox.square(
      dimension: 44,
      child: IconButton(
        key: config.key,
        tooltip: config.label,
        padding: EdgeInsets.zero,
        onPressed: config.busy ? null : create,
        onLongPress: longPress,
        icon: config.busy
            ? const SizedBox.square(
                dimension: 18,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : Icon(Icons.add_rounded, size: 22, color: foreground),
      ),
    );
  }

  return Semantics(
    button: true,
    label: config.label,
    child: Material(
      color: Colors.transparent,
      child: Container(
        decoration: AppFloatingStyle.surface(
          tokens,
          radius: BorderRadius.circular(999),
        ),
        child: InkWell(
          key: config.key,
          borderRadius: BorderRadius.circular(999),
          onTap: config.busy ? null : create,
          onLongPress: longPress,
          child: SizedBox(
            height: 44,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (config.busy)
                    SizedBox.square(
                      dimension: 15,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: foreground,
                      ),
                    )
                  else
                    Icon(Icons.add_rounded, size: 18, color: foreground),
                  const SizedBox(width: 6),
                  Text(
                    config.label,
                    style: Theme.of(context).textTheme.labelLarge?.copyWith(
                      fontSize: 13.5,
                      fontWeight: FontWeight.w600,
                      color: foreground,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

Widget drawerHeader(
  BuildContext context, {
  required bool compact,
  required Widget? createAction,
  required bool demo,
  required String name,
  required String status,
  required DrawerConnectionTone tone,
  required VoidCallback openUsage,
  required VoidCallback exitDemo,
  required ValueChanged<BuildContext>? switchNamespace,
  required VoidCallback tapStatus,
  required ValueChanged<BuildContext> openQuota,
  required VoidCallback settings,
}) => SessionDrawerFloatingHeader(
  compact: compact,
  onOpenUsage: openUsage,
  createAction: createAction,
  brand: const AppBrandMark(size: 24),
  title: demo ? context.tr('演示空间') : name,
  status: demo ? context.tr('本地离线体验') : status,
  statusTone: demo ? DrawerConnectionTone.healthy : tone,
  isDemoMode: demo,
  onExitDemo: demo ? exitDemo : null,
  onSwitchNamespace: switchNamespace,
  onTapStatus: tapStatus,
  onOpenQuota: openQuota,
  onOpenSettings: settings,
);
Widget drawerRefreshBar(BuildContext context) {
  // 叠加浮在滚动视口顶部，绝不占据流式列表高度，防止 WS 增量同步时列表上下抖动。
  return IgnorePointer(
    child: ClipRRect(
      borderRadius: BorderRadius.circular(2),
      child: LinearProgressIndicator(
        minHeight: 2,
        backgroundColor: Colors.transparent,
        color: Theme.of(context).colorScheme.primary.withValues(alpha: 0.5),
      ),
    ),
  );
}
