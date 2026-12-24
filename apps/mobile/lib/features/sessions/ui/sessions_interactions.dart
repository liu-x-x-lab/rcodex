part of '../../../screens/sessions_screen.dart';

extension _SessionsInteractions on _SessionsScreenState {
  Future<void> _openTokenUsageDashboard() async {
    _shellScaffoldKey.currentState?.closeDrawer();
    await Future<void>.delayed(Duration.zero);
    if (!mounted) return;
    await AppRouter.openTokenUsageDashboard(
      context,
      (routeContext) => TokenUsageDashboardScreen(
        namespaceId: widget.namespaceId,
        config: widget.config,
        service: _shell.tokenUsageService,
        onOpenSession: (sessionId) {
          Navigator.of(routeContext).pop();
          _shell.home.markSessionInteraction(sessionId);
        },
      ),
    );
    if (mounted) unawaited(_shell.catalog.loadUsage(forceRefresh: true));
  }

  Future<void> _openCreateBotGroupFromDrawer() async {
    final catalog = _shell.catalog;
    if (catalog.bots.isEmpty) await catalog.loadBots();
    if (!mounted || catalog != _shell.catalog) return;
    final created = await showBotGroupCreateSheet(
      context,
      config: widget.config,
      gatewayApi: _shell.gatewayApi,
      availableBots: _shell.catalog.bots,
      defaultWorkspaceRoot: _shell.creation.defaultWorkspaceRoot,
      loadModelCatalog: ({bool forceRefresh = false}) => _shell
          .agentProviderRepository
          .loadModelCatalog(widget.config, forceRefresh: forceRefresh),
    );
    if (created == null || !mounted || catalog != _shell.catalog) return;
    if (created.createdBots.isNotEmpty) {
      _shell.catalog.mergeBots(created.createdBots);
      unawaited(_shell.catalog.loadBots());
    }
    unawaited(_shell.catalog.loadGroups());
    await _shell.openBotGroupDetail(created.group);
    if (!mounted) return;
    if (created.missingSkills.isNotEmpty) {
      AppToast.show(
        context,
        '${context.tr('协作群已创建')}，${created.missingSkills.length} ${context.tr('项推荐技能待安装')}',
      );
    } else if (created.warnings.isNotEmpty) {
      AppToast.show(context, created.warnings.first);
    }
  }

  Future<void> _openCreateTaskBotFromDrawer() async {
    final catalog = _shell.catalog;
    final created = await showTaskBotCreateSheet(
      context,
      config: widget.config,
      gatewayApi: _shell.gatewayApi,
      defaultWorkspaceRoot: _shell.creation.defaultWorkspaceRoot,
      loadModelCatalog: ({bool forceRefresh = false}) => _shell
          .agentProviderRepository
          .loadModelCatalog(widget.config, forceRefresh: forceRefresh),
    );
    if (created == null || !mounted || catalog != _shell.catalog) return;
    _shell.catalog.mergeBots([created.bot]);
    await _shell.openTaskBotDetail(created.bot);
    if (!mounted) return;
    if (created.missingSkills.isNotEmpty) {
      AppToast.show(
        context,
        '${context.tr('已创建')}「${created.bot.name}」${context.tr('，以下推荐技能需在主机安装：')}${created.missingSkills.join('、')}',
      );
    }
  }

  Future<void> _createSession() => _shell.createFromDraft(
    () => _promptController.text,
    _promptController.clear,
  );

  Future<void> _pickWorkspacePath() async {
    final generation = _shell.namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final selectedPath = await AppRouter.openDirectoryPicker(
      context,
      (context) => DirectoryPickerScreen(
        config: widget.config,
        gatewayApi: _shell.gatewayApi,
        initialPath: _shell.creation.workspace.trim().isEmpty
            ? _shell.creation.defaultWorkspaceRoot
            : _shell.creation.workspace,
        allowedRoots: _shell.creation.workspaceRoots,
        defaultRoot: _shell.creation.defaultWorkspaceRoot,
      ),
    );

    if (selectedPath == null ||
        selectedPath.trim().isEmpty ||
        !_shell.isCurrentNamespace(generation, namespaceId)) {
      return;
    }
    _shell.creation.chooseWorkspace(selectedPath);
  }

