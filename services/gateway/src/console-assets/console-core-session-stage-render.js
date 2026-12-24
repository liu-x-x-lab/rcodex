/**
 * 会话处理过程阶段卡片、消息行协调渲染与事件行渲染。
 */
export function registerConsoleSessionStageRender(ctx) {
  const {
    adoptUnchangedMarkdownBlocks,
    appendPermissionDeniedNotice,
    appendSessionMessageContext,
    applyFileChangeSummaries,
    canBranchConsoleSession,
    clearNode,
    collectTurnSpeeds,
    compactEventText,
    consoleBranchMessageTargets,
    el,
    elements,
    emptyState,
    formatSessionStageElapsed,
    getConsoleLocale,
    localizeSessionEventDetailBody,
    localizeSessionEventSummary,
    messageTimestamp,
    renderScheduleDraftCard,
    renderScheduleRunResultCard,
    renderToolDiff,
    sessionConversationEntries,
    sessionEventIconPaths,
    sessionEventStatus,
    sessionEventTone,
    sessionMessageCategory,
    sessionMessageViews,
    state,
    summarizeSessionStageTitle,
    t,
    tf,
  } = ctx;

  function appendSessionMessageMetaLabel(meta, view) {
    const timestamp = messageTimestamp(view);
    if (view.streaming) {
      meta.append(el("span", "session-streaming-label", t("生成中")));
      if (timestamp) {
        meta.append(el("span", "", `· ${timestamp}`));
      }
      return;
    }
    // 用户与助手气泡本身已有左右对齐和样式区分，底栏不再重复输出“用户 / 助手”角色词。
    const metaPrefix = view.kind === "assistant" || view.kind === "user" ? "" : t(view.label);
    meta.append(el("span", "", [metaPrefix, timestamp].filter(Boolean).join(" · ")));
  }

  function renderSessionStageAssistant(view, options = {}) {
    const container = el("div", `session-stage-assistant${view.streaming ? " is-streaming" : ""}`);
    const bubble = el("div", "session-message-bubble");
    if (view.markdown) {
      ctx.agentContentViewController.appendAssistantContent(bubble, view);
    } else {
      bubble.textContent = view.text || "";
    }
    ctx.appendSessionMemoryCitation(bubble, view);
    const meta = el("div", "session-message-meta");
    appendSessionMessageMetaLabel(meta, view);
    meta.append(ctx.renderSessionMessageActions(view, options));
    if (Number.isInteger(view.turnFileCount)) {
      meta.append(el("span", "session-turn-file-count", tf("本轮修改 {count} 个文件", { count: view.turnFileCount })));
    }
    container.append(bubble, meta);
    ctx.appendSessionTurnFileList(container, view);
    return container;
  }


  // 阶段原地更新时同步顶部助手气泡：阶段内的说明文字也会流式增长，不能停留在首次渲染的内容。
  function syncSessionStageAssistant(stage, previousAssistant, nextAssistant, options = {}) {
    if (ctx.sessionMessageViewsEqual(previousAssistant, nextAssistant) || (!previousAssistant && !nextAssistant)) {
      return;
    }
    const current = Array.from(stage.children).find((child) => child.classList?.contains("session-stage-assistant")) || null;
    if (!nextAssistant) {
      current?.remove();
      return;
    }
    const replacement = renderSessionStageAssistant(nextAssistant, options);
    if (current) {
      adoptUnchangedMarkdownBlocks(current, replacement);
      current.replaceWith(replacement);
    } else {
      stage.prepend(replacement);
    }
  }


  function renderSessionStageEvents(view, container, options = {}) {
    // 实时耗时、文件摘要和新事件都会刷新阶段；保留未变化记录，避免清空
    // 已展开的长输出时滚动高度先收缩再恢复，并保留异步内容面板的 DOM。
    reconcileSessionMessageRows(container, view.events, {
      ...options,
      messageKeyPrefix: view.id,
    });
  }


  function sessionStageStatusLabel(status) {
    if (status === "failed") {
      return t("失败");
    }
    if (status === "cancelled") {
      return t("已取消");
    }
    return "";
  }


  function createSessionPlanIcon(className = "") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.className.baseVal = className;
    for (const d of ["M9 6h11", "M9 12h11", "M9 18h11", "M4 6h.01", "M4 12h.01", "M4 18h.01"]) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  }


  function renderSessionPlanCard(view) {
    const steps = Array.isArray(view.steps) ? view.steps : [];
    const totalCount = Math.max(1, Number(view.totalCount || steps.length));
    const completedCount = Math.min(totalCount, Math.max(0, Number(view.completedCount || 0)));
    const percentage = Math.round((completedCount / totalCount) * 100);
    const completed = Boolean(view.isCompleted || completedCount >= totalCount);
    const card = el("section", `session-plan-card${completed ? " is-completed" : ""}`);
    const toggle = el("button", "session-plan-card-toggle");
    toggle.type = "button";
    const key = view.id || `plan-${view.turnId || view.timestamp || "session"}`;
    let expanded = !state.collapsedSessionEventIds.has(key);
    toggle.setAttribute("aria-expanded", expanded ? "true" : "false");

    const activeText = view.activeStep?.step || steps[0]?.step || "";
    const summaryText = completed
      ? (view.explanation || t("已完成"))
      : (activeText || view.explanation || "");
    const summary = el("span", "session-plan-card-summary", summaryText);
    if (summaryText) summary.title = summaryText;
    const count = el("span", "session-plan-card-count", `${completedCount} / ${totalCount}`);
    toggle.append(
      createSessionPlanIcon("session-plan-card-icon"),
      el("span", "session-plan-card-title", t("执行计划")),
      summary,
      count,
      ctx.createSessionChevronIcon("session-plan-card-chevron"),
    );

    const progress = el("div", "session-plan-card-progress");
    progress.setAttribute("aria-hidden", "true");
    const bar = el("div", "session-plan-card-progress-bar");
    bar.style.width = `${percentage}%`;
    progress.append(bar);

    const body = el("div", "session-plan-card-body");
    body.hidden = !expanded;
    if (view.explanation) {
      body.append(el("p", "session-plan-card-explanation", view.explanation));
    }
    const list = el("div", "session-plan-steps");
    list.setAttribute("role", "list");
    for (const step of steps) {
      list.append(ctx.renderSessionPlanStep(step));
    }
    body.append(list);

    toggle.addEventListener("click", () => {
      expanded = !expanded;
      toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
      body.hidden = !expanded;
      if (expanded) {
        state.collapsedSessionEventIds.delete(key);
        state.expandedSessionEventIds.add(key);
      } else {
        state.expandedSessionEventIds.delete(key);
        state.collapsedSessionEventIds.add(key);
      }
    });

    card.append(toggle, progress, body);
    return card;
  }


  function renderSessionStageView(view, options = {}) {
    const stage = el("div", `session-stage${view.isCurrent ? " is-current" : ""}`);
    if (view.assistant) {
      stage.append(renderSessionStageAssistant(view.assistant, options));
    }

    const process = el("section", "session-stage-process");
    const expandedByPreference = state.expandedSessionStageIds.has(view.id);
    const collapsedByPreference = state.collapsedSessionStageIds.has(view.id);
    let expanded = expandedByPreference || (view.isCurrent && !collapsedByPreference);
    const toggle = el("button", "session-stage-toggle");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    const processIcon = ctx.createSessionProcessIcon("session-stage-process-icon");
    const chevron = ctx.createSessionChevronIcon("session-stage-chevron");
    // 对齐 App 端执行过程单行标题：动作汇总 · 项数 · [状态] · 耗时，不再附加过程正文预览。
    const heading = el("span", "session-stage-heading");
    const title = el(
      "span",
      "session-stage-title",
      summarizeSessionStageTitle(view.events, sessionMessageCategory),
    );
    const sep = el("span", "session-stage-sep", "·");
    sep.setAttribute("aria-hidden", "true");
    const meta = el("span", "session-stage-meta");
    const elapsed = formatSessionStageElapsed(view.elapsedMs);
    const status = sessionStageStatusLabel(view.status);
    meta.dataset.stageStatus = status;
    meta.dataset.stageItemCount = tf("{count} 项", { count: view.events.length });
    if (
      view.isCurrent
      && Number.isFinite(view.startedAtMs)
      && Number.isFinite(view.elapsedMs)
    ) {
      meta.dataset.stageStartedAtMs = String(view.startedAtMs);
    }
    meta.textContent = [meta.dataset.stageItemCount, status, elapsed].filter(Boolean).join(" · ");
    heading.append(title, sep, meta);
    toggle.append(processIcon, heading, chevron);

    const events = el("div", "session-stage-events");
    events.hidden = !expanded;
    if (expanded) {
      renderSessionStageEvents(view, events, options);
    }
    toggle.addEventListener("click", () => {
      expanded = !expanded;
      toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
      events.hidden = !expanded;
      if (expanded) {
        state.expandedSessionStageIds.add(view.id);
        state.collapsedSessionStageIds.delete(view.id);
        renderSessionStageEvents(view, events, options);
      } else {
        state.expandedSessionStageIds.delete(view.id);
        state.collapsedSessionStageIds.add(view.id);
        clearNode(events);
      }
    });
    process.append(toggle, events);
    stage.append(process);
    if (view.turnFileChanges) {
      ctx.appendSessionTurnFileList(stage, view);
    } else if (Number.isInteger(view.turnFileCount)) {
      stage.append(el("span", "session-turn-file-count", tf("本轮修改 {count} 个文件", { count: view.turnFileCount })));
    }
    return stage;
  }


  function createSessionMessageRow(view, key, options = {}) {
    const row = el("article", `session-message ${view.kind}${view.streaming ? " is-streaming" : ""}`);
    row.dataset.messageId = key;
    row.rcodexMessageView = view;
    if (view.kind === "input-request") {
      row.append(ctx.renderInputRequest(view.request));
      return row;
    }
    if (view.kind === "plan") {
      row.append(renderSessionPlanCard(view));
      return row;
    }
    if (view.kind === "stage") {
      row.append(renderSessionStageView(view, options));
      return row;
    }
    if (view.kind === "event") {
      row.append(renderSessionEventView(view));
      return row;
    }
    if (view.kind === "generated-image") {
      const meta = el("div", "session-message-meta");
      meta.append(el("span", "", `${t(view.label || "图片")} · ${messageTimestamp(view)}`));
      row.append(ctx.generatedImageController.render(view), meta);
      return row;
    }
    if (view.kind === "schedule-draft") {
      row.append(renderScheduleDraftCard({
        view,
        runner: ctx.scheduleDraftActionRunner,
        requestJson: (...args) => ctx.requestJson(...args),
        notify: (...args) => ctx.showSessionNotice(...args),
        openSchedules: () => ctx.applyView("automation"),
        openSession: async (sessionId) => {
          await ctx.loadSessions({ listOnly: true, skipAutoSelect: true });
          await ctx.selectSession(sessionId);
        },
        documentRef: document,
      }));
      return row;
    }
    if (view.kind === "schedule-run-result") {
      row.append(renderScheduleRunResultCard({
        view,
        renderMarkdown: ctx.renderMarkdown,
        openSession: async (sessionId) => {
          await ctx.loadSessions({ listOnly: true, skipAutoSelect: true });
          await ctx.selectSession(sessionId);
        },
        documentRef: document,
      }));
      return row;
    }

    const bubble = el("div", "session-message-bubble");
    if (view.markdown) {
      if (view.kind === "assistant") {
        ctx.agentContentViewController.appendAssistantContent(bubble, view);
      } else {
        bubble.append(ctx.renderMarkdown(view.text));
      }
    } else {
      bubble.textContent = view.text || "";
    }
    if (view.kind === "assistant") {
      ctx.appendSessionMemoryCitation(bubble, view);
    }
    if (view.kind === "user") {
      appendSessionMessageContext({
        document,
        bubble,
        view,
        loadImage: (relativePath) => ctx.loadSessionMessageImage(view, relativePath),
        openPreview: (options) => void ctx.imagePreview.open({ ...options,
          feedback: { sessionId: view.sessionId, source: { ...options.source, messageId: view.id, turnId: view.turnId } } }),
      });
    }
    const meta = el("div", "session-message-meta");
    appendSessionMessageMetaLabel(meta, view);
    meta.append(ctx.renderSessionMessageActions(view, options));
    if (view.kind === "assistant" && !view.streaming && view.turnSpeed && view.turnSpeed.tokensPerSecond > 0) {
      const sp = view.turnSpeed;
      const secs = Math.max(0.1, (Number(sp.generationMs) || 0) / 1000).toFixed(1);
      const speedEl = el(
        "span",
        "session-turn-speed",
        `${sp.tokensPerSecond.toFixed(1)} tok/s · ${secs}s · ${sp.outputTokens} tok`,
      );
      const tipParts = [];
      if (typeof sp.totalMs === "number" && sp.totalMs > 0) {
        tipParts.push(`${t("总耗时")} ${(sp.totalMs / 1000).toFixed(1)}s`);
      }
      if (typeof sp.nonLlmMs === "number" && sp.nonLlmMs > 0) {
        tipParts.push(`${t("工具与等待")} ${(sp.nonLlmMs / 1000).toFixed(1)}s`);
      }
      if (typeof sp.ttftMs === "number" && sp.ttftMs >= 0) {
        tipParts.push(`TTFT ${(sp.ttftMs / 1000).toFixed(2)}s`);
      }
      if (tipParts.length > 0) {
        speedEl.title = tipParts.join(" · ");
      }
      meta.append(speedEl);
    }
    if (view.kind === "assistant" && Number.isInteger(view.turnFileCount)) {
      meta.append(el("span", "session-turn-file-count", tf("本轮修改 {count} 个文件", { count: view.turnFileCount })));
    }
    row.append(bubble, meta);
    if (view.kind === "assistant") {
      ctx.appendSessionTurnFileList(row, view);
    }
    return row;
  }


  // 只有说明文字的阶段先以独立助手消息显示，收到第一条过程事件后才变为 stage-<id>；
  // 两者键不同，新行创建时沿用旧行中未变化的 Markdown 块，避免图片和代码块重新加载。
  function sessionMessagePredecessorKey(view, key) {
    if (view.kind === "stage" && key.endsWith(String(view.id || "")) && String(view.id || "").startsWith("stage-")) {
      return key.slice(0, key.length - String(view.id).length) + String(view.id).slice("stage-".length);
    }
    if (view.kind === "assistant") {
      const id = String(view.id || "");
      return id && key.endsWith(id) ? key.slice(0, key.length - id.length) + `stage-${id}` : "";
    }
    return "";
  }


  function reconcileSessionMessageRows(list, views, options = {}) {
    if (!list) {
      return;
    }
    const existingRows = new Map(
      Array.from(list.children)
        .filter((row) => row.dataset?.messageId)
        .map((row) => [row.dataset.messageId, row]),
    );
    const retainedRows = new Set();
    let insertionPoint = list.firstElementChild;
    // 仅对已有会话末尾新追加的消息播放一次性轻入场，避免首屏加载、翻历史和流式更新触发动画。
    const canAnimateTail = existingRows.size > 0 && !options.messageKeyPrefix;
    let lastExistingIndex = -1;
    if (canAnimateTail) {
      views.forEach((view, index) => {
        const key = ctx.sessionMessageDomKey(view, index);
        if (existingRows.has(key) || existingRows.has(sessionMessagePredecessorKey(view, key))) {
          lastExistingIndex = index;
        }
      });
    }

    views.forEach((view, index) => {
      const messageKey = ctx.sessionMessageDomKey(view, index);
      const key = options.messageKeyPrefix
        ? `${options.messageKeyPrefix}-${messageKey}`
        : messageKey;
      let row = existingRows.get(key) || null;
      if (row && !ctx.sessionMessageViewsEqual(row.rcodexMessageView, view)) {
        // 对于 is-current stage，原地更新事件列表而不是替换整行，避免展开状态闪烁。
        if (view.kind === "input-request" && row.rcodexMessageView?.kind === "input-request") {
          // 原地更新状态，不移走正在编辑的表单或焦点。
          ctx.renderInputRequest(view.request);
          row.rcodexMessageView = view;
        } else if (view.kind === "stage" && row.rcodexMessageView?.kind === "stage") {
          const toggle = row.querySelector(".session-stage-toggle");
          const events = row.querySelector(".session-stage-events");
          const wasExpanded = toggle?.getAttribute("aria-expanded") === "true";
          // 更新过程动作汇总标题与 meta（项数、状态、耗时）
          const title = toggle?.querySelector(".session-stage-title");
          if (title) {
            title.textContent = summarizeSessionStageTitle(view.events, sessionMessageCategory);
          }
          const meta = toggle?.querySelector(".session-stage-meta");
          if (meta) {
            const elapsed = formatSessionStageElapsed(view.elapsedMs);
            const status = sessionStageStatusLabel(view.status);
            meta.dataset.stageStatus = status;
            meta.dataset.stageItemCount = tf("{count} 项", { count: view.events.length });
            if (view.isCurrent && Number.isFinite(view.startedAtMs) && Number.isFinite(view.elapsedMs)) {
              meta.dataset.stageStartedAtMs = String(view.startedAtMs);
            } else {
              delete meta.dataset.stageStartedAtMs;
            }
            meta.textContent = [meta.dataset.stageItemCount, status, elapsed].filter(Boolean).join(" · ");
          }
          // 更新 is-current 类
          const stage = row.querySelector(".session-stage");
          if (stage) {
            stage.classList.toggle("is-current", Boolean(view.isCurrent));
            ctx.syncSessionStageTurnFiles(stage, view);
            syncSessionStageAssistant(stage, row.rcodexMessageView?.assistant, view.assistant, options);
          }
          // 展开时刷新事件内容
          if (wasExpanded && events) {
            renderSessionStageEvents(view, events, options);
          }
          row.rcodexMessageView = view;
        } else {
          const replacement = createSessionMessageRow(view, key, options);
          // 流式输出时只有末尾段落在变：沿用未变化的 Markdown 块，已加载的图片和高亮代码不再重建。
          adoptUnchangedMarkdownBlocks(row, replacement);
          const replacesInsertionPoint = row === insertionPoint;
          row.replaceWith(replacement);
          row = replacement;
          if (replacesInsertionPoint) {
            insertionPoint = replacement;
          }
        }
      } else if (!row) {
        row = createSessionMessageRow(view, key, options);
        const predecessor = existingRows.get(sessionMessagePredecessorKey(view, key));
        if (predecessor && !retainedRows.has(predecessor)) {
          adoptUnchangedMarkdownBlocks(predecessor, row);
        } else if (canAnimateTail && lastExistingIndex >= 0 && index > lastExistingIndex) {
          row.classList.add("is-entering");
        }
      }

      if (row !== insertionPoint) {
        list.insertBefore(row, insertionPoint);
      }
      retainedRows.add(row);
      insertionPoint = row.nextElementSibling;
    });

    for (const child of Array.from(list.children)) {
      if (!retainedRows.has(child)) {
        child.remove();
      }
    }
  }


  function reconcileSessionMessageViews(views) {
    reconcileSessionMessageRows(elements.sessionMessageList, views);
    ctx.renderSessionAgentPanel();
  }


  function renderSessionMessages(viewport = ctx.captureSessionMessageViewport()) {
    ctx.inputRequestController.refresh();
    ctx.pruneInlineVisualizations();
    ctx.renderSessionHistoryControl();
    const views = sessionConversationEntries(
      applyFileChangeSummaries(sessionMessageViews(state.sessionEvents, state.sessionInputRequests)),
      {
        sessionStatus: ctx.selectedSession()?.status || "",
        agents: ctx.sessionAgentDisplayAgents(),
        turnFileCounts: ctx.activeSessionTab()?.turnFileCounts || {},
        turnFileChanges: ctx.activeSessionTab()?.turnFileChanges || {},
        turnSpeeds: collectTurnSpeeds(state.sessionEvents),
        activeFloatingPlanId: ctx.activeFloatingSessionPlanId(),
      },
    );
    const session = ctx.selectedSession();
    ctx.sessionImageRail.update(session, views);
    const branchTargets = canBranchConsoleSession(session, ctx.sessionBranchCapabilities(session))
      ? consoleBranchMessageTargets(state.sessionEvents, views, session) : new Set();
    for (const view of views) {
      view.branchTurnId = branchTargets.has(view.id) ? view.turnId : "";
      view.branchSessionId = session?.id || "";
      view.branchLocale = getConsoleLocale();
    }
    if (views.length === 0) {
      // 标签尚未拿到首屏数据时显示消息骨架，而不是先闪一下“暂无会话事件”再跳出内容。
      const tab = ctx.activeSessionTab();
      elements.sessionMessageList.replaceChildren(
        tab && !tab.loaded && tab.connectionStatus !== "error"
          ? sessionMessageLoadingSkeleton()
          : emptyState(t("暂无会话事件")),
      );
      ctx.renderSessionAgentPanel();
      state.sessionMessageSearchResultKeys = [];
      state.sessionMessageSearchCurrentKey = "";
      ctx.syncActiveSessionMessageToolState();
      ctx.renderSessionMessageTools();
      ctx.restoreSessionMessageViewport(viewport);
      ctx.sessionStageClockController.sync();
      return;
    }
    const filteredViews = ctx.filteredSessionMessageViews(views);
    if (filteredViews.length === 0) {
      elements.sessionMessageList.replaceChildren(emptyState(t("暂无此类型消息")));
      ctx.renderSessionAgentPanel();
      state.sessionMessageSearchResultKeys = [];
      state.sessionMessageSearchCurrentKey = "";
      ctx.syncActiveSessionMessageToolState();
      ctx.renderSessionMessageTools();
      ctx.restoreSessionMessageViewport(viewport);
      ctx.sessionStageClockController.sync();
      return;
    }

    reconcileSessionMessageViews(filteredViews);
    ctx.updateSessionMessageSearchResults(filteredViews);
    ctx.restoreSessionMessageViewport(viewport);
    ctx.sessionStageClockController.sync();
  }


  function sessionMessageLoadingSkeleton() {
    const skeleton = el("div", "session-message-loading-skeleton");
    skeleton.setAttribute("role", "status");
    skeleton.setAttribute("aria-label", t("正在加载会话"));
    for (const [modifier, widths] of [["", ["long", "medium", "short"]], [" is-user", ["medium", "short"]], ["", ["long", "long", "medium"]]]) {
      const message = el("div", `session-message-loading-bubble${modifier}`);
      for (const width of widths) message.append(el("span", `session-restore-line session-restore-line-${width}`));
      skeleton.append(message);
    }
    return skeleton;
  }


  function isSessionMessagesNearBottom(threshold = 96) {
    const node = elements.sessionMessages;
    if (!node) {
      return true;
    }
    return node.scrollHeight - node.scrollTop - node.clientHeight <= threshold;
  }


  function scrollSessionMessagesToBottom(viewport) {
    ctx.sessionMessageScrollController.scrollToLatest(viewport);
  }


  function createSessionEventIcon(tone, category) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("session-event-icon");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    for (const pathData of sessionEventIconPaths(tone, category)) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", pathData);
      svg.append(path);
    }
    return svg;
  }


  function renderSessionEventView(view) {
    const category = sessionMessageCategory(view);
    const tone = sessionEventTone(view, category);
    const wrap = el("div", `session-event-wrap tone-${tone}`);
    const line = el("button", `session-event-line ${view.tone || ""} category-${category}`);
    line.type = "button";
    const details = Array.isArray(view.details) ? view.details : [];
    const hasDetails = details.length > 0 || Boolean(view.permissionDenied);
    const icon = createSessionEventIcon(tone, category);
    const summary = el(
      "span",
      "session-event-summary",
      compactEventText(localizeSessionEventSummary(view), 480),
    );
    const eventStatus = sessionEventStatus(view);
    if (eventStatus) {
      const statusLabel = eventStatus.tone === "error" ? "Error" : "Warning";
      const code = eventStatus.exitCode;
      // 状态带文字和退出码，不依赖色彩区分；保留原工具名及摘要。
      const statusText = `${statusLabel}${code !== null ? ` · ${t("退出码")} ${code}` : ""}`;
      const badge = el("span", "session-event-status", statusText);
      summary.prepend(badge, document.createTextNode(" · "));
      line.title = statusText;
    }
    const toggleIcon = el("span", `session-event-toggle${hasDetails ? "" : " hidden"}`);
    if (hasDetails) {
      toggleIcon.append(ctx.createSessionChevronIcon("session-event-chevron"));
      toggleIcon.title = t("展开");
    }
    line.disabled = !hasDetails;
    line.append(
      icon,
      el("span", `session-event-label ${category}`, t(view.label)),
      summary,
      el("span", "session-event-time", messageTimestamp(view)),
      toggleIcon,
    );
    wrap.append(line);
    if (!hasDetails) {
      return wrap;
    }

    const detailList = el("div", "session-event-details");
    const pendingDiffs = [];
    const prepareDiffs = () => { for (const prepare of pendingDiffs.splice(0)) prepare(); };
    const providerConfigId = ctx.selectedSession()?.providerConfigId;
    appendPermissionDeniedNotice(detailList, view.permissionDenied, {
      el, t,
      onManage: async () => {
        const accepted = await ctx.confirmDialogController.confirmAction({
          title: t("处理权限"),
          message: t("此工具未获授权，当前没有待处理的授权请求。请检查 Provider 的权限模式与允许规则。修改设置后，请新建会话或切换 Provider，再重新发起任务；已有会话可能仍使用原配置。此操作不会自动重试工具。"),
          confirmLabel: t("查看设置"),
        });
        if (!accepted) return;
        ctx.applyView("providers");
        if (providerConfigId) ctx.apiProviderController.focusProviderCard(providerConfigId);
      },
    });
    details.forEach((detail) => {
      const item = el("div", "session-event-detail");
      const fallbackText = localizeSessionEventDetailBody(detail);
      const detailBody = el(detail.format === "markdown" ? "div" : "pre", "", fallbackText);
      item.append(el("strong", "", t(detail.title)), detailBody);
      if (detail.format === "diff") pendingDiffs.push(() => renderToolDiff(detailBody, detail.body));
      if (detail.format === 'markdown') pendingDiffs.push(() => {
        clearNode(detailBody); detailBody.append(ctx.renderMarkdown(detail.body));
      });
      ctx.agentContentViewController.appendDetailContent(
        item,
        detailBody,
        view,
        detail,
        fallbackText,
      );
      detailList.append(item);
    });
    const expandedByDefault = details.some((detail) => detail.expanded);
    const expandedByPreference = view.id ? state.expandedSessionEventIds.has(view.id) : false;
    const collapsedByPreference = view.id ? state.collapsedSessionEventIds.has(view.id) : false;
    const expanded = expandedByPreference || (expandedByDefault && !collapsedByPreference);
    detailList.hidden = !expanded;
    if (expanded) prepareDiffs();
    const toggle = line.children[line.children.length - 1];
    if (toggle) {
      toggle.title = t(expanded ? "收起" : "展开");
    }
    line.setAttribute("aria-expanded", expanded ? "true" : "false");
    line.addEventListener("click", () => {
      const nextExpanded = detailList.hidden;
      detailList.hidden = !nextExpanded;
      if (nextExpanded) prepareDiffs();
      line.setAttribute("aria-expanded", nextExpanded ? "true" : "false");
      if (view.id) {
        if (nextExpanded) {
          state.expandedSessionEventIds.add(view.id);
          state.collapsedSessionEventIds.delete(view.id);
        } else {
          state.expandedSessionEventIds.delete(view.id);
          state.collapsedSessionEventIds.add(view.id);
        }
      }
      if (toggle) {
        toggle.title = t(nextExpanded ? "收起" : "展开");
      }
    });
    wrap.append(detailList);
    return wrap;
  }
  Object.assign(ctx, {
    renderSessionStageAssistant,
    syncSessionStageAssistant,
    renderSessionStageEvents,
    sessionStageStatusLabel,
    createSessionPlanIcon,
    renderSessionPlanCard,
    renderSessionStageView,
    createSessionMessageRow,
    sessionMessagePredecessorKey,
    reconcileSessionMessageRows,
    reconcileSessionMessageViews,
    renderSessionMessages,
    sessionMessageLoadingSkeleton,
    isSessionMessagesNearBottom,
    scrollSessionMessagesToBottom,
    createSessionEventIcon,
    renderSessionEventView,
  });
}
