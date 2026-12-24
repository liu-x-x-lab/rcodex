import '../models/chat_message.dart';
import '../models/gateway_event.dart';
import '../models/remote_session.dart';
import '../models/schedule_draft.dart';
import 'session_generated_image_projection.dart';
import 'session_antigravity_events.dart';
import 'session_claude_tool_detail.dart';
import 'session_mapper/session_message_list_ops.dart';
import 'session_mapper/session_lifecycle_handler.dart';
import 'session_mapper/session_output_started_handler.dart';
import 'session_mapper/session_output_delta_handler.dart';
import 'session_mapper/session_output_completed_handler.dart';

class SessionEventMessageMapper {
  const SessionEventMessageMapper();

  List<ChatMessageModel> buildMessages({
    required RemoteSessionModel session,
    required List<GatewayEvent> events,
    List<ScheduleDraftModel> pendingScheduleDrafts = const [],
  }) {
    final messageMap = <String, ChatMessageModel>{};
    final orderedMessages = <ChatMessageModel>[
      ChatMessageModel(
        id: 'prompt-${session.id}',
        type: 'user',
        text: session.prompt,
        timestamp: session.createdAt,
        isComplete: true,
      ),
    ];

    for (final event in events) {
      _consumeEvent(
        event: event,
        messageMap: messageMap,
        orderedMessages: orderedMessages,
      );
    }

    final resolvedDraftIds = events
        .where((event) => event.type == 'schedule-draft-updated')
        .where(
          (event) =>
              (event.payload?['status']?.toString().trim() ?? '') != 'pending',
        )
        .map((event) => event.payload?['draftId']?.toString().trim() ?? '')
        .where((draftId) => draftId.isNotEmpty)
        .toSet();
    for (final draft in pendingScheduleDrafts.take(20)) {
      if (!draft.isPending ||
          draft.id.isEmpty ||
          draft.sourceSessionId.isEmpty ||
          resolvedDraftIds.contains(draft.id)) {
        continue;
      }
      final existing = messageMap['schedule-draft-${draft.id}']?.scheduleDraft;
      if (existing != null &&
          existing.configurationRevision > draft.configurationRevision) {
        continue;
      }
      upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: buildScheduleDraftMessage(draft, timestamp: draft.createdAt),
      );
    }

    return normalizeGeneratedImageMessages(orderedMessages);
  }

  List<ChatMessageModel> applyEvent({
    required List<ChatMessageModel> currentMessages,
    required GatewayEvent event,
  }) {
    return applyEvents(currentMessages: currentMessages, events: [event]);
  }

  /// 同一帧的实时事件共用一次消息索引，避免每个 delta 都重新扫描整份消息列表。
  List<ChatMessageModel> applyEvents({
    required List<ChatMessageModel> currentMessages,
    required Iterable<GatewayEvent> events,
  }) {
    final messageMap = {
      for (final message in currentMessages) message.id: message,
    };
    final nextMessages = [...currentMessages];

    for (final event in events) {
      _consumeEvent(
        event: event,
        messageMap: messageMap,
        orderedMessages: nextMessages,
      );
    }

    return normalizeGeneratedImageMessages(nextMessages);
  }

  void _consumeEvent({
    required GatewayEvent event,
    required Map<String, ChatMessageModel> messageMap,
    required List<ChatMessageModel> orderedMessages,
  }) {
    if (event.type != 'session-output') {
      handleSessionLifecycle(event, messageMap, orderedMessages);
      return;
    }

    final payload = event.payload ?? const {};
    final eventType = payload['eventType']?.toString();
    final chunk = payload['chunk']?.toString() ?? '';
    final jsonPayload =
        (payload['jsonPayload'] as Map?)?.cast<String, dynamic>() ?? const {};

    final failoverMessage = accountFailoverEventMessage(event, payload);
    if (failoverMessage != null) {
      if (!shouldSkipDuplicatedFinishMessage(
        orderedMessages: orderedMessages,
        text: failoverMessage.text,
      )) {
        replaceMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: failoverMessage,
        );
      }
      return;
    }

    final acpMessage = antigravityEventMessage(event, payload);
    if (acpMessage != null) {
      final previous = messageMap[acpMessage.id];
      if (previous?.isComplete == true && !acpMessage.isComplete) return;
      replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: acpMessage.copyWith(
          timestamp: previous?.timestamp ?? event.timestamp,
        ),
      );
      return;
    }

    // 汇总投影仅供文件变更与统计消费，正文仍使用原始 Timeline。
    if (eventType == 'claude-code/toolSnapshot') return;
    final claudeTool = claudeToolDetailMessage(event, payload);
    if (claudeTool != null) {
      final existing = messageMap[claudeTool.id];
      if (existing?.isComplete == true && !claudeTool.isComplete) return;
      replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: claudeTool,
      );
      return;
    }

    // 各阶段共享同一索引和有序列表，单条增量不复制历史消息。
    if (handleOutputStarted(
      event,
      messageMap,
      orderedMessages,
      eventType,
      jsonPayload,
    )) {
      return;
    }
    if (handleOutputDelta(
      event,
      messageMap,
      orderedMessages,
      eventType,
      jsonPayload,
      chunk,
    )) {
      return;
    }
    handleOutputCompleted(
      event,
      messageMap,
      orderedMessages,
      eventType,
      jsonPayload,
      chunk,
      payload,
    );
  }
}
