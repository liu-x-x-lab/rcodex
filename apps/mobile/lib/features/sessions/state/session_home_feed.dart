import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/last_active_main_target.dart';
import '../../../models/remote_session.dart';
import '../../../models/session_startup_policy.dart';
import '../../../services/local_storage_service.dart';
import '../../../services/apns_push_service.dart';
import './session_home_selection.dart';
import './hidden_session_selection_controller.dart';
import '../../../models/session_page.dart';
import '../../../services/session_list_refresh_scheduler.dart';

class SessionHomeFeed extends SessionHomeSelection {
  SessionHomeFeed({
    required super.api,
    required super.namespace,
    required super.storage,
    required super.liveService,
    required super.prefs,
    required super.creation,
    required super.catalog,
    required super.isCurrent,
    required this.hidden,
    required this.scheduleOpen,
    required this.hasExplicitRequest,
    this.matchesExplicitTarget,
    required this.refreshProfile,
    required this.refreshWidget,
  });
  final HiddenSessionSelectionController hidden;
  final VoidCallback scheduleOpen, refreshProfile, refreshWidget;
  final bool Function() hasExplicitRequest;
  final bool Function(LastActiveMainTarget target)? matchesExplicitTarget;
  @override
  void dispose() {
    _sessionRefreshScheduler.invalidate();
    super.dispose();
  }

  final SessionListRefreshScheduler _sessionRefreshScheduler =
      SessionListRefreshScheduler();
  Future<void> _hydrationFuture = Future.value();

  void initialize(
    LastActiveMainTarget? preloadedMainTarget,
    CachedSessionListSnapshot? preloadedCachedSessions,
  ) {
    _hydrationFuture = _initializeStartupTargetAndSessions(
      preloadedMainTarget,
      preloadedCachedSessions,
    );
  }

  Future<void> _initializeStartupTargetAndSessions(
    LastActiveMainTarget? preloadedMainTarget,
    CachedSessionListSnapshot? preloadedCachedSessions,
  ) {
    if (preloadedMainTarget != null || preloadedCachedSessions != null) {
      // 同步写入首帧目标快照，确保首帧 build() 直接渲染目标主视图而非会话加载页。
      final result = _applyStartupSnapshotState(
        snapshot: preloadedCachedSessions,
        lastTarget: preloadedMainTarget,
      );
      return Future<void>.microtask(() {
        if (!active) return;
        if (result.loadGroups) {
          unawaited(catalog.loadGroups());
        }
        if (result.loadBots) {
          unawaited(catalog.loadBots());
        }
        scheduleOpen();
        if (preloadedCachedSessions != null) {
          unawaited(prefs.refreshSessionResultUnread());
        }
      });
    }
    return _hydrateCachedSessions();
  }

  ({bool loadBots, bool loadGroups}) _applyStartupSnapshotState({
    required CachedSessionListSnapshot? snapshot,
    required LastActiveMainTarget? lastTarget,
  }) {
    final hasExplicit = hasExplicitRequest();
    final matchedExplicitLastTarget =
        hasExplicit &&
        lastTarget != null &&
        matchesExplicitTarget?.call(lastTarget) == true;
    final shouldRestoreTarget =
        lastTarget != null &&
        (!hasExplicit || matchedExplicitLastTarget) &&
        selectedTaskBot == null &&
        selectedBotGroup == null &&
        prefs.lastSessionInteractionAt == null &&
        !sessionCreateDraftOpen;

    var loadBots = false;
    var loadGroups = false;

    if (snapshot != null && lastRefreshAt == null) {
      sessionListController.seed(snapshot.sessions);
      sessions = sessionListController.items;
      prefs.lastSessionInteractionAt = snapshot.lastInteractionAt;
    }

    if (shouldRestoreTarget) {
      switch (lastTarget.kind) {
        case LastActiveMainTargetKind.taskbot:
          restoringMainTarget = lastTarget;
          selectedTaskBot = lastTarget.taskBot;
          selectedBotGroup = null;
          sessionCreateDraftOpen = false;
          loadBots = true;
        case LastActiveMainTargetKind.botgroup:
          restoringMainTarget = lastTarget;
          selectedBotGroup = lastTarget.botGroup;
          selectedTaskBot = null;
          sessionCreateDraftOpen = false;
          loadGroups = true;
          loadBots = true;
        case LastActiveMainTargetKind.session:
          restoringMainTarget = lastTarget;
          selectedSessionId = lastTarget.targetId;
          sessionCreateDraftOpen = false;
      }
    } else if (snapshot != null && lastRefreshAt == null && !hasExplicit) {
      selectedSessionId = resolveStartupSelectedSessionId(
        sessions: sessions,
        currentSelectedSessionId: selectedSessionId,
        cachedSelectedSessionId: snapshot.selectedSessionId,
        lastInteractionAt: snapshot.lastInteractionAt,
      );
    }

    return (loadBots: loadBots, loadGroups: loadGroups);
  }

  Future<void> _hydrateCachedSessions() async {
    if (namespace.config.isDemo) return;
    final namespaceId = namespace.id;
    final results = await Future.wait<Object?>([
      storage.loadCachedSessionList(namespace.config, namespaceId: namespaceId),
      storage.loadLastActiveMainTarget(namespaceId),
    ]);
    final snapshot = results[0] as CachedSessionListSnapshot?;
    final lastTarget = results[1] as LastActiveMainTarget?;
    if (!active) {
      return;
    }

    late final ({bool loadBots, bool loadGroups}) applyResult;
    change(() {
      applyResult = _applyStartupSnapshotState(
        snapshot: snapshot,
        lastTarget: lastTarget,
      );
    });

    if (applyResult.loadGroups) {
      unawaited(catalog.loadGroups());
    }
    if (applyResult.loadBots) {
      unawaited(catalog.loadBots());
    }
    scheduleOpen();
    if (snapshot != null) {
      unawaited(prefs.refreshSessionResultUnread());
    }
  }

