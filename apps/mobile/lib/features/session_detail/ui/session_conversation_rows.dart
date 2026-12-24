part of 'session_conversation_viewport_view.dart';

extension _ViewportRows on _SessionConversationViewportState {
  Future<void> _stopAgents(List<String> ids) async {
    final message = await _coordinator.stopAgents(ids, (count) async {
      return await showDialog<bool>(
            context: context,
            builder: (context) => AlertDialog(
              title: Text(
                context.tr(count == 1 ? '停止此 Agent？' : '停止全部子 Agent？'),
              ),
              content: Text(context.tr('只停止所选子 Agent，主会话将继续运行。')),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(context, false),
                  child: Text(context.tr('取消')),
                ),
                TextButton(
                  style: TextButton.styleFrom(
                    foregroundColor: Theme.of(context).colorScheme.error,
                  ),
                  onPressed: () => Navigator.pop(context, true),
                  child: Text(context.tr('停止')),
                ),
              ],
            ),
          ) ??
          false;
    });
    if (mounted && message != null) {
      AppToast.show(context, context.tr(message));
    }
  }

  Widget _buildAgentPanel(SessionAgentRelationshipEntry entry) =>
      ListenableBuilder(
        listenable: _coordinator.subagentStop,
        builder: (context, _) => SessionAgentRelationshipPanel(
          agents: entry.agents,
          targetAgentId: _coordinator.targetAgentId,
          targetKey: _coordinator.targetAgentKey,
          isLegacyTurnGroup: entry.isLegacyTurnGroup,
          expanded: !_coordinator.collapsedAgentPanels.contains(entry.id),
          showCompleted: _coordinator.expandedCompletedAgents.contains(
            entry.id,
          ),
          onToggle: () => _update(() {
            if (!_coordinator.collapsedAgentPanels.remove(entry.id)) {
              _coordinator.collapsedAgentPanels.add(entry.id);
            }
          }),
          onToggleCompleted: () => _update(() {
            if (!_coordinator.expandedCompletedAgents.remove(entry.id)) {
              _coordinator.expandedCompletedAgents.add(entry.id);
            }
          }),
          stopStatus: _coordinator.subagentStop.status,
          onStop: (ids) => unawaited(_stopAgents(ids)),
          onOpen: _openAgentDetail,
        ),
      );

  void _openAgentDetail(SessionSubagentModel agent) {
    showAppModalBottomSheet<void>(
      context: context,
      useRootNavigator: true,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => SessionSubagentDetailSheet(
        config: widget.gatewayConfig,
        sessionId: widget.sessionId,
        namespaceId: widget.namespaceId,
        agent: agent,
        liveEvents: widget.subagentLiveEvents,
        gatewayApi: widget.gatewayApi,
        stopStatus: _coordinator.subagentStop.status,
        onStop: (ids) => unawaited(_stopAgents(ids)),
        stopListenable: _coordinator.subagentStop,
      ),
    );
  }

  Widget _buildImageRail(BoxConstraints constraints, double messageTop) {
    final top = math.max(
      messageTop,
      _showPlanPanel
          ? widget.topNavigationInset + (_planPanelHeight ?? 0) + 18
          : 0.0,
    );
    // 小屏与横屏给输入栏、导航和消息操作保留触控空间。
    final height = math.min(
      constraints.maxHeight <= 480 ? constraints.maxHeight * 0.36 : 300.0,
      math.max(0.0, constraints.maxHeight - top - 76),
    );
    final center = (constraints.maxHeight / 2).clamp(
      top + height / 2,
      math.max(top + height / 2, constraints.maxHeight - 76 - height / 2),
    );
    return Positioned(
      right: 0,
      top: center - height / 2,
      // 仅在局部 Builder 订阅键盘显隐状态，键盘动画期间不再触发整张消息列表重建。
      child: Builder(
        builder: (context) => SessionImageRail(
          key: ValueKey('${widget.namespaceId}:${widget.sessionId}'),
          images: widget.images,
          gatewayConfig: widget.gatewayConfig,
          namespaceId: widget.namespaceId,
          sessionId: widget.sessionId,
          collapseRequests: _coordinator.imageRailCollapseRequests,
          onRetryHistory: widget.onRetryImageHistory,
          onRequestHistory: widget.onRequestImageHistory,
          suppressed:
              widget.suppressImages ||
              (_showPlanPanel && _planPanelHeight == null) ||
              (_showPlanPanel && !widget.planPanelCollapsed) ||
              SessionKeyboardVisibilityScope.maybeOf(context) ||
              MediaQuery.viewInsetsOf(context).bottom > 0,
          maxHeight: height,
        ),
      ),
    );
  }

  Widget _row(
    BuildContext context,
    int index,
    List<GlobalKey> entryKeys,
    RemoteSessionModel? branch,
    int branchRowIndex,
  ) {
    final entry = _coordinator.agentEntries[index];
    final sourceIndex = entry.sourceIndex;
    if (sourceIndex == null) {
      return KeyedSubtree(
        key: entryKeys[index],
        child: _buildAgentPanel(entry),
      );
    }
    final row = widget.conversationRows[sourceIndex];
    final rowView = switch (row) {
      SessionConversationMessageRow(
        :final message,
        :final completedAnswer,
        :final turnSpeed,
      ) =>
        SessionConversationMessageView(
          key: ValueKey('conversation-message-${message.id}'),
          message: message,
          turnSpeed: turnSpeed,
          gatewayConfig: widget.gatewayConfig,
          namespaceId: widget.namespaceId,
          sessionId: widget.sessionId,
          onOpenSession: widget.onOpenSession,
          onBranch:
              widget.canBranchMessage?.call(message, completedAnswer) == true
              ? () => widget.onBranchMessage?.call(message)
              : null,
        ),
      SessionConversationProcessHeaderRow() => SessionThinkingProcessHeader(
        key: ValueKey('thinking-header-${row.stage.id}'),
        expanded: row.expanded,
        elapsed: row.stage.elapsed,
        status: row.status,
        summary: SessionProcessSummary.fromMessages(row.stage.processMessages),
        onToggle: () => widget.onToggleStageProcess(row),
        elapsedAt: row.stage.runningSince == null ? null : row.stage.elapsedAt,
        clock: widget.elapsedClock,
      ),
      SessionConversationProcessMessageRow() =>
        SessionThinkingProcessMessageView(
          key: ValueKey('thinking-row-${row.id}'),
          message: row.message,
          isFirst: row.isFirst,
          isLast: row.isLast,
          gatewayConfig: widget.gatewayConfig,
          namespaceId: widget.namespaceId,
          sessionId: widget.sessionId,
          onOpenSession: widget.onOpenSession,
        ),
      SessionConversationTurnFilesRow() => SessionTurnFileList(
        key: ValueKey('turn-files-${row.turnId}'),
        turnId: row.turnId,
        totalCount: row.totalCount,
        summary: row.summary,
        expanded: widget.isTurnFileListExpanded(row.turnId),
        onToggle: () => widget.onToggleTurnFileList(row.turnId),
        onOpenFile: widget.onOpenTurnFile,
        onReviewAll: widget.onReviewAllFiles,
        onUndo: widget.onUndoTurnFiles == null
            ? null
            : () => widget.onUndoTurnFiles!(row.turnId),
        undoEnabled: widget.turnFileUndoEnabled,
        undone: widget.undoneFileTurns.contains(row.turnId),
      ),
    };
    final completedRowView = branch != null && sourceIndex == branchRowIndex
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              rowView,
              SessionBranchOrigin(
                session: branch,
                onOpenSource: widget.onOpenBranchSource,
              ),
            ],
          )
        : rowView;
    final Widget decoratedRowView;
    if (!_rowContainsTimestamp(row, widget.searchTargetTimestamp)) {
      decoratedRowView = completedRowView;
    } else {
      final colorScheme = Theme.of(context).colorScheme;
      decoratedRowView = AnimatedContainer(
        key: widget.searchTargetKey,
        duration: AppMotion.resolve(context, AppMotion.standard),
        curve: AppMotion.stateCurve,
        decoration: BoxDecoration(
          color: colorScheme.primaryContainer.withValues(alpha: 0.22),
          border: Border.all(
            color: colorScheme.primary.withValues(alpha: 0.35),
          ),
          borderRadius: BorderRadius.circular(6),
        ),
        child: completedRowView,
      );
    }
    return KeyedSubtree(key: entryKeys[index], child: decoratedRowView);
  }
}

