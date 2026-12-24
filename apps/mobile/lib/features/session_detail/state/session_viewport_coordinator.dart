import 'package:flutter/material.dart';
import '../../../models/auth_config.dart';
import '../../../models/session_conversation_render_row.dart';
import '../../../models/session_subagent_snapshot.dart';
import '../../../models/session_conversation_entry_key.dart';
import '../../../services/gateway_api.dart';
import '../../../services/session_agent_relationship_projection.dart';
import '../../../services/session_subagent_stop_controller.dart';
import '../../../services/session_conversation_position_controller.dart';
export '../../../services/session_conversation_position_controller.dart'
    show SessionConversationPositionController;
export '../../../services/session_sync_scheduler.dart' show SessionSyncFeedback;
export '../../../services/session_image_catalog.dart' show SessionImageItem;
export '../../../services/session_process_summary.dart'
    show SessionProcessSummary;
export '../../../services/session_agent_relationship_projection.dart'
    show SessionAgentRelationshipEntry;
export '../../../services/session_subagent_stop_controller.dart'
    show SessionSubagentStopController;

typedef ViewportApi = GatewayApi;

abstract interface class SessionViewportSource {
  String get sessionId;
  AuthConfig get gatewayConfig;
  GatewayApi get gatewayApi;
  SessionConversationPositionController get positionController;
  SessionSubagentStopController? get subagentStopController;
  SessionSubagentSnapshotModel? get subagentSnapshot;
  SessionSubagentSnapshotModel? get displaySubagentSnapshot;
  List<SessionConversationRenderRow> get conversationRows;
  List<Key>? get conversationEntryKeys;
  bool get loadingOlderEvents;
}

class SessionViewportCoordinator {
  final WidgetsBinding binding;
  SessionViewportCoordinator(
    this.binding,
    this.source,
    this.update,
    this.openAgentDetail,
  ) {
    _bindStop();
    _attach();
    syncAgents();
  }
  SessionViewportSource source;
  final void Function(VoidCallback) update;
  final ValueChanged<SessionSubagentModel> openAgentDetail;
  bool _disposed = false;
  bool _ownsStop = false;
  late SessionSubagentStopController subagentStop;
  final collapsedAgentPanels = <String>{};
  final expandedCompletedAgents = <String>{};
  List<SessionAgentRelationshipEntry> agentEntries = const [];
  bool _viewportSizeCallbackScheduled = false;
  final imageRailCollapseRequests = ValueNotifier(0);
  bool _readingScrollActive = false;
  final _entryKeyRegistry = <String, GlobalKey>{};

  void _bindStop() {
    _ownsStop = source.subagentStopController == null;
    subagentStop =
        source.subagentStopController ??
        SessionSubagentStopController(
          load: (id) => source.gatewayApi.fetchSubagentStopTargets(
            source.gatewayConfig,
            id,
          ),
          send: (id, ids) =>
              source.gatewayApi.stopSubagents(source.gatewayConfig, id, ids),
        );
  }

  void _attach() {
    source.positionController.revealAgentRelationships = revealAgents;
    source.positionController.revealAgent = revealAgent;
  }

  void _detach() {
    source.positionController.revealAgentRelationships = null;
    source.positionController.revealAgent = null;
  }

  void rebind(SessionViewportSource next) {
    final previous = source;
    if (previous.positionController != next.positionController) _detach();
    source = next;
    if (previous.positionController != next.positionController) _attach();
    if (previous.subagentStopController != next.subagentStopController) {
      if (_ownsStop) subagentStop.dispose();
      _bindStop();
    }
    if (previous.sessionId != next.sessionId) {
      collapsedAgentPanels.clear();
      expandedCompletedAgents.clear();
      _entryKeyRegistry.clear();
      targetAgentId = null;
      targetAgentKey = null;
    }
    syncAgents();
  }

  void dispose() {
    _disposed = true;
    _detach();
    if (_ownsStop) subagentStop.dispose();
    imageRailCollapseRequests.dispose();
  }

  // 旧会话的确认框和停止回执均不能影响新会话。
  Future<String?> stopAgents(
    List<String> ids,
    Future<bool> Function(int) confirm,
  ) async {
    final session = source.sessionId;
    final controller = subagentStop;
    bool current() =>
        !_disposed && source.sessionId == session && subagentStop == controller;
    if (!current()) return null;
    final result = await controller.stop(
      ids,
      (count) async => await confirm(count) && current(),
    );
    return current() ? result : null;
  }

