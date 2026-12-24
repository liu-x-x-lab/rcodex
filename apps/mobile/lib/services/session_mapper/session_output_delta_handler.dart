import '../../l10n/app_text.dart';
import '../../models/chat_message.dart';
import '../../models/gateway_event.dart';
import '../../models/session_plan_snapshot.dart';
import '../session_pi_events.dart';
import '../session_plan_message.dart';
import '../session_tool_type.dart';
import 'session_event_text_helpers.dart';
import 'session_message_list_ops.dart';

/// 增量与 PI 事件优先于通用完成事件，仅在命中时结束分发。
bool handleOutputDelta(
  GatewayEvent event,
  Map<String, ChatMessageModel> messageMap,
  List<ChatMessageModel> orderedMessages,
  String? eventType,
  Map<String, dynamic> jsonPayload,
  String chunk,
) {
  if (eventType == 'item/agentMessage/delta') {
    final itemId = jsonPayload['itemId']?.toString();
    if (itemId == null || itemId.isEmpty) {
      return true;
    }
    final deltaText = jsonPayload['delta']?.toString() ?? chunk;
    final turnId = jsonPayload['turnId']?.toString();
    final existing = messageMap[itemId];
    // 已完成答案是权威全文，迟到的增量不能再次污染正文。
    if (existing?.isInputRequest == true || existing?.isComplete == true) {
      return true;
    }
    if (existing != null) {
      replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: existing.copyWith(
          id: itemId,
          text: '${existing.text}$deltaText',
          turnId: turnId,
        ),
      );
      return true;
    }

    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: ChatMessageModel(
        id: itemId,
        type: 'assistant',
        text: deltaText,
        timestamp: event.timestamp,
        isComplete: false,
        eventType: eventType,
        turnId: turnId,
      ),
    );
    return true;
  }

  final piMessage = piEventMessage(
    eventType ?? '',
    jsonPayload,
    event.timestamp,
  );
  if (piMessage != null) {
    replaceMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: piMessage,
    );
    return true;
  }

  if (eventType == 'turn/plan/updated') {
    final snapshot = SessionPlanSnapshotModel.fromEvent(event);
    if (snapshot == null || snapshot.isEmpty) {
      return true;
    }
    final planMessage = buildInlinePlanMessage(
      snapshot,
      eventType: 'turn/plan/updated',
      turnId: jsonPayload['turnId']?.toString(),
    );
    final existing = messageMap[planMessage.id];
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: existing == null
          ? planMessage
          : mergeInlinePlanMessage(existing, planMessage),
    );
    return true;
  }

  if (eventType == 'item/reasoning/textDelta' ||
      eventType == 'item/reasoning/summaryTextDelta' ||
      eventType == 'item/reasoning/completed') {
    final id = 'reasoning-${jsonPayload['itemId']}';
    final existing = messageMap[id];
    final ended = eventType == 'item/reasoning/completed';
    if (!ended && existing?.isComplete == true) return true;
    final oldBody =
        existing?.details?.firstOrNull?.body ?? existing?.text ?? '';
    final delta = chunk.isNotEmpty
        ? chunk
        : (jsonPayload['delta']?.toString() ?? '');
    final body = ended
        ? jsonPayload['text']?.toString() ?? oldBody
        : '$oldBody$delta';
    final ref = jsonPayload['textContent'] is Map
        ? (jsonPayload['textContent'] as Map)['contentRef'] as String?
        : null;
    replaceMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: ChatMessageModel(
        id: id,
        type: 'system',
        tag: AppText.current('思考'),
        text: ended
            ? AppText.current(
                jsonPayload['status'] == 'cancelled'
                    ? '思考已中断'
                    : jsonPayload['status'] == 'failed'
                    ? '思考未完成'
                    : '思考完成',
              )
            : body,
        timestamp: existing?.timestamp ?? event.timestamp,
        details: [
          ChatMessageDetail(
            title: AppText.current('思考过程'),
            body: body,
            contentRef: ref,
          ),
          if (jsonPayload['textTruncated'] == true)
            ChatMessageDetail(
              title: AppText.current('提示'),
              body: AppText.current(
                ref == null ? '思考预览已截断，完整内容未保留' : '思考较长，已显示预览',
              ),
            ),
        ],
        isComplete: ended,
        eventType: eventType,
        eventStatus:
            jsonPayload['status']?.toString() ??
            (ended ? 'completed' : 'streaming'),
        eventLevel: jsonPayload['level'] is String
            ? jsonPayload['level'] as String
            : null,
        turnId: jsonPayload['turnId']?.toString(),
      ),
    );
    return true;
  }

  if (eventType == 'pi-agent/inputStatus') {
    final id = jsonPayload['inputId']?.toString() ?? '';
    final status = jsonPayload['status']?.toString();
    final label = switch (status) {
      'queued' => jsonPayload['mode'] == 'followUp' ? '输入已排队' : '插话已提交',
      'sent' => '输入已送入模型',
      'cancelled' => '输入未处理，已取消',
      'failed' => '输入未送入，请重试',
      _ => '',
    };
    if (id.isEmpty || label.isEmpty) return true;
    replaceMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: ChatMessageModel(
        id: 'pi-input-${jsonPayload['turnId']}-$id',
        type: 'system',
        text: AppText.current(label),
        timestamp: event.timestamp,
        isComplete: status != 'queued',
        eventType: eventType,
        eventStatus: status,
        eventLevel: jsonPayload['level'] is String
            ? jsonPayload['level'] as String
            : null,
        turnId: jsonPayload['turnId']?.toString(),
      ),
    );
    return true;
  }

  if (eventType == 'item/commandExecution/outputDelta') {
    final itemId = jsonPayload['itemId']?.toString();
    if (itemId == null || itemId.isEmpty) {
      return true;
    }

    final liveOutputTitle = AppText.current('实时输出');
    final existing = messageMap[itemId];
    // 历史完成快照可能先到；迟到输出不能复活工具或覆盖最终退出码。
    if (existing?.isComplete == true &&
        jsonPayload['sourceProvider'] != 'deepseek-harness') {
      return true;
    }
    final outputChunk = chunk.isEmpty
        ? (jsonPayload['delta']?.toString() ?? '')
        : chunk;
    final previousOutput =
        existing?.details
            ?.firstWhere(
              (detail) => detail.title == liveOutputTitle,
              orElse: () => ChatMessageDetail(title: liveOutputTitle, body: ''),
            )
            .body ??
        '';
    final mergedOutput = '$previousOutput$outputChunk';
    final isDeepSeekHarness =
        jsonPayload['sourceProvider']?.toString() == 'deepseek-harness';
    if (isDeepSeekHarness) {
      final toolName = jsonPayload['toolName']?.toString().trim() ?? '';
      final summary = jsonPayload['summary']?.toString().trim() ?? '';
      final command = jsonPayload['command']?.toString().trim() ?? '';
      final path = jsonPayload['path']?.toString().trim() ?? '';
      replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message:
            (existing ??
                    ChatMessageModel(
                      id: itemId,
                      type: 'command',
                      tag: toolName.isEmpty ? AppText.current('工具') : toolName,
                      text: summary.isNotEmpty
                          ? summary
                          : AppText.current('工具执行结果'),
                      timestamp: event.timestamp,
                      isComplete: false,
                      eventType: eventType,
                      turnId: jsonPayload['turnId']?.toString(),
                    ))
                .copyWith(
                  isComplete: true,
                  replaceEventMetadata: true,
                  eventLevel: jsonPayload['level'] is String
                      ? jsonPayload['level'] as String
                      : null,
                  toolType: normalizeSessionToolType(toolName),
                  eventStatus: jsonPayload['status']?.toString() ?? 'completed',
                  command: jsonPayload['command'] is String
                      ? jsonPayload['command'] as String
                      : null,
                  exitCode: jsonPayload['exitCode'] is int
                      ? jsonPayload['exitCode'] as int
                      : null,
                  details: [
                    if (command.isNotEmpty)
                      ChatMessageDetail(
                        title: AppText.current('命令'),
                        body: command,
                      ),
                    if (path.isNotEmpty)
                      ChatMessageDetail(
                        title: AppText.current('路径'),
                        body: path,
                      ),
                    ChatMessageDetail(
                      title: liveOutputTitle,
                      body: mergedOutput.trim().isEmpty
                          ? AppText.current('暂无输出')
                          : mergedOutput,
                      isExpandedByDefault: true,
                    ),
                  ],
                ),
      );
      return true;
    }
    replaceMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message:
          (existing ??
                  ChatMessageModel(
                    id: itemId,
                    type: 'command',
                    tag: AppText.current('输出流'),
                    text: AppText.current('命令执行中'),
                    timestamp: event.timestamp,
                    isComplete: false,
                    eventType: eventType,
                  ))
              .copyWith(
                text: existing?.text ?? AppText.current('命令执行中'),
                isComplete: false,
                toolType: existing?.toolType ?? 'shell',
                eventStatus:
                    jsonPayload['status']?.toString() ??
                    existing?.eventStatus ??
                    'inProgress',
                eventLevel: jsonPayload['level'] is String
                    ? jsonPayload['level'] as String
                    : null,
                command: jsonPayload['command'] is String
                    ? jsonPayload['command'] as String
                    : null,
                exitCode: jsonPayload['exitCode'] is int
                    ? jsonPayload['exitCode'] as int
                    : null,
                turnId: jsonPayload['turnId']?.toString(),
                details: buildEventDetails(
                  event,
                  jsonPayload: jsonPayload,
                  leading: [
                    ChatMessageDetail(
                      title: liveOutputTitle,
                      body: mergedOutput.trim().isEmpty
                          ? AppText.current('暂无输出')
                          : mergedOutput,
                      isExpandedByDefault: true,
                    ),
                  ],
                ),
              ),
    );
    return true;
  }

  return false;
}
