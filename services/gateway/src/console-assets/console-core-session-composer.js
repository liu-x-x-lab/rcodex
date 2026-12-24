/**
 * 会话输入框、附件与文件引用上下文、发送态与上下文窗口用量。
 */
export function registerConsoleSessionComposer(ctx) {
  const {
    addPendingSessionFiles,
    addPendingWorkspaceFileReference,
    clearNode,
    clipboardImageFiles,
    contextWindowUsagePercent,
    el,
    elements,
    formatBytes,
    isAssistantSession,
    sessionComposerAction,
    sessionComposerButtonLabels,
    state,
    t,
    tf,
  } = ctx;

  function resizeSessionPromptInput() {
    const textarea = elements.sessionPromptInput;
    if (!textarea) {
      return;
    }
    textarea.style.height = "auto";
    const computed = window.getComputedStyle(textarea);
    const lineHeight = Number.parseFloat(computed.lineHeight) || 20;
    const paddingTop = Number.parseFloat(computed.paddingTop) || 0;
    const paddingBottom = Number.parseFloat(computed.paddingBottom) || 0;
    const borderTop = Number.parseFloat(computed.borderTopWidth) || 0;
    const borderBottom = Number.parseFloat(computed.borderBottomWidth) || 0;
    const maxHeight = Math.ceil((lineHeight * 5) + paddingTop + paddingBottom + borderTop + borderBottom);
    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? "auto" : "hidden";
  }


  function handleSessionPromptInput() {
    const tab = ctx.activeSessionTab();
    if (tab?.id === state.selectedSessionId) {
      tab.draft = elements.sessionPromptInput.value;
    }
    resizeSessionPromptInput();
    renderSessionComposerAction();
  }


  function isSessionContextMenuOpen() {
    return Boolean(elements.sessionContextMenu)
      && !elements.sessionContextMenu.classList.contains("hidden");
  }


  function setSessionContextMenuOpen(open) {
    if (!elements.sessionContextMenu || !elements.sessionContextMenuButton) {
      return;
    }
    const nextOpen = Boolean(open) && !elements.sessionContextMenuButton.disabled;
    elements.sessionContextMenu.classList.toggle("hidden", !nextOpen);
    elements.sessionContextMenuButton.setAttribute("aria-expanded", nextOpen ? "true" : "false");
    if (nextOpen) {
      requestAnimationFrame(() => {
        if (isSessionContextMenuOpen()) {
          elements.sessionAttachmentButton?.focus();
        }
      });
    }
  }


  function closeSessionContextMenu() {
    setSessionContextMenuOpen(false);
  }


  function toggleSessionContextMenu() {
    setSessionContextMenuOpen(!isSessionContextMenuOpen());
  }


  function resetSessionPendingContext() {
    state.sessionPendingAttachments = [];
    state.sessionImageFeedback = null;
    state.sessionPendingWorkspaceFileRefs = [];
    state.sessionAttachmentUploading = false;
    if (elements.sessionAttachmentInput) {
      elements.sessionAttachmentInput.value = "";
    }
    elements.sessionInputBox?.classList.remove("drag-active");
  }


  function workspaceReferenceErrorMessage(error) {
    switch (error) {
      case "too_many_references":
        return t("最多引用 5 个工作区文件。");
      case "reference_too_large":
        return t("单个引用文件不能超过 1 MB。");
      case "references_too_large":
        return t("引用文件总大小不能超过 2 MB。");
      default:
        return t("当前文件无法引用。");
    }
  }


  function renderSessionPendingContext() {
    if (!elements.sessionPendingContext) {
      return;
    }
    clearNode(elements.sessionPendingContext);
    const attachments = state.sessionPendingAttachments;
    const feedback = state.sessionImageFeedback;
    const references = isAssistantSession(ctx.selectedSession())
      ? []
      : state.sessionPendingWorkspaceFileRefs;
    elements.sessionPendingContext.classList.toggle(
      "hidden",
      attachments.length === 0 && references.length === 0 && !feedback,
    );

    const appendItem = ({ kind, index, name, detail }) => {
      const item = el("div", `session-pending-item ${kind}`);
      const kindLabel = kind === "image-feedback" ? "图片反馈" : kind === "attachment" ? "附件" : "引用";
      const badge = el("span", "session-pending-badge", t(kindLabel));
      const copy = el("span", "session-pending-copy");
      const title = el("strong", "", name || t("未命名文件"));
      const meta = el("span", "", detail || "");
      title.title = name || "";
      meta.title = detail || "";
      copy.append(title, meta);
      const remove = el("button", "session-pending-remove", "×");
      remove.type = "button";
      remove.dataset.contextKind = kind;
      remove.dataset.contextIndex = String(index);
      remove.disabled = state.sessionActionLoading;
      remove.setAttribute("aria-label", tf("移除{kind} {name}", {
        kind: t(kindLabel),
        name: name || "",
      }).trim());
      item.append(badge, copy, remove);
      elements.sessionPendingContext.append(item);
    };

    attachments.forEach((file, index) => appendItem({
      kind: "attachment",
      index,
      name: file.name,
      detail: `${state.sessionAttachmentUploading ? `${t("正在上传")} · ` : ""}${formatBytes(file.size)}`,
    }));
    if (feedback) appendItem({ kind: "image-feedback", index: 0, name: feedback.note,
      detail: `${feedback.metadata.reference ? t("两张原图") : t("一张原图")} · ${t(feedback.metadata.region ? "已标注区域" : "整张图片")} · ${t("发送时附带")}` });
    references.forEach((reference, index) => appendItem({
      kind: "reference",
      index,
      name: reference.name,
      detail: reference.path,
    }));
  }


  function addSessionAttachments(files) {
    const session = ctx.selectedSession();
    if (!session || state.sessionActionLoading) {
      return;
    }
    const acceptedFiles = Array.from(files || []);
    const remaining = Math.max(0, 5 - state.sessionPendingAttachments.length - (state.sessionImageFeedback?.files.length || 0));
    if (acceptedFiles.length > remaining && state.sessionImageFeedback) {
      ctx.showSessionNotice(t("最多添加 5 个附件，请先移除部分附件再添加图片反馈。"), "risk");
      return;
    }
    const result = addPendingSessionFiles(state.sessionPendingAttachments, acceptedFiles);
    state.sessionPendingAttachments = result.files;
    renderSessionPendingContext();

    const messages = [];
    if (result.rejectedCount > 0) {
      messages.push(t("最多添加 5 个附件，超出部分未添加。"));
    }
    if (messages.length > 0) {
      ctx.showSessionNotice(messages.join(" "), "risk");
    }
  }


  function addCurrentWorkspaceFileReference() {
    const preview = state.sessionFilePreview;
    if (
      !ctx.selectedSession()
      || isAssistantSession(ctx.selectedSession())
      || !preview?.path
      || state.sessionFileWorktreePath
      || state.sessionActionLoading
    ) {
      return;
    }
    const result = addPendingWorkspaceFileReference(
      state.sessionPendingWorkspaceFileRefs,
      preview,
    );
    if (result.error) {
      ctx.showSessionNotice(workspaceReferenceErrorMessage(result.error), "risk");
      return;
    }
    state.sessionPendingWorkspaceFileRefs = result.references;
    ctx.renderSessionWorkbench();
  }


  function openSessionReferenceBrowser() {
    const session = ctx.selectedSession();
    if (!session || isAssistantSession(session) || state.sessionActionLoading) {
      return;
    }
    void ctx.openSessionFilePane();
  }


  function handleSessionPendingContextClick(event) {
    const button = event.target instanceof Element
      ? event.target.closest("[data-context-kind][data-context-index]")
      : null;
    if (!button || state.sessionActionLoading) {
      return;
    }
    const index = Number(button.dataset.contextIndex);
    if (!Number.isInteger(index) || index < 0) {
      return;
    }
    if (button.dataset.contextKind === "attachment") {
      state.sessionPendingAttachments = state.sessionPendingAttachments.filter((_, itemIndex) => itemIndex !== index);
    } else if (button.dataset.contextKind === "reference") {
      state.sessionPendingWorkspaceFileRefs = state.sessionPendingWorkspaceFileRefs.filter((_, itemIndex) => itemIndex !== index);
    } else if (button.dataset.contextKind === "image-feedback") {
      state.sessionImageFeedback = null;
      const tab = ctx.activeSessionTab(); if (tab) tab.imageFeedback = null;
    }
    ctx.renderSessionWorkbench();
  }


  function handleSessionPromptPaste(event) {
    if (elements.sessionPromptInput.disabled) {
      return;
    }
    const images = clipboardImageFiles(event.clipboardData);
    if (images.length === 0) {
      return;
    }
    event.preventDefault();
    addSessionAttachments(images);
  }


  function sessionDragContainsFiles(event) {
    return Array.from(event.dataTransfer?.types || []).includes("Files");
  }


  function handleSessionInputDragOver(event) {
    if (elements.sessionPromptInput.disabled || !sessionDragContainsFiles(event)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
    elements.sessionInputBox.classList.add("drag-active");
  }


  function handleSessionInputDragLeave(event) {
    if (!elements.sessionInputBox.contains(event.relatedTarget)) {
      elements.sessionInputBox.classList.remove("drag-active");
    }
  }


  function handleSessionInputDrop(event) {
    elements.sessionInputBox.classList.remove("drag-active");
    if (elements.sessionPromptInput.disabled || !sessionDragContainsFiles(event)) {
      return;
    }
    event.preventDefault();
    addSessionAttachments(event.dataTransfer?.files || []);
  }


  // 快捷提示词已拆分到 console-quick-prompts.js
  function handleSessionPromptKeydown(event) {
    if (
      event.key !== "Enter"
      || !event.ctrlKey
      || event.isComposing
      || elements.sessionSubmitButton.dataset.action === "interrupt"
      || (!elements.sessionPromptInput.value.trim() && !state.sessionImageFeedback)
    ) {
      return;
    }
    event.preventDefault();
    if (typeof elements.sessionInputForm.requestSubmit === "function") {
      elements.sessionInputForm.requestSubmit(elements.sessionSubmitButton);
    } else {
      elements.sessionSubmitButton.click();
    }
  }


  function renderSessionComposerAction(session = ctx.selectedSession()) {
    const presentation = sessionComposerAction({
      sessionStatus: session?.status || "",
      prompt: state.sessionImageFeedback
        ? `${elements.sessionPromptInput?.value || ""}\n${state.sessionImageFeedback.note}`
        : elements.sessionPromptInput?.value || "",
      canContinue: ctx.canContinueSession(session),
      capabilities: ctx.sessionProviderCapabilities(session),
      loading: state.sessionActionLoading,
      runtimeConfigSaving: state.sessionRuntimeConfigSaving,
    });
    const interrupt = presentation.action === "interrupt";
    elements.sessionSubmitButton.dataset.action = presentation.action;
    elements.sessionSubmitButton.classList.toggle("is-interrupt", interrupt);
    elements.sessionSubmitButton.disabled = presentation.buttonDisabled;
    const labels = sessionComposerButtonLabels(presentation.action, session?.status);
    elements.sessionSubmitButton.setAttribute("aria-label", t(labels.buttonLabel));
    elements.sessionSubmitButton.title = t(labels.buttonTitle);
    return presentation;
  }


  function renderSessionShell() {
    ctx.renderSessionList();
    renderSessionDetailShell();
  }


  function renderSessionDetailShell() {
    const session = ctx.selectedSession();
    ctx.sessionBranchView.render();
    renderSessionPendingContext();
    if (!session) {
      elements.sessionDetailEmpty.classList.add("hidden");
      elements.sessionDetail.classList.add("hidden");
      elements.sessionFilesToggle.disabled = true;
      elements.sessionFilesToggle.classList.remove("hidden");
      const composer = renderSessionComposerAction(null);
      elements.sessionPromptInput.disabled = composer.inputDisabled;
      elements.sessionContextMenuButton.disabled = true;
      elements.sessionAttachmentButton.disabled = true;
      elements.sessionReferenceButton.disabled = true;
      elements.sessionReferenceButton.classList.remove("hidden");
      elements.sessionAttachmentInput.accept = "";
      elements.sessionAttachmentButtonLabel.textContent = t("添加附件");
      closeSessionContextMenu();
      resizeSessionPromptInput();
      ctx.updateSessionQuickPromptAvailability();
      ctx.sessionRuntimeConfigController.render(null);
      renderSessionContextWindowUsage(null);
      ctx.sessionPermissionController.render(null);
      return;
    }

    elements.sessionDetailEmpty.classList.add("hidden");
    elements.sessionDetail.classList.remove("hidden");
    const assistant = isAssistantSession(session);
    if (assistant && state.sessionSidePanel === "files") {
      ctx.resetSessionFilePane();
    }
    elements.sessionFilesToggle.classList.toggle("hidden", assistant);
    elements.sessionFilesToggle.disabled = assistant;
    const composer = renderSessionComposerAction(session);
    elements.sessionPromptInput.disabled = composer.inputDisabled;
    const contextDisabled = composer.inputDisabled || state.sessionAttachmentUploading;
    elements.sessionContextMenuButton.disabled = contextDisabled;
    elements.sessionAttachmentButton.disabled = contextDisabled;
    elements.sessionReferenceButton.classList.toggle("hidden", assistant);
    elements.sessionReferenceButton.disabled = assistant || contextDisabled;
    elements.sessionAttachmentInput.accept = "";
    elements.sessionAttachmentButtonLabel.textContent = t("添加附件");
    if (contextDisabled) {
      closeSessionContextMenu();
    }
    resizeSessionPromptInput();
    ctx.updateSessionQuickPromptAvailability();
    ctx.sessionRuntimeConfigController.render(session);
    renderSessionContextWindowUsage(session);
    ctx.sessionPermissionController.render(session);
  }


  function renderSessionContextWindowUsage(session) {
    const percentage = session
      ? contextWindowUsagePercent(
          state.sessionTokenUsage?.lastEventTokens,
          state.sessionTokenUsage?.modelContextWindow,
        )
      : null;
    const visible = percentage !== null;
    elements.sessionContextUsage.classList.toggle("hidden", !visible);
    elements.sessionContextUsage.setAttribute("aria-hidden", visible ? "false" : "true");
    elements.sessionContextUsage.classList.toggle(
      "is-warning",
      visible && percentage >= 60 && percentage < 80,
    );
    elements.sessionContextUsage.classList.toggle(
      "is-danger",
      visible && percentage >= 80,
    );
    if (!visible) {
      elements.sessionRuntimeConfigButton.setAttribute("aria-label", t("运行配置"));
      return;
    }

    const label = tf("上下文已用 {percentage}%", { percentage });
    elements.sessionContextUsage.title = label;
    elements.sessionContextUsagePercent.textContent = `${percentage}%`;
    elements.sessionContextUsageProgress.style.setProperty(
      "--session-context-usage-progress-offset",
      String(100 - percentage),
    );
    elements.sessionRuntimeConfigButton.setAttribute(
      "aria-label",
      tf("运行配置，{detail}", { detail: label }),
    );
  }
  Object.assign(ctx, {
    resizeSessionPromptInput,
    handleSessionPromptInput,
    isSessionContextMenuOpen,
    setSessionContextMenuOpen,
    closeSessionContextMenu,
    toggleSessionContextMenu,
    resetSessionPendingContext,
    workspaceReferenceErrorMessage,
    renderSessionPendingContext,
    addSessionAttachments,
    addCurrentWorkspaceFileReference,
    openSessionReferenceBrowser,
    handleSessionPendingContextClick,
    handleSessionPromptPaste,
    sessionDragContainsFiles,
    handleSessionInputDragOver,
    handleSessionInputDragLeave,
    handleSessionInputDrop,
    handleSessionPromptKeydown,
    renderSessionComposerAction,
    renderSessionShell,
    renderSessionDetailShell,
    renderSessionContextWindowUsage,
  });
}
