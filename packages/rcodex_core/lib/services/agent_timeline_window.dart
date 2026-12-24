import 'dart:convert';

import 'package:rcodex_protocol/models/agent_timeline_item.dart';

/// 管理移动端会话详情中的 Agent Timeline 有界窗口。
///
/// HTTP 最新页、WebSocket 增量和历史页使用不同的元数据语义，因此在这里
/// 统一处理 itemId 去重、sequence 防回退和条数裁剪，避免页面层重复实现。
class AgentTimelineWindow {
  AgentTimelineWindow._();

  static const int maxItems = 2000;
  static const int maxBytes = 8 * 1024 * 1024;

  /// 合并 HTTP 最新页。保留请求期间由 WebSocket 收到的更新，并采用最新页游标。
  static AgentTimelinePage mergeLatestPage(
    AgentTimelinePage current,
    AgentTimelinePage latest, {
    int maxItems = maxItems,
    int maxBytes = maxBytes,
  }) {
    return _merge(
      current: current,
      incoming: latest,
      hasMore: latest.hasMore,
      nextCursor: latest.nextCursor,
      snapshotSequence: latest.snapshotSequence,
      keepOlder: false,
      maxItems: maxItems,
      maxBytes: maxBytes,
    );
  }

  /// 合并 WebSocket 实时增量。实时包不携带历史游标，沿用当前分页边界。
  static AgentTimelinePage mergeLivePage(
    AgentTimelinePage current,
    AgentTimelinePage incoming, {
    int maxItems = maxItems,
    int maxBytes = maxBytes,
  }) {
    return _merge(
      current: current,
      incoming: incoming,
      hasMore: current.hasMore,
      nextCursor: current.nextCursor,
      snapshotSequence: current.snapshotSequence,
      keepOlder: false,
      maxItems: maxItems,
      maxBytes: maxBytes,
    );
  }

  /// 前插历史页时保留旧侧窗口，避免用户刚加载的内容立刻被条数上限淘汰。
  static AgentTimelinePage prependOlderPage(
    AgentTimelinePage current,
    AgentTimelinePage older, {
    int maxItems = maxItems,
    int maxBytes = maxBytes,
  }) {
    return _merge(
      current: current,
      incoming: older,
      hasMore: older.hasMore,
      nextCursor: older.nextCursor,
      snapshotSequence: older.snapshotSequence > 0
          ? older.snapshotSequence
          : current.snapshotSequence,
      keepOlder: true,
      maxItems: maxItems,
      maxBytes: maxBytes,
    );
  }

  /// 判断实时包是否跳过了当前已确认 sequence。
  ///
  /// 一个推送可以包含多条连续更新，所以不能只比较首尾差值；必须确认区间内
  /// 每个 sequence 都由本次 items 覆盖。没有 HTTP 基线时不贸然判定缺口。
  static bool hasSequenceGap(
    AgentTimelinePage current,
    AgentTimelinePage incoming,
  ) {
    final currentSequence = _pageLatestSequence(current);
    final incomingSequence = _pageLatestSequence(incoming);
    if (currentSequence <= 0 || incomingSequence <= currentSequence) {
      return false;
    }
    final sequences = incoming.items
        .map((item) => item.lastSequence)
        .where(
          (sequence) =>
              sequence > currentSequence && sequence <= incomingSequence,
        )
        .toSet();
    final expectedCount = incomingSequence - currentSequence;
    if (sequences.length < expectedCount) {
      return true;
    }
    for (
      var sequence = currentSequence + 1;
      sequence <= incomingSequence;
      sequence++
    ) {
      if (!sequences.contains(sequence)) {
        return true;
      }
    }
    return false;
  }

