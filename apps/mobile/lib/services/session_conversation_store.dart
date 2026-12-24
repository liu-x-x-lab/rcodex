import '../models/agent_timeline_item.dart';
import '../models/chat_message.dart';
import '../models/gateway_event.dart';
import '../models/remote_session.dart';
import '../models/schedule_draft.dart';
import '../models/session_change.dart';
import 'agent_timeline_message_mapper.dart';
import 'agent_timeline_window.dart';
import 'session_conversation_event_policy.dart';
import 'session_event_message_mapper.dart';
import 'session_event_window.dart';
import 'session_generated_image_projection.dart';
import 'session_plan_message.dart';
import '../utils/json_value_equality.dart';
import 'session_store/session_conversation_models.dart';

export 'session_store/session_conversation_models.dart'
    show SessionConversationStoreSnapshot, SessionConversationStoreState;

part 'session_store/session_conversation_snapshot.dart';
part 'session_store/session_conversation_context.dart';
part 'session_store/session_conversation_event_merge.dart';
part 'session_store/session_conversation_timeline_merge.dart';

class SessionConversationStore {
  SessionConversationStore({
    this.maxTimelineItems = AgentTimelineWindow.maxItems,
    this.maxTimelineBytes = AgentTimelineWindow.maxBytes,
  });

  final int maxTimelineItems;
  final int maxTimelineBytes;
  final Expando<int> _eventByteEstimates = Expando<int>(
    'session-conversation-event-bytes',
  );
  final SessionEventMessageMapper _messageMapper =
      const SessionEventMessageMapper();
  final AgentTimelineMessageMapper _timelineMessageMapper =
      const AgentTimelineMessageMapper();
  Map<String, dynamic>? _lastContextSessionKey;
  List<Object?>? _lastContextDraftsKey;
  List<GatewayEvent>? _lastContextProjectionEvents;
  AgentTimelinePage? _lastContextTimeline;

  SessionConversationStoreState _state =
      const SessionConversationStoreState.empty();
  int _olderRequestGeneration = 0;

  SessionConversationStoreState get state => _state;

  SessionConversationStoreSnapshot snapshotForCache() => _snapshotForCache();
  void restoreSnapshot(SessionConversationStoreSnapshot snapshot) =>
      _restoreSnapshot(snapshot);

  int beginRemoteRequest() {
    final generation = _state.requestGeneration + 1;
    _state = _stateWith(
      requestGeneration: generation,
      revision: _state.revision + 1,
    );
    return generation;
  }

  int beginOlderRequest() {
    if (_state.loadingOlder) {
      return _olderRequestGeneration;
    }
    // 历史与最近页校准各自校验迟到结果，但只写同一个 Store；
    // 最近请求不能使在途历史失效，否则其 Loading 也永远无法结束。
    final generation = ++_olderRequestGeneration;
    _state = _stateWith(
      loadingOlder: true,
      olderError: null,
      revision: _state.revision + 1,
    );
    return generation;
  }

  bool isCurrentRequest(int generation) =>
      generation == _state.requestGeneration;

  bool isCurrentOlderRequest(int generation) =>
      generation == _olderRequestGeneration && _state.loadingOlder;

