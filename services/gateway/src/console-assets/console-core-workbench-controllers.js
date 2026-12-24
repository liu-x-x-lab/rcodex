/**
 * 会话工作台、分支、Git、差异、文件与运行配置控制器装配。
 */
export function registerConsoleWorkbenchControllers(ctx) {
  const {
    CONSOLE_BASE_PATH,
    createConsoleApi,
    createConsoleConfirmDialogController,
    createConsoleE2eeTransport,
    createConsoleImagePreview,
    createConsoleLoadingController,
    createConsoleSessionBranchController,
    createConsoleSessionBranchView,
    createConsoleSessionPermissionController,
    createConsoleSessionRuntimeConfigController,
    createConsoleSoundController,
    createInputRequestController,
    createScheduleDraftActionRunner,
    createSessionAgentPresetController,
    createSessionChangesController,
    createSessionCockpitController,
    createSessionDiffController,
    createSessionGeneratedImageController,
    createSessionMessagePositionController,
    createSessionStageClockController,
    createSessionWorkspacePickerController,
    createSessionWorkspaceSuggestionsController,
    createTopbarQuotaController,
    createTopbarStatusController,
    createWorkspaceGitController,
    createWorkspaceGitExplorer,
    createWorkspaceGitView,
    elements,
    enabledSessionProviderCatalogs,
    formatDateTime,
    formatSessionStageElapsed,
    formatTokenCount,
    getConsoleLocale,
    loadCodeReaderModule,
    pickConsoleHandoffTarget,
    refreshThemedSelect,
    resolveSessionProviderCatalog,
    sessionDisplayTitle,
    state,
    t,
    tf,
    withConsoleBasePath,
    workspaceTail,
  } = ctx;

  const inputRequestController = createInputRequestController({
    submit: (request, data) => ctx.resolveInputRequest(request.id, data.answers, { ...data, sessionId: request.sessionId }),
    getSession: (sessionId) => state.sessionTabs.byId.get(sessionId)?.session,
    t,
  });

  const soundController = createConsoleSoundController(globalThis);

  const imagePreview = createConsoleImagePreview({ document, onFeedback: (options) => ctx.imageFeedback.open(options) });

  const generatedImageController = createSessionGeneratedImageController({
    document,
    maxConcurrent: 3,
    loadImage: (view, relativePath) => ctx.loadSessionMessageImage(view, relativePath),
    openImagePreview: (options) => imagePreview.open(options),
  });


  const topbarStatusController = createTopbarStatusController({
    document,
    trigger: elements.topbarStatusButton,
    panel: elements.topbarRuntimeStrip,
    onOpen: () => topbarQuotaController.close(),
  });

  const topbarQuotaController = createTopbarQuotaController({
    document,
    trigger: elements.topbarQuotaButton,
    panel: elements.topbarQuotaStrip,
    list: elements.topbarQuotaList,
    refreshButton: elements.topbarQuotaRefresh,
    requestJson: ctx.requestJson,
    onOpen: () => topbarStatusController.close(),
  });

  const sessionMessageScrollController = createSessionMessagePositionController({
    getTab: ctx.activeSessionTab,
    getStream: () => elements.sessionMessages,
    getList: () => elements.sessionMessageList,
    isNearBottom: () => ctx.isSessionMessagesNearBottom(),
    onReadHistory: (tab) => {
      if (tab?.loaded && !tab.historyMode) {
        tab.historyMode = true;
        // 标签切换会保存投影状态，阅读模式必须同步，避免旧字段覆盖保留意图。
        ctx.projectSessionTabRefreshState(tab);
      }
    },
  });

  const sessionStageClockController = createSessionStageClockController({
    document,
    timerScope: window,
    isActive: () => (
      Boolean(state.token)
      && state.view === "sessions"
      && ctx.isActiveSession(ctx.selectedSession())
    ),
    findCurrentMeta: () => elements.sessionMessageList?.querySelector(
      ".session-stage.is-current .session-stage-meta[data-stage-started-at-ms]",
    ) || null,
    formatElapsed: formatSessionStageElapsed,
  });

  const sessionCockpitController = createSessionCockpitController({
    document,
    elements: { info: elements.sessionInfoPanel, usage: elements.sessionUsagePanel },
    copyWorkspace: ctx.copySessionWorkspacePath,
    createCopyIcon: () => ctx.createSessionMessageActionIcon("copy"),
    workspaceTail,
    t,
    formatDateTime,
    formatTokenCount,
  });


  const consoleLoading = createConsoleLoadingController({
    document,
    t,
    retry: () => {
      ctx.applyView(state.view);
      if (state.view === "system" && ctx.systemPageTabs.current() === "connection") {
        void ctx.loadConnection({ force: true }); void ctx.loadRelayAccess({ force: true });
      }
      if (state.view === "providers") {
        void ctx.loadApiConfig({ force: true });
        if (ctx.providerPageTabs.current() === "usage") void ctx.loadUsageAnalytics({ refresh: true });
      }
      void ctx.refreshDashboard({ refreshSessions: false });
    },
  });

  const consoleE2eeTransport = createConsoleE2eeTransport({
    basePath: CONSOLE_BASE_PATH,
    onVerifySafetyNumber: ({ gatewayId, safetyNumber }) => confirmDialogController.confirmAction({
      title: t("确认远程 Gateway 安全码"),
      message: tf(
        "首次通过中继连接此 Gateway（{gatewayId}）。请核对本机控制台显示的端到端安全码一致后再继续：\n\n{safetyNumber}",
        { gatewayId, safetyNumber },
      ),
      confirmLabel: t("确认并信任"),
      cancelLabel: t("取消"),
    }),
    onKeyMismatch: ({ gatewayId, expectedSafetyNumber, receivedSafetyNumber }) => confirmDialogController.confirmAction({
      title: t("检测到 Gateway 身份密钥变更"),
      message: tf(
        "警告：此 Gateway（{gatewayId}）的端到端加密公钥与此前记录不一致，可能存在中间人攻击或 Gateway 已被重新安装。\n\n原安全码：{expected}\n当前安全码：{received}\n\n如非您本人重装 Gateway，请立即取消。",
        {
          gatewayId,
          expected: expectedSafetyNumber,
          received: receivedSafetyNumber,
        },
      ),
      confirmLabel: t("仍要更新信任"),
      cancelLabel: t("取消"),
      tone: "danger",
    }),
  });

  const consoleApi = createConsoleApi({
    fetchImpl: consoleE2eeTransport.fetch,
    getToken: () => state.token,
    getAuthGeneration: ctx.getAuthGeneration,
    onUnauthorized: () => ctx.showLogin(t("登录已失效，请重新登录。")),
    resolvePath: (path) => withConsoleBasePath(path, CONSOLE_BASE_PATH),
  });


  const sessionBranchController = createConsoleSessionBranchController({
    requestJson: ctx.requestJson,
    getConnectionKey: () => state.token,
    getNavigationKey: () => `${state.view}:${state.selectedSessionId}:${ctx.branchNavigationRevision}`,
    getCapabilities: ctx.sessionBranchCapabilities,
    getTargets: () => enabledSessionProviderCatalogs(state.summary || {}, "development"),
    pickTarget: options => pickConsoleHandoffTarget(document, sessionBranchView.t, options),
    onChange: () => {
      sessionBranchView.render();
      sessionBranchView.syncButtons();
    },
    onCreated: async (session, context) => {
      ctx.upsertConsoleSession(session);
      ctx.renderSessionList();
      return context.canNavigate ? openBranchSession(session, context) : false;
    },
    onOpenSession: openBranchSession,
  });

  const sessionBranchView = createConsoleSessionBranchView({
    document, controller: sessionBranchController, getSession: ctx.selectedSession,
    getLocale: getConsoleLocale, t, sessionTitle: sessionDisplayTitle,
  });


  async function openBranchSession(session, options) {
    ctx.upsertConsoleSession(session);
    await ctx.selectSession(session.id, {
      session,
      allowHidden: options.allowHidden,
      backgroundLoad: true,
      preserveDrafts: true,
      protectedSessionIds: [options.sourceId],
    });
    const opened = state.selectedSessionId === session.id;
    if (!opened) ctx.showSessionNotice(sessionBranchView.t("已保留当前聊天和草稿，请先关闭一个标签页再打开。"));
    return opened;
  }


  const workspaceGitController = createWorkspaceGitController({
    requestJson: ctx.requestJson,
    onChange: (view) => { workspaceGitExplorer.sync(view); workspaceGitView.render(view); },
  });

  const workspaceGitExplorer = createWorkspaceGitExplorer({
    document, controller: workspaceGitController, requestJson: ctx.requestJson, loadReaderModule: loadCodeReaderModule,
    getLocale: getConsoleLocale, t, formatDateTime, workbench: elements.sessionWorkbench,
    host: document.querySelector(".session-tool-layer"), branchHost: document.getElementById("sessionGitPanel"),
  });

  const workspaceGitView = createWorkspaceGitView({
    onBranch: workspaceGitExplorer.openBranches, onFile: workspaceGitExplorer.openFile,
    createCommit: workspaceGitExplorer.createCommit,
    document, controller: workspaceGitController, t, tf, formatDateTime, getLocale: getConsoleLocale,
    elements: {
      summary: document.getElementById("sessionGitSummary"),
      refresh: elements.sessionGitRefresh,
      filesTab: document.getElementById("sessionGitFilesTab"),
      historyTab: document.getElementById("sessionGitHistoryTab"),
      filesSection: document.getElementById("sessionGitFilesSection"),
      historySection: document.getElementById("sessionGitHistorySection"),
      filesList: document.getElementById("sessionGitFilesList"),
      historyList: document.getElementById("sessionGitHistoryList"),
      filesContent: document.getElementById("sessionGitFilesContent"),
      historyContent: document.getElementById("sessionGitHistoryContent"),
      filesMessage: document.getElementById("sessionGitFilesMessage"),
      historyMessage: document.getElementById("sessionGitHistoryMessage"),
      filesMore: document.getElementById("sessionGitFilesMore"),
      historyMore: document.getElementById("sessionGitHistoryMore"),
    },
  });


  const sessionDiffWorkbenchController = createSessionDiffController({
    document,
    elements: {
      empty: elements.sessionDiffWorkbenchEmpty,
      content: elements.sessionDiffWorkbenchContent,
      title: elements.sessionDiffWorkbenchTitle,
      path: elements.sessionDiffWorkbenchPath,
      language: elements.sessionDiffWorkbenchLanguage,
      status: elements.sessionDiffWorkbenchStatus,
      unified: elements.sessionDiffUnified,
      split: elements.sessionDiffSplit,
      ignoreWhitespace: elements.sessionDiffIgnoreWhitespace,
      wrap: elements.sessionDiffWrap,
      previousChange: elements.sessionDiffPreviousChange,
      nextChange: elements.sessionDiffNextChange,
      error: elements.sessionDiffWorkbenchError,
      reader: elements.sessionDiffWorkbenchReader,
      fallback: elements.sessionDiffWorkbenchFallback,
      pageStatus: elements.sessionDiffPageStatus,
      previousPage: elements.sessionDiffPreviousPage,
      nextPage: elements.sessionDiffNextPage,
    },
    requestJson: ctx.requestJson,
    loadReaderModule: loadCodeReaderModule,
    getSession: ctx.selectedSession,
    getState: () => state.sessionChangesWorkbench.diff,
    t,
  });


  const sessionChangesWorkbenchController = createSessionChangesController({
    document,
    timerScope: window,
    elements: {
      workbench: elements.sessionChangesWorkbench,
      heading: elements.sessionChangesWorkbenchTitle,
      sessionTitle: elements.sessionChangesSessionTitle,
      close: elements.sessionChangesClose,
      search: elements.sessionChangesSearch,
      filters: elements.sessionChangesFilters,
      summary: elements.sessionChangesSummary,
      error: elements.sessionChangesError,
      list: elements.sessionChangesList,
      pageStatus: elements.sessionChangesPageStatus,
      previous: elements.sessionChangesPrevious,
      next: elements.sessionChangesNext,
    },
    requestJson: ctx.requestJson,
    getSession: ctx.selectedSession,
    getState: () => state.sessionChangesWorkbench,
    diffController: sessionDiffWorkbenchController,
    t,
    onLayoutChange: (open) => {
      elements.sessionWorkbench?.classList.toggle("changes-open", open);
      ctx.syncWorkspaceGitPanel();
    },
    onCloseFocus: () => elements.sessionDrawerToggle?.focus({ preventScroll: true }),
  });


  const confirmDialogController = createConsoleConfirmDialogController({
    elements: {
      dialog: elements.consoleConfirmDialog,
      title: elements.consoleConfirmDialogTitle,
      message: elements.consoleConfirmDialogMessage,
      closeButton: elements.consoleConfirmDialogClose,
      cancelButton: elements.consoleConfirmDialogCancel,
      confirmButton: elements.consoleConfirmDialogConfirm,
    },
    documentRef: document,
    requestFrame: (callback) => window.requestAnimationFrame(callback),
  });

  const scheduleDraftActionRunner = createScheduleDraftActionRunner({
    requestJson: (...args) => ctx.requestJson(...args),
  });


  const workspaceSuggestionsController = createSessionWorkspaceSuggestionsController({
    input: elements.sessionCreateWorkspace,
    list: elements.sessionWorkspaceSuggestions,
    dropdown: elements.sessionWorkspaceDropdown,
    search: elements.sessionWorkspaceSearch,
    preview: elements.sessionCreateWorkspacePreview,
    isAvailable: () => state.sessionCreateOpen && state.sessionCreateType === "development"
      && !state.sessionCreateLoading && !state.sessionWorkspacePicker.open,
  });


  const workspacePickerController = createSessionWorkspacePickerController({
    state,
    elements: {
      openButton: elements.sessionWorkspacePickerOpen,
      dialog: elements.sessionWorkspacePickerDialog,
      closeButton: elements.sessionWorkspacePickerClose,
      rootSelect: elements.sessionWorkspacePickerRoot,
      rootAdd: document.getElementById("sessionWorkspaceRootAdd"),
      rootForm: document.getElementById("sessionWorkspaceRootForm"),
      rootPath: document.getElementById("sessionWorkspaceRootPath"),
      rootCancel: document.getElementById("sessionWorkspaceRootCancel"),
      rootSave: document.getElementById("sessionWorkspaceRootSave"),
      rootError: document.getElementById("sessionWorkspaceRootError"),
      upButton: elements.sessionWorkspacePickerUp,
      refreshButton: elements.sessionWorkspacePickerRefresh,
      pathLabel: elements.sessionWorkspacePickerPath,
      list: elements.sessionWorkspacePickerList,
      status: elements.sessionWorkspacePickerStatus,
      cancelButton: elements.sessionWorkspacePickerCancel,
      selectButton: elements.sessionWorkspacePickerSelect,
      workspaceInput: elements.sessionCreateWorkspace,
    },
    requestJson: (...args) => ctx.requestJson(...args),
    refreshSelect: (select) => refreshThemedSelect(select),
    isCreateLoading: () => state.sessionCreateLoading,
  });


  const sessionAgentPresetController = createSessionAgentPresetController({
    elements: {
      field: elements.sessionCreateAgentPresetField,
      select: elements.sessionCreateAgentPreset,
      hint: elements.sessionCreateAgentPresetHint,
    },
    getSelectedProvider: () => ctx.selectedSessionCreateProvider(),
    isDevelopmentSession: () => state.sessionCreateType === "development",
    requestJson: ctx.requestJson,
    refreshSelect: refreshThemedSelect,
    isCreateLoading: () => state.sessionCreateLoading,
    onStateChange: () => ctx.renderSessionCreatePanel(),
  });


  const sessionRuntimeConfigController = createConsoleSessionRuntimeConfigController({
    state,
    elements: {
      button: elements.sessionRuntimeConfigButton,
      summary: elements.sessionRuntimeConfigSummary,
      popover: elements.sessionRuntimeConfigPopover,
      rootPanel: elements.sessionRuntimeRootPanel,
      modelButton: elements.sessionRuntimeModelButton,
      modelValue: elements.sessionRuntimeModelValue,
      fastToggle: elements.sessionRuntimeFastToggle,
      reasoningSection: elements.sessionRuntimeReasoningSection,
      reasoningValue: elements.sessionRuntimeReasoningValue,
      reasoningGroup: elements.sessionRuntimeReasoningGroup,
    },
    getSelectedSession: () => ctx.selectedSession(),
    getSessionModels: (session) => ctx.sessionProviderModels(session),
    getProviderCatalog: (session) => resolveSessionProviderCatalog(
      state.summary || {},
      session?.providerConfigId,
      session?.provider,
    ),
    getProviderCapabilities: (session) => ctx.sessionProviderCapabilities(session),
    requestJson: (...args) => ctx.requestJson(...args),
    upsertSession: (session) => ctx.upsertConsoleSession(session),
    notify: (...args) => ctx.showSessionNotice(...args),
    renderShell: () => ctx.renderSessionShell(),
    unifiedPicker: true,
    documentRef: document,
    requestFrame: (callback) => window.requestAnimationFrame(callback),
  });


  const sessionPermissionController = createConsoleSessionPermissionController({
    state,
    elements: {
      button: elements.sessionPermissionButton,
      label: elements.sessionPermissionLabel,
      popover: elements.sessionPermissionPopover,
      options: elements.sessionPermissionOptions,
    },
    getSelectedSession: () => ctx.selectedSession(),
    getProviderCapabilities: (session) => ctx.sessionProviderCapabilities(session),
    requestJson: (...args) => ctx.requestJson(...args),
    upsertSession: (session) => ctx.upsertConsoleSession(session),
    notify: (...args) => ctx.showSessionNotice(...args),
    renderShell: () => ctx.renderSessionShell(),
    documentRef: document,
  });
  Object.assign(ctx, {
    inputRequestController,
    soundController,
    imagePreview,
    generatedImageController,
    topbarStatusController,
    topbarQuotaController,
    sessionMessageScrollController,
    sessionStageClockController,
    sessionCockpitController,
    consoleLoading,
    consoleE2eeTransport,
    consoleApi,
    sessionBranchController,
    sessionBranchView,
    openBranchSession,
    workspaceGitController,
    workspaceGitExplorer,
    workspaceGitView,
    sessionDiffWorkbenchController,
    sessionChangesWorkbenchController,
    confirmDialogController,
    scheduleDraftActionRunner,
    workspaceSuggestionsController,
    workspacePickerController,
    sessionAgentPresetController,
    sessionRuntimeConfigController,
    sessionPermissionController,
  });
}
