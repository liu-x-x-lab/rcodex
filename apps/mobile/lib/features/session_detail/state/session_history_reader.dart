import 'package:flutter/foundation.dart';
import '../../../models/auth_config.dart';
import '../../../models/remote_session.dart';
import '../../../models/session_token_usage.dart';
import '../../../models/session_change.dart';
import '../../../models/agent_timeline_item.dart';
import '../../../models/session_subagent_snapshot.dart';
import '../../../models/session_plan_snapshot.dart';
import '../../../models/gateway_event.dart';
import '../../../models/chat_message.dart';
import '../../../models/schedule_draft.dart';
import '../../../services/session_conversation_store.dart';
import '../../../services/session_conversation_older_batch_probe.dart';
import '../../../services/session_detail_state_reducer.dart';
import '../../../services/session_history_page_state.dart';
import '../../../services/gateway_api.dart';
import '../../../utils/json_value_equality.dart';

class SessionSyncResult<T> {
  const SessionSyncResult.success(this.value) : error = null;
  const SessionSyncResult.failure(this.error) : value = null;

  final T? value;
  final Object? error;

  bool get isSuccess => error == null;
}

bool sameRemoteSessionSnapshot(
  RemoteSessionModel left,
  RemoteSessionModel right,
) {
  // 会话字段固定且远小于消息历史；在进入 Store 上下文投影前先做轻量相等判断，
  // 避免每个自动续批重复 setState 和重建整段会话流水。
  if (identical(left, right)) {
    return true;
  }
  // 逐字段深比较 toJson 结果，省去两次完整 JSON 字符串编码。
  return jsonValueEquals(left.toJson(), right.toJson());
}

Future<SessionSyncResult<T>> captureSessionSync<T>(Future<T> future) async {
  try {
    return SessionSyncResult<T>.success(await future);
  } catch (error) {
    return SessionSyncResult<T>.failure(error);
  }
}

