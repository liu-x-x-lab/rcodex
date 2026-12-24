/**
 * 会话计划浮窗、子 Agent 列表与子 Agent 详情抽屉。
 */
export function registerConsoleSessionAgents(ctx) {
  const {
    SUBAGENT_DETAIL_FETCH_LIMIT,
    applyFileChangeSummaries,
    clearNode,
    collectTurnSpeeds,
    compensatedHistoryScrollTop,
    createAgentIcon,
    createAgentRelationships,
    createConsoleSubagentStopController,
    el,
    elements,
    emptyState,
    formatDateTime,
    isAssistantSession,
    isSubagentDetailEventFor,
    labelAgentIcon,
    mergeSubagentDetailEvents,
    renderSessionPixelStatus,
    sessionConversationEntries,
    sessionMessageViews,
    sessionPixelAvatarCells,
    sessionPixelAvatarTone,
    sessionSubagentSnapshotFromEvents,
    state,
    t,
    tf,
  } = ctx;

  function sessionPlanStatusLabel(status) {
    if (status === "completed") {
      return t("已完成");
    }
    if (status === "inProgress") {
      return t("进行中");
    }
    return t("待处理");
  }


  function renderSessionPlanStep(step, options = {}) {
    const statusClass = step.status === "inProgress" ? "in-progress" : step.status;
    const row = el(
      "div",
      `session-plan-step ${statusClass}${options.compact ? " compact" : ""}`,
    );
    row.setAttribute("role", "listitem");
    const marker = el("span", "session-plan-step-marker");
    marker.setAttribute("aria-hidden", "true");
    const stepText = el("span", "session-plan-step-text", step.step);
    stepText.title = step.step;
    const status = el("span", "session-plan-step-status", sessionPlanStatusLabel(step.status));
    row.append(marker, stepText, status);
    return row;
  }


  function activeFloatingSessionPlanSnapshot() {
    const session = ctx.selectedSession();
    const snapshot = state.sessionPlanSnapshot;
    const terminal = ["completed", "failed", "cancelled"].includes(session?.status);
    if (
      !session
      || isAssistantSession(session)
      || !snapshot
      || snapshot.isCompleted
      || terminal
    ) {
      return null;
    }
    return snapshot;
  }


  function activeFloatingSessionPlanId() {
    const snapshot = activeFloatingSessionPlanSnapshot();
    if (!snapshot) return "";
    const key = snapshot.turnId || snapshot.sessionId || "session";
    return `plan-${key}`;
  }


  function renderSessionPlanPanel() {
    const activeSnapshot = activeFloatingSessionPlanSnapshot();
    const snapshot = state.sessionPlanSnapshot;
    const hidden = !activeSnapshot;
    if (
      elements.sessionPlanPanel.rcodexPlanSnapshot === snapshot
      && elements.sessionPlanPanel.rcodexPlanCollapsed === state.sessionPlanCollapsed
      && elements.sessionPlanPanel.rcodexPlanHidden === hidden
    ) {
      return;
    }

    elements.sessionPlanPanel.rcodexPlanSnapshot = snapshot;
    elements.sessionPlanPanel.rcodexPlanCollapsed = state.sessionPlanCollapsed;
    elements.sessionPlanPanel.rcodexPlanHidden = hidden;
    elements.sessionPlanPanel.classList.toggle("hidden", hidden);
    if (hidden) {
      return;
    }

    const totalCount = Math.max(1, Number(snapshot.totalCount || snapshot.steps.length));
    const completedCount = Math.min(totalCount, Math.max(0, Number(snapshot.completedCount || 0)));
    const percentage = Math.round((completedCount / totalCount) * 100);
    elements.sessionPlanProgress.textContent = `${completedCount} / ${totalCount}`;
    elements.sessionPlanProgressTrack.setAttribute("aria-valuemax", String(totalCount));
    elements.sessionPlanProgressTrack.setAttribute("aria-valuenow", String(completedCount));
    elements.sessionPlanProgressTrack.setAttribute(
      "aria-valuetext",
      tf("已完成 {completed} 项，共 {total} 项", {
        completed: completedCount,
        total: totalCount,
      }),
    );
    elements.sessionPlanProgressBar.style.width = `${percentage}%`;

    const collapsed = state.sessionPlanCollapsed;
    const toggleLabel = t(collapsed ? "展开计划" : "收起计划");
    elements.sessionPlanToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
    elements.sessionPlanToggle.setAttribute("aria-label", toggleLabel);
    elements.sessionPlanToggle.title = toggleLabel;
    elements.sessionPlanToggle.classList.toggle("is-expanded", !collapsed);
    elements.sessionPlanPanel.classList.toggle("is-expanded", !collapsed);
    elements.sessionPlanSteps.classList.toggle("hidden", collapsed);

    const activeStep = snapshot.activeStep || snapshot.steps[0];
    elements.sessionPlanActiveStep.textContent = activeStep?.step || t("计划");
    elements.sessionPlanActiveStep.title = activeStep?.step || "";
    elements.sessionPlanToggle.setAttribute("aria-label", `${toggleLabel} · ${activeStep?.step || ""} · ${completedCount}/${totalCount}`);
    clearNode(elements.sessionPlanSteps);
    if (collapsed) return;
    for (const step of snapshot.steps) {
      elements.sessionPlanSteps.append(renderSessionPlanStep(step));
    }
  }


  function sessionAgentStatusLabel(status) {
    if (status === "running") {
      return t("执行中");
    }
    if (status === "waitingApproval") {
      return t("等待授权");
    }
    if (status === "interrupted") {
      return t("已中断");
    }
    if (status === "completed") {
      return t("已完成");
    }
    if (status === "failed") {
      return t("失败");
    }
    return t("待处理");
  }


  function renderSessionAgentAvatar(agent) {
    const seed = `${agent.id}:${agent.name}`;
    const avatar = el(
      "span",
      `session-agent-avatar tone-${sessionPixelAvatarTone(seed)}`,
    );
    avatar.setAttribute("aria-hidden", "true");
    for (const filled of sessionPixelAvatarCells(seed)) {
      avatar.append(el("i", filled ? "filled" : ""));
    }
    return avatar;
  }


  let sessionSubagentStopController;

  function subagentStopController() {
    sessionSubagentStopController ??= createConsoleSubagentStopController({
      requestJson: ctx.requestJson, confirmAction: (options) => ctx.confirmDialogController.confirmAction(options),
      notify: ctx.showSessionNotice, render: () => { renderSessionAgentPanel(); renderSessionAgentDetail(); }, t,
    });
    return sessionSubagentStopController;
  }


  function sessionAgentStopButton(agent) {
    const status = subagentStopController().status(agent?.threadId);
    if (!status || !["running", "waitingApproval"].includes(agent?.status)) return null;
    const button = el("button", "ghost-button session-agent-stop");
    button.append(createAgentIcon(document, "stop"));
    labelAgentIcon(button, t(status === "pending" ? "正在停止" : "停止"));
    button.type = "button";
    button.disabled = status === "pending";
    button.setAttribute("aria-busy", String(status === "pending"));
    button.addEventListener("click", () => void subagentStopController().stop([agent.threadId]));
    return button;
  }


  let sessionAgentRelationships;

  function agentRelationships() {
    sessionAgentRelationships ??= createAgentRelationships({
      document, list: elements.sessionMessageList, t, avatar: renderSessionAgentAvatar,
      statusIcon: (status, seed) => renderSessionPixelStatus(document, status, seed),
      statusLabel: sessionAgentStatusLabel, formatDateTime, stopController: subagentStopController,
      openDetail: (agent) => void openSessionAgentDetail(agent),
    });
    return sessionAgentRelationships;
  }


  let sessionAgentDisplayCache;

  function sessionAgentDisplayAgents() {
    const session = ctx.selectedSession();
    const events = state.sessionEvents || [];
    const snapshot = state.sessionSubagentSnapshot;
    const previous = sessionAgentDisplayCache;
    // 空会话首次渲染时双方 session 都为空，必须先确认缓存存在。
    if (previous && previous.session === session?.id && previous.provider === session?.provider && previous.events === events
      && previous.length === events.length && previous.snapshot === snapshot) return previous.agents;
    // 与 App 一致：历史和实时快照先统一按 revision 合并，最后才恢复旧任务父锚。
    // 子 turn 更新不代表换父调用；不能直接覆盖对象或继承提前恢复的兼容锚。
    const replay = events.slice(-10000);
    if (snapshot) replay.push({
      type: "session-subagents-updated",
      sessionId: snapshot.sessionId,
      timestamp: snapshot.updatedAt,
      payload: { ...snapshot, agents: (snapshot.agents || []).slice(-200) },
    });
    const result = sessionSubagentSnapshotFromEvents(replay, { limit: 200, provider: session?.provider })?.agents || [];
    sessionAgentDisplayCache = { session: session?.id, provider: session?.provider, events, length: events.length, snapshot, agents: result };
    return result;
  }


  function renderSessionAgentPanel() {
    const session = ctx.selectedSession();
    const snapshot = state.sessionSubagentSnapshot;
    const displayAgents = sessionAgentDisplayAgents();
    subagentStopController().sync(session?.provider === "claude-code" ? session.id : "", snapshot?.agents || []);
    const hidden = !session || isAssistantSession(session) || displayAgents.length === 0;
    elements.sessionAgentPanel.classList.toggle("hidden", hidden);
    elements.sessionAgentPanel.classList.add("is-compact");
    if (hidden || elements.sessionAgentPanel.dataset.session !== session?.id) {
      elements.sessionAgentBody.classList.add("hidden");
    }
    elements.sessionAgentPanel.dataset.session = session?.id || "";
    elements.sessionAgentToggle.title = t("查看 Agent 任务关系");
    if (!hidden) {
      const preview = displayAgents.slice(0, 3);
      const key = JSON.stringify(preview.map((a) => [a.id, a.name]));
      const faces = elements.sessionAgentToggle.querySelector(".agent-directory-faces");
      if (faces && faces.dataset.key !== key) {
        faces.replaceChildren(...preview.map(renderSessionAgentAvatar));
        faces.dataset.key = key;
      }
      elements.sessionAgentSummary.textContent = String(displayAgents.length);
      elements.sessionAgentToggle.setAttribute("aria-label", `${t("查看 Agent 任务关系")} · ${displayAgents.length}`);
    }
    agentRelationships().sync(session?.id || "", hidden ? [] : displayAgents, { history: true });
    const unplacedCount = agentRelationships().navigation(elements.sessionAgentBody);
    elements.sessionAgentPanel.dataset.unplaced = String(unplacedCount);
    if (hidden) elements.sessionAgentBody.classList.add("hidden");
    elements.sessionAgentToggle.setAttribute("aria-expanded", String(!elements.sessionAgentBody.classList.contains("hidden")));
    elements.sessionAgentToggle.setAttribute("aria-controls", "sessionAgentBody");
  }


  function activeSessionAgentDetail() {
    const agents = state.sessionSubagentSnapshot?.agents || [];
    return agents.find((agent) => (
      agent.id === state.sessionAgentDetailAgentId
      || agent.threadId === state.sessionAgentDetailThreadId
    )) || state.sessionAgentDetailAgent;
  }


  function sessionAgentDetailMeta(agent) {
    if (!agent) {
      return "";
    }
    const activityTime = formatDateTime(agent.lastActivityAt || agent.updatedAt);
    return [
      sessionAgentStatusLabel(agent.status),
      agent.task || "",
      activityTime === "--" ? "" : activityTime,
    ].filter(Boolean).join(" · ");
  }


  function resetSessionAgentDetailState() {
    state.sessionAgentDetailOpen = false;
    state.sessionAgentDetailSessionId = "";
    state.sessionAgentDetailThreadId = "";
    state.sessionAgentDetailAgentId = "";
    state.sessionAgentDetailAgent = null;
    state.sessionAgentDetailEvents = [];
    state.sessionAgentDetailPendingEvents = [];
    state.sessionAgentDetailLoading = false;
    state.sessionAgentDetailLoadingOlder = false;
    state.sessionAgentDetailHasMore = false;
    state.sessionAgentDetailNextBefore = "";
    state.sessionAgentDetailAtLatest = true;
    state.sessionAgentDetailError = "";
    state.sessionAgentDetailRequestId += 1;
  }


  function closeSessionAgentDetail(options = {}) {
    if (!state.sessionAgentDetailOpen && elements.sessionAgentDetailDrawer.classList.contains("hidden")) {
      return;
    }
    resetSessionAgentDetailState();
    renderSessionAgentDetail();
    if (options.restoreFocus !== false) {
      elements.sessionAgentToggle?.focus();
    }
  }


  function renderSessionAgentDetail() {
    const open = !isAssistantSession(ctx.selectedSession())
      && state.sessionAgentDetailOpen
      && state.sessionAgentDetailSessionId === state.selectedSessionId;
    elements.sessionAgentDetailDrawer.classList.toggle("hidden", !open);
    elements.sessionAgentDetailDrawer.setAttribute("aria-hidden", open ? "false" : "true");
    if (!open) {
      clearNode(elements.sessionAgentDetailBody);
      elements.sessionAgentDetailHistory.classList.add("hidden");
      elements.sessionAgentDetailLatest.classList.add("hidden");
      return;
    }

    const agent = activeSessionAgentDetail();
    if (agent) {
      state.sessionAgentDetailAgent = agent;
    }
    elements.sessionAgentDetailTitle.textContent = agent?.name || "Agent";
    elements.sessionAgentDetailMeta.textContent = sessionAgentDetailMeta(agent);
    elements.sessionAgentDetailClose.parentElement.querySelector(".session-agent-stop")?.remove();
    const stop = sessionAgentStopButton(agent);
    if (stop) elements.sessionAgentDetailClose.before(stop);

    const showHistory = state.sessionAgentDetailLoadingOlder
      || state.sessionAgentDetailHasMore
      || (Boolean(state.sessionAgentDetailError) && state.sessionAgentDetailEvents.length > 0);
    elements.sessionAgentDetailHistory.classList.toggle("hidden", !showHistory);
    elements.sessionAgentDetailLoadOlder.disabled = state.sessionAgentDetailLoadingOlder;
    elements.sessionAgentDetailLoadOlder.textContent = t(state.sessionAgentDetailLoadingOlder
      ? "加载中"
      : state.sessionAgentDetailError
        ? "重试加载更早内容"
        : "加载更早内容");
    const hasPending = state.sessionAgentDetailPendingEvents.length > 0;
    elements.sessionAgentDetailLatest.classList.toggle(
      "hidden",
      state.sessionAgentDetailAtLatest && !hasPending,
    );
    elements.sessionAgentDetailLatest.textContent = hasPending
      ? tf("回到最新 · {count}", { count: state.sessionAgentDetailPendingEvents.length })
      : t("回到最新");

    if (state.sessionAgentDetailLoading && state.sessionAgentDetailEvents.length === 0) {
      elements.sessionAgentDetailBody.replaceChildren(emptyState(t("正在加载执行记录")));
      return;
    }
    if (state.sessionAgentDetailError && state.sessionAgentDetailEvents.length === 0) {
      const error = emptyState(state.sessionAgentDetailError);
      const retry = el("button", "ghost-button", t("重试"));
      retry.type = "button";
      retry.addEventListener("click", () => void loadLatestSessionAgentDetailEvents());
      error.append(retry);
      elements.sessionAgentDetailBody.replaceChildren(error);
      return;
    }

    const views = sessionConversationEntries(
      applyFileChangeSummaries(sessionMessageViews(state.sessionAgentDetailEvents)),
      {
        sessionStatus: agent?.status || "",
        turnSpeeds: collectTurnSpeeds(state.sessionAgentDetailEvents),
      },
    );
    if (views.length === 0) {
      elements.sessionAgentDetailBody.replaceChildren(
        emptyState(agent?.error || agent?.result || agent?.activitySummary || t("暂无执行记录")),
      );
      return;
    }
    let list = elements.sessionAgentDetailBody.querySelector(":scope > .session-message-list");
    if (!list) {
      list = el("div", "session-message-list session-agent-detail-message-list");
      elements.sessionAgentDetailBody.replaceChildren(list);
    }
    ctx.reconcileSessionMessageRows(list, views, { readOnly: true });
  }


  async function loadLatestSessionAgentDetailEvents() {
    const sessionId = state.sessionAgentDetailSessionId;
    const threadId = state.sessionAgentDetailThreadId;
    if (!state.sessionAgentDetailOpen || !sessionId || !threadId || state.sessionAgentDetailLoading) {
      return;
    }
    state.sessionAgentDetailLoadingOlder = false;
    state.sessionAgentDetailLoading = true;
    state.sessionAgentDetailError = "";
    state.sessionAgentDetailRequestId += 1;
    const requestId = state.sessionAgentDetailRequestId;
    renderSessionAgentDetail();
    try {
      const payload = await ctx.requestJson(
        `/sessions/${encodeURIComponent(sessionId)}/subagents/${encodeURIComponent(threadId)}/events?limit=${SUBAGENT_DETAIL_FETCH_LIMIT}`,
      );
      if (
        !state.sessionAgentDetailOpen
        || state.sessionAgentDetailSessionId !== sessionId
        || state.sessionAgentDetailThreadId !== threadId
        || state.sessionAgentDetailRequestId !== requestId
      ) {
        return;
      }
      state.sessionAgentDetailAgent = payload.agent || state.sessionAgentDetailAgent;
      state.sessionAgentDetailEvents = mergeSubagentDetailEvents(
        payload.events || [],
        state.sessionAgentDetailPendingEvents,
      );
      state.sessionAgentDetailPendingEvents = [];
      state.sessionAgentDetailHasMore = payload.hasMore === true
        && Boolean(String(payload.nextBefore || "").trim());
      state.sessionAgentDetailNextBefore = state.sessionAgentDetailHasMore
        ? String(payload.nextBefore || "").trim()
        : "";
      state.sessionAgentDetailAtLatest = true;
      state.sessionAgentDetailError = "";
      renderSessionAgentDetail();
      requestAnimationFrame(() => {
        elements.sessionAgentDetailBody.scrollTop = elements.sessionAgentDetailBody.scrollHeight;
      });
    } catch (error) {
      if (state.sessionAgentDetailRequestId === requestId) {
        state.sessionAgentDetailError = error instanceof Error ? error.message : t("加载子 Agent 记录失败");
        renderSessionAgentDetail();
      }
    } finally {
      if (state.sessionAgentDetailRequestId === requestId) {
        state.sessionAgentDetailLoading = false;
        renderSessionAgentDetail();
      }
    }
  }


  async function loadOlderSessionAgentDetailEvents() {
    const sessionId = state.sessionAgentDetailSessionId;
    const threadId = state.sessionAgentDetailThreadId;
    const cursor = state.sessionAgentDetailNextBefore;
    if (
      !state.sessionAgentDetailOpen
      || !sessionId
      || !threadId
      || !cursor
      || !state.sessionAgentDetailHasMore
      || state.sessionAgentDetailLoading
      || state.sessionAgentDetailLoadingOlder
    ) {
      return;
    }
    const viewport = {
      scrollTop: elements.sessionAgentDetailBody.scrollTop,
      scrollHeight: elements.sessionAgentDetailBody.scrollHeight,
    };
    state.sessionAgentDetailLoadingOlder = true;
    state.sessionAgentDetailError = "";
    state.sessionAgentDetailRequestId += 1;
    const requestId = state.sessionAgentDetailRequestId;
    renderSessionAgentDetail();
    try {
      const payload = await ctx.requestJson(
        `/sessions/${encodeURIComponent(sessionId)}/subagents/${encodeURIComponent(threadId)}/events?before=${encodeURIComponent(cursor)}&limit=${SUBAGENT_DETAIL_FETCH_LIMIT}`,
      );
      if (
        !state.sessionAgentDetailOpen
        || state.sessionAgentDetailSessionId !== sessionId
        || state.sessionAgentDetailThreadId !== threadId
        || state.sessionAgentDetailRequestId !== requestId
      ) {
        return;
      }
      state.sessionAgentDetailAgent = payload.agent || state.sessionAgentDetailAgent;
      state.sessionAgentDetailEvents = mergeSubagentDetailEvents(
        payload.events || [],
        state.sessionAgentDetailEvents,
        { retention: "earliest" },
      );
      const nextBefore = String(payload.nextBefore || "").trim();
      state.sessionAgentDetailHasMore = payload.hasMore === true
        && nextBefore.length > 0
        && nextBefore !== cursor;
      state.sessionAgentDetailNextBefore = state.sessionAgentDetailHasMore ? nextBefore : "";
      state.sessionAgentDetailAtLatest = false;
      state.sessionAgentDetailError = "";
      renderSessionAgentDetail();
      elements.sessionAgentDetailBody.scrollTop = compensatedHistoryScrollTop(
        viewport,
        elements.sessionAgentDetailBody.scrollHeight,
      );
    } catch (error) {
      if (state.sessionAgentDetailRequestId === requestId) {
        state.sessionAgentDetailError = error instanceof Error ? error.message : t("加载更早内容失败");
        renderSessionAgentDetail();
      }
    } finally {
      if (state.sessionAgentDetailRequestId === requestId) {
        state.sessionAgentDetailLoadingOlder = false;
        renderSessionAgentDetail();
      }
    }
  }


  async function openSessionAgentDetail(agent) {
    const sessionId = state.selectedSessionId;
    const threadId = String(agent?.threadId || "").trim();
    if (!sessionId || !threadId) {
      return;
    }
    if (state.sessionSidePanel) ctx.closeSessionSidePanel({ restoreFocus: false });
    resetSessionAgentDetailState();
    state.sessionAgentDetailOpen = true;
    state.sessionAgentDetailSessionId = sessionId;
    state.sessionAgentDetailThreadId = threadId;
    state.sessionAgentDetailAgentId = String(agent.id || "");
    state.sessionAgentDetailAgent = agent;
    renderSessionAgentDetail();
    await loadLatestSessionAgentDetailEvents();
  }


  function appendSessionAgentDetailLiveEvent(message) {
    if (!isSubagentDetailEventFor(
      message,
      state.sessionAgentDetailSessionId,
      state.sessionAgentDetailThreadId,
    )) {
      return;
    }
    const entry = { message };
    if (state.sessionAgentDetailLoading || !state.sessionAgentDetailAtLatest) {
      state.sessionAgentDetailPendingEvents = mergeSubagentDetailEvents(
        state.sessionAgentDetailPendingEvents,
        [entry],
      );
      renderSessionAgentDetail();
      return;
    }
    const nearBottom = elements.sessionAgentDetailBody.scrollHeight
      - elements.sessionAgentDetailBody.scrollTop
      - elements.sessionAgentDetailBody.clientHeight < 80;
    state.sessionAgentDetailEvents = mergeSubagentDetailEvents(
      state.sessionAgentDetailEvents,
      [entry],
    );
    renderSessionAgentDetail();
    if (nearBottom) {
      requestAnimationFrame(() => {
        elements.sessionAgentDetailBody.scrollTop = elements.sessionAgentDetailBody.scrollHeight;
      });
    }
  }
  Object.assign(ctx, {
    sessionPlanStatusLabel,
    renderSessionPlanStep,
    activeFloatingSessionPlanSnapshot,
    activeFloatingSessionPlanId,
    renderSessionPlanPanel,
    sessionAgentStatusLabel,
    renderSessionAgentAvatar,
    subagentStopController,
    sessionAgentStopButton,
    agentRelationships,
    sessionAgentDisplayAgents,
    renderSessionAgentPanel,
    activeSessionAgentDetail,
    sessionAgentDetailMeta,
    resetSessionAgentDetailState,
    closeSessionAgentDetail,
    renderSessionAgentDetail,
    loadLatestSessionAgentDetailEvents,
    loadOlderSessionAgentDetailEvents,
    openSessionAgentDetail,
    appendSessionAgentDetailLiveEvent,
  });
}
