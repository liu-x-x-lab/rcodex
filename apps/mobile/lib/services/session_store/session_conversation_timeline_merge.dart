part of '../session_conversation_store.dart';

extension _TimelineProjection on SessionConversationStore {
  AgentTimelinePage _mergeRemoteTimeline(
    AgentTimelinePage incoming, {
    bool replaceBoundary = false,
  }) {
    // 最近两页逐页更新边界；已主动加载历史时沿用更早游标。
    // Events 的空 Timeline 占位不能覆盖另一条读取链刚提交的游标。
    if (replaceBoundary ||
        (_state.timeline.items.isEmpty && _state.timeline.nextCursor == null)) {
      return AgentTimelineWindow.mergeLatestPage(
        _state.timeline,
        incoming,
        maxItems: maxTimelineItems,
        maxBytes: maxTimelineBytes,
      );
    }
    final merged = AgentTimelineWindow.mergeLivePage(
      _state.timeline,
      incoming,
      maxItems: maxTimelineItems,
      maxBytes: maxTimelineBytes,
    );
    return AgentTimelinePage(
      items: merged.items,
      hasMore: _state.timeline.hasMore,
      nextCursor: _state.timeline.nextCursor,
      snapshotSequence: incoming.snapshotSequence > 0
          ? incoming.snapshotSequence
          : _state.timeline.snapshotSequence,
      latestSequence: merged.latestSequence,
      turnFileCounts: merged.turnFileCounts,
      turnFileChanges: merged.turnFileChanges,
    );
  }

  List<AgentTimelineItem> _timelineUpdatesForProjection(
    List<AgentTimelineItem> incoming,
    AgentTimelinePage merged,
  ) {
    // 消息必须投影 sequence 校验后的结构，不能绕过窗口保护直接使用迟到快照。
    // 索引只覆盖默认至多 2000 个 Timeline 条目，本批物化量不随完整历史增长。
    final byId = {for (final item in merged.items) item.itemId: item};
    return incoming
        .map((item) => byId[item.itemId] ?? item)
        .toList(growable: false);
  }

  List<ChatMessageModel> _normalizeMessages(
    List<ChatMessageModel> messages,
    AgentTimelinePage timeline,
  ) {
    final unique = _timelineMessageMapper.removeLegacyAssistantDuplicates(
      messages,
      timeline.items,
    );
    return _ensureMessagesOrdered(normalizeGeneratedImageMessages(unique));
  }

  List<ChatMessageModel> _ensureMessagesOrdered(
    List<ChatMessageModel> messages,
  ) {
    for (var index = 1; index < messages.length; index += 1) {
      if (_compareMessages(messages[index - 1], messages[index]) > 0) {
        return [...messages]..sort(_compareMessages);
      }
    }
    return messages;
  }

  List<ChatMessageModel> _mergeMessages(
    List<ChatMessageModel> current,
    List<ChatMessageModel> incoming,
  ) {
    final byId = <String, ChatMessageModel>{
      for (final message in current) message.id: message,
    };
    for (final message in incoming) {
      final previous = byId[message.id];
      final currentRequest = previous?.inputRequest;
      if (currentRequest != null) {
        final nextRequest = message.inputRequest;
        // 旧分页或缺字段 Timeline 不能把问答卡降级为正文、回退为待回答。
        if (nextRequest == null ||
            identical(currentRequest.latest(nextRequest), currentRequest)) {
          continue;
        }
      }
      if (previous != null && previous.isPlan && message.isPlan) {
        byId[message.id] = mergeInlinePlanMessage(previous, message);
        continue;
      }
      byId[message.id] = message;
    }
    return byId.values.toList(growable: false)..sort(_compareMessages);
  }

  _RetainedFiles _mergeFiles({
    required AgentTimelinePage timeline,
    required Map<String, int> incomingCounts,
    required Map<String, SessionTurnFileChangesModel> incomingChanges,
  }) {
    final counts = <String, int>{
      ..._state.turnFileCounts,
      ...timeline.turnFileCounts,
      ...incomingCounts,
    };
    final changes = <String, SessionTurnFileChangesModel>{
      ..._state.turnFileChanges,
      ...timeline.turnFileChanges,
      ...incomingChanges,
    };
    return _RetainedFiles(Map.unmodifiable(counts), Map.unmodifiable(changes));
  }

  AgentTimelinePage _timelineWithFiles(
    AgentTimelinePage page,
    _RetainedFiles files,
  ) {
    return AgentTimelinePage(
      items: page.items,
      hasMore: page.hasMore,
      nextCursor: page.nextCursor,
      snapshotSequence: page.snapshotSequence,
      latestSequence: page.latestSequence,
      turnFileCounts: files.counts,
      turnFileChanges: files.changes,
    );
  }
}

class _RetainedFiles {
  const _RetainedFiles(this.counts, this.changes);

  final Map<String, int> counts;
  final Map<String, SessionTurnFileChangesModel> changes;
}

int _compareMessages(ChatMessageModel left, ChatMessageModel right) {
  final leftTime = DateTime.tryParse(left.timestamp)?.microsecondsSinceEpoch;
  final rightTime = DateTime.tryParse(right.timestamp)?.microsecondsSinceEpoch;
  final timestamp = (leftTime ?? 0x7fffffffffffffff).compareTo(
    rightTime ?? 0x7fffffffffffffff,
  );
  if (timestamp != 0) {
    return timestamp;
  }
  if (left.isUser != right.isUser) {
    return left.isUser ? -1 : 1;
  }
  return left.id.compareTo(right.id);
}
