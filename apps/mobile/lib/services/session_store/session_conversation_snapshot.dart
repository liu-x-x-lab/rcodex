part of '../session_conversation_store.dart';

bool _isTransientSubmissionMessage(ChatMessageModel message) {
  return !message.isComplete &&
      (message.id.startsWith('pending-user-') ||
          message.id.startsWith('pending-working-'));
}

extension _SnapshotActions on SessionConversationStore {
  SessionConversationStoreSnapshot _snapshotForCache() {
    return SessionConversationStoreSnapshot(
      // 提交占位只属于当前页面；缓存不能保存失去请求 ID/水位的“生成中”消息。
      messages: List.unmodifiable(
        _state.messages.where(
          (message) => !_isTransientSubmissionMessage(message),
        ),
      ),
      projectionEvents: _state.projectionEvents,
      timeline: _state.timeline,
      hasMoreOlderEvents: _state.hasMoreOlderEvents,
      hasLoadedOlder: _state.hasLoadedOlder,
      nextEventsBefore: _state.nextEventsBefore,
      turnFileCounts: _state.turnFileCounts,
      turnFileChanges: _state.turnFileChanges,
      latestEventCursor: _state.latestEventCursor,
      hasConfirmedEventCursor: true,
    );
  }

  void _restoreSnapshot(SessionConversationStoreSnapshot snapshot) {
    final projectionEvents = _normalizeProjectionEvents(
      snapshot.projectionEvents,
    );
    final boundedTimeline = AgentTimelineWindow.mergeLatestPage(
      AgentTimelinePage.empty,
      snapshot.timeline,
      maxItems: maxTimelineItems,
      maxBytes: maxTimelineBytes,
    );
    final normalizedCursor = snapshot.nextEventsBefore?.trim();
    final canLoadOlder =
        snapshot.hasMoreOlderEvents && normalizedCursor?.isNotEmpty == true;
    // 旧缓存曾把图片并入回答；用缓存自带事件恢复原生成位置，不增加网络读取。
    final restoredMessages = _messageMapper.applyEvents(
      currentMessages: snapshot.messages
          .where((message) => !_isTransientSubmissionMessage(message))
          .toList(growable: false),
      events: projectionEvents.events.where(
        (event) => event.type == 'session-generated-image',
      ),
    );
    _state = SessionConversationStoreState(
      // 同时兼容旧版本已经写入的占位；权威消息和助手流式正文不受影响。
      messages: List.unmodifiable(
        _normalizeMessages(restoredMessages, boundedTimeline),
      ),
      projectionEvents: projectionEvents.events,
      estimatedProjectionBytes: projectionEvents.bytes,
      timeline: boundedTimeline,
      hasMoreOlderEvents: canLoadOlder,
      nextEventsBefore: canLoadOlder ? normalizedCursor : null,
      loadingOlder: false,
      hasLoadedOlder: snapshot.hasLoadedOlder,
      olderError: null,
      turnFileCounts: Map.unmodifiable(snapshot.turnFileCounts),
      turnFileChanges: Map.unmodifiable(snapshot.turnFileChanges),
      latestEventCursor: snapshot.hasConfirmedEventCursor
          ? snapshot.latestEventCursor
          : conservativeSessionEventCursor(projectionEvents.events),
      revision: _state.revision + 1,
      requestGeneration: _state.requestGeneration,
    );
  }

  SessionConversationStoreState _stateWith({
    List<ChatMessageModel>? messages,
    List<GatewayEvent>? projectionEvents,
    int? estimatedProjectionBytes,
    AgentTimelinePage? timeline,
    bool? hasMoreOlderEvents,
    String? nextEventsBefore,
    bool clearNextEventsBefore = false,
    bool? loadingOlder,
    bool? hasLoadedOlder,
    String? olderError,
    bool clearOlderError = false,
    Map<String, int>? turnFileCounts,
    Map<String, SessionTurnFileChangesModel>? turnFileChanges,
    String? latestEventCursor,
    int? revision,
    int? requestGeneration,
  }) {
    return SessionConversationStoreState(
      messages: messages ?? _state.messages,
      projectionEvents: projectionEvents ?? _state.projectionEvents,
      estimatedProjectionBytes:
          estimatedProjectionBytes ?? _state.estimatedProjectionBytes,
      timeline: timeline ?? _state.timeline,
      hasMoreOlderEvents: hasMoreOlderEvents ?? _state.hasMoreOlderEvents,
      nextEventsBefore: clearNextEventsBefore
          ? null
          : nextEventsBefore ?? _state.nextEventsBefore,
      loadingOlder: loadingOlder ?? _state.loadingOlder,
      hasLoadedOlder: hasLoadedOlder ?? _state.hasLoadedOlder,
      olderError: clearOlderError ? null : olderError ?? _state.olderError,
      turnFileCounts: turnFileCounts ?? _state.turnFileCounts,
      turnFileChanges: turnFileChanges ?? _state.turnFileChanges,
      latestEventCursor: latestEventCursor ?? _state.latestEventCursor,
      revision: revision ?? _state.revision,
      requestGeneration: requestGeneration ?? _state.requestGeneration,
    );
  }
}
