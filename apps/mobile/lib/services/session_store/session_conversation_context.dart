part of '../session_conversation_store.dart';

extension _ContextActions on SessionConversationStore {
  void _updateSessionContext({
    required RemoteSessionModel session,
    List<ScheduleDraftModel>? pendingScheduleDrafts,
  }) {
    // 用结构化深比较代替 jsonEncode 字符串比较，避免每次上下文更新都编码整份会话。
    final sessionKey = session.toJson();
    final List<Object?>? draftsKey = pendingScheduleDrafts
        ?.map(_scheduleDraftContextValue)
        .toList(growable: false);
    if (jsonValueEquals(_lastContextSessionKey, sessionKey) &&
        jsonValueEquals(_lastContextDraftsKey, draftsKey) &&
        identical(_lastContextProjectionEvents, _state.projectionEvents) &&
        identical(_lastContextTimeline, _state.timeline)) {
      return;
    }

    var projected = _messageMapper.buildMessages(
      session: session,
      events: _state.projectionEvents,
      pendingScheduleDrafts: pendingScheduleDrafts ?? const [],
    );
    if (_state.timeline.items.isNotEmpty) {
      projected = _timelineMessageMapper.mergeTimelineItems(
        projected,
        _state.timeline.items,
      );
    }

    var retained = _state.messages;
    if (pendingScheduleDrafts != null) {
      final pendingIds = pendingScheduleDrafts
          .where((draft) => draft.isPending && draft.id.isNotEmpty)
          .map((draft) => 'schedule-draft-${draft.id}')
          .toSet();
      retained = retained
          .where(
            (message) =>
                !message.isScheduleDraft ||
                !(message.scheduleDraft?.isPending ?? false) ||
                pendingIds.contains(message.id),
          )
          .toList(growable: false);
      projected = projected
          .where(
            (message) =>
                !message.isScheduleDraft ||
                !(message.scheduleDraft?.isPending ?? false) ||
                pendingIds.contains(message.id),
          )
          .toList(growable: false);
    }

    final messages = _normalizeMessages(
      _mergeMessages(retained, projected),
      _state.timeline,
    );
    _state = _stateWith(
      messages: List.unmodifiable(messages),
      revision: _state.revision + 1,
    );
    // 只缓存轻量上下文指纹和当前投影对象身份；Events/Timeline 一旦换批，
    // identity 会自然失效，不需要扫描整段历史判断是否应重新投影。
    _lastContextSessionKey = sessionKey;
    _lastContextDraftsKey = draftsKey;
    _lastContextProjectionEvents = _state.projectionEvents;
    _lastContextTimeline = _state.timeline;
  }

  /// 图片写入本地缓存后去掉消息中的 Base64，避免热缓存重复占用大块内存。
  bool _markGeneratedImageCached(String sha256) {
    final normalizedSha = sha256.trim();
    if (normalizedSha.isEmpty) {
      return false;
    }
    final projected = _withoutCachedImageData(_state, normalizedSha);
    if (projected == null) return false;
    final (messages, projectionEvents, eventsChanged) = projected;
    final normalizedEvents = eventsChanged
        ? _measureNormalizedProjectionEvents(projectionEvents)
        : _ProjectionEvents(
            _state.projectionEvents,
            _state.estimatedProjectionBytes,
          );
    _state = _stateWith(
      messages: List.unmodifiable(messages),
      projectionEvents: normalizedEvents.events,
      estimatedProjectionBytes: normalizedEvents.bytes,
      revision: _state.revision + 1,
    );
    return true;
  }
}

Map<String, Object?> _scheduleDraftContextValue(ScheduleDraftModel draft) {
  return {
    'id': draft.id,
    'operation': draft.operation,
    'sourceSessionId': draft.sourceSessionId,
    'status': draft.status,
    'createdAt': draft.createdAt,
    'expiresAt': draft.expiresAt,
    'confirmationToken': draft.confirmationToken,
    'scheduleId': draft.scheduleId,
    'runId': draft.runId,
    'expectedVersion': draft.expectedVersion,
    'confirmedAt': draft.confirmedAt,
    'cancelledAt': draft.cancelledAt,
    'input': draft.input?.toJson(),
  };
}

// 仅投影新内容；没有匹配项时保留原快照与修订号。
(List<ChatMessageModel>, List<GatewayEvent>, bool)? _withoutCachedImageData(
  SessionConversationStoreState state,
  String normalizedSha,
) {
  var messagesChanged = false;
  final messages = state.messages
      .map((message) {
        var messageChanged = false;
        final images = message.generatedImages
            .map((image) {
              if (image.sha256 == normalizedSha && image.base64 != null) {
                messagesChanged = true;
                messageChanged = true;
                return image.withoutBase64();
              }
              return image;
            })
            .toList(growable: false);
        return messageChanged
            ? message.copyWith(generatedImages: images)
            : message;
      })
      .toList(growable: false);
  var eventsChanged = false;
  final projectionEvents = state.projectionEvents
      .map((event) {
        if (event.type != 'session-generated-image' ||
            event.payload?['sha256']?.toString() != normalizedSha ||
            event.payload?['base64'] == null) {
          return event;
        }
        eventsChanged = true;
        final payload = Map<String, dynamic>.from(event.payload!)
          ..remove('base64');
        return GatewayEvent(
          type: event.type,
          timestamp: event.timestamp,
          sessionId: event.sessionId,
          payload: payload,
        );
      })
      .toList(growable: false);
  if (!messagesChanged && !eventsChanged) {
    return null;
  }
  return (messages, projectionEvents, eventsChanged);
}
