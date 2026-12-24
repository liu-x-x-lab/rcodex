/**
 * 消息视口、历史分页控制、消息签名对比、内联可视化与轮次文件列表。
 */
export function registerConsoleSessionMessageHelpers(ctx) {
  const {
    AGENT_CONTENT_PAGE_BYTES,
    AGENT_CONTENT_VIEW_MAX_BYTES,
    MAX_ACTIVE_INLINE_VISUALIZATIONS,
    assistantAllowsHtml,
    assistantContentBlocksSignature,
    clearNode,
    closeReplyPreview,
    createAgentContentViewController,
    createConsoleBranchIcon,
    el,
    elements,
    formatBytes,
    generatedImageViewSignature,
    messageContextSignature,
    normalizeAssistantContentBlocks,
    renderSessionTurnFiles,
    scheduleDraftViewSignature,
    scheduleRunResultViewSignature,
    state,
    t,
    tf,
    turnFileListRenderSignature,
  } = ctx;

  const activeInlineVisualizationFrames = [];

  const pendingInlineVisualizationLoads = new Set();


  function captureSessionMessageViewport(options = {}) {
    return ctx.sessionMessageScrollController.capture(options);
  }


  function restoreSessionMessageViewport(viewport) {
    ctx.sessionMessageScrollController.restore(viewport);
  }


  function setSessionHistoryButtonState(button, options = {}) {
    const stateClass = String(options.state || "").trim();
    const className = stateClass
      ? `session-history-button is-${stateClass}`
      : "session-history-button";
    const text = String(options.text || "");
    const title = String(options.title || "");
    const ariaLabel = String(options.ariaLabel || text || t("历史记录"));
    if (button.className !== className) {
      button.className = className;
    }
    if (button.textContent !== text) {
      button.textContent = text;
    }
    button.disabled = options.disabled === true;
    if (button.title !== title) {
      button.title = title;
    }
    if (button.getAttribute("aria-label") !== ariaLabel) {
      button.setAttribute("aria-label", ariaLabel);
    }
  }


  function renderSessionHistoryControl() {
    const control = elements.sessionHistoryControl;
    const button = elements.sessionHistoryButton;
    const tab = ctx.activeSessionTab();
    if (!control || !button || !tab?.loaded || tab.id !== state.selectedSessionId) {
      control?.classList.add("hidden");
      return;
    }

    control.classList.remove("hidden");
    if (tab.loadingOlderEvents) {
      setSessionHistoryButtonState(button, {
        state: "loading",
        text: "",
        ariaLabel: t("正在加载更早内容..."),
        disabled: true,
      });
      return;
    }
    if (tab.olderEventsError) {
      setSessionHistoryButtonState(button, {
        state: "error",
        text: t("加载失败，点击重试"),
        title: tab.olderEventsError,
      });
      return;
    }
    if (tab.hasMoreOlderEvents && hasOlderSessionCursor(tab)) {
      setSessionHistoryButtonState(button, {
        text: t("加载更早内容"),
        title: t("继续查看更早的会话消息"),
      });
      return;
    }
    setSessionHistoryButtonState(button, {
      state: "complete",
      text: t("已显示全部历史消息"),
      title: t("已到达会话最早消息"),
      disabled: true,
    });
  }


  function hasOlderSessionCursor(tab) {
    return Boolean(
      String(tab?.nextBefore || "").trim()
      || (
        tab?.agentTimeline?.hasMore
        && String(tab.agentTimeline.nextCursor || "").trim()
      ),
    );
  }


  function memoryCitationSignature(citation) {
    if (!citation) {
      return "";
    }
    return JSON.stringify({
      sourceThreadCount: citation.sourceThreadCount || 0,
      entries: Array.isArray(citation.entries)
        ? citation.entries.map((entry) => [entry.sourceLabel || "", entry.note || ""])
        : [],
    });
  }


  function agentContentReferenceSignature(reference) {
    if (!reference?.contentRef) {
      return "";
    }
    return JSON.stringify([
      reference.contentRef,
      Number(reference.totalBytes || 0),
      Number(reference.retainedBytes || 0),
      Number(reference.omittedBytes || 0),
    ]);
  }


  function turnFileChangesSignature(summary) {
    if (!summary || !Array.isArray(summary.files)) {
      return "";
    }
    return JSON.stringify([
      Number(summary.totalCount || 0),
      Boolean(summary.truncated),
      summary.files.map((file) => [
        file?.path || "",
        file?.status || "unknown",
        Number(file?.insertions || 0),
        Number(file?.deletions || 0),
        file?.updatedAt || "",
      ]),
    ]);
  }


  // 同一对象引用的签名必然相同；增量渲染时大多数字段沿用旧引用，先比引用可跳过 JSON 序列化。
  function sameBySignature(left, right, signature) {
    return left === right || signature(left) === signature(right);
  }


  function sessionMessageViewsEqual(left, right) {
    if (left === right && left) {
      return true;
    }
    if (!left || !right) {
      return false;
    }
    if (left.kind === "plan" || right.kind === "plan") {
      if (left.kind !== "plan" || right.kind !== "plan") {
        return false;
      }
      const leftSteps = Array.isArray(left.steps) ? left.steps : [];
      const rightSteps = Array.isArray(right.steps) ? right.steps : [];
      return left.id === right.id
        && left.explanation === right.explanation
        && left.completedCount === right.completedCount
        && left.totalCount === right.totalCount
        && left.isCompleted === right.isCompleted
        && left.timestamp === right.timestamp
        && leftSteps.length === rightSteps.length
        && leftSteps.every((step, index) => (
          step.step === rightSteps[index]?.step && step.status === rightSteps[index]?.status
        ));
    }
    if (left.kind === "stage" || right.kind === "stage") {
      if (left.kind !== "stage" || right.kind !== "stage") {
        return false;
      }
      const leftEvents = Array.isArray(left.events) ? left.events : [];
      const rightEvents = Array.isArray(right.events) ? right.events : [];
      return left.id === right.id
        && left.turnFileCount === right.turnFileCount
        && sameBySignature(left.turnFileChanges, right.turnFileChanges, turnFileChangesSignature)
        && left.startedAtMs === right.startedAtMs
        && left.elapsedMs === right.elapsedMs
        && left.isCurrent === right.isCurrent
        && left.status === right.status
        && (left.assistant || right.assistant
          ? sessionMessageViewsEqual(left.assistant, right.assistant)
          : true)
        && leftEvents.length === rightEvents.length
        && leftEvents.every((event, index) => sessionMessageViewsEqual(event, rightEvents[index]));
    }
    if (
      left.kind !== right.kind
      || left.label !== right.label
      || left.text !== right.text
      || left.timestamp !== right.timestamp
      || left.markdown !== right.markdown
      || left.streaming !== right.streaming
      || left.textTruncated !== right.textTruncated
      || left.assistantPhase !== right.assistantPhase
      || left.turnId !== right.turnId
      || left.callId !== right.callId
      || left.agentLaunch !== right.agentLaunch
      || left.branchTurnId !== right.branchTurnId
      || left.branchSessionId !== right.branchSessionId
      || left.branchLocale !== right.branchLocale
      || left.sessionStatus !== right.sessionStatus
      || JSON.stringify(left.request) !== JSON.stringify(right.request)
      || left.turnFileCount !== right.turnFileCount
      || !sameBySignature(left.turnFileChanges, right.turnFileChanges, turnFileChangesSignature)
      || left.turnSpeed?.tokensPerSecond !== right.turnSpeed?.tokensPerSecond
      || left.turnSpeed?.outputTokens !== right.turnSpeed?.outputTokens
      || left.turnSpeed?.generationMs !== right.turnSpeed?.generationMs
      || left.turnSpeed?.totalMs !== right.turnSpeed?.totalMs
      || left.turnSpeed?.nonLlmMs !== right.turnSpeed?.nonLlmMs
      || left.turnSpeed?.ttftMs !== right.turnSpeed?.ttftMs
      || left.tone !== right.tone
      // 拒绝元数据可能晚于工具终态到达，不能复用缺少权限提示的旧节点。
      || Boolean(left.permissionDenied) !== Boolean(right.permissionDenied)
      || left.permissionDenied?.mode !== right.permissionDenied?.mode
      || left.permissionDenied?.reason !== right.permissionDenied?.reason
      || left.permissionDenied?.source !== right.permissionDenied?.source
      || !sameBySignature(left.agentContent, right.agentContent, agentContentReferenceSignature)
      || !sameBySignature(left.contentBlocks, right.contentBlocks, assistantContentBlocksSignature)
      || !sameBySignature(left.memoryCitation, right.memoryCitation, memoryCitationSignature)
      || generatedImageViewSignature(left) !== generatedImageViewSignature(right)
      || scheduleDraftViewSignature(left) !== scheduleDraftViewSignature(right)
      || scheduleRunResultViewSignature(left) !== scheduleRunResultViewSignature(right)
      || messageContextSignature(left) !== messageContextSignature(right)
    ) {
      return false;
    }
    const leftDetails = Array.isArray(left.details) ? left.details : [];
    const rightDetails = Array.isArray(right.details) ? right.details : [];
    if (leftDetails.length !== rightDetails.length) {
      return false;
    }
    return leftDetails.every((detail, index) => {
      const other = rightDetails[index];
      return detail.title === other?.title
        && detail.field === other?.field
        && detail.body === other?.body
        && detail.format === other?.format
        && detail.expanded === other?.expanded
        && agentContentReferenceSignature(detail.agentContent)
          === agentContentReferenceSignature(other?.agentContent);
    });
  }


  async function loadSessionMessageImage(view, relativePath) {
    if (!view?.sessionId || view.sessionId !== state.selectedSessionId) {
      throw new Error(t("会话已切换"));
    }
    return ctx.markdownController.loadSessionImage(view.sessionId, { path: relativePath });
  }


  function removeActiveInlineVisualization(record) {
    const index = activeInlineVisualizationFrames.indexOf(record);
    if (index >= 0) {
      activeInlineVisualizationFrames.splice(index, 1);
    }
  }


  function deactivateInlineVisualization(record, message = "") {
    record.controller?.abort();
    pendingInlineVisualizationLoads.delete(record);
    if (record.frame) {
      record.frame.srcdoc = "";
      record.frame.remove();
      record.frame = null;
    }
    removeActiveInlineVisualization(record);
    record.card?.classList.remove("is-loading", "is-open", "is-error");
    if (record.button?.isConnected) {
      record.button.disabled = false;
      record.button.textContent = t("打开预览");
    }
    if (record.status?.isConnected) {
      record.status.textContent = message;
    }
  }


  function disposeInlineVisualizations(sessionId = "") {
    closeReplyPreview();
    for (const record of [...pendingInlineVisualizationLoads, ...activeInlineVisualizationFrames]) {
      if (!sessionId || record.sessionId === sessionId) {
        deactivateInlineVisualization(record);
      }
    }
  }


  function pruneInlineVisualizations() {
    for (const record of [...activeInlineVisualizationFrames]) {
      if (!record.card?.isConnected) {
        deactivateInlineVisualization(record);
      }
    }
  }


  async function openInlineVisualization(record) {
    if (
      record.loading
      || !record.sessionId
      || record.sessionId !== state.selectedSessionId
    ) {
      return;
    }
    if (record.frame) {
      deactivateInlineVisualization(record);
      return;
    }

    record.loading = true;
    record.controller = new AbortController();
    pendingInlineVisualizationLoads.add(record);
    record.card.classList.add("is-loading");
    record.card.classList.remove("is-error");
    record.button.disabled = true;
    record.button.textContent = t("加载中");
    record.status.textContent = t("正在准备安全预览");

    try {
      const params = new URLSearchParams({ path: record.block.file });
      const payload = await ctx.requestJson(
        `/sessions/${encodeURIComponent(record.sessionId)}/visualizations?${params.toString()}`,
        { signal: record.controller.signal },
      );
      if (record.sessionId !== state.selectedSessionId || !record.card.isConnected) {
        return;
      }
      const visualization = payload?.visualization || {};
      if (typeof visualization.html !== "string") {
        throw new Error(t("可视化内容无效"));
      }

      pruneInlineVisualizations();
      while (activeInlineVisualizationFrames.length >= MAX_ACTIVE_INLINE_VISUALIZATIONS) {
        deactivateInlineVisualization(
          activeInlineVisualizationFrames[0],
          t("预览已暂停，可重新打开"),
        );
      }

      const frame = document.createElement("iframe");
      frame.className = "inline-visualization-frame";
      frame.title = tf("{name} 可视化预览", {
        name: visualization.displayName || record.block.displayName,
      });
      frame.setAttribute("sandbox", "allow-scripts");
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.setAttribute("loading", "lazy");
      frame.srcdoc = visualization.html;
      record.frame = frame;
      activeInlineVisualizationFrames.push(record);
      record.preview.replaceChildren(frame);
      record.card.classList.add("is-open");
      record.button.disabled = false;
      record.button.textContent = t("关闭预览");
      record.status.textContent = t("本地沙箱预览");
    } catch (error) {
      if (error?.name === "AbortError") {
        return;
      }
      record.card.classList.add("is-error");
      record.button.disabled = false;
      record.button.textContent = t("重试");
      record.status.textContent = error instanceof Error ? error.message : t("预览加载失败");
    } finally {
      record.loading = false;
      record.card.classList.remove("is-loading");
      pendingInlineVisualizationLoads.delete(record);
      record.controller = null;
    }
  }


  function renderInlineVisualizationCard(view, block) {
    const card = el("section", "inline-visualization-card");
    const heading = el("div", "inline-visualization-heading");
    const identity = el("div", "inline-visualization-identity");
    identity.append(
      el("strong", "", block.displayName),
      el("span", "", t("交互式 HTML 可视化")),
    );
    const button = el("button", "inline-visualization-toggle", t("打开预览"));
    button.type = "button";
    const status = el("span", "inline-visualization-status", t("按需加载，不访问网络"));
    const preview = el("div", "inline-visualization-preview");
    const record = {
      block,
      button,
      card,
      controller: null,
      frame: null,
      loading: false,
      preview,
      sessionId: view.sessionId,
      status,
    };
    button.addEventListener("click", () => void openInlineVisualization(record));
    heading.append(identity, button);
    card.append(heading, status, preview);
    return card;
  }


  function renderAssistantMessageContent(view) {
    const blocks = normalizeAssistantContentBlocks(view.contentBlocks);
    const options = {allowHtmlPreview: assistantAllowsHtml(view)};
    if (blocks.length === 0) {
      return ctx.renderMarkdown(view.text, options);
    }
    const content = el("div", "assistant-content-blocks");
    for (const block of blocks) {
      content.append(
        block.type === "markdown"
          ? ctx.renderMarkdown(block.text, options)
          : renderInlineVisualizationCard(view, block),
      );
    }
    return content;
  }


  const agentContentViewController = createAgentContentViewController({
    document,
    globalScope: window,
    pageBytes: AGENT_CONTENT_PAGE_BYTES,
    maxViewBytes: AGENT_CONTENT_VIEW_MAX_BYTES,
    selectedSessionId: () => state.selectedSessionId,
    sessionTabFor: (sessionId) => ctx.sessionTabFor(sessionId),
    requestJson: (...args) => ctx.requestJson(...args),
    requestBlob: (...args) => ctx.requestBlob(...args),
    t,
    tf,
    formatBytes,
    clearNode,
    el,
    renderMarkdown: ctx.renderMarkdown,
    renderAssistantMessageContent,
  });


  function createSessionProcessIcon(className = "") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.className.baseVal = className;
    const paths = [
      "M9.5 4A2.5 2.5 0 0 0 7 6.5v.3a2.5 2.5 0 0 0-1.5 4.6v.2A2.5 2.5 0 0 0 7 16.2v.3a2.5 2.5 0 0 0 5 0V7a3 3 0 0 0-2.5-3Z",
      "M14.5 4A2.5 2.5 0 0 1 17 6.5v.3a2.5 2.5 0 0 1 1.5 4.6v.2a2.5 2.5 0 0 1-1.5 4.6v.3a2.5 2.5 0 0 1-5 0V7a3 3 0 0 1 2.5-3Z",
      "M9 10h.01",
      "M15 10h.01",
      "M8.5 14h7",
    ];
    for (const pathData of paths) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", pathData);
      svg.append(path);
    }
    return svg;
  }


  function createSessionChevronIcon(className = "") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.className.baseVal = className;
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "m9 18 6-6-6-6");
    svg.append(path);
    return svg;
  }


  function renderSessionMemoryCitationEntries(citation, container) {
    clearNode(container);
    const entries = el("ul", "session-memory-citation-entries");
    for (const item of citation.entries || []) {
      entries.append(el("li", "", item.note || ""));
    }
    container.append(entries);
  }


  function renderSessionMemoryCitation(view) {
    const citation = view.memoryCitation;
    const section = el("section", "session-memory-citation");
    const toggle = el("button", "session-memory-citation-toggle");
    toggle.type = "button";
    const preferenceKey = `memory:${view.id || view.timestamp || "assistant"}`;
    let expanded = state.expandedSessionEventIds.has(preferenceKey);
    const sourceCount = Number(citation.sourceThreadCount || 0);
    const label = sourceCount > 0
      ? tf("引用了历史记忆 · {count} 个来源会话", { count: sourceCount })
      : t("引用了历史记忆");
    toggle.append(
      createSessionProcessIcon("session-memory-citation-icon"),
      el("span", "session-memory-citation-label", label),
      createSessionChevronIcon("session-memory-citation-chevron"),
    );
    toggle.setAttribute("aria-expanded", expanded ? "true" : "false");

    const body = el("div", "session-memory-citation-body");
    body.hidden = !expanded;
    if (expanded) {
      renderSessionMemoryCitationEntries(citation, body);
    }
    toggle.addEventListener("click", () => {
      expanded = !expanded;
      toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
      body.hidden = !expanded;
      if (expanded) {
        state.expandedSessionEventIds.add(preferenceKey);
        renderSessionMemoryCitationEntries(citation, body);
      } else {
        state.expandedSessionEventIds.delete(preferenceKey);
        clearNode(body);
      }
    });
    section.append(toggle, body);
    return section;
  }


  function appendSessionMemoryCitation(container, view) {
    if (view?.memoryCitation?.entries?.length) {
      container.append(renderSessionMemoryCitation(view));
    }
  }


  function sessionMessageDomKey(view, index) {
    return String(view.id || `${view.kind || "message"}-${view.timestamp || index}-${index}`);
  }


  function createSessionMessageActionIcon(kind) {
    if (kind === "branch") return createConsoleBranchIcon(document);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const paths = kind === "copy"
      ? [
          "M8 8h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2Z",
          "M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3",
        ]
      : [
          "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497Z",
          "m15 5 4 4",
        ];
    for (const pathData of paths) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", pathData);
      svg.append(path);
    }
    return svg;
  }


  function createSessionMessageActionButton(kind, label, action) {
    const button = el("button", `session-message-action-button ${kind}`);
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.append(createSessionMessageActionIcon(kind));
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      action();
    });
    return button;
  }


  function reuseSessionMessageText(value) {
    const text = String(value || "");
    const tab = ctx.activeSessionTab();
    if (!text.trim() || !tab || tab.id !== state.selectedSessionId || !elements.sessionPromptInput) {
      return;
    }
    tab.draft = text;
    elements.sessionPromptInput.value = text;
    ctx.resizeSessionPromptInput();
    ctx.renderSessionComposerAction();
    elements.sessionPromptInput.focus({ preventScroll: true });
    elements.sessionPromptInput.setSelectionRange(text.length, text.length);
  }


  function renderSessionMessageActions(view, options = {}) {
    const actions = el("span", "session-message-actions");
    const copy = createSessionMessageActionButton("copy", t("复制消息"), () => {
      ctx.copyText(view.text || "");
    });
    actions.append(copy);
    if (!options.readOnly && view.branchTurnId) {
      const branch = createSessionMessageActionButton("branch", ctx.sessionBranchView.t("从这里分支"), () => {
        const session = ctx.selectedSession();
        if (session?.id === view.branchSessionId) void ctx.sessionBranchController.choose(session, view.branchTurnId);
      });
      branch.dataset.sessionBranch = view.branchTurnId;
      branch.disabled = ctx.sessionBranchController.snapshot().busy;
      actions.append(branch);
    }
    if (options.readOnly) {
      return actions;
    }
    const edit = createSessionMessageActionButton("edit", t("修改后发送"), () => {
      reuseSessionMessageText(view.text || "");
    });
    actions.append(edit);
    return actions;
  }


  function sessionTurnFileExpansionKey(view) {
    return `turn-files:${String(view?.turnId || view?.id || view?.timestamp || "unknown")}`;
  }


  function renderSessionTurnFileList(view) {
    if (!view?.turnFileChanges) {
      return null;
    }
    const tab = ctx.activeSessionTab();
    const expansionKey = sessionTurnFileExpansionKey(view);
    const createList = (currentView) => {
      const expanded = Boolean(tab?.expandedTurnFileLists?.has(expansionKey));
      let list = null;
      list = renderSessionTurnFiles({
        document,
        summary: currentView.turnFileChanges,
        expanded,
        t,
        tf,
        onToggle: () => {
          if (!tab) return;
          if (tab.expandedTurnFileLists.has(expansionKey)) {
            tab.expandedTurnFileLists.delete(expansionKey);
          } else {
            tab.expandedTurnFileLists.add(expansionKey);
          }
          const replacement = createList(list?.rcodexTurnFileView || currentView);
          if (replacement && list?.isConnected) {
            list.replaceWith(replacement);
          }
        },
        onOpenFile: (file) => ctx.openSessionChangesWorkbench(file.path),
        onReviewAll: () => ctx.openSessionChangesWorkbench(),
      });
      if (list) {
        // DOM 复用时仍保留最新摘要，避免随后展开隐藏文件读取旧数据。
        list.rcodexTurnFileView = currentView;
      }
      return list;
    };
    return createList(view);
  }


  function appendSessionTurnFileList(container, view) {
    const list = renderSessionTurnFileList(view);
    if (list) container.append(list);
  }


  function syncSessionStageTurnFiles(stage, view) {
    const currentList = stage?.querySelector(":scope > .session-turn-files");
    const count = stage?.querySelector(":scope > .session-turn-file-count");
    const tab = ctx.activeSessionTab();
    const expansionKey = sessionTurnFileExpansionKey(view);
    const expanded = Boolean(tab?.expandedTurnFileLists?.has(expansionKey));
    const nextSignature = view?.turnFileChanges
      ? turnFileListRenderSignature(view.turnFileChanges, expanded)
      : "";
    if (currentList?.rcodexTurnFileRenderSignature === nextSignature) {
      currentList.rcodexTurnFileView = view;
      count?.remove();
      return;
    }
    const nextList = renderSessionTurnFileList(view);
    if (nextList) {
      count?.remove();
      if (currentList) currentList.replaceWith(nextList);
      else stage.append(nextList);
      return;
    }
    currentList?.remove();
    if (Number.isInteger(view.turnFileCount)) {
      const label = tf("本轮修改 {count} 个文件", { count: view.turnFileCount });
      if (count) count.textContent = label;
      else stage.append(el("span", "session-turn-file-count", label));
    } else {
      count?.remove();
    }
  }
  Object.assign(ctx, {
    activeInlineVisualizationFrames,
    pendingInlineVisualizationLoads,
    captureSessionMessageViewport,
    restoreSessionMessageViewport,
    setSessionHistoryButtonState,
    renderSessionHistoryControl,
    hasOlderSessionCursor,
    memoryCitationSignature,
    agentContentReferenceSignature,
    turnFileChangesSignature,
    sameBySignature,
    sessionMessageViewsEqual,
    loadSessionMessageImage,
    removeActiveInlineVisualization,
    deactivateInlineVisualization,
    disposeInlineVisualizations,
    pruneInlineVisualizations,
    openInlineVisualization,
    renderInlineVisualizationCard,
    renderAssistantMessageContent,
    agentContentViewController,
    createSessionProcessIcon,
    createSessionChevronIcon,
    renderSessionMemoryCitationEntries,
    renderSessionMemoryCitation,
    appendSessionMemoryCitation,
    sessionMessageDomKey,
    createSessionMessageActionIcon,
    createSessionMessageActionButton,
    reuseSessionMessageText,
    renderSessionMessageActions,
    sessionTurnFileExpansionKey,
    renderSessionTurnFileList,
    appendSessionTurnFileList,
    syncSessionStageTurnFiles,
  });
}
