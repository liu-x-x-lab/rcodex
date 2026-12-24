/**
 * 全局渲染、语言切换、用量分析与 Console 全局 WebSocket 同步。
 */
export function registerConsoleDashboardLive(ctx) {
  const {
    CONSOLE_BASE_PATH,
    applyConsolePaginatedSessionUpdates,
    applyConsoleSessionsUpdate,
    applyStaticConsoleTranslations,
    assistantSessionCapability,
    beginConnectionGeneration,
    buildConsoleWebSocketUrl,
    consoleSummaryRefreshDelay,
    elements,
    getConsoleLocale,
    invalidateReconnectState,
    isCurrentConnectionGeneration,
    reconcileConsoleSessionSnapshot,
    reconnectDelayMs,
    resetReconnectState,
    shouldReconcileTerminalSession,
    state,
    t,
    toggleConsoleLocale,
  } = ctx;

  function renderAll() {
    renderAllWithOptions();
  }


  function renderLocaleControls() {
    const isEnglish = getConsoleLocale() === "en";
    const label = isEnglish ? "EN" : "中";
    const actionLabel = t(isEnglish ? "切换到中文" : "切换到英文");
    for (const button of [elements.localeToggleButton, elements.loginLocaleToggleButton]) {
      if (!button) continue;
      button.title = actionLabel;
      button.setAttribute("aria-label", actionLabel);
      const labelNode = button.querySelector(".locale-toggle-label");
      if (labelNode) labelNode.textContent = label;
    }
    for (const button of elements.tabButtons) {
      const englishLabel = button.getAttribute("data-rail-label-en");
      if (!englishLabel) continue;
      const railLabel = isEnglish ? englishLabel : button.getAttribute("data-i18n-title");
      button.setAttribute("title", railLabel);
      button.setAttribute("aria-label", railLabel);
    }
  }


  function renderLocaleSensitiveView() {
    applyStaticConsoleTranslations(document);
    ctx.sessionToolFloatController?.refreshLocale();
    renderLocaleControls();
    ctx.renderSoundToggle();
    ctx.applyTheme();
    if (!state.token) return;
    ctx.renderProviderCards(state.providers);
    ctx.modelReasoningController.syncProviders();
    if (state.summary) renderAllWithOptions({ skipAnimation: true });
    if (state.view === "sessions") ctx.renderSessionWorkbench();
    ctx.extensionFeatureLoader.peek()?.render?.();
    ctx.scheduleFeatureLoader.peek()?.render?.();
    ctx.taskbotsFeatureLoader.peek()?.render?.();
    ctx.memoryFeatureLoader.peek()?.render?.();
    ctx.notificationChannelFeatureLoader.peek()?.render?.();
    ctx.renderRelayAccess();
  }


  function toggleLocale() {
    toggleConsoleLocale();
  }


  function renderAllWithOptions(options = {}) {
    const summary = state.summary;
    if (!summary) {
      return;
    }
    ctx.renderMetricSummary(summary);
    ctx.renderWorkspaces(summary);
    ctx.extensionFeatureLoader.peek()?.syncWorkspaces();
    ctx.workspaceSuggestionsController.sync(summary.workspaces);
    // 目录更新统一经过表单渲染，异步默认值才能与草稿基准一并更新。
    ctx.renderSessionCreatePanel();
    if (state.view === "providers" && ctx.providerPageTabs.current() === "usage") ctx.renderUsage(summary);
    ctx.refreshSelectedProviderModelUsage();
    ctx.syncApprovalDetails(summary);
    ctx.renderDiagnostics(summary);
    ctx.renderServerHealth();
    if (state.view === "providers" && ctx.providerPageTabs.current() === "usage") {
      void loadUsageAnalytics();
    }
    if (options.refreshSessions && state.view === "sessions") {
      void ctx.loadSessions({ listOnly: true, skipAutoSelect: true });
    }
    if (options.skipAnimation) {
      return;
    }
    if (!state.hasPlayedIntro) {
      state.hasPlayedIntro = true;
      ctx.runIntroAnimation();
    } else {
      ctx.runRefreshAnimation();
    }
  }


  function renderUsageAnalyticsStatus() {
    if (!elements.usageAnalyticsMessage) return;
    elements.usageAnalyticsMessage.textContent = state.usageAnalyticsLoading
      ? t("正在读取本地用量…")
      : state.usageAnalyticsError;
    elements.usageAnalyticsMessage.hidden = !elements.usageAnalyticsMessage.textContent;
  }


  async function loadUsageAnalytics(options = {}) {
    if (!state.token) return state.usageAnalytics;
    const period = state.usagePeriod;
    const cached = state.usageAnalyticsByPeriod.get(period);
    if (!options.refresh && cached && Date.now() - cached.loadedAt < 15_000) {
      state.usageAnalytics = cached.value;
      state.usageAnalyticsError = "";
      ctx.renderUsageAnalytics(cached.value);
      renderUsageAnalyticsStatus();
      return cached.value;
    }

    const requestId = ++state.usageAnalyticsRequestId;
    state.usageAnalyticsLoading = true;
    state.usageAnalyticsError = "";
    state.usageAnalytics = cached?.value ?? null;
    if (state.usageAnalytics) ctx.renderUsageAnalytics(state.usageAnalytics);
    renderUsageAnalyticsStatus();
    try {
      const analytics = await ctx.requestJson(
        `/console-api/usage-analytics?period=${encodeURIComponent(period)}&view=console`,
      );
      if (
        requestId !== state.usageAnalyticsRequestId
        || state.usagePeriod !== period
        || !state.token
      ) {
        return state.usageAnalytics;
      }
      state.usageAnalytics = analytics;
      state.usageAnalyticsByPeriod.set(period, {
        value: analytics,
        loadedAt: Date.now(),
      });
      ctx.renderUsageAnalytics(analytics);
      return analytics;
    } catch (error) {
      if (requestId !== state.usageAnalyticsRequestId) {
        return state.usageAnalytics;
      }
      if (!(error instanceof Error && error.message === "unauthorized")) {
        state.usageAnalyticsError = state.usageAnalytics
          ? t("刷新失败，显示上次结果")
          : t("暂时无法读取本地用量，请稍后重试");
      }
      return state.usageAnalytics;
    } finally {
      if (requestId === state.usageAnalyticsRequestId) {
        state.usageAnalyticsLoading = false;
        renderUsageAnalyticsStatus();
      }
    }
  }


  function consoleWebSocketUrl() {
    const params = new URLSearchParams({
      token: state.token,
      clientType: "console",
      clientInstanceId: state.consoleClientInstanceId,
      viewId: state.consoleViewId,
      sessionListMode: "paginated",
      view: "console",
    });
    return buildConsoleWebSocketUrl(
      `/console-ws?${params.toString()}`,
      window.location,
      CONSOLE_BASE_PATH,
    );
  }


  function closeConsoleSocket(options = {}) {
    window.clearTimeout(state.consoleReconnect.timer);
    window.clearTimeout(state.consoleSummaryRefreshTimer);
    state.consoleReconnect.timer = 0;
    state.consoleSummaryRefreshTimer = 0;
    if (options.permanent !== false) {
      invalidateReconnectState(state.consoleReconnect, window.clearTimeout.bind(window));
    }
    if (state.consoleSocket) {
      const socket = state.consoleSocket;
      state.consoleSocket = null;
      socket.close();
    }
    state.consoleSocketReady = false;
  }


  function scheduleConsoleReconnect() {
    window.clearTimeout(state.consoleReconnect.timer);
    state.consoleReconnect.timer = 0;
    if (
      !state.token
      || state.consoleReconnect.intentionalClose
      || elements.dashboardView.classList.contains("hidden")
    ) {
      return;
    }
    if (globalThis.navigator?.onLine === false) {
      return;
    }
    const delay = reconnectDelayMs(state.consoleReconnect.attempt);
    state.consoleReconnect.attempt += 1;
    state.consoleReconnect.timer = window.setTimeout(() => {
      state.consoleReconnect.timer = 0;
      openConsoleSocket();
    }, delay);
  }


  function applyConsoleSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== "object") {
      return;
    }
    state.summary = snapshot.summary || state.summary;
    state.serverHealth = snapshot.serverHealth || state.serverHealth;
    state.clients = snapshot.clients || state.clients;
    state.consoleRevision = Math.max(0, Math.trunc(snapshot.revision || 0));
    state.consoleSummaryDirty = false;
    state.consoleSummaryLastRefreshAt = Date.now();
    if (Array.isArray(snapshot.sessions)) {
      const paginationInitialized = state.sessionPagination.active.initialized
        || state.sessionPagination.hidden.initialized;
      if (!paginationInitialized) {
        state.sessions = snapshot.sessions;
      }
    }
    renderAllWithOptions({ refreshSessions: false });
    if (state.view === "sessions") {
      ctx.renderSessionWorkbench();
    }
  }


  function scheduleConsoleSummaryRefresh(force = false) {
    window.clearTimeout(state.consoleSummaryRefreshTimer);
    state.consoleSummaryRefreshTimer = 0;
    const delay = consoleSummaryRefreshDelay({
      dirty: state.consoleSummaryDirty,
      view: state.view,
      now: Date.now(),
      lastRefreshAt: state.consoleSummaryLastRefreshAt,
      force,
    });
    if (delay === null) {
      return;
    }
    state.consoleSummaryRefreshTimer = window.setTimeout(async () => {
      state.consoleSummaryRefreshTimer = 0;
      await refreshDashboard({ refreshSessions: false });
    }, delay);
  }


  function applyConsoleSessionUpdates(payload) {
    const result = applyConsoleSessionsUpdate({
      sessions: state.sessions,
      revision: state.consoleRevision,
      seenEventKeys: state.consoleSeenEventKeys,
    }, payload);
    state.consoleRevision = result.revision;
    state.consoleSummaryDirty = true;
    for (const event of result.events) {
      void ctx.playConsoleEventSound(event);
    }

    const sessionUpdates = payload?.sessions || [];
    const paginationUpdate = applyConsolePaginatedSessionUpdates(
      state.sessionPagination,
      sessionUpdates,
    );
    for (const session of sessionUpdates) {
      const tab = state.sessionTabs.byId.get(session?.id);
      if (tab) {
        const previousSession = tab.session;
        tab.session = reconcileConsoleSessionSnapshot(tab.session, session);
        if (tab.loaded && shouldReconcileTerminalSession(previousSession, tab.session)) {
          // 状态与详情走不同连接；终态只触发一次防抖快照，补齐仍在详情通道排队的长回答。
          ctx.scheduleSessionRefresh(tab.id);
        }
      }
    }
    ctx.projectConsoleSessionPages();
    ctx.renderSessionList();
    ctx.scheduleSessionTabsRender();
    if (state.selectedSessionId && (payload?.sessions || []).some((session) => session?.id === state.selectedSessionId)) {
      ctx.renderSessionDetailShell();
    }
    if (result.requiresReconcile || paginationUpdate?.requiresRefresh) {
      ctx.scheduleSessionPageReconcile();
    }
    scheduleConsoleSummaryRefresh();
  }


  function openConsoleSocket() {
    if (!state.token || state.consoleSocket?.readyState === WebSocket.OPEN || state.consoleSocket?.readyState === WebSocket.CONNECTING) {
      return;
    }
    if (globalThis.navigator?.onLine === false) {
      return;
    }
    const generation = beginConnectionGeneration(state.consoleReconnect);
    const socket = ctx.consoleE2eeTransport.createWebSocket(consoleWebSocketUrl());
    state.consoleSocket = socket;

    socket.addEventListener("open", () => {
      if (
        state.consoleSocket !== socket
        || !isCurrentConnectionGeneration(state.consoleReconnect, generation)
      ) {
        return;
      }
      resetReconnectState(state.consoleReconnect);
      state.consoleSocketReady = true;
      stopRefreshLoop();
    });
    socket.addEventListener("message", (event) => {
      if (
        state.consoleSocket !== socket
        || !isCurrentConnectionGeneration(state.consoleReconnect, generation)
      ) {
        return;
      }
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.type === "console-ready") {
        state.consoleSocketReady = true;
        stopRefreshLoop();
        return;
      }
      if (message.type === "console-snapshot") {
        state.consoleSocketReady = true;
        stopRefreshLoop();
        applyConsoleSnapshot(message.payload);
        return;
      }
      if (message.type === "console-sessions-update") {
        state.consoleSocketReady = true;
        stopRefreshLoop();
        applyConsoleSessionUpdates(message.payload);
        return;
      }
      if (message.type === "console-clients-update") {
        state.clients = message.payload || state.clients;
        ctx.renderTopbarHealth();
        if (state.view === "system") {
          ctx.renderServerHealth();
        }
        return;
      }
      if (message.type === "console-error") {
        console.warn("[Console] 实时同步异常", message.payload || message);
      }
    });
    socket.addEventListener("close", () => {
      if (
        state.consoleSocket !== socket
        || !isCurrentConnectionGeneration(state.consoleReconnect, generation)
      ) {
        return;
      }
      state.consoleSocket = null;
      state.consoleSocketReady = false;
      startRefreshLoop();
      scheduleConsoleReconnect();
    });
    socket.addEventListener("error", () => {
      socket.close();
    });
  }


  async function refreshDashboard(options = {}) {
    if (!state.token) {
      return null;
    }
    if (state.dashboardRefreshPromise) {
      return state.dashboardRefreshPromise;
    }
    state.loading = true;

    state.dashboardRefreshPromise = (async () => {
      const [summaryResult, healthResult, protocolResult] = await Promise.allSettled([
        ctx.requestJson("/console-api/summary?view=console"),
        ctx.requestJson("/console-api/server-health"),
        ctx.requestJson("/protocol"),
      ]);
      if (summaryResult.status === "rejected") {
        throw summaryResult.reason;
      }
      state.summary = summaryResult.value;
      state.consoleSummaryDirty = false;
      state.consoleSummaryLastRefreshAt = Date.now();
      if (healthResult.status === "fulfilled") {
        state.serverHealth = healthResult.value;
      } else if (!(healthResult.reason instanceof Error && healthResult.reason.message === "unauthorized")) {
        state.serverHealth = null;
      }
      state.protocolCapabilities = protocolResult.status === "fulfilled"
        ? protocolResult.value?.capabilities || null
        : null;
      state.protocolCapabilitiesLoaded = true;
      if (
        state.sessionCreateType === "assistant"
        && !assistantSessionCapability(state.protocolCapabilities).supported
      ) {
        state.sessionCreateType = "development";
      }
      renderAllWithOptions({ refreshSessions: options.refreshSessions !== false });
      void ctx.refreshGatewayUpdateStatus();
      return state.summary;
    })();

    try {
      return await state.dashboardRefreshPromise;
    } catch (error) {
      if (!(error instanceof Error && error.message === "unauthorized")) {
        console.warn("[Console] 刷新失败", error);
      }
    } finally {
      state.loading = false;
      state.dashboardRefreshPromise = null;
    }
  }


  function startRefreshLoop() {
    if (state.consoleSocketReady) {
      stopRefreshLoop();
      return;
    }
    clearInterval(state.refreshTimer);
    state.refreshTimer = window.setInterval(() => {
      void refreshDashboard({ refreshSessions: false });
    }, 60000);
  }


  function stopRefreshLoop() {
    clearInterval(state.refreshTimer);
    state.refreshTimer = 0;
  }
  Object.assign(ctx, {
    renderAll,
    renderLocaleControls,
    renderLocaleSensitiveView,
    toggleLocale,
    renderAllWithOptions,
    renderUsageAnalyticsStatus,
    loadUsageAnalytics,
    consoleWebSocketUrl,
    closeConsoleSocket,
    scheduleConsoleReconnect,
    applyConsoleSnapshot,
    scheduleConsoleSummaryRefresh,
    applyConsoleSessionUpdates,
    openConsoleSocket,
    refreshDashboard,
    startRefreshLoop,
    stopRefreshLoop,
  });
}
