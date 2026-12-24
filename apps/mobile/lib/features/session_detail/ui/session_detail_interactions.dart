part of '../../../screens/session_detail_screen.dart';

extension _SessionDetailInteractions on _SessionDetailScreenState {
  SessionDetailStatus get _status => SessionDetailStatus(
    _session,
    _detail.pending.hasBlockingActions,
    _detail.turn.submittingPrompt,
    _detail.actions.branchingSession,
    _detail.runtime,
    _detail.data.isSessionRunning,
  );

  void _openSessionOverviewSheet() => showDetailOverview(
    context,
    session: _session,
    status: _status,
    runtime: _detail.runtime,
    pending: _detail.pending,
    conversationMessages: _detail.data.conversationMessages,
    workspaceBranch: _detail.workspace.branch,
    tokenUsage: _detail.data.tokenUsage,
    summaryFuture: _detail.gatewayApi.fetchSessionSummary(
      widget.config,
      _detail.currentSession.id,
    ),
    forkingSession: _detail.forkingSession,
    changes: () {
      if (mounted) {
        _openWorkspaceFileBrowser(
          initialTab: WorkspaceFileBrowserInitialTab.changes,
        );
      }
    },
    copyPromptAndGoBack: _copyPromptAndGoBack,
    forkSession: _forkSession,
  );
  Future<void> _copyPromptAndGoBack() async {
    await Clipboard.setData(ClipboardData(text: _detail.currentSession.prompt));
    if (!mounted) {
      return;
    }

    AppHaptics.tick();
    AppToast.showSuccess(context, context.tr('已复制任务描述，可返回首页新建会话继续处理。'));
  }

  bool get _nativeBranch =>
      _detail.runtime.providerBindingAllowsExecution &&
      _detail.runtime.providerCapabilities.actions.canFork;

  bool get _handoffBranch =>
      !_detail.currentSession.isAssistant &&
      const {
        'codex',
        'claude-code',
      }.contains(_detail.currentSession.provider) &&
      (_detail.runtime.providerCapabilities.actions.canHandoff ||
          ((_detail.currentSession.providerConfigId == null ||
                  _detail.runtime.providerBindingState ==
                      SessionProviderBindingState.missing) &&
              _detail.runtime.catalogHandoff));

  bool get _canBranchSession =>
      !_detail.currentSession.handoffPending &&
      (_nativeBranch || _handoffBranch) &&
      !_detail.forkingSession;

  bool _canBranchMessage(ChatMessageModel message, bool completedAnswer) =>
      _canBranchSession &&
      message.isAssistant &&
      (message.isFinalAnswer || completedAnswer) &&
      message.isComplete &&
      message.turnId?.isNotEmpty == true &&
      message.turnId != _detail.currentSession.activeTurnId;

  Future<void> _branchSession({String? lastTurnId}) async {
    if (!_canBranchSession) return;
    final sourceId = _detail.currentSession.id;
    final namespaceId = widget.namespaceId;
    final connection = widget.config;
    final route = ModalRoute.of(context);
    bool sameConnection() =>
        mounted &&
        widget.namespaceId == namespaceId &&
        widget.config.baseUrl == connection.baseUrl &&
        widget.config.username == connection.username &&
        widget.config.token == connection.token;
    bool isCurrent() =>
        sameConnection() &&
        _detail.currentSession.id == sourceId &&
        route?.isCurrent != false;
    await _detail.actions.branchSession(
      sameConnection: sameConnection,
      isCurrent: isCurrent,
      changed: (branch) => widget.onSessionChanged?.call(branch),
      open: _openRelatedSession,
      onError: (message) => AppToast.showError(context, message),
      choose: () => branchWithProviderChoice(
        context: context,
        source: _session,
        namespaceId: namespaceId,
        config: widget.config,
        controller: _detail.branchController,
        allowNative: _nativeBranch,
        allowHandoff: _handoffBranch,
        loadCatalog: _detail.runtime.readModelCatalog,
        isCurrent: isCurrent,
        lastTurnId: lastTurnId,
      ),
    );
  }

  Future<void> _openRelatedSession(RemoteSessionModel session) async {
    if (widget.onOpenSessionId != null) {
      widget.onOpenSessionId!(session.id);
      return;
    }
    await AppRouter.openSessionDetail<void>(
      context,
      (_) => SessionDetailScreen(
        namespaceId: widget.namespaceId,
        config: widget.config,
        initialSession: session,
        gatewayApi: _detail.gatewayApi,
        onSessionChanged: widget.onSessionChanged,
      ),
    );
  }

