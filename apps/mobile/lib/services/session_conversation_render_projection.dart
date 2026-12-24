import '../models/chat_message.dart';
import '../models/session_conversation_render_row.dart';
import '../models/session_conversation_turn.dart';
import 'session_agent_relationship_projection.dart';

/// 将语义轮次展开为同一个懒列表可消费的稳定行。
///
/// 该投影不保存状态；展开状态仍由详情页统一管理，消息正文仍只存在于
/// `SessionConversationStore` 的消息模型中。
class SessionConversationRenderProjection {
  const SessionConversationRenderProjection();

  List<SessionConversationRenderRow> project({
    required List<SessionConversationEntry> entries,
    required bool Function(SessionConversationStage stage)
    isStageProcessExpanded,
    String? hiddenPlanMessageId,
  }) {
    final normalizedHiddenPlanId = hiddenPlanMessageId?.trim();
    final rows = <SessionConversationRenderRow>[];
    for (final entry in entries) {
      switch (entry) {
        case SessionConversationMessageEntry(:final message):
          if (_shouldHideFloatingPlanMessage(
            message,
            normalizedHiddenPlanId,
          )) {
            continue;
          }
          rows.add(
            SessionConversationMessageRow(
              id: 'message:${message.id}',
              message: message,
            ),
          );
        case SessionConversationTurnEntry():
          _appendTurnRows(
            rows,
            entry,
            isStageProcessExpanded: isStageProcessExpanded,
            hiddenPlanMessageId: normalizedHiddenPlanId,
          );
      }
    }
    return List.unmodifiable(rows);
  }

  /// 顶部计划浮窗正在展示某条进行中计划时，先在流水中隐去同一卡片，待完成或结束后再留在流水中。
  bool _shouldHideFloatingPlanMessage(
    ChatMessageModel message,
    String? hiddenPlanMessageId,
  ) {
    if (hiddenPlanMessageId == null || hiddenPlanMessageId.isEmpty) {
      return false;
    }
    if (!message.isPlan) {
      return false;
    }
    if (message.planSnapshot?.isCompleted == true) {
      return false;
    }
    return message.id == hiddenPlanMessageId;
  }

  void _appendTurnRows(
    List<SessionConversationRenderRow> rows,
    SessionConversationTurnEntry turn, {
    required bool Function(SessionConversationStage stage)
    isStageProcessExpanded,
    String? hiddenPlanMessageId,
  }) {
    final turnPrefix = 'turn:${turn.id}';
    if (turn.showUserMessage) {
      rows.add(
        SessionConversationMessageRow(
          id: '$turnPrefix:user:${turn.userMessage.id}',
          message: turn.userMessage,
        ),
      );
    }

    for (final stage in turn.stages) {
      final stagePrefix = '$turnPrefix:stage:${stage.id}';
      // 独立发起段必须使用普通消息行，不能藏进过程展开开关。
      if (stage.assistantMessage == null &&
          stage.processMessages.length == 1 &&
          isAgentLaunchMessage(stage.processMessages.single)) {
        final message = stage.processMessages.single;
        rows.add(
          SessionConversationMessageRow(
            id: 'agent-launch:${agentRelationshipLaunchKey(message.turnId, message.callId)}:message:${message.id}',
            message: message,
          ),
        );
        continue;
      }
      final assistantMessage = stage.assistantMessage;
      if (assistantMessage != null) {
        rows.add(
          SessionConversationMessageRow(
            id: '$stagePrefix:assistant:${assistantMessage.id}',
            message: assistantMessage,
          ),
        );
      }
      if (!stage.hasProcess) {
        continue;
      }

      final expanded = isStageProcessExpanded(stage);
      rows.add(
        SessionConversationProcessHeaderRow(
          id: '$stagePrefix:process-header',
          stage: stage,
          status: stage.showsTurnSummary
              ? turn.status
              : SessionConversationTurnStatus.unknown,
          expanded: expanded,
        ),
      );
      if (!expanded) {
        continue;
      }

      for (var index = 0; index < stage.processMessages.length; index += 1) {
        final message = stage.processMessages[index];
        rows.add(
          SessionConversationProcessMessageRow(
            id: '$stagePrefix:process:${message.id}',
            message: message,
            isFirst: index == 0,
            isLast: index == stage.processMessages.length - 1,
          ),
        );
      }
    }

    for (final message in turn.actionMessages) {
      if (_shouldHideFloatingPlanMessage(message, hiddenPlanMessageId)) {
        continue;
      }
      rows.add(
        SessionConversationMessageRow(
          id: '$turnPrefix:action:${message.id}',
          message: message,
        ),
      );
    }

    final finalAnswer = turn.finalAnswer;
    if (finalAnswer != null) {
      rows.add(
        SessionConversationMessageRow(
          id: '$turnPrefix:final:${finalAnswer.id}',
          message: finalAnswer,
          completedAnswer:
              !turn.isRunning &&
              turn.status == SessionConversationTurnStatus.completed,
          turnSpeed: turn.turnSpeed,
        ),
      );
    }

    final totalCount =
        turn.turnFileCount ?? turn.turnFileChanges?.totalCount ?? 0;
    final showFiles = finalAnswer != null && totalCount > 0;
    if (showFiles) {
      rows.add(
        SessionConversationTurnFilesRow(
          id: '$turnPrefix:files',
          turnId: turn.id,
          totalCount: totalCount,
          summary: turn.turnFileChanges,
        ),
      );
    }
  }
}
