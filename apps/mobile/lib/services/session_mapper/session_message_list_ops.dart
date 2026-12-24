import '../../models/chat_message.dart';
import '../../models/gateway_event.dart';
import '../../models/input_request.dart';
import '../../models/schedule_draft.dart';
import '../session_pi_events.dart';
import '../session_context_compaction.dart';

void interruptPendingEvents(
  Map<String, ChatMessageModel> messageMap,
  List<ChatMessageModel> orderedMessages, {
  String? turnId,
  String status = '',
}) {
  // 只在轮次/会话结束时线性扫描一次，不在每个流式 delta 上重复扫描。
  for (var index = 0; index < orderedMessages.length; index++) {
    final message = orderedMessages[index];
    if (turnId != null && message.turnId != turnId) continue;
    final interrupted = message.eventType == 'context/compaction/running'
        ? contextCompactionMessage(
            id: message.id,
            timestamp: message.timestamp,
            turnId: message.turnId,
            status: 'cancelled',
          )
        : interruptPiEventMessage(message, status);
    if (interrupted != null) {
      orderedMessages[index] = interrupted;
      messageMap[message.id] = interrupted;
    }
  }
}

ChatMessageModel buildScheduleDraftMessage(
  ScheduleDraftModel draft, {
  required String timestamp,
  String eventType = 'schedule-draft',
}) {
  return ChatMessageModel(
    id: 'schedule-draft-${draft.id}',
    type: 'schedule-draft',
    text: draft.input?.name ?? draft.operation,
    timestamp: timestamp,
    isComplete: true,
    eventType: eventType,
    scheduleDraft: draft,
  );
}

bool shouldSkipDuplicatedFinishMessage({
  required List<ChatMessageModel> orderedMessages,
  required String text,
}) {
  if (orderedMessages.isEmpty) {
    return false;
  }

  final lastMessage = orderedMessages.last;
  return lastMessage.isSystem && lastMessage.text == text;
}

void upsertMessage({
  required Map<String, ChatMessageModel> messageMap,
  required List<ChatMessageModel> orderedMessages,
  required ChatMessageModel message,
}) {
  final existing = messageMap[message.id];
  if (existing != null) {
    replaceMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: message,
    );
    return;
  }

  messageMap[message.id] = message;
  orderedMessages.add(message);
}

void replaceMessage({
  required Map<String, ChatMessageModel> messageMap,
  required List<ChatMessageModel> orderedMessages,
  required ChatMessageModel message,
}) {
  messageMap[message.id] = message;
  final index = orderedMessages.indexWhere((item) => item.id == message.id);
  if (index >= 0) {
    orderedMessages[index] = message;
  } else {
    orderedMessages.add(message);
  }
}

void removeMessage({
  required Map<String, ChatMessageModel> messageMap,
  required List<ChatMessageModel> orderedMessages,
  required String messageId,
}) {
  messageMap.remove(messageId);
  orderedMessages.removeWhere((message) => message.id == messageId);
}

void upsertInputRequest(
  Map<String, dynamic> json,
  GatewayEvent event,
  Map<String, ChatMessageModel> messageMap,
  List<ChatMessageModel> orderedMessages,
) {
  final request = InputRequestModel.fromJson(json);
  if (request.id.isEmpty || request.questions.isEmpty) return;
  final existing = messageMap[request.messageId];
  // 原生 completed 可能携带旧快照，已确认回答不得被还原成待回答。
  final previous = existing?.inputRequest;
  if (previous != null && identical(previous.latest(request), previous)) {
    return;
  }
  upsertMessage(
    messageMap: messageMap,
    orderedMessages: orderedMessages,
    message: ChatMessageModel(
      id: request.messageId,
      type: 'input-request',
      text: request.questions.map((q) => q.question).join('\n\n'),
      timestamp:
          existing?.timestamp ??
          (request.createdAt.isEmpty ? event.timestamp : request.createdAt),
      isComplete: true,
      eventType: 'input-request',
      turnId: request.turnId,
      inputRequest: request,
    ),
  );
}