bool _rowContainsTimestamp(
  SessionConversationRenderRow row,
  String? targetTimestamp,
) {
  if (targetTimestamp == null || targetTimestamp.isEmpty) {
    return false;
  }
  return switch (row) {
    SessionConversationMessageRow(:final message) ||
    SessionConversationProcessMessageRow(
      :final message,
    ) => message.timestamp == targetTimestamp,
    SessionConversationProcessHeaderRow() ||
    SessionConversationTurnFilesRow() => false,
  };
}

extension _ViewportJump on _SessionConversationViewportState {
  Widget _jumpButton(BuildContext context) => Positioned.fill(
    child: LayoutBuilder(
      builder: (context, constraints) {
        final keyboardOpen = SessionKeyboardVisibilityScope.maybeOf(context);
        return ListenableBuilder(
          listenable: Listenable.merge([
            widget.positionController,
            _dockHeightListenable,
          ]),
          builder: (context, child) {
            final dockHeight = _dockHeightListenable.value;
            final remainingHeight = constraints.maxHeight - dockHeight;
            final narrowKeyboard = keyboardOpen && remainingHeight < 220;

            final posController = widget.positionController;
            double distanceToBottom = 0;
            if (posController.scrollController.hasClients) {
              final pos = posController.scrollController.position;
              if (pos.hasContentDimensions && pos.hasPixels) {
                distanceToBottom = (pos.maxScrollExtent - pos.pixels)
                    .clamp(0.0, double.infinity)
                    .toDouble();
              }
            }
            if (!posController.showScrollToLatest || distanceToBottom <= 40) {
              _jumpButtonVisible = false;
            } else if (!_jumpButtonVisible && distanceToBottom > 160) {
              _jumpButtonVisible = true;
            }

            final show = _jumpButtonVisible && !narrowKeyboard;
            return Align(
              alignment: Alignment.bottomRight,
              child: Padding(
                padding: EdgeInsets.only(
                  right: AppLayoutTokens.spaceLg,
                  bottom: dockHeight + 8,
                ),
                child: IgnorePointer(
                  ignoring: !show,
                  child: AnimatedSlide(
                    offset: show ? Offset.zero : const Offset(0, 1.4),
                    duration: AppMotion.resolve(context, AppMotion.standard),
                    curve: AppMotion.enterCurve,
                    child: AnimatedOpacity(
                      opacity: show ? 1 : 0,
                      duration: AppMotion.resolve(context, AppMotion.standard),
                      child: child,
                    ),
                  ),
                ),
              ),
            );
          },
          child: AppFloatingJumpBottomButton(
            label: context.trCompact('回到最新'),
            onPressed: () {
              AppHaptics.tick();
              widget.positionController.scrollToLatest();
            },
          ),
        );
      },
    ),
  );
}
