/**
 * 会话置顶/重命名/隐藏/删除、消息提交、中断与审批提交。
 */
export function registerConsoleSessionActions(ctx) {
  const {
    CONSOLE_BASE_PATH,
    allowedApprovalDecisions,
    applyConsolePaginatedSessionUpdates,
    beginSessionDetailRequest,
    closeSessionTab,
    createOptimisticSessionInputEntry,
    createSessionChangesWorkbenchState,
    elements,
    imageFeedbackSubmission,
    invalidateCreateDraftSubmission,
    isAssistantSession,
    isCreateDraftTab,
    mergeHistorySessionEvents,
    mergeSessionEventEntries,
    reconcileConsoleSessionSnapshot,
    removeConsolePaginatedSession,
    removeOptimisticSessionInput,
    sessionComposerAction,
    sessionDisplayTitle,
    sessionListMenuReturnTarget,
    state,
    t,
    updateOptimisticSessionInputAttachments,
    uploadConsoleSessionAttachments,
    withConsoleBasePath,
  } = ctx;

  let sessionActionDialogReturnFocus = null;


  function resetSessionActionDialog(restoreFocus = false) {
    state.sessionActionDialog = {
      open: false,
      action: "",
      sessionId: "",
      displayName: "",
      error: "",
    };
    renderSessionActionDialog();
    if (restoreFocus && sessionActionDialogReturnFocus?.isConnected) {
      sessionActionDialogReturnFocus.focus({ preventScroll: true });
    }
    sessionActionDialogReturnFocus = null;
  }


  function openSessionActionDialog(action, session) {
    sessionActionDialogReturnFocus = sessionListMenuReturnTarget(ctx.sessionActionMenuAnchor);
    ctx.closeSessionActionMenu();
    state.sessionActionDialog = {
      open: true,
      action,
      sessionId: session.id,
      displayName: action === "rename"
        ? (session.displayName || sessionDisplayTitle(session))
        : "",
      error: "",
    };
    renderSessionActionDialog();
    requestAnimationFrame(() => {
      if (action === "rename") {
        elements.sessionActionNameInput?.focus({ preventScroll: true });
        elements.sessionActionNameInput?.select();
      } else {
        elements.sessionActionDialogCancel?.focus({ preventScroll: true });
      }
    });
  }


  function closeSessionActionDialog() {
    if (state.sessionMutationLoading) {
      return;
    }
    resetSessionActionDialog(true);
  }


  function renderSessionActionDialog() {
    const dialog = state.sessionActionDialog;
    const open = Boolean(dialog.open);
    elements.sessionActionDialog?.classList.toggle("hidden", !open);
    if (!open) {
      return;
    }

    const deleting = dialog.action === "delete";
    const renaming = dialog.action === "rename";
    elements.sessionActionDialogTitle.textContent = t(renaming
      ? "重命名会话"
      : deleting
        ? "彻底删除会话"
        : "隐藏会话");
    const target = state.sessions.find((item) => item.id === dialog.sessionId)
      || state.sessionTabs.byId.get(dialog.sessionId)?.session;
    const identity = `${target ? sessionDisplayTitle(target) : dialog.sessionId}\n${target?.workspacePath || dialog.sessionId}`;
    elements.sessionActionDialogMessage.textContent = renaming ? "" : `${identity}\n\n${t(deleting
      ? "删除后，这条会话的会话记录、审批记录、输入请求和事件历史都会一起清除，且不能恢复。"
      : "隐藏后，这条会话会从主列表移到“隐藏会话”区域，历史和详情仍会保留。")}`;
    elements.sessionActionDialogMessage.classList.toggle("hidden", renaming);
    elements.sessionActionNameField.classList.toggle("hidden", !renaming);
    elements.sessionActionNameClear.classList.toggle("hidden", !renaming);
    if (renaming && elements.sessionActionNameInput.value !== dialog.displayName) {
      elements.sessionActionNameInput.value = dialog.displayName;
    }
    elements.sessionActionDialogError.textContent = dialog.error || "";
    elements.sessionActionDialogConfirm.textContent = t(state.sessionMutationLoading
      ? "处理中..."
      : renaming
        ? "保存"
        : deleting
          ? "确认删除"
          : "确认隐藏");
    elements.sessionActionDialogConfirm.className = deleting
      ? "danger-button"
      : "primary-button";
    elements.sessionActionDialogConfirm.disabled = state.sessionMutationLoading;
    elements.sessionActionDialogCancel.disabled = state.sessionMutationLoading;
    elements.sessionActionDialogClose.disabled = state.sessionMutationLoading;
  }


  function upsertConsoleSession(nextSession) {
    const tab = state.sessionTabs.byId.get(nextSession.id);
    if (tab) {
      // 先更新 Tab，再统一投影；否则旧 Tab 会覆盖刚收到的 Gateway 权威配置。
      tab.session = reconcileConsoleSessionSnapshot(tab.session, nextSession);
    }
    const update = applyConsolePaginatedSessionUpdates(
      state.sessionPagination,
      [nextSession],
    );
    ctx.projectConsoleSessionPages();
    if (update.requiresRefresh) {
      ctx.scheduleSessionPageReconcile();
    }
  }


  async function setConsoleSessionPinned(session, pinned) {
    if (!session || state.sessionMutationLoading) {
      return;
    }
    state.sessionMutationLoading = true;
    state.sessionMutationError = "";
    ctx.renderSessionList();
    try {
      const action = pinned ? "pin" : "unpin";
      const result = await ctx.requestJson(
        `/sessions/${encodeURIComponent(session.id)}/${action}`,
        { method: "POST" },
      );
      if (!result.session?.id) {
        throw new Error(t(pinned ? "置顶会话响应无效" : "取消置顶响应无效"));
      }
      upsertConsoleSession(result.session);
    } catch (error) {
      state.sessionMutationError = error instanceof Error
        ? error.message
        : t(pinned ? "置顶会话失败" : "取消置顶失败");
    } finally {
      state.sessionMutationLoading = false;
      ctx.renderSessionList();
      ctx.renderSessionTabsNow();
      ctx.renderSessionShell();
    }
  }


  async function renameConsoleSession(session) {
    if (!session || state.sessionMutationLoading) {
      return;
    }
    state.sessionMutationLoading = true;
    state.sessionActionDialog.error = "";
    renderSessionActionDialog();
    try {
      const displayName = String(state.sessionActionDialog.displayName || "").trim();
      const result = await ctx.requestJson(
        `/sessions/${encodeURIComponent(session.id)}/display-name`,
        {
          method: "PATCH",
          body: JSON.stringify({ displayName }),
        },
      );
      if (!result.session?.id) {
        throw new Error(t("重命名会话响应无效"));
      }
      upsertConsoleSession(result.session);
      resetSessionActionDialog();
    } catch (error) {
      state.sessionActionDialog.error = error instanceof Error
        ? error.message
        : t("重命名会话失败");
    } finally {
      state.sessionMutationLoading = false;
      ctx.renderSessionWorkbench();
    }
  }


  function clearSelectedSession(options = {}) {
    const sessionId = state.selectedSessionId;
    if (sessionId && state.sessionTabs.byId.has(sessionId)) {
      closeConsoleSessionTab(sessionId, options);
      return;
    }
    ctx.resetSessionAgentDetailState();
    beginSessionDetailRequest(state);
    ctx.resetSessionPendingContext();
    ctx.branchNavigationRevision += 1;
    ctx.sessionBranchController.navigationChanged();
    state.selectedSessionId = "";
    state.sessionEvents = [];
    ctx.resetSessionPlanState();
    ctx.resetSessionAgentState();
    state.sessionSummary = null;
    state.sessionOverview = null;
    state.sessionChanges = null;
    state.sessionApprovals = [];
    state.sessionInputRequests = [];
    state.sessionTokenUsage = null;
    state.expandedSessionEventIds.clear();
    state.collapsedSessionEventIds.clear();
    state.expandedSessionStageIds.clear();
    state.collapsedSessionStageIds.clear();
    state.sessionDiffDialog.open = false;
    ctx.sessionChangesWorkbenchController.close();
    state.sessionChangesWorkbench = createSessionChangesWorkbenchState();
    ctx.resetSessionFilePane();
    if (options.render !== false) {
      ctx.renderSessionWorkbench();
    }
  }


  function disposeSessionTab(tab) {
    if (isCreateDraftTab(tab)) {
      invalidateCreateDraftSubmission(tab.createDraft);
      state.sessionCreateLoading = false;
      state.sessionCreateOpen = false;
      return;
    }
    if (!tab) {
      return;
    }
    ctx.closeSessionSocket(tab.id, { permanent: true });
    ctx.generatedImageController.disposeSession(tab.id);
    if (tab.filePreviewUrl) {
      URL.revokeObjectURL(tab.filePreviewUrl);
      tab.filePreviewUrl = "";
    }
  }


  function closeConsoleSessionTab(sessionId, options = {}) {
    if (isCreateDraftTab(ctx.sessionTabFor(sessionId)) && !options.discardDraft) {
      void ctx.closeSessionCreatePanel();
      return;
    }
    const wasActive = state.sessionTabs.activeId === sessionId;
    if (wasActive) {
      ctx.resetSessionAgentDetailState();
      ctx.captureActiveSessionTab();
    }
    const closed = closeSessionTab(state.sessionTabs, sessionId);
    if (!closed.closed) {
      return;
    }
    disposeSessionTab(closed.tab);
    ctx.persistSessionTabs();
    const nextTab = ctx.activeSessionTab();
    if (nextTab && wasActive) {
      ctx.restoreSessionTab(nextTab);
    } else if (!nextTab) {
      state.sessionSidePanel = null;
      ctx.branchNavigationRevision += 1;
      ctx.sessionBranchController.navigationChanged();
      state.selectedSessionId = "";
      beginSessionDetailRequest(state);
      ctx.resetSessionPendingContext();
      state.sessionEvents = [];
      ctx.resetSessionPlanState();
      ctx.resetSessionAgentState();
      state.sessionSummary = null;
      state.sessionOverview = null;
      state.sessionChanges = null;
      state.sessionApprovals = [];
      state.sessionInputRequests = [];
      state.sessionTokenUsage = null;
      ctx.sessionChangesWorkbenchController.close();
      state.sessionChangesWorkbench = createSessionChangesWorkbenchState();
      state.expandedSessionEventIds = new Set();
      state.collapsedSessionEventIds = new Set();
      state.expandedSessionStageIds = new Set();
      state.collapsedSessionStageIds = new Set();
      ctx.resetSessionFilePane();
    }
    if (options.render !== false) {
      ctx.renderSessionList();
      ctx.renderSessionWorkbench();
    }
    if (nextTab && !isCreateDraftTab(nextTab) && wasActive && nextTab.loaded) {
      const viewport = {
        ...ctx.captureSessionMessageViewport(),
        preserveVisibleMessageAnchor: false,
        nearBottom: false,
        scrollTop: nextTab.scrollTop || 0,
      };
      requestAnimationFrame(() => {
        ctx.restoreSessionMessageViewport(viewport);
        ctx.resizeSessionPromptInput();
      });
    }
    if (nextTab && !nextTab.loaded) {
      void ctx.loadSelectedSession({ silent: true });
    }
  }


  function closeAllSessionTabs() {
    ctx.workspaceGitController.deactivate();
    ctx.resetSessionFilePane();
    ctx.sessionChangesWorkbenchController.close();
    state.sessionChangesWorkbench = createSessionChangesWorkbenchState();
    ctx.captureActiveSessionTab();
    for (const sessionId of [...state.sessionTabs.order]) {
      const tab = state.sessionTabs.byId.get(sessionId);
      disposeSessionTab(tab);
    }
    state.sessionTabs.order = [];
    state.sessionTabs.byId.clear();
    state.sessionTabs.activeId = "";
    ctx.persistSessionTabs();
    state.sessionSidePanel = null;
    state.selectedSessionId = "";
  }


  async function hideConsoleSession(session) {
    if (!session || state.sessionMutationLoading) {
      return;
    }
    state.sessionMutationLoading = true;
    state.sessionMutationError = "";
    state.sessionActionDialog.error = "";
    renderSessionActionDialog();
    try {
      const result = await ctx.requestJson(
        `/sessions/${encodeURIComponent(session.id)}/hide`,
        { method: "POST" },
      );
      if (!result.session?.id) {
        throw new Error(t("隐藏会话响应无效"));
      }
      upsertConsoleSession(result.session);
      if (state.selectedSessionId === session.id) {
        clearSelectedSession({ render: false });
      }
      resetSessionActionDialog();
    } catch (error) {
      state.sessionActionDialog.error = error instanceof Error
        ? error.message
        : t("隐藏会话失败");
    } finally {
      state.sessionMutationLoading = false;
      ctx.renderSessionWorkbench();
    }
  }


  async function unhideConsoleSession(session) {
    if (!session || state.sessionMutationLoading) {
      return;
    }
    state.sessionMutationLoading = true;
    state.sessionMutationError = "";
    ctx.renderSessionList();
    try {
      const result = await ctx.requestJson(
        `/sessions/${encodeURIComponent(session.id)}/unhide`,
        { method: "POST" },
      );
      if (!result.session?.id) {
        throw new Error(t("恢复会话响应无效"));
      }
      upsertConsoleSession(result.session);
    } catch (error) {
      state.sessionMutationError = error instanceof Error
        ? error.message
        : t("恢复会话失败");
    } finally {
      state.sessionMutationLoading = false;
      ctx.renderSessionList();
    }
  }


  async function deleteConsoleSession(session) {
    if (!session || state.sessionMutationLoading) {
      return;
    }
    state.sessionMutationLoading = true;
    state.sessionMutationError = "";
    state.sessionActionDialog.error = "";
    renderSessionActionDialog();
    try {
      await ctx.requestJson(`/sessions/${encodeURIComponent(session.id)}`, {
        method: "DELETE",
      });
      if (state.sessionTabs.byId.has(session.id)) {
        closeConsoleSessionTab(session.id, { render: false });
      } else if (state.selectedSessionId === session.id) {
        clearSelectedSession({ render: false });
      }
      removeConsolePaginatedSession(state.sessionPagination, session.id);
      ctx.projectConsoleSessionPages();
      ctx.scheduleSessionPageReconcile();
      resetSessionActionDialog();
    } catch (error) {
      state.sessionActionDialog.error = error instanceof Error
        ? error.message
        : t("删除会话失败");
    } finally {
      state.sessionMutationLoading = false;
      ctx.renderSessionWorkbench();
    }
  }


  async function confirmSessionAction() {
    const dialog = state.sessionActionDialog;
    const session = state.sessions.find((item) => item.id === dialog.sessionId);
    if (!session) {
      resetSessionActionDialog(true);
      return;
    }
    if (dialog.action === "hide") {
      await hideConsoleSession(session);
      return;
    }
    if (dialog.action === "delete") {
      await deleteConsoleSession(session);
      return;
    }
    if (dialog.action === "rename") {
      await renameConsoleSession(session);
    }
  }


  async function submitSessionInput(event) {
    event.preventDefault();
    const session = ctx.selectedSession();
    if (state.sessionImageFeedback?.sessionId && state.sessionImageFeedback.sessionId !== session?.id) return;
    const submission = imageFeedbackSubmission(elements.sessionPromptInput.value, state.sessionImageFeedback, session?.id);
    const prompt = submission.prompt;
    const composer = sessionComposerAction({
      sessionStatus: session?.status || "",
      prompt,
      canContinue: ctx.canContinueSession(session),
      capabilities: ctx.sessionProviderCapabilities(session),
      loading: state.sessionActionLoading,
      runtimeConfigSaving: state.sessionRuntimeConfigSaving,
    });
    if (!session || composer.buttonDisabled) {
      return;
    }
    ctx.closeSessionContextMenu();
    if (composer.action === "interrupt") {
      await interruptSelectedSession();
      return;
    }
    const submittedSessionId = session.id;
    const submittedTab = ctx.sessionTabFor(submittedSessionId);
    const pendingAttachments = [...state.sessionPendingAttachments, ...submission.files];
    const assistant = isAssistantSession(session);
    const pendingWorkspaceFileRefs = assistant
      ? []
      : state.sessionPendingWorkspaceFileRefs.slice();
    const endpoint = session.status === "running" || session.status === "starting" ? "steer" : "turns";
    state.sessionActionLoading = true;
    state.sessionAttachmentUploading = pendingAttachments.length > 0;
    const optimisticInputId = globalThis.crypto?.randomUUID?.()
      || `session-input-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    if (submittedTab) {
      const optimisticEntry = createOptimisticSessionInputEntry({
        id: optimisticInputId,
        sessionId: submittedSessionId,
        prompt,
        workspaceFileRefs: pendingWorkspaceFileRefs,
      });
      if (submittedTab.historyMode) {
        submittedTab.events = mergeHistorySessionEvents(
          submittedTab.events,
          [optimisticEntry],
        ).events;
      } else {
        ctx.applyLatestSessionEventWindow(
          submittedTab,
          mergeSessionEventEntries(submittedTab.events, [optimisticEntry]),
        );
      }
      if (state.sessionTabs.activeId === submittedSessionId) {
        ctx.syncRealtimeTabToProjection(submittedTab);
        ctx.scheduleSessionRealtimeRender(submittedSessionId);
      }
    }
    ctx.renderSessionShell();
    try {
      // 附件先落到会话工作区，再把轻量元数据随本轮请求提交。
      const uploadedAttachments = await uploadConsoleSessionAttachments({
        token: state.token,
        sessionId: submittedSessionId,
        files: pendingAttachments,
        fetchImpl: ctx.consoleE2eeTransport.fetch,
        onUnauthorized: () => ctx.showLogin(t("登录已失效，请重新登录。")),
        resolvePath: (path) => withConsoleBasePath(path, CONSOLE_BASE_PATH),
      });
      if (submittedTab) {
        submittedTab.events = updateOptimisticSessionInputAttachments(
          submittedTab.events,
          optimisticInputId,
          uploadedAttachments,
        );
        if (state.sessionTabs.activeId === submittedSessionId) {
          ctx.syncRealtimeTabToProjection(submittedTab);
          ctx.scheduleSessionRealtimeRender(submittedSessionId);
        }
      }
      await ctx.requestJson(`/sessions/${encodeURIComponent(submittedSessionId)}/${endpoint}`, {
        method: "POST",
        body: JSON.stringify({
          prompt,
          ...(endpoint === "steer" ? { clientUserMessageId: optimisticInputId,
            ...(session.provider === "pi-agent" ? { deliveryMode: "steer" } : {}) } : {}),
          ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
          ...(pendingWorkspaceFileRefs.length > 0
            ? { workspaceFileRefs: pendingWorkspaceFileRefs }
            : {}),
        }),
      });
      if (submittedTab) {
        submittedTab.draft = "";
        submittedTab.pendingAttachments = [];
        submittedTab.imageFeedback = null;
        submittedTab.pendingWorkspaceFileRefs = [];
      }
      if (state.selectedSessionId === submittedSessionId) {
        elements.sessionPromptInput.value = "";
        ctx.resetSessionPendingContext();
        ctx.resizeSessionPromptInput();
      }
      await ctx.loadSessions({ listOnly: true });
      await ctx.loadSelectedSession();
    } catch (error) {
      if (submittedTab) {
        submittedTab.events = removeOptimisticSessionInput(
          submittedTab.events,
          optimisticInputId,
        );
        if (state.sessionTabs.activeId === submittedSessionId) {
          ctx.syncRealtimeTabToProjection(submittedTab);
          ctx.scheduleSessionRealtimeRender(submittedSessionId);
        }
      }
      if (!(error instanceof Error) || error.message !== "unauthorized") {
        ctx.showSessionNotice(error instanceof Error ? error.message : t("提交失败"), "risk");
      }
    } finally {
      state.sessionActionLoading = false;
      state.sessionAttachmentUploading = false;
      ctx.renderSessionWorkbench();
    }
  }


  async function interruptSelectedSession() {
    const session = ctx.selectedSession();
    if (
      !session
      || !ctx.sessionProviderCapabilities(session).actions.interrupt
      || state.sessionActionLoading
    ) {
      return;
    }
    ctx.closeSessionContextMenu();
    state.sessionActionLoading = true;
    ctx.renderSessionShell();
    try {
      await ctx.requestJson(`/sessions/${encodeURIComponent(session.id)}/interrupt`, { method: "POST" });
      await ctx.loadSessions({ listOnly: true });
      await ctx.loadSelectedSession();
    } catch (error) {
      ctx.showSessionNotice(error instanceof Error ? error.message : t("中断失败"), "risk");
    } finally {
      state.sessionActionLoading = false;
      ctx.renderSessionWorkbench();
    }
  }


  async function resolveApproval(approvalId, decision) {
    const session = ctx.selectedSession();
    const approval = state.sessionApprovals.find((item) => item.id === approvalId);
    if (!session || !allowedApprovalDecisions(approval).includes(decision)) {
      return;
    }
    try {
      const payload = await ctx.requestJson(`/sessions/${encodeURIComponent(session.id)}/approvals/${encodeURIComponent(approvalId)}/resolve`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      state.sessionApprovals = state.sessionApprovals.map((item) => item.id === approvalId ? payload.approval : item);
      ctx.renderSessionWorkbench();
    } catch (error) {
      ctx.showSessionNotice(error instanceof Error ? error.message : t("授权处理失败"), "risk");
    }
  }


  async function resolveInputRequest(requestId, answers, options = {}) {
    const sessionId = options.sessionId || ctx.selectedSession()?.id;
    if (!sessionId) throw new Error(t("会话已关闭"));
    const payload = await ctx.requestJson('/sessions/' + encodeURIComponent(sessionId) + '/input-requests/' + encodeURIComponent(requestId) + '/resolve', {
      method: "POST",
      body: JSON.stringify({ answers, submissionId: options.submissionId,
        skippedQuestionIds: options.skippedQuestionIds, continueAfterTurn: options.continueAfterTurn, cancel: options.cancel }),
    });
    const tab = state.sessionTabs.byId.get(sessionId);
    if (tab) tab.inputRequests = [payload.request, ...tab.inputRequests.filter((item) => item.id !== requestId)];
    if (state.selectedSessionId === sessionId) {
      state.sessionInputRequests = [payload.request, ...state.sessionInputRequests.filter((item) => item.id !== requestId)];
      ctx.renderSessionWorkbench();
    }
    return payload.request;
  }
  Object.assign(ctx, {
    resetSessionActionDialog,
    openSessionActionDialog,
    closeSessionActionDialog,
    renderSessionActionDialog,
    upsertConsoleSession,
    setConsoleSessionPinned,
    renameConsoleSession,
    clearSelectedSession,
    disposeSessionTab,
    closeConsoleSessionTab,
    closeAllSessionTabs,
    hideConsoleSession,
    unhideConsoleSession,
    deleteConsoleSession,
    confirmSessionAction,
    submitSessionInput,
    interruptSelectedSession,
    resolveApproval,
    resolveInputRequest,
  });
}
