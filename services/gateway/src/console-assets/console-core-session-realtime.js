/**
 * 会话实时渲染调度、单会话 WebSocket 重连与实时消息应用。
 */
export function registerConsoleSessionRealtime(ctx) {
  const {
    CONSOLE_BASE_PATH,
    CREATE_DRAFT_TAB_ID,
    appendHistorySessionEvent,
    applyAgentTimelineMessage,
    beginConnectionGeneration,
    buildConsoleWebSocketUrl,
    createReconnectState,
    invalidateReconnectState,
    isCreateDraftTab,
    isCurrentConnectionGeneration,
    limitLatestSessionEvents,
    mergeAgentTimelineEntries,
    mergeHistorySessionEvents,
    mergeSessionEventEntries,
    mergeSessionSubagentMessage,
    mergeTokenUsage,
    normalizeTokenUsage,
    reconcileConsoleSessionSnapshot,
    reconcileOptimisticSessionInput,
    reconnectDelayMs,
    resetReconnectState,
    retainAgentTimelineEntries,
    sessionPlanSnapshotFromMessage,
    sessionSubagentSnapshotFromEvents,
    state,
    stripAgentTimelineEntries,
    tokenUsageFromMessage,
  } = ctx;

  function cancelSessionRealtimeRender() {
    if (state.sessionRealtimeRenderFrame) {
      cancelAnimationFrame(state.sessionRealtimeRenderFrame);
      state.sessionRealtimeRenderFrame = 0;
    }
    state.sessionRealtimeListDirty = false;
    state.sessionRealtimeMessagesDirty = false;
  }


  function renderSessionRealtimeUpdate(viewport, options = {}) {
    if (options.refreshList) {
      ctx.renderSessionList();
    }
    ctx.renderSessionDetailShell();
    ctx.renderSessionPendingBanner();
    ctx.renderSessionPlanPanel();
    ctx.renderSessionAgentPanel();
    ctx.renderSessionAgentDetail();
    if (options.refreshMessages) {
      ctx.renderSessionMessages(viewport);
    }
    ctx.renderSessionDrawer();
  }


  function scheduleSessionRealtimeRender(sessionId, options = {}) {
    state.sessionRealtimeListDirty ||= options.refreshList === true;
    state.sessionRealtimeMessagesDirty ||= options.refreshMessages !== false;
    if (state.sessionRealtimeRenderFrame) {
      return;
    }
    state.sessionRealtimeRenderFrame = requestAnimationFrame(() => {
      const refreshList = state.sessionRealtimeListDirty;
      const refreshMessages = state.sessionRealtimeMessagesDirty;
      state.sessionRealtimeRenderFrame = 0;
      state.sessionRealtimeListDirty = false;
      state.sessionRealtimeMessagesDirty = false;
      if (state.selectedSessionId !== sessionId) {
        if (refreshList) {
          ctx.renderSessionList();
        }
        return;
      }
      // 延迟帧执行前读取当前位置，不能恢复实时事件刚到达时的旧滚动快照。
      const viewport = refreshMessages ? ctx.captureSessionMessageViewport() : null;
      renderSessionRealtimeUpdate(viewport, { refreshList, refreshMessages });
    });
  }


  function closeSessionSocket(sessionId = state.selectedSessionId, options = {}) {
    const tab = state.sessionTabs.byId.get(sessionId);
    if (!tab) {
      return;
    }
    window.clearTimeout(tab.refreshTimer);
    tab.refreshTimer = 0;
    window.clearTimeout(tab.overviewRefreshTimer);
    tab.overviewRefreshTimer = 0;
    tab.overviewRequestGeneration += 1;
    if (options.permanent !== false) {
      if (!tab.reconnect) {
        tab.reconnect = createReconnectState();
      }
      invalidateReconnectState(tab.reconnect, window.clearTimeout.bind(window));
    }
    if (tab.socket) {
      const socket = tab.socket;
      tab.socket = null;
      socket.close();
    }
    tab.connectionStatus = options.permanent === false ? "disconnected" : "closed";
    if (state.selectedSessionId === sessionId) {
      cancelSessionRealtimeRender();
    }
  }


  function scheduleSessionSocketReconnect(tab) {
    if (!tab || !state.token || !state.sessionTabs.byId.has(tab.id)) {
      return;
    }
    if (!tab.reconnect) {
      tab.reconnect = createReconnectState();
    }
    if (tab.reconnect.intentionalClose || tab.reconnect.timer) {
      return;
    }
    if (globalThis.navigator?.onLine === false) {
      if (!isCreateDraftTab(tab)) tab.connectionStatus = "offline";
      ctx.scheduleSessionTabsRender();
      return;
    }
    const delay = reconnectDelayMs(tab.reconnect.attempt);
    tab.reconnect.attempt += 1;
    tab.connectionStatus = "reconnecting";
    tab.reconnect.timer = window.setTimeout(() => {
      tab.reconnect.timer = 0;
      openSessionSocket(tab.id);
    }, delay);
    ctx.scheduleSessionTabsRender();
  }


  function syncRealtimeTabToProjection(tab) {
    if (state.sessionTabs.activeId !== tab.id) {
      return;
    }
    state.sessionEvents = tab.events;
    state.sessionPlanSnapshot = tab.planSnapshot;
    state.sessionSubagentSnapshot = tab.subagentSnapshot;
    state.sessionTokenUsage = tab.tokenUsage;
    state.sessionOverview = tab.overview;
    state.sessionChanges = tab.changes;
    state.sessionApprovals = tab.approvals;
    state.sessionInputRequests = tab.inputRequests;
  }


  function isSessionCockpitMessage(message) {
    if ([
      "session-user-input",
      "session-status",
      "session-finished",
      "session-plan-updated",
      "session-subagents-updated",
      "session-generated-image",
      "approval-requested",
      "approval-resolved",
      "input-requested",
      "input-resolved",
      "error",
    ].includes(message?.type)) {
      return true;
    }
    if (message?.type !== "session-output") {
      return false;
    }
    return ["item/completed", "turn/diff/updated"].includes(
      String(message.payload?.eventType || ""),
    );
  }


  async function refreshSessionCockpit(tab) {
    if (!tab || !state.token || !state.sessionTabs.byId.has(tab.id)) {
      return;
    }
    tab.overviewRequestGeneration += 1;
    const generation = tab.overviewRequestGeneration;
    try {
      const payload = await ctx.requestJson(
        `/sessions/${encodeURIComponent(tab.id)}/overview`,
      );
      if (
        !state.sessionTabs.byId.has(tab.id)
        || generation !== tab.overviewRequestGeneration
      ) {
        return;
      }
      const viewport = state.sessionTabs.activeId === tab.id
        ? ctx.captureSessionMessageViewport({ preserveVisibleMessageAnchor: true })
        : null;
      tab.overview = payload.overview || tab.overview;
      tab.changes = payload.changes || tab.changes;
      Object.assign(tab.turnFileCounts, payload.turnFileCounts || {});
      Object.assign(tab.turnFileChanges, payload.turnFileChanges || {});
      tab.tokenUsage = normalizeTokenUsage(payload.tokenUsage) || tab.tokenUsage;
      if (state.sessionTabs.activeId === tab.id) {
        syncRealtimeTabToProjection(tab);
        ctx.renderSessionDrawer();
        ctx.renderSessionMessages(viewport);
      }
    } catch (error) {
      if (error?.status === 404) {
        return;
      }
      // 概览刷新失败不影响消息实时流；下一条关键事件会自动重试。
    }
  }


  function scheduleSessionCockpitRefresh(tab) {
    if (!tab || tab.overviewRefreshTimer) {
      return;
    }
    tab.overviewRefreshTimer = window.setTimeout(() => {
      tab.overviewRefreshTimer = 0;
      void refreshSessionCockpit(tab);
    }, 800);
  }


  function applyLatestSessionEventWindow(tab, entries) {
    const bounded = limitLatestSessionEvents(entries);
    tab.events = bounded.events;
    retainAgentTimelineEntries(tab.agentTimeline, tab.events);
    if (!bounded.trimmedOlder) {
      return;
    }
    const firstTimestamp = String(tab.events[0]?.message?.timestamp || "").trim();
    if (firstTimestamp) {
      tab.hasMoreOlderEvents = true;
      tab.nextBefore = firstTimestamp;
    }
  }


  function applySessionSocketMessage(tab, message) {
    if (message.type === "session-subagent-output") {
      ctx.appendSessionAgentDetailLiveEvent(message);
      return;
    }
    if (message.type === "session-timeline") {
      const trimRevision = tab.agentTimeline.trimRevision;
      const timelineUpdate = applyAgentTimelineMessage(tab.agentTimeline, message, { keepOlder: tab.historyMode });
      if (!timelineUpdate.changed) {
        return;
      }
      if (timelineUpdate.created > 0 || trimRevision !== tab.agentTimeline.trimRevision) {
        if (tab.historyMode) {
          // 时间线 reducer 已按 itemId 去重；历史模式只合并，不裁掉当前工作集。
          tab.events = mergeHistorySessionEvents(
            tab.events,
            mergeAgentTimelineEntries(
              stripAgentTimelineEntries(tab.events),
              tab.agentTimeline,
            ),
          ).events;
          retainAgentTimelineEntries(tab.agentTimeline, tab.events);
        } else {
          // 正常模式：重建事件窗口以包含新 item。
          applyLatestSessionEventWindow(
            tab,
            mergeAgentTimelineEntries(
              stripAgentTimelineEntries(tab.events),
              tab.agentTimeline,
            ),
          );
        }
      }
      const nextTimelinePlanSnapshot = sessionPlanSnapshotFromMessage(message);
      if (nextTimelinePlanSnapshot) {
        tab.planSnapshot = nextTimelinePlanSnapshot;
      }
      if (state.sessionTabs.activeId === tab.id) {
        syncRealtimeTabToProjection(tab);
        scheduleSessionRealtimeRender(tab.id, { refreshMessages: true });
      } else {
        ctx.scheduleSessionTabsRender();
      }
      return;
    }
    void ctx.playConsoleEventSound(message);
    const reconciledInput = reconcileOptimisticSessionInput(
      tab.events,
      message,
    );
    if (tab.historyMode) {
      if (reconciledInput.matched) {
        // 乐观消息确认是低频替换，完整归一化可确保临时项不会残留。
        tab.events = mergeHistorySessionEvents([], reconciledInput.entries).events;
      } else {
        // 高频实时事件只检查有界尾窗并原地追加，避免反复扫描完整历史工作集。
        appendHistorySessionEvent(tab.events, { message });
      }
    } else {
      const nextEntries = reconciledInput.matched
        ? reconciledInput.entries
        : mergeSessionEventEntries(tab.events, [{ message }]);
      applyLatestSessionEventWindow(
        tab,
        nextEntries,
      );
    }
    const nextPlanSnapshot = sessionPlanSnapshotFromMessage(message);
    if (nextPlanSnapshot) {
      tab.planSnapshot = nextPlanSnapshot;
    }
    const agentOrigins = (snapshot) => JSON.stringify((snapshot?.agents || []).map((agent) =>
      [agent.id, agent.threadId, agent.parentTurnId, agent.originToolCallId, agent.turnId]));
    const previousAgentOrigins = message.type === "session-subagents-updated" ? agentOrigins(tab.subagentSnapshot) : "";
    // Gateway 下发完整快照；只与现有快照合并，按 revision 防乱序且不扫描整个事件窗口。
    tab.subagentSnapshot = message.type === "session-subagents-updated"
      ? mergeSessionSubagentMessage(tab.subagentSnapshot, message)
      : sessionSubagentSnapshotFromEvents(tab.events);
    tab.tokenUsage = mergeTokenUsage(tab.tokenUsage, tokenUsageFromMessage(message));
    if (message.payload?.session) {
      tab.session = reconcileConsoleSessionSnapshot(tab.session, message.payload.session);
      ctx.projectConsoleSessionPages();
    }
    if (message.type === "approval-requested" && message.payload?.approval) {
      tab.approvals = [message.payload.approval, ...tab.approvals.filter((item) => item.id !== message.payload.approval.id)];
    }
    if (message.type === "approval-resolved" && message.payload?.approval) {
      tab.approvals = tab.approvals.map((item) => item.id === message.payload.approval.id ? message.payload.approval : item);
    }
    if (message.type === "input-requested" && message.payload?.request) {
      tab.inputRequests = [message.payload.request, ...tab.inputRequests.filter((item) => item.id !== message.payload.request.id)];
    }
    if (message.type === "input-resolved" && message.payload?.request) {
      tab.inputRequests = [message.payload.request, ...tab.inputRequests.filter((item) => item.id !== message.payload.request.id)];
    }
    if (isSessionCockpitMessage(message)) {
      scheduleSessionCockpitRefresh(tab);
    }
    if (state.sessionTabs.activeId === tab.id) {
      syncRealtimeTabToProjection(tab);
      scheduleSessionRealtimeRender(tab.id, {
        refreshList: Boolean(message.payload?.session),
        // 只有任务身份/锚点变化才重新分段，纯进度更新仍只刷新卡片。
        refreshMessages: message.type !== "session-subagents-updated"
          || previousAgentOrigins !== agentOrigins(tab.subagentSnapshot),
      });
    } else {
      if (["session-finished", "approval-requested", "input-requested", "error"].includes(message.type)) {
        tab.unreadCount = Math.min(99, tab.unreadCount + 1);
      }
      ctx.scheduleSessionTabsRender();
    }
  }


  function openSessionSocket(sessionId) {
    if (sessionId === CREATE_DRAFT_TAB_ID) return;
    const tab = state.sessionTabs.byId.get(sessionId);
    if (!tab || !tab.loaded || !state.token) {
      return;
    }
    if (tab.socket?.readyState === WebSocket.OPEN || tab.socket?.readyState === WebSocket.CONNECTING) {
      return;
    }
    if (globalThis.navigator?.onLine === false) {
      if (!isCreateDraftTab(tab)) tab.connectionStatus = "offline";
      return;
    }
    if (!tab.reconnect) {
      tab.reconnect = createReconnectState();
    }
    const reconnecting = tab.reconnect.attempt > 0 || tab.connectionStatus === "reconnecting";
    const generation = beginConnectionGeneration(tab.reconnect);
    const params = new URLSearchParams({
      sessionId,
      token: state.token,
      clientType: "console",
      clientInstanceId: state.consoleClientInstanceId,
      viewId: state.consoleViewId,
    });
    const socket = ctx.consoleE2eeTransport.createWebSocket(buildConsoleWebSocketUrl(
      `/ws?${params.toString()}`,
      window.location,
      CONSOLE_BASE_PATH,
    ));
    socket.sessionId = sessionId;
    tab.socket = socket;
    tab.connectionStatus = "connecting";
    socket.addEventListener("open", () => {
      if (tab.socket !== socket || !isCurrentConnectionGeneration(tab.reconnect, generation)) {
        return;
      }
      resetReconnectState(tab.reconnect);
      tab.connectionStatus = "connected";
      ctx.scheduleSessionTabsRender();
      if (reconnecting && tab.loaded) {
        void state.sessionReconcileQueue.add(() => ctx.loadSessionTabData(tab.id, { silent: true }));
      }
    });
    socket.addEventListener("message", (event) => {
      if (tab.socket !== socket || !isCurrentConnectionGeneration(tab.reconnect, generation)) {
        return;
      }
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.sessionId !== sessionId) {
        return;
      }
      if (message.type === "gateway-ready" || message.type === "pong") {
        return;
      }
      applySessionSocketMessage(tab, message);
      if (shouldRefreshSelectedSessionSnapshot(message)) {
        scheduleSessionRefresh(sessionId);
      }
    });
    socket.addEventListener("close", () => {
      if (tab.socket !== socket || !isCurrentConnectionGeneration(tab.reconnect, generation)) {
        return;
      }
      tab.socket = null;
      tab.connectionStatus = "disconnected";
      scheduleSessionSocketReconnect(tab);
    });
    socket.addEventListener("error", () => {
      socket.close();
    });
  }


  function shouldRefreshSelectedSessionSnapshot(message) {
    if (message.type === "session-finished" || message.type === "error") {
      return true;
    }
    if (message.type === "session-status") {
      const status = message.payload?.status;
      return status === "completed" || status === "failed" || status === "cancelled";
    }
    return false;
  }


  function scheduleSessionRefresh(sessionId) {
    const tab = state.sessionTabs.byId.get(sessionId);
    if (!tab) {
      return;
    }
    window.clearTimeout(tab.refreshTimer);
    tab.refreshTimer = window.setTimeout(() => {
      tab.refreshTimer = 0;
      void state.sessionReconcileQueue.add(() => ctx.loadSessionTabData(sessionId, { silent: true }));
    }, 600);
  }
  Object.assign(ctx, {
    cancelSessionRealtimeRender,
    renderSessionRealtimeUpdate,
    scheduleSessionRealtimeRender,
    closeSessionSocket,
    scheduleSessionSocketReconnect,
    syncRealtimeTabToProjection,
    isSessionCockpitMessage,
    refreshSessionCockpit,
    scheduleSessionCockpitRefresh,
    applyLatestSessionEventWindow,
    applySessionSocketMessage,
    openSessionSocket,
    shouldRefreshSelectedSessionSnapshot,
    scheduleSessionRefresh,
  });
}
