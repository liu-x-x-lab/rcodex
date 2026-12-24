import '../../../models/session_subagent_snapshot.dart';
import '../../../models/session_conversation_render_row.dart';
import '../../../models/chat_message.dart';
import '../../../models/gateway_event.dart';
import '../../../services/gateway_api.dart';
import '../../../services/session_event_message_mapper.dart';
import '../../../services/session_conversation_turn_grouper.dart';
import '../../../services/session_conversation_render_projection.dart';
export '../../../services/session_event_window.dart'
    show
        mergeSessionEventWindow,
        SessionEventWindowRetention,
        sessionEventIdentity;

typedef SubagentDetailApi = GatewayApi;

class SubagentTimelineProjection {
  final SessionEventMessageMapper _messageMapper =
      const SessionEventMessageMapper();
  List<ChatMessageModel> _messages(List<GatewayEvent> events) {
    var messages = <ChatMessageModel>[];
    for (final event in events) {
      messages = _messageMapper.applyEvent(
        currentMessages: messages,
        event: _normalizeSubagentEvent(event),
      );
    }
    return messages;
  }

  GatewayEvent _normalizeSubagentEvent(GatewayEvent event) {
    if (event.type != 'session-subagent-output') {
      return event;
    }
    return GatewayEvent(
      type: 'session-output',
      timestamp: event.timestamp,
      sessionId: event.sessionId,
      payload: event.payload,
    );
  }

  List<SessionConversationRenderRow> project(
    List<GatewayEvent> events,
    SessionSubagentModel agent,
    Set<String> collapsedStages,
  ) {
    final messages = _messages(events);
    // 隐藏的任务起点用于复用主会话阶段分组，不重复显示任务描述。
    final anchor = ChatMessageModel(
      id: 'subagent-task-anchor',
      isComplete: true,
      type: 'user',
      text: agent.task ?? '',
      timestamp: messages.firstOrNull?.timestamp ?? agent.updatedAt,
      turnId: messages.firstOrNull?.turnId,
    );
    return const SessionConversationRenderProjection().project(
      entries: const SessionConversationTurnGrouper().group(
        messages: [anchor, ...messages],
        events: const [],
        hiddenMessageIds: {anchor.id},
        sessionStatus: agent.status,
        activeTurnId: agent.isRunning ? anchor.turnId : null,
        now: DateTime.now(),
      ),
      isStageProcessExpanded: (stage) => !collapsedStages.contains(stage.id),
    );
  }
}
