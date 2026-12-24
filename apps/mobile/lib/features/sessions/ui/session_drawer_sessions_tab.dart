import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/remote_session.dart';
import '../../../models/workspace_session_group.dart';
import '../../../widgets/lazy_session_sliver_list.dart';
import '../../../widgets/drawer_tab_views.dart';
import 'session_list_skeleton_views.dart';

Widget drawerSessionsTab(
  BuildContext context, {
  required double listBottom,
  required bool hasMore,
  required VoidCallback toggleExpanded,
  Widget? error,
  required List<RemoteSessionModel> sessions,
  required RefreshCallback refresh,
  required ScrollController controller,
  required bool loading,
  required bool expanded,
  required bool managing,
  required VoidCallback manage,
  required VoidCallback exit,
  required ValueChanged<List<RemoteSessionModel>> toggleAll,
  required VoidCallback create,
  required VoidCallback importThreads,
  required bool importing,
  required Widget Function(RemoteSessionModel) tile,
  required Widget Function(WorkspaceSessionGroup) groupHeader,
  required bool Function(WorkspaceSessionGroup) collapsed,
  required Widget Function(RemoteSessionModel) hiddenTile,
  required List<RemoteSessionModel> hiddenSessions,
  required Set<String> selectableHiddenIds,
  required Set<String> selectedHiddenIds,
}) {
  final visibleSessions = sessions
      .where((session) => !session.isHidden)
      .toList();
  final groups = buildWorkspaceSessionGroups(visibleSessions);
  final sections = buildSessionListSections(groups);
  final hiddenConversationSessions = hiddenSessions
      .where((session) => session.isAssistant)
      .toList(growable: false);
  final hiddenDevelopmentSessions = hiddenSessions
      .where((session) => !session.isAssistant)
      .toList(growable: false);
  final allSelectableHiddenSessionsSelected =
      selectableHiddenIds.isNotEmpty &&
      selectedHiddenIds.length == selectableHiddenIds.length;
  final visibleItemBuilders = _buildVisibleSessionItemBuilders(
    context,
    sections,
    importing,
    importThreads,
    tile,
    groupHeader,
    collapsed,
  );
  final hiddenItemBuilders = _buildHiddenSessionItemBuilders(
    context,
    hiddenTile,
    hiddenConversationSessions: hiddenConversationSessions,
    hiddenDevelopmentSessions: hiddenDevelopmentSessions,
  );

  return RefreshIndicator(
    onRefresh: refresh,
    child: CustomScrollView(
      key: const ValueKey('drawer-tab-view-sessions'),
      controller: controller,
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(14, 6, 14, 0),
          sliver: SliverList(
            delegate: SliverChildListDelegate.fixed([
              if (error != null) ...[error, const SizedBox(height: 10)],
              if (loading && visibleSessions.isEmpty)
                const SessionListLoadingView()
              else if (sections.isEmpty && hiddenSessions.isEmpty)
                DrawerTabEmptyView(
                  icon: Icons.chat_bubble_outline_rounded,
                  message: context.tr('暂无会话'),
                  actionLabel: context.tr('新会话'),
                  actionKey: const ValueKey('drawer-sessions-empty-create'),
                  onAction: () => create(),
                  secondaryActionLabel: context.tr('导入已有会话'),
                  secondaryActionKey: const ValueKey(
                    'drawer-sessions-empty-import',
                  ),
                  onSecondaryAction: importThreads,
                ),
            ]),
          ),
        ),
        if (visibleItemBuilders.isNotEmpty)
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: 14),
            sliver: LazySessionSliverList(
              itemCount: visibleItemBuilders.length,
              itemBuilder: (context, index) =>
                  visibleItemBuilders[index](context),
            ),
          ),
        if (hiddenSessions.isNotEmpty) ...[
          const SliverToBoxAdapter(child: SizedBox(height: 6)),
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: 14),
            sliver: SliverToBoxAdapter(
              child: HiddenSessionSectionHeader(
                count: hiddenSessions.length,
                hasMore: hasMore,
                expanded: expanded,
                managementMode: managing,
                selectedCount: selectedHiddenIds.length,
                allSelected: allSelectableHiddenSessionsSelected,
                canManage: selectableHiddenIds.isNotEmpty,
                onManage: manage,
                onCloseManagement: exit,
                onToggleAll: () => toggleAll(hiddenSessions),
                onToggleExpanded: toggleExpanded,
              ),
            ),
          ),
          if ((expanded || managing) && hiddenItemBuilders.isNotEmpty)
            SliverPadding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              sliver: LazySessionSliverList(
                itemCount: hiddenItemBuilders.length,
                itemBuilder: (context, index) =>
                    hiddenItemBuilders[index](context),
              ),
            ),
        ],
        SliverToBoxAdapter(child: SizedBox(height: listBottom)),
      ],
    ),
  );
}

List<WidgetBuilder> _buildVisibleSessionItemBuilders(
  BuildContext context,
  List<SessionListSection> sections,
  bool importing,
  VoidCallback importThreads,
  Widget Function(RemoteSessionModel) tile,
  Widget Function(WorkspaceSessionGroup) groupHeader,
  bool Function(WorkspaceSessionGroup) collapsed,
) {
  final builders = <WidgetBuilder>[];
  for (var i = 0; i < sections.length; i += 1) {
    final section = sections[i];
    builders.add(
      (_) => DrawerLightSectionLabel(
        icon: section.isConversationSection
            ? Icons.chat_bubble_outline_rounded
            : Icons.code_rounded,
        title: section.title,
        count: section.count,
        trailingActionLabel: i == 0 ? context.tr('导入') : null,
        trailingActionKey: i == 0
            ? const ValueKey('session-drawer-import')
            : null,
        trailingBusy: i == 0 && importing,
        onTrailingAction: i == 0 ? importThreads : null,
      ),
    );
    builders.add((_) => const SizedBox(height: 6));
    if (section.isConversationSection) {
      for (final session in section.sessions) {
        builders.add((_) => tile(session));
      }
    } else {
      for (final group in section.workspaceGroups) {
        builders.add((_) => groupHeader(group));
        if (!collapsed(group)) {
          builders.add((_) => const SizedBox(height: 8));
          for (final session in group.sessions) {
            builders.add((_) => tile(session));
          }
        }
        builders.add((_) => const SizedBox(height: 14));
      }
    }
    builders.add((_) => const SizedBox(height: 10));
  }
  return builders;
}

List<WidgetBuilder> _buildHiddenSessionItemBuilders(
  BuildContext context,
  Widget Function(RemoteSessionModel) hiddenTile, {
  required List<RemoteSessionModel> hiddenConversationSessions,
  required List<RemoteSessionModel> hiddenDevelopmentSessions,
}) {
  final builders = <WidgetBuilder>[];
  void addGroup({
    required IconData icon,
    required String title,
    required List<RemoteSessionModel> sessions,
  }) {
    if (sessions.isEmpty) return;
    builders.add((_) => HiddenSessionTypeHeader(icon: icon, title: title));
    for (final session in sessions) {
      builders.add((_) => hiddenTile(session));
    }
    builders.add((_) => const SizedBox(height: 8));
  }

  addGroup(
    icon: Icons.chat_bubble_outline_rounded,
    title: context.tr('对话'),
    sessions: hiddenConversationSessions,
  );
  addGroup(
    icon: Icons.code_rounded,
    title: context.tr('研发'),
    sessions: hiddenDevelopmentSessions,
  );
  return builders;
}