  Future<void> _openBranchSource() async {
    final sourceId = _detail.currentSession.forkedFromSessionId;
    final branchId = _detail.currentSession.id;
    final namespaceId = widget.namespaceId;
    if (sourceId == null) return;
    try {
      final source = await _detail.gatewayApi.fetchSession(
        widget.config,
        sourceId,
      );
      if (!mounted ||
          widget.namespaceId != namespaceId ||
          _detail.currentSession.id != branchId) {
        return;
      }
      widget.onSessionChanged?.call(source);
      await _openRelatedSession(source);
    } catch (_) {
      if (mounted &&
          widget.namespaceId == namespaceId &&
          _detail.currentSession.id == branchId) {
        AppToast.show(context, context.tr('原聊天暂时无法打开，当前分支可以继续使用。'));
      }
    }
  }

  Future<void> _forkSession() => _updateRuntimeConfig(
    SessionRuntimeConfigDraft(
      model: _detail.currentSession.modelOverride,
      reasoningEffort: _detail.currentSession.reasoningEffort,
      serviceTier: _detail.currentSession.serviceTier,
      permissionMode: _detail.runtime.permissionModeForRequest,
    ),
    rebuild: true,
    clearMissing: false,
  );

  Future<void> _openRuntimeConfigSheet() async {
    if (_detail.runtime.updatingRuntimeConfig ||
        _detail.forkingSession ||
        !_detail.runtime.providerBindingAllowsExecution ||
        !_detail.runtime.supportsAnyRuntimeConfig ||
        (!_detail.runtime.providerCapabilities.actions.canUpdateRuntimeConfig &&
            !_detail.runtime.providerCapabilities.actions.canRebuild)) {
      return;
    }

    final result = await chooseSessionRebuild(
      context,
      _session,
      _detail.runtime,
    );
    if (result == null || !mounted) {
      return;
    }

    await _updateRuntimeConfig(
      result.config,
      rebuild: result.action == SessionRuntimeConfigAction.rebuild,
    );
  }

  Future<void> _openMemoryModeSheet() async {
    if (_detail.currentSession.isAssistant ||
        !_detail.runtime.providerCapabilities.features.memory ||
        _detail.runtime.updatingMemoryMode) {
      return;
    }
    final owner = _detail.runtime;
    final target = _session.id;
    final enabled = await chooseDetailMemory(
      context,
      _session,
      _actionsAnchor.currentContext,
    );
    if (enabled == null ||
        !mounted ||
        owner != _detail.runtime ||
        target != _session.id ||
        owner.updatingMemoryMode ||
        enabled == (_session.memoryMode == 'enabled')) {
      return;
    }

    await _saveSettings(
      () => _detail.runtime.saveMemory(enabled),
      memory: true,
    );
  }

  Future<void> _updateRuntimeConfig(
    SessionRuntimeConfigDraft config, {
    bool showConfirmation = true,
    String? confirmationMessage,
    bool rebuild = false,
    bool clearMissing = true,
  }) => _saveSettings(
    () => _detail.runtime.save(
      config,
      rebuild: rebuild,
      clearMissing: clearMissing,
    ),
    rebuild: rebuild,
    showConfirmation: showConfirmation,
    confirmationMessage: confirmationMessage,
  );
  Future<void> _saveSettings(
    Future<RemoteSessionModel?> Function() save, {
    bool memory = false,
    bool rebuild = false,
    bool showConfirmation = true,
    String? confirmationMessage,
  }) async {
    if (rebuild && _detail.forkingSession) return;
    await _detail.actions.saveSettings(
      save,
      data: _detail.data,
      rebuild: rebuild,
      replace: replaceSession,
      onError: (message) => AppToast.showError(context, message),
      onSuccess: () {
        if (memory) {
          AppToast.showSuccess(context, context.tr('会话记忆设置已更新。'));
          return;
        }
        if (showConfirmation || _detail.currentSession.provider == 'pi-agent') {
          AppToast.showSuccess(
            context,
            confirmationMessage ??
                context.tr(
                  _detail.currentSession.provider == 'pi-agent'
                      ? '已保存，下次继续对话时生效；当前任务不变。'
                      : '已更新后续轮次运行配置。',
                ),
          );
        }
      },
    );
  }

