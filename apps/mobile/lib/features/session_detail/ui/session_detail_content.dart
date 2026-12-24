part of '../../../screens/session_detail_screen.dart';

extension _SessionDetailContent on _SessionDetailScreenState {
  Widget _buildContent(BuildContext context) {
    _detail.imageGallery.observe(
      session: _session,
      revision: _detail.data.conversationState.revision,
      messages: _detail.data.conversationMessages,
      ready: !_detail.data.loading,
      before: _detail.data.conversationState.canLoadOlderEvents
          ? _detail.data.conversationState.nextEventsBefore
          : null,
      timelineCursor: _detail.data.conversationState.canLoadOlderTimeline
          ? _detail.data.conversationState.timeline.nextCursor
          : null,
    );

    final displaySubagentSnapshot = _detail.displaySubagents();
    final conversationEntries = _detail.conversationProjection.project(
      displayAgents: displaySubagentSnapshot?.agents ?? const [],
      revision: _detail.data.conversationState.revision,
      messages: _detail.data.conversationMessages,
      turnEvents: _detail.data.events,
      activeTurnId: _detail.currentSession.activeTurnId,
      activeTurnStartedAt: _status.activeTurnStartedAt,
      sessionStatus: _detail.currentSession.status,
      // 运行中耗时由展示层按时钟计算，分组只需要一个与秒数无关的参考时间。
      now: _detail.workspace.clock.value,
      hiddenMessageIds: {'prompt-${_detail.currentSession.id}'},
      // Store 顶层摘要是快照、Events、Timeline 与实时增量合并后的权威结果。
      // Codex 会话允许 Timeline 为空，不能让 Timeline 是否有 item 决定文件清单是否展示。
      turnFileCounts: _detail.data.conversationState.turnFileCounts,
      turnFileChanges: _detail.data.conversationState.turnFileChanges,
    );
    final planSnapshot = _detail.data.planSnapshot;
    final isTerminalSession =
        _detail.currentSession.status == 'completed' ||
        _detail.currentSession.status == 'failed' ||
        _detail.currentSession.status == 'cancelled';
    // 进行中且未终态时使用顶部计划浮窗，同时隐藏流水中同 ID 卡片；执行完成后顶部收起，卡片自动留在流水中。
    final activeFloatingPlan =
        !_detail.currentSession.isAssistant &&
            !isTerminalSession &&
            planSnapshot != null &&
            !planSnapshot.isEmpty &&
            !planSnapshot.isCompleted
        ? planSnapshot
        : null;
    final hiddenPlanMessageId = activeFloatingPlan == null
        ? null
        : 'plan-${activeFloatingPlan.canonicalKey}';
    bool isStageProcessExpanded(SessionConversationStage stage) =>
        _stageProcessExpanded[stage.id] ?? false;
    final conversationRows = _detail.conversationRenderProjection.project(
      entries: conversationEntries,
      isStageProcessExpanded: isStageProcessExpanded,
      hiddenPlanMessageId: hiddenPlanMessageId,
    );
    final activeConversationRowIds = conversationRows
        .map((row) => row.id)
        .toSet();
    _detail.conversationRowKeyRegistry.removeWhere(
      (rowId, _) => !activeConversationRowIds.contains(rowId),
    );
    final conversationRowKeys = [
      for (final row in conversationRows)
        _detail.conversationRowKeyRegistry.putIfAbsent(
          row.id,
          () => HistoryConversationEntryKey(_detail.currentSession.id, row.id),
        ),
    ];
    _detail.conversationMessageKeys = {
      for (var index = 0; index < conversationRows.length; index += 1)
        if (conversationRows[index] case SessionConversationMessageRow(
          :final message,
        ))
          message.id: conversationRowKeys[index],
    };
    final runningTurnEntry = _status.runningTurnEntry(conversationEntries);
    _detail.workspace.elapsedAt = runningTurnEntry?.elapsedAt;
    final controls = SessionRuntimeControls(
      _detail.runtime,
      _session,
      _status.modelLabelText,
      _detail.data.tokenUsage,
      _detail.forkingSession,
      _updateRuntimeConfig,
    );
    final subagentSnapshot = _detail.data.subagentSnapshot;
    final showPlanPanel = activeFloatingPlan != null;
    final messageListTopPadding =
        12.0 + (showPlanPanel ? (_planPanelCollapsed ? 44.0 : 118.0) : 0.0);

    final content = InputRequestScope(
      controller: _detail.pending.inputRequestController,
      onOpen: _openInputRequest,
      child: SessionDetailScaffold(
        showAppBar: widget.showAppBar,
        onOpenSessionList: widget.onOpenSessionList,
        title: _status.compactPromptPreview(
          _detail.currentSession.displayTitle,
        ),
        workspaceBranch: _detail.workspace.branch,
        titleAccessory: widget.titleAccessory,
        onScrollToTop: _detail.positionController.scrollToTop,
        canInterruptTurn: _detail.canInterruptTurn,
        showInterruptProgress: _detail.turn.showInterruptProgress,
        onInterruptTurn: () => unawaited(_detail.turn.interruptCurrentTurn()),
        onSearchMessages: _openMessageSearch,
        searchToolbar: _detail.actions.searchOpen
            ? SessionInlineMessageSearch(
                key: const ValueKey('session-inline-message-search'),
                hasMoreOlder: _detail.data.conversationState.canLoadOlder,
                search: (query) => _detail.messageSearchService.search(
                  messages: _detail.data.conversationMessages,
                  query: query,
                ),
                syncOlder: _syncOlderMessageSearch,
                onSelected: _jumpToSearchHit,
                onClose: _detail.actions.closeMessageSearch,
              )
            : null,
        actionsAnchor: _actionsAnchor,
        onOpenActions: _openSessionActionSheet,
        onOpenAddActionsWithContext: _openSessionAddSheet,
        onOpenSession: widget.onOpenSessionId,
        canBranchMessage: _canBranchMessage,
        onBranchMessage: (message) =>
            unawaited(_branchSession(lastTurnId: message.turnId)),
        onOpenBranchSource: _detail.currentSession.isBranch
            ? () => unawaited(_openBranchSource())
            : null,
        onOpenPendingActions: _openPendingSheet,
        pendingApprovalCount: _detail.pending.approvals
            .where((item) => item.isPending)
            .length,
        pendingInputCount: _detail.pending.inputRequests
            .where((item) => item.isPending)
            .length,
        inputController: _followUpController,
        canSubmitFollowUp: _detail.canSubmitFollowUp,
        submittingPrompt: _detail.turn.submittingPrompt,
        statusText: _status.inputStatusText,
        elapsedText: _status.inputElapsedTextAt(
          runningTurnEntry,
          _detail.workspace.clock.value,
        ),
        turnElapsed: _detail.workspace.turnElapsed,
        elapsedClock: runningTurnEntry?.runningSince == null
            ? null
            : _detail.workspace.clock,
        elapsedTextAt: runningTurnEntry?.runningSince == null
            ? null
            : (now) => _status.inputElapsedTextAt(runningTurnEntry, now),
        fastModeActive:
            _detail.runtime.providerCapabilities.runtimeConfig.serviceTier &&
            _detail.currentSession.serviceTier == 'fast',
        ultraModeActive:
            _detail
                .runtime
                .providerCapabilities
                .runtimeConfig
                .reasoningEffort &&
            _detail.currentSession.reasoningEffort?.trim().toLowerCase() ==
                'ultra',
        runtimeConfigControl: controls.config,
        permissionControl: controls.permission(context),
        mascotState: _status.sessionMascotState,
        inputActionLabel: _status.inputActionLabel,
        onSubmitFollowUp: _detail.turn.submitFollowUp,
        attachments: _detail.attachments,
        onRemoveAttachment: (i) {
          if (!_detail.turn.submittingPrompt) {
            _detail.attachments.removeAttachmentAt(i);
          }
        },
        onRemoveWorkspaceFileRef: _detail.currentSession.isAssistant
            ? null
            : (i) {
                if (!_detail.turn.submittingPrompt) {
                  _detail.attachments.removeWorkspaceFileRefAt(i);
                }
              },
        loading: _detail.data.loading,
        session: _session,
        errorMessage: _detail.data.errorMessage,
        conversationRows: conversationRows,
        images: _detail.imageGallery.images,
        onRetryImageHistory: _detail.imageGallery.hasHistoryError
            ? _detail.imageGallery.retryHistory
            : null,
        onRequestImageHistory: _detail.imageGallery.requestHistoryScan,
        onToggleStageProcess: (row) {
          final stage = row.stage;
          _refreshView(() {
            final current = _stageProcessExpanded[stage.id] ?? false;
            _stageProcessExpanded[stage.id] = !current;
          });
        },
        isTurnFileListExpanded: _expandedTurnFileLists.contains,
        onToggleTurnFileList: (turnId) {
          _refreshView(() {
            if (!_expandedTurnFileLists.remove(turnId)) {
              _expandedTurnFileLists.add(turnId);
            }
          });
        },
        onOpenTurnFile: (file) => unawaited(_openTurnFileDiff(file)),
        onUndoTurnFiles: _detail.currentSession.isAssistant
            ? null
            : (turnId) => unawaited(_openTurnFileUndo(turnId)),
        turnFileUndoEnabled: !isRunningLikeStatus(
          _detail.currentSession.status,
        ),
        undoneFileTurns: _detail.actions.undoneFileTurns,
        onReviewAllFiles: () => unawaited(
          _openWorkspaceFileBrowser(
            initialTab: WorkspaceFileBrowserInitialTab.changes,
          ),
        ),
        onRetry: _detail.retry,
        onBack: () => Navigator.of(context).maybePop(),
        canLoadOlderEvents: _detail.canLoadOlderEventsFromPull,
        onTopRefresh: _detail.handleMessageListTopRefresh,
        positionController: _detail.positionController,
        conversationListKey: _conversationListKey,
        conversationEntryKeys: conversationRowKeys,
        messageListTopPadding: messageListTopPadding,
        loadingOlderEvents: _detail.data.loadingOlderEvents,
        messageSyncFeedback: _detail.live.sessionSyncScheduler.feedback,
        hasMoreOlderEvents: _detail.hasMoreOlderContent,
        hasLoadedOlderEvents: _detail.data.hasLoadedOlderEvents,
        onLoadOlderEvents: _detail.handleMessageListTopRefresh,
        gatewayConfig: widget.config,
        namespaceId: widget.namespaceId,
        sessionId: _detail.currentSession.id,
        planSnapshot: activeFloatingPlan,
        subagentSnapshot: _detail.currentSession.isAssistant
            ? null
            : subagentSnapshot,
        displaySubagentSnapshot: _detail.currentSession.isAssistant
            ? null
            : displaySubagentSnapshot,
        subagentLiveEvents: _detail.subagentEventController.stream,
        planPanelCollapsed: _planPanelCollapsed,
        onTogglePlanCollapsed: () {
          _refreshView(() {
            _planPanelCollapsed = !_planPanelCollapsed;
          });
        },
        searchTargetTimestamp: _detail.actions.searchTargetTimestamp,
        searchTargetKey: _searchTargetKey,
      ),
    );
    return PermissionSettingsScope(
      onOpenSettings: () => AppRouter.openSettings(
        context,
        (_) => AgentProviderListScreen(
          namespaceId: widget.namespaceId,
          config: widget.config,
          gatewayApi: _detail.gatewayApi,
          repository: _detail.agentProviderRepository,
        ),
      ),
      child: MessageReeditScope(
        controller: _followUpController,
        target: widget.initialSession.id,
        running: _detail.data.isSessionRunning,
        blocked:
            _detail.turn.submittingPrompt || _detail.turn.showInterruptProgress,
        stop: _detail.turn.interruptCurrentTurn,
        child: content,
      ),
    );
  }
}
