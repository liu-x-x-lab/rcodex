/**
 * 会话侧边工具窗切换与会话工作台 DOM 事件绑定。
 */
export function bindConsoleSessionEvents(ctx) {
  const {
    SESSION_HISTORY_TOP_THRESHOLD_PX,
    bindConsoleSessionListMenu,
    compactDockQuery,
    elements,
    nextSessionSidePanel,
    resetConsoleSessionPagination,
    state,
  } = ctx;

  function setSessionDockExpanded(open) {
    elements.sessionToolDockToggle.setAttribute("aria-expanded", String(open));
  }

  function dismissSessionDock(restoreFocus = false) {
    if (elements.sessionToolDockToggle.getAttribute("aria-expanded") !== "true") return false;
    if (state.sessionMessageFilterMenuOpen) ctx.setSessionMessageFilterMenuOpen(false);
    if (state.sessionMessageSearchOpen) ctx.closeSessionMessageSearch({ restoreFocus: false });
    setSessionDockExpanded(false);
    if (restoreFocus) elements.sessionToolDockToggle.focus({ preventScroll: true });
    return true;
  }

  elements.sessionToolDockToggle.addEventListener("click", () => {
    if (!dismissSessionDock(true)) setSessionDockExpanded(true);
  });

  compactDockQuery.addEventListener("change", () => setSessionDockExpanded(false));

  function openSessionSidePanel(panel) {
    if (!ctx.selectedSession() || (panel === "git" && !ctx.selectedSession().workspacePath)) return;
    if (state.sessionMessageSearchOpen) ctx.closeSessionMessageSearch({ restoreFocus: false });
    if (state.sessionMessageFilterMenuOpen) ctx.setSessionMessageFilterMenuOpen(false);
    if (panel === "files") {
      void ctx.openSessionFilePane();
      return;
    }
    if (state.sessionSidePanel === "files") ctx.resetSessionFilePane();
    ctx.closeSessionAgentDetail({ restoreFocus: false });
    state.sessionSidePanel = panel;
    state.sessionListCompactOpen = false;
    ctx.renderSessionToolWindows();
    elements.sessionDrawerClose?.focus({ preventScroll: true });
  }

  function toggleSessionSidePanel(panel) {
    const next = nextSessionSidePanel(state.sessionSidePanel, panel);
    if (next) openSessionSidePanel(next);
    else closeSessionSidePanel();
  }

  elements.sessionDrawerToggle.addEventListener("click", () => toggleSessionSidePanel("details"));

  elements.sessionUsageToggle.addEventListener("click", () => toggleSessionSidePanel("usage"));

  elements.sessionPendingToggle.addEventListener("click", () => toggleSessionSidePanel("pending"));

  elements.sessionGitToggle.addEventListener("click", () => toggleSessionSidePanel("git"));

  elements.sessionFilesToggle.addEventListener("click", () => toggleSessionSidePanel("files"));

  function closeSessionSidePanel({ restoreFocus = true } = {}) {
    const panel = state.sessionSidePanel;
    if (!panel) return;
    if (panel === "files") return ctx.closeSessionFilePane({ restoreFocus });
    state.sessionSidePanel = null;
    ctx.renderSessionToolWindows();
    if (restoreFocus) {
      const trigger = {git: elements.sessionGitToggle, usage: elements.sessionUsageToggle,
        pending: elements.sessionPendingToggle, details: elements.sessionDrawerToggle}[panel];
      const fallback = compactDockQuery.matches ? elements.sessionToolDockToggle : elements.sessionDrawerToggle;
      (trigger?.getClientRects().length ? trigger : fallback).focus({ preventScroll: true });
    }
  }

  elements.sessionDrawerClose.addEventListener("click", () => closeSessionSidePanel());

  elements.sessionFileRefresh.addEventListener("click", () => void ctx.refreshSessionFileTree());

  elements.sessionFileClose.addEventListener("click", ctx.closeSessionFilePane);

  elements.sessionFileReaderTreeToggle?.addEventListener("click", () => {
    state.sessionFileReaderTreeUserSet = true;
    ctx.filePaneController.toggleSessionFileReaderTree();
  });

  elements.sessionFileReaderClose.addEventListener("click", () => ctx.filePaneController.closeSessionFileReader());

  elements.sessionFileSearchInput.addEventListener("input", () => {
    ctx.filePaneController.updateFileSearch(elements.sessionFileSearchInput.value);
  });


  elements.sessionFileSearchCode.addEventListener("click", () => ctx.filePaneController.openFileCodeSearch());

  elements.sessionFileWrapToggle.addEventListener("click", () => {
    state.sessionFileLineWrapping = !state.sessionFileLineWrapping;
    ctx.filePaneController.setFileCodeLineWrapping(state.sessionFileLineWrapping);
    ctx.renderSessionFileReaderToolbar();
  });

  elements.sessionFileMarkdownToggle?.addEventListener("click", () => void ctx.filePaneController.toggleSessionFileMarkdownView());

  elements.sessionFileCopy.addEventListener("click", ctx.copySessionFileContent);

  elements.sessionFilePreviewReference.addEventListener("click", ctx.addCurrentWorkspaceFileReference);

  elements.sessionFileDownload.addEventListener("click", () => void ctx.downloadSelectedSessionFile());

  bindConsoleSessionListMenu(elements.sessionList, ctx.openSessionActionMenu);

  elements.sessionList.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const loadMoreButton = target?.closest("[data-session-load-more]");
    if (loadMoreButton) {
      const visibility = loadMoreButton.dataset.sessionLoadMore;
      if (visibility === "active" || visibility === "hidden") {
        void ctx.loadAllConsoleSessionPages(visibility);
      }
      return;
    }
    const menuButton = target?.closest("[data-session-menu-id]");
    if (menuButton) {
      ctx.openSessionActionMenu(menuButton.dataset.sessionMenuId || "", menuButton);
      return;
    }
    const hiddenToggle = target?.closest("[data-hidden-sessions-toggle]");
    if (hiddenToggle) {
      state.hiddenSessionsExpanded = !state.hiddenSessionsExpanded;
      ctx.renderSessionList();
      return;
    }
    const sessionButton = target?.closest("[data-session-id]");
    if (sessionButton) {
      void ctx.selectSession(sessionButton.dataset.sessionId || "");
    }
  });

  elements.sessionListCollapseButton.addEventListener("click", () => {
    if (ctx.isCompactSessionViewport()) {
      state.sessionListCompactOpen = false;
      ctx.closeSessionActionMenu();
      ctx.renderSessionWorkbench();
      return;
    }
    ctx.setSessionListCollapsed(true);
  });

  elements.sessionListExpandButton.addEventListener("click", () => {
    if (ctx.isCompactSessionViewport()) {
      state.sessionListCompactOpen = true;
      ctx.renderSessionWorkbench();
      return;
    }
    ctx.setSessionListCollapsed(false);
  });

  elements.sessionTabs?.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const closeButton = target?.closest("[data-session-tab-close]");
    if (closeButton) {
      ctx.closeConsoleSessionTab(closeButton.dataset.sessionTabClose || "");
      return;
    }
    const activateButton = target?.closest("[data-session-tab-id]");
    if (activateButton) {
      void ctx.selectSession(activateButton.dataset.sessionTabId || "");
    }
  });

  elements.sessionActionMenu.addEventListener("click", (event) => {
    const target = event.target instanceof Element
      ? event.target.closest("[data-session-action]")
      : null;
    if (!target || target.disabled || state.sessionMutationLoading) {
      return;
    }
    const session = state.sessions.find(
      (item) => item.id === target.dataset.sessionId,
    );
    if (!session) {
      ctx.closeSessionActionMenu();
      return;
    }
    if (target.dataset.sessionAction === "branch") {
      ctx.closeSessionActionMenu(true);
      void ctx.sessionBranchController.choose(session);
      return;
    }
    if (target.dataset.sessionAction === "unhide") {
      ctx.closeSessionActionMenu();
      void ctx.unhideConsoleSession(session);
      return;
    }
    if (target.dataset.sessionAction === "pin" || target.dataset.sessionAction === "unpin") {
      const pinned = target.dataset.sessionAction === "pin";
      ctx.closeSessionActionMenu();
      void ctx.setConsoleSessionPinned(session, pinned);
      return;
    }
    if (
      target.dataset.sessionAction === "hide"
      || target.dataset.sessionAction === "delete"
      || target.dataset.sessionAction === "rename"
    ) {
      ctx.openSessionActionDialog(target.dataset.sessionAction, session);
    }
  });

  elements.sessionActionDialogClose.addEventListener("click", ctx.closeSessionActionDialog);

  elements.sessionActionDialogCancel.addEventListener("click", ctx.closeSessionActionDialog);

  elements.sessionActionDialogConfirm.addEventListener("click", () => {
    void ctx.confirmSessionAction();
  });

  elements.sessionActionNameInput.addEventListener("input", () => {
    state.sessionActionDialog.displayName = elements.sessionActionNameInput.value;
  });

  elements.sessionActionNameInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void ctx.confirmSessionAction();
    }
  });

  elements.sessionActionNameClear.addEventListener("click", () => {
    state.sessionActionDialog.displayName = "";
    elements.sessionActionNameInput.value = "";
    elements.sessionActionNameInput.focus();
  });

  elements.sessionActionDialog.addEventListener("click", (event) => {
    if (event.target === elements.sessionActionDialog) {
      ctx.closeSessionActionDialog();
    }
  });

  elements.sessionListSearchToggle.addEventListener("click", () => {
    ctx.setSessionListSearchOpen(true, { focus: true });
  });

  elements.sessionListSearchClose.addEventListener("click", () => {
    ctx.setSessionListSearchOpen(false, { clear: true, restoreFocus: true });
  });

  elements.sessionSearchInput.addEventListener("input", () => {
    state.sessionSearch = elements.sessionSearchInput.value;
    ctx.renderSessionList();
    window.clearTimeout(state.sessionSearchTimer);
    state.sessionSearchTimer = window.setTimeout(() => {
      state.sessionSearchTimer = 0;
      resetConsoleSessionPagination(
        state.sessionPagination,
        state.sessionSearch,
      );
      void ctx.loadSessions({ listOnly: true, skipAutoSelect: true });
    }, 200);
  });

  elements.sessionSearchInput.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    ctx.setSessionListSearchOpen(false, { clear: true, restoreFocus: true });
  });

  elements.sessionMessageFilterToggle.addEventListener("click", () => {
    ctx.setSessionMessageFilterMenuOpen(!state.sessionMessageFilterMenuOpen);
  });

  elements.sessionMessageFilterMenu.addEventListener("click", (event) => {
    const button = event.target instanceof Element
      ? event.target.closest("[data-message-filter]")
      : null;
    if (!button) {
      return;
    }
    state.sessionMessageFilter = button.dataset.messageFilter || "all";
    state.sessionMessageSearchCurrentKey = "";
    state.sessionMessageFilterMenuOpen = false;
    ctx.syncActiveSessionMessageToolState();
    ctx.renderSessionMessages();
    if (state.sessionMessageSearch) {
      ctx.scrollToCurrentSessionMessageSearchResult();
    }
  });

  elements.sessionMessageSearchToggle.addEventListener("click", ctx.openSessionMessageSearch);

  elements.sessionMessageSearchInput.addEventListener("input", ctx.handleSessionMessageSearchInput);

  elements.sessionMessageSearchInput.addEventListener("keydown", ctx.handleSessionMessageSearchKeydown);

  elements.sessionMessageSearchPrevious.addEventListener("click", () => {
    ctx.selectSessionMessageSearchResult(-1);
  });

  elements.sessionMessageSearchNext.addEventListener("click", () => {
    ctx.selectSessionMessageSearchResult(1);
  });

  elements.sessionMessageSearchClose.addEventListener("click", () => {
    ctx.closeSessionMessageSearch();
  });

  elements.sessionHistoryButton.addEventListener("click", ctx.handleSessionHistoryButton);

  elements.sessionMessages.addEventListener("scroll", ctx.handleSessionMessagesScroll, { passive: true });

  ctx.sessionMessageScrollController.attach();

  elements.sessionAgentDetailClose.addEventListener("click", () => ctx.closeSessionAgentDetail());

  elements.sessionAgentDetailLoadOlder.addEventListener("click", () => {
    void ctx.loadOlderSessionAgentDetailEvents();
  });

  elements.sessionAgentDetailLatest.addEventListener("click", () => {
    void ctx.loadLatestSessionAgentDetailEvents();
  });

  elements.sessionAgentDetailBody.addEventListener("scroll", () => {
    if (
      elements.sessionAgentDetailBody.scrollTop <= SESSION_HISTORY_TOP_THRESHOLD_PX
      && state.sessionAgentDetailHasMore
      && !state.sessionAgentDetailLoadingOlder
    ) {
      void ctx.loadOlderSessionAgentDetailEvents();
    }
  }, { passive: true });

  elements.sessionInputForm.addEventListener("submit", ctx.submitSessionInput);

  elements.sessionPromptInput.addEventListener("input", ctx.handleSessionPromptInput);

  elements.sessionPromptInput.addEventListener("keydown", ctx.handleSessionPromptKeydown);

  elements.sessionPromptInput.addEventListener("paste", ctx.handleSessionPromptPaste);

  elements.sessionContextMenuButton.addEventListener("click", ctx.toggleSessionContextMenu);

  elements.sessionAttachmentButton.addEventListener("click", () => {
    ctx.closeSessionContextMenu();
    elements.sessionAttachmentInput.click();
  });

  elements.sessionAttachmentInput.addEventListener("change", () => {
    ctx.addSessionAttachments(elements.sessionAttachmentInput.files);
    elements.sessionAttachmentInput.value = "";
  });

  elements.sessionReferenceButton.addEventListener("click", () => {
    ctx.closeSessionContextMenu();
    ctx.openSessionReferenceBrowser();
  });

  elements.sessionPendingContext.addEventListener("click", ctx.handleSessionPendingContextClick);

  elements.sessionInputBox.addEventListener("dragover", ctx.handleSessionInputDragOver);

  elements.sessionInputBox.addEventListener("dragleave", ctx.handleSessionInputDragLeave);

  elements.sessionInputBox.addEventListener("drop", ctx.handleSessionInputDrop);

  elements.sessionCreateProvider.addEventListener("change", ctx.handleSessionCreateProviderChange);

  elements.sessionCreateModel.addEventListener("change", ctx.handleSessionCreateModelChange);

  elements.sessionQuickPrompts.addEventListener("click", ctx.handleSessionQuickPromptsClick);

  elements.sessionQuickPromptInput.addEventListener("keydown", ctx.handleQuickPromptInputKeydown);

  elements.sessionQuickPromptSave.addEventListener("click", ctx.addCustomQuickPrompt);

  elements.sessionQuickPromptCancel.addEventListener("click", ctx.closeQuickPromptForm);

  elements.sessionDiffClose.addEventListener("click", ctx.closeSessionDiff);

  elements.sessionDiffDialog?.addEventListener("click", (event) => {
    if (event.target === elements.sessionDiffDialog) {
      ctx.closeSessionDiff();
    }
  });

  elements.sessionDiffLoadMore.addEventListener("click", ctx.loadSessionDiffChunk);
  Object.assign(ctx, {
    setSessionDockExpanded,
    dismissSessionDock,
    openSessionSidePanel,
    toggleSessionSidePanel,
    closeSessionSidePanel,
  });
}
