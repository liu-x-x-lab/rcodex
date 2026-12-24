/**
 * 新建会话面板状态与创建提交流程。
 */
export function registerConsoleSessionCreate(ctx) {
  const {
    CREATE_DRAFT_TAB_ID,
    SESSION_CREATE_TYPE_KEY,
    assistantSessionCapability,
    assistantSessionCapabilityMessage,
    beginCreateDraftSubmission,
    buildSessionCreatePayload,
    createSessionCreateDraft,
    el,
    elements,
    finishCreateDraftSubmission,
    importableWorkspacePathDisplay,
    isCreateDraftDirty,
    isCreateDraftTab,
    isCurrentCreateDraftSubmission,
    normalizeSessionType,
    openCreateDraftTab,
    reconcileCreateDraftDefaults,
    replaceCreateDraftTab,
    resetSessionCreationRuntime,
    setStorageValue,
    state,
    t,
    updateCreateDraft,
  } = ctx;

  // Markdown 渲染已拆分到 console-markdown.js
  function defaultCreateWorkspace() {
    const selected = ctx.selectedSession();
    if (selected?.workspacePath) {
      return selected.workspacePath;
    }
    return state.summary?.workspaces?.[0]?.id || "";
  }


  function currentAssistantSessionCapability() {
    return assistantSessionCapability(state.protocolCapabilities);
  }


  function setSessionCreateType(value) {
    if (state.sessionCreateLoading) {
      return;
    }
    const sessionType = normalizeSessionType(value);
    const capability = currentAssistantSessionCapability();
    if (sessionType === "assistant" && !capability.supported) {
      elements.sessionCreateError.textContent = state.protocolCapabilitiesLoaded
        ? t(assistantSessionCapabilityMessage(capability))
        : t("正在确认日常助手能力，请稍后再试。");
      return;
    }
    state.sessionCreateType = sessionType;
    setStorageValue(globalThis.localStorage, SESSION_CREATE_TYPE_KEY, sessionType);
    elements.sessionCreateError.textContent = "";
    renderSessionCreatePanel();
    void ctx.sessionAgentPresetController.sync();
  }


  function renderSessionCreatePanel() {
    const draft = state.sessionTabs.byId.get(CREATE_DRAFT_TAB_ID)?.createDraft;
    const previousFields = draft ? captureCreateDraftFields() : null;
    const assistant = state.sessionCreateType === "assistant";
    const capability = currentAssistantSessionCapability();
    const sessionCreateTypeButtons = [
      elements.sessionCreateTypeDevelopment,
      elements.sessionCreateTypeAssistant,
    ].filter(Boolean);
    elements.sessionCreateDialog?.classList.toggle("hidden", !state.sessionCreateOpen);
    elements.sessionCreateDialog?.setAttribute("aria-hidden", state.sessionCreateOpen ? "false" : "true");
    elements.sessionCreateToggle?.setAttribute("aria-expanded", state.sessionCreateOpen ? "true" : "false");
    for (const button of sessionCreateTypeButtons) {
      const buttonType = normalizeSessionType(button.dataset.sessionType);
      const unsupportedAssistant = buttonType === "assistant" && !capability.supported;
      button.disabled = state.sessionCreateLoading || unsupportedAssistant;
      button.setAttribute("aria-checked", buttonType === state.sessionCreateType ? "true" : "false");
      button.setAttribute("aria-disabled", button.disabled ? "true" : "false");
      button.title = unsupportedAssistant
        ? state.protocolCapabilitiesLoaded
          ? t(assistantSessionCapabilityMessage(capability))
          : t("正在确认日常助手能力")
        : "";
    }
    if (elements.sessionCreateSubmit) {
      elements.sessionCreateSubmit.disabled = state.sessionCreateLoading
        || ctx.sessionAgentPresetController.isLoading()
        || (Array.isArray(state.summary?.models?.providers) && !ctx.selectedSessionCreateProvider());
      document.getElementById("sessionCreateSubmitLabel").textContent = t(state.sessionCreateLoading ? "创建中" : "发送");
    }
    elements.sessionCreateWorkspaceField?.classList.toggle("hidden", assistant);
    elements.sessionCreateProviderField?.classList.remove("hidden");
    elements.sessionCreateWorkspace.required = !assistant;
    elements.sessionCreateWorkspace.disabled = assistant || state.sessionCreateLoading;
    elements.sessionWorkspacePickerOpen.disabled = assistant || state.sessionCreateLoading;
    elements.sessionCreateProvider.disabled = state.sessionCreateLoading;
    elements.sessionCreateModel.disabled = state.sessionCreateLoading;
    elements.sessionCreateReasoning.disabled = state.sessionCreateLoading;
    elements.sessionCreateSpeed.disabled = state.sessionCreateLoading;
    elements.sessionCreatePermission.disabled = state.sessionCreateLoading;
    // 提交中保持可读但不可改，避免请求快照与界面显示不一致。
    elements.sessionCreatePrompt.readOnly = state.sessionCreateLoading;
    elements.sessionCreatePrompt.disabled = false;
    elements.sessionCreatePrompt.placeholder = t(assistant
      ? "输入你想了解的内容"
      : "描述要执行的任务");
    ctx.renderSessionCreateProviderOptions();
    ctx.sessionAgentPresetController.render();
    ctx.renderSessionCreatePermissionOptions();
    ctx.renderSessionCreateModelOptions();
    ctx.renderSessionCreateReasoningOptions();
    ctx.renderSessionCreateSpeedOptions();
    ctx.renderCreateModelPicker();
    ctx.sessionCreateControls.render();
    ctx.workspacePickerController.render();
    ctx.workspaceSuggestionsController.render();
    if (draft) reconcileCreateDraftDefaults(draft, previousFields, captureCreateDraftFields());
  }


  function captureCreateDraftFields() {
    return {
      prompt: elements.sessionCreatePrompt.value,
      workspacePath: elements.sessionCreateWorkspace.value,
      sessionType: state.sessionCreateType,
      provider: elements.sessionCreateProvider.value,
      model: elements.sessionCreateModel.value,
      permission: elements.sessionCreatePermission.value,
      reasoning: elements.sessionCreateReasoning.value,
      speed: elements.sessionCreateSpeed.value,
      agentPreset: elements.sessionCreateAgentPreset.value,
    };
  }


  function captureCreateDraft() {
    const tab = state.sessionTabs.byId.get(CREATE_DRAFT_TAB_ID);
    if (tab?.createDraft && !tab.createDraft.submissionToken) {
      updateCreateDraft(tab.createDraft, captureCreateDraftFields());
    }
    return tab;
  }


  function openSessionCreatePanel(workspacePath = "") {
    const defaultWorkspace = workspacePath || defaultCreateWorkspace();
    ctx.captureActiveSessionTab();
    const opened = openCreateDraftTab(state.sessionTabs);
    if (!opened.ok) {
      return;
    }
    if (opened.evictedTab) ctx.disposeSessionTab(opened.evictedTab);
    if (opened.created) {
      // 表单 DOM 只有一份，新草稿必须显式清空上一份草稿留下的正文和参数。
      resetSessionCreationRuntime(elements);
      elements.sessionCreatePrompt.value = "";
      elements.sessionCreatePermission.value = "";
      elements.sessionCreateAgentPreset.value = "";
      elements.sessionCreateWorkspace.value = defaultWorkspace;
      if (workspacePath) state.sessionCreateType = "development";
      elements.sessionCreateError.textContent = "";
      ctx.sessionAgentPresetController.reset();
    } else if (workspacePath && workspacePath !== elements.sessionCreateWorkspace.value) {
      ctx.showSessionNotice(t("已保留现有草稿；可在工作区输入框中切换项目。"));
    }
    ctx.restoreSessionTab(opened.tab);
    state.sessionImportOpen = false;
    if (state.view !== "sessions") ctx.applyView("sessions");
    ctx.renderSessionWorkbench();
    if (opened.created) opened.tab.createDraft = createSessionCreateDraft(captureCreateDraftFields());
    ctx.persistSessionTabs();
    void ctx.sessionAgentPresetController.sync();
    requestAnimationFrame(() => {
      if (state.view !== "sessions" || !state.sessionCreateOpen
        || elements.sessionCreateDialog?.contains(document.activeElement)) return;
      elements.sessionCreatePrompt?.focus({ preventScroll: true });
    });
  }


  async function closeSessionCreatePanel(restoreFocus = true) {
    const tab = captureCreateDraft();
    if (!tab || state.sessionCreateLoading) return;
    if (isCreateDraftDirty(tab.createDraft)) {
      const accepted = await ctx.confirmDialogController.confirmAction({
        title: t("放弃新会话草稿？"),
        message: t("尚未发送的内容和设置将被丢弃。"),
        confirmLabel: t("放弃草稿"), tone: "danger",
      });
      if (!accepted || state.sessionTabs.byId.get(tab.id) !== tab || state.sessionCreateLoading) return;
    }
    ctx.workspacePickerController.close(false);
    ctx.sessionCreateModelPicker.close(false);
    ctx.sessionAgentPresetController.reset();
    resetSessionCreationRuntime(elements);
    elements.sessionCreatePrompt.value = "";
    elements.sessionCreateError.textContent = "";
    // 最后一个草稿关闭后会创建新的空白页；先清理旧 DOM，避免再清掉新页的默认配置。
    ctx.closeConsoleSessionTab(tab.id, { discardDraft: true });
    renderSessionCreatePanel();
    if (restoreFocus && !isCreateDraftTab(ctx.activeSessionTab())) {
      requestAnimationFrame(() => elements.sessionCreateToggle?.focus({ preventScroll: true }));
    }
  }


  function providerLabel(provider) {
    switch (provider) {
      case "claude-code":
        return "Claude Code";
      case "deepseek-harness":
        return "DeepSeek Harness";
      case "pi-agent":
        return "PI Agent";
      case "antigravity":
        return "Antigravity CLI";
      case "deveco-code":
        return "DevEco Code";
      case "codex":
        return "Codex";
      default:
        return "AI";
    }
  }


  function createWorkspacePathLabel(className, path, fallback = "未设置工作区路径") {
    const normalized = path ? importableWorkspacePathDisplay(path) : "";
    const fullPath = normalized || t(fallback);
    const label = el("span", `${className} workspace-path-leading-ellipsis`);
    label.title = fullPath;
    label.setAttribute("aria-label", fullPath);
    const content = document.createElement("bdi");
    content.dir = "ltr";
    content.textContent = fullPath;
    label.append(content);
    return label;
  }


  // 导入面板已拆分到 console-import-panel.js
  async function createSession(event) {
    event.preventDefault();
    if (state.sessionCreateLoading || ctx.sessionAgentPresetController.isLoading()) {
      if (ctx.sessionAgentPresetController.isLoading()) {
        elements.sessionCreateError.textContent = t("正在加载 Agent 模式，请稍后再试。");
      }
      return;
    }
    const draftTab = captureCreateDraft();
    if (!draftTab || !state.token || !state.sessionCreateOpen) return;
    const assistant = state.sessionCreateType === "assistant";
    const workspacePath = elements.sessionCreateWorkspace.value.trim();
    const prompt = elements.sessionCreatePrompt.value;
    // 校验只判断是否为空；正文中的缩进、空行和首尾空白都属于用户输入。
    if (!prompt.trim() || (!assistant && !workspacePath)) {
      elements.sessionCreateError.textContent = assistant
        ? t("请输入你想了解的内容。")
        : t("请填写工作区和需求内容。");
      return;
    }
    const capability = currentAssistantSessionCapability();
    if (assistant && !capability.supported) {
      elements.sessionCreateError.textContent = t(assistantSessionCapabilityMessage(capability));
      return;
    }
    const selectedProvider = ctx.selectedSessionCreateProvider();
    if (Array.isArray(state.summary?.models?.providers) && !selectedProvider) {
      elements.sessionCreateError.textContent = t("原 Provider 不可用，请重新选择。");
      return;
    }
    if (!elements.sessionCreateModel.value && selectedProvider?.defaultModelSource === "unconfigured") {
      elements.sessionCreateError.textContent = t("请先设置默认模型或选择本次模型");
      return;
    }
    const payload = buildSessionCreatePayload({
      sessionType: state.sessionCreateType,
      workspacePath,
      prompt,
      provider: selectedProvider?.provider || elements.sessionCreateProvider.value || "codex",
      providerConfigId: selectedProvider?.providerConfigId,
      agentPreset: ctx.sessionAgentPresetController.value(),
      permissionMode: elements.sessionCreatePermission.value,
      model: elements.sessionCreateModel.value,
      reasoningEffort: elements.sessionCreateReasoning.value,
      serviceTier: elements.sessionCreateSpeed.value,
    });

    const submission = beginCreateDraftSubmission(draftTab.createDraft);
    if (!submission) return;
    const loginToken = state.token;
    const isCurrent = () => state.token === loginToken
      && state.sessionTabs.byId.get(draftTab.id) === draftTab
      && isCurrentCreateDraftSubmission(draftTab.createDraft, submission);
    state.sessionCreateLoading = true;
    elements.sessionCreateError.textContent = "";
    renderSessionCreatePanel();
    ctx.renderSessionTabsNow();
    try {
      const result = await ctx.requestJson("/sessions", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (!isCurrent()) return;
      const session = result.session;
      if (!session?.id) throw new Error(t("创建结果缺少会话 ID"));
      const wasActive = ctx.activeSessionTab() === draftTab;
      const replaced = replaceCreateDraftTab(state.sessionTabs, draftTab, session);
      if (!replaced.ok) return;
      finishCreateDraftSubmission(draftTab.createDraft, submission);
      state.sessionCreateLoading = false;
      state.sessionCreateOpen = false;
      // 取得真实 ID 即完成转化，详情失败不能重新创建；后台成功也不抢当前标签。
      ctx.upsertConsoleSession(session);
      elements.sessionCreatePrompt.value = "";
      if (wasActive) ctx.restoreSessionTab(replaced.tab);
      ctx.persistSessionTabs();
      ctx.renderSessionList();
      ctx.renderSessionWorkbench();
      if (wasActive) void ctx.loadSelectedSession();
    } catch (error) {
      if (!isCurrent()) return;
      elements.sessionCreateError.textContent = error instanceof Error ? error.message : t("创建会话失败");
      if (error instanceof TypeError || error?.name === "AbortError") {
        elements.sessionCreateError.textContent += ` ${t("创建结果未确认，重试可能创建重复会话。")}`;
      }
    } finally {
      if (isCurrent()) {
        finishCreateDraftSubmission(draftTab.createDraft, submission);
        state.sessionCreateLoading = false;
        renderSessionCreatePanel();
        ctx.renderSessionTabsNow();
      }
    }
  }
  Object.assign(ctx, {
    defaultCreateWorkspace,
    currentAssistantSessionCapability,
    setSessionCreateType,
    renderSessionCreatePanel,
    captureCreateDraftFields,
    captureCreateDraft,
    openSessionCreatePanel,
    closeSessionCreatePanel,
    providerLabel,
    createWorkspacePathLabel,
    createSession,
  });
}