  Future<void> _showImportThreadsSheet() => _shell.importThreads(
    (payload, onImport) => showAppModalBottomSheet<RemoteSessionModel>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => ImportableThreadsSheet(
        groups: payload.groups,
        sources: payload.sources,
        onImport: onImport,
      ),
    ),
  );
  Future<void> _copyPrompt(RemoteSessionModel session) async {
    await Clipboard.setData(ClipboardData(text: session.prompt));
    if (!mounted) {
      return;
    }

    AppHaptics.tick();
    AppToast.showSuccess(context, context.tr('已复制任务描述，可重新发起新会话。'));
  }

  Future<void> _restartFromSession(RemoteSessionModel session) async {
    _shell.restartDraft(session);
    _promptController.text = session.prompt;
    closeDrawer();
    _dismissPromptKeyboard();
    if (!mounted) {
      return;
    }

    AppToast.showSuccess(context, context.tr('已回填工作区和任务描述，可直接创建新会话继续处理。'));
  }

  Future<void> _mutate(String action, RemoteSessionModel session) async {
    final controller = _shell.mutation;
    if (controller.busy || _shell.hidden.deleting) return;
    String? name;
    switch (action) {
      case 'hide':
      case 'delete':
        final confirmed = await (action == 'hide'
            ? confirmHideSession(context)
            : confirmDeleteSession(context));
        if (!confirmed || !controller.active) return;
        AppHaptics.action();
      case 'rename':
        name = await showRenameSessionDialog(context, session);
        if (name == null || !controller.active) return;
    }

    await _shell.mutate(action, session, name);
  }

  void _selectionChanged() {
    AppHaptics.tick();
    if (!_shell.home.sessionListController.hiddenLoadedFromNetwork) {
      unawaited(_shell.home.loadMoreSessions(SessionVisibility.hidden));
    }
  }

  void _enterHiddenSessionManagement([RemoteSessionModel? session]) {
    if (_shell.mutation.busy || _shell.hidden.deleting) return;
    _shell.hidden.enter(session);
    _selectionChanged();
  }

  Future<void> _deleteSelectedHiddenSessions() =>
      _shell.deleteSelectedHiddenSessions(
        confirm: (count) => confirmSessionAction(
          context,
          title: context.tr('彻底删除所选任务'),
          message: SessionText.hiddenDeleteConfirmMessage(count),
          confirmLabel: context.tr('确认删除'),
          destructive: true,
        ),

        completed: (deleted, failures) {
          if (failures > 0) {
            AppToast.showError(
              context,
              SessionText.hiddenDeleteFailedCount(failures),
            );
          } else {
            AppToast.showSuccess(context, SessionText.hiddenDeletedCount(deleted));
          }
        },
        failed: (message) => AppToast.showError(context, message),
      );
  void _exitDemoMode() {
    _shell.exitDemoMode();
    AppToast.show(context, context.tr('已退出演示模式'));
  }

  void _openSettingsScreen() {
    unawaited(
      _settingsNavigationGate.run(() async {
        await AppRouter.openSettings(
          context,
          (context) => SettingsScreen(
            namespace: widget.namespace,
            namespaceRepository: widget.namespaceRepository,
            storageService: widget.storageService,
            onNamespaceChanged: widget.onNamespaceChanged,
            serviceStatusLabel: _serviceStatusLabel(),
            lastRefreshAt: _shell.home.lastRefreshAt,
            workspacePath: _shell.creation.workspace.trim(),
          ),
        );
        if (mounted && (!widget.config.isDemo || _shell.demoActive)) {
          await _shell.home.loadSessions();
        }
      }),
    );
  }

  void _openConnectionDiagnostics() {
    unawaited(
      AppRouter.openConnectionDiagnostics(
        context,
        (context) => DiagnosticsScreen(
          config: widget.config,
          connectionLabel: _serviceStatusWithPath(),
          lastRefreshAt: _shell.home.lastRefreshAt,
        ),
      ),
    );
  }
}
