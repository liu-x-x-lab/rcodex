/**
 * 消息搜索筛选、会话抽屉、审批/输入卡、差异工作台与工具窗调度。
 */
export function registerConsoleSessionTools(ctx) {
  const {
    allowedApprovalDecisions,
    approvalPermissionMetadata,
    clearNode,
    createConsoleNotice,
    el,
    elements,
    filterSessionConversationEntries,
    hasSessionUsage,
    isAssistantSession,
    messageSearchResultKeys,
    resolveMessageSearchSelection,
    sessionFactTitles,
    sessionMessageCategory,
    sessionMessageSearchText,
    sessionStageSearchText,
    state,
    stepMessageSearchSelection,
    t,
    tf,
  } = ctx;

  function copyText(value) {
    if (!navigator.clipboard) {
      showSessionNotice(t("当前浏览器不支持剪贴板。"), "risk");
      return;
    }
    navigator.clipboard.writeText(value).then(
      () => showSessionNotice(t("已复制消息内容。")),
      () => showSessionNotice(t("复制失败，请手动选择文本。"), "risk"),
    );
  }


  function showSessionNotice(message, tone = "attention", options = {}) {
    const safeOptions = options && typeof options === "object" ? options : {};
    // 后台静默刷新或标签页不可见时遇到瞬态断网，不再弹出干扰用户的报错条。
    if (safeOptions.isNetworkError && (safeOptions.silent || (typeof document !== "undefined" && document.hidden))) {
      return;
    }
    // 首次使用时绑定一次交互，后续通知复用同一个控制器和计时器。
    showSessionNotice.controller ??= createConsoleNotice({
      document, notice: elements.sessionNotice,
      message: document.getElementById("sessionNoticeMessage"),
      close: document.getElementById("sessionNoticeClose"),
    });
    showSessionNotice.controller.show(message, tone, safeOptions);
  }


  function filteredSessionMessageViews(views) {
    return filterSessionConversationEntries(views, {
      filter: state.sessionMessageFilter,
      categoryForView: sessionMessageCategory,
      searchTextForView: sessionMessageSearchText,
    });
  }


  const SESSION_MESSAGE_FILTER_LABELS = {
    all: "全部",
    assistant: "回答",
    command: "命令",
    file: "文件",
    approval: "授权",
    input: "输入",
  };


  function syncActiveSessionMessageToolState() {
    const tab = ctx.activeSessionTab();
    if (!tab || tab.id !== state.selectedSessionId) {
      return;
    }
    tab.messageFilter = state.sessionMessageFilter;
    tab.messageSearch = state.sessionMessageSearch;
    tab.messageSearchOpen = state.sessionMessageSearchOpen;
    tab.messageSearchCurrentKey = state.sessionMessageSearchCurrentKey;
  }


  function sessionConversationSearchText(view) {
    return view?.kind === "stage"
      ? sessionStageSearchText(view)
      : sessionMessageSearchText(view);
  }


  function applySessionMessageSearchResultClasses() {
    const resultKeys = new Set(state.sessionMessageSearchResultKeys);
    for (const row of elements.sessionMessageList?.children || []) {
      const key = row.dataset?.messageId || "";
      row.classList.toggle("is-search-match", resultKeys.has(key));
      row.classList.toggle(
        "is-search-current",
        Boolean(key && key === state.sessionMessageSearchCurrentKey),
      );
    }
  }


  function updateSessionMessageSearchResults(views) {
    const resultKeys = messageSearchResultKeys(views, {
      query: state.sessionMessageSearch,
      keyForView: ctx.sessionMessageDomKey,
      searchTextForView: sessionConversationSearchText,
    });
    const selection = resolveMessageSearchSelection(
      resultKeys,
      state.sessionMessageSearchCurrentKey,
    );
    state.sessionMessageSearchResultKeys = resultKeys;
    state.sessionMessageSearchCurrentKey = selection.currentKey;
    syncActiveSessionMessageToolState();
    applySessionMessageSearchResultClasses();
    renderSessionMessageTools();
  }


  function scrollToCurrentSessionMessageSearchResult() {
    const currentKey = state.sessionMessageSearchCurrentKey;
    if (!currentKey || !elements.sessionMessageList) {
      return;
    }
    const row = Array.from(elements.sessionMessageList.children)
      .find((item) => item.dataset?.messageId === currentKey);
    const stageToggle = row?.querySelector(".session-stage-toggle[aria-expanded=\"false\"]");
    stageToggle?.click();
    row?.scrollIntoView({
      behavior: ctx.prefersReducedMotion() ? "auto" : "smooth",
      block: "center",
    });
  }


  function selectSessionMessageSearchResult(direction) {
    const resultKeys = state.sessionMessageSearchResultKeys;
    const currentIndex = resultKeys.indexOf(state.sessionMessageSearchCurrentKey);
    const nextIndex = stepMessageSearchSelection(
      resultKeys.length,
      currentIndex,
      direction,
    );
    if (nextIndex < 0) {
      return;
    }
    state.sessionMessageSearchCurrentKey = resultKeys[nextIndex];
    syncActiveSessionMessageToolState();
    applySessionMessageSearchResultClasses();
    renderSessionMessageTools();
    scrollToCurrentSessionMessageSearchResult();
  }


  function scheduleSessionMessageSearchRender() {
    if (state.sessionMessageSearchRenderFrame) {
      return;
    }
    state.sessionMessageSearchRenderFrame = window.requestAnimationFrame(() => {
      state.sessionMessageSearchRenderFrame = 0;
      ctx.renderSessionMessages();
      scrollToCurrentSessionMessageSearchResult();
    });
  }


  function setSessionMessageFilterMenuOpen(open) {
    if (open && state.sessionSidePanel) ctx.closeSessionSidePanel({ restoreFocus: false });
    if (open && state.sessionMessageSearchOpen) closeSessionMessageSearch({ restoreFocus: false });
    state.sessionMessageFilterMenuOpen = Boolean(open);
    renderSessionMessageTools();
  }


  function openSessionMessageSearch() {
    if (state.sessionSidePanel) ctx.closeSessionSidePanel({ restoreFocus: false });
    state.sessionMessageFilterMenuOpen = false;
    state.sessionMessageSearchOpen = true;
    syncActiveSessionMessageToolState();
    renderSessionMessageTools();
    window.requestAnimationFrame(() => elements.sessionMessageSearchInput?.focus());
  }


  function closeSessionMessageSearch({ restoreFocus = true } = {}) {
    if (state.sessionMessageSearchRenderFrame) {
      window.cancelAnimationFrame(state.sessionMessageSearchRenderFrame);
      state.sessionMessageSearchRenderFrame = 0;
    }
    state.sessionMessageSearchOpen = false;
    state.sessionMessageSearch = "";
    state.sessionMessageSearchCurrentKey = "";
    state.sessionMessageSearchResultKeys = [];
    syncActiveSessionMessageToolState();
    ctx.renderSessionMessages();
    if (restoreFocus) {
      elements.sessionMessageSearchToggle?.focus();
    }
  }


  function handleSessionMessageSearchInput() {
    state.sessionMessageSearch = elements.sessionMessageSearchInput?.value || "";
    state.sessionMessageSearchCurrentKey = "";
    syncActiveSessionMessageToolState();
    scheduleSessionMessageSearchRender();
  }


  function handleSessionMessageSearchKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeSessionMessageSearch();
      return;
    }
    if (event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    selectSessionMessageSearchResult(event.shiftKey ? -1 : 1);
  }


  function renderSessionMessageTools() {
    const filterLabel = t(SESSION_MESSAGE_FILTER_LABELS[state.sessionMessageFilter]
      || SESSION_MESSAGE_FILTER_LABELS.all);
    const filterMenuOpen = Boolean(state.sessionMessageFilterMenuOpen);
    const searchOpen = Boolean(state.sessionMessageSearchOpen);
    const resultCount = state.sessionMessageSearchResultKeys.length;
    const currentIndex = resultCount > 0
      ? state.sessionMessageSearchResultKeys.indexOf(state.sessionMessageSearchCurrentKey)
      : -1;

    elements.sessionMessageFilterToggle?.classList.toggle(
      "active",
      state.sessionMessageFilter !== "all",
    );
    elements.sessionMessageFilterToggle?.setAttribute(
      "aria-label",
      tf("筛选消息类型，当前为{type}", { type: filterLabel }),
    );
    elements.sessionMessageFilterToggle?.setAttribute(
      "aria-expanded",
      filterMenuOpen ? "true" : "false",
    );
    elements.sessionMessageFilterMenu?.classList.toggle("hidden", !filterMenuOpen);
    elements.sessionMessageFilterMenu?.setAttribute("aria-hidden", filterMenuOpen ? "false" : "true");
    for (const button of elements.sessionMessageFilterMenu?.querySelectorAll("button") || []) {
      const active = button.dataset.messageFilter === state.sessionMessageFilter;
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", active ? "true" : "false");
    }

    elements.sessionMessageSearchControl?.classList.toggle("is-open", searchOpen);
    elements.sessionMessageSearchControl?.parentElement?.classList.toggle("search-open", searchOpen);
    elements.sessionMessageSearchToggle?.setAttribute(
      "aria-expanded",
      searchOpen ? "true" : "false",
    );
    elements.sessionMessageSearchPanel?.classList.toggle("hidden", !searchOpen);
    elements.sessionMessageSearchPanel?.setAttribute("aria-hidden", searchOpen ? "false" : "true");
    if (
      elements.sessionMessageSearchInput
      && elements.sessionMessageSearchInput.value !== state.sessionMessageSearch
    ) {
      elements.sessionMessageSearchInput.value = state.sessionMessageSearch;
    }
    if (elements.sessionMessageSearchCount) {
      elements.sessionMessageSearchCount.textContent = resultCount > 0 && currentIndex >= 0
        ? `${currentIndex + 1} / ${resultCount}`
        : "0 / 0";
    }
    elements.sessionMessageSearchPrevious?.toggleAttribute("disabled", resultCount === 0);
    elements.sessionMessageSearchNext?.toggleAttribute("disabled", resultCount === 0);
  }


  function renderSessionPendingBanner() {
    clearNode(elements.sessionPendingBanner);
    const session = ctx.selectedSession();
    if (!session) {
      elements.sessionPendingBanner.classList.add("hidden");
      return;
    }
    // 当前会话已有带数量的待处理工具；横幅只保留跳往其他会话的入口。
    const otherPendingSessions = state.sessions.filter((item) => item.id !== session.id && item.status === "waiting-approval");
    if (!otherPendingSessions.length) {
      elements.sessionPendingBanner.classList.add("hidden");
      return;
    }

    elements.sessionPendingBanner.classList.remove("hidden");
    elements.sessionPendingBanner.append(el("span", "", tf("其他会话有 {count} 个待处理事项", {
      count: otherPendingSessions.length,
    })));
    const button = el("button", "ghost-button", t("查看会话"));
    button.type = "button";
    button.addEventListener("click", () => ctx.selectSession(otherPendingSessions[0]?.id));
    elements.sessionPendingBanner.append(button);
  }


  // 文件面板已拆分到 console-file-pane.js
  function infoCard(title, detail) {
    const card = el("div", "session-info-card");
    card.append(el("strong", "", title), el("span", "", detail || "--"));
    return card;
  }


  async function copySessionWorkspacePath(workspacePath, button) {
    if (!workspacePath) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(workspacePath);
      } else {
        // 局域网 HTTP 没有 Clipboard API。直接复制路径文本，浏览器拒绝时保持选中以便手动复制。
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(button.firstChild);
        selection.removeAllRanges();
        selection.addRange(range);
        if (!document.execCommand("copy")) throw new Error("copy_failed");
        selection.removeAllRanges();
      }
      return true;
    } catch {
      showSessionNotice(t("复制失败，请手动选择工作区路径。"), "risk");
      return false;
    }
  }


  let pendingPanelSnapshot;

  function renderSessionDrawer() {
    const session = ctx.selectedSession();
    const pendingCount = session ? state.sessionApprovals.reduce((n, item) => n + (item.status === "pending"), 0)
      + state.sessionInputRequests.reduce((n, item) => n + (item.status === "pending"), 0) : 0;
    const usageAvailable = Boolean(session && hasSessionUsage(state.sessionTokenUsage));
    elements.sessionUsageToggle.classList.toggle("hidden", !usageAvailable && state.sessionSidePanel !== "usage");
    elements.sessionPendingToggle.classList.toggle("hidden", !pendingCount && state.sessionSidePanel !== "pending");
    elements.sessionDrawerBadge.textContent = String(pendingCount);
    elements.sessionDrawerBadge.classList.toggle("hidden", !pendingCount);
    elements.sessionPendingToggle.setAttribute("aria-label", pendingCount
      ? tf("当前会话有 {count} 个待处理事项", { count: pendingCount }) : t("待处理"));
    const panel = state.view === "sessions" && !state.sessionChangesWorkbench.open ? state.sessionSidePanel : null;
    ctx.sessionCockpitController.render(panel, session, state.sessionOverview?.counts?.turns, state.sessionTokenUsage);
    if (panel !== "pending") {
      if (pendingPanelSnapshot) clearNode(elements.sessionPendingPanel);
      pendingPanelSnapshot = null;
      return;
    }
    // 流式更新没有更换请求时，保留正在输入的答案和键盘焦点。
    const snapshot = [session.id, state.sessionApprovals, state.sessionInputRequests, t("待处理")];
    if (pendingPanelSnapshot && snapshot.every((item, i) => item === pendingPanelSnapshot[i])) return;
    pendingPanelSnapshot = snapshot;
    clearNode(elements.sessionPendingPanel);
    if (!pendingCount) elements.sessionPendingPanel.append(el("p", "", t("没有待处理事项")));
    const pendingApprovals = state.sessionApprovals.filter((item) => item.status === "pending");
    const pendingInputs = state.sessionInputRequests.filter((item) => item.status === "pending");
    pendingApprovals.forEach((approval) => elements.sessionPendingPanel.append(renderApprovalRequest(approval)));
    pendingInputs.forEach((request) => {
      const button = el("button", "question-pending-link", t("回答问题") + " · " + (request.questions?.[0]?.question || request.summary));
      button.type = "button";
      button.addEventListener("click", () => {
        const card = Array.from(elements.sessionMessageList.querySelectorAll("[data-input-request-id]"))
          .find((item) => item.dataset.inputRequestId === request.id);
        if (card) {
          ctx.closeSessionSidePanel({ restoreFocus: false });
          card.open = true;
          card.scrollIntoView({ block: "nearest" });
          card.querySelector("summary, input, textarea, button")?.focus({ preventScroll: true });
        }
        else button.replaceWith(renderInputRequest(request));
      });
      elements.sessionPendingPanel.append(button);
    });
  }


  function renderApprovalRequest(approval) {
    const card = infoCard(t("授权申请"), approval.summary || approval.command || t("等待授权"));
    if (approval.command) {
      card.append(el("span", "", approval.command));
    }
    const allowed = allowedApprovalDecisions(approval);
    const metadata = approvalPermissionMetadata(approval);
    if (metadata.permissionMode) card.append(el("span", "", `${t("权限模式")}：${metadata.permissionMode}`));
    if (!allowed.length) return card;
    const once = el("div", "session-approval-once");
    once.append(el("span", "", t("请选择处理方式")));
    const actions = el("div", "session-action-row");
    const persistent = allowed.includes("always") ? el("div", "session-approval-persistent") : null;
    if (persistent) {
      const workspace = ctx.selectedSession()?.workspacePath || approval.workspacePath || t("当前工作区");
      persistent.append(el("p", "session-approval-scope", metadata.permissionMode
        ? t("允许本次请求，并保存此工具建议的允许规则。后续请求仍受权限策略限制。")
        : `${workspace}\n${approval.requestMethod || t("当前请求类型")}\n${t("将在此工作区创建同类请求的自动允许规则，不限于本条命令。可在权限管理中撤销。")}`));
      once.append(persistent);
    }
    for (const [decision, label, className] of [["approved", "允许本次", "primary-button"], ["rejected", "拒绝", "ghost-button"], ["always", "以后允许同类请求", "ghost-button"]]) {
      if (!allowed.includes(decision)) continue;
      const button = el("button", className, t(label)); button.type = "button";
      button.addEventListener("click", () => ctx.resolveApproval(approval.id, decision));
      actions.append(button);
    }
    once.append(actions); card.append(once);
    return card;
  }


  function renderInputRequest(request) {
    return ctx.inputRequestController.render(request);
  }


  function renderSessionDiffDialog() {
    const dialog = state.sessionDiffDialog;
    elements.sessionDiffDialog.classList.toggle("hidden", !dialog.open);
    if (!dialog.open) {
      return;
    }
    elements.sessionDiffTitle.textContent = dialog.filePath || t("文件改动");
    elements.sessionDiffError.textContent = dialog.error || "";
    elements.sessionDiffContent.textContent = dialog.content || t(dialog.loading ? "正在加载 diff..." : "暂无 diff 内容");
    elements.sessionDiffLoadMore.disabled = dialog.loading || dialog.nextCursor === null || dialog.nextCursor === undefined;
    elements.sessionDiffLoadMore.textContent = t(dialog.loading
      ? "加载中"
      : dialog.nextCursor === null || dialog.nextCursor === undefined
        ? "已加载全部"
        : "加载更多");
  }


  function closeSessionDiff() {
    state.sessionDiffDialog.open = false;
    state.sessionDiffDialog.loading = false;
    renderSessionDiffDialog();
  }


  function openSessionChangesWorkbench(filePath = "") {
    const session = ctx.selectedSession();
    if (!session || isAssistantSession(session)) {
      return;
    }
    state.sessionListCompactOpen = false;
    if (state.sessionSidePanel === "files") ctx.resetSessionFilePane();
    void ctx.sessionChangesWorkbenchController.open(filePath);
  }


  async function openSessionDiff(filePath) {
    const session = ctx.selectedSession();
    if (!session || !filePath) {
      return;
    }
    state.sessionDiffDialog = {
      open: true,
      filePath,
      content: "",
      cursor: 0,
      nextCursor: 0,
      loading: false,
      error: "",
    };
    renderSessionDiffDialog();
    await loadSessionDiffChunk();
  }


  async function loadSessionDiffChunk() {
    const session = ctx.selectedSession();
    const dialog = state.sessionDiffDialog;
    if (!session || !dialog.open || dialog.loading || dialog.nextCursor === null || dialog.nextCursor === undefined) {
      return;
    }
    dialog.loading = true;
    dialog.error = "";
    renderSessionDiffDialog();
    try {
      const cursor = Number(dialog.nextCursor || 0);
      const payload = await ctx.requestJson(`/sessions/${encodeURIComponent(session.id)}/changes/diff?path=${encodeURIComponent(dialog.filePath)}&cursor=${cursor}`);
      const chunk = payload.diff || {};
      const textValue = chunk.diff || "";
      dialog.content = dialog.content
        ? `${dialog.content}${textValue ? `\n${textValue}` : ""}`
        : textValue;
      dialog.cursor = Number(chunk.cursor || cursor);
      dialog.nextCursor = chunk.nextCursor === undefined ? null : Number(chunk.nextCursor);
    } catch (error) {
      dialog.error = error instanceof Error ? error.message : t("加载 diff 失败");
    } finally {
      dialog.loading = false;
      renderSessionDiffDialog();
    }
  }


  function syncWorkspaceGitPanel() {
    const session = ctx.selectedSession();
    const git = state.sessionSidePanel === "git";
    const panel = state.sessionSidePanel;
    const open = Boolean(session && (git || Object.hasOwn(sessionFactTitles, panel)) && !state.sessionChangesWorkbench.open);
    elements.sessionDrawer?.setAttribute("aria-hidden", String(!open));
    elements.sessionDrawer.dataset.tool = open ? panel : "";
    if (elements.sessionDrawerToggle) elements.sessionDrawerToggle.disabled = !session;
    elements.sessionDrawer?.classList.toggle("is-git", git);
    elements.sessionDetailsHeading?.classList.toggle("hidden", git);
    elements.sessionCockpitScroll?.classList.toggle("hidden", git);
    elements.sessionGitHeading?.classList.toggle("hidden", !git);
    elements.sessionGitPanel?.classList.toggle("hidden", !git);
    elements.sessionGitRefresh?.classList.toggle("hidden", !git);
    const title = t(git ? "Git 信息" : sessionFactTitles[panel] || "会话信息");
    elements.sessionDrawer.setAttribute("aria-labelledby", git ? "sessionGitTitle" : "sessionDrawerTitle");
    elements.sessionDrawerTitle.textContent = title;
    elements.sessionDrawerToggle?.setAttribute("aria-expanded", String(open && panel === "details"));
    for (const [key, toggle] of [["usage", elements.sessionUsageToggle], ["pending", elements.sessionPendingToggle]]) {
      toggle.setAttribute("aria-expanded", String(open && panel === key));
    }
    for (const [key, node] of [["details", elements.sessionInfoPanel], ["usage", elements.sessionUsagePanel], ["pending", elements.sessionPendingPanel]]) {
      node.classList.toggle("hidden", !open || panel !== key);
    }
    elements.sessionGitToggle?.setAttribute("aria-expanded", String(open && git));
    if (elements.sessionGitToggle) elements.sessionGitToggle.disabled = !session?.workspacePath;
    const visible = Boolean(state.token && state.view === "sessions" && open && git);
    if (!visible) {
      ctx.workspaceGitController.deactivate();
      return;
    }
    // 同工作区重复渲染只同步开关，不触发请求或全量 Git 列表重绘。
    void ctx.workspaceGitController.activate({ workspacePath: session.workspacePath, authKey: state.token, active: true });
    ctx.workspaceGitView.render();
  }


  // 工具切换不走完整工作台重绘，保留正在阅读的消息节点、滚动锚点和输入草稿。
  function renderSessionToolWindows() {
    const tab = ctx.activeSessionTab();
    if (tab && tab.id === state.selectedSessionId && tab.sidePanel !== state.sessionSidePanel) {
      // 只在工具选择发生变化时保存，不依赖手机浏览器触发 beforeunload。
      tab.sidePanel = state.sessionSidePanel;
      ctx.persistSessionTabs();
    }
    ctx.renderSessionListCollapseState();
    syncWorkspaceGitPanel();
    renderSessionDrawer();
    ctx.renderSessionFilePane();
  }


  function renderSessionWorkbench(options = {}) {
    // 空标签页就是本地新建页；打开草稿会再次渲染，但此时已有标签，不会递归创建。
    if (state.token && state.view === "sessions" && state.sessionTabs.order.length === 0) {
      ctx.openSessionCreatePanel();
      return;
    }
    ctx.renderSessionListSearchState();
    ctx.renderSessionTabsNow();
    renderSessionMessageTools();
    ctx.renderSessionShell();
    renderSessionPendingBanner();
    ctx.renderSessionPlanPanel();
    ctx.renderSessionAgentPanel();
    ctx.renderSessionAgentDetail();
    ctx.renderSessionMessages(options.messageViewport);
    renderSessionDiffDialog();
    ctx.sessionChangesWorkbenchController.restore();
    ctx.renderSessionActionDialog();
    ctx.renderSessionCreatePanel();
    ctx.renderSessionImportPanel();
    renderSessionToolWindows();
    ctx.renderSessionInitialRestoreState();
  }
  Object.assign(ctx, {
    copyText,
    showSessionNotice,
    filteredSessionMessageViews,
    SESSION_MESSAGE_FILTER_LABELS,
    syncActiveSessionMessageToolState,
    sessionConversationSearchText,
    applySessionMessageSearchResultClasses,
    updateSessionMessageSearchResults,
    scrollToCurrentSessionMessageSearchResult,
    selectSessionMessageSearchResult,
    scheduleSessionMessageSearchRender,
    setSessionMessageFilterMenuOpen,
    openSessionMessageSearch,
    closeSessionMessageSearch,
    handleSessionMessageSearchInput,
    handleSessionMessageSearchKeydown,
    renderSessionMessageTools,
    renderSessionPendingBanner,
    infoCard,
    copySessionWorkspacePath,
    renderSessionDrawer,
    renderApprovalRequest,
    renderInputRequest,
    renderSessionDiffDialog,
    closeSessionDiff,
    openSessionChangesWorkbench,
    openSessionDiff,
    loadSessionDiffChunk,
    syncWorkspaceGitPanel,
    renderSessionToolWindows,
    renderSessionWorkbench,
  });
}
