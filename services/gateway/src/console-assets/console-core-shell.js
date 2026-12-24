/**
 * 主题、声音、登录鉴权、HTTP 请求封装与视图切换。
 */
export function registerConsoleShell(ctx) {
  const {
    CONSOLE_BASE_PATH,
    CONSOLE_ICON_VERSION,
    SESSION_COMPACT_MEDIA_QUERY,
    THEME_FAMILY_KEY,
    THEME_KEY,
    VIEW_KEY,
    applyConsoleTheme,
    clearNode,
    compactSessionMediaQuery,
    createConsoleSessionPaginationState,
    el,
    elements,
    loadingTargetsForRequest,
    nextThemeMode,
    removeStorageValue,
    setStorageValue,
    state,
    t,
    tf,
    tokenStorageKey,
    updateThemeToggleButton,
    withConsoleBasePath,
  } = ctx;

  let compactSessionViewportActive = isCompactSessionViewport();

  if (compactSessionViewportActive) {
    state.sessionListCompactOpen = false;
  }

  let captchaRefreshPromise = null;
  let authGeneration = 0;


  function consoleIconHref(fileName) {
    return withConsoleBasePath(
      `/console/${fileName}?v=${CONSOLE_ICON_VERSION}`,
      CONSOLE_BASE_PATH,
    );
  }


  function updateConsoleFavicon(resolvedMode) {
    const suffix = resolvedMode === "dark" ? "-dark" : "";
    document.getElementById("consoleFavicon")
      ?.setAttribute("href", consoleIconHref(`favicon${suffix}.ico`));
    document.getElementById("consoleFaviconPng")
      ?.setAttribute("href", consoleIconHref(`app-icon${suffix}.png`));
  }


  function applyTheme() {
    const selection = applyConsoleTheme(document.documentElement, {
      mode: state.themeMode,
      family: state.themeFamily,
    }, window.matchMedia?.bind(window));
    state.themeMode = selection.mode;
    state.themeFamily = selection.family;
    syncConsoleRailOrientation();
    updateThemeToggleButton(elements.themeToggleButton, selection);
    updateThemeToggleButton(elements.loginThemeToggleButton, selection);
    updateConsoleFavicon(selection.resolvedMode);
  }


  function toggleTheme() {
    state.themeMode = nextThemeMode(state.themeMode);
    setStorageValue(globalThis.localStorage, THEME_KEY, state.themeMode);
    setStorageValue(globalThis.localStorage, THEME_FAMILY_KEY, state.themeFamily);
    applyTheme();
  }


  function renderSoundToggle() {
    const button = elements.soundToggleButton;
    if (!button) {
      return;
    }
    const enabled = ctx.soundController.enabled;
    button.classList.toggle("is-enabled", enabled);
    button.setAttribute("aria-pressed", enabled ? "true" : "false");
    button.setAttribute("aria-label", t(enabled ? "关闭提示音" : "开启提示音"));
    button.title = t(enabled ? "关闭提示音" : "开启提示音");
  }


  async function toggleConsoleSound() {
    const button = elements.soundToggleButton;
    if (!button) {
      return;
    }
    button.disabled = true;
    const changed = await ctx.soundController.setEnabled(!ctx.soundController.enabled);
    button.disabled = false;
    renderSoundToggle();
    if (!changed && !ctx.soundController.enabled) {
      ctx.showSessionNotice(t("浏览器无法播放提示音。"), "risk");
    }
  }


  async function playConsoleEventSound(event) {
    await ctx.soundController.notify(event);
    renderSoundToggle();
  }


  function setActivePeriodButton() {
    for (const button of elements.periodButtons) {
      button.classList.toggle("active", button.dataset.period === state.usagePeriod);
    }
  }


  function showDashboard() {
    document.body.classList.remove("auth-pending");
    document.body.classList.remove("login-active");
    ctx.stopLoginAnimations();
    elements.loginView.classList.add("hidden");
    ctx.renderSessionInitialRestoreState();
    elements.dashboardView.classList.remove("hidden");
    elements.logoutButton.classList.remove("hidden");
    applyView(state.view);
  }


  function showLogin(message = "") {
    authGeneration += 1;
    ctx.consoleLoading.reset();
    ctx.sessionBranchController.reset();
    ctx.showSessionNotice.controller?.dismiss();
    ctx.workspaceGitController.clear();
    ctx.workspaceGitView.clear();
    ctx.disposeInlineVisualizations();
    ctx.generatedImageController.disposeSession();
    ctx.sessionImageRail.reset();
    ctx.imageFeedback.close();
    ctx.imagePreview.close();
    ctx.importPanelController.reset();
    document.body.classList.remove("auth-pending");
    document.body.classList.add("login-active");
    ctx.stopRefreshLoop();
    ctx.stopGatewayUpdatePolling();
    ctx.stopConnectionQrCountdown();
    ctx.stopRelayAccessPolling();
    ctx.topbarStatusController.close();
    ctx.topbarQuotaController?.reset();
    ctx.closeConsoleSocket();
    ctx.closeAllSessionTabs();
    window.clearTimeout(state.sessionSearchTimer);
    window.clearTimeout(state.sessionReconcileTimer);
    state.sessionSearchTimer = 0;
    state.sessionReconcileTimer = 0;
    state.sessionListLoadId += 1;
    state.sessionPagination = createConsoleSessionPaginationState();
    state.sessionSearch = "";
    state.sessionSearchOpen = false;
    state.token = "";
    ctx.sessionStageClockController.sync();
    state.summary = null;
    ctx.approvalDetails = null;
    ctx.approvalDetailsSummary = null;
    ctx.renderApprovals({ approvals: { pending: [], rules: [], riskCount: 0 } });
    state.usageAnalytics = null;
    state.usageAnalyticsError = "";
    state.usageAnalyticsLoading = false;
    state.usageAnalyticsByPeriod.clear();
    state.usageAnalyticsRequestId += 1;
    state.providerUsageById.clear();
    state.providerUsageRequestId += 1;
    state.connection = null;
    state.connectionError = "";
    state.relayAccess = null;
    state.relayAccessError = "";
    state.serverHealth = null;
    state.gatewayUpdateStatus = null;
    state.sessions = [];
    state.consoleRevision = 0;
    state.consoleSummaryDirty = false;
    state.consoleSeenEventKeys.clear();
    state.importableThreads = [];
    state.importableThreadGroups = [];
    state.sessionImportSources = [];
    state.importableThreadExpandedPaths = new Set();
    state.sessionImportSelectedKeys = new Set();
    state.sessionImportProgress = { completed: 0, total: 0 };
    state.sessionImportJobs = new Map();
    state.importSearch = "";
    ctx.viewLoadGeneration += 1;
    ctx.extensionFeatureLoader.reset();
    ctx.scheduleFeatureLoader.reset();
    ctx.taskbotsFeatureLoader.reset();
    ctx.botgroupsFeatureLoader?.reset();
    ctx.memoryFeatureLoader.reset();
    ctx.notificationChannelFeatureLoader.reset();
    ctx.providerAddDialogController.close({ force: true, restoreFocus: false });
    ctx.apiProviderController.closeProviderEditor({ force: true, restoreFocus: false });
    ctx.providerPageTabs.select("config", { notify: false });
    ctx.automationPageTabs.select("tasks", { notify: false });
    ctx.systemPageTabs.select("connection", { notify: false });
    if (elements.providerSearchInput) elements.providerSearchInput.value = "";
    state.hasPlayedIntro = false;
    state.captcha = null;
    removeStorageValue(globalThis.localStorage, tokenStorageKey);
    elements.dashboardView.classList.add("hidden");
    elements.logoutButton.classList.add("hidden");
    elements.loginView.classList.remove("hidden");
    elements.loginError.textContent = message;
    elements.loginSubmitButton.disabled = false;
    elements.loginSubmitButton.classList.remove("is-loading");
    elements.loginSubmitButton.removeAttribute("aria-busy");
    void refreshCaptcha();
    window.requestAnimationFrame(ctx.runLoginAnimation);
  }


  async function requestJson(path, options = {}) {
    if (path === "/importable-threads") options = { ...options, headers: { ...options.headers, "X-Rcodex-Import-View": "groups" } };
    const finish = ctx.consoleLoading.begin(loadingTargetsForRequest(path, options));
    try {
      const result = await ctx.consoleApi.requestJson(path, options);
      finish();
      return result;
    } catch (error) {
      finish(true);
      throw error;
    }
  }


  async function requestText(path, options = {}) {
    return ctx.consoleApi.requestText(path, options);
  }


  async function requestBlob(path, options = {}) {
    const headers = {
      Accept: options.accept || "*/*",
      ...(path === "/importable-threads" ? { "X-Rcodex-Import-View": "groups" } : {}),
      ...(options.headers || {}),
    };
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    const response = await ctx.consoleE2eeTransport.fetch(withConsoleBasePath(path, CONSOLE_BASE_PATH), {
      ...options,
      headers,
    });
    if (response.status === 401) {
      showLogin(t("登录已失效，请重新登录。"));
      throw new Error("unauthorized");
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.message || tf("请求失败：HTTP {status}", { status: response.status }));
    }
    return response.blob();
  }


  async function requestFileResponse(path, options = {}) {
    const headers = { Accept: "application/octet-stream", ...options.headers };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    const response = await ctx.consoleE2eeTransport.fetch(withConsoleBasePath(path, CONSOLE_BASE_PATH), { ...options, headers });
    if (response.status === 401) {
      await response.body?.cancel();
      showLogin(t("登录已失效，请重新登录。"));
      throw new Error("unauthorized");
    }
    return response;
  }


  async function login(username, password) {
    if (!state.captcha) {
      await refreshCaptcha();
    }
    const payload = await requestJson("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        username,
        password,
        captchaId: state.captcha?.captchaId,
        captchaAnswer: elements.captchaInput.value.trim(),
      }),
    });
    authGeneration += 1;
    state.token = payload.token || "";
    if (!state.token) {
      throw new Error(t("登录响应缺少 token"));
    }
    setStorageValue(globalThis.localStorage, tokenStorageKey, state.token);
  }


  async function refreshCaptcha() {
    if (captchaRefreshPromise) {
      return captchaRefreshPromise;
    }

    state.captcha = null;
    elements.captchaRefreshButton.disabled = true;
    elements.captchaRefreshButton.classList.add("is-loading");
    elements.captchaRefreshButton.setAttribute("aria-busy", "true");

    captchaRefreshPromise = (async () => {
      const payload = await requestJson("/auth/captcha", { method: "GET" });
      state.captcha = payload;
      elements.captchaImage.src = `data:image/svg+xml;utf8,${encodeURIComponent(payload.imageSvg || "")}`;
      return payload;
    })();

    try {
      return await captchaRefreshPromise;
    } catch (error) {
      elements.loginError.textContent = error instanceof Error ? error.message : t("验证码加载失败");
      return null;
    } finally {
      captchaRefreshPromise = null;
      elements.captchaRefreshButton.disabled = false;
      elements.captchaRefreshButton.classList.remove("is-loading");
      elements.captchaRefreshButton.removeAttribute("aria-busy");
    }
  }


  function normalizeConsoleView(view) {
    const legacyViews = {
      overview: "providers",
      usage: "providers",
      models: "providers",
      "api-config": "providers",
      extensions: "providers",
      schedules: "automation",
      notifications: "automation",
      gateway: "system",
      connection: "system",
      systems: "system",
      approvals: "system",
    };
    return legacyViews[view] || view;
  }


  /** 生成与会话页 #sessionRestoreLoading 同款的统一工作台加载蒙层，避免各页左上角出现零散纯文本提示。 */
  function createUnifiedLoadingOverlayNode(labelText) {
    const overlay = el("div", "session-restore-loading");
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-live", "polite");
    const sr = el("span", "sr-only", labelText);

    const sidebar = el("div", "session-restore-sidebar");
    sidebar.setAttribute("aria-hidden", "true");
    const sideLines = el("div", "session-restore-sidebar-lines");
    sideLines.append(
      el("span", "session-restore-line session-restore-line-long"),
      el("span", "session-restore-line session-restore-line-medium"),
      el("span", "session-restore-line session-restore-line-short"),
    );
    sidebar.append(sideLines);

    const main = el("div", "session-restore-main");
    main.setAttribute("aria-hidden", "true");
    const signal = el("div", "session-restore-signal");
    const pixels = el("span", "session-restore-pixels");
    for (let i = 0; i < 4; i += 1) pixels.append(el("i", "session-restore-pixel"));
    signal.append(pixels);

    const stack = el("div", "session-restore-message-stack");
    const m1 = el("div", "session-restore-message");
    m1.append(
      el("span", "session-restore-line session-restore-line-long"),
      el("span", "session-restore-line session-restore-line-medium"),
      el("span", "session-restore-line session-restore-line-short"),
    );
    const m2 = el("div", "session-restore-message session-restore-message-compact");
    m2.append(
      el("span", "session-restore-line session-restore-line-medium"),
      el("span", "session-restore-line session-restore-line-short"),
    );
    stack.append(m1, m2);
    main.append(signal, stack, el("div", "session-restore-composer"));
    overlay.append(sr, sidebar, main);
    return overlay;
  }

  function renderConsoleFeatureLoadState(expectedView, status, target = "") {
    const scope = target || expectedView;
    const workbenchContainerMap = {
      taskbots: { id: "taskbotsContent", label: "正在加载智能体" },
      botgroups: { id: "botgroupsContent", label: "正在加载BOT群" },
      memory: { id: "memoryContent", label: "正在加载记忆" },
    };
    if (workbenchContainerMap[scope] && status !== "ready") {
      const { id, label } = workbenchContainerMap[scope];
      const content = document.getElementById(id);
      if (!content) return;
      clearNode(content);
      if (status === "loading") {
        content.append(createUnifiedLoadingOverlayNode(t(label)));
      } else {
        content.append(el("div", "console-view-load-error", t("功能加载失败，请重试。")));
      }
      return;
    }
    const message = t(status === "loading" ? "正在加载…" : "功能加载失败，请重试。");
    if (scope === "extensions") {
      elements.extensionError.textContent = status === "error" ? message : "";
      if (status === "loading") elements.extensionSummary.textContent = message;
      return;
    }
    if (scope === "schedules" && status !== "ready") {
      const taskList = document.getElementById("scheduleTaskList");
      if (!taskList) return;
      clearNode(taskList);
      taskList.append(el("div", "schedule-empty-row", message));
      return;
    }
    if (scope === "notifications" && status !== "ready") {
      const channelList = document.getElementById("gatewayChannelList");
      const channelSummary = document.getElementById("gatewayChannelSummary");
      if (channelSummary) {
        channelSummary.textContent = t(status === "loading" ? "正在加载" : "加载失败");
      }
      if (!channelList) return;
      clearNode(channelList);
      channelList.append(el("div", "notification-channel-empty", message));
    }
  }


  async function loadConsoleFeatureView({
    expectedView,
    requestGeneration,
    loader,
    onReady,
    target = "",
  }) {
    const scope = target || expectedView;
    const loadingRegion = { taskbots: "taskbotsContent", botgroups: "botgroupsContent", memory: "memoryContent", extensions: "extensionList", schedules: "scheduleTaskList", automation: "scheduleTaskList", notifications: "gatewayChannelList", system: "gatewayChannelList" }[scope];
    const finishLoading = ctx.consoleLoading.begin(loadingRegion ? [loadingRegion] : []);
    if (!loader.peek()) renderConsoleFeatureLoadState(expectedView, "loading", target);
    try {
      const controller = await loader.load();
      if (
        !controller
        || !state.token
        || state.view !== expectedView
        || requestGeneration !== ctx.viewLoadGeneration
      ) {
        return;
      }
      renderConsoleFeatureLoadState(expectedView, "ready", target);
      await onReady(controller);
    } catch {
      finishLoading(true);
      if (
        state.token
        && state.view === expectedView
        && requestGeneration === ctx.viewLoadGeneration
      ) {
        renderConsoleFeatureLoadState(expectedView, "error", target);
      }
    } finally {
      finishLoading();
    }
  }


  function syncProviderTab(requestGeneration) {
    const name = state.view === "providers" ? ctx.providerPageTabs.current() : "";
    document.getElementById("view-providers")?.setAttribute("data-provider-tab", name || "config");
    if (name === "usage") {
      if (state.summary) ctx.renderUsage(state.summary);
      void ctx.loadUsageAnalytics();
    }
    if (name === "capabilities") {
      void ctx.modelReasoningController.load();
    }
    if (name === "extensions") {
      void loadConsoleFeatureView({
        expectedView: "providers",
        requestGeneration,
        loader: ctx.extensionFeatureLoader,
        target: "extensions",
        onReady: (controller) => {
          controller.syncWorkspaces();
          return controller.load();
        },
      });
    }
  }


  function syncAutomationTab(requestGeneration) {
    const name = state.view === "automation" ? ctx.automationPageTabs.current() : "";
    document.getElementById("view-automation")?.setAttribute("data-automation-tab", name || "tasks");
    if (name === "notifications") {
      ctx.scheduleFeatureLoader.peek()?.deactivate?.();
      void loadConsoleFeatureView({
        expectedView: "automation",
        requestGeneration,
        loader: ctx.notificationChannelFeatureLoader,
        target: "notifications",
        onReady: (controller) => controller.load(),
      });
      return;
    }
    ctx.notificationChannelFeatureLoader.peek()?.deactivate?.();
    if (name === "tasks" || name === "runs") {
      void loadConsoleFeatureView({
        expectedView: "automation",
        requestGeneration,
        loader: ctx.scheduleFeatureLoader,
        target: "schedules",
        onReady: (controller) => {
          controller.activate?.(name, { skipLoad: true });
          return controller.load();
        },
      });
    } else {
      ctx.scheduleFeatureLoader.peek()?.deactivate?.();
    }
  }


  function syncSystemTab(requestGeneration) {
    const name = state.view === "system" ? ctx.systemPageTabs.current() : "";
    if (name === "connection") {
      void ctx.loadConnection();
      void ctx.loadRelayAccess();
      void ctx.usageReportToggle.load();
      ctx.startRelayAccessPolling();
    } else {
      ctx.stopConnectionQrCountdown();
      ctx.stopRelayAccessPolling();
    }
    ctx.approvalDetailsSummary = null;
    if (name === "security" && state.summary) ctx.syncApprovalDetails(state.summary);
  }


  function applyView(view) {
    const normalizedView = normalizeConsoleView(view);
    // 旧入口继续直达对应子面板，普通一级导航保留用户上次查看的分区。
    if (view === "extensions") ctx.providerPageTabs.select("extensions", { notify: false });
    else if (view === "usage") ctx.providerPageTabs.select("usage", { notify: false });
    else if (view === "notifications") ctx.automationPageTabs.select("notifications", { notify: false });
    else if (view === "approvals") ctx.systemPageTabs.select("security", { notify: false });
    else if (view === "gateway" || view === "connection") ctx.systemPageTabs.select("connection", { notify: false });
    const nextView = elements.viewSections.some((section) => section.id === `view-${normalizedView}` && !section.classList.contains("legacy-section"))
      ? normalizedView
      : "sessions";
    const requestGeneration = ++ctx.viewLoadGeneration;
    if (state.view !== nextView) {
      ctx.branchNavigationRevision += 1;
      ctx.sessionBranchController.navigationChanged();
      ctx.captureCreateDraft();
      ctx.sessionCreateModelPicker.close(false);
    }
    state.view = nextView;
    syncConsoleRailOrientation();
    if (nextView !== "sessions") ctx.workspaceGitController.deactivate();
    setStorageValue(globalThis.sessionStorage, VIEW_KEY, nextView);
    for (const button of elements.tabButtons) {
      const selected = button.dataset.view === nextView;
      button.setAttribute("aria-selected", selected ? "true" : "false");
      button.tabIndex = selected ? 0 : -1;
    }
    for (const section of elements.viewSections) {
      const active = section.id === `view-${nextView}` && !section.classList.contains("legacy-section");
      section.hidden = !active;
      section.setAttribute("aria-hidden", active ? "false" : "true");
    }
    if (nextView === "sessions") {
      void ctx.loadSessions({ listOnly: true, skipAutoSelect: true });
    }
    if (nextView === "workspaces") {
      ctx.renderWorkspaces(state.summary || {});
    }
    if (nextView === "providers") {
      void ctx.loadApiConfig();
    }
    syncProviderTab(requestGeneration);
    syncAutomationTab(requestGeneration);
    syncSystemTab(requestGeneration);
    if (nextView !== "taskbots") {
      ctx.taskbotsFeatureLoader.peek()?.deactivate?.();
    }
    if (nextView === "taskbots") {
      void loadConsoleFeatureView({
        expectedView: "taskbots",
        requestGeneration,
        loader: ctx.taskbotsFeatureLoader,
        onReady: (controller) => controller.load(),
      });
    }
    if (nextView !== "botgroups") {
      ctx.botgroupsFeatureLoader?.peek()?.deactivate?.();
    }
    if (nextView === "botgroups" && ctx.botgroupsFeatureLoader) {
      void loadConsoleFeatureView({
        expectedView: "botgroups",
        requestGeneration,
        loader: ctx.botgroupsFeatureLoader,
        onReady: (controller) => controller.load(),
      });
    }
    if (nextView !== "memory") ctx.memoryFeatureLoader.peek()?.deactivate?.();
    if (nextView === "memory") {
      void loadConsoleFeatureView({
        expectedView: "memory",
        requestGeneration,
        loader: ctx.memoryFeatureLoader,
        onReady: (controller) => controller.load(),
      });
    }
    ctx.sessionStageClockController.sync();
    ctx.syncWorkspaceGitPanel();
    ctx.scheduleConsoleSummaryRefresh();
  }


  function isCompactSessionViewport() {
    return compactSessionMediaQuery?.matches
      ?? window.matchMedia?.(SESSION_COMPACT_MEDIA_QUERY)?.matches
      ?? false;
  }


  function syncConsoleRailOrientation() {
    const vertical = state.view === "sessions" && state.themeFamily === "openclaw" && !isCompactSessionViewport();
    document.body.classList.toggle("session-rail-vertical", vertical);
    const trigger = elements.sessionCreateToggle;
    const slot = elements.sessionListToolbar?.querySelector(".session-list-toolbar-actions");
    // 新建会话按钮始终留在会话栏工具区内，避免切换主视图时挤动左侧 Rail 图标位置。
    if (slot && trigger && trigger.parentElement !== slot) slot.prepend(trigger);
  }


  function syncCompactSessionLayout(matches) {
    const nextCompact = Boolean(matches);
    if (nextCompact === compactSessionViewportActive) {
      return;
    }
    compactSessionViewportActive = nextCompact;
    state.sessionListCompactOpen = false;
    if (state.view === "sessions") {
      ctx.renderSessionWorkbench();
    }
  }


  function handleTabKeydown(event, button) {
    const currentIndex = elements.tabButtons.indexOf(button);
    if (currentIndex < 0) {
      return;
    }

    const keyOffset = {
      ArrowLeft: -1,
      ArrowUp: -1,
      ArrowRight: 1,
      ArrowDown: 1,
    }[event.key];
    let nextIndex = currentIndex;

    if (typeof keyOffset === "number") {
      nextIndex = (currentIndex + keyOffset + elements.tabButtons.length) % elements.tabButtons.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = elements.tabButtons.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const nextButton = elements.tabButtons[nextIndex];
    nextButton.focus();
    applyView(nextButton.dataset.view || "sessions");
  }
  Object.assign(ctx, {
    consoleIconHref,
    updateConsoleFavicon,
    applyTheme,
    toggleTheme,
    renderSoundToggle,
    toggleConsoleSound,
    playConsoleEventSound,
    setActivePeriodButton,
    showDashboard,
    showLogin,
    getAuthGeneration: () => authGeneration,
    requestJson,
    requestText,
    requestBlob,
    requestFileResponse,
    login,
    refreshCaptcha,
    normalizeConsoleView,
    renderConsoleFeatureLoadState,
    loadConsoleFeatureView,
    syncProviderTab,
    syncAutomationTab,
    syncSystemTab,
    applyView,
    isCompactSessionViewport,
    syncConsoleRailOrientation,
    syncCompactSessionLayout,
    handleTabKeydown,
  });
}
