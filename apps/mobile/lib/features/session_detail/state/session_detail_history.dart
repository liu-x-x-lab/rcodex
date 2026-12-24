part of 'session_detail_coordinator.dart';

extension SessionDetailHistory on SessionDetailCoordinator {
  Future<void> _initializeSessionData() async {
    if (!active) {
      return;
    }
    await _sync.loadInitialData(
      useIncrementalRefresh: data.restoredFromCache,
      followLatestAfterLoad: true,
    );
  }

  bool _isInitialPromptMessage(ChatMessageModel message) {
    return message.id == 'prompt-${_session.id}' &&
        message.isUser &&
        message.text.trim() == _session.prompt.trim();
  }

  List<ChatMessageModel> messagesForDisplay(List<ChatMessageModel> messages) {
    return messages
        .where((message) => !_isInitialPromptMessage(message))
        .toList(growable: false);
  }

  Future<void> refreshWorkspaceBranch({bool force = false}) =>
      workspace.refresh(_session, force: force);
  Future<void> loadOlderEvents() async {
    if (!active ||
        turn.reconcilingSubmissionSession ||
        data.loadingOlderEvents ||
        !data.conversationState.canLoadOlder) {
      return;
    }
    // 排队也属于用户的本次加载操作：立即更新同一个 Store 的 Loading，
    // 由唯一调度器实际读页，避免慢最近页在途时点击后毫无反馈。
    _change(() => _conversationStore.beginOlderRequest());
    await live.scheduleSessionSync(
      const SessionSyncRequest(olderHistory: true),
      force: true,
    );
  }

  Future<void> _readOlderEvents() => SessionHistoryReader(
    gatewayApi: gatewayApi,
    config: input.config,
    sessionId: input.initialSession.id,
    conversationStore: _conversationStore,
    showRawEvents: data.showRawEvents,
    current: () => _session,
    drafts: () => data.pendingScheduleDrafts,
    alive: () => active,
    pause: positionController.pauseForUserReading,
    frame: () => _scheduler.endOfFrame,
    refresh: _refreshDetail,
    apply: (plan, agents, usage) {
      _change(() {
        data.planSnapshot = plan;
        data.subagentSnapshot = agents;
        data.tokenUsage = usage ?? data.tokenUsage;
      });
      _cache.saveDetailCache();
    },
    friendlyErrorMessage: data.friendlyErrorMessage,
    messagesForDisplay: messagesForDisplay,
  ).readOlderEvents();
  Future<void> handleMessageListTopRefresh() {
    final current = _messageListTopLoadInFlight;
    if (current != null) {
      return current;
    }

    late final Future<void> next;
    next = _loadMessageListTop().whenComplete(() {
      if (identical(_messageListTopLoadInFlight, next)) {
        _messageListTopLoadInFlight = null;
      }
    });
    _messageListTopLoadInFlight = next;
    return next;
  }

  Future<void> _loadMessageListTop() async {
    if (canLoadOlderEventsFromPull) {
      await loadOlderEvents();
    }
  }

  bool get canLoadOlderEventsFromPull =>
      !data.loadingOlderEvents && data.conversationState.canLoadOlder;

  bool get hasMoreOlderContent => data.conversationState.canLoadOlder;

  void _handleMessageListUpdated({bool forceScrollToBottom = false}) {
    positionController.handleConversationChanged(
      loadingOlder: data.loadingOlderEvents,
      forceFollow: forceScrollToBottom,
    );
  }

  void _syncTurnElapsedTimer() {
    workspace.syncTimer(
      data.isSessionRunning || _session.status == 'waiting-approval',
      onStopped: refreshWorkspaceBranch,
    );
  }

  void _applyLiveConversationBatch(SessionLiveEventBatch batch) {
    if (!active) {
      return;
    }
    final changed = _conversationStore.applyLiveBatch(
      session: _session,
      events: batch.events,
      timeline: batch.timeline,
      removeMessageIds: batch.removeMessageIds,
      turnFileCounts: batch.timeline.turnFileCounts,
      turnFileChanges: batch.timeline.turnFileChanges,
    );
    if (!changed) {
      return;
    }

    var tokenUsage = data.tokenUsage;
    var refreshPlan = false;
    var refreshSubagents = false;
    for (final event in batch.events) {
      tokenUsage = SessionDetailStateReducer.mergeTokenUsageEvent(
        tokenUsage,
        event,
      );
      refreshPlan =
          refreshPlan ||
          event.type == 'session-plan-updated' ||
          event.type == 'session-finished' ||
          (event.type == 'session-output' &&
              event.payload?['eventType'] == 'turn/plan/updated');
      refreshSubagents =
          refreshSubagents ||
          event.type == 'session-subagents-updated' ||
          event.type == 'session-finished' ||
          (event.type == 'session-output' &&
              event.payload?['jsonPayload'] is Map &&
              (event.payload!['jsonPayload'] as Map)['item'] is Map &&
              ((event.payload!['jsonPayload'] as Map)['item'] as Map)['type'] ==
                  'collabAgentToolCall');
    }
    refreshPlan =
        refreshPlan || batch.timeline.items.any((item) => item.kind == 'todo');

    _change(() {
      data.tokenUsage = tokenUsage;
      if (refreshPlan) {
        data.planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
          data.events,
          timelineItems: data.conversationTimeline.items,
          completeIfTerminalSession: _session.status == 'completed',
        );
      }
      if (refreshSubagents) {
        data.subagentSnapshot =
            SessionDetailStateReducer.subagentSnapshotFromEvents(data.events);
      }
    });
    if (data.awaitingFirstReplyHaptic) {
      final nonEmptyAssistantCount = data.conversationMessages
          .where((item) => item.isAssistant && item.text.trim().isNotEmpty)
          .length;
      if (nonEmptyAssistantCount > data.firstReplyBaselineAssistantCount) {
        data.awaitingFirstReplyHaptic = false;
        if (active &&
            _view.routeVisible &&
            _appLifecycleState == AppLifecycleState.resumed) {
          AppHaptics.tick();
        }
      } else if (!data.isSessionRunning &&
          _session.status != 'waiting-approval') {
        data.awaitingFirstReplyHaptic = false;
      }
    }
    _cache.saveDetailCache();
    _handleMessageListUpdated();
  }

  Future<void> _syncWakelockState() async {
    final shouldKeepAwake =
        active &&
        _view.routeVisible &&
        _scheduler.lifecycleState == AppLifecycleState.resumed &&
        data.isSessionRunning;
    if (shouldKeepAwake) {
      await WakelockPlus.enable();
      return;
    }

    await WakelockPlus.disable();
  }
}
