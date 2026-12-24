part of '../session_conversation_store.dart';

extension _EventProjection on SessionConversationStore {
  _ProjectedBatch _projectIncrementalRemoteBatch({
    required List<GatewayEvent> incomingEvents,
    required AgentTimelinePage incomingTimeline,
    required Set<String> removeMessageIds,
    required bool replaceTimelineBoundary,
  }) {
    final mergedRawEvents = mergeOlderSessionEventWindow(
      currentEvents: _state.projectionEvents,
      olderEvents: incomingEvents,
    ).events;
    final projectionEvents = _measureNormalizedProjectionEvents(
      mergedRawEvents,
    );
    // 远端校准只消费本批新增/更新事件，保留未变化的历史消息对象，
    // 避免完整 Events 重投影；乐观占位先移除，再接收权威用户消息。
    final baseMessages = removeMessageIds.isEmpty
        ? _state.messages
        : _state.messages
              .where((message) => !removeMessageIds.contains(message.id))
              .toList(growable: false);
    var messages = _messageMapper.applyEvents(
      currentMessages: baseMessages,
      events: _orderedEvents(
        filterReplayedSessionDeltas(_state.projectionEvents, incomingEvents),
      ),
    );
    final timeline = _mergeRemoteTimeline(
      incomingTimeline,
      replaceBoundary: replaceTimelineBoundary,
    );
    if (incomingTimeline.items.isNotEmpty) {
      messages = _timelineMessageMapper.mergeTimelineItems(
        messages,
        _timelineUpdatesForProjection(incomingTimeline.items, timeline),
      );
    }
    return _ProjectedBatch(
      messages: List.unmodifiable(_normalizeMessages(messages, timeline)),
      events: projectionEvents,
      timeline: timeline,
    );
  }

  _ProjectedBatch _projectMergedBatch({
    required RemoteSessionModel session,
    required List<GatewayEvent> incomingEvents,
    required AgentTimelinePage incomingTimeline,
    required List<ScheduleDraftModel> pendingScheduleDrafts,
    bool replaceTimelineBoundary = false,
  }) {
    final mergedRawEvents = mergeOlderSessionEventWindow(
      currentEvents: _state.projectionEvents,
      olderEvents: incomingEvents,
    ).events;
    var projectedMessages = _messageMapper.buildMessages(
      session: session,
      events: mergedRawEvents,
      pendingScheduleDrafts: pendingScheduleDrafts,
    );
    final timeline = _mergeRemoteTimeline(
      incomingTimeline,
      replaceBoundary: replaceTimelineBoundary,
    );
    if (timeline.items.isNotEmpty) {
      projectedMessages = _timelineMessageMapper.mergeTimelineItems(
        projectedMessages,
        timeline.items,
      );
    }
    final messages = _normalizeMessages(
      _mergeMessages(_state.messages, projectedMessages),
      timeline,
    );
    final projectionEvents = _measureNormalizedProjectionEvents(
      mergedRawEvents,
    );
    return _ProjectedBatch(
      messages: List.unmodifiable(messages),
      events: projectionEvents,
      timeline: timeline,
    );
  }

  _ProjectionEvents _normalizeProjectionEvents(List<GatewayEvent> events) {
    final compacted = compactHistoricalSessionEvents(
      _orderedEvents(events.where(isSessionConversationEvent)),
    );
    return _measureNormalizedProjectionEvents(compacted);
  }

  _ProjectionEvents _measureNormalizedProjectionEvents(
    List<GatewayEvent> events,
  ) {
    // Store 不再裁剪历史。已存在 Event 的估算结果缓存在对象上，实时批次只需
    // 线性汇总整数，避免每次都对完整历史重复 JSON 编码。
    final bytes = events.fold<int>(
      0,
      (sum, event) => sum + _estimatedProjectionEventBytes(event),
    );
    return _ProjectionEvents(List.unmodifiable(events), bytes);
  }

  int _estimatedProjectionEventBytes(GatewayEvent event) {
    return _eventByteEstimates[event] ??= estimateSessionEventBytes(event);
  }
}

class _ProjectedBatch {
  const _ProjectedBatch({
    required this.messages,
    required this.events,
    required this.timeline,
  });

  final List<ChatMessageModel> messages;
  final _ProjectionEvents events;
  final AgentTimelinePage timeline;
}

class _ProjectionEvents {
  const _ProjectionEvents(this.events, this.bytes);

  final List<GatewayEvent> events;
  final int bytes;
}

List<GatewayEvent> _orderedEvents(Iterable<GatewayEvent> events) {
  final indexed = events.indexed
      .map(
        (entry) => (
          index: entry.$1,
          event: entry.$2,
          timestamp: DateTime.tryParse(
            entry.$2.timestamp,
          )?.microsecondsSinceEpoch,
        ),
      )
      .toList(growable: false);
  indexed.sort((left, right) {
    final timestamp = (left.timestamp ?? 0x7fffffffffffffff).compareTo(
      right.timestamp ?? 0x7fffffffffffffff,
    );
    return timestamp != 0 ? timestamp : left.index.compareTo(right.index);
  });
  return indexed.map((entry) => entry.event).toList(growable: false);
}

String? _advanceLatestCursor(String? current, Iterable<GatewayEvent> incoming) {
  var latest = current;
  var latestTime = DateTime.tryParse(current ?? '');
  for (final event in incoming) {
    if (!isSessionConversationEvent(event)) {
      continue;
    }
    final eventTime = DateTime.tryParse(event.timestamp);
    if (eventTime == null) {
      continue;
    }
    if (latestTime == null || eventTime.isAfter(latestTime)) {
      latest = event.timestamp;
      latestTime = eventTime;
    }
  }
  return latest;
}

String? _advanceLatestCursorCandidate(String? current, String? candidate) {
  final normalizedCandidate = candidate?.trim();
  if (normalizedCandidate == null || normalizedCandidate.isEmpty) {
    return current;
  }
  final candidateTime = DateTime.tryParse(normalizedCandidate);
  if (candidateTime == null) {
    return current;
  }
  final currentTime = DateTime.tryParse(current ?? '');
  if (currentTime == null || candidateTime.isAfter(currentTime)) {
    return normalizedCandidate;
  }
  return current;
}

bool _isCursorStrictlyOlder({required String? current, required String? next}) {
  final normalizedNext = next?.trim();
  if (normalizedNext == null || normalizedNext.isEmpty) {
    return false;
  }
  final normalizedCurrent = current?.trim();
  if (normalizedCurrent == null || normalizedCurrent.isEmpty) {
    return true;
  }
  final currentTime = DateTime.tryParse(normalizedCurrent);
  final nextTime = DateTime.tryParse(normalizedNext);
  if (currentTime != null && nextTime != null) {
    return nextTime.isBefore(currentTime);
  }
  return normalizedNext != normalizedCurrent;
}
