import '../models/chat_message.dart';
import '../models/gateway_event.dart';
import '../models/session_change.dart';
import '../models/session_conversation_turn.dart';
import '../models/session_subagent_snapshot.dart';
import '../models/session_turn_speed.dart';
import 'session_agent_relationship_projection.dart';

part 'session_store/session_turn_grouper_helpers.dart';

class SessionConversationTurnGrouper {
  const SessionConversationTurnGrouper();

  static const _maximumFallbackElapsed = Duration(days: 7);

  List<SessionConversationEntry> group({
    required List<ChatMessageModel> messages,
    required List<GatewayEvent> events,
    String? activeTurnId,
    DateTime? activeTurnStartedAt,
    required String sessionStatus,
    required DateTime now,
    Set<String> hiddenMessageIds = const {},
    Map<String, int> turnFileCounts = const {},
    Map<String, SessionTurnFileChangesModel> turnFileChanges = const {},
    List<SessionSubagentModel> displayAgents = const [],
  }) {
    // 快照可晚于后台工具到达：只在纯投影中复制精确命中的消息，不污染消息仓库。
    final launches = <String>{
      for (final agent in displayAgents.take(maxDisplayAgentRelationships))
        ?agentRelationshipLaunchKey(agent.parentTurnId, agent.originToolCallId),
    };
    final projectedMessages = launches.isEmpty
        ? messages
        : messages
              .map((message) {
                if (message.isUser ||
                    message.isAssistant ||
                    message.agentLaunch) {
                  return message;
                }
                final key = agentRelationshipLaunchKey(
                  message.turnId,
                  message.callId,
                );
                return key != null && launches.contains(key)
                    ? message.copyWith(agentLaunch: true)
                    : message;
              })
              .toList(growable: false);
    final pendingEntries = _partitionMessages(
      projectedMessages,
      hiddenMessageIds,
    );
    final windows = _buildTurnWindows(events);
    final turnSpeeds = SessionTurnSpeedModel.collectFromEvents(events);
    final entries = <SessionConversationEntry>[];

    for (var index = 0; index < pendingEntries.length; index++) {
      final pending = pendingEntries[index];
      if (pending is _PendingStandaloneEntry) {
        entries.add(SessionConversationMessageEntry(pending.message));
        continue;
      }

      final turn = pending as _PendingTurnEntry;
      final nextTurn = _nextTurn(pendingEntries, index + 1);
      entries.add(
        _buildTurnEntry(
          pending: turn,
          nextTurn: nextTurn,
          windows: windows,
          turnSpeeds: turnSpeeds,
          activeTurnId: activeTurnId,
          activeTurnStartedAt: activeTurnStartedAt,
          sessionStatus: sessionStatus,
          now: now,
          isLastTurn: _nextTurn(pendingEntries, index + 1) == null,
          turnFileCounts: turnFileCounts,
          turnFileChanges: turnFileChanges,
        ),
      );
    }

    return List.unmodifiable(entries);
  }

  List<_PendingEntry> _partitionMessages(
    List<ChatMessageModel> messages,
    Set<String> hiddenMessageIds,
  ) {
    final entries = <_PendingEntry>[];
    _PendingTurnEntry? currentTurn;

    for (final message in messages) {
      if (message.isUser) {
        if (currentTurn != null) {
          entries.add(currentTurn);
        }
        currentTurn = _PendingTurnEntry(
          userMessage: message,
          showUserMessage: !hiddenMessageIds.contains(message.id),
        );
        continue;
      }

      if (currentTurn != null) {
        currentTurn.messages.add(message);
      } else if (!hiddenMessageIds.contains(message.id)) {
        entries.add(_PendingStandaloneEntry(message));
      }
    }

    if (currentTurn != null) {
      entries.add(currentTurn);
    }
    return entries;
  }

