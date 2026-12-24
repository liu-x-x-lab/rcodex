part of '../../../screens/sessions_screen.dart';

extension _SessionsDrawerActions on _SessionsScreenState {
  String _serviceStatusLabel() {
    if (_shell.home.loading) {
      return AppText.current('正在刷新');
    }

    if (_shell.home.errorMessage != null) {
      return AppText.current('连接异常');
    }

    if (_shell.home.sessions.any(
      (session) => session.status == 'waiting-approval',
    )) {
      return AppText.current('待你确认');
    }

    if (_shell.home.sessions.any(
      (session) => session.status == 'running' || session.status == 'starting',
    )) {
      return AppText.current('正在处理');
    }

    if (widget.config.isDemo) {
      return AppText.current('演示模式');
    }

    return AppText.current('已连接');
  }

  String _serviceStatusWithPath() {
    final serviceStatus = _serviceStatusLabel();
    if (_shell.home.errorMessage != null ||
        _shell.connectionPath.kind == GatewayConnectionPathKind.unknown) {
      return serviceStatus;
    }
    return '$serviceStatus · '
        '${gatewayConnectionPathLabel(_shell.connectionPath.kind)}';
  }

  DrawerConnectionTone _drawerConnectionTone() {
    if (_shell.home.errorMessage != null) {
      return DrawerConnectionTone.error;
    }
    final tunnelState = _shell.p2pTunnel.snapshot.state;
    if (_shell.connectionPath.kind == GatewayConnectionPathKind.relay ||
        tunnelState == P2pTunnelState.connecting ||
        tunnelState == P2pTunnelState.reconnecting) {
      return DrawerConnectionTone.warning;
    }
    return DrawerConnectionTone.healthy;
  }

  Widget _buildDrawerHeader(
    BuildContext context, {
    required bool compact,
    required bool showCreate,
  }) => drawerHeader(
    context,
    compact: compact,
    openUsage: _openTokenUsageDashboard,
    createAction: compact && showCreate
        ? _buildDrawerCreateAction(context, compact: true)
        : null,
    demo: widget.config.isDemo,
    name: widget.namespace.name,
    status: _serviceStatusWithPath(),
    tone: _drawerConnectionTone(),
    exitDemo: _exitDemoMode,
    switchNamespace: _namespaceSwitchGate.isRunning
        ? null
        : _showNamespaceQuickSwitch,
    tapStatus:
        _serviceStatusLabel() == AppText.current('连接异常') ||
            _shell.connectionPath.kind == GatewayConnectionPathKind.relay
        ? _openConnectionDiagnostics
        : _openSettingsScreen,
    openQuota: (anchorContext) => unawaited(
      showProviderQuotaSummarySheet(
        context,
        config: widget.config,
        gatewayApi: _shell.gatewayApi,
        anchorContext: anchorContext,
      ),
    ),
    settings: _openSettingsScreen,
  );

  Widget _buildWorkspaceGroupHeader(WorkspaceSessionGroup group) =>
      workspaceGroupHeader(
        context,
        group: group,
        collapsed: _shell.prefs.isWorkspaceGroupCollapsed(group),
        toggle: () => _shell.prefs.toggleWorkspaceGroupCollapsed(group),
        create: () => _openCreateSessionDraftForWorkspace(group.workspacePath),
      );
  Future<void> _showDrawerSessionActionMenu(
    BuildContext anchorContext,
    RemoteSessionModel session,
  ) async {
    if (_shell.mutation.mutating ||
        _shell.hidden.deleting ||
        _shell.mutation.branchingFromDrawer) {
      return;
    }
    final generation = _shell.namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final action = await showDrawerSessionActionMenu(
      anchorContext,
      session,
      canManageHidden: canBatchDeleteHiddenSession(session),
      canBranch: _canBranchFromDrawer(session),
    );
    if (!_shell.isCurrentNamespace(generation, namespaceId) || action == null) {
      return;
    }
    _handleDrawerSessionAction(action, session);
  }

