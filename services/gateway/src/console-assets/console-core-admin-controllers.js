/**
 * 延迟特性加载器与系统/Provider/连接/Relay/Markdown 控制器装配。
 */
export function registerConsoleAdminControllers(ctx) {
  const {
    SESSION_HIDDEN_DEFAULT_QUICK_PROMPTS_KEY,
    SESSION_IMPORT_CONCURRENCY,
    SESSION_IMPORT_MAX_POLL_ERRORS,
    SESSION_IMPORT_POLL_INTERVAL_MS,
    SESSION_QUICK_PROMPTS_KEY,
    clearNode,
    compactEventText,
    consoleFeatureModuleUrl,
    createApiProviderController,
    createConnectionPageController,
    createConsoleFeatureLoader,
    createConsoleImageFeedback,
    createConsoleProviderAddDialogController,
    createDashboardOverviewController,
    createFilePaneController,
    createSessionToolFloatController,
    createHealthController,
    createImportPanelController,
    createMarkdownController,
    createModelPicker,
    createModelReasoningController,
    createProviderUsagePanelController,
    createQuickPromptsController,
    createRelayAccessController,
    createSessionFileTreeState,
    createSessionImageRail,
    createToolPageTabs,
    createUsageReportToggle,
    disposeThemedSelects,
    el,
    elements,
    emptyState,
    enabledSessionProviderCatalogs,
    enhanceSelects,
    formatBytes,
    formatDateTime,
    formatFullNumber,
    formatHourLabel,
    formatNumber,
    formatShortEffortLabel,
    formatTokenCount,
    importableThreadGroups,
    importableThreadKey,
    isAssistantSession,
    languageDescriptorForFile,
    limitSessionFileSearchResults,
    loadCodeReaderModule,
    providerIconDescriptor,
    reasoningOptionsForModel,
    refreshThemedSelect,
    renderUsageCalendar,
    resolveModelBrandKey,
    runWithConcurrency,
    sessionDisplayTitle,
    sessionFileDirectoryAncestors,
    sessionFileTreeRows,
    sessionProviderOptionValue,
    setStorageValue,
    state,
    storeSessionDirectoryListing,
    t,
    tag,
    toggleSessionFileDirectory,
    validateFeedbackCapacity,
    workspaceTail,
  } = ctx;

  const extensionFeatureLoader = createConsoleFeatureLoader({
    exportName: "createExtensionCenterController",
    loadModule: (requestVersion) => import(consoleFeatureModuleUrl("./console-extensions.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-provider-capabilities-20261010-provider-routing-20261010-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-extension-tools-20261105-antigravity-20261121", requestVersion)),
    createController: (factory) => factory({
      state,
      elements: {
        summary: elements.extensionSummary,
        sourceSwitcher: elements.extensionSourceSwitcher,
        sourceStatus: elements.extensionSourceStatus,
        categoryStatus: elements.extensionCategoryStatus,
        refreshButton: elements.extensionRefreshButton,
        tabs: elements.extensionTabs,
        searchInput: elements.extensionSearchInput,
        workspaceField: elements.extensionWorkspaceField,
        workspaceSelect: elements.extensionWorkspaceSelect,
        oauthManualPanel: elements.mcpOauthManualPanel,
        oauthAuthorizationLink: elements.mcpOauthAuthorizationLink,
        oauthAuthorizationCopyButton: elements.mcpOauthAuthorizationCopyButton,
        oauthCallbackUrlInput: elements.mcpOauthCallbackUrlInput,
        oauthCallbackSubmitButton: elements.mcpOauthCallbackSubmitButton,
        oauthCallbackCancelButton: elements.mcpOauthCallbackCancelButton,
        oauthManualStatus: elements.mcpOauthManualStatus,
        error: elements.extensionError,
        list: elements.extensionList,
        dialog: elements.extensionDialog,
        dialogTitle: elements.extensionDialogTitle,
        dialogClose: elements.extensionDialogClose,
        dialogBody: elements.extensionDialogBody,
      },
      requestJson: (...args) => ctx.requestJson(...args),
      notify: (...args) => ctx.showSessionNotice(...args),
      getSummary: () => state.summary,
      confirmAction: (...args) => ctx.confirmDialogController.confirmAction(...args),
      refreshSelect: (select) => refreshThemedSelect(select),
    }),
  });


  const taskbotsFeatureLoader = createConsoleFeatureLoader({
    exportName: "createConsoleTaskBotsController",
    loadModule: (requestVersion) => import(consoleFeatureModuleUrl("./console-taskbots.js?v=taskbots-unified-overlay-20261202", requestVersion)),
    createController: (factory) => factory({
      requestJson: (...args) => ctx.requestJson(...args),
      requestBlob: (...args) => ctx.requestBlob(...args),
      renderMarkdown: (text, options) => markdownController.renderMarkdown(text, options),
      copyText: (text) => ctx.copyText(text),
      notify: (...args) => ctx.showSessionNotice(...args),
      confirmAction: (...args) => ctx.confirmDialogController.confirmAction(...args),
      getProviderCatalogs: () => enabledSessionProviderCatalogs(state.summary || {}, "development")
        .map((catalog) => ({ ...catalog, pickerConfigId: sessionProviderOptionValue(catalog) })),
      createModelPicker,
      formatShortEffortLabel,
      reasoningOptionsForModel,
      providerIconDescriptor,
      resolveModelBrandKey,
      t,
      documentRef: document,
      windowRef: window,
    }),
  });

  const botgroupsFeatureLoader = createConsoleFeatureLoader({
    exportName: "createConsoleBotGroupsController",
    loadModule: (requestVersion) => import(consoleFeatureModuleUrl("./console-botgroups.js?v=botgroups-session-cache-20261202", requestVersion)),
    createController: (factory) => factory({
      requestJson: (...args) => ctx.requestJson(...args),
      requestBlob: (...args) => ctx.requestBlob(...args),
      renderMarkdown: (text, options) => markdownController.renderMarkdown(text, options),
      copyText: (text) => ctx.copyText(text),
      notify: (...args) => ctx.showSessionNotice(...args),
      confirmAction: (...args) => ctx.confirmDialogController.confirmAction(...args),
      t,
      documentRef: document,
      windowRef: window,
    }),
  });


  const memoryFeatureLoader = createConsoleFeatureLoader({
    exportName: "createConsoleMemoryController",
    loadModule: (requestVersion) => import(consoleFeatureModuleUrl("./console-memory.js?v=memory-monthly-budget-20261119-memory-galaxy-hover-20261120-agent-metrics-20261102-antigravity-20261121-unified-workbench-20261125-v2", requestVersion)),
    createController: (factory) => factory({
      requestJson: (...args) => ctx.requestJson(...args),
      confirmAction: (...args) => ctx.confirmDialogController.confirmAction(...args),
      notify: (...args) => ctx.showSessionNotice(...args),
      openSession: async (sessionId) => {
        ctx.applyView("sessions");
        await ctx.loadSessions({ listOnly: true, skipAutoSelect: true });
        await ctx.selectSession(sessionId);
      },
      documentRef: document,
      windowRef: window,
    }),
  });


  const scheduleFeatureLoader = createConsoleFeatureLoader({
    exportName: "createConsoleSchedulesController",
    loadModule: (requestVersion) => import(consoleFeatureModuleUrl("./console-schedules.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126", requestVersion)),
    createController: (factory) => factory({
      requestJson: (...args) => ctx.requestJson(...args),
      renderMarkdown: (text, options) => markdownController.renderMarkdown(text, options),
      copyText: (text) => ctx.copyText(text),
      notify: (...args) => ctx.showSessionNotice(...args),
      getSummary: () => state.summary,
      getSessions: () => state.sessions,
      openSession: async (sessionId) => {
        ctx.applyView("sessions");
        await ctx.loadSessions({ listOnly: true, skipAutoSelect: true });
        await ctx.selectSession(sessionId);
      },
      documentRef: document,
      windowRef: window,
      confirmAction: (...args) => ctx.confirmDialogController.confirmAction(...args),
    }),
  });


  const notificationChannelFeatureLoader = createConsoleFeatureLoader({
    exportName: "createConsoleNotificationChannelsController",
    loadModule: (requestVersion) => import(consoleFeatureModuleUrl(
      "./console-notification-channels.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126",
      requestVersion,
    )),
    createController: (factory) => factory({
      requestJson: (...args) => ctx.requestJson(...args),
      notify: (...args) => ctx.showSessionNotice(...args),
      documentRef: document,
      windowRef: window,
      confirmAction: (...args) => ctx.confirmDialogController.confirmAction(...args),
    }),
  });


  const healthController = createHealthController({
    elements, state, formatNumber, formatDateTime, el, clearNode, emptyState, tag,
  });

  const { metricCard, renderTopbarHealth, renderServerHealth, renderDiagnostics } = healthController;


  const providerUsagePanelController = createProviderUsagePanelController({
    state,
    requestJson: ctx.requestJson,
  });


  const apiProviderController = createApiProviderController({
    state, elements, requestJson: ctx.requestJson, refreshDashboard: ctx.refreshDashboard, confirmDialogController: ctx.confirmDialogController,
    formatNumber, formatTokenCount, formatDateTime, el, clearNode,
    providerUsagePanelController, notify: ctx.showSessionNotice,
    enhanceSelects: (selects) => enhanceSelects(selects, { menuClassName: "provider-select-menu" }),
    disposeSelects: disposeThemedSelects,
    refreshSelect: refreshThemedSelect,
    onSelectProvider: () => providerPageTabs.select("config"),
  });

  const modelReasoningController = createModelReasoningController({
    requestJson: ctx.requestJson,
    refreshDashboard: ctx.refreshDashboard,
    confirmDialogController: ctx.confirmDialogController,
    refreshSelect: refreshThemedSelect,
    getProviders: () => state.providers || [],
    inline: true,
    elements: Object.fromEntries(Object.entries({
      trigger: "Trigger", dialog: "Dialog", closeButton: "Close",
      search: "Search", protocolFilter: "Filter", reload: "Reload", addButton: "Add", jsonToggle: "JsonToggle",
      moreButton: "MoreButton", moreMenu: "MoreMenu",
      importToggle: "ImportToggle", importPanel: "ImportPanel",
      tablePanel: "TablePanel", rows: "Rows", pagination: "Pagination", prev: "Prev", next: "Next", editor: "Editor",
      model: "Model", protocol: "Protocol", providerScope: "ProviderScope", displayName: "DisplayName",
      contextWindow: "ContextWindow", maxTokens: "MaxTokens", inputImage: "InputImage",
      costInput: "CostInput", costOutput: "CostOutput", costCacheRead: "CostCacheRead", costCacheWrite: "CostCacheWrite",
      advancedSection: "Advanced",
      efforts: "Efforts", customEffort: "CustomEffort", customField: "CustomField",
      addEffort: "AddEffort", defaultEffort: "Default", serviceTiers: "ServiceTiers", cancelEdit: "CancelEdit", saveEntry: "SaveEntry",
      jsonPanel: "JsonPanel", jsonText: "Json", saveJson: "SaveJson", status: "Status",
    }).map(([key, suffix]) => [key, document.getElementById(`modelReasoning${suffix}`)])),
  });

  const {
    loadApiConfig, loadLegacyApiConfig, addProvider, focusProviderCard,
    renderProviderCards, syncProviderButtons, updateProviderUpdatedLabel,
    providerTypeLabel, refreshSelectedProviderModelUsage,
  } = apiProviderController;


  const providerPageTabs = createToolPageTabs({
    root: document.getElementById("view-providers"), initialTab: "config",
    onChange: () => {
      if (state.token && state.view === "providers") ctx.syncProviderTab(++ctx.viewLoadGeneration);
    },
  });

  const automationPageTabs = createToolPageTabs({
    root: document.getElementById("view-automation"), initialTab: "tasks",
    onChange: () => {
      if (state.token && state.view === "automation") ctx.syncAutomationTab(++ctx.viewLoadGeneration);
    },
  });

  const systemPageTabs = createToolPageTabs({
    root: document.getElementById("view-system"), initialTab: "connection",
    onChange: () => {
      if (state.token && state.view === "system") ctx.syncSystemTab(++ctx.viewLoadGeneration);
    },
  });


  const filePaneController = createFilePaneController({
    state, elements, requestJson: ctx.requestJson, requestBlob: ctx.requestBlob, requestText: ctx.requestText, requestFileResponse: ctx.requestFileResponse,
    selectedSession: ctx.selectedSession, showSessionNotice: ctx.showSessionNotice, formatBytes, renderSessionToolWindows: ctx.renderSessionToolWindows,
    el, clearNode, emptyState, formatDateTime, languageDescriptorForFile,
    loadCodeReaderModule,
    sessionFileTreeRows, storeSessionDirectoryListing, toggleSessionFileDirectory,
    sessionFileDirectoryAncestors, limitSessionFileSearchResults,
    createSessionFileTreeState, isAssistantSession,
    beforeOpen: () => {
      if (state.sessionChangesWorkbench.open) ctx.sessionChangesWorkbenchController.close();
      ctx.closeSessionAgentDetail({ restoreFocus: false });
    },
    // Markdown 渲染器依赖文件抽屉的链接打开能力，晚于本控制器创建，这里在调用时再取。
    renderMarkdown: (text, options) => markdownController.renderMarkdown(text, options),
    openImagePreview: (options) => ctx.imagePreview.open(options),
  });

  const {
    resetSessionFilePane, closeSessionFilePane, openSessionFilePane,
    openSessionMarkdownFileLink, renderSessionFilePane, renderSessionFileTree,
    renderSessionFileReaderToolbar, loadSessionFiles, refreshSessionFileTree,
    loadSessionFilePreview, copySessionFileContent, downloadSelectedSessionFile,
    disposeSessionFileRequests, revokeSessionFilePreviewUrl,
    disposeSessionFilePreviewContent, expandSessionFilePath, searchSessionFiles,
  } = filePaneController;

  const sessionToolFloatController = createSessionToolFloatController({
    layer: elements.sessionToolLayer,
    document,
    storage: window.localStorage,
    onExpandChange: ({ key, expanded }) => {
      // 大屏展开代码阅读器时默认打开左侧目录栏，方便连续切文件；尊重用户手动切换偏好。
      if (key === "file-reader" && expanded && window.innerWidth >= 960 && !state.sessionFileReaderTreeUserSet) {
        filePaneController.toggleSessionFileReaderTree(true);
      }
    },
  });
  sessionToolFloatController.attachPanel(elements.sessionFilePane, {
    key: "files", minWidth: 280, minHeight: 260,
    headerSelector: ".session-file-actions", insertBeforeSelector: "#sessionFileClose",
  });
  sessionToolFloatController.attachPanel(elements.sessionFileReader, {
    key: "file-reader", minWidth: 420, minHeight: 320,
    headerSelector: ".session-file-reader-toolbar", insertBeforeSelector: "#sessionFileReaderClose",
  });
  sessionToolFloatController.attachPanel(elements.sessionDrawer, {
    key: "drawer", minWidth: 280, minHeight: 240,
    resolveKey: (panel) => (panel.classList.contains("is-git") ? "git" : "drawer"),
    headerSelector: ".session-drawer-header", insertBeforeSelector: "#sessionDrawerClose",
  });
  sessionToolFloatController.attachPanel(elements.sessionAgentDetailDrawer, {
    key: "agent-detail", minWidth: 340, minHeight: 260,
    headerSelector: ".session-agent-detail-header", insertBeforeSelector: "#sessionAgentDetailClose",
  });
  const existingGitDiff = elements.sessionToolLayer?.querySelector?.(".workspace-git-diff");
  if (existingGitDiff) {
    sessionToolFloatController.attachPanel(existingGitDiff, {
      key: "git-diff", minWidth: 460, minHeight: 320,
      headerSelector: ".workspace-git-diff-actions", insertBeforeSelector: ".workspace-git-diff-actions > :last-child",
    });
  }


  const dashboardOverviewController = createDashboardOverviewController({
    state, elements, selectSession: ctx.selectSession, applyView: ctx.applyView, openSessionFilePane,
    renderGatewayVersion: ctx.renderGatewayVersion, renderSessionList: ctx.renderSessionList, renderSessionListSearchState: ctx.renderSessionListSearchState,
    setActivePeriodButton: ctx.setActivePeriodButton,
    formatNumber, formatTokenCount, formatFullNumber, formatDateTime, formatHourLabel,
    sessionDisplayTitle, workspaceTail, el, clearNode, emptyState, tag,
    renderUsageCalendar,
  });

  const {
    renderMetricSummary, renderUsageAnalytics,
    renderWorkspaces, openWorkspaceSessions, openWorkspaceFiles,
    renderUsage,
  } = dashboardOverviewController;


  const importPanelController = createImportPanelController({
    state, elements, requestJson: ctx.requestJson, requestBlob: ctx.requestBlob, createWorkspacePathLabel: ctx.createWorkspacePathLabel, loadSessions: ctx.loadSessions,
    providerLabel: ctx.providerLabel, renderSessionWorkbench: ctx.renderSessionWorkbench, upsertConsoleSession: ctx.upsertConsoleSession,
    importableThreadKey, importableThreadGroups, compactEventText, runWithConcurrency,
    formatDateTime, el, clearNode, emptyState, tag,
    SESSION_IMPORT_CONCURRENCY, SESSION_IMPORT_POLL_INTERVAL_MS, SESSION_IMPORT_MAX_POLL_ERRORS,
  });

  const {
    loadImportableThreads, openSessionImportPanel,
    closeSessionImportPanel, renderSessionImportPanel, importSelectedThreads,
  } = importPanelController;


  const connectionPageController = createConnectionPageController({
    state, elements, requestJson: ctx.requestJson, formatBytes, formatDateTime,
    el, clearNode, emptyState, tag,
  });

  const {
    loadConnection, copyConnectionValue, statusLabel,
    stopConnectionQrCountdown, syncConnectionQrCountdown, renderConnectionPage,
    toggleConnectionDetails,
  } = connectionPageController;


  const relayAccessController = createRelayAccessController({
    state,
    elements,
    requestJson: ctx.requestJson,
    refreshConnection: () => loadConnection({ force: true }),
  });

  const {
    loadRelayAccess, renderRelayAccess, toggleRelayAccess,
    toggleRelayAccessDetails,
    startRelayAccessPolling, stopRelayAccessPolling,
  } = relayAccessController;

  const usageReportToggle = createUsageReportToggle({
    state,
    toggle: document.getElementById("usageReportToggleSwitch"),
    requestJson: ctx.requestJson,
  });


  const quickPromptsController = createQuickPromptsController({
    state, elements, setStorageValue, SESSION_QUICK_PROMPTS_KEY,
    SESSION_HIDDEN_DEFAULT_QUICK_PROMPTS_KEY, el, clearNode,
  });

  const {
    renderSessionQuickPrompts, updateSessionQuickPromptAvailability,
    addCustomQuickPrompt, closeQuickPromptForm,
    handleQuickPromptInputKeydown, handleSessionQuickPromptsClick,
  } = quickPromptsController;


  const markdownController = createMarkdownController({
    state, requestJson: ctx.requestJson, requestBlob: ctx.requestBlob, selectedSession: ctx.selectedSession, openSessionMarkdownFileLink,
    openImagePreview: (options) => void ctx.imagePreview.open(options),
  });

  const { renderMarkdown } = markdownController;

  const sessionImageRail = createSessionImageRail({
    host: elements.sessionDetail, stream: elements.sessionMessages, t,
    loadImage: (sessionId, source, signal) => markdownController.loadSessionImage(sessionId, source, signal),
    openPreview: (options) => ctx.imagePreview.open(options),
    closePreview: () => ctx.imagePreview.close(),
  });

  const imageFeedback = createConsoleImageFeedback({
    document, t, selectedSession: ctx.selectedSession,
    getCandidates: (id) => sessionImageRail.images(id),
    loadImage: (id, source, signal) => markdownController.loadSessionImage(id, source, signal),
    addDraft: (draft) => {
      if (draft.sessionId !== ctx.selectedSession()?.id || state.sessionActionLoading || elements.sessionPromptInput.disabled) {
        throw new Error(t("当前会话不可添加反馈，请稍后重试。"));
      }
      if (state.sessionImageFeedback) throw new Error(t("已有图片反馈，请先发送或移除。"));
      validateFeedbackCapacity(state.sessionPendingAttachments.length, draft.files.length);
      state.sessionImageFeedback = draft;
      const tab = ctx.activeSessionTab();
      if (tab) tab.imageFeedback = draft;
      ctx.renderSessionPendingContext(); ctx.renderSessionComposerAction();
      // 弹窗关闭恢复原触发焦点后，将用户带回待发送草稿。
      queueMicrotask(() => elements.sessionPromptInput.focus({ preventScroll: true }));
    },
  });



  const providerAddDialogController = createConsoleProviderAddDialogController({
    elements: {
      trigger: elements.addProviderButton,
      dialog: elements.providerAddDialog,
      closeButton: elements.providerAddDialogClose,
      cancelButton: elements.providerAddDialogCancel,
      options: elements.providerAddDialogOptions,
      status: elements.providerAddDialogStatus,
    },
    onOpen: () => { elements.providerEditDialog.hidden = true; providerPageTabs.select("config"); },
    onClose: () => { elements.providerEditDialog.hidden = false; },
    onSelect: (type) => addProvider(type),
    onSuccess: (provider) => {
      if (provider?.id) {
        focusProviderCard(provider.id);
      }
    },
    documentRef: document,
  });
  Object.assign(ctx, {
    extensionFeatureLoader,
    taskbotsFeatureLoader,
    botgroupsFeatureLoader,
    memoryFeatureLoader,
    scheduleFeatureLoader,
    notificationChannelFeatureLoader,
    healthController,
    metricCard,
    renderTopbarHealth,
    renderServerHealth,
    renderDiagnostics,
    providerUsagePanelController,
    apiProviderController,
    modelReasoningController,
    loadApiConfig,
    loadLegacyApiConfig,
    addProvider,
    focusProviderCard,
    renderProviderCards,
    syncProviderButtons,
    updateProviderUpdatedLabel,
    providerTypeLabel,
    refreshSelectedProviderModelUsage,
    providerPageTabs,
    automationPageTabs,
    systemPageTabs,
    filePaneController,
    resetSessionFilePane,
    closeSessionFilePane,
    openSessionFilePane,
    openSessionMarkdownFileLink,
    renderSessionFilePane,
    renderSessionFileTree,
    renderSessionFileReaderToolbar,
    loadSessionFiles,
    refreshSessionFileTree,
    loadSessionFilePreview,
    copySessionFileContent,
    downloadSelectedSessionFile,
    disposeSessionFileRequests,
    revokeSessionFilePreviewUrl,
    disposeSessionFilePreviewContent,
    expandSessionFilePath,
    searchSessionFiles,
    dashboardOverviewController,
    renderMetricSummary,
    renderUsageAnalytics,
    renderWorkspaces,
    openWorkspaceSessions,
    openWorkspaceFiles,
    renderUsage,
    importPanelController,
    loadImportableThreads,
    openSessionImportPanel,
    closeSessionImportPanel,
    renderSessionImportPanel,
    importSelectedThreads,
    connectionPageController,
    loadConnection,
    copyConnectionValue,
    statusLabel,
    stopConnectionQrCountdown,
    syncConnectionQrCountdown,
    renderConnectionPage,
    toggleConnectionDetails,
    relayAccessController,
    loadRelayAccess,
    renderRelayAccess,
    toggleRelayAccess,
    toggleRelayAccessDetails,
    startRelayAccessPolling,
    stopRelayAccessPolling,
    usageReportToggle,
    quickPromptsController,
    renderSessionQuickPrompts,
    updateSessionQuickPromptAvailability,
    addCustomQuickPrompt,
    closeQuickPromptForm,
    handleQuickPromptInputKeydown,
    handleSessionQuickPromptsClick,
    markdownController,
    renderMarkdown,
    sessionImageRail,
    sessionToolFloatController,
    imageFeedback,
    providerAddDialogController,
  });
}