  SessionConversationTurnEntry _buildTurnEntry({
    required _PendingTurnEntry pending,
    required _PendingTurnEntry? nextTurn,
    required Map<String, _TurnWindow> windows,
    required Map<String, SessionTurnSpeedModel> turnSpeeds,
    required String? activeTurnId,
    required DateTime? activeTurnStartedAt,
    required String sessionStatus,
    required DateTime now,
    required bool isLastTurn,
    required Map<String, int> turnFileCounts,
    required Map<String, SessionTurnFileChangesModel> turnFileChanges,
  }) {
    final turnId = _resolveTurnId(
      pending: pending,
      nextTurn: nextTurn,
      windows: windows.values,
      activeTurnId: activeTurnId,
      sessionStatus: sessionStatus,
      isLastTurn: isLastTurn,
    );
    final window = turnId == null ? null : windows[turnId];
    // 文件摘要必须与当前轮次精确匹配，不能跨轮回退到相邻回答。
    final turnFileSummary = turnId == null ? null : turnFileChanges[turnId];
    final reportedFileCount = turnId == null ? null : turnFileCounts[turnId];
    final normalizedFileCount = _maxInt(
      reportedFileCount ?? 0,
      turnFileSummary?.totalCount ?? 0,
    );
    final status = _resolveStatus(
      window: window,
      turnId: turnId,
      activeTurnId: activeTurnId,
      sessionStatus: sessionStatus,
      isLastTurn: isLastTurn,
    );
    final isRunning = status == SessionConversationTurnStatus.running;
    final visibleMessages = pending.messages
        .where(_hasVisibleContent)
        .toList(growable: false);
    final actionMessages = <ChatMessageModel>[];
    final stageMessages = <ChatMessageModel>[];
    for (final message in visibleMessages) {
      // 插话是待确认的用户操作，计划卡片和发送反馈不能随执行过程一起收起。
      if (message.isPendingSteering ||
          message.isInputRequest ||
          message.isScheduleDraft ||
          message.isScheduleRunResult ||
          message.isPlan) {
        actionMessages.add(message);
      } else {
        stageMessages.add(message);
      }
    }
    final finalAnswer = _resolveFinalAnswer(stageMessages, isRunning);
    final stages = _buildStages(
      visibleMessages: stageMessages,
      finalAnswer: finalAnswer,
      isRunning: isRunning,
      turnCompletedAt: window?.completedAt,
      now: now,
    );

    final elapsed = _resolveElapsed(
      pending: pending,
      visibleMessages: visibleMessages,
      window: window,
      isRunning: isRunning,
      activeTurnStartedAt: activeTurnStartedAt,
      now: now,
    );
    final turnSpeed =
        !isRunning &&
            finalAnswer != null &&
            finalAnswer.isComplete &&
            turnId != null
        ? turnSpeeds[turnId]
        : null;
    return SessionConversationTurnEntry(
      id: turnId ?? 'turn-${pending.userMessage.id}',
      userMessage: pending.userMessage,
      showUserMessage: pending.showUserMessage,
      stages: stages,
      actionMessages: List.unmodifiable(actionMessages),
      finalAnswer: finalAnswer,
      elapsed: elapsed.value,
      status: status,
      isRunning: isRunning,
      turnFileCount: normalizedFileCount > 0 ? normalizedFileCount : null,
      turnFileChanges: turnFileSummary,
      turnSpeed: turnSpeed,
      runningSince: elapsed.runningSince,
      runningLimit: elapsed.runningLimit,
    );
  }

  List<SessionConversationStage> _buildStages({
    required List<ChatMessageModel> visibleMessages,
    required ChatMessageModel? finalAnswer,
    required bool isRunning,
    required DateTime? turnCompletedAt,
    required DateTime now,
  }) {
    final pendingStages = <_PendingStage>[];
    _PendingStage? currentStage;

    for (final message in visibleMessages) {
      if (identical(message, finalAnswer)) {
        continue;
      }
      // 发起工具独立成段；后续工具与助手回复不能吸附到它的阶段中。
      if (isAgentLaunchMessage(message)) {
        final launchStage = _PendingStage(
          id: message.id,
          firstMessage: message,
        );
        launchStage.processMessages.add(message);
        pendingStages.add(launchStage);
        currentStage = null;
        continue;
      }
      if (message.isAssistant) {
        currentStage = _PendingStage(
          id: message.id,
          firstMessage: message,
          assistantMessage: message,
        );
        pendingStages.add(currentStage);
        continue;
      }

      // 极少数旧事件会先出现命令、再出现助手说明，先建立无说明阶段保留顺序。
      if (currentStage == null) {
        currentStage = _PendingStage(id: message.id, firstMessage: message);
        pendingStages.add(currentStage);
      }
      currentStage.processMessages.add(message);
      currentStage.lastMessage = message;
    }

    // 失败或取消终态只归属到最后一个真正包含操作事件的阶段。
    var summaryStageIndex = -1;
    for (var index = pendingStages.length - 1; index >= 0; index--) {
      if (pendingStages[index].processMessages.any(
        (message) => !isAgentLaunchMessage(message),
      )) {
        summaryStageIndex = index;
        break;
      }
    }

    return List.unmodifiable([
      for (var index = 0; index < pendingStages.length; index++)
        _buildStage(
          stage: pendingStages[index],
          elapsed: _resolveStageElapsed(
            stage: pendingStages[index],
            nextStage: index + 1 < pendingStages.length
                ? pendingStages[index + 1]
                : null,
            finalAnswer: finalAnswer,
            turnCompletedAt: turnCompletedAt,
            isRunning: isRunning && index == pendingStages.length - 1,
            now: now,
          ),
          isCurrent: isRunning && index == pendingStages.length - 1,
          showsTurnSummary: index == summaryStageIndex,
        ),
    ]);
  }