  void syncAgents() {
    subagentStop.sync(
      source.sessionId,
      source.subagentSnapshot?.agents ?? const [],
    );
  }

  void revealAgents() {
    final panels = agentEntries
        .where((entry) => entry.sourceIndex == null)
        .toList();
    if (panels.isEmpty) return;
    final entry =
        panels
            .where(
              (entry) =>
                  entry.agents.any((a) => !a.isTerminal && !a.isInterrupted),
            )
            .lastOrNull ??
        panels.last;
    _revealAgentPanel(entry);
  }

  GlobalKey? targetAgentKey;
  String? targetAgentId;

  void revealAgent(String id) {
    final entry = agentEntries
        .where(
          (entry) =>
              entry.sourceIndex == null &&
              entry.agents.any((agent) => agent.id == id),
        )
        .firstOrNull;
    if (entry != null) {
      _revealAgentPanel(entry, id);
      return;
    }
    // 未加载发起行的任务仍可查详情，但不能伪造卡片挂在最新流水末尾。
    final agent = (source.displaySubagentSnapshot ?? source.subagentSnapshot)
        ?.agents
        .where((agent) => agent.id == id)
        .firstOrNull;
    if (agent != null) openAgentDetail(agent);
  }

  void _revealAgentPanel(SessionAgentRelationshipEntry entry, [String? id]) {
    final target = id != null && entry.agents.length > 1 ? GlobalKey() : null;
    update(() {
      targetAgentKey = target;
      targetAgentId = id;
      collapsedAgentPanels.remove(entry.id);
      expandedCompletedAgents.add(entry.id);
    });
    final session = source.sessionId;
    binding.addPostFrameCallback((_) {
      if (_disposed ||
          source.sessionId != session ||
          targetAgentKey != target) {
        return;
      }
      final key = _entryKeyRegistry[entry.id];
      if (key == null) return;
      source.positionController.revealEntry(key, childKey: target);
    });
  }

  bool handleScrollNotification(ScrollNotification notification) {
    if (notification.depth == 0) {
      // 只有用户阅读正文才缩边；程序跟随输出滚动不能闪隐藏或重置闲置计时。
      if ((notification is ScrollStartNotification &&
              notification.dragDetails != null) ||
          (notification is ScrollUpdateNotification &&
              notification.dragDetails != null)) {
        if (!_readingScrollActive) {
          _readingScrollActive = true;
          // 递增请求不会被同一帧的滚动结束覆盖，快速滑动也能可靠缩边。
          imageRailCollapseRequests.value++;
        }
      }
      if (notification is ScrollEndNotification) {
        _readingScrollActive = false;
      }
    }
    return source.positionController.handleScrollNotification(
      notification,
      loadingOlder: source.loadingOlderEvents,
    );
  }

  bool handleViewportSizeChanged(SizeChangedLayoutNotification notification) {
    if (_viewportSizeCallbackScheduled) {
      return false;
    }
    _viewportSizeCallbackScheduled = true;
    binding.addPostFrameCallback((_) {
      _viewportSizeCallbackScheduled = false;
      if (_disposed) {
        return;
      }
      source.positionController.handleViewportSizeChanged(
        loadingOlder: source.loadingOlderEvents,
      );
    });
    return false;
  }

  List<GlobalKey> project() {
    agentEntries = projectAgentRelationships(
      source.conversationRows,
      (source.displaySubagentSnapshot ?? source.subagentSnapshot)?.agents ??
          const [],
    ).entries;
    final rowIds = [for (final entry in agentEntries) entry.id];
    final rowIdSet = rowIds.toSet();
    collapsedAgentPanels.removeWhere((id) => !rowIdSet.contains(id));
    expandedCompletedAgents.removeWhere((id) => !rowIdSet.contains(id));
    _entryKeyRegistry.removeWhere((id, _) => !rowIdSet.contains(id));
    final entryKeys = <GlobalKey>[
      for (var index = 0; index < rowIds.length; index++)
        if (agentEntries[index].sourceIndex case final sourceIndex?)
          if (source.conversationEntryKeys?[sourceIndex]
              case final GlobalKey key)
            key
          else
            _entryKeyRegistry.putIfAbsent(
              rowIds[index],
              () =>
                  HistoryConversationEntryKey(source.sessionId, rowIds[index]),
            )
        else
          _entryKeyRegistry.putIfAbsent(
            rowIds[index],
            () => HistoryConversationEntryKey(source.sessionId, rowIds[index]),
          ),
    ];
    return entryKeys;
  }
}