  bool commitRemoteBatch({
    required int generation,
    required RemoteSessionModel session,
    required List<GatewayEvent> events,
    required AgentTimelinePage timeline,
    required bool hasMoreOlderEvents,
    String? nextEventsBefore,
    String? latestEventCursor,
    Set<String> removeMessageIds = const {},
    List<ScheduleDraftModel> pendingScheduleDrafts = const [],
    Map<String, int> turnFileCounts = const {},
    Map<String, SessionTurnFileChangesModel> turnFileChanges = const {},
    bool advanceLatestEventCursor = true,
    bool replaceHistoryBoundary = false,
    bool replaceTimelineBoundary = false,
  }) {
    if (!isCurrentRequest(generation)) {
      return false;
    }
    events = events
        .where(
          (event) => isSessionConversationEvent(event, sessionId: session.id),
        )
        .toList(growable: false);
    final hadConversation =
        _state.messages.isNotEmpty || _state.projectionEvents.isNotEmpty;
    final batch = hadConversation
        ? _projectIncrementalRemoteBatch(
            incomingEvents: events,
            incomingTimeline: timeline,
            removeMessageIds: removeMessageIds,
            replaceTimelineBoundary: replaceTimelineBoundary,
          )
        : _projectMergedBatch(
            session: session,
            incomingEvents: events,
            incomingTimeline: timeline,
            pendingScheduleDrafts: pendingScheduleDrafts,
            replaceTimelineBoundary: replaceTimelineBoundary,
          );
    final incomingCursor = nextEventsBefore?.trim();
    final keepCurrentBoundary =
        !replaceHistoryBoundary &&
        hadConversation &&
        _state.nextEventsBefore?.trim().isNotEmpty == true;
    final effectiveCursor = keepCurrentBoundary
        ? _state.nextEventsBefore
        : incomingCursor;
    final effectiveHasMore = keepCurrentBoundary
        ? _state.hasMoreOlderEvents
        : hasMoreOlderEvents;
    final canLoadOlder =
        effectiveHasMore && effectiveCursor?.trim().isNotEmpty == true;
    final files = _mergeFiles(
      timeline: batch.timeline,
      incomingCounts: turnFileCounts,
      incomingChanges: turnFileChanges,
    );
    final messages = hadConversation || removeMessageIds.isEmpty
        ? batch.messages
        : List<ChatMessageModel>.unmodifiable(
            batch.messages.where(
              (message) => !removeMessageIds.contains(message.id),
            ),
          );
    // 服务端尾部水位可能包含被 UI 过滤的内部事件，保留它用于热快照观测；
    // 最近两页校准不再以此水位自动回填历史。
    final nextLatestEventCursor = advanceLatestEventCursor
        ? _advanceLatestCursorCandidate(
            _advanceLatestCursor(_state.latestEventCursor, events),
            latestEventCursor,
          )
        : _state.latestEventCursor;
    _state = SessionConversationStoreState(
      messages: messages,
      projectionEvents: batch.events.events,
      estimatedProjectionBytes: batch.events.bytes,
      timeline: _timelineWithFiles(batch.timeline, files),
      hasMoreOlderEvents: canLoadOlder,
      nextEventsBefore: canLoadOlder ? effectiveCursor?.trim() : null,
      loadingOlder: _state.loadingOlder,
      hasLoadedOlder: _state.hasLoadedOlder,
      olderError: _state.olderError,
      turnFileCounts: files.counts,
      turnFileChanges: files.changes,
      latestEventCursor: nextLatestEventCursor,
      revision: _state.revision + 1,
      requestGeneration: generation,
    );
    return true;
  }