  SessionConversationStage _buildStage({
    required _PendingStage stage,
    required _ResolvedElapsed elapsed,
    required bool isCurrent,
    required bool showsTurnSummary,
  }) {
    return SessionConversationStage(
      id: stage.id,
      assistantMessage: stage.assistantMessage,
      processMessages: List.unmodifiable(stage.processMessages),
      elapsed: elapsed.value,
      isCurrent: isCurrent,
      showsTurnSummary: showsTurnSummary,
      runningSince: elapsed.runningSince,
      runningLimit: elapsed.runningLimit,
    );
  }

  _ResolvedElapsed _resolveStageElapsed({
    required _PendingStage stage,
    required _PendingStage? nextStage,
    required ChatMessageModel? finalAnswer,
    required DateTime? turnCompletedAt,
    required bool isRunning,
    required DateTime now,
  }) {
    final startedAt = _parseTimestamp(stage.firstMessage.timestamp);
    final fixedEnd = nextStage == null
        ? _parseTimestamp(finalAnswer?.timestamp ?? '') ?? turnCompletedAt
        : _parseTimestamp(nextStage.firstMessage.timestamp);
    final ticking = fixedEnd == null && isRunning;
    final endedAt =
        fixedEnd ??
        (ticking ? now.toUtc() : _parseTimestamp(stage.lastMessage.timestamp));
    if (startedAt == null || endedAt == null) {
      return const _ResolvedElapsed(null);
    }

    final elapsed = endedAt.difference(startedAt);
    // 阶段依赖历史消息时间，逆序或异常超长时隐藏比展示错误数字更可靠。
    final value = elapsed.isNegative || elapsed > _maximumFallbackElapsed
        ? null
        : elapsed;
    if (!ticking) {
      return _ResolvedElapsed(value);
    }
    // 逆序时间戳在分组时就判定为不可信，后续计时也保持隐藏。
    if (elapsed.isNegative) {
      return const _ResolvedElapsed(null);
    }
    return _ResolvedElapsed(
      value,
      runningSince: startedAt,
      runningLimit: _maximumFallbackElapsed,
    );
  }

  String? _resolveTurnId({
    required _PendingTurnEntry pending,
    required _PendingTurnEntry? nextTurn,
    required Iterable<_TurnWindow> windows,
    required String? activeTurnId,
    required String sessionStatus,
    required bool isLastTurn,
  }) {
    for (final message in pending.messages.reversed) {
      final messageTurnId = message.turnId?.trim() ?? '';
      if (messageTurnId.isNotEmpty) {
        return messageTurnId;
      }
    }

    final normalizedActiveTurnId = activeTurnId?.trim() ?? '';
    if (isLastTurn &&
        normalizedActiveTurnId.isNotEmpty &&
        _isActiveSessionStatus(sessionStatus)) {
      return normalizedActiveTurnId;
    }

    final userAt = _parseTimestamp(pending.userMessage.timestamp);
    final nextUserAt = nextTurn == null
        ? null
        : _parseTimestamp(nextTurn.userMessage.timestamp);
    if (userAt == null) {
      return null;
    }

    final candidates =
        windows
            .where((window) {
              final startedAt = window.startedAt;
              if (startedAt == null || startedAt.isBefore(userAt)) {
                return false;
              }
              return nextUserAt == null || startedAt.isBefore(nextUserAt);
            })
            .toList(growable: false)
          ..sort((left, right) => left.startedAt!.compareTo(right.startedAt!));
    return candidates.isEmpty ? null : candidates.first.id;
  }
}