class SessionHistoryReader {
  SessionHistoryReader({
    required this._gatewayApi,
    required this.config,
    required this.sessionId,
    required this._conversationStore,
    required this._showRawEvents,
    required this.current,
    required this.drafts,
    required this.alive,
    required this.pause,
    required this.frame,
    required this.refresh,
    required this.apply,
    required this._friendlyErrorMessage,
    required this._messagesForDisplay,
  });
  final GatewayApi _gatewayApi;
  final AuthConfig config;
  final String sessionId;
  final SessionConversationStore _conversationStore;
  final bool _showRawEvents;
  final RemoteSessionModel Function() current;
  RemoteSessionModel get _session => current();
  final List<ScheduleDraftModel> Function() drafts;
  final bool Function() alive;
  bool get mounted => alive();
  final VoidCallback pause, refresh;
  final Future<void> Function() frame;
  final void Function(
    SessionPlanSnapshotModel?,
    SessionSubagentSnapshotModel?,
    SessionTokenUsageModel?,
  )
  apply;
  final String Function(Object) _friendlyErrorMessage;
  final List<ChatMessageModel> Function(List<ChatMessageModel>)
  _messagesForDisplay;
  static const int _olderSessionEventPageLimit = 400;
  static const int _maxOlderHistoryBatchPages = 5;
  static const int _maxOlderHistoryBatchRawEvents = 2000;
  static const Duration _minimumOlderHistoryLoadingDuration = Duration(
    milliseconds: 520,
  );
  SessionConversationStoreState get _conversationState =>
      _conversationStore.state;
  List<GatewayEvent> get _events => _conversationState.projectionEvents;
  List<ChatMessageModel> get _conversationMessages =>
      _conversationState.messages;
  AgentTimelinePage get _conversationTimeline => _conversationState.timeline;
  bool get _loadingOlderEvents => _conversationState.loadingOlder;
  bool get _hasMoreOlderEvents => _conversationState.hasMoreOlderEvents;
  String? get _nextEventsBefore => _conversationState.nextEventsBefore;
  Future<void> readOlderEvents() async {
    final initialPageState = _hasMoreOlderEvents
        ? SessionHistoryPageState.fromCursor(_nextEventsBefore)
        : SessionHistoryPageState.fromCursor(null);
    final timelineCursor = _conversationTimeline.nextCursor?.trim();
    final canLoadOlderEvents = initialPageState.canLoad;
    final canLoadOlderTimeline =
        _conversationTimeline.hasMore && timelineCursor?.isNotEmpty == true;
    if (!canLoadOlderEvents && !canLoadOlderTimeline) {
      // 排队期间最近校准可能确认已到起点；结束本次操作，不留下悬挂 Loading。
      if (_loadingOlderEvents) {
        final generation = _conversationStore.beginOlderRequest();
        _conversationStore.finishOlderRequest(generation);
        refresh();
      }
      return;
    }

    pause();
    // 排队时已经开始的代次会原样返回，不另开历史请求状态。
    final windowGeneration = _conversationStore.beginOlderRequest();
    var minimumLoadingVisibility = Future<void>.value();
    refresh();
    try {
      await frame();
      if (!mounted) {
        return;
      }
      // 从 Loading 真正完成首帧布局后开始计时，避免下拉回弹动画吞掉可见时长。
      minimumLoadingVisibility = Future<void>.delayed(
        _minimumOlderHistoryLoadingDuration,
      );

      var pageState = initialPageState;
      final initialTimelineBatch = AgentTimelinePage(
        items: const [],
        hasMore: canLoadOlderTimeline,
        nextCursor: canLoadOlderTimeline ? timelineCursor : null,
        snapshotSequence: _conversationTimeline.snapshotSequence,
        latestSequence: _conversationTimeline.latestSequence,
      );
      var rawEventCount = 0;
      var receivedEventPage = false;
      final olderEvents = <GatewayEvent>[];
      final turnFileCounts = <String, int>{};
      final turnFileChanges = <String, SessionTurnFileChangesModel>{};
      SessionTokenUsageModel? batchTokenUsage;
      Object? batchError;
      final baselineReadableMessageIds = {
        for (final message in _messagesForDisplay(_conversationMessages))
          if (message.isUser || message.isAssistant) message.id,
      };
      final olderBatchProbe = SessionConversationOlderBatchProbe(
        baselineReadableMessageIds: baselineReadableMessageIds,
        initialTimeline: initialTimelineBatch,
        maxTimelineItems: _conversationStore.maxTimelineItems,
        maxTimelineBytes: _conversationStore.maxTimelineBytes,
      );
      var timelineBatch = olderBatchProbe.timelineBatch;
      var hasVisiblePrepend = olderBatchProbe.hasReadablePrepend;

      // 一次主动操作最多续读 5 页 / 2000 条传统事件。每一轮的 Events 与
      // Timeline 并行请求，所有结果只在循环结束后提交一次窗口状态。
      for (
        var pageIndex = 0;
        pageIndex < _maxOlderHistoryBatchPages &&
            rawEventCount < _maxOlderHistoryBatchRawEvents;
        pageIndex += 1
      ) {
        final requestedBefore = pageState.canLoad ? pageState.cursor : null;
        final requestedTimelineCursor = timelineBatch.hasMore
            ? timelineBatch.nextCursor?.trim()
            : null;
        if ((requestedBefore == null || requestedBefore.isEmpty) &&
            (requestedTimelineCursor == null ||
                requestedTimelineCursor.isEmpty)) {
          break;
        }

        SessionSyncResult<SessionEventPage>? eventResult;
        SessionSyncResult<AgentTimelinePage>? timelineResult;
        final requests = <Future<void>>[];
        if (requestedBefore != null && requestedBefore.isNotEmpty) {
          final remainingRawEvents =
              _maxOlderHistoryBatchRawEvents - rawEventCount;
          final requestLimit = remainingRawEvents < _olderSessionEventPageLimit
              ? remainingRawEvents
              : _olderSessionEventPageLimit;
          requests.add(() async {
            eventResult = await captureSessionSync(
              _gatewayApi.fetchSessionEventPage(
                config,
                sessionId,
                includeRaw: _showRawEvents,
                limit: requestLimit,
                before: requestedBefore,
              ),
            );
          }());
        }
        if (requestedTimelineCursor != null &&
            requestedTimelineCursor.isNotEmpty) {
          requests.add(() async {
            timelineResult = await captureSessionSync(
              _gatewayApi.fetchSessionTimeline(
                config,
                sessionId,
                cursor: requestedTimelineCursor,
              ),
            );
          }());
        }
        await Future.wait(requests);
        if (!mounted ||
            !_conversationStore.isCurrentOlderRequest(windowGeneration)) {
          return;
        }

        final eventPage = eventResult?.value;
        if (eventResult?.error != null) {
          batchError ??= eventResult!.error;
        }
        if (eventPage != null && requestedBefore != null) {
          receivedEventPage = true;
          rawEventCount += eventPage.events.length;
          olderEvents.addAll(eventPage.events);
          turnFileCounts.addAll(eventPage.turnFileCounts);
          turnFileChanges.addAll(eventPage.turnFileChanges);
          batchTokenUsage = eventPage.tokenUsage ?? batchTokenUsage;
          pageState = SessionHistoryPageState.fromResponse(
            requestedBefore: requestedBefore,
            hasMore: eventPage.hasMore,
            nextBefore: eventPage.nextBefore,
          );
        }

        final timelinePage = timelineResult?.value;
        AgentTimelinePage? normalizedTimelinePage;
        if (timelineResult?.error != null) {
          batchError ??= timelineResult!.error;
        }
        if (timelinePage != null && requestedTimelineCursor != null) {
          final nextCursor = timelinePage.nextCursor?.trim();
          final canContinueTimeline =
              timelinePage.hasMore &&
              nextCursor?.isNotEmpty == true &&
              nextCursor != requestedTimelineCursor;
          normalizedTimelinePage = AgentTimelinePage(
            items: timelinePage.items,
            hasMore: canContinueTimeline,
            nextCursor: canContinueTimeline ? nextCursor : null,
            snapshotSequence: timelinePage.snapshotSequence,
            latestSequence: timelinePage.latestSequence,
            turnFileCounts: timelinePage.turnFileCounts,
            turnFileChanges: timelinePage.turnFileChanges,
          );
          turnFileCounts.addAll(timelinePage.turnFileCounts);
          turnFileChanges.addAll(timelinePage.turnFileChanges);
        }

        olderBatchProbe.consume(
          events: eventPage?.events ?? const [],
          incomingTimeline: normalizedTimelinePage,
          includeTimeline: canLoadOlderTimeline,
        );
        timelineBatch = olderBatchProbe.timelineBatch;
        hasVisiblePrepend = olderBatchProbe.hasReadablePrepend;
        if (hasVisiblePrepend ||
            (!pageState.canLoad && !timelineBatch.hasMore) ||
            (eventResult?.error != null && timelineResult?.error != null)) {
          break;
        }
      }

      if (!mounted) {
        return;
      }
      final committed = _conversationStore.prependOlderBatch(
        generation: windowGeneration,
        session: _session,
        events: olderEvents,
        timeline: timelineBatch,
        hasMoreOlderEvents: pageState.canLoad,
        nextEventsBefore: pageState.cursor,
        // 未取得任何历史页时保留原游标，不能把网络失败误判成已到历史起点。
        updateEventCursor: canLoadOlderEvents && receivedEventPage,
        updateTimelineCursor: canLoadOlderTimeline,
        keepLoading: true,
        error: batchError == null ? null : _friendlyErrorMessage(batchError),
        pendingScheduleDrafts: drafts(),
        turnFileCounts: turnFileCounts,
        turnFileChanges: turnFileChanges,
      );
      if (!committed) {
        return;
      }

      final planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
        _events,
        timelineItems: _conversationTimeline.items,
        completeIfTerminalSession: _session.status == 'completed',
      );

      final subagentSnapshot =
          SessionDetailStateReducer.subagentSnapshotFromEvents(_events);
      apply(planSnapshot, subagentSnapshot, batchTokenUsage);
      await minimumLoadingVisibility;
      if (!mounted) {
        return;
      }
      if (_conversationStore.isCurrentOlderRequest(windowGeneration) &&
          _loadingOlderEvents) {
        _conversationStore.finishOlderRequest(windowGeneration);
        refresh();
      }
    } catch (error) {
      await minimumLoadingVisibility;
      if (mounted) {
        _conversationStore.failOlderRequest(
          windowGeneration,
          _friendlyErrorMessage(error),
        );
        refresh();
      }
    }
  }
}
