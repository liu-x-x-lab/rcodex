/**
 * 分页会话列表加载、会话切换与历史/时间线按页加载。
 */
export function registerConsoleSessionLoader(ctx) {
  const {
    AGENT_TIMELINE_FETCH_LIMIT,
    CREATE_DRAFT_TAB_ID,
    SESSION_EVENT_FETCH_LIMIT,
    SESSION_HISTORY_AUTO_CHAIN_PAGE_LIMIT,
    SESSION_HISTORY_SCROLL_COOLDOWN_MS,
    SESSION_HISTORY_TOP_THRESHOLD_PX,
    SESSION_OLDER_EVENT_FETCH_LIMIT,
    SESSION_PAGE_RECONCILE_DELAY_MS,
    applyConsoleSessionPage,
    beginConsoleSessionPageRequest,
    beginSessionDetailRequest,
    consoleSessionPageUrl,
    createConsoleSessionListLoader,
    elements,
    failConsoleSessionPage,
    isCreateDraftTab,
    isCurrentSessionDetailRequest,
    mergeAgentTimelineEntries,
    mergeHistorySessionEvents,
    mergeLatestAgentTimelinePage,
    mergeLatestSessionEvents,
    mergeOlderSessionEvents,
    mergeSessionSnapshotWithOptimisticInputs,
    normalizeTokenUsage,
    olderSessionPageState,
    openSessionTab,
    prependAgentTimelinePage,
    projectConsolePaginatedSessions,
    reconcileConsoleSessionSnapshot,
    resetAgentTimelinePage,
    retainAgentTimelineEntries,
    sessionPlanSnapshotFromEvents,
    sessionSubagentSnapshotFromEvents,
    shouldContinueSessionHistoryBatch,
    state,
    stripAgentTimelineEntries,
    t,
    tokenUsageFromEvents,
  } = ctx;

  function consoleSessionTabSnapshots() {
    return state.sessionTabs.order
      .map((sessionId) => state.sessionTabs.byId.get(sessionId)?.session)
      .filter(Boolean);
  }


  function projectConsoleSessionPages() {
    // 首批分页无法证明历史标签已删除，保留所有打开标签的轻量元信息。
    state.sessions = projectConsolePaginatedSessions(
      state.sessionPagination,
      consoleSessionTabSnapshots(),
    );
    return state.sessions;
  }


  const loadAllConsoleSessionPages = createConsoleSessionListLoader({
    pagination: state.sessionPagination,
    loadPage: loadConsoleSessionPage,
    isEnabled: () => Boolean(state.token),
    onError: (visibility) => {
      const error = new Error(t("会话分页响应无效"));
      state.sessionPagination[visibility].error = error.message;
      ctx.renderSessionList();
      return { error };
    },
  });


  async function loadConsoleSessionPage(visibility, options = {}) {
    const request = beginConsoleSessionPageRequest(
      state.sessionPagination,
      visibility,
      options,
    );
    if (!request) {
      return { skipped: true };
    }
    if (!state.sessionPagination[visibility].refresh) ctx.renderSessionList();
    try {
      const payload = await ctx.requestJson(consoleSessionPageUrl(request));
      if (!Array.isArray(payload?.items)) {
        throw new Error(t("会话分页响应无效"));
      }
      const applied = applyConsoleSessionPage(
        state.sessionPagination,
        request,
        payload,
      );
      if (applied && !state.sessionPagination[visibility].refresh) {
        projectConsoleSessionPages();
        ctx.renderSessionList();
      }
      return { applied, payload };
    } catch (error) {
      const applied = failConsoleSessionPage(
        state.sessionPagination,
        request,
        error,
      );
      if (applied) {
        projectConsoleSessionPages();
        ctx.renderSessionList();
      }
      return { applied, error: applied ? error : null, stale: !applied };
    }
  }


  function synchronizeConsoleSessionTabs() {
    const sessionsById = new Map(state.sessions.map((session) => [session.id, session]));
    for (const sessionId of state.sessionTabs.order) {
      const session = sessionsById.get(sessionId);
      const tab = state.sessionTabs.byId.get(sessionId);
      if (session && tab) {
        tab.session = reconcileConsoleSessionSnapshot(tab.session, session);
      }
    }
  }


  function scheduleSessionPageReconcile() {
    // revision 跳号和未知实体共用一个防抖刷新，避免连续增量触发重复首批请求。
    window.clearTimeout(state.sessionReconcileTimer);
    state.sessionReconcileTimer = window.setTimeout(() => {
      state.sessionReconcileTimer = 0;
      if (state.sessionLoading) {
        scheduleSessionPageReconcile();
        return;
      }
      void loadSessions({ listOnly: true, skipAutoSelect: true });
    }, SESSION_PAGE_RECONCILE_DELAY_MS);
  }


  async function loadSessions(options = {}) {
    if (!state.token) {
      return;
    }
    const loadId = state.sessionListLoadId + 1;
    state.sessionListLoadId = loadId;
    state.sessionLoading = true;
    try {
      const pageResults = await Promise.all([
        loadAllConsoleSessionPages("active", { reset: true }),
        loadAllConsoleSessionPages("hidden", { reset: true }),
      ]);
      if (state.sessionListLoadId !== loadId) return;
      const failed = pageResults.find((result) => result?.error);
      if (failed?.error) {
        ctx.showSessionNotice(
          failed.error instanceof Error ? failed.error.message : t("会话加载失败"),
          "risk",
        );
      }
      projectConsoleSessionPages();
      synchronizeConsoleSessionTabs();
      const activeTab = ctx.activeSessionTab();
      if (activeTab) {
        if (state.selectedSessionId !== activeTab.id) {
          ctx.restoreSessionTab(activeTab);
        }
        ctx.persistSessionTabs();
      }
      ctx.renderSessionList();
      if (state.selectedSessionId && (!options.listOnly || !activeTab?.loaded)) {
        await loadSelectedSession({ silent: true });
      } else {
        ctx.renderSessionWorkbench();
      }
      ctx.showSessionNotice.controller?.dismissByTag?.("network-error");
      for (const sessionId of state.sessionTabs.order) {
        const tab = state.sessionTabs.byId.get(sessionId);
        if (!tab || isCreateDraftTab(tab) || tab.id === state.selectedSessionId) {
          continue;
        }
        // 恢复标签只保留元信息；用户首次选中才加载历史，避免随标签数批量请求。
        if (tab.loaded) ctx.openSessionSocket(tab.id);
      }
    } catch (error) {
      ctx.showSessionNotice(error instanceof Error ? t(error.message) : t("会话加载失败"), "risk", {
        isNetworkError: Boolean(error?.isNetworkError),
        silent: Boolean(options.listOnly || options.silent),
        ...(error?.isNetworkError ? { tag: "network-error", durationMs: 6_000 } : {}),
      });
    } finally {
      if (state.sessionListLoadId === loadId) {
        state.sessionLoading = false;
      }
    }
  }


  async function selectSession(sessionId, options = {}) {
    if (sessionId === CREATE_DRAFT_TAB_ID) { ctx.openSessionCreatePanel(); return; }
    if (state.selectedSessionId === sessionId) {
      if (ctx.isCompactSessionViewport() && state.sessionListCompactOpen) {
        state.sessionListCompactOpen = false;
        ctx.renderSessionWorkbench();
      }
      return;
    }
    const session = options.session || state.sessions.find((item) => item.id === sessionId);
    if (!session || (session.hiddenAt && !options.allowHidden)) {
      return;
    }
    if (ctx.isCompactSessionViewport()) {
      state.sessionListCompactOpen = false;
    }
    ctx.closeSessionAgentDetail({ restoreFocus: false });
    ctx.captureActiveSessionTab();
    const opened = openSessionTab(state.sessionTabs, session, Date.now(), options);
    if (!opened.ok) {
      return;
    }
    if (opened.evictedTab) {
      ctx.disposeSessionTab(opened.evictedTab);
    }
    projectConsoleSessionPages();
    ctx.restoreSessionTab(opened.tab);
    ctx.persistSessionTabs();
    // 已加载的标签在首次渲染时就定位到离开时的阅读位置（贴底或可视消息锚点），
    // 不再先按当前滚动位置渲染、下一帧再跳回，避免切换标签时列表闪跳。
    const entryViewport = opened.tab.loaded ? ctx.sessionMessageScrollController.entryViewport() : undefined;
    ctx.renderSessionWorkbench({ messageViewport: entryViewport });
    ctx.renderSessionList();
    if (opened.tab.loaded) {
      ctx.openSessionSocket(sessionId);
      requestAnimationFrame(() => ctx.resizeSessionPromptInput());
    } else {
      // 分支已创建后先完成导航，历史页单独加载，避免网络慢时一直锁住分支按钮。
      if (options.backgroundLoad) void loadSelectedSession();
      else await loadSelectedSession();
    }
  }


  async function loadSelectedSession(options = {}) {
    const sessionId = state.selectedSessionId;
    if (!sessionId) {
      ctx.renderSessionWorkbench();
      return;
    }
    const requestId = beginSessionDetailRequest(state);
    const scrollRequest = ctx.captureSessionMessageViewport();
    try {
      await loadSessionTabData(sessionId, options);
      if (!isCurrentSessionDetailRequest(state, sessionId, requestId)) {
        return;
      }
      if (!options.silent) {
        ctx.scrollSessionMessagesToBottom(scrollRequest);
      }
      ctx.showSessionNotice.controller?.dismissByTag?.("network-error");
    } catch (error) {
      if (!isCurrentSessionDetailRequest(state, sessionId, requestId)) {
        return;
      }
      ctx.showSessionNotice(error instanceof Error ? t(error.message) : t("会话详情加载失败"), "risk", {
        isNetworkError: Boolean(error?.isNetworkError),
        silent: Boolean(options.silent),
        ...(error?.isNetworkError ? { tag: "network-error", durationMs: 6_000 } : {}),
      });
    }
  }


  async function loadOlderSessionEvents() {
    const tab = ctx.activeSessionTab();
    if (
      !tab?.loaded
      || tab.id !== state.selectedSessionId
      || tab.loadingOlderEvents
      || !tab.hasMoreOlderEvents
      || !ctx.hasOlderSessionCursor(tab)
    ) {
      return;
    }
    tab.loadingOlderEvents = true;
    tab.olderEventsError = "";
    ctx.projectSessionTabRefreshState(tab);
    ctx.renderSessionHistoryControl();
    try {
      for (
        let loadedPages = 0;
        loadedPages < SESSION_HISTORY_AUTO_CHAIN_PAGE_LIMIT;
        loadedPages += 1
      ) {
        const legacyCursor = String(tab.nextBefore || "").trim();
        const timelineCursor = tab.agentTimeline?.hasMore
          ? String(tab.agentTimeline.nextCursor || "").trim()
          : "";
        if (!legacyCursor && !timelineCursor) {
          break;
        }

        // 每页请求返回后才读取当前滚动位置，避免请求期间的用户滚动被旧快照覆盖。
        const [legacyPayload, timelinePage] = await Promise.all([
          legacyCursor
            ? ctx.requestJson(
                `/sessions/${encodeURIComponent(tab.id)}/events?before=${encodeURIComponent(legacyCursor)}&limit=${SESSION_OLDER_EVENT_FETCH_LIMIT}`,
              )
            : Promise.resolve(null),
          timelineCursor
            ? requestAgentTimelinePage(tab.id, timelineCursor)
            : Promise.resolve(null),
        ]);
        if (!state.sessionTabs.byId.has(tab.id)) {
          return;
        }
        const currentLegacyEvents = stripAgentTimelineEntries(tab.events);
        const mergedLegacy = legacyPayload
          ? mergeOlderSessionEvents(
              currentLegacyEvents,
              stripAgentTimelineEntries(legacyPayload.events || []),
            )
          : { events: currentLegacyEvents, trimmedLatest: false };
        const pageState = legacyPayload
          ? olderSessionPageState(legacyCursor, legacyPayload)
          : { hasMore: false, nextBefore: "" };
        Object.assign(
          tab.turnFileCounts,
          legacyPayload?.turnFileCounts || {},
        );
        Object.assign(
          tab.turnFileChanges,
          legacyPayload?.turnFileChanges || {},
        );
        if (timelinePage) {
          prependAgentTimelinePage(
            tab.agentTimeline,
            timelinePage,
            { preserveCurrentWindow: true },
          );
          Object.assign(tab.turnFileCounts, timelinePage.turnFileCounts || {});
          Object.assign(tab.turnFileChanges, timelinePage.turnFileChanges || {});
        }
        const combined = mergeAgentTimelineEntries(mergedLegacy.events, tab.agentTimeline);
        tab.events = mergeOlderSessionEvents([], combined).events;
        retainAgentTimelineEntries(tab.agentTimeline, tab.events);
        tab.hasMoreOlderEvents = pageState.hasMore || tab.agentTimeline.hasMore;
        tab.nextBefore = pageState.nextBefore;
        tab.historyMode = tab.historyMode
          || Boolean(legacyPayload?.events?.length)
          || Boolean(timelinePage?.items?.length);
        tab.trimmedLatestEvents = false;

        const active = state.sessionTabs.activeId === tab.id;
        if (active) {
          // 批次内始终保留同一个 loading 控件，前后高度一致，滚动补偿只包含新增历史。
          ctx.projectSessionTabRefreshState(tab);
          ctx.renderSessionHistoryControl();
          const viewport = ctx.captureSessionMessageViewport({ preservePrependAnchor: true });
          ctx.renderSessionMessages(viewport);
          // 冷却：历史补偿产生的程序性滚动不能触发顶部再次加载。
          tab._olderEventsCooldown = Date.now();
        }

        const shouldContinue = shouldContinueSessionHistoryBatch({
          loadedPages: loadedPages + 1,
          hasMore: tab.hasMoreOlderEvents,
          hasCursor: ctx.hasOlderSessionCursor(tab),
          scrollTop: elements.sessionMessages?.scrollTop || 0,
          active,
        });
        if (!shouldContinue) {
          break;
        }
        // 让当前页的 DOM 和 spinner 至少完成一帧，再开始下一页网络请求。
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
      }
    } catch (error) {
      tab.olderEventsError = error instanceof Error ? error.message : t("加载更早内容失败");
      if (error?.code === "session_timeline_cursor_invalid") {
        tab.historyMode = true;
      }
    } finally {
      tab.loadingOlderEvents = false;
      if (state.sessionTabs.activeId === tab.id) {
        ctx.projectSessionTabRefreshState(tab);
        ctx.renderSessionHistoryControl();
      }
    }
  }


  function handleSessionHistoryButton() {
    void loadOlderSessionEvents();
  }


  function handleSessionMessagesScroll() {
    const tab = ctx.activeSessionTab();
    ctx.sessionMessageScrollController.observeScroll();
    const currentScrollTop = elements.sessionMessages.scrollTop;
    if (tab?.id === state.selectedSessionId) {
      tab.scrollTop = currentScrollTop;
      tab.scrollHeight = elements.sessionMessages.scrollHeight;
    }
    if (
      currentScrollTop <= SESSION_HISTORY_TOP_THRESHOLD_PX
      && tab?.hasMoreOlderEvents
      && !tab.loadingOlderEvents
      && Date.now() - (tab?._olderEventsCooldown || 0) > SESSION_HISTORY_SCROLL_COOLDOWN_MS
    ) {
      void loadOlderSessionEvents();
    }
  }


  async function requestAgentTimelinePage(sessionId, cursor = "") {
    const params = new URLSearchParams({
      limit: String(AGENT_TIMELINE_FETCH_LIMIT),
    });
    if (cursor) {
      if (/^before:\d+$/.test(cursor)) params.set("beforeSequence", cursor.slice(7));
      else params.set("cursor", cursor);
    }
    return ctx.requestJson(
      `/sessions/${encodeURIComponent(sessionId)}/timeline?${params.toString()}`,
    );
  }


  async function loadSessionTabData(sessionId, options = {}) {
    const tab = state.sessionTabs.byId.get(sessionId);
    if (isCreateDraftTab(tab)) return;
    if (!tab || tab.loading) {
      return;
    }
    const restoringInitialSession = state.sessionInitialRestorePending
      && state.sessionTabs.activeId === sessionId;
    tab.loading = true;
    tab.requestGeneration += 1;
    const requestGeneration = tab.requestGeneration;
    try {
      const encoded = encodeURIComponent(sessionId);
      const [workbench, timelinePage] = await Promise.all([
        ctx.requestJson(`/sessions/${encoded}/workbench?limit=${SESSION_EVENT_FETCH_LIMIT}`),
        requestAgentTimelinePage(sessionId),
      ]);
      if (!state.sessionTabs.byId.has(sessionId) || tab.requestGeneration !== requestGeneration) {
        return;
      }
      // 查询期间用户可能继续阅读；只在响应完成、改变 DOM 前捕获当前阅读锚点。
      const messageViewport = state.sessionTabs.activeId === sessionId
        ? ctx.captureSessionMessageViewport()
        : null;
      if (workbench.session) {
        tab.session = reconcileConsoleSessionSnapshot(tab.session, workbench.session);
      }
      const initializeEvents = !tab.loaded;
      if (initializeEvents) {
        tab.turnFileCounts = Object.create(null);
        tab.turnFileChanges = Object.create(null);
      }
      Object.assign(
        tab.turnFileCounts,
        workbench.events?.turnFileCounts || {},
      );
      Object.assign(
        tab.turnFileChanges,
        workbench.events?.turnFileChanges || {},
      );
      if (timelinePage) {
        if (initializeEvents || !tab.agentTimeline.loaded) {
          resetAgentTimelinePage(tab.agentTimeline, timelinePage);
        } else {
          mergeLatestAgentTimelinePage(tab.agentTimeline, timelinePage, { keepOlder: tab.historyMode });
        }
        Object.assign(tab.turnFileCounts, timelinePage.turnFileCounts || {});
        Object.assign(tab.turnFileChanges, timelinePage.turnFileChanges || {});
      }
      const latestLegacyEvents = mergeSessionSnapshotWithOptimisticInputs(
        timelinePage ? stripAgentTimelineEntries(tab.events) : tab.events,
        timelinePage
          ? stripAgentTimelineEntries(workbench.events?.events || [])
          : (workbench.events?.events || []),
      );
      const latestEvents = timelinePage
        ? mergeAgentTimelineEntries(latestLegacyEvents, tab.agentTimeline)
        : latestLegacyEvents;
      if (initializeEvents) {
        const pageState = olderSessionPageState("", workbench.events || {});
        tab.events = latestEvents;
        tab.hasMoreOlderEvents = pageState.hasMore || tab.agentTimeline.hasMore;
        tab.nextBefore = pageState.nextBefore;
        tab.loadingOlderEvents = false;
        tab.olderEventsError = "";
        tab.trimmedLatestEvents = false;
        tab.historyMode = false;
      } else {
        if (tab.historyMode) {
          // 历史模式保留已加载工作集，同时合并后台快照中的新增和更新。
          // 回到底部只恢复跟随，不释放已加载历史；关闭或淘汰 Tab 后由 GC 回收。
          tab.events = mergeHistorySessionEvents(tab.events, latestEvents).events;
        } else {
          // 正常实时窗口必须保留最新一侧，避免窗口满载时裁掉终态回答。
          const merged = mergeLatestSessionEvents(tab.events, latestEvents);
          tab.events = merged.events;
          if (merged.trimmedOlder) {
            const firstTimestamp = String(tab.events[0]?.message?.timestamp || "").trim();
            if (firstTimestamp) {
              tab.hasMoreOlderEvents = true;
              tab.nextBefore = firstTimestamp;
            }
          }
        }
      }
      retainAgentTimelineEntries(tab.agentTimeline, tab.events);
      tab.hasMoreOlderEvents = Boolean(String(tab.nextBefore || "").trim())
        || Boolean(
          tab.agentTimeline?.hasMore
          && String(tab.agentTimeline.nextCursor || "").trim(),
        );
      tab.planSnapshot = sessionPlanSnapshotFromEvents(tab.events);
      tab.subagentSnapshot = sessionSubagentSnapshotFromEvents(tab.events);
      tab.tokenUsage = normalizeTokenUsage(workbench.tokenUsage) || tokenUsageFromEvents(tab.events);
      tab.summary = workbench.summary || null;
      tab.overview = workbench.overview || null;
      tab.changes = workbench.changes || null;
      tab.approvals = workbench.approvals || [];
      tab.inputRequests = workbench.inputRequests || [];
      tab.loaded = true;
      projectConsoleSessionPages();
      if (state.sessionTabs.activeId === sessionId) {
        ctx.projectSessionTabRefreshState(tab);
        ctx.renderSessionWorkbench({ messageViewport });
        if (tab.filePaneOpen) {
          await ctx.loadSessionFiles(tab.filePath || "");
        }
      } else {
        ctx.scheduleSessionTabsRender();
      }
      ctx.openSessionSocket(sessionId);
      ctx.showSessionNotice.controller?.dismissByTag?.("network-error");
    } catch (error) {
      if (error?.status === 404) {
        ctx.closeConsoleSessionTab(sessionId);
        return;
      }
      tab.connectionStatus = "error";
      if (state.sessionTabs.activeId === sessionId) {
        ctx.showSessionNotice(error instanceof Error ? t(error.message) : t("会话详情加载失败"), "risk", {
          isNetworkError: Boolean(error?.isNetworkError),
          silent: Boolean(options.silent),
          ...(error?.isNetworkError ? { tag: "network-error", durationMs: 6_000 } : {}),
        });
      }
    } finally {
      tab.loading = false;
      if (restoringInitialSession) {
        await ctx.settleSessionInitialRestore(sessionId, tab);
      } else {
        ctx.renderSessionInitialRestoreState();
      }
    }
  }
  Object.assign(ctx, {
    consoleSessionTabSnapshots,
    projectConsoleSessionPages,
    loadAllConsoleSessionPages,
    loadConsoleSessionPage,
    synchronizeConsoleSessionTabs,
    scheduleSessionPageReconcile,
    loadSessions,
    selectSession,
    loadSelectedSession,
    loadOlderSessionEvents,
    handleSessionHistoryButton,
    handleSessionMessagesScroll,
    requestAgentTimelinePage,
    loadSessionTabData,
  });
}