  Future<void> loadSessions() {
    if (!active) return Future.value();
    return _sessionRefreshScheduler.schedule(_loadSessionsInternal);
  }

  Future<void> _loadSessionsInternal() async {
    final namespaceId = namespace.id;
    refreshProfile();
    change(() {
      loading = true;
      errorMessage = null;
    });

    try {
      await _hydrationFuture;
      if (!active) {
        return;
      }
      final previousSelectedId = selectedSessionId;
      final result = await sessionListController.loadInitial(
        includeHidden: hidden.expanded || hidden.managing,
      );
      if (!active) {
        return;
      }
      if (!result.applied) {
        return;
      }
      if (previousSelectedId != null &&
          !sessionListController.items.any(
            (session) => session.id == previousSelectedId,
          )) {
        try {
          final selectedSession = await api.fetchSession(
            namespace.config,
            previousSelectedId,
          );
          if (active) {
            sessionListController.upsert(selectedSession);
          }
        } catch (_) {
          // 已选会话可能已删除；首批列表仍可正常展示并回退到可用会话。
        }
      }
      if (!active) {
        return;
      }
      final staleSessionTargetId =
          restoringMainTarget?.kind == LastActiveMainTargetKind.session
          ? restoringMainTarget!.targetId
          : null;
      final live = liveService;
      if (live.trackingLive && result.successCount > 0) {
        for (final session in sessionListController.items) {
          if (session.isHidden) continue;
          if ((session.pendingApprovalCount ?? 0) > 0) {
            live.activity(
              namespace,
              'session',
              session.id,
              'waiting_approval',
              title: session.displayName ?? session.title,
              startedAt: session.startedAt,
              phase: '等待审批',
              pendingCount: session.pendingApprovalCount,
              step: '${session.pendingApprovalCount} 项待确认',
            );
          } else if (session.status == 'running') {
            live.activity(
              namespace,
              'session',
              session.id,
              'running',
              phase: '运行中',
              title: session.displayName ?? session.title,
              startedAt: session.startedAt,
            );
          }
        }
      }
      var clearStaleSessionTarget = false;
      change(() {
        final nextSessions = sessionListController.items;
        sessions = nextSessions;
        if (staleSessionTargetId != null) {
          restoringMainTarget = null;
          if (result.successCount > 0) {
            final exists = nextSessions.any(
              (session) =>
                  session.id == staleSessionTargetId && !session.isHidden,
            );
            if (!exists) {
              selectedSessionId = null;
              clearStaleSessionTarget = true;
            }
          }
        }
        if (!hasExplicitRequest()) {
          selectedSessionId = resolveSelectedSessionId(nextSessions);
          if (selectedSessionId == null &&
              selectedTaskBot == null &&
              selectedBotGroup == null &&
              restoringMainTarget == null) {
            sessionCreateDraftOpen = true;
          }
        }
        if (result.successCount > 0) {
          lastRefreshAt = DateTime.now();
        }
        errorMessage = result.error?.toString().replaceFirst('Exception: ', '');
      });
      if (clearStaleSessionTarget && staleSessionTargetId != null) {
        unawaited(
          clearStaleMainTargetIfMatching(
            namespaceId,
            LastActiveMainTargetKind.session,
            staleSessionTargetId,
          ),
        );
      }
      if (selectedSessionId == null) {
        unawaited(creation.ensureCreationMetadataLoaded());
      }
      scheduleOpen();
      unawaited(prefs.refreshSessionResultUnread());
      unawaited(saveSessionListCache());
      refreshWidget();
    } catch (error) {
      if (!active) {
        return;
      }
      change(() {
        if (restoringMainTarget?.kind == LastActiveMainTargetKind.session) {
          restoringMainTarget = null;
        }
        errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (active) {
        change(() {
          loading = false;
        });
        scheduleOpen();
      }
    }
  }

  Future<void> loadMoreSessions(SessionVisibility visibility) async {
    if (!active) return;
    final future = sessionListController.loadMore(visibility);
    if (active) {
      change(() {});
    }
    await future;
    if (!active) {
      return;
    }
    change(() {
      sessions = sessionListController.items;
      if (!hasExplicitRequest()) {
        selectedSessionId = resolveSelectedSessionId(sessions);
      }
    });
    unawaited(prefs.refreshSessionResultUnread());
    unawaited(saveSessionListCache());
  }

  void upsertSession(RemoteSessionModel session) {
    if (!active || session.isInternalManaged) return;
    sessionListController.upsert(session);
    change(() {
      sessions = sessionListController.items;
      if (!hasExplicitRequest()) {
        selectedSessionId = resolveSelectedSessionId(sessions);
      }
      lastRefreshAt = DateTime.now();
      errorMessage = null;
    });
    scheduleOpen();
    unawaited(prefs.refreshSessionResultUnread());
    unawaited(saveSessionListCache());
  }

  void markSessionInteraction(String? sessionId) {
    if (!active) return;
    change(() {
      selectedSessionId = sessionId;
      prefs.markSessionInteraction(sessionId);
    });
    if (selectedTaskBot == null &&
        selectedBotGroup == null &&
        sessionId != null &&
        sessionId.trim().isNotEmpty) {
      unawaited(
        persistMainTarget(
          namespace.id,
          LastActiveMainTarget.session(sessionId),
        ),
      );
    }
    unawaited(saveSessionListCache());
  }
}
