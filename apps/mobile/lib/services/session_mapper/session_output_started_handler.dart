import '../../l10n/app_text.dart';
import '../../models/chat_message.dart';
import '../../models/gateway_event.dart';
import '../session_context_compaction.dart';
import '../session_tool_type.dart';
import 'session_event_text_helpers.dart';
import 'session_message_list_ops.dart';

/// 返回 true 表示已经消费。回合终态清理后仍允许后续投影处理。
bool handleOutputStarted(
  GatewayEvent event,
  Map<String, ChatMessageModel> messageMap,
  List<ChatMessageModel> orderedMessages,
  String? eventType,
  Map<String, dynamic> jsonPayload,
) {
  if (eventType == 'turn/completed') {
    final turn = jsonPayload['turn'];
    final turnId =
        jsonPayload['turnId']?.toString() ??
        (turn is Map ? turn['id']?.toString() : null);
    if (turnId?.isNotEmpty == true) {
      interruptPendingEvents(
        messageMap,
        orderedMessages,
        turnId: turnId,
        status: turn is Map ? turn['status']?.toString() ?? '' : '',
      );
    }
  }
  final contextItem = jsonPayload['item'];
  // 子任务启动调用的开始和回执共用一行；后续互动不能变成新的派发位置。
  if ((eventType == 'item/started' || eventType == 'item/completed') &&
      contextItem is Map &&
      contextItem['type'] == 'subAgentActivity' &&
      contextItem['kind'] == 'started' &&
      contextItem['agentThreadId'] is String) {
    final call = contextItem['id'];
    final turn = jsonPayload['turnId'];
    if (call is String &&
        call.isNotEmpty &&
        turn is String &&
        turn.isNotEmpty) {
      final previous = messageMap[call];
      if (previous?.isComplete == true) return true;
      upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: call,
          callId: call,
          turnId: turn,
          agentLaunch: true,
          type: 'command',
          toolType: 'subagent',
          text: AppText.current('Agent 任务'),
          timestamp: previous?.timestamp ?? event.timestamp,
          eventType: eventType,
          isComplete: eventType == 'item/completed',
        ),
      );
    }
    return true;
  }
  if ((eventType == 'item/started' || eventType == 'item/completed') &&
      contextItem is Map &&
      contextItem['type'] == 'contextCompaction') {
    final itemId = contextItem['id']?.toString().trim() ?? '';
    if (itemId.isEmpty) return true;
    final existing = messageMap[itemId];
    // 完成事件可能先由历史页返回，迟到的开始事件不能将其改回运行中。
    if (existing?.isComplete == true && eventType == 'item/started') {
      return true;
    }
    final rawStatus = contextItem['status'];
    final status = rawStatus == 'failed' || rawStatus == 'cancelled'
        ? rawStatus.toString()
        : eventType == 'item/started'
        ? 'running'
        : 'completed';
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: contextCompactionMessage(
        id: itemId,
        timestamp: existing?.timestamp ?? event.timestamp,
        turnId: jsonPayload['turnId']?.toString(),
        status: status,
        trigger: contextItem['trigger']?.toString(),
        summary: contextItem['summary']?.toString(),
        summaryContentRef: contextItem['summaryContent'] is Map
            ? (contextItem['summaryContent'] as Map)['contentRef'] as String?
            : null,
        summaryTruncated: contextItem['summaryTruncated'] == true,
        tokensBefore: contextItem['tokensBefore'] is int
            ? contextItem['tokensBefore'] as int
            : null,
        error: contextItem['error']?.toString(),
      ),
    );
    return true;
  }

  if (eventType == 'provider/contextInjected') {
    final label = jsonPayload['label']?.toString().trim() ?? '';
    if (label.isEmpty) {
      return true;
    }
    final contextType = jsonPayload['contextType']?.toString().trim() ?? '';
    final path = jsonPayload['path']?.toString().trim() ?? '';
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: ChatMessageModel(
        id: jsonPayload['itemId']?.toString().trim().isNotEmpty == true
            ? jsonPayload['itemId']!.toString()
            : 'context-${event.timestamp}',
        type: 'system',
        tag: AppText.current('上下文注入'),
        text: label,
        timestamp: event.timestamp,
        isComplete: true,
        eventType: eventType,
        turnId: jsonPayload['turnId']?.toString(),
        details: [
          if (contextType.isNotEmpty)
            ChatMessageDetail(
              title: AppText.current('来源类型'),
              body: contextType,
            ),
          if (path.isNotEmpty)
            ChatMessageDetail(title: AppText.current('路径'), body: path),
        ],
      ),
    );
    return true;
  }

  if (eventType == 'item/started') {
    if (jsonPayload['sourceProvider']?.toString() == 'deepseek-harness') {
      final itemId = jsonPayload['itemId']?.toString().trim() ?? '';
      if (itemId.isEmpty) {
        return true;
      }
      final toolName = jsonPayload['toolName']?.toString().trim() ?? '';
      final summary = jsonPayload['summary']?.toString().trim() ?? '';
      final command = jsonPayload['command']?.toString().trim() ?? '';
      final path = jsonPayload['path']?.toString().trim() ?? '';
      upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: itemId,
          type: 'command',
          tag: toolName.isEmpty ? AppText.current('工具') : toolName,
          toolType: normalizeSessionToolType(toolName),
          eventStatus: jsonPayload['status']?.toString() ?? 'inProgress',
          eventLevel: jsonPayload['level'] is String
              ? jsonPayload['level'] as String
              : null,
          command: jsonPayload['command'] is String
              ? jsonPayload['command'] as String
              : null,
          exitCode: jsonPayload['exitCode'] is int
              ? jsonPayload['exitCode'] as int
              : null,
          text: summary.isNotEmpty
              ? summary
              : toolName.isNotEmpty
              ? AppText.current('执行工具')
              : AppText.current('工具执行'),
          timestamp: event.timestamp,
          isComplete: false,
          eventType: eventType,
          turnId: jsonPayload['turnId']?.toString(),
          details: [
            if (command.isNotEmpty)
              ChatMessageDetail(title: AppText.current('命令'), body: command),
            if (path.isNotEmpty)
              ChatMessageDetail(title: AppText.current('路径'), body: path),
          ],
        ),
      );
      return true;
    }
    final item =
        (jsonPayload['item'] as Map?)?.cast<String, dynamic>() ?? const {};
    final itemId = item['id']?.toString() ?? '';
    if ((item['type'] == 'commandExecution' || item['type'] == 'fileChange') &&
        itemId.isNotEmpty) {
      final existing = messageMap[itemId];
      if (existing?.isComplete == true) return true;
      final isCommand = item['type'] == 'commandExecution';
      final command = item['command'] is String
          ? item['command'] as String
          : null;
      upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: itemId,
          type: 'command',
          text: isCommand
              ? command == null
                    ? AppText.current('命令执行中')
                    : summarizeCommand(command)
              : AppText.current('文件变更'),
          tag: isCommand
              ? classifyCommandTag(command ?? '')
              : AppText.current('代码变更'),
          timestamp: existing?.timestamp ?? event.timestamp,
          isComplete: false,
          eventType: eventType,
          turnId: jsonPayload['turnId']?.toString(),
          toolType: isCommand ? 'shell' : 'file-change',
          eventStatus: item['status']?.toString() ?? 'inProgress',
          eventLevel: item['level'] is String ? item['level'] as String : null,
          command: command,
          exitCode: item['exitCode'] is int ? item['exitCode'] as int : null,
          details: existing?.details,
        ),
      );
      return true;
    }
    if (item['type']?.toString() == 'agentMessage' && itemId.isNotEmpty) {
      final existing = messageMap[itemId];
      final rawRequest = item['inputRequest'];
      if (rawRequest is Map) {
        upsertInputRequest(
          rawRequest.cast<String, dynamic>(),
          event,
          messageMap,
          orderedMessages,
        );
        return true;
      }
      if (existing?.isInputRequest == true) return true;
      upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message:
            (existing ??
                    ChatMessageModel(
                      id: itemId,
                      type: 'assistant',
                      text: item['text']?.toString() ?? '',
                      timestamp: event.timestamp,
                      isComplete: false,
                      eventType: eventType,
                      turnId: jsonPayload['turnId']?.toString(),
                    ))
                .copyWith(
                  isComplete: false,
                  turnId: jsonPayload['turnId']?.toString(),
                  assistantPhase: item['phase']?.toString(),
                ),
      );
    }
    return true;
  }

  return false;
}
