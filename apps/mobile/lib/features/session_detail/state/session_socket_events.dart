import 'dart:async';
import 'session_detail_data.dart';
import 'session_live_sync_controller.dart';
import 'session_detail_cache_coordinator.dart';
import 'session_detail_events.dart';
import '../../../services/widget_refresh_service.dart';
import '../../../services/foreground_approval_alert_service.dart';
import '../../../services/session_conversation_event_policy.dart';
import '../../../services/session_detail_event_classifier.dart';
import '../../../services/session_terminal_snapshot.dart';
import '../../../services/agent_timeline_window.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/models/approval_request.dart';
import 'package:rcodex_protocol/models/input_request.dart';
import 'package:rcodex_protocol/models/gateway_event.dart';
import 'package:rcodex_protocol/models/agent_timeline_item.dart';

class SessionSocketEvents {
  SessionSocketEvents(
    this.data,
    this.live,
    this.cache, {
    required this.widgetRefresh,
    required this.alerts,
    required this.subagents,
    required this.applySnapshot,
    required this.onApproval,
    required this.reconcile,
  });
  final SessionDetailData data;
  final SessionLiveSyncController live;
  final SessionDetailCacheCoordinator cache;
  final WidgetRefreshService widgetRefresh;
  final ForegroundApprovalAlertService alerts;
  final StreamController<GatewayEvent> subagents;
  final void Function(
    RemoteSessionModel, {
    String? timestamp,
    bool playTerminalCue,
  })
  applySnapshot;
  final void Function(ApprovalRequestModel, String) onApproval;
  final void Function({
    required List<ApprovalRequestModel> approvals,
    required List<InputRequestModel> inputRequests,
  })
  reconcile;
  void receive(GatewayEvent event) {
    if (!data.active) return;
    widgetRefresh.requestRefreshForEvent(event);
    if (!isSessionConversationEvent(event, sessionId: data.initialSession.id)) {
      return;
    }
    data.stateCoordinator.observeEvent(event);
    // 详情同时消费独立状态快照；完成状态不一定伴随最后一条工具输出。
    if (event.type == 'session-subagent-output' ||
        event.type == 'session-subagents-updated') {
      subagents.add(event);
      if (event.type == 'session-subagent-output') return;
    }
    if (event.type == 'session-timeline') {
      final payload = event.payload;
      if (payload == null) {
        return;
      }
      final timelinePage = AgentTimelinePage.fromJson(payload);
      if (timelinePage.items.isEmpty &&
          timelinePage.turnFileCounts.isEmpty &&
          timelinePage.turnFileChanges.isEmpty) {
        return;
      }
      final hasSequenceGap = AgentTimelineWindow.hasSequenceGap(
        data.conversationTimeline,
        timelinePage,
      );
      live.batcher.addTimeline(timelinePage);
      if (hasSequenceGap) {
        unawaited(live.refreshLiveState(force: true, eventsOnly: true));
      }
      return;
    }
    final eventKind = classifySessionDetailEvent(event.type);
    live.batcher.addEvent(event);

    if (eventKind == SessionDetailEventKind.sessionStatus) {
      final snapshot = sessionSnapshotFromEvent(event);
      if (snapshot != null) {
        applySnapshot(
          snapshot,
          timestamp: event.timestamp,
          playTerminalCue: true,
        );
      }
    }

    if (eventKind == SessionDetailEventKind.content ||
        eventKind == SessionDetailEventKind.finished) {
      live.observeCompleteFinalAgentMessage(event);
      if (event.type == 'session-user-input') {
        data.onInteraction();
      }
      data.pendingScheduleDrafts = applyScheduleDraftEvent(
        data.pendingScheduleDrafts,
        event,
        data.session.id,
      );
      if (data.pendingWorkingMessageId != null &&
          (event.type == 'session-output' ||
              event.type == 'session-finished') &&
          data.isNewSubmissionEvent(event)) {
        live.batcher.removeMessage(data.pendingWorkingMessageId);
        data.pendingWorkingMessageId = null;
      }
      if (data.confirmsPendingPrompt(event)) {
        live.batcher.removeMessage(data.pendingPromptMessageId);
        data.pendingPromptMessageId = null;
        data.pendingPromptText = null;
      }
      if (event.type == 'session-generated-image') {
        unawaited(live.cacheGeneratedImageEvent(event));
      }
      data.syncTurnElapsedTimer();
    }

    if (eventKind == SessionDetailEventKind.approval) {
      final approvalJson = (event.payload?['approval'] as Map?)
          ?.cast<String, dynamic>();
      if (approvalJson != null) {
        final updatedApproval = ApprovalRequestModel.fromJson(approvalJson);
        data.pending.mergeApproval(updatedApproval);
        cache.saveDetailCache();
        live.syncLiveRefreshState();
        data.syncTurnElapsedTimer();
        unawaited(data.syncWakelockState());
        if (event.type == 'approval-requested') {
          data.pending.markPending();
          // 系统通知音不能依赖当前路由可见性，否则锁屏/后台授权请求会静默。
          unawaited(data.soundCueService.playForEvent(event));
          onApproval(updatedApproval, event.timestamp);
        } else {
          alerts.clearAlert(updatedApproval.id);
          reconcile(
            approvals: data.pending.approvals,
            inputRequests: data.pending.inputRequests,
          );
        }
      }
    }

    if (eventKind == SessionDetailEventKind.inputRequest) {
      final requestJson = (event.payload?['request'] as Map?)
          ?.cast<String, dynamic>();
      if (requestJson != null) {
        final updatedRequest = InputRequestModel.fromJson(requestJson);
        data.pending.mergeInput(updatedRequest);
        cache.saveDetailCache();
        live.syncLiveRefreshState();
        data.syncTurnElapsedTimer();
        unawaited(data.syncWakelockState());
        if (event.type == 'input-requested') {
          data.pending.markPending();
          unawaited(data.soundCueService.playForEvent(event));
        } else {
          reconcile(
            approvals: data.pending.approvals,
            inputRequests: data.pending.inputRequests,
          );
        }
      }
    }

    if (eventKind == SessionDetailEventKind.finished) {
      final snapshot = sessionSnapshotFromEvent(event);
      if (snapshot != null) {
        applySnapshot(snapshot, timestamp: event.timestamp);
        live.syncLiveRefreshState();
      }
      // 会话完成提醒不能依赖 payload 里一定带完整 session；
      // SoundCueService 会 fallback 到 payload.status/sessionId 并自行处理开关、权限和去重。
      unawaited(data.soundCueService.playForEvent(event));
    }

    if (eventKind == SessionDetailEventKind.sessionStatus) {
      cache.saveDetailCache();
      live.syncLiveRefreshState();
      data.syncTurnElapsedTimer();
      unawaited(data.syncWakelockState());
    }
  }
}
