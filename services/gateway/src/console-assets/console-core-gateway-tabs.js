/**
 * Gateway 版本更新轮询、审批展示与会话标签页状态生命周期。
 */
export function registerConsoleGatewayTabs(ctx) {
  const {
    GATEWAY_UPDATE_POLL_INTERVAL_MS,
    clearNode,
    createSessionTabRenderScheduler,
    el,
    elements,
    emptyState,
    formatDateTime,
    formatNumber,
    gatewayUpdatePresentation,
    isCreateDraftTab,
    reconcileConsoleSessionSnapshot,
    reconcileSessionTabStrip,
    renderSessionPixelStatus,
    saveSessionTabPreference,
    sessionDisplayTitle,
    shouldMaskInitialSessionRestore,
    shouldPollGatewayUpdate,
    state,
    t,
    tag,
    text,
    tf,
    workspaceTail,
  } = ctx;

  function renderGatewayVersion(gateway) {
    const currentVersion = text(gateway?.version);
    const update = gateway?.gatewayUpdate;
    const presentation = gatewayUpdatePresentation({
      manifestUpdate: update,
      runtimeStatus: state.gatewayUpdateStatus,
    });
    const hasAction = Boolean(presentation.action) && !state.gatewayUpdateLoading;
    const hasUpdate = Boolean(presentation.targetVersion);
    const releaseHighlights = presentation.releaseHighlights.length > 0
      ? presentation.releaseHighlights
      : [t("新版本可用")];
    const upgradeDocUrl = presentation.upgradeDocUrl;

    clearNode(elements.gatewayUpdatePopoverList);
    elements.gatewayUpdateNotes.hidden = !hasUpdate;
    if (!hasUpdate) elements.gatewayUpdateNotes.open = false;
    elements.gatewayUpdatePopoverTitle.textContent = hasUpdate
      ? tf("Gateway {version} 更新内容", { version: presentation.targetVersion })
      : "";
    if (hasUpdate) {
      for (const highlight of releaseHighlights) {
        elements.gatewayUpdatePopoverList.append(el("li", "", highlight));
      }
    }
    if (hasUpdate && upgradeDocUrl) {
      elements.gatewayUpdatePopoverLink.href = upgradeDocUrl;
      elements.gatewayUpdatePopoverLink.hidden = false;
    } else {
      elements.gatewayUpdatePopoverLink.removeAttribute("href");
      elements.gatewayUpdatePopoverLink.hidden = true;
    }
    // 两个入口共享请求锁与更新阶段，刷新期间不能重新启用另一处按钮。
    for (const button of [elements.gatewayVersion, elements.systemGatewayVersion]) {
      button.replaceChildren(el("span", "gateway-version-current", `Gateway ${currentVersion}`));
      button.classList.toggle("is-update", hasUpdate);
      button.classList.toggle("is-busy", presentation.busy || state.gatewayUpdateLoading);
      button.disabled = !hasAction;
      button.dataset.action = presentation.action;
      if (hasUpdate) {
        button.append(el("span", "gateway-version-update", `${presentation.targetVersion} · ${presentation.actionLabel}`));
        button.setAttribute("aria-label", tf("Gateway 当前版本 {currentVersion}，目标版本 {targetVersion}，{action}", {
          currentVersion,
          targetVersion: presentation.targetVersion,
          action: presentation.actionLabel,
        }));
        button.title = presentation.errorMessage || presentation.actionLabel;
      } else {
        button.setAttribute("aria-label", tf("Gateway 当前版本 {version}", { version: currentVersion }));
        button.title = `Gateway ${currentVersion}`;
      }
    }
  }


  function stopGatewayUpdatePolling() {
    window.clearTimeout(state.gatewayUpdatePollTimer);
    state.gatewayUpdatePollTimer = 0;
  }


  function scheduleGatewayUpdatePolling() {
    stopGatewayUpdatePolling();
    if (!shouldPollGatewayUpdate(state.gatewayUpdateStatus)) {
      return;
    }
    state.gatewayUpdatePollTimer = window.setTimeout(() => {
      state.gatewayUpdatePollTimer = 0;
      void refreshGatewayUpdateStatus();
    }, GATEWAY_UPDATE_POLL_INTERVAL_MS);
  }


  async function refreshGatewayUpdateStatus() {
    if (!state.token) {
      return;
    }
    try {
      const result = await ctx.requestJson("/console-api/gateway-update");
      state.gatewayUpdateStatus = result.status || null;
      renderGatewayVersion(state.summary?.gateway);
    } catch (error) {
      if (!(error instanceof Error && error.message === "unauthorized")) {
        console.warn("[Console] Gateway 更新状态读取失败");
      }
    } finally {
      scheduleGatewayUpdatePolling();
    }
  }


  async function runGatewayUpdateAction(action) {
    if (!action || state.gatewayUpdateLoading) {
      return;
    }
    state.gatewayUpdateLoading = true;
    renderGatewayVersion(state.summary?.gateway);
    try {
      const endpoint = action === "restart"
        ? "/console-api/gateway-update/restart"
        : "/console-api/gateway-update/download";
      const result = await ctx.requestJson(endpoint, { method: "POST" });
      state.gatewayUpdateStatus = result.status || null;
      renderGatewayVersion(state.summary?.gateway);
      scheduleGatewayUpdatePolling();
    } catch (error) {
      const message = error instanceof Error ? error.message : t("Gateway 更新失败");
      ctx.showSessionNotice(message, "risk");
      await refreshGatewayUpdateStatus();
    } finally {
      state.gatewayUpdateLoading = false;
      renderGatewayVersion(state.summary?.gateway);
    }
  }


  // 仪表盘概览已拆分到 console-dashboard-overview.js
  // Provider 管理已拆分到 console-api-provider.js

  function approvalWorkspaceTitle(item) {
    return item.workspaceName || workspaceTail(item.workspacePath) || t("未设置工作区");
  }


  function approvalTypeLabel(requestMethod) {
    const method = String(requestMethod || "").toLowerCase();
    if (method.includes("commandexecution") || method.includes("bash") || method.includes("exec") || method.includes("command")) {
      return t("命令执行");
    }
    if (method.includes("filechange") || method.includes("write") || method.includes("edit") || method.includes("patch")) {
      return t("文件修改");
    }
    if (method.includes("network") || method.includes("http") || method.includes("fetch")) {
      return t("网络访问");
    }
    if (method.includes("mcp") || method.includes("tool")) {
      return t("扩展调用");
    }
    return t("通用授权");
  }


  function renderApprovalItem(item, type) {
    const row = el("article", `approval-row ${item.riskLevel || ""}`.trim());
    const main = el("div", "approval-row-main");
    const pending = type === "pending";
    const permission = approvalTypeLabel(item.requestMethod);
    // 已授权的是工作区内的请求类型，历史命令仅作示例，不代表授权边界。
    const primaryText = pending
      ? item.summary || item.command || t("待处理授权")
      : permission;
    const primary = el("p", "approval-row-title", primaryText);
    primary.title = primaryText;
    main.append(primary);

    const secondaryText = pending ? item.command : item.commandPreview;
    if (secondaryText && secondaryText !== primaryText) {
      const secondary = el("code", "approval-row-command", secondaryText);
      secondary.title = secondaryText;
      main.append(secondary);
    }

    const meta = el("div", "approval-row-meta");
    if (pending) meta.append(el("div", "approval-row-type", permission));
    meta.append(tag(item.riskLabel || t("常规"), item.riskLevel));
    if (pending) meta.append(el("span", "approval-row-source", item.title || t("未命名会话")));
    const time = el("time", "approval-row-time", formatDateTime(item.createdAt));
    if (item.createdAt) {
      time.dateTime = item.createdAt;
    }
    meta.append(time);
    const scope = el("div", "approval-row-scope");
    scope.append(el("strong", "approval-group-title", approvalWorkspaceTitle(item)));
    if (item.workspacePath) scope.append(el("span", "approval-group-path", item.workspacePath));
    row.append(main, scope, meta);
    return row;
  }


  function renderApprovalList(container, items, type) {
    if (!items.length) {
      const empty = emptyState(t(type === "pending" ? "暂无待处理授权" : "暂无自动授权规则"));
      empty.classList.add("approval-empty-row");
      container.replaceChildren(empty);
      return;
    }

    // 先按创建时间排整份清单，避免同项目的旧授权挤到其他项目的新请求前面。
    const ordered = items.map((item) => ({ item, at: Date.parse(item.createdAt) || 0 }))
      .sort((a, b) => b.at - a.at);
    const rows = document.createDocumentFragment();
    for (const { item } of ordered) rows.append(renderApprovalItem(item, type));
    container.replaceChildren(rows);
  }


  function syncApprovalDetails(summary) {
    if (Array.isArray(summary.approvals?.pending)) {
      renderApprovals(summary);
      return;
    }
    const pending = Number(summary.approvals?.pendingCount || 0);
    elements.approvalSecurityPendingCount.textContent = formatNumber(pending);
    elements.approvalSecurityPendingCount.parentElement.classList.toggle("attention", pending > 0);
    if (state.view !== "system" || ctx.systemPageTabs.current() !== "security") return;
    if (ctx.approvalDetailsSummary === summary) {
      if (ctx.approvalDetails) renderApprovals({ approvals: ctx.approvalDetails });
      return;
    }
    ctx.approvalDetailsSummary = summary;
    ctx.approvalDetails = null;
    const generation = ctx.viewLoadGeneration;
    // 离开安全页或收到新快照后，旧响应不能覆盖新的待处理清单。
    void ctx.requestJson("/console-api/approvals").then((approvals) => {
      if (generation !== ctx.viewLoadGeneration || ctx.approvalDetailsSummary !== summary) return;
      ctx.approvalDetails = approvals;
      renderApprovals({ approvals });
    }).catch(() => {
      if (generation === ctx.viewLoadGeneration && ctx.approvalDetailsSummary === summary) ctx.approvalDetailsSummary = null;
    });
  }


  function renderApprovals(summary) {
    const approvals = summary.approvals || { pending: [], rules: [], riskCount: 0 };
    const pending = approvals.pending || [];
    const rules = approvals.rules || [];
    const workspaces = new Set(
      [...pending, ...rules]
        .map((item) => item.workspacePath || "")
        .filter(Boolean),
    );

    elements.approvalPendingCount.textContent = formatNumber(pending.length);
    // 标题计数在授权区折叠时依然可见。
    elements.approvalSecurityPendingCount.textContent = formatNumber(pending.length);
    elements.approvalSecurityPendingCount.parentElement.classList.toggle("attention", pending.length > 0);
    elements.approvalRuleCount.textContent = formatNumber(rules.length);
    elements.approvalRiskCount.textContent = formatNumber(approvals.riskCount);
    elements.approvalWorkspaceCount.textContent = formatNumber(workspaces.size);
    elements.approvalPendingSectionCount.textContent = formatNumber(pending.length);
    elements.approvalRuleSectionCount.textContent = formatNumber(rules.length);
    renderApprovalList(elements.approvalPendingList, pending, "pending");
    renderApprovalList(elements.approvalRulesList, rules, "rule");
  }


  // Health/diagnostics 已拆分到 console-health.js
  // 连接页已拆分到 console-connection-page.js
  function isActiveSession(session) {
    return session?.status === "running" || session?.status === "starting" || session?.status === "waiting-approval";
  }


  function canContinueSession(session) {
    if (!session) {
      return false;
    }
    return session.canResume !== false && !["running", "starting", "waiting-approval"].includes(session.status);
  }


  function selectedSession() {
    return state.sessions.find((session) => session.id === state.selectedSessionId) || null;
  }


  const SESSION_TAB_STATE_FIELDS = [
    ["sessionEvents", "events"],
    ["sessionHasMoreOlderEvents", "hasMoreOlderEvents"],
    ["sessionNextBefore", "nextBefore"],
    ["sessionLoadingOlderEvents", "loadingOlderEvents"],
    ["sessionOlderEventsError", "olderEventsError"],
    ["sessionTrimmedLatestEvents", "trimmedLatestEvents"],
    ["sessionHistoryMode", "historyMode"],
    ["sessionPlanSnapshot", "planSnapshot"],
    ["sessionPlanCollapsed", "planCollapsed"],
    ["sessionSubagentSnapshot", "subagentSnapshot"],
    ["sessionAgentCollapsed", "agentCollapsed"],
    ["sessionSummary", "summary"],
    ["sessionOverview", "overview"],
    ["sessionChanges", "changes"],
    ["sessionApprovals", "approvals"],
    ["sessionInputRequests", "inputRequests"],
    ["sessionMessageFilter", "messageFilter"],
    ["sessionMessageSearch", "messageSearch"],
    ["sessionMessageSearchOpen", "messageSearchOpen"],
    ["sessionMessageSearchCurrentKey", "messageSearchCurrentKey"],
    ["expandedSessionEventIds", "expandedEventIds"],
    ["collapsedSessionEventIds", "collapsedEventIds"],
    ["expandedSessionStageIds", "expandedStageIds"],
    ["collapsedSessionStageIds", "collapsedStageIds"],
    ["sessionFileTree", "fileTree"],
    ["sessionFileSearch", "fileSearch"],
    ["sessionFileSearchResults", "fileSearchResults"],
    ["sessionFileSearchLoading", "fileSearchLoading"],
    ["sessionFileSearchError", "fileSearchError"],
    ["sessionFileLineWrapping", "fileLineWrapping"],
    ["sessionFileDownloadLoading", "fileDownloadLoading"],
    ["sessionFileDownloadProgress", "fileDownloadProgress"],
    ["sessionFileLoading", "fileLoading"],
    ["sessionFileError", "fileError"],
    ["sessionFileRequestId", "fileRequestId"],
    ["sessionFilePreview", "filePreview"],
    ["sessionFilePreviewLoading", "filePreviewLoading"],
    ["sessionFilePreviewError", "filePreviewError"],
    ["sessionFilePreviewRequestId", "filePreviewRequestId"],
    ["sessionFilePreviewUrl", "filePreviewUrl"],
    ["sessionPendingAttachments", "pendingAttachments"],
    ["sessionImageFeedback", "imageFeedback"],
    ["sessionPendingWorkspaceFileRefs", "pendingWorkspaceFileRefs"],
    ["sessionTokenUsage", "tokenUsage"],
    ["sessionSidePanel", "sidePanel"],
    ["sessionDiffDialog", "diffDialog"],
    ["sessionChangesWorkbench", "changesWorkbench"],
  ];


  const SESSION_TAB_REFRESH_STATE_FIELDS = [
    ["sessionEvents", "events"],
    ["sessionHasMoreOlderEvents", "hasMoreOlderEvents"],
    ["sessionNextBefore", "nextBefore"],
    ["sessionLoadingOlderEvents", "loadingOlderEvents"],
    ["sessionOlderEventsError", "olderEventsError"],
    ["sessionTrimmedLatestEvents", "trimmedLatestEvents"],
    ["sessionHistoryMode", "historyMode"],
    ["sessionPlanSnapshot", "planSnapshot"],
    ["sessionSubagentSnapshot", "subagentSnapshot"],
    ["sessionSummary", "summary"],
    ["sessionOverview", "overview"],
    ["sessionChanges", "changes"],
    ["sessionApprovals", "approvals"],
    ["sessionInputRequests", "inputRequests"],
    ["sessionTokenUsage", "tokenUsage"],
  ];


  function activeSessionTab() {
    return state.sessionTabs.byId.get(state.sessionTabs.activeId) || null;
  }


  function renderSessionInitialRestoreState() {
    if (!activeSessionTab()) {
      state.sessionInitialRestorePending = false;
    }
    const pending = shouldMaskInitialSessionRestore(
      state.sessionTabs,
      state.sessionInitialRestorePending,
    );
    elements.sessionWorkbench?.classList.toggle("is-restoring-session", pending);
    elements.sessionWorkbench?.setAttribute("aria-busy", pending ? "true" : "false");
    elements.sessionRestoreLoading?.classList.toggle("hidden", !pending);
    elements.sessionRestoreLoading?.setAttribute("aria-hidden", pending ? "false" : "true");
  }


  function nextAnimationFrame() {
    if (document.hidden || typeof window.requestAnimationFrame !== "function") {
      return Promise.resolve();
    }
    return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
  }


  async function settleSessionInitialRestore(sessionId, tab) {
    if (!state.sessionInitialRestorePending) {
      renderSessionInitialRestoreState();
      return;
    }
    if (state.sessionTabs.activeId !== sessionId) {
      const activeTab = activeSessionTab();
      if (!activeTab || activeTab.loaded) {
        state.sessionInitialRestorePending = false;
      }
      renderSessionInitialRestoreState();
      return;
    }
    await nextAnimationFrame();
    if (state.sessionTabs.activeId === sessionId && tab.loaded) {
      // 首次刷新不可交互，展示前再次贴齐最新消息，避免浏览器延迟提交滚动位置。
      ctx.scrollSessionMessagesToBottom();
    }
    await nextAnimationFrame();
    if (state.sessionTabs.activeId === sessionId) {
      state.sessionInitialRestorePending = false;
    }
    renderSessionInitialRestoreState();
  }


  function sessionTabFor(sessionId) {
    return state.sessionTabs.byId.get(sessionId) || null;
  }


  function captureActiveSessionTab() {
    const tab = activeSessionTab();
    if (isCreateDraftTab(tab)) { ctx.captureCreateDraft(); return; }
    if (!tab || tab.id !== state.selectedSessionId) {
      return;
    }
    for (const [stateKey, tabKey] of SESSION_TAB_STATE_FIELDS) {
      tab[tabKey] = state[stateKey];
    }
    const session = selectedSession();
    if (session) {
      tab.session = reconcileConsoleSessionSnapshot(tab.session, session);
    }
    tab.draft = elements.sessionPromptInput?.value || "";
    tab.scrollTop = elements.sessionMessages?.scrollTop || 0;
    tab.scrollHeight = elements.sessionMessages?.scrollHeight || 0;
    ctx.sessionMessageScrollController.rememberTab();
  }


  function projectSessionTabState(tab) {
    for (const [stateKey, tabKey] of SESSION_TAB_STATE_FIELDS) {
      state[stateKey] = tab[tabKey];
    }
  }


  function projectSessionTabRefreshState(tab) {
    for (const [stateKey, tabKey] of SESSION_TAB_REFRESH_STATE_FIELDS) {
      state[stateKey] = tab[tabKey];
    }
  }


  function restoreSessionTab(tab) {
    if (state.selectedSessionId !== (tab?.id || "")) {
      ctx.branchNavigationRevision += 1;
      ctx.sessionBranchController.navigationChanged();
    }
    ctx.closeSessionContextMenu();
    ctx.sessionRuntimeConfigController.close({ render: false });
    ctx.sessionPermissionController.close();
    if (state.sessionMessageSearchRenderFrame) {
      window.cancelAnimationFrame(state.sessionMessageSearchRenderFrame);
      state.sessionMessageSearchRenderFrame = 0;
    }
    state.sessionMessageFilterMenuOpen = false;
    state.sessionMessageSearchResultKeys = [];
    const sessionChanged = Boolean(state.selectedSessionId && state.selectedSessionId !== tab?.id);
    if (sessionChanged) {
      ctx.disposeInlineVisualizations();
      ctx.generatedImageController.disposeSession(state.selectedSessionId);
      ctx.imagePreview.close();
      ctx.imageFeedback.close();
      ctx.disposeSessionFileRequests();
    }
    state.sessionTabs.activeId = tab?.id || "";
    state.sessionCreateOpen = isCreateDraftTab(tab);
    state.selectedSessionId = state.sessionCreateOpen ? "" : (tab?.id || "");
    ctx.workspacePickerController.close(false);
    ctx.sessionCreateModelPicker.close(false);
    if (state.sessionCreateOpen) {
      state.sessionInitialRestorePending = false;
      state.sessionSidePanel = null;
      state.sessionListCompactOpen = false;
      tab.lastActiveAt = Date.now();
      return;
    }
    ctx.sessionMessageScrollController.activateTab();
    if (!tab) {
      return;
    }
    tab.lastActiveAt = Date.now();
    tab.unreadCount = 0;
    projectSessionTabState(tab);
    if (ctx.isCompactSessionViewport()) {
      state.sessionListCompactOpen = false;
    }
    if (sessionChanged) {
      ctx.resetSessionFilePane();
    }
    if (elements.sessionPromptInput) {
      elements.sessionPromptInput.value = tab.draft || "";
    }
    if (elements.sessionMessageSearchInput) {
      elements.sessionMessageSearchInput.value = tab.messageSearch || "";
    }
  }


  function persistSessionTabs() {
    saveSessionTabPreference(globalThis.sessionStorage, state.sessionTabs);
  }


  function sessionTabViews() {
    const views = [];
    for (const sessionId of state.sessionTabs.order) {
      const tab = sessionTabFor(sessionId);
      if (!tab) {
        continue;
      }
      if (isCreateDraftTab(tab)) {
        views.push({ id: tab.id, active: tab.id === state.sessionTabs.activeId,
          // 草稿没有运行状态；提交中借用启动态显示进度，否则不渲染状态图标。
          title: t("新建会话"), status: state.sessionCreateLoading ? "starting" : "completed",
          unreadCount: 0, submitting: state.sessionCreateLoading });
        continue;
      }
      const incomingSession = state.sessions.find((item) => item.id === sessionId)
        || tab.session
        || { id: sessionId };
      tab.session = reconcileConsoleSessionSnapshot(tab.session, incomingSession);
      const session = tab.session || incomingSession;
      views.push({
        id: sessionId,
        active: sessionId === state.sessionTabs.activeId,
        title: sessionDisplayTitle(session),
        status: session.status,
        unreadCount: tab.unreadCount,
      });
    }
    return views;
  }


  function createSessionTabNode() {
    const wrapper = el("div", "session-tab");
    const activate = el("button", "session-tab-main");
    activate.type = "button";
    activate.setAttribute("role", "tab");
    const statusSlot = el("span", "session-tab-status-slot hidden");
    statusSlot.setAttribute("aria-hidden", "true");
    const label = el("span", "session-tab-label");
    const unread = el("span", "session-tab-unread hidden");
    const close = el("button", "session-tab-close");
    close.type = "button";
    close.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>';
    activate.append(statusSlot, label, unread);
    wrapper.append(activate, close);
    wrapper.rcodexSessionTabParts = { activate, statusSlot, label, unread, close };
    return wrapper;
  }


  function updateSessionTabNode(wrapper, view) {
    const parts = wrapper.rcodexSessionTabParts;
    if (!parts) return;
    wrapper.classList.toggle("active", view.active);
    parts.activate.setAttribute("aria-selected", view.active ? "true" : "false");
    parts.activate.dataset.sessionTabId = view.id;
    parts.activate.title = view.title;
    if (parts.label.textContent !== view.title) {
      parts.label.textContent = view.title;
    }

    const unreadCount = Math.max(0, Number(view.unreadCount || 0));
    parts.unread.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
    parts.unread.classList.toggle("hidden", unreadCount === 0);
    parts.close.disabled = Boolean(view.submitting);
    parts.close.dataset.sessionTabClose = view.id;
    parts.close.setAttribute("aria-label", tf("关闭 {name}", { name: view.title }));

    const statusSignature = `${view.id}:${String(view.status || "")}`;
    if (parts.statusSlot.dataset.statusSignature !== statusSignature) {
      parts.statusSlot.dataset.statusSignature = statusSignature;
      clearNode(parts.statusSlot);
      const statusIndicator = renderSessionPixelStatus(
        document,
        view.status,
        view.id,
        "session-tab-pixel-status",
      );
      if (statusIndicator) {
        parts.statusSlot.append(statusIndicator);
      }
      parts.statusSlot.classList.toggle("hidden", !statusIndicator);
      parts.activate.classList.toggle("has-session-pixel-status", Boolean(statusIndicator));
    }
  }


  function renderSessionTabViews(views) {
    if (!elements.sessionTabs) return;
    elements.sessionTabs.classList.toggle("hidden", views.length === 0);
    reconcileSessionTabStrip({
      container: elements.sessionTabs,
      views,
      createNode: createSessionTabNode,
      updateNode: updateSessionTabNode,
    });
  }


  const sessionTabRenderScheduler = createSessionTabRenderScheduler({
    requestFrame: (callback) => window.requestAnimationFrame(callback),
    cancelFrame: (frameId) => window.cancelAnimationFrame(frameId),
    readViews: sessionTabViews,
    render: renderSessionTabViews,
  });


  function scheduleSessionTabsRender() {
    if (!elements.sessionTabs) return;
    sessionTabRenderScheduler.schedule();
  }


  function renderSessionTabsNow() {
    if (!elements.sessionTabs) return;
    sessionTabRenderScheduler.renderNow();
  }


  function resetSessionPlanState() {
    state.sessionPlanSnapshot = null;
    state.sessionPlanCollapsed = true;
    if (elements.sessionPlanPanel) {
      elements.sessionPlanPanel.rcodexPlanSnapshot = null;
      elements.sessionPlanPanel.rcodexPlanCollapsed = null;
      elements.sessionPlanPanel.rcodexPlanHidden = null;
    }
  }


  function resetSessionAgentState() {
    state.sessionSubagentSnapshot = null;
    state.sessionAgentCollapsed = true;
  }
  Object.assign(ctx, {
    renderGatewayVersion,
    stopGatewayUpdatePolling,
    scheduleGatewayUpdatePolling,
    refreshGatewayUpdateStatus,
    runGatewayUpdateAction,
    approvalWorkspaceTitle,
    approvalTypeLabel,
    renderApprovalItem,
    renderApprovalList,
    syncApprovalDetails,
    renderApprovals,
    isActiveSession,
    canContinueSession,
    selectedSession,
    SESSION_TAB_STATE_FIELDS,
    SESSION_TAB_REFRESH_STATE_FIELDS,
    activeSessionTab,
    renderSessionInitialRestoreState,
    nextAnimationFrame,
    settleSessionInitialRestore,
    sessionTabFor,
    captureActiveSessionTab,
    projectSessionTabState,
    projectSessionTabRefreshState,
    restoreSessionTab,
    persistSessionTabs,
    sessionTabViews,
    createSessionTabNode,
    updateSessionTabNode,
    renderSessionTabViews,
    sessionTabRenderScheduler,
    scheduleSessionTabsRender,
    renderSessionTabsNow,
    resetSessionPlanState,
    resetSessionAgentState,
  });
}
