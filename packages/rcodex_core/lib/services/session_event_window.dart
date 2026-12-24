import 'package:rcodex_protocol/models/gateway_event.dart';

const int maxSessionEventWindow = 2000;

enum SessionEventWindowRetention { latest, earliest }

class SessionEventWindowMergeResult {
  const SessionEventWindowMergeResult({
    required this.events,
    required this.trimmedOlder,
    required this.trimmedLatest,
  });

  final List<GatewayEvent> events;
  final bool trimmedOlder;
  final bool trimmedLatest;
}

const _compactableHistoricalEventTypes = {
  'item/commandExecution/outputDelta',
  'item/agentMessage/delta',
};

List<GatewayEvent> mergeSessionEventWindow(
  List<GatewayEvent> olderEvents,
  List<GatewayEvent> currentEvents, {
  int maxEvents = maxSessionEventWindow,
  SessionEventWindowRetention retention = SessionEventWindowRetention.latest,
}) {
  final effectiveMax = maxEvents < 1 ? 1 : maxEvents;
  final sorted = _mergeAndSortSessionEvents(olderEvents, currentEvents);
  if (sorted.length <= effectiveMax) {
    return sorted;
  }
  if (retention == SessionEventWindowRetention.earliest) {
    return sorted.sublist(0, effectiveMax);
  }
  return sorted.sublist(sorted.length - effectiveMax);
}