  static AgentTimelinePage _merge({
    required AgentTimelinePage current,
    required AgentTimelinePage incoming,
    required bool hasMore,
    required String? nextCursor,
    required int snapshotSequence,
    required bool keepOlder,
    required int maxItems,
    required int maxBytes,
  }) {
    final byId = <String, AgentTimelineItem>{
      for (final item in current.items) item.itemId: item,
    };
    for (final item in incoming.items) {
      final existing = byId[item.itemId];
      if (existing == null || item.lastSequence >= existing.lastSequence) {
        byId[item.itemId] = item;
      }
    }
    var items = byId.values.toList(growable: false)
      ..sort((left, right) {
        final sequence = left.firstSequence.compareTo(right.firstSequence);
        return sequence != 0 ? sequence : left.itemId.compareTo(right.itemId);
      });
    final normalizedLimit = maxItems < 1 ? 1 : maxItems;
    final normalizedByteLimit = maxBytes < 1 ? 1 : maxBytes;
    final itemBytes = items.map(_estimatedItemBytes).toList(growable: false);
    var retainedBytes = itemBytes.fold<int>(0, (total, size) => total + size);
    var start = 0;
    var end = items.length;
    while (end - start > 1 &&
        (end - start > normalizedLimit ||
            retainedBytes > normalizedByteLimit)) {
      final removedIndex = keepOlder ? end - 1 : start;
      retainedBytes -= itemBytes[removedIndex];
      if (keepOlder) {
        end -= 1;
      } else {
        start += 1;
      }
    }
    if (start > 0 || end < items.length) {
      items = items.sublist(start, end);
    }
    final retainedTurnIds = items
        .map((item) => item.turnId?.trim() ?? '')
        .where((turnId) => turnId.isNotEmpty)
        .toSet();
    // 摘要跟随有界消息窗口裁剪，避免长会话持续累积已经不可见的轮次数据。
    final turnFileCounts = <String, int>{
      ...current.turnFileCounts,
      ...incoming.turnFileCounts,
    }..removeWhere((turnId, _) => !retainedTurnIds.contains(turnId));
    final turnFileChanges = {
      ...current.turnFileChanges,
      ...incoming.turnFileChanges,
    }..removeWhere((turnId, _) => !retainedTurnIds.contains(turnId));
    final normalizedCursor = nextCursor?.trim();
    final canLoadMore = hasMore && normalizedCursor?.isNotEmpty == true;
    return AgentTimelinePage(
      items: items,
      hasMore: canLoadMore,
      nextCursor: canLoadMore ? normalizedCursor : null,
      snapshotSequence: snapshotSequence,
      latestSequence: _max(
        _pageLatestSequence(current),
        _pageLatestSequence(incoming),
      ),
      turnFileCounts: Map.unmodifiable(turnFileCounts),
      turnFileChanges: Map.unmodifiable(turnFileChanges),
    );
  }

  static int _pageLatestSequence(AgentTimelinePage page) {
    var sequence = page.latestSequence;
    for (final item in page.items) {
      if (item.lastSequence > sequence) {
        sequence = item.lastSequence;
      }
    }
    return sequence;
  }

  static int _max(int left, int right) => left > right ? left : right;

  static int _estimatedItemBytes(AgentTimelineItem item) {
    // 与 Console 一致按 UTF-16 上界估算序列化体积；只淘汰完整条目，绝不截断正文。
    final serialized = jsonEncode({
      'itemId': item.itemId,
      'sessionId': item.sessionId,
      'kind': item.kind,
      'createdAt': item.createdAt,
      if (item.turnId != null) 'turnId': item.turnId,
      if (item.text != null) 'text': item.text,
      if (item.status != null) 'status': item.status,
      if (item.name != null) 'name': item.name,
      if (item.message != null) 'message': item.message,
      if (item.summary != null) 'summary': item.summary,
      if (item.trigger != null) 'trigger': item.trigger,
      if (item.error != null) 'error': item.error,
      if (item.permissionDenied != null)
        'permissionDenied': item.permissionDenied,
      if (item.detail != null) 'detail': item.detail,
      if (item.updatedAt != null) 'updatedAt': item.updatedAt,
      'firstSequence': item.firstSequence,
      'lastSequence': item.lastSequence,
    });
    return serialized.length * 2;
  }
}
