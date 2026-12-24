import 'dart:async';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/taskbot.dart';
import '../../../models/botgroup.dart';
import '../../../widgets/lazy_session_sliver_list.dart';
import '../../../widgets/drawer_tab_views.dart';
import '../../../widgets/botgroups/botgroup_drawer_tile.dart';
import '../../../widgets/taskbots/taskbot_drawer_tile.dart';

Widget drawerTaskBotsTab(
  BuildContext context, {
  required List<TaskBotModel> sortedBots,
  required RefreshCallback refresh,
  required ScrollController controller,
  required Widget? error,
  required bool loading,
  required String? selectedId,
  required Future<void> Function() create,
  required Future<void> Function(TaskBotModel) open,
  required double listBottom,
  required void Function(BuildContext, TaskBotModel) onMenu,
}) {
  return RefreshIndicator(
    onRefresh: refresh,
    child: CustomScrollView(
      key: const ValueKey('drawer-tab-view-taskbots'),
      controller: controller,
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(14, 6, 14, 0),
          sliver: SliverList(
            delegate: SliverChildListDelegate.fixed([
              if (error != null) ...[error, const SizedBox(height: 10)],
              if (loading && sortedBots.isEmpty)
                const DrawerTabSkeletonList()
              else if (sortedBots.isEmpty)
                DrawerTabEmptyView(
                  icon: Icons.smart_toy_outlined,
                  message: context.tr('暂无智能体'),
                  actionLabel: context.tr('新建智能体'),
                  actionKey: const ValueKey('drawer-taskbots-empty-create'),
                  onAction: () => unawaited(create()),
                ),
            ]),
          ),
        ),
        if (sortedBots.isNotEmpty)
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: 14),
            sliver: LazySessionSliverList(
              itemCount: sortedBots.length,
              itemBuilder: (context, index) {
                final bot = sortedBots[index];
                return Builder(
                  key: ValueKey(bot.id),
                  builder: (anchor) => TaskBotDrawerTile(
                    bot: bot,
                    selected: selectedId == bot.id,
                    onLongPress: () => onMenu(anchor, bot),
                    onOpen: () => unawaited(open(bot)),
                  ),
                );
              },
            ),
          ),
        SliverToBoxAdapter(child: SizedBox(height: listBottom)),
      ],
    ),
  );
}

Widget drawerBotGroupsTab(
  BuildContext context, {
  required List<BotGroupModel> sortedGroups,
  required RefreshCallback refresh,
  required ScrollController controller,
  required Widget? error,
  required bool loading,
  required String? selectedId,
  required Future<void> Function() create,
  required Future<void> Function(BotGroupModel) open,
  required double listBottom,
}) {
  return RefreshIndicator(
    onRefresh: refresh,
    child: CustomScrollView(
      key: const ValueKey('drawer-tab-view-botgroups'),
      controller: controller,
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(14, 6, 14, 0),
          sliver: SliverList(
            delegate: SliverChildListDelegate.fixed([
              if (error != null) ...[error, const SizedBox(height: 10)],
              if (loading && sortedGroups.isEmpty)
                const DrawerTabSkeletonList()
              else if (sortedGroups.isEmpty)
                DrawerTabEmptyView(
                  icon: Icons.groups_outlined,
                  message: context.tr('暂无协作群'),
                  actionLabel: context.tr('新建协作群'),
                  actionKey: const ValueKey('drawer-botgroups-empty-create'),
                  onAction: () => unawaited(create()),
                ),
            ]),
          ),
        ),
        if (sortedGroups.isNotEmpty)
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: 14),
            sliver: LazySessionSliverList(
              itemCount: sortedGroups.length,
              itemBuilder: (context, index) {
                final group = sortedGroups[index];
                return BotGroupDrawerTile(
                  group: group,
                  selected: selectedId == group.id,
                  onOpen: () => unawaited(open(group)),
                );
              },
            ),
          ),
        SliverToBoxAdapter(child: SizedBox(height: listBottom)),
      ],
    ),
  );
}
