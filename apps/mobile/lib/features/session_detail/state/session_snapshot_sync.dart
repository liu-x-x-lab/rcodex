import 'session_history_reader.dart';
import 'dart:async';
import 'package:flutter/foundation.dart';
import 'session_detail_data.dart';
import 'session_live_sync_controller.dart';
import 'session_detail_cache_coordinator.dart';
import 'session_detail_events.dart';
import 'session_recent_reader.dart';
import '../../../services/session_sync_scheduler.dart';
import '../../../services/session_detail_state_reducer.dart';
import '../../../services/remote_session_snapshot_reconciler.dart';
import '../../../services/foreground_approval_alert_service.dart';
import '../../../services/widget_refresh_service.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/models/approval_request.dart';
import 'package:rcodex_protocol/models/input_request.dart';

class SessionSnapshotSync {
  SessionSnapshotSync(
    this.data,
    this.live,
    this.cache, {
    required this.readOlder,
    required this.waitForFrame,
    required this.followingLatest,
    required this.loadRaw,
    required this.syncInterrupt,
    required this.reconcile,
    required this.alerts,
    required this.widgetRefresh,
  });
  final SessionDetailData data;
  final SessionLiveSyncController live;
  final SessionDetailCacheCoordinator cache;
  final Future<void> Function() readOlder, waitForFrame;
  final bool Function() followingLatest;
  final Future<bool> Function() loadRaw;
  final ValueChanged<RemoteSessionModel> syncInterrupt;
  final void Function({
    required List<ApprovalRequestModel> approvals,
    required List<InputRequestModel> inputRequests,
  })
  reconcile;
  final ForegroundApprovalAlertService alerts;
  final WidgetRefreshService widgetRefresh;
  late final _recent = SessionRecentReader(
    data,
    live,
    cache,
    isCurrent: _isCurrentLiveRefresh,
    applySnapshot: applyObservedSessionSnapshot,
    followingLatest: followingLatest,
  );
  bool get mounted => data.active;
  int _liveRefreshGeneration = 0;
  Future<void> loadInitialData({
    bool useIncrementalRefresh = false,
    bool followLatestAfterLoad = false,
  }) async {
    if (!useIncrementalRefresh) {
      data.change(() {
        data.loading = true;
        data.errorMessage = null;
      });
    } else {
      data.change(() {
        data.errorMessage = null;
      });
    }

    try {
      final showRawEvents = await loadRaw();
      if (!mounted) {
        return;
      }
      data.showRawEvents = showRawEvents;
      await live.scheduleSessionSync(
        SessionSyncRequest(
          session: true,
          approvals: true,
          inputRequests: true,
          scheduleDrafts: true,
          events: true,
          timeline: true,
          initial: !useIncrementalRefresh,
          followLatest: followLatestAfterLoad,
          showFailureFeedback: useIncrementalRefresh,
        ),
        force: true,
      );
    } catch (error) {
      if (!mounted) {
        return;
      }
      debugPrint('[session-sync] initial_failed type=${error.runtimeType}');
      data.change(() {
        // 被动加载失败保留页面，继续由现有重连/同步入口恢复，不展示异常文案。
        data.loading = false;
      });
    }
  }

