import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/remote_session.dart';
import '../../../models/session_edge_switcher.dart';
import '../../../models/workspace_session_group.dart';
import '../../../services/session_edge_settings_service.dart';
import '../../../services/session_result_seen_store.dart';
import '../../../services/local_storage_service.dart';

class SessionPreferencesController extends ChangeNotifier {
  SessionPreferencesController({
    required this.namespaceId,
    required this.storageService,
    required SessionEdgeSettingsService edge,
    required SessionResultSeenStore seen,
    required this.isCurrent,
    required this.sessions,
    required this.selectedId,
  }) : _sessionEdgeSettingsService = edge,
       _sessionResultSeenStore = seen {
    edge.addListener(_handleSessionEdgeSettingChanged);
  }
  final String namespaceId;
  final LocalStorageService storageService;
  final SessionEdgeSettingsService _sessionEdgeSettingsService;
  final SessionResultSeenStore _sessionResultSeenStore;
  final bool Function() isCurrent;
  final List<RemoteSessionModel> Function() sessions;
  final String? Function() selectedId;
  bool _disposed = false;
  bool get active => !_disposed && isCurrent();
  int _groups = 0, _placement = 0, _enabled = 0;
  Set<String> get collapsedWorkspaceGroups =>
      Set.unmodifiable(_collapsedWorkspacePaths);
  @override
  void dispose() {
    _disposed = true;
    _sessionEdgeSettingsService.removeListener(
      _handleSessionEdgeSettingChanged,
    );
    super.dispose();
  }

  void _change(VoidCallback update) {
    if (active) {
      update();
      notifyListeners();
    }
  }

  DateTime? lastSessionInteractionAt;
  Set<String> _expandedWorkspacePaths = <String>{};
  Set<String> _collapsedWorkspacePaths = <String>{};
  int _sessionResultRefreshSequence = 0;
  bool edgeEnabled = true;
  Set<String> unreadSessionIds = const {};
  SessionEdgePlacement edgePlacement = const SessionEdgePlacement();
  Future<void> loadWorkspaceGroupExpansionPreferences() async {
    if (!active) return;
    final request = ++_groups;
    final expanded = await storageService.loadExpandedWorkspacePaths();
    final collapsed = await storageService.loadCollapsedWorkspacePaths();
    if (!active || request != _groups) {
      return;
    }

    _change(() {
      _expandedWorkspacePaths = expanded.toSet();
      _collapsedWorkspacePaths = collapsed.toSet();
    });
  }

  Future<void> loadSessionEdgePlacement() async {
    if (!active) return;
    final request = ++_placement;
    final placement = await storageService.loadSessionEdgePlacement();
    if (!active || request != _placement) {
      return;
    }
    _change(() {
      edgePlacement = placement;
    });
  }

  Future<void> loadSessionEdgeSetting() async {
    if (!active) return;
    final request = ++_enabled;
    final enabled = await _sessionEdgeSettingsService.loadEnabled();
    if (!active || request != _enabled) {
      return;
    }
    _change(() {
      edgeEnabled = enabled;
    });
  }

  void _handleSessionEdgeSettingChanged() {
    _enabled++;
    if (!active) {
      return;
    }
    _change(() {
      edgeEnabled = _sessionEdgeSettingsService.enabled;
    });
  }

  bool isWorkspaceGroupCollapsed(WorkspaceSessionGroup group) {
    final key = group.groupKey;
    return shouldCollapseWorkspaceSessionGroup(
      hasActiveSession: group.hasActiveSession,
      manuallyExpanded: _expandedWorkspacePaths.contains(key),
      manuallyCollapsed: _collapsedWorkspacePaths.contains(key),
    );
  }

  Future<void> toggleWorkspaceGroupCollapsed(
    WorkspaceSessionGroup group,
  ) async {
    final key = group.groupKey;
    final currentlyCollapsed = isWorkspaceGroupCollapsed(group);
    if (!active) return;
    _groups++;
    final nextExpanded = {..._expandedWorkspacePaths};
    final nextCollapsed = {..._collapsedWorkspacePaths};
    final nextCollapsedState = !currentlyCollapsed;
    if (nextCollapsedState) {
      nextExpanded.remove(key);
      nextCollapsed.add(key);
    } else {
      nextCollapsed.remove(key);
      nextExpanded.add(key);
    }

    _change(() {
      _expandedWorkspacePaths = nextExpanded;
      _collapsedWorkspacePaths = nextCollapsed;
    });
    try {
      await Future.wait([
        storageService.saveExpandedWorkspacePaths(nextExpanded.toList()),
        storageService.saveCollapsedWorkspacePaths(nextCollapsed.toList()),
      ]);
    } catch (_) {
      // 保留内存中的折叠状态，下一次切换会重新写入完整集合。
    }
  }

  void updateSessionEdgePlacement(SessionEdgePlacement placement) {
    if (!active) return;
    _placement++;
    final normalized = placement.normalized();
    _change(() {
      edgePlacement = normalized;
    });
    unawaited(storageService.saveSessionEdgePlacement(normalized));
  }

  Future<void> refreshSessionResultUnread() async {
    final sequence = ++_sessionResultRefreshSequence;
    if (!active) return;
    final markers = <String, String>{};
    for (final candidate in buildSessionEdgeCandidates(sessions())) {
      final marker = sessionResultMarker(candidate.session);
      if (marker != null) {
        markers[candidate.session.id] = marker;
      }
    }

    try {
      await _sessionResultSeenStore.initializeNamespace(namespaceId, markers);
      if (!active || sequence != _sessionResultRefreshSequence) return;
      final selectedId = this.selectedId();
      final selectedMarker = selectedId == null ? null : markers[selectedId];
      if (selectedId != null && selectedMarker != null) {
        await _sessionResultSeenStore.markSeen(
          namespaceId,
          selectedId,
          selectedMarker,
        );
      }
      final unread = await _sessionResultSeenStore.unreadSessionIds(
        namespaceId,
        markers,
      );
      unread.remove(selectedId);
      if (!active || sequence != _sessionResultRefreshSequence) {
        return;
      }
      if (!setEquals(unreadSessionIds, unread)) {
        _change(() {
          unreadSessionIds = unread;
        });
      }
    } catch (_) {
      // 已读状态属于辅助体验，持久化失败不能影响会话列表和实时事件处理。
    }
  }

  void markSessionInteraction(String? sessionId) {
    if (!active) return;
    lastSessionInteractionAt = DateTime.now();
    markSessionResultSeen(sessionId);
  }

  void markSessionResultSeen(String? sessionId) {
    if (!active || sessionId == null || sessionId.isEmpty) {
      return;
    }
    _sessionResultRefreshSequence += 1;
    if (unreadSessionIds.contains(sessionId)) {
      _change(() {
        unreadSessionIds = {...unreadSessionIds}..remove(sessionId);
      });
    }

    final session = sessions()
        .where((item) => item.id == sessionId)
        .firstOrNull;
    final marker = session == null ? null : sessionResultMarker(session);
    if (marker == null) {
      return;
    }
    unawaited(_persistSeenResult(sessionId, marker));
  }

  Future<void> _persistSeenResult(String sessionId, String marker) async {
    try {
      await _sessionResultSeenStore.markSeen(namespaceId, sessionId, marker);
      if (active) {
        await refreshSessionResultUnread();
      }
    } catch (_) {
      // 已读写入失败保持静默，避免阻塞用户切换会话。
    }
  }
}