  void _openInputRequest(InputRequestModel request) {
    if (_inputSheetOpen) return;
    _inputSheetOpen = true;
    _detail.pending.inputRequestController.updateSessionStatus(
      _detail.currentSession.status,
    );
    unawaited(
      showAppModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        builder: (_) => InputRequestBottomSheet(
          request: request,
          controller: _detail.pending.inputRequestController,
          onSubmit: _detail.pending.resolveInputRequest,
        ),
      ).whenComplete(() => _inputSheetOpen = false),
    );
  }

  Future<void> _openSessionActionSheet() async {
    final owner = _detail.runtime;
    final target = _session.id;
    final action = await chooseDetailAction(
      context,
      _session,
      _detail.runtime,
      _handoffBranch,
      _canBranchSession,
      _detail.forkingSession,
      browser: _detail.browser.current?.available == true,
      browserBadge: _detail.browser.current?.badge,
    );
    if (!mounted ||
        action == null ||
        target != _session.id ||
        owner != _detail.runtime) {
      return;
    }

    switch (action) {
      case SessionDetailAction.browser:
        await _detail.browser.current?.open();
      case SessionDetailAction.branch:
        await _branchSession();
      case SessionDetailAction.branchSource:
        await _openBranchSource();
      case SessionDetailAction.runtimeConfig:
        await _openRuntimeConfigSheet();
      case SessionDetailAction.memoryMode:
        await _openMemoryModeSheet();
      case SessionDetailAction.overview:
        _openSessionOverviewSheet();
      case SessionDetailAction.fileChanges:
        await _openWorkspaceFileBrowser(
          initialTab: WorkspaceFileBrowserInitialTab.changes,
        );
      case SessionDetailAction.diagnostics:
        _openEventInspectorSheet();
    }
  }

  Future<void> _openSessionAddSheet(BuildContext anchor) async {
    if (_detail.attachments.picking) return;
    final target = _detail.currentSession.id;
    final action = await chooseDetailAttachment(
      anchor,
      _session,
      _detail.attachments.remaining,
      _detail.canSubmitFollowUp && !_detail.turn.submittingPrompt,
    );
    if (!mounted ||
        action == null ||
        target != _detail.currentSession.id ||
        !_detail.canSubmitFollowUp ||
        _detail.turn.submittingPrompt) {
      return;
    }

    switch (action) {
      case SessionAddAction.workspaceReference:
        if (!_detail.currentSession.isAssistant) {
          await _openWorkspaceFileReferenceSheet();
        }
      case SessionAddAction.album:
      case SessionAddAction.camera:
      case SessionAddAction.files:
        await _pickAttachments(action);
    }
  }

  void _openMessageSearch() {
    if (_detail.actions.searchOpen) {
      return;
    }
    FocusScope.of(context).unfocus();
    _detail.actions.openMessageSearch();
  }

  Future<bool> _syncOlderMessageSearch() async {
    await _detail.handleMessageListTopRefresh();
    return _detail.data.conversationState.canLoadOlder;
  }

  Future<void> _jumpToSearchHit(SessionMessageSearchHit hit) async {
    if (!mounted) return;
    _detail.positionController.pauseForUserReading();
    _detail.actions.jumpToSearchHit(hit.timestamp);
    // 结果已经存在于 Store，搜索只定位，不读磁盘或重新维护消息窗口。
    await _endOfFrame;
    if (mounted && _detail.actions.searchTargetTimestamp == hit.timestamp) {
      _detail.positionController.revealSearchResult(_searchTargetKey);
    }
  }

  void _openPendingSheet() {
    final pendingApprovals = _detail.pending.approvals
        .where((item) => item.isPending)
        .toList();
    final pendingInputs = _detail.pending.inputRequests
        .where((item) => item.isPending)
        .toList();
    if (pendingApprovals.isEmpty && pendingInputs.length == 1) {
      _openInputRequest(pendingInputs.single);
      return;
    }
    if (pendingApprovals.isEmpty && pendingInputs.isEmpty) {
      return;
    }
    _detail.pending.pendingSheetError = null;
    final sheetFuture = showDetailPending(
      context,
      _detail.pending,
      _session,
      (c) => _pendingSheetContext = c,
    );
    unawaited(
      sheetFuture.then((request) {
        _pendingSheetContext = null;
        _detail.pending.pendingSheetError = null;
        if (mounted && request != null) _openInputRequest(request);
      }),
    );
  }

  void _openEventInspectorSheet() =>
      showDetailEvents(context, _detail.data.events);
}
