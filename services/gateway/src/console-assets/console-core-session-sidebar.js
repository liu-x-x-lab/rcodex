/**
 * 会话侧栏分组列表、折叠/搜索与会话操作菜单。
 */
export function registerConsoleSessionSidebar(ctx) {
  const {
    SESSION_GROUP_COLLAPSED_KEY,
    SESSION_GROUP_EXPANDED_KEY,
    SESSION_LIST_COLLAPSED_KEY,
    canBranchConsoleSession,
    clearNode,
    consoleBranchSource,
    createConsoleBranchIcon,
    el,
    elements,
    emptyState,
    isAssistantSession,
    isWorkspaceGroupCollapsed,
    prepareConsoleSessionList,
    renderSessionPixelStatus,
    resetConsoleSessionPagination,
    saveSessionGroupPreferenceSet,
    sessionDisplayTitle,
    sessionListMenuReturnTarget,
    sessionListSections,
    setStorageValue,
    state,
    t,
    tf,
    workspaceGroupPreferenceKey,
    workspaceSessionGroups,
  } = ctx;

  function toggleWorkspaceGroup(group) {
    if (!group) {
      return;
    }
    const key = group.key || workspaceGroupPreferenceKey(group.workspacePath);
    const nextCollapsed = !isWorkspaceGroupCollapsed(group);
    saveSessionGroupCollapsedState(key, nextCollapsed);
  }


  function saveSessionGroupCollapsedState(key, nextCollapsed) {
    if (nextCollapsed) {
      state.expandedSessionGroups.delete(key);
      state.collapsedSessionGroups.add(key);
    } else {
      state.collapsedSessionGroups.delete(key);
      state.expandedSessionGroups.add(key);
    }
    saveSessionGroupPreferenceSet(globalThis.localStorage, SESSION_GROUP_EXPANDED_KEY, state.expandedSessionGroups);
    saveSessionGroupPreferenceSet(globalThis.localStorage, SESSION_GROUP_COLLAPSED_KEY, state.collapsedSessionGroups);
    renderSessionList();
  }


  function renderSessionList() {
    const actionMenuTargetId = !elements.sessionActionMenu.classList.contains("hidden")
      ? state.sessionActionTargetId
      : "";
    if (state.sessionListCollapsed) {
      closeSessionActionMenu();
      clearNode(elements.sessionList);
      return;
    }
    clearNode(elements.sessionList);
    const {
      active: rows,
      hidden: hiddenSessions,
      matchingHidden: allMatchingHiddenSessions,
    } = prepareConsoleSessionList(state.sessions, state.sessionSearch);
    const hiddenPage = state.sessionPagination.hidden;
    const showHiddenSection = hiddenSessions.length > 0
      || hiddenPage.loading
      || Boolean(hiddenPage.error)
      || (hiddenPage.initialized && hiddenPage.hasMore);
    const matchingHiddenSessions = showHiddenSection
      ? allMatchingHiddenSessions
      : [];
    const activePageAction = renderSessionPageAction("active");

    if (state.sessionMutationError) {
      elements.sessionList.append(
        el("div", "session-list-operation-error", state.sessionMutationError),
      );
    }

    if (rows.length === 0) {
      const empty = !showHiddenSection && !activePageAction
        ? emptyState(t("暂无匹配会话"))
        : el("div", "session-list-empty-inline", t("主列表暂无会话"));
      elements.sessionList.append(empty);
    } else {
      const groups = workspaceSessionGroups(rows, {
        expandedSessionGroups: state.expandedSessionGroups,
        collapsedSessionGroups: state.collapsedSessionGroups,
        selectedSessionId: state.selectedSessionId,
      });
      for (const section of sessionListSections(groups)) {
        elements.sessionList.append(renderSessionPrimarySection(section));
      }
    }

    if (activePageAction) {
      elements.sessionList.append(activePageAction);
    }

    if (showHiddenSection) {
      elements.sessionList.append(
        renderHiddenSessionSection(hiddenSessions, matchingHiddenSessions),
      );
    }
    restoreSessionActionMenuAfterListRender(actionMenuTargetId);
  }


  function renderSessionPageAction(visibility) {
    const slot = state.sessionPagination[visibility];
    if (!slot || (!slot.loading && !slot.error)) {
      return null;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "session-list-load-more";
    button.dataset.sessionLoadMore = visibility;
    button.disabled = slot.loading;
    button.textContent = t(slot.loading ? "加载中..." : "重试");
    if (slot.error) {
      button.title = slot.error;
      button.setAttribute("aria-label", tf("{section}加载失败，重试", {
        section: t(visibility === "hidden" ? "隐藏会话" : "会话"),
      }));
    }
    return button;
  }


  function sessionPrimarySectionCount(section) {
    const slot = state.sessionPagination.active;
    if (!slot.initialized) {
      return section.count;
    }
    const summaryCount = section.sessionType === "assistant"
      ? Number(slot.summary?.assistantCount || 0)
      : Number(slot.summary?.developmentCount || 0);
    return Math.max(section.count, summaryCount);
  }


  function createSessionPrimarySectionIcon(kind) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("session-primary-icon");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    if (kind === "conversation") {
      const bubble = document.createElementNS("http://www.w3.org/2000/svg", "path");
      bubble.setAttribute("d", "M20 15a4 4 0 0 1-4 4H8l-4 3V8a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4Z");
      svg.append(bubble);
      return svg;
    }
    for (const pathData of ["m8 9-3 3 3 3", "m16 9 3 3-3 3", "m14 5-4 14"]) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", pathData);
      svg.append(path);
    }
    return svg;
  }


  function renderSessionPrimarySection(section) {
    const wrapper = el("section", "session-primary-section");
    const head = el("div", "session-primary-head");
    const icon = section.sessionType === "assistant"
      ? createSessionPrimarySectionIcon("conversation")
      : createSessionPrimarySectionIcon("development");
    head.append(
      icon,
      el("span", "session-primary-title", t(section.title)),
      el("span", "session-primary-count", `${sessionPrimarySectionCount(section)}`),
    );
    wrapper.append(head);

    const body = el("div", "session-primary-body");
    if (section.sessionType === "assistant") {
      const list = el("div", "session-primary-conversation-list");
      for (const session of section.sessions) {
        list.append(renderSessionListCard(session));
      }
      body.append(list);
    } else {
      for (const group of section.groups) {
        body.append(renderWorkspaceSessionGroup(group));
      }
    }
    wrapper.append(body);
    return wrapper;
  }


  function renderWorkspaceSessionGroup(group) {
    const collapsed = isWorkspaceGroupCollapsed(group);
    const section = el(
      "section",
      `session-workspace-group${group.hasRunningSession ? " has-running-session" : ""}${collapsed ? " collapsed" : ""}`,
    );
    const header = el("div", "session-workspace-header");
    const head = document.createElement("button");
    head.type = "button";
    head.className = "session-workspace-head";
    head.setAttribute("aria-expanded", collapsed ? "false" : "true");
    head.addEventListener("click", () => toggleWorkspaceGroup(group));

    const main = el("span", "session-workspace-main");
    const titleRow = el("span", "session-workspace-title-row");
    titleRow.append(
      createSessionListIcon("folder"),
      el("span", "session-workspace-title", group.title),
    );
    main.append(titleRow);
    const pathLabel = group.workspacePath ? group.workspacePath : t("未设置工作区路径");
    main.append(ctx.createWorkspacePathLabel("session-workspace-path", pathLabel));
    head.append(
      main,
      el("span", "session-workspace-count", `${group.count}`),
    );
    header.append(head);
    if (group.workspacePath) {
      const createButton = document.createElement("button");
      createButton.type = "button";
      createButton.className = "session-workspace-create";
      createButton.title = `${t("新建")} ${t("会话")} · ${group.title}`;
      createButton.setAttribute("aria-label", createButton.title);
      createButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14"></path><path d="M5 12h14"></path></svg>';
      createButton.addEventListener("click", () => ctx.openSessionCreatePanel(group.workspacePath));
      header.append(createButton);
    }
    section.append(header);

    if (!collapsed) {
      const list = el("div", "session-workspace-sessions");
      for (const session of group.sessions) {
        list.append(renderSessionListCard(session));
      }
      section.append(list);
    }
    return section;
  }


  function createSessionListIcon(kind) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    if (kind === "menu") {
      for (const y of [5, 12, 19]) {
        const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        circle.setAttribute("cx", "12");
        circle.setAttribute("cy", String(y));
        circle.setAttribute("r", "1");
        svg.append(circle);
      }
      return svg;
    }
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    if (kind === "folder") {
      svg.classList.add("session-workspace-folder-icon");
      path.setAttribute("d", "M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z");
      svg.append(path);
      return svg;
    }
    if (kind === "pin") {
      svg.classList.add("session-list-pin");
      path.setAttribute("d", "M12 17v5M5 3h14M7 3l1 8-3 3h14l-3-3 1-8");
      svg.append(path);
      return svg;
    }
    path.setAttribute("d", "m6 9 6 6 6-6");
    svg.append(path);
    return svg;
  }


  function renderSessionActionButton(session) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "session-list-action-button";
    button.dataset.sessionMenuId = session.id;
    button.setAttribute("aria-label", tf("{name}的会话操作", {
      name: sessionDisplayTitle(session),
    }));
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.disabled = state.sessionMutationLoading;
    button.append(createSessionListIcon("menu"));
    return button;
  }


  function renderSessionListCard(session) {
    const row = document.createElement("div");
    row.className = `session-list-row${session.id === state.selectedSessionId ? " active" : ""}`;

    const card = document.createElement("button");
    card.type = "button";
    card.className = "session-list-card";
    card.dataset.sessionId = session.id;
    if (session.id === state.selectedSessionId) card.setAttribute("aria-current", "true");
    const title = sessionDisplayTitle(session);
    card.title = title;
    const status = t(ctx.statusLabel(session.status));
    card.setAttribute("aria-label", status === "--" ? title : tf("{name}，{status}", {
      name: title,
      status,
    }));

    const titleRow = el("div", "session-list-title-row");
    const statusIndicator = renderSessionPixelStatus(
      document,
      session.status,
      session.id,
      "session-list-pixel-status",
    );
    if (statusIndicator) {
      titleRow.append(statusIndicator);
    }
    if (session.pinnedAt) {
      const pin = el("span", "session-list-pin-wrap");
      pin.title = t("已置顶");
      pin.setAttribute("aria-label", t("已置顶"));
      pin.append(createSessionListIcon("pin"));
      titleRow.append(pin);
    }
    if (consoleBranchSource(session)) {
      const branch = el("span", "session-list-branch");
      branch.title = ctx.sessionBranchView.t("分支会话");
      branch.setAttribute("aria-label", branch.title);
      branch.append(createConsoleBranchIcon(document));
      titleRow.append(branch);
    }
    titleRow.append(el("strong", "", title));
    card.append(titleRow);
    row.append(card, renderSessionActionButton(session));
    return row;
  }


  function renderHiddenSessionSection(hiddenSessions, matchingHiddenSessions) {
    const section = document.createElement("section");
    section.className = `session-hidden-section${state.hiddenSessionsExpanded ? " expanded" : ""}`;

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "session-hidden-toggle";
    toggle.dataset.hiddenSessionsToggle = "true";
    toggle.setAttribute(
      "aria-expanded",
      state.hiddenSessionsExpanded ? "true" : "false",
    );

    const hiddenTotal = !state.sessionPagination.hidden.initialized
      ? hiddenSessions.length
      : Math.max(
        hiddenSessions.length,
        Number(state.sessionPagination.hidden.summary?.totalCount || 0),
      );
    const copy = el("span", "session-hidden-copy", tf("隐藏会话 ({count})", { count: hiddenTotal }));
    const icon = createSessionListIcon("chevron");
    icon.classList.add("session-hidden-chevron");
    toggle.append(icon, copy);
    section.append(toggle);

    if (!state.hiddenSessionsExpanded) {
      return section;
    }

    const list = el("div", "session-hidden-list");
    if (matchingHiddenSessions.length === 0) {
      list.append(el("div", "session-list-empty-inline", t("隐藏会话中暂无匹配项")));
    } else {
      const hiddenTypeGroups = [
        {
          title: "对话",
          sessions: matchingHiddenSessions.filter(isAssistantSession),
        },
        {
          title: "研发",
          sessions: matchingHiddenSessions.filter((session) => !isAssistantSession(session)),
        },
      ];
      for (const group of hiddenTypeGroups) {
        if (group.sessions.length === 0) {
          continue;
        }
        list.append(el("div", "session-hidden-type-title", t(group.title)));
        for (const session of group.sessions) {
          list.append(renderHiddenSessionRow(session));
        }
      }
    }
    const pageAction = renderSessionPageAction("hidden");
    if (pageAction) {
      list.append(pageAction);
    }
    section.append(list);
    return section;
  }


  function renderHiddenSessionRow(session) {
    const row = document.createElement("div");
    row.className = "session-hidden-row";
    const content = el("div", "session-hidden-content");
    content.tabIndex = 0;
    const title = el("strong", "", sessionDisplayTitle(session));
    title.title = sessionDisplayTitle(session);
    content.append(title);
    row.append(content, renderSessionActionButton(session));
    return row;
  }


  function closeSessionActionMenu(restoreFocus = false) {
    // 全局 scroll（capture）会频繁调用这里；菜单已关闭时直接返回，避免每次滚动都改 DOM。
    if (!elements.sessionActionMenu || (
      elements.sessionActionMenu.classList.contains("hidden")
      && !ctx.sessionActionMenuAnchor
      && !state.sessionActionTargetId
    )) {
      return;
    }
    elements.sessionActionMenu.classList.add("hidden");
    elements.sessionActionMenu.replaceChildren();
    state.sessionActionTargetId = "";
    ctx.sessionActionMenuAnchor?.setAttribute("aria-expanded", "false");
    if (restoreFocus && ctx.sessionActionMenuAnchor?.isConnected) {
      sessionListMenuReturnTarget(ctx.sessionActionMenuAnchor)?.focus({ preventScroll: true });
    }
    ctx.sessionActionMenuAnchor = null;
  }


  function positionSessionActionMenu(anchor) {
    const menu = elements.sessionActionMenu;
    if (!menu) {
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const viewportPadding = 8;
    const width = Math.min(190, window.innerWidth - viewportPadding * 2);
    const height = menu.offsetHeight;
    const spaceBelow = window.innerHeight - rect.bottom - viewportPadding;
    const openAbove = spaceBelow < height && rect.top > spaceBelow;
    const left = Math.min(
      Math.max(viewportPadding, rect.right - width),
      Math.max(viewportPadding, window.innerWidth - width - viewportPadding),
    );
    const top = openAbove
      ? Math.max(viewportPadding, rect.top - height - 4)
      : rect.bottom + 4;
    menu.style.width = `${Math.round(width)}px`;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.dataset.placement = openAbove ? "top" : "bottom";
  }


  function restoreSessionActionMenuAfterListRender(sessionId) {
    if (!sessionId || elements.sessionActionMenu.classList.contains("hidden")) {
      return;
    }
    const anchor = Array.from(
      elements.sessionList.querySelectorAll("[data-session-menu-id]"),
    ).find((button) => button.dataset.sessionMenuId === sessionId);
    if (!anchor) {
      closeSessionActionMenu();
      return;
    }
    ctx.sessionActionMenuAnchor = anchor;
    anchor.setAttribute("aria-expanded", "true");
    positionSessionActionMenu(anchor);
  }


  function openSessionActionMenu(sessionId, anchor) {
    const session = state.sessions.find((item) => item.id === sessionId);
    if (!session || state.sessionMutationLoading) {
      return;
    }
    if (
      state.sessionActionTargetId === sessionId
      && !elements.sessionActionMenu.classList.contains("hidden")
    ) {
      closeSessionActionMenu(true);
      return;
    }

    closeSessionActionMenu();
    state.sessionActionTargetId = sessionId;
    ctx.sessionActionMenuAnchor = anchor;
    anchor.setAttribute("aria-expanded", "true");
    const actions = session.hiddenAt
      ? [
          { id: "unhide", label: "恢复到主列表" },
          { id: "delete", label: "彻底删除", danger: true },
        ]
      : [
          session.pinnedAt
            ? { id: "unpin", label: "取消置顶" }
            : { id: "pin", label: "置顶" },
          { id: "rename", label: "重命名" },
          { id: "hide", label: "隐藏会话" },
        ];

    if (canBranchConsoleSession(session, ctx.sessionBranchCapabilities(session))) {
      actions.unshift({ id: "branch", label: "分支到新聊天" });
    }

    for (const action of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `session-action-menu-item${action.danger ? " danger" : ""}`;
      button.dataset.sessionAction = action.id;
      button.dataset.sessionId = sessionId;
      button.setAttribute("role", "menuitem");
      button.textContent = ctx.sessionBranchView.t(action.label);
      if (action.id === "branch" && ctx.sessionBranchController.snapshot().busy) {
        button.disabled = true;
        button.textContent = ctx.sessionBranchView.t("正在创建分支…");
      }
      elements.sessionActionMenu.append(button);
    }
    elements.sessionActionMenu.classList.remove("hidden");
    positionSessionActionMenu(anchor);
    elements.sessionActionMenu.querySelector("button:not(:disabled)")?.focus({
      preventScroll: true,
    });
  }


  function renderSessionListCollapseState() {
    const collapsed = Boolean(state.sessionListCollapsed);
    const compact = ctx.isCompactSessionViewport();
    const compactOpen = compact && state.sessionListCompactOpen;
    const listVisible = compact ? compactOpen : !collapsed;
    elements.sessionWorkbench?.classList.toggle("session-layout-compact", compact);
    elements.sessionWorkbench?.classList.toggle("session-list-compact-open", compactOpen);
    elements.sessionWorkbench?.classList.toggle("session-list-collapsed", collapsed);
    elements.sessionListPane?.setAttribute("aria-hidden", listVisible ? "false" : "true");
    elements.sessionListCollapseButton?.setAttribute(
      "aria-expanded",
      listVisible ? "true" : "false",
    );
    elements.sessionListExpandButton?.setAttribute(
      "aria-expanded",
      listVisible ? "true" : "false",
    );
  }


  function setSessionListCollapsed(collapsed) {
    state.sessionListCollapsed = Boolean(collapsed);
    setStorageValue(
      globalThis.localStorage,
      SESSION_LIST_COLLAPSED_KEY,
      state.sessionListCollapsed ? "true" : "false",
    );
    if (state.sessionListCollapsed) {
      closeSessionActionMenu();
    }
    ctx.renderSessionWorkbench();
  }


  function renderSessionListSearchState() {
    const open = Boolean(state.sessionSearchOpen);
    elements.sessionListToolbar?.classList.toggle("search-open", open);
    elements.sessionListSearchPanel?.classList.toggle("hidden", !open);
    elements.sessionListSearchToggle?.setAttribute("aria-expanded", open ? "true" : "false");
    if (elements.sessionSearchInput && elements.sessionSearchInput.value !== state.sessionSearch) {
      elements.sessionSearchInput.value = state.sessionSearch;
    }
  }


  function setSessionListSearchOpen(open, options = {}) {
    state.sessionSearchOpen = Boolean(open);
    if (!state.sessionSearchOpen && options.clear) {
      state.sessionSearch = "";
      window.clearTimeout(state.sessionSearchTimer);
      state.sessionSearchTimer = 0;
      resetConsoleSessionPagination(state.sessionPagination, "");
    }
    renderSessionListSearchState();
    if (options.clear) {
      renderSessionList();
      void ctx.loadSessions({ listOnly: true, skipAutoSelect: true });
    }
    if (state.sessionSearchOpen && options.focus) {
      requestAnimationFrame(() => elements.sessionSearchInput?.focus());
    } else if (!state.sessionSearchOpen && options.restoreFocus) {
      elements.sessionListSearchToggle?.focus({ preventScroll: true });
    }
  }
  Object.assign(ctx, {
    toggleWorkspaceGroup,
    saveSessionGroupCollapsedState,
    renderSessionList,
    renderSessionPageAction,
    sessionPrimarySectionCount,
    createSessionPrimarySectionIcon,
    renderSessionPrimarySection,
    renderWorkspaceSessionGroup,
    createSessionListIcon,
    renderSessionActionButton,
    renderSessionListCard,
    renderHiddenSessionSection,
    renderHiddenSessionRow,
    closeSessionActionMenu,
    positionSessionActionMenu,
    restoreSessionActionMenuAfterListRender,
    openSessionActionMenu,
    renderSessionListCollapseState,
    setSessionListCollapsed,
    renderSessionListSearchState,
    setSessionListSearchOpen,
  });
}
