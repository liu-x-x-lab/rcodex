part of 'session_subagent_detail_sheet_view.dart';

extension _Timeline on _SessionSubagentDetailSheetState {
  Widget _buildTimeline(BuildContext context) {
    final tokens = context.appThemeTokens;
    final stopStatus = widget.stopStatus?.call(_agent.threadId);
    final canShowStop =
        widget.onStop != null &&
        stopStatus != null &&
        _agent.threadId?.trim().isNotEmpty == true &&
        !_agent.isCompleted &&
        !_agent.isFailed &&
        !_agent.isInterrupted;
    final rows = _timeline.project(_events, _agent, _collapsedStages);
    return SafeArea(
      top: false,
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.92,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 8, 8),
              child: Row(
                children: [
                  SessionPixelSeedAvatar(
                    seed: '${_agent.id}:${_agent.name}',
                    size: 30,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _agent.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.titleMedium
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        SessionSubagentStatusLabel(agent: _agent),
                        Tooltip(
                          message: _agent.task ?? '',
                          child: Text(
                            _agent.task?.trim().isNotEmpty == true
                                ? _agent.task!
                                : _agent.activitySummary ?? '',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(color: tokens.textSecondary),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (canShowStop)
                    SessionSubagentActionButton(
                      tooltip: stopStatus == 'ready' ? '停止' : '正在停止',
                      pixelIcon: SessionAgentActionIconKind.stop,
                      destructive: true,
                      // 能力来自主会话的同一个控制器，详情不自行探测或放宽权限。
                      onPressed: stopStatus == 'ready'
                          ? () => widget.onStop!([_agent.threadId!])
                          : null,
                    ),
                  SessionSubagentActionButton(
                    tooltip: '关闭',
                    onPressed: () => Navigator.of(context).pop(),
                    icon: Icons.close_rounded,
                  ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Expanded(
              child: Stack(
                children: [
                  if (_loading)
                    const Center(child: CircularProgressIndicator())
                  else if (_errorMessage != null && _events.isEmpty)
                    Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              _errorMessage!,
                              textAlign: TextAlign.center,
                              style: TextStyle(color: tokens.textSecondary),
                            ),
                            const SizedBox(height: 12),
                            FilledButton.icon(
                              onPressed: _loadLatest,
                              icon: const Icon(Icons.refresh_rounded),
                              label: Text(context.tr('重试')),
                            ),
                          ],
                        ),
                      ),
                    )
                  else if (rows.isEmpty)
                    Center(
                      child: Text(
                        _agent.error ??
                            _agent.result ??
                            _agent.activitySummary ??
                            context.tr('暂无执行记录'),
                        style: TextStyle(color: tokens.textSecondary),
                      ),
                    )
                  else
                    ListView.builder(
                      controller: _scrollController,
                      padding: const EdgeInsets.fromLTRB(16, 12, 12, 80),
                      itemCount: rows.length + (_loadingOlder ? 1 : 0),
                      itemBuilder: (context, index) {
                        if (_loadingOlder && index == 0) {
                          return const Padding(
                            padding: EdgeInsets.all(12),
                            child: Center(
                              child: SizedBox.square(
                                dimension: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              ),
                            ),
                          );
                        }
                        final row = rows[index - (_loadingOlder ? 1 : 0)];
                        return switch (row) {
                          SessionConversationMessageRow(:final message) =>
                            SessionConversationMessageView(
                              message: message,
                              gatewayConfig: widget.config,
                              namespaceId: widget.namespaceId,
                              sessionId: widget.sessionId,
                            ),
                          SessionConversationProcessHeaderRow() =>
                            SessionThinkingProcessHeader(
                              expanded: row.expanded,
                              elapsed: row.stage.elapsed,
                              status: row.status,
                              onToggle: () => _toggleStage(row.stage.id),
                            ),
                          SessionConversationProcessMessageRow() =>
                            SessionThinkingProcessMessageView(
                              message: row.message,
                              isFirst: row.isFirst,
                              isLast: row.isLast,
                              gatewayConfig: widget.config,
                              namespaceId: widget.namespaceId,
                              sessionId: widget.sessionId,
                            ),
                          SessionConversationTurnFilesRow() =>
                            const SizedBox.shrink(),
                        };
                      },
                    ),
                  if ((!_atLatest || _pendingLiveEvents.isNotEmpty) &&
                      !_loading)
                    Positioned(
                      right: 16,
                      bottom: 14,
                      child: IconButton.filledTonal(
                        tooltip: context.tr('回到最新'),
                        constraints: const BoxConstraints(
                          minWidth: 44,
                          minHeight: 44,
                        ),
                        style: IconButton.styleFrom(
                          minimumSize: const Size(44, 44),
                        ),
                        onPressed: _loadLatest,
                        icon: const Icon(Icons.arrow_downward_rounded),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