  bool prependOlderBatch({
    required int generation,
    required RemoteSessionModel session,
    required List<GatewayEvent> events,
    required AgentTimelinePage timeline,
    required bool hasMoreOlderEvents,
    String? nextEventsBefore,
    bool updateEventCursor = true,
    bool updateTimelineCursor = true,
    bool keepLoading = false,
    String? error,
    List<ScheduleDraftModel> pendingScheduleDrafts = const [],
    Map<String, int> turnFileCounts = const {},
    Map<String, SessionTurnFileChangesModel> turnFileChanges = const {},
  }) {
    if (!isCurrentOlderRequest(generation)) {
      return false;
    }
    events = events
        .where(
          (event) => isSessionConversationEvent(event, sessionId: session.id),
        )
        .toList(growable: false);
    final mergedRawEvents = mergeOlderSessionEventWindow(
      currentEvents: _state.projectionEvents,
      olderEvents: events,
    ).events;
    final projectionEvents = _measureNormalizedProjectionEvents(
      mergedRawEvents,
    );
    final incomingMessages = _messageMapper.applyEvents(
      currentMessages: const [],
      events: _orderedEvents(events),
    );
    var messages = _mergeMessages(_state.messages, incomingMessages);
    final mergedTimeline = updateTimelineCursor
        ? AgentTimelineWindow.prependOlderPage(
            _state.timeline,
            timeline,
            maxItems: maxTimelineItems,
            maxBytes: maxTimelineBytes,
          )
        : _state.timeline;
    if (updateTimelineCursor && mergedTimeline.items.isNotEmpty) {
      messages = _timelineMessageMapper.mergeTimelineItems(
        messages,
        mergedTimeline.items,
      );
    }
    messages = _normalizeMessages(messages, mergedTimeline);
    final normalizedCursor = nextEventsBefore?.trim();
    final cursorAdvanced = updateEventCursor
        ? _isCursorStrictlyOlder(
            current: _state.nextEventsBefore,
            next: normalizedCursor,
          )
        : true;
    final canLoadOlder = updateEventCursor
        ? hasMoreOlderEvents &&
              normalizedCursor?.isNotEmpty == true &&
              cursorAdvanced
        : _state.hasMoreOlderEvents;
    final effectiveCursor = updateEventCursor
        ? (canLoadOlder ? normalizedCursor : null)
        : _state.nextEventsBefore;
    final files = _mergeFiles(
      timeline: mergedTimeline,
      incomingCounts: turnFileCounts,
      incomingChanges: turnFileChanges,
    );
    _state = SessionConversationStoreState(
      messages: List.unmodifiable(messages),
      projectionEvents: projectionEvents.events,
      estimatedProjectionBytes: projectionEvents.bytes,
      timeline: _timelineWithFiles(mergedTimeline, files),
      hasMoreOlderEvents: canLoadOlder,
      nextEventsBefore: effectiveCursor,
      loadingOlder: keepLoading,
      hasLoadedOlder: true,
      olderError: error,
      turnFileCounts: files.counts,
      turnFileChanges: files.changes,
      latestEventCursor: _state.latestEventCursor,
      revision: _state.revision + 1,
      requestGeneration: _state.requestGeneration,
    );
    return true;
  }

  bool finishOlderRequest(int generation) {
    if (!isCurrentOlderRequest(generation)) {
      return false;
    }
    _state = _stateWith(
      loadingOlder: false,
      hasLoadedOlder: true,
      revision: _state.revision + 1,
    );
    return true;
  }

  bool failOlderRequest(int generation, String error) {
    if (!isCurrentOlderRequest(generation)) {
      return false;
    }
    _state = _stateWith(
      loadingOlder: false,
      hasLoadedOlder: true,
      olderError: error,
      revision: _state.revision + 1,
    );
    return true;
  }

