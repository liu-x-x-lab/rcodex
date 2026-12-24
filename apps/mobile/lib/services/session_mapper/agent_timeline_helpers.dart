part of '../agent_timeline_message_mapper.dart';

ChatMessageModel? _mapItem(AgentTimelineItem item) {
  switch (item.kind) {
    case 'user-message':
      // 用户消息已由 legacy events（session-user-input）提供，
      // timeline 的 user-message 不再重复生成，避免 turn grouper
      // 因同一条用户消息出现两次而产生空的重复 turn。
      return null;
    case 'assistant-message':
      return ChatMessageModel(
        id: item.itemId,
        type: 'assistant',
        text: item.text ?? '',
        timestamp: item.createdAt,
        isComplete: item.status == 'completed',
        contentRef: item.textContentRef,
        isTextTruncated: item.textTruncated,
        eventType: 'timeline/assistant-message',
        turnId: item.turnId,
        assistantPhase: item.status == 'completed'
            ? 'final_answer'
            : 'commentary',
      );
    case 'tool-call':
      return _mapToolCall(item);
    case 'reasoning':
      if ((item.text ?? '').trim().isEmpty) return null;
      return ChatMessageModel(
        id: item.itemId,
        type: 'assistant',
        text: AppText.current(item.status == 'streaming' ? '正在思考...' : '思考完成'),
        timestamp: item.createdAt,
        isComplete: item.status != 'streaming',
        eventType: 'timeline/reasoning',
        eventStatus: item.status,
        turnId: item.turnId,
        details: (item.text ?? '').trim().isNotEmpty
            ? [
                ChatMessageDetail(
                  title: AppText.current('思考过程'),
                  body: item.text!,
                ),
              ]
            : null,
      );
    case 'notification':
      return ChatMessageModel(
        id: item.itemId,
        type: 'system',
        text: item.message ?? '',
        eventType: 'timeline/notification',
        eventStatus: item.status,
        eventLevel: item.level,
        timestamp: item.createdAt,
        isComplete: true,
        turnId: item.turnId,
      );
    case 'error':
      return ChatMessageModel(
        id: item.itemId,
        type: 'system',
        text: item.message ?? AppText.current('执行出错'),
        eventType: 'timeline/error',
        eventStatus: item.status,
        eventLevel: 'error',
        timestamp: item.createdAt,
        isComplete: true,
        turnId: item.turnId,
        tag: 'error',
      );
    case 'compaction':
      return contextCompactionMessage(
        id: item.itemId,
        timestamp: item.createdAt,
        turnId: item.turnId,
        status: item.status ?? 'completed',
        trigger: item.trigger,
        summary: item.summary,
        error: item.error,
      );
    case 'todo':
      final snapshot = SessionPlanSnapshotModel.fromTimelineItem(item);
      if (snapshot == null || snapshot.isEmpty) {
        return null;
      }
      return buildInlinePlanMessage(
        snapshot,
        eventType: 'timeline/todo',
        turnId: item.turnId,
      );
    default:
      return null;
  }
}

int _compareMessages(ChatMessageModel left, ChatMessageModel right) {
  final leftTime = DateTime.tryParse(left.timestamp) ?? DateTime(2000);
  final rightTime = DateTime.tryParse(right.timestamp) ?? DateTime(2000);
  final timeComparison = leftTime.compareTo(rightTime);
  if (timeComparison != 0) {
    return timeComparison;
  }
  if (left.isUser != right.isUser) {
    return left.isUser ? -1 : 1;
  }
  return left.id.compareTo(right.id);
}

String _truncate(String value, int maxLength) {
  if (value.length <= maxLength) return value;
  return '${value.substring(0, maxLength)}...';
}

String _firstLine(String value, int maxLength) {
  final line = value.trimLeft().split('\n').first.trim();
  return _truncate(line, maxLength);
}

/// 读取范围以“第 a-b 行”的形式附在路径后。
String _lineRange(Object? start, Object? end) {
  final startLine = start is num ? start.toInt() : null;
  final endLine = end is num ? end.toInt() : null;
  if (startLine == null) return '';
  return SessionText.agentTimelineLineRange(startLine, endLine);
}

String _fileName(String path) {
  final index = path.lastIndexOf('/');
  return index >= 0 ? path.substring(index + 1) : path;
}

/// 每个 turn 内只保留最后一条 final_answer，其余 assistant 降级为 commentary。
/// CC provider 的 timeline 会把所有 completed assistant-message 标为 final_answer，
/// 但 turn grouper 期望一个 turn 内只有最后一条是 final_answer，中间的是 commentary，
/// 否则 finalAnswer 提取后其余过程 stage 被错误覆盖导致 tool-call 不可见。
void _demoteIntermediateAssistants(List<ChatMessageModel> messages) {
  // 按 turnId 分组，找到每个 turn 的最后一条 final_answer
  final lastFinalByTurn = <String, int>{};
  for (var i = 0; i < messages.length; i++) {
    final msg = messages[i];
    if (msg.isAssistant && msg.isFinalAnswer) {
      lastFinalByTurn[msg.turnId ?? ''] = i;
    }
  }
  // 将非最后一条的 final_answer 降级为 commentary
  for (var i = 0; i < messages.length; i++) {
    final msg = messages[i];
    if (msg.isAssistant &&
        msg.isFinalAnswer &&
        lastFinalByTurn[msg.turnId ?? ''] != i) {
      messages[i] = msg.copyWith(assistantPhase: 'commentary');
    }
  }
}