  Future<void> executeSessionSync(
    SessionSyncRequest request,
    int generation,
  ) async {
    if (request.olderHistory) {
      await readOlder();
      if (!mounted) return;
      if (!request.events &&
          !request.timeline &&
          !request.session &&
          !request.approvals &&
          !request.inputRequests &&
          !request.scheduleDrafts) {
        return;
      }
    }
    _liveRefreshGeneration = generation;
    final token = data.stateCoordinator.beginSnapshot();
    final storeGeneration = request.events || request.timeline
        ? data.conversationStore.beginRemoteRequest()
        : data.conversationState.requestGeneration;
    final sessionFuture = request.session
        ? captureSessionSync(
            data.gatewayApi.fetchSession(data.config, data.initialSession.id),
          )
        : null;
    final approvalsFuture = request.approvals
        ? captureSessionSync(
            data.gatewayApi.fetchApprovals(
              data.config,
              data.initialSession.id,
              pendingOnly: true,
            ),
          )
        : null;
    final inputRequestsFuture = request.inputRequests
        ? captureSessionSync(
            data.gatewayApi.fetchInputRequests(
              data.config,
              data.initialSession.id,
            ),
          )
        : null;
    final scheduleDraftsFuture = request.scheduleDrafts
        ? captureSessionSync(cache.fetchPendingScheduleDrafts())
        : null;
    final eventsFuture = request.events
        ? captureSessionSync(
            _recent.readRecentEvents(request, generation, storeGeneration),
          )
        : null;
    final timelineFuture = request.timeline
        ? captureSessionSync(
            _recent.readRecentTimeline(request, generation, storeGeneration),
          )
        : null;
    final sessionApplyFuture = sessionFuture == null
        ? null
        : _applySessionResultWhenReady(sessionFuture, generation);

    if (request.showFeedback) {
      // 网络请求已经并行启动，只让正文提交等待一帧，避免快响应吞掉加载提示。
      await waitForFrame();
    }
    final eventsResult = eventsFuture == null ? null : await eventsFuture;
    if (!_isCurrentLiveRefresh(generation)) {
      return;
    }

    // 两条读取链各自逐页提交。慢 Timeline、第二页或审批不能挡住第一页正文。
    final timelineResult = timelineFuture == null ? null : await timelineFuture;
    if (!_isCurrentLiveRefresh(generation)) {
      return;
    }

    await sessionApplyFuture;
    final approvalsResult = await approvalsFuture;
    final inputRequestsResult = await inputRequestsFuture;
    final scheduleDraftsResult = await scheduleDraftsFuture;
    if (!_isCurrentLiveRefresh(generation)) {
      return;
    }

    final approvals = approvalsResult?.value == null
        ? data.pending.approvals
        : data.stateCoordinator.reconcileApprovals(
            token: token,
            current: data.pending.approvals,
            incoming: approvalsResult!.value!,
          );
    final inputRequests = inputRequestsResult?.value == null
        ? data.pending.inputRequests
        : data.stateCoordinator.reconcileInputRequests(
            token: token,
            current: data.pending.inputRequests,
            incoming: inputRequestsResult!.value!,
          );
    final pendingScheduleDrafts = scheduleDraftsResult?.value == null
        ? data.pendingScheduleDrafts
        : data.stateCoordinator.reconcileScheduleDrafts(
            token: token,
            current: data.pendingScheduleDrafts,
            incoming: scheduleDraftsResult!.value!,
          );

    if (scheduleDraftsResult?.isSuccess == true) {
      data.conversationStore.updateSessionContext(
        session: data.session,
        pendingScheduleDrafts: pendingScheduleDrafts,
      );
    }
    final planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
      data.events,
      timelineItems: data.conversationTimeline.items,
      completeIfTerminalSession: data.session.status == 'completed',
    );
    final subagentSnapshot =
        SessionDetailStateReducer.subagentSnapshotFromEvents(data.events);
    final eventError = eventsResult?.error;
    if (request.events || request.timeline) {
      live.sessionSyncScheduler.recordMessageSyncResult(
        succeeded: eventError == null && timelineResult?.error == null,
      );
    }
    data.change(() {
      data.pending.syncFromSnapshot(approvals, inputRequests);
      data.pendingScheduleDrafts = pendingScheduleDrafts;
      data.planSnapshot = planSnapshot;
      data.subagentSnapshot = subagentSnapshot;
      if (request.events && request.timeline) data.loading = false;
      // 会话信息同步异常不变成横幅或整页错误，消息补齐仍保留原有重试反馈。
      data.errorMessage = null;
    });

    if (approvalsResult?.isSuccess == true) {
      alerts.reconcilePending(sessionId: data.session.id, approvals: approvals);
    }
    if (approvalsResult?.isSuccess == true ||
        inputRequestsResult?.isSuccess == true) {
      reconcile(approvals: approvals, inputRequests: inputRequests);
    }
    unawaited(widgetRefresh.refreshNow());
    data.syncTurnElapsedTimer();
    unawaited(data.syncWakelockState());
    cache.saveDetailCache();
  }

  Future<void> _applySessionResultWhenReady(
    Future<SessionSyncResult<RemoteSessionModel>> resultFuture,
    int generation,
  ) async {
    final result = await resultFuture;
    final snapshot = result.value;
    if (snapshot == null || !_isCurrentLiveRefresh(generation)) {
      return;
    }
    applyObservedSessionSnapshot(snapshot, playTerminalCue: true);
  }

  void applyObservedSessionSnapshot(
    RemoteSessionModel incoming, {
    String? timestamp,
    bool playTerminalCue = false,
  }) {
    if (!mounted) {
      return;
    }
    final previousSession = data.session;
    final nextSession = reconcileRemoteSessionSnapshot(
      previousSession,
      incoming,
    );
    if (identical(previousSession, nextSession) ||
        sameRemoteSessionSnapshot(previousSession, nextSession)) {
      return;
    }

    data.conversationStore.updateSessionContext(
      session: nextSession,
      pendingScheduleDrafts: null,
    );
    data.change(() {
      syncInterrupt(nextSession);
      data.session = nextSession;
      data.pending.inputRequestController.updateSessionStatus(
        data.session.status,
      );
      data.planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
        data.events,
        timelineItems: data.conversationTimeline.items,
        completeIfTerminalSession: nextSession.status == 'completed',
      );
      data.subagentSnapshot =
          SessionDetailStateReducer.subagentSnapshotFromEvents(data.events);
      // 元数据可能先于历史正文返回，不能据此结束首屏加载。
    });
    data.onChanged(nextSession);
    data.runtime.syncProviderBindingStateForSession(nextSession);
    live.scheduleTerminalEventReconcile(previousSession, nextSession);
    if (playTerminalCue) {
      playTerminalCueForObservedTransition(
        data.soundCueService,
        previousSession: previousSession,
        nextSession: nextSession,
        timestamp: timestamp,
      );
    }
    data.syncTurnElapsedTimer();
    unawaited(data.syncWakelockState());
    cache.saveDetailCache();
  }

  bool _isCurrentLiveRefresh(int generation) {
    return mounted && generation == _liveRefreshGeneration;
  }
}