  bool applyLiveBatch({
    required RemoteSessionModel session,
    List<GatewayEvent> events = const [],
    AgentTimelinePage timeline = AgentTimelinePage.empty,
    Set<String> removeMessageIds = const {},
    Map<String, int> turnFileCounts = const {},
    Map<String, SessionTurnFileChangesModel> turnFileChanges = const {},
  }) {
    events = events
        .where(
          (event) => isSessionConversationEvent(event, sessionId: session.id),
        )
        .toList(growable: false);
    if (events.isEmpty &&
        timeline.items.isEmpty &&
        removeMessageIds.isEmpty &&
        turnFileCounts.isEmpty &&
        turnFileChanges.isEmpty) {
      return false;
    }

    final orderedAppend = isSessionEventBatchAfterWindow(
      _state.projectionEvents,
      events,
    );
    final mergedRawEvents = mergeLiveSessionEventWindow(
      currentEvents: _state.projectionEvents,
      incomingEvents: events,
    ).events;
    final projectionEvents = _measureNormalizedProjectionEvents(
      mergedRawEvents,
    );
    // 权威事件必须在乐观占位移除后的消息集合上投影。否则同文本用户插话会先被
    // 去重逻辑判为已存在，随后占位又被删除，最终两条消息都无法保留。
    final baseMessages = removeMessageIds.isEmpty
        ? _state.messages
        : _state.messages
              .where((message) => !removeMessageIds.contains(message.id))
              .toList(growable: false);
    var messages = _messageMapper.applyEvents(
      currentMessages: baseMessages,
      events: _orderedEvents(
        // 有序追加免扫旧历史，仍保留本批内部的重复 delta 检测。
        filterReplayedSessionDeltas(
          orderedAppend ? const [] : _state.projectionEvents,
          events,
        ),
      ),
    );
    final mergedTimeline = AgentTimelineWindow.mergeLivePage(
      _state.timeline,
      timeline,
      maxItems: maxTimelineItems,
      maxBytes: maxTimelineBytes,
    );
    if (timeline.items.isNotEmpty) {
      messages = _timelineMessageMapper.mergeTimelineItems(
        messages,
        _timelineUpdatesForProjection(timeline.items, mergedTimeline),
      );
    }
    messages = _normalizeMessages(messages, mergedTimeline);
    final files = _mergeFiles(
      timeline: mergedTimeline,
      incomingCounts: turnFileCounts,
      incomingChanges: turnFileChanges,
    );
    _state = SessionConversationStoreState(
      messages: List.unmodifiable(messages),
      projectionEvents: projectionEvents.events,
      estimatedProjectionBytes: projectionEvents.bytes,
      timeline: _timelineWithFiles(mergedTimeline, files),
      hasMoreOlderEvents: _state.hasMoreOlderEvents,
      nextEventsBefore: _state.nextEventsBefore,
      loadingOlder: _state.loadingOlder,
      hasLoadedOlder: _state.hasLoadedOlder,
      olderError: _state.olderError,
      turnFileCounts: files.counts,
      turnFileChanges: files.changes,
      // 仅作为已观测尾部时间；最近校准不再维护完整离线区间。
      latestEventCursor: _state.latestEventCursor,
      revision: _state.revision + 1,
      requestGeneration: _state.requestGeneration,
    );
    return true;
  }

  void appendOptimisticMessage(ChatMessageModel message) {
    appendOptimisticMessages([message]);
  }

  void appendOptimisticMessages(Iterable<ChatMessageModel> messages) {
    final incoming = messages.toList(growable: false);
    if (incoming.isEmpty) {
      return;
    }
    final merged = _mergeMessages(_state.messages, incoming);
    _state = _stateWith(
      messages: List.unmodifiable(_ensureMessagesOrdered(merged)),
      revision: _state.revision + 1,
    );
  }

  void removeOptimisticMessage(String messageId) {
    final messages = _state.messages
        .where((message) => message.id != messageId)
        .toList(growable: false);
    if (messages.length == _state.messages.length) {
      return;
    }
    _state = _stateWith(
      messages: List.unmodifiable(messages),
      revision: _state.revision + 1,
    );
  }

  void removeMessagesWhere(bool Function(ChatMessageModel message) predicate) {
    final messages = _state.messages
        .where((message) => !predicate(message))
        .toList(growable: false);
    if (messages.length == _state.messages.length) {
      return;
    }
    _state = _stateWith(
      messages: List.unmodifiable(messages),
      revision: _state.revision + 1,
    );
  }

  /// 会话状态或待确认日程变化时，仅重新投影受上下文影响的消息。
  ///
  /// `pendingScheduleDrafts == null` 表示本次没有拿到权威草稿列表；空列表则表示
  /// 服务端确认当前没有待处理草稿，必须移除旧的待处理卡片。
  void updateSessionContext({
    required RemoteSessionModel session,
    List<ScheduleDraftModel>? pendingScheduleDrafts,
  }) => _updateSessionContext(
    session: session,
    pendingScheduleDrafts: pendingScheduleDrafts,
  );

  /// 图片写入本地缓存后去掉消息中的 Base64，避免热缓存重复占用大块内存。
  bool markGeneratedImageCached(String sha256) =>
      _markGeneratedImageCached(sha256);
}