/// 压缩已经落盘的历史增量，避免一条长命令的数千个 delta 占满工作窗口。
///
/// 这里只合并连续、同类型且同 itemId 的事件；实时单条事件仍使用原始追加路径，
/// 因而不会改变用户看到的流式刷新节奏。
List<GatewayEvent> compactHistoricalSessionEvents(List<GatewayEvent> events) {
  if (events.isEmpty) {
    return const [];
  }

  final compacted = <GatewayEvent>[];
  for (var index = 0; index < events.length; index += 1) {
    final event = events[index];
    final eventType = _eventType(event);
    final itemId = _eventItemId(event);
    if (event.type != 'session-output' ||
        !_compactableHistoricalEventTypes.contains(eventType) ||
        itemId.isEmpty) {
      compacted.add(event);
      continue;
    }

    final chunks = <String>[_eventDelta(event)];
    final sourceIdentities = <Object>{...sessionEventSourceIdentities(event)};
    var lastIndex = index;
    while (lastIndex + 1 < events.length) {
      final next = events[lastIndex + 1];
      if (next.type != 'session-output' ||
          _eventType(next) != eventType ||
          _eventItemId(next) != itemId) {
        break;
      }
      chunks.add(_eventDelta(next));
      sourceIdentities.addAll(sessionEventSourceIdentities(next));
      lastIndex += 1;
    }

    if (lastIndex == index) {
      compacted.add(event);
      continue;
    }

    final lastEvent = events[lastIndex];
    final lastPayload = Map<String, dynamic>.from(
      lastEvent.payload ?? const <String, dynamic>{},
    );
    final lastJsonPayload = Map<String, dynamic>.from(
      (lastPayload['jsonPayload'] as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
    final mergedDelta = chunks.join();
    lastPayload['chunk'] = mergedDelta;
    lastPayload['jsonPayload'] = {...lastJsonPayload, 'delta': mergedDelta};
    compacted.add(
      GatewayEvent(
        type: lastEvent.type,
        timestamp: lastEvent.timestamp,
        sessionId: lastEvent.sessionId,
        payload: lastPayload,
        compactedEventIdentities: Set.unmodifiable(sourceIdentities),
      ),
    );
    index = lastIndex;
  }
  return List.unmodifiable(compacted);
}

/// 历史模式保留调用前已经存在的完整工作集，不能为了窗口上限裁掉最新侧。
SessionEventWindowMergeResult mergeOlderSessionEventWindow({
  required List<GatewayEvent> currentEvents,
  required List<GatewayEvent> olderEvents,
}) {
  final merged = compactHistoricalSessionEvents(
    _mergeAndSortSessionEvents(olderEvents, currentEvents),
  );
  return SessionEventWindowMergeResult(
    events: merged,
    trimmedOlder: false,
    trimmedLatest: false,
  );
}

/// 工作集已经排序；严格晚于尾部的原始批次不可能覆盖旧事件身份。
/// 同毫秒、乱序及带来源身份的压缩事件仍走完整合并，保留原来的覆盖规则。
bool isSessionEventBatchAfterWindow(
  List<GatewayEvent> currentEvents,
  List<GatewayEvent> incomingEvents,
) {
  if (currentEvents.isEmpty || incomingEvents.isEmpty) return false;
  final last = DateTime.tryParse(currentEvents.last.timestamp);
  if (last == null) return false;
  return incomingEvents.every((event) {
    final at = DateTime.tryParse(event.timestamp);
    return event.compactedEventIdentities.isEmpty &&
        at != null &&
        at.isAfter(last);
  });
}

SessionEventWindowMergeResult mergeLiveSessionEventWindow({
  required List<GatewayEvent> currentEvents,
  required List<GatewayEvent> incomingEvents,
}) {
  if (incomingEvents.isEmpty) {
    return SessionEventWindowMergeResult(
      events: currentEvents,
      trimmedOlder: false,
      trimmedLatest: false,
    );
  }
  if (!isSessionEventBatchAfterWindow(currentEvents, incomingEvents)) {
    return mergeOlderSessionEventWindow(
      currentEvents: currentEvents,
      olderEvents: incomingEvents,
    );
  }
  // 已压缩的历史只需带上最后一个块，让新 delta 能与它连续拼接。
  final tail = compactHistoricalSessionEvents(
    _mergeAndSortSessionEvents(incomingEvents, [currentEvents.last]),
  );
  return SessionEventWindowMergeResult(
    events: List.unmodifiable([
      ...currentEvents.take(currentEvents.length - 1),
      ...tail,
    ]),
    trimmedOlder: false,
    trimmedLatest: false,
  );
}

/// 最新模式仍使用有界窗口；超限时只裁旧侧，保证最终回答和实时新消息存在。
SessionEventWindowMergeResult mergeLatestSessionEventWindow({
  required List<GatewayEvent> currentEvents,
  required List<GatewayEvent> latestEvents,
  int maxEvents = maxSessionEventWindow,
}) {
  final effectiveMax = maxEvents < 1 ? 1 : maxEvents;
  final merged = compactHistoricalSessionEvents(
    _mergeAndSortSessionEvents(currentEvents, latestEvents),
  );
  final trimmedOlder = merged.length > effectiveMax;
  return SessionEventWindowMergeResult(
    events: trimmedOlder
        ? List.unmodifiable(merged.sublist(merged.length - effectiveMax))
        : merged,
    trimmedOlder: trimmedOlder,
    trimmedLatest: false,
  );
}

List<GatewayEvent> _mergeAndSortSessionEvents(
  List<GatewayEvent> olderEvents,
  List<GatewayEvent> currentEvents,
) {
  // 原始分页会与本地压缩块重叠；压缩块已经包含的原始事件不能再次拼接。
  final coveredIdentities = <Object>{
    for (final event in [...olderEvents, ...currentEvents])
      ...event.compactedEventIdentities,
  };
  final indexByIdentity = <Object, int>{};
  final merged = <GatewayEvent>[];
  for (final event in [...olderEvents, ...currentEvents]) {
    final identity = sessionEventIdentity(event);
    if (event.compactedEventIdentities.isEmpty &&
        coveredIdentities.contains(identity)) {
      continue;
    }
    final existingIndex = indexByIdentity[identity];
    if (existingIndex == null) {
      indexByIdentity[identity] = merged.length;
      merged.add(event);
    } else {
      // currentEvents 来自服务端，允许它覆盖本地缓存中被脱敏的同一事件。
      merged[existingIndex] = event;
    }
  }
  final ordered = merged.indexed
      .map(
        (item) => (
          index: item.$1,
          event: item.$2,
          timestamp: DateTime.tryParse(
            item.$2.timestamp,
          )?.microsecondsSinceEpoch,
        ),
      )
      .toList();
  ordered.sort((left, right) {
    final leftTimestamp = left.timestamp ?? 0x7fffffffffffffff;
    final rightTimestamp = right.timestamp ?? 0x7fffffffffffffff;
    final timestampOrder = leftTimestamp.compareTo(rightTimestamp);
    return timestampOrder != 0
        ? timestampOrder
        : left.index.compareTo(right.index);
  });
  return ordered.map((item) => item.event).toList(growable: false);
}

List<GatewayEvent> appendSessionEventWindow(
  List<GatewayEvent> currentEvents,
  GatewayEvent event, {
  int maxEvents = maxSessionEventWindow,
}) {
  final identity = sessionEventIdentity(event);
  final existingIndex = currentEvents.indexWhere(
    (item) => sessionEventIdentity(item) == identity,
  );
  if (existingIndex >= 0) {
    final next = [...currentEvents];
    next[existingIndex] = event;
    return next;
  }
  final effectiveMax = maxEvents < 1 ? 1 : maxEvents;
  if (currentEvents.length < effectiveMax) {
    return [...currentEvents, event];
  }
  return [
    ...currentEvents.skip(currentEvents.length - effectiveMax + 1),
    event,
  ];
}

Object sessionEventIdentity(GatewayEvent event) {
  final payload = event.payload ?? const <String, dynamic>{};
  final jsonPayload = payload['jsonPayload'] is Map
      ? (payload['jsonPayload'] as Map).cast<dynamic, dynamic>()
      : const <dynamic, dynamic>{};
  final chunk = payload['chunk']?.toString() ?? '';
  final prompt = payload['prompt']?.toString() ?? '';
  final nestedDraftId = _nestedId(payload['draft']);
  final item = jsonPayload['item'] is Map
      ? jsonPayload['item'] as Map
      : const {};
  return (
    type: event.type,
    sessionId: event.sessionId ?? '',
    timestamp: event.timestamp,
    eventType: payload['eventType']?.toString() ?? '',
    stream: payload['stream']?.toString() ?? '',
    status: payload['status']?.toString() ?? '',
    id: payload['id']?.toString() ?? '',
    approvalId: _nestedId(payload['approval']),
    requestId: _nestedId(payload['request']),
    draftId: nestedDraftId.isNotEmpty
        ? nestedDraftId
        : payload['draftId']?.toString() ?? '',
    threadId:
        jsonPayload['threadId']?.toString() ??
        payload['threadId']?.toString() ??
        '',
    turnId: jsonPayload['turnId']?.toString() ?? '',
    // 完成事件的 ID 在 item 内；并发工具可能具有同一毫秒时间戳。
    itemId: jsonPayload['itemId']?.toString() ?? item['id']?.toString() ?? '',
    itemStatus: item['status']?.toString() ?? '',
    jsonId: jsonPayload['id']?.toString() ?? '',
    chunkHash: chunk.hashCode,
    promptHash: prompt.hashCode,
  );
}

String _eventType(GatewayEvent event) =>
    event.payload?['eventType']?.toString() ?? '';

String _eventItemId(GatewayEvent event) {
  final jsonPayload = event.payload?['jsonPayload'];
  if (jsonPayload is! Map) {
    return '';
  }
  return jsonPayload['itemId']?.toString() ?? '';
}

String _eventDelta(GatewayEvent event) {
  final payload = event.payload ?? const <String, dynamic>{};
  final chunk = payload['chunk']?.toString() ?? '';
  if (chunk.isNotEmpty) {
    return chunk;
  }
  final jsonPayload = payload['jsonPayload'];
  if (jsonPayload is! Map) {
    return '';
  }
  return jsonPayload['delta']?.toString() ?? '';
}

String _nestedId(Object? value) {
  if (value is! Map) {
    return '';
  }
  return value['id']?.toString() ?? '';
}

/// 合并块保留原始事件身份；普通事件直接沿用现有身份规则。
Iterable<Object> sessionEventSourceIdentities(GatewayEvent event) =>
    event.compactedEventIdentities.isNotEmpty
    ? event.compactedEventIdentities
    : [sessionEventIdentity(event)];

/// 增量只能追加一次；完成/状态事件仍允许远端校准更新字段。
List<GatewayEvent> filterReplayedSessionDeltas(
  List<GatewayEvent> currentEvents,
  List<GatewayEvent> incomingEvents,
) {
  bool isDelta(GatewayEvent event) =>
      event.type == 'session-output' &&
      const {
        'item/agentMessage/delta',
        'item/commandExecution/outputDelta',
        'item/reasoning/textDelta',
        'item/reasoning/summaryTextDelta',
      }.contains(_eventType(event));
  if (!incomingEvents.any(isDelta)) return incomingEvents;
  final seen = <Object>{
    for (final event in currentEvents)
      if (isDelta(event)) ...sessionEventSourceIdentities(event),
  };
  return incomingEvents
      .where((event) {
        if (!isDelta(event)) return true;
        return seen.add(sessionEventIdentity(event));
      })
      .toList(growable: false);
}