  Widget _buildDrawerSessionTile(RemoteSessionModel session) =>
      SessionDrawerSessionTile(
        key: ValueKey('session-drawer-session-${session.id}'),
        session: session,
        selected:
            !_shell.home.sessionCreateDraftOpen &&
            _shell.home.selectedTaskBot == null &&
            _shell.home.selectedBotGroup == null &&
            session.id == _shell.home.selectedSessionId,
        onOpen: () => _shell.openSession(session),
        onShowActions:
            _shell.mutation.mutating ||
                _shell.hidden.deleting ||
                _shell.mutation.branchingFromDrawer
            ? null
            : (anchor) =>
                  unawaited(_showDrawerSessionActionMenu(anchor, session)),
      );

  Widget _buildHiddenDrawerSessionTile(RemoteSessionModel session) =>
      hiddenDrawerSessionTile(
        context,
        session: session,
        canSelect: canBatchDeleteHiddenSession(session),
        selected:
            canBatchDeleteHiddenSession(session) &&
            _shell.hidden.contains(session.id),
        managing: _shell.hidden.managing,
        deleting: _shell.hidden.deleting,
        mutating: _shell.mutation.mutating,
        branching: _shell.mutation.branchingFromDrawer,
        toggle: (item) {
          if (!_shell.hidden.deleting && canBatchDeleteHiddenSession(item)) {
            _shell.hidden.toggle(item);
            _selectionChanged();
          }
        },
        enter: _enterHiddenSessionManagement,
        menu: _showDrawerSessionActionMenu,
      );

  bool _canBranchFromDrawer(RemoteSessionModel session) =>
      !_shell.mutation.busy &&
      !_shell.hidden.deleting &&
      canBranchDrawerSession(
        session,
        _shell.agentProviderRepository.peek(widget.namespaceId, widget.config),
      );

  Future<void> _branchFromDrawer(RemoteSessionModel session) async {
    if (!_canBranchFromDrawer(session)) return;
    final generation = _shell.namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final interactionAt = _shell.prefs.lastSessionInteractionAt;
    final selectedId = _shell.home.selectedSessionId;
    final route = ModalRoute.of(context);
    final controller = _shell.mutation;
    final result = await controller.branchFromDrawer(() {
      final options = drawerBranchOptions(
        session,
        _shell.agentProviderRepository.peek(namespaceId, widget.config),
      );
      return branchWithProviderChoice(
        context: context,
        source: session,
        namespaceId: namespaceId,
        config: widget.config,
        controller: _shell.drawerBranchController,
        allowNative: options.native,
        allowHandoff: options.handoff,
        loadCatalog: () =>
            _shell.gatewayApi.fetchRuntimeModels(controller.config),
        isCurrent: () =>
            mounted &&
            _shell.isCurrentNamespace(generation, namespaceId) &&
            _shell.home.selectedSessionId == selectedId &&
            route?.isCurrent == true,
      );
    });
    if (!mounted || !controller.active || result == null) return;
    if (result.error != null) {
      AppToast.showError(context, result.error!);
      return;
    }
    final branch = result.session!;
    // 创建期间允许继续阅读、切换聊天或打开设置；迟到结果只更新列表。
    final shouldOpen =
        _shell.home.selectedSessionId == selectedId &&
        _shell.prefs.lastSessionInteractionAt == interactionAt &&
        route?.isCurrent == true &&
        !_shell.home.sessionCreateDraftOpen;
    _shell.home.upsertSession(branch);
    if (shouldOpen) await _shell.openSession(branch);
  }

  void _handleDrawerSessionAction(String action, RemoteSessionModel session) {
    switch (action) {
      case 'copy':
        unawaited(_copyPrompt(session));
      case 'restart':
        unawaited(_restartFromSession(session));
      case 'branch':
        unawaited(_branchFromDrawer(session));

      case 'hide' || 'unhide' || 'pin' || 'unpin' || 'delete' || 'rename':
        unawaited(_mutate(action, session));
      case 'manage':
        _enterHiddenSessionManagement(session);
    }
  }
}
