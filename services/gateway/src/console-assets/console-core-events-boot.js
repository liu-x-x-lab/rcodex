/**
 * 全局快捷键、网络/页面生命周期监听与 Console 启动初始化。
 */
export function bindConsoleEventsAndBoot(ctx) {
  const {
    VIEW_KEY,
    applyStaticConsoleTranslations,
    compactSessionMediaQuery,
    elements,
    enhanceSelects,
    installAutoHideScrollbars,
    isCreateDraftTab,
    setStorageValue,
    state,
    subscribeConsoleLocale,
    t,
  } = ctx;

  elements.providerStrip.addEventListener("click", (event) => {
    const select = event.target.closest('[data-role="providerSelect"]');
    if (select && !state.providerActionLoading && ctx.providerAddDialogController.close({ restoreFocus: false })) {
      // 添加区收起后再聚焦配置，避免聚焦尚处于隐藏状态的字段。
      ctx.focusProviderCard(select.closest("[data-provider-id]")?.dataset.providerId);
    }
  });


  elements.loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    elements.loginError.textContent = "";
    elements.loginSubmitButton.disabled = true;
    elements.loginSubmitButton.classList.add("is-loading");
    elements.loginSubmitButton.setAttribute("aria-busy", "true");
    try {
      await ctx.login(elements.usernameInput.value.trim(), elements.passwordInput.value);
      elements.passwordInput.value = "";
      elements.captchaInput.value = "";
      ctx.showDashboard();
      await ctx.refreshDashboard({ refreshSessions: true });
      ctx.openConsoleSocket();
    } catch (error) {
      elements.captchaInput.value = "";
      void ctx.refreshCaptcha();
      elements.loginError.textContent = error instanceof Error ? error.message : t("登录失败");
    } finally {
      elements.loginSubmitButton.disabled = false;
      elements.loginSubmitButton.classList.remove("is-loading");
      elements.loginSubmitButton.removeAttribute("aria-busy");
    }
  });


  elements.themeToggleButton?.addEventListener("click", ctx.toggleTheme);

  elements.soundToggleButton?.addEventListener("click", () => {
    void ctx.toggleConsoleSound();
  });

  elements.localeToggleButton.addEventListener("click", ctx.toggleLocale);

  elements.loginThemeToggleButton?.addEventListener("click", ctx.toggleTheme);

  elements.loginLocaleToggleButton.addEventListener("click", ctx.toggleLocale);

  elements.logoutButton.addEventListener("click", () => ctx.showLogin());

  elements.sessionPlanToggle.addEventListener("click", () => {
    state.sessionPlanCollapsed = !state.sessionPlanCollapsed;
    ctx.renderSessionPlanPanel();
  });

  elements.sessionPlanPanel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || state.sessionPlanCollapsed) return;
    event.preventDefault();
    event.stopPropagation();
    state.sessionPlanCollapsed = true;
    ctx.renderSessionPlanPanel();
    elements.sessionPlanToggle.focus({ preventScroll: true });
  });

  elements.sessionPlanPanel.addEventListener("focusout", (event) => {
    if (!event.relatedTarget || elements.sessionPlanPanel.contains(event.relatedTarget)) return;
    state.sessionPlanCollapsed = true;
    ctx.renderSessionPlanPanel();
  });

  elements.sessionAgentToggle.addEventListener("click", () => {
    const hidden = elements.sessionAgentBody.classList.toggle("hidden");
    elements.sessionAgentToggle.setAttribute("aria-expanded", String(!hidden));
  });

  elements.sessionAgentPanel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    elements.sessionAgentBody.classList.add("hidden");
    elements.sessionAgentToggle.setAttribute("aria-expanded", "false");
    elements.sessionAgentToggle.focus();
  });

  elements.sessionAgentBody.addEventListener("click", (event) => {
    if (!event.target.closest(".agent-relationship-history-entry")) return;
    elements.sessionAgentBody.classList.add("hidden");
    elements.sessionAgentToggle.setAttribute("aria-expanded", "false");
  });

  for (const button of [elements.gatewayVersion, elements.systemGatewayVersion]) {
    button.addEventListener("click", () => {
      if (!button.disabled) void ctx.runGatewayUpdateAction(button.dataset.action);
    });
  }

  elements.captchaRefreshButton.addEventListener("click", () => {
    elements.captchaInput.value = "";
    void ctx.refreshCaptcha();
  });

  elements.connectionRefreshButton?.addEventListener("click", () => {
    void ctx.loadConnection({ force: true });
    void ctx.loadRelayAccess({ force: true });
  });

  elements.connectionDetailsButton?.addEventListener("click", () => {
    ctx.toggleConnectionDetails();
  });

  elements.relayAccessToggleSwitch?.addEventListener("change", () => {
    void ctx.toggleRelayAccess(elements.relayAccessToggleSwitch.checked);
  });

  elements.relayAccessDetailsButton?.addEventListener("click", () => {
    ctx.toggleRelayAccessDetails();
  });

  elements.connectionCopyButton?.addEventListener("click", () => {
    ctx.copyConnectionValue(state.connection?.urls?.primary || state.connection?.urls?.current, t("已复制地址"));
  });

  elements.connectionCopyUriButton?.addEventListener("click", () => {
    ctx.copyConnectionValue(state.connection?.qr?.gatewayConnectUri, t("已复制连接码"));
  });


  for (const button of elements.tabButtons) {
    button.addEventListener("click", () => ctx.applyView(button.dataset.view || "sessions"));
    button.addEventListener("keydown", (event) => ctx.handleTabKeydown(event, button));
  }


  for (const link of elements.storyLinks) {
    link.addEventListener("click", () => {
      const view = (link.getAttribute("href") || "").replace("#view-", "");
      if (view) {
        state.view = view;
        setStorageValue(globalThis.sessionStorage, VIEW_KEY, view);
        if (view === "sessions") {
          void ctx.loadSessions({ listOnly: true, skipAutoSelect: true });
        }
      }
    });
  }


  for (const button of elements.periodButtons) {
    button.addEventListener("click", () => {
      state.usagePeriod = button.dataset.period || "today";
      ctx.setActivePeriodButton();
      void ctx.loadUsageAnalytics();
    });
  }


  elements.workspaceSearchInput?.addEventListener("input", () => {
    window.clearTimeout(elements.workspaceSearchInput.renderTimer);
    elements.workspaceSearchInput.renderTimer = window.setTimeout(() => {
      state.workspaceSearch = elements.workspaceSearchInput.value;
      ctx.renderWorkspaces(state.summary || {});
    }, 120);
  });


  elements.workspaceList?.addEventListener("click", (event) => {
    const button = event.target instanceof Element
      ? event.target.closest("[data-workspace-action]")
      : null;
    if (!button) {
      return;
    }
    if (button.dataset.workspaceAction === "sessions") {
      ctx.openWorkspaceSessions(button.dataset.workspaceId || "");
      return;
    }
    if (button.dataset.workspaceAction === "files") {
      void ctx.openWorkspaceFiles(button.dataset.sessionId || "");
    }
  });


  elements.sessionCreateToggle.addEventListener("click", () => ctx.openSessionCreatePanel());

  elements.sessionCreatePanel.addEventListener("submit", ctx.createSession);

  elements.sessionCreateType.addEventListener("click", (event) => {
    const button = event.target instanceof Element
      ? event.target.closest("[data-session-type]")
      : null;
    if (button && elements.sessionCreateType.contains(button)) {
      ctx.setSessionCreateType(button.dataset.sessionType);
    }
  });

  elements.sessionCreatePanel.addEventListener("input", ctx.captureCreateDraft);

  elements.sessionCreatePanel.addEventListener("change", ctx.captureCreateDraft);

  elements.sessionCreatePrompt.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      elements.sessionCreatePanel.requestSubmit();
    }
  });

  elements.sessionImportClose.addEventListener("click", () => ctx.closeSessionImportPanel());

  elements.sessionImportDialog.addEventListener("click", (event) => {
    if (event.target === elements.sessionImportDialog) {
      ctx.closeSessionImportPanel();
    }
  });

  elements.sessionImportToggle.addEventListener("click", () => {
    if (state.sessionImportOpen) {
      ctx.closeSessionImportPanel();
    } else {
      ctx.openSessionImportPanel();
    }
  });

  elements.sessionImportRefreshButton.addEventListener("click", ctx.loadImportableThreads);

  elements.sessionImportSelectAllButton.addEventListener("click", ctx.importPanelController.togglePageSelection);

  elements.sessionImportSubmitButton.addEventListener("click", () => void ctx.importSelectedThreads());

  elements.sessionImportSearchInput.addEventListener("input", () => {
    ctx.importPanelController.changeSearch(elements.sessionImportSearchInput.value);
  });

  document.addEventListener("pointerdown", (event) => {
    // 工具浮窗由用户显式关闭，点击消息或输入区时保留当前项目和阅读位置。
    if (!state.sessionPlanCollapsed && !elements.sessionPlanPanel.contains(event.target)) {
      state.sessionPlanCollapsed = true;
      ctx.renderSessionPlanPanel();
    }
    if (
      state.sessionMessageFilterMenuOpen
      && !elements.sessionMessageFilterMenu.contains(event.target)
      && !elements.sessionMessageFilterToggle.contains(event.target)
    ) {
      ctx.setSessionMessageFilterMenuOpen(false);
    }
    if (
      ctx.isSessionContextMenuOpen()
      && !elements.sessionContextMenu.contains(event.target)
      && !elements.sessionContextMenuButton.contains(event.target)
    ) {
      ctx.closeSessionContextMenu();
    }
    ctx.sessionCreateControls.handlePointerDown(event);
    ctx.sessionRuntimeConfigController.handlePointerDown(event);
    ctx.sessionPermissionController.handlePointerDown(event);
    if (
      !elements.sessionActionMenu.classList.contains("hidden")
      && !elements.sessionActionMenu.contains(event.target)
      && !ctx.sessionActionMenuAnchor?.contains(event.target)
    ) {
      ctx.closeSessionActionMenu();
    }
  });

  document.addEventListener("keydown", (event) => {
    // 代码查找等内部控件已消费 Escape 时，不再关闭外层抽屉。
    if (event.key !== "Escape" || event.defaultPrevented) {
      return;
    }
    // 导入弹窗覆盖窄屏会话列表，退出时保留底层列表和入口焦点。
    if (state.sessionImportOpen) {
      event.preventDefault();
      ctx.closeSessionImportPanel();
      return;
    }
    if (state.sessionMessageFilterMenuOpen) {
      ctx.setSessionMessageFilterMenuOpen(false);
      elements.sessionMessageFilterToggle.focus();
      return;
    }
    if (ctx.sessionCreateControls.handleEscape(event)) return;
    if (ctx.sessionRuntimeConfigController.handleEscape(event)) {
      return;
    }
    if (ctx.sessionPermissionController.handleEscape(event)) {
      return;
    }
    if (state.sessionMessageSearchOpen) {
      ctx.closeSessionMessageSearch();
      return;
    }
    if (state.sessionSearchOpen) {
      ctx.setSessionListSearchOpen(false, { clear: true, restoreFocus: true });
      return;
    }
    if (!elements.sessionActionMenu.classList.contains("hidden")) {
      ctx.closeSessionActionMenu(true);
      return;
    }
    if (ctx.isCompactSessionViewport() && state.sessionListCompactOpen) {
      state.sessionListCompactOpen = false;
      ctx.renderSessionWorkbench();
      elements.sessionListExpandButton?.focus();
      return;
    }
    if (state.sessionAgentDetailOpen) {
      ctx.closeSessionAgentDetail();
      return;
    }
    if (ctx.isSessionContextMenuOpen()) {
      ctx.closeSessionContextMenu();
      elements.sessionContextMenuButton.focus();
      return;
    }
    if (ctx.workspacePickerController.isOpen()) {
      ctx.workspacePickerController.close();
      return;
    }
    if (state.sessionChangesWorkbench.open) {
      ctx.sessionChangesWorkbenchController.close();
      return;
    }
    if (state.sessionDiffDialog.open) {
      ctx.closeSessionDiff();
      return;
    }
    if (state.sessionActionDialog.open) {
      ctx.closeSessionActionDialog();
      return;
    }
    if (state.view === "sessions" && state.sessionSidePanel) {
      event.preventDefault();
      if (state.sessionSidePanel === "files" && state.sessionFilePreview) ctx.filePaneController.closeSessionFileReader();
      else ctx.closeSessionSidePanel();
      return;
    }
    if (ctx.dismissSessionDock(true)) return;
    ctx.closeSessionActionMenu(true);
  });

  document.addEventListener("scroll", (event) => {
    ctx.closeSessionActionMenu();
    ctx.sessionCreateControls.handleScroll(event);
    ctx.sessionRuntimeConfigController.handleScroll(event);
    ctx.sessionPermissionController.handleScroll(event);
  }, true);

  window.addEventListener("resize", () => {
    ctx.closeSessionActionMenu();
    ctx.sessionCreateControls.close();
    ctx.sessionRuntimeConfigController.close();
    ctx.sessionPermissionController.close();
  });

  compactSessionMediaQuery?.addEventListener?.("change", (event) => {
    ctx.syncConsoleRailOrientation();
    ctx.syncCompactSessionLayout(event.matches);
  });

  window.addEventListener("online", () => {
    ctx.openConsoleSocket();
    for (const sessionId of state.sessionTabs.order) {
      const tab = state.sessionTabs.byId.get(sessionId);
      if (tab?.reconnect?.timer) {
        window.clearTimeout(tab.reconnect.timer);
        tab.reconnect.timer = 0;
      }
      ctx.openSessionSocket(sessionId);
    }
  });

  window.addEventListener("offline", () => {
    for (const tab of state.sessionTabs.byId.values()) {
      if (!isCreateDraftTab(tab)) tab.connectionStatus = "offline";
    }
    ctx.scheduleSessionTabsRender();
  });

  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
    if (state.themeMode === "system") {
      ctx.applyTheme();
    }
  });

  document.addEventListener("visibilitychange", ctx.syncLoginAnimationVisibility);

  document.addEventListener("visibilitychange", ctx.syncConnectionQrCountdown);

  window.addEventListener("load", ctx.syncLoginAnimationVisibility);

  window.addEventListener("beforeunload", () => {
    ctx.workspaceGitController.clear();
    ctx.stopLoginAnimations();
    ctx.stopGatewayUpdatePolling();
    ctx.stopConnectionQrCountdown();
    ctx.stopRelayAccessPolling();
    ctx.sessionStageClockController.destroy();
    ctx.sessionMessageScrollController.destroy();
    ctx.captureActiveSessionTab();
    ctx.persistSessionTabs();
    ctx.sessionChangesWorkbenchController.destroy();
    for (const sessionId of state.sessionTabs.order) {
      ctx.closeSessionSocket(sessionId, { permanent: true });
    }
    ctx.closeConsoleSocket();
  });


  installAutoHideScrollbars(document);

  enhanceSelects(document.querySelectorAll("select"));

  subscribeConsoleLocale(() => ctx.renderLocaleSensitiveView());

  applyStaticConsoleTranslations(document);

  ctx.renderLocaleControls();

  ctx.renderSessionCreateModelOptions();

  ctx.renderSessionCreateReasoningOptions();

  ctx.renderSessionQuickPrompts();

  ctx.applyTheme();

  ctx.renderSoundToggle();

  if (state.token) {
    ctx.showDashboard();
    ctx.refreshDashboard({ refreshSessions: true }).finally(() => ctx.openConsoleSocket());
  } else {
    ctx.showLogin();
  }

  // Electron Desktop 只在完整 ES Module 图执行到这里后提交缓存版本。
  // 原生表单校验遇到折叠的必填字段时先展开，保证错误能被看到并聚焦。
  document.addEventListener("invalid", (event) => {
    let disclosure = event.target?.closest?.("details");
    while (disclosure) { disclosure.open = true; disclosure = disclosure.parentElement?.closest("details"); }
  }, true);


  document.documentElement.dataset.rcodexConsoleReady = "true";}
