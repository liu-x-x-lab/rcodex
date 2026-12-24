part of 'session_conversation_models.dart';

int estimateSessionEventBytes(GatewayEvent event) {
  try {
    // 身份集合不含正文，但也占内存，计入热缓存预算，避免低估长回答成本。
    return jsonEncode(event.toCacheJson()).length * 2 +
        event.compactedEventIdentities.length * 512;
  } catch (_) {
    return (event.type.length + event.timestamp.length + 64) * 2;
  }
}

int _estimatedMessageBytes(ChatMessageModel message) {
  var total =
      message.id.length +
      message.type.length +
      message.text.length +
      message.timestamp.length +
      (message.tag?.length ?? 0) +
      (message.eventType?.length ?? 0) +
      (message.turnId?.length ?? 0);
  for (final detail in message.details ?? const <ChatMessageDetail>[]) {
    total += detail.title.length + detail.body.length;
  }
  return total * 2;
}

int _estimatedTimelineItemBytes(AgentTimelineItem item) {
  try {
    return jsonEncode({
          'itemId': item.itemId,
          'sessionId': item.sessionId,
          'kind': item.kind,
          'createdAt': item.createdAt,
          'turnId': item.turnId,
          'text': item.text,
          'status': item.status,
          'name': item.name,
          'message': item.message,
          'detail': item.detail,
          'updatedAt': item.updatedAt,
          'firstSequence': item.firstSequence,
          'lastSequence': item.lastSequence,
        }).length *
        2;
  } catch (_) {
    return (item.itemId.length + (item.text?.length ?? 0) + 64) * 2;
  }
}
