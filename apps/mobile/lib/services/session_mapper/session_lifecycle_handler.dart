import '../../l10n/app_text.dart';
import '../../models/chat_message.dart';
import '../../models/gateway_event.dart';
import '../../models/generated_chat_image.dart';
import '../../models/memory_citation.dart';
import '../../models/schedule_draft.dart';
import '../../models/schedule_run_result.dart';
import '../../models/session_plan_snapshot.dart';
import '../session_plan_message.dart';
import 'session_event_text_helpers.dart';
import 'session_message_list_ops.dart';
import 'session_event_payload_helpers.dart';

void handleSessionLifecycle(
  GatewayEvent event,
  Map<String, ChatMessageModel> messageMap,
  List<ChatMessageModel> orderedMessages,
) {
  if (event.type == 'schedule-run-result') {
    final result = ScheduleRunResultModel.fromPayload(
      event.payload ?? const <String, dynamic>{},
    );
    if (result.scheduleId.isEmpty ||
        result.scheduleRunId.isEmpty ||
        result.status.isEmpty) {
      return;
    }
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: ChatMessageModel(
        id: 'schedule-run-result-${result.scheduleRunId}',
        type: 'schedule-run-result',
        text: result.resultSummary.isNotEmpty
            ? result.resultSummary
            : result.content,
        timestamp: event.timestamp,
        isComplete: true,
        eventType: event.type,
        scheduleRunResult: result,
      ),
    );
    return;
  }

  if (event.type == 'session-memory-citation') {
    final citation = MemoryCitationModel.fromPayload(
      event.payload ?? const <String, dynamic>{},
    );
    if (citation.entries.isEmpty) {
      return;
    }

    ChatMessageModel? existing;
    final itemId = citation.itemId?.trim() ?? '';
    if (itemId.isNotEmpty) {
      existing = messageMap[itemId];
    }
    if (existing == null && (citation.turnId?.trim().isNotEmpty ?? false)) {
      for (final message in orderedMessages.reversed) {
        if (message.isAssistant && message.turnId == citation.turnId) {
          existing = message;
          break;
        }
      }
    }

    final messageId = itemId.isNotEmpty
        ? itemId
        : 'memory-citation-${citation.turnId ?? event.timestamp}';
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message:
          (existing ??
                  ChatMessageModel(
                    id: messageId,
                    type: 'assistant',
                    text: '',
                    timestamp: event.timestamp,
                    isComplete: true,
                    eventType: event.type,
                    turnId: citation.turnId,
                  ))
              .copyWith(memoryCitation: citation),
    );
    return;
  }

  if (event.type == 'session-generated-image') {
    final payload = event.payload ?? const <String, dynamic>{};
    final image = GeneratedChatImageModel.fromPayload(payload);
    if (image.identityKey.isEmpty) {
      return;
    }

    final turnId = image.turnId?.trim() ?? '';
    // 按轮次和内容身份独立定位；HTTP/WS 重放不能迁移到后来的助手回答。
    final messageId = 'generated-image-$turnId-${image.identityKey}';
    final existing = messageMap[messageId];
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message:
          (existing ??
                  ChatMessageModel(
                    id: messageId,
                    type: 'assistant',
                    text: '',
                    timestamp: event.timestamp,
                    // 图片事件已经携带完整图片数据和元信息，到达 App 时生成流程已结束。
                    isComplete: true,
                    eventType: event.type,
                    turnId: turnId.isEmpty ? null : turnId,
                    assistantPhase: 'commentary',
                  ))
              .copyWith(
                isComplete: true,
                generatedImages: mergeGeneratedImages(
                  existing?.generatedImages ?? const [],
                  [image],
                ),
              ),
    );
    return;
  }

  if (event.type == 'session-user-input') {
    final prompt = event.payload?['prompt']?.toString() ?? '';
    final attachments = parseAttachments(event.payload?['attachments']);
    final workspaceFileRefs = parseWorkspaceFileRefs(
      event.payload?['workspaceFileRefs'],
    );
    if (prompt.isEmpty) {
      return;
    }

    // 同文插话可能是用户真实发送的另一条消息；只按事件身份更新，
    // 不能把“继续”等相邻同文本请求当成重复。乐观占位由 Store 原子替换。
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: ChatMessageModel(
        id:
            event.payload?['clientUserMessageId']?.toString() ??
            'user-${event.sessionId}-${event.timestamp}',
        type: 'user',
        text: prompt,
        timestamp: event.timestamp,
        isComplete: true,
        attachments: attachments,
        workspaceFileRefs: workspaceFileRefs,
      ),
    );
    return;
  }

  if (event.type == 'session-finished') {
    final sessionJson = (event.payload?['session'] as Map?)
        ?.cast<String, dynamic>();
    final sessionStatus =
        (event.payload?['status'] ?? sessionJson?['status'])?.toString() ?? '';
    interruptPendingEvents(messageMap, orderedMessages, status: sessionStatus);
    final finishText = switch (sessionStatus) {
      'completed' => AppText.current('本次会话已完成'),
      'failed' => AppText.current('本次会话执行失败'),
      'cancelled' => AppText.current('本次会话已取消'),
      _ => AppText.current('本次会话已结束'),
    };
    if (shouldSkipDuplicatedFinishMessage(
      orderedMessages: orderedMessages,
      text: finishText,
    )) {
      return;
    }

    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: ChatMessageModel(
        id: 'finish-${event.sessionId}-${event.timestamp}',
        type: 'system',
        text: finishText,
        timestamp: event.timestamp,
        isComplete: true,
        eventType: 'session-finished',
        eventStatus: sessionStatus.isEmpty ? null : sessionStatus,
      ),
    );
    return;
  }

  if (event.type == 'approval-requested') {
    // 授权事件本身已经被 gateway 写入历史，这里补成系统消息后，
    // 用户重进会话也能在聊天流水里看到“何时申请过授权”。
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: buildApprovalRequestedMessage(event),
    );
    return;
  }

  if (event.type == 'approval-resolved') {
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: buildApprovalResolvedMessage(event),
    );
    return;
  }

  if (event.type == 'input-requested' || event.type == 'input-resolved') {
    final raw = event.payload?['request'];
    if (raw is Map) {
      upsertInputRequest(
        raw.cast<String, dynamic>(),
        event,
        messageMap,
        orderedMessages,
      );
    }
    return;
  }

  if (event.type == 'schedule-draft') {
    final draftJson = (event.payload?['draft'] as Map?)
        ?.cast<String, dynamic>();
    if (draftJson == null) {
      return;
    }
    final draft = ScheduleDraftModel.fromJson(draftJson);
    if (draft.id.isEmpty || draft.sourceSessionId.isEmpty) {
      return;
    }
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: buildScheduleDraftMessage(
        draft,
        timestamp: event.timestamp,
        eventType: event.type,
      ),
    );
    return;
  }

  if (event.type == 'schedule-draft-updated') {
    final payload = event.payload ?? const <String, dynamic>{};
    final draftId = payload['draftId']?.toString().trim() ?? '';
    final messageId = 'schedule-draft-$draftId';
    final existing = messageMap[messageId];
    final draft = existing?.scheduleDraft;
    if (draft == null) {
      final updated = (payload['draft'] as Map?)?.cast<String, dynamic>();
      if (updated != null && payload['status'] == 'pending') {
        final next = ScheduleDraftModel.fromJson(updated);
        if (next.id == draftId && next.isPending) {
          upsertMessage(
            messageMap: messageMap,
            orderedMessages: orderedMessages,
            message: buildScheduleDraftMessage(
              next,
              timestamp: event.timestamp,
            ),
          );
        }
      }
      return;
    }
    replaceMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: existing!.copyWith(scheduleDraft: draft.applyUpdate(payload)),
    );
    return;
  }

  if (event.type == 'session-plan-updated') {
    final snapshot = SessionPlanSnapshotModel.fromEvent(event);
    if (snapshot == null || snapshot.isEmpty) {
      return;
    }
    final planMessage = buildInlinePlanMessage(snapshot, eventType: event.type);
    final existing = messageMap[planMessage.id];
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: existing == null
          ? planMessage
          : mergeInlinePlanMessage(existing, planMessage),
    );
  }
}
