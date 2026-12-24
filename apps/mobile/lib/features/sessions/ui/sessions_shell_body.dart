part of '../../../screens/sessions_screen.dart';

extension _SessionsShellBody on _SessionsScreenState {
  Widget _buildErrorCard(BuildContext context) => drawerErrorCard(
    context,
    message: _shell.home.errorMessage,
    retry: _shell.home.loadSessions,
    settings: _openSettingsScreen,
  );

  Future<void> _openCreateSessionDraftForWorkspace([
    String? workspacePath,
  ]) async {
    _shellScaffoldKey.currentState?.closeDrawer();
    if (_shell.home.sessionCreateDraftOpen) return;
    final requestedWorkspace = (workspacePath ?? '').trim();
    _dismissPromptKeyboard();
    _shell.startDraft(requestedWorkspace);
  }

  Widget _buildSessionCreationPane(BuildContext context) => SessionCreationPane(
    revision: Listenable.merge([_shell.creation, _promptFocusNode]),
    onOpenSessionList: () => _windowKey.currentState?.toggle(),
    builder: (context) => Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        SessionInlineComposer(
          creation: _shell.creation,
          promptController: _promptController,
          promptFocusNode: _promptFocusNode,
          pickWorkspacePath: _pickWorkspacePath,
          submit: _createSession,
          confirm: AppHaptics.confirm,
          providerSelector: SessionProviderSelector(
            key: ValueKey((_shell.creation, _shell.creation.draftVersion)),
            namespaceId: widget.namespaceId,
            config: widget.config,
            repository: _shell.agentProviderRepository,
            selectedProvider: _shell.creation.selectedProvider,
            selectedProviderConfigId: _shell.creation.selectedProviderConfigId,
            sessionType: _shell.creation.selectedSessionType.wireValue,
            enabled: !_shell.creation.creating,
            textOnly: true,
            onChanged: _shell.creation.selectSessionProvider,
            onReadyChanged: _shell.creation.setSessionProviderSelectionReady,
          ),

          presetSelector:
              !_shell.creation.creatingAssistantSession &&
                  _shell
                      .creation
                      .selectedProviderCapabilities
                      .features
                      .agentPresets &&
                  (_shell.creation.selectedProviderConfigId
                          ?.trim()
                          .isNotEmpty ??
                      false)
              ? SessionAgentPresetSelector(
                  provider: _shell.creation.selectedProvider,
                  providerConfigId: _shell.creation.selectedProviderConfigId,
                  selectedPreset: _shell.creation.selectedAgentPreset,
                  enabled: !_shell.creation.creating,
                  supported: _shell
                      .creation
                      .selectedProviderCapabilities
                      .features
                      .agentPresets,
                  compact: AppPaneMetricsScope.widthOf(context) <= 380,
                  loadPresets: () => _shell.gatewayApi.fetchAgentPresets(
                    widget.config,
                    _shell.creation.selectedProviderConfigId!,
                  ),

                  onChanged: _shell.creation.setPreset,
                )
              : null,
        ),
        if (_shell.creation.error != null || _shell.home.errorMessage != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
            child: drawerErrorCard(
              context,
              message: _shell.creation.error == null
                  ? _shell.home.errorMessage
                  : context.tr(_shell.creation.error!),
              retry: _shell.creation.retrySubmission
                  ? _createSession
                  : _shell.home.loadSessions,
              settings: _openSettingsScreen,
            ),
          ),
      ],
    ),
  );
  Future<void> _showNamespaceQuickSwitch(BuildContext anchorContext) async {
    await _namespaceSwitchGate.run(() async {
      try {
        final state = await widget.namespaceRepository.load();
        if (!mounted) {
          return;
        }
        final namespaces = state.namespaces.isEmpty
            ? [widget.namespace]
            : state.namespaces;
        if (!anchorContext.mounted) {
          return;
        }
        final selected = await showGatewayNamespaceQuickSwitchMenu(
          context: anchorContext,
          currentNamespace: widget.namespace,
          namespaces: namespaces,
          onActivate: widget.namespaceRepository.activate,
          onActivationFailed: () =>
              AppToast.showError(context, context.tr('切换空间失败，请重试。')),
        );
        if (!mounted || selected == null || selected.id == widget.namespaceId) {
          return;
        }
        _shellScaffoldKey.currentState?.closeDrawer();
        widget.onNamespaceChanged(selected);
      } catch (_) {
        if (mounted) {
          AppToast.showError(context, context.tr('切换空间失败，请重试。'));
        }
      }
    });
  }

  Widget _buildLoadingConversationHome(BuildContext context) {
    return ChatMessageRegion(
      topPadding:
          MediaQuery.paddingOf(context).top +
          AppFloatingStyle.toolbarHeight +
          8,
    );
  }

  Widget _buildHome(BuildContext context) {
    final home = _shell.home;
    final selectedSession = home.selectedSession;
    final edgeCandidates = buildSessionEdgeCandidates(_shell.home.sessions);
    final tunnelSnapshot = _shell.p2pTunnel.snapshot;
    final matchingTunnel =
        tunnelSnapshot.configIdentity ==
            _shell.p2pTunnel.identityFor(widget.config)
        ? tunnelSnapshot
        : null;
    final connectionTitleAccessory = _shell.home.errorMessage == null
        ? GatewayConnectionPathBadge(
            snapshot: _shell.connectionPath,
            p2pTunnel: matchingTunnel,
            namespaceName: widget.namespace.name,
            onOpenDiagnostics: _openConnectionDiagnostics,
            onRetryDirect: _shell.supportsAutoTunnel
                ? () => unawaited(_shell.p2pTunnel.reconnectNow(widget.config))
                : null,
            iconOnly: true,
          )
        : null;
    final activeTaskBot = _shell.home.selectedTaskBot;
    final activeBotGroup = _shell.home.selectedBotGroup;
    late final Widget conversationContent;
    if (activeTaskBot != null) {
      conversationContent = KeyedSubtree(
        key: ValueKey(
          'embedded-taskbot-${widget.namespaceId}-${activeTaskBot.id}',
        ),
        child: TaskBotDetailScreen(
          key: ValueKey(
            'taskbot-screen-${widget.namespaceId}-${activeTaskBot.id}',
          ),
          config: widget.config,
          bot: activeTaskBot,
          pins: _pins,
          namespaceId: widget.namespaceId,
          gatewayApi: _shell.gatewayApi,
          gatewaySocket: _shell.detailGatewaySocket,
          providerRepository: _shell.agentProviderRepository,
          onOpenSessionList: () => _windowKey.currentState?.toggle(),
          onBotUpdated: (snapshot) {
            if (home.active) {
              _shell.applyTaskBotSnapshot(activeTaskBot.id, snapshot);
            }
          },
          onBotSettingsUpdated: (updated) {
            if (home.active) _shell.updateBotSettings(updated);
          },
        ),
      );
    } else if (activeBotGroup != null) {
      final generation = _shell.namespaceGeneration;
      final namespaceId = widget.namespaceId;
      conversationContent = KeyedSubtree(
        key: ValueKey(
          'embedded-botgroup-${widget.namespaceId}-${activeBotGroup.id}',
        ),
        child: BotGroupDetailScreen(
          key: ValueKey(
            'botgroup-screen-${widget.namespaceId}-${activeBotGroup.id}',
          ),
          config: widget.config,
          initialGroup: activeBotGroup,
          namespaceId: widget.namespaceId,
          availableBots: _shell.catalog.bots,
          gatewayApi: _shell.gatewayApi,
          gatewaySocket: _shell.detailGatewaySocket,
          titleAccessory: connectionTitleAccessory,
          onOpenSessionList: () => _windowKey.currentState?.toggle(),
          onGroupDeleted: () {
            if (!_shell.isCurrentNamespace(generation, namespaceId)) return;
            _shell.home.handleBotGroupDeleted(activeBotGroup.id);
          },
        ),
      );
    } else if (_shell.home.restoringMainTarget != null ||
        _shell.isOpeningCatalogTarget ||
        (_shell.hasPendingExplicitOpenRequest &&
            !_shell.isAlreadyShowingExplicitTarget)) {
      conversationContent = KeyedSubtree(
        key: ValueKey('sessions-home-restoring-${widget.namespaceId}'),
        child: _buildLoadingConversationHome(context),
      );
    } else if (_shell.home.sessionCreateDraftOpen ||
        (selectedSession == null && !_shell.home.loading)) {
      conversationContent = KeyedSubtree(
        key: ValueKey(('sessions-create-draft', widget.namespaceId)),
        child: _buildSessionCreationPane(context),
      );
    } else if (selectedSession == null) {
      conversationContent = KeyedSubtree(
        key: ValueKey(
          _shell.home.loading && _shell.home.sessions.isEmpty
              ? 'sessions-home-loading'
              : 'sessions-home-empty',
        ),
        child: _buildLoadingConversationHome(context),
      );
    } else {
      conversationContent = KeyedSubtree(
        key: const ValueKey('sessions-home-conversation'),
        child: SessionConversationPane(
          key: ObjectKey(home), // 切空间或认证变更时，即使会话 ID 相同也重新绑定详情。
          namespaceId: widget.namespaceId,
          config: widget.config,
          initialSession: selectedSession,
          onOpenSessionList: () => _windowKey.currentState?.toggle(),
          onSessionInteraction: () =>
              home.markSessionInteraction(selectedSession.id),
          onSessionChanged: _shell.home.upsertSession,
          onOpenSessionId: (sessionId) =>
              unawaited(_shell.openSessionById(sessionId)),
          titleAccessory: connectionTitleAccessory,
          gatewaySocket: _shell.detailGatewaySocket,
        ),
      );
    }

    return AppKeyboardVisibilityProvider(
      child: SessionWindowShell(
        key: _windowKey,
        scaffoldKey: _shellScaffoldKey,
        sidebar: _buildSessionDrawer,
        onRailShown: _shell.ensureRailData,
        onDrawerChanged: _shell.handleSessionDrawerChanged,
        child: Stack(
          fit: StackFit.expand,
          children: [
            AppMotionSwitcher(
              duration: AppMotion.isReduced(context)
                  ? Duration.zero
                  : AppMotion.standard,
              reverseDuration: AppMotion.isReduced(context)
                  ? Duration.zero
                  : AppMotion.fast,
              slide: false,
              child: conversationContent,
            ),
            if (widget.config.isDemo &&
                !AppWindowLayout.of(
                  context,
                  AppWindowAspect.shortViewport,
                ).isShort)
              sessionDemoExit(context, _exitDemoMode),
            if (edgeCandidates.length >= 2 &&
                activeTaskBot == null &&
                activeBotGroup == null)
              ListenableBuilder(
                listenable: _shell.prefs,
                builder: (context, _) => _shell.prefs.edgeEnabled
                    ? SessionEdgeSwitcherOverlay(
                        key: ValueKey(
                          'session-edge-switcher-${widget.namespaceId}',
                        ),
                        candidates: edgeCandidates,
                        selectedSessionId: _shell.home.selectedSessionId,
                        placement: _shell.prefs.edgePlacement,
                        unreadSessionIds: _shell.prefs.unreadSessionIds,
                        onSelectSession: _shell.openSessionFromEdge,
                        onPlacementChanged:
                            _shell.prefs.updateSessionEdgePlacement,
                      )
                    : const SizedBox.shrink(),
              ),
          ],
        ),
      ),
    );
  }
}
