/**
 * 新建会话模型、推理档位、速度与权限选项控制器。
 */
export function registerConsoleSessionCreateOptions(ctx) {
  const {
    CREATE_DRAFT_TAB_ID,
    clearNode,
    createBoltIconNode,
    createConsoleSessionPermissionController,
    createConsoleSessionRuntimeConfigController,
    createModelPicker,
    createSessionCreateControls,
    defaultSessionProviderOptionValue,
    el,
    elements,
    enabledSessionProviderCatalogs,
    formatShortEffortLabel,
    providerDefaultModelDescriptor,
    providerIconDescriptor,
    reasoningOptionsForModel,
    reconcileSessionCreationProvider,
    refreshThemedSelect,
    resolveConsoleProviderCapabilities,
    resolveModelBrandKey,
    resolveSessionProviderCapabilities,
    resolveSessionProviderCatalog,
    sessionCreationModelChoices,
    sessionPermissionOptions,
    sessionProviderOptionValue,
    sortModelOptions,
    state,
    supportsFastServiceTier,
    t,
  } = ctx;

  function buildSessionCreateReasoningState() {
    const catalog = selectedSessionCreateProvider();
    if (!catalog) return null;
    const capabilities = resolveConsoleProviderCapabilities(catalog);
    const models = sortModelOptions(catalog.models || []);
    const defaultModel = providerDefaultModelDescriptor(catalog).model;
    const selectedId = String(elements.sessionCreateModel.value || "").trim();
    const model = findModelOption(models, selectedId || defaultModel);
    const supportsReasoning = Boolean(capabilities.runtimeConfig.reasoningEffort);
    let options = supportsReasoning ? reasoningOptionsForModel(model).filter((item) => item.value) : [];
    const defaultEffort = String(model?.reasoning?.defaultEffort || "");
    if (defaultEffort && options.some((item) => item.value === defaultEffort)) {
      options = options.map((item) => (item.value === defaultEffort ? { ...item, subtitle: t("默认") } : item));
    }
    const allowUnset = state.sessionCreateType === "assistant";
    if (allowUnset && supportsReasoning && (options.length > 0 || elements.sessionCreateReasoning.value)) {
      options.unshift({ value: "", label: t("不指定") });
    }
    const showSpeed = Boolean(
      capabilities.runtimeConfig.serviceTier
      && (supportsFastServiceTier(model) || elements.sessionCreateSpeed.value === "fast"),
    );
    const value = String(elements.sessionCreateReasoning.value || "")
      || (allowUnset ? "" : (options.some((item) => item.value === defaultEffort) ? defaultEffort : ""));
    return {
      options,
      value,
      showSpeed,
      fastEnabled: elements.sessionCreateSpeed.value === "fast",
      disabled: Boolean(state.sessionCreateLoading),
    };
  }


  const sessionCreateModelButton = document.getElementById("sessionCreateModelPickerButton");

  const sessionCreateModelLabel = document.getElementById("sessionCreateModelPickerLabel");

  const sessionCreateModelPicker = createModelPicker({
    anchor: sessionCreateModelButton,
    popover: document.getElementById("sessionCreateModelPickerPopover"),
    unified: true,
    expandSelectedGroup: true,
    keepOpenOnSelect: true,
    getCatalog: () => enabledSessionProviderCatalogs(state.summary || {}, state.sessionCreateType)
      .map((catalog) => ({ ...catalog, providerConfigId: sessionProviderOptionValue(catalog) })),
    getSelection: () => {
      const catalog = selectedSessionCreateProvider();
      const defaultModel = providerDefaultModelDescriptor(catalog).model;
      return {
        providerConfigId: elements.sessionCreateProvider.value,
        modelId: elements.sessionCreateModel.value || defaultModel || "",
        providerLabel: catalog?.label,
      };
    },
    getReasoning: () => buildSessionCreateReasoningState(),
    onSelectReasoning: (value) => {
      if (!state.sessionCreateOpen || state.sessionCreateLoading) return;
      if (value && !Array.from(elements.sessionCreateReasoning.options).some((opt) => opt.value === value)) {
        appendSelectOption(elements.sessionCreateReasoning, value, value, value);
      }
      elements.sessionCreateReasoning.value = value;
      ctx.renderSessionCreatePanel();
      ctx.captureCreateDraft();
    },
    onToggleFast: (enabled) => {
      if (!state.sessionCreateOpen || state.sessionCreateLoading) return;
      elements.sessionCreateSpeed.value = enabled ? "fast" : "";
      ctx.renderSessionCreatePanel();
      ctx.captureCreateDraft();
    },
    onSelect: ({ providerConfigId, modelId }) => {
      if (!state.sessionCreateOpen || state.sessionCreateLoading) return;
      const catalog = enabledSessionProviderCatalogs(state.summary || {}, state.sessionCreateType)
        .find((item) => sessionProviderOptionValue(item) === providerConfigId);
      if (!catalog) return;
      // 先切换配置并清理依赖，再写入点击的型号，避免 change 回调清掉新选择。
      if (elements.sessionCreateProvider.value !== providerConfigId) {
        elements.sessionCreateProvider.value = providerConfigId;
        handleSessionCreateProviderChange();
      }
      // 目录先按新配置重建（会重置旧型号），再写入点击的型号并按其能力归一化参数。
      renderSessionCreateModelOptions();
      if (modelId && !Array.from(elements.sessionCreateModel.options).some((option) => option.value === modelId)) {
        appendSelectOption(elements.sessionCreateModel, modelId, modelId, modelId);
      }
      elements.sessionCreateModel.value = modelId;
      handleSessionCreateModelChange();
      ctx.renderSessionCreatePanel();
      ctx.captureCreateDraft();
    },
    t,
  });


  function renderCreateModelPicker() {
    const catalog = selectedSessionCreateProvider();
    const defaultModel = providerDefaultModelDescriptor(catalog).model;
    const effectiveModelId = elements.sessionCreateModel.value || defaultModel || "";
    const model = findModelOption(sortModelOptions(catalog?.models || []), effectiveModelId);
    const label = effectiveModelId
      ? model?.label || effectiveModelId
      : t(catalog?.defaultModelSource === "runtime-default" ? "由 Provider 决定" : "选择模型");
    const providerName = String(catalog?.label || "").trim();
    const rs = buildSessionCreateReasoningState();
    const shortEffort = rs && rs.options.length > 0 && rs.value
      ? formatShortEffortLabel(rs.value)
      : "";
    const brandKey = resolveModelBrandKey(`${elements.sessionCreateModel.value || ""} ${label}`)
      || (catalog?.provider === "claude-code" ? "anthropic"
        : catalog?.provider === "deepseek-harness" ? "deepseek"
        : catalog?.provider === "codex" ? "openai"
        : catalog?.provider === "antigravity" ? "google" : "");
    const iconDescriptor = providerIconDescriptor(brandKey);

    // 替换按钮内首图标为当前模型品牌图标，并紧凑展示 模型名 + 推理等级(蓝紫) + 下拉箭头。
    sessionCreateModelButton.classList.add("is-unified-trigger");
    const existingBrand = sessionCreateModelButton.querySelector(":scope > .runtime-summary-brand-icon");
    const legacySvg = sessionCreateModelButton.querySelector(":scope > svg:not(.runtime-summary-caret)");
    if (iconDescriptor) {
      if (legacySvg) legacySvg.hidden = true;
      const img = existingBrand || document.createElement("img");
      img.className = "runtime-summary-brand-icon";
      img.src = iconDescriptor.src;
      img.width = 15;
      img.height = 15;
      img.alt = "";
      img.setAttribute("aria-hidden", "true");
      img.draggable = false;
      img.style.filter = (iconDescriptor.darkFilter && document.documentElement.dataset.resolvedTheme === "dark")
        ? iconDescriptor.darkFilter
        : "";
      if (!existingBrand) sessionCreateModelButton.prepend(img);
    } else {
      existingBrand?.remove();
      if (legacySvg) legacySvg.hidden = false;
    }

    clearNode(sessionCreateModelLabel);
    sessionCreateModelLabel.classList.add("is-unified-summary");
    sessionCreateModelLabel.append(el("span", "runtime-summary-model", label));
    if (shortEffort) {
      sessionCreateModelLabel.append(el(
        "span",
        `runtime-summary-effort${rs.value === "ultra" ? " is-ultra" : ""}`,
        shortEffort,
      ));
    }
    if (rs?.fastEnabled) {
      const fastTag = el("span", "runtime-summary-fast");
      fastTag.setAttribute("aria-hidden", "true");
      fastTag.append(createBoltIconNode(document));
      sessionCreateModelLabel.append(fastTag);
    }
    if (!sessionCreateModelButton.querySelector(":scope > .runtime-summary-caret")) {
      const caret = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      caret.setAttribute("class", "runtime-summary-caret");
      caret.setAttribute("viewBox", "0 0 24 24");
      caret.setAttribute("aria-hidden", "true");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "m6 9 6 6 6-6");
      caret.append(path);
      sessionCreateModelButton.append(caret);
    }

    const titleParts = [providerName, label, shortEffort].filter(Boolean);
    sessionCreateModelButton.title = titleParts.join(" · ");
    sessionCreateModelButton.disabled = state.sessionCreateLoading;
    if (!state.sessionCreateOpen || state.view !== "sessions" || state.sessionCreateLoading) sessionCreateModelPicker.close(false);
    else sessionCreateModelPicker.render();
  }


  const sessionCreateControls = createSessionCreateControls({
    documentRef: document,
    createRuntimeController: createConsoleSessionRuntimeConfigController,
    createPermissionController: createConsoleSessionPermissionController,
    getContext: () => {
      const catalog = selectedSessionCreateProvider();
      return {
        visible: state.sessionCreateOpen && state.view === "sessions",
        loading: state.sessionCreateLoading,
        catalog,
        capabilities: resolveConsoleProviderCapabilities(catalog || { provider: elements.sessionCreateProvider.value }),
        session: catalog ? {
          id: CREATE_DRAFT_TAB_ID,
          provider: catalog.provider,
          providerConfigId: elements.sessionCreateProvider.value,
          sessionType: state.sessionCreateType,
          modelOverride: elements.sessionCreateModel.value,
          reasoningEffort: elements.sessionCreateReasoning.value,
          serviceTier: elements.sessionCreateSpeed.value,
          permissionMode: elements.sessionCreatePermission.value,
        } : null,
      };
    },
    saveDraft: (draft) => {
      if (!state.sessionCreateOpen || state.sessionCreateLoading) return;
      if (Object.hasOwn(draft, "reasoningEffort")) elements.sessionCreateReasoning.value = draft.reasoningEffort;
      if (Object.hasOwn(draft, "serviceTier")) elements.sessionCreateSpeed.value = draft.serviceTier;
      if (Object.hasOwn(draft, "permissionMode")) elements.sessionCreatePermission.value = draft.permissionMode;
      ctx.captureCreateDraft();
    },
    t,
  });


  function sessionProviderModels(session, summary = state.summary || {}) {
    if (!session) {
      return [];
    }
    const provider = resolveSessionProviderCatalog(
      summary,
      session?.providerConfigId,
      session?.provider,
    );
    return sortModelOptions(provider?.models || []);
  }


  function sessionProviderCapabilities(session, summary = state.summary || {}) {
    return resolveSessionProviderCapabilities(summary, session);
  }


  function sessionBranchCapabilities(session) {
    const providers = state.summary?.models?.providers;
    if (!session || !Array.isArray(providers)) return sessionProviderCapabilities(session);
    const bound = session.providerConfigId && providers.find(p => p.providerConfigId === session.providerConfigId);
    const caps = bound ? resolveConsoleProviderCapabilities(bound) : sessionProviderCapabilities(session);
    // 原配置停用/删除后仍可从本地历史交接，不能因此重新开放原配置的执行能力。
    return { actions: { fork: caps.actions.fork && (bound ? bound.enabled !== false : !session.providerConfigId),
      handoff: bound ? caps.actions.handoff : providers.some(p => p.capabilities?.actions?.handoff === true) } };
  }


  function findModelOption(models, modelId) {
    const normalizedModelId = String(modelId || "").trim();
    return models.find((model) => model.id === normalizedModelId);
  }


  function appendSelectOption(select, value, label, selectedValue) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    option.selected = value === selectedValue;
    select.append(option);
  }


  function renderSessionCreateProviderOptions() {
    const select = elements.sessionCreateProvider;
    if (!select) {
      return;
    }
    const summary = state.summary || {};
    const catalogs = enabledSessionProviderCatalogs(summary, state.sessionCreateType);
    const options = catalogs.length > 0
      ? catalogs.map((catalog) => ({
        catalog,
        value: sessionProviderOptionValue(catalog),
        label: String(catalog?.label || "").trim() || ctx.providerLabel(catalog?.provider),
      }))
      : Array.isArray(summary?.models?.providers) ? [] : [
        { catalog: null, value: "codex", label: "Codex" },
        { catalog: null, value: "claude-code", label: "Claude Code" },
      ];
    let nextValue;
    if (Array.isArray(summary?.models?.providers)) {
      // 日常助手同样保留明确 ID；不可用时请用户重新选择，不换成首份 Codex。
      nextValue = defaultSessionProviderOptionValue(summary, select.value, state.sessionCreateType);
    } else {
      nextValue = select.value === "claude-code" ? "claude-code" : "codex";
    }
    if (nextValue && !options.some((option) => option.value === nextValue)) {
      options.unshift({ catalog: null, value: nextValue, label: t("原 Provider 不可用，请重新选择") });
    }
    const optionsKey = options.map((option) => `${option.value}:${option.label}`).join("|");

    // Summary 会周期刷新；目录未变化时不重建下拉框，避免用户选择抖动。
    if (select.dataset.optionsKey !== optionsKey) {
      clearNode(select);
      for (const option of options) {
        appendSelectOption(select, option.value, option.label, nextValue);
      }
      select.dataset.optionsKey = optionsKey;
    }
    select.value = nextValue;
    refreshThemedSelect(select);
  }


  function selectedSessionCreateProvider(summary = state.summary || {}) {
    return resolveSessionProviderCatalog(
      summary,
      elements.sessionCreateProvider?.value,
      "",
      state.sessionCreateType,
    );
  }


  function renderReasoningSelectOptions(select, model, selectedValue) {
    const options = reasoningOptionsForModel(model).filter((item) => item.value);
    const optionKey = options.map((item) => `${item.value}:${item.label}`).join("|");
    const allowedValues = new Set(options.map((item) => item.value));
    const nextValue = allowedValues.has(selectedValue) ? selectedValue : "";
    if (select.dataset.reasoningOptionsKey !== optionKey) {
      clearNode(select);
      appendSelectOption(select, "", t("选择推理强度"), nextValue);
      select.options[0].disabled = true;
      for (const option of options) {
        appendSelectOption(
          select,
          option.value,
          option.label,
          nextValue,
        );
      }
      select.dataset.reasoningOptionsKey = optionKey;
    }
    select.value = nextValue;
    refreshThemedSelect(select);
    return nextValue;
  }


  function renderSessionCreateModelOptions() {
    const select = elements.sessionCreateModel;
    if (!select) {
      return;
    }
    const selectedProvider = selectedSessionCreateProvider();
    const capabilities = resolveConsoleProviderCapabilities(
      selectedProvider || { provider: elements.sessionCreateProvider?.value },
    );
    const providerId = sessionProviderOptionValue(selectedProvider)
      || elements.sessionCreateProvider?.value
      || "codex";
    reconcileSessionCreationProvider(elements, providerId);
    const { models, currentValue: selectedModel } = sessionCreationModelChoices(
      sortModelOptions(selectedProvider?.models || []), select.value,
    );
    const defaultModel = providerDefaultModelDescriptor(selectedProvider).model;
    const currentValue = selectedModel || (models.some((item) => item.id === defaultModel) ? defaultModel : "");
    const optionsKey = [
      providerId,
      selectedProvider?.defaultModel || "",
      selectedProvider?.defaultModelSource || "",
      ...models.map((model) => `${model.id}:${model.label || ""}`),
    ].join("|");

    // Dashboard summary 会实时刷新，目录未变化时保留现有 option 和选择状态。
    if (elements.sessionCreateModel.dataset.optionsKey !== optionsKey) {
      clearNode(select);
      appendSelectOption(
        select,
        "",
        t("选择模型"),
        currentValue,
      );
      select.options[0].disabled = true;
      for (const model of models) {
        appendSelectOption(
          select,
          model.id,
          model.label || model.id,
          currentValue,
        );
      }
      elements.sessionCreateModel.dataset.optionsKey = optionsKey;
    }
    select.value = currentValue;
    select.disabled = state.sessionCreateLoading || !capabilities.runtimeConfig.model;
    refreshThemedSelect(select);
  }


  function renderSessionCreatePermissionOptions() {
    const select = elements.sessionCreatePermission;
    if (!select) return;
    const selectedProvider = selectedSessionCreateProvider();
    const capabilities = resolveConsoleProviderCapabilities(
      selectedProvider || { provider: elements.sessionCreateProvider?.value },
    );
    const available = state.sessionCreateType === "development"
      && capabilities.runtimeConfig.permissionModes.length > 0;
    if (!available) {
      select.value = "";
      select.disabled = true;
      refreshThemedSelect(select);
      return;
    }

    const options = sessionPermissionOptions(selectedProvider);
    const allowed = new Set(options.map((item) => item.value));
    const selectedValue = allowed.has(select.value) ? select.value : "ask";
    const optionsKey = options.map((item) => `${item.value}:${t(item.label)}`).join("|");
    if (select.dataset.optionsKey !== optionsKey) {
      clearNode(select);
      for (const option of options) {
        appendSelectOption(select, option.value, t(option.label), selectedValue);
      }
      select.dataset.optionsKey = optionsKey;
    }
    select.value = selectedValue;
    select.disabled = state.sessionCreateLoading;
    refreshThemedSelect(select);
  }


  function renderSessionCreateReasoningOptions() {
    const selectedProvider = selectedSessionCreateProvider();
    const capabilities = resolveConsoleProviderCapabilities(
      selectedProvider || { provider: elements.sessionCreateProvider?.value },
    );
    const models = sortModelOptions(selectedProvider?.models || []);
    const defaultModel = providerDefaultModelDescriptor(selectedProvider).model;
    const model = findModelOption(models, elements.sessionCreateModel.value || defaultModel);
    const available = capabilities.runtimeConfig.reasoningEffort
      && reasoningOptionsForModel(model).some((option) => option.value);
    if (!available) {
      elements.sessionCreateReasoning.value = "";
      elements.sessionCreateReasoning.disabled = true;
      refreshThemedSelect(elements.sessionCreateReasoning);
      return;
    }
    elements.sessionCreateReasoning.disabled = state.sessionCreateLoading;
    renderReasoningSelectOptions(
      elements.sessionCreateReasoning,
      model,
      elements.sessionCreateReasoning.value,
    );
  }


  function renderSessionCreateSpeedOptions() {
    const select = elements.sessionCreateSpeed;
    if (!select) {
      return;
    }
    const selectedProvider = selectedSessionCreateProvider();
    const capabilities = resolveConsoleProviderCapabilities(
      selectedProvider || { provider: elements.sessionCreateProvider?.value },
    );
    const models = sortModelOptions(selectedProvider?.models || []);
    const defaultModel = providerDefaultModelDescriptor(selectedProvider).model;
    const model = findModelOption(
      models,
      elements.sessionCreateModel.value || defaultModel,
    );
    const supported = capabilities.runtimeConfig.serviceTier
      && supportsFastServiceTier(model);
    if (!supported) {
      select.value = "";
    }
    select.disabled = state.sessionCreateLoading || !supported;
    const fastOption = Array.from(select.options).find((option) => option.value === "fast");
    if (fastOption) {
      fastOption.disabled = !supported;
    }
    select.title = supported ? "" : t("当前模型不支持快速模式");
    refreshThemedSelect(select);
  }


  function handleSessionCreateProviderChange() {
    elements.sessionCreateModel.value = "";
    elements.sessionCreateReasoning.value = "";
    elements.sessionCreateSpeed.value = "";
    renderSessionCreateModelOptions();
    renderSessionCreateReasoningOptions();
    renderSessionCreateSpeedOptions();
    renderSessionCreatePermissionOptions();
    if (elements.sessionCreateSubmit) elements.sessionCreateSubmit.disabled = state.sessionCreateLoading || !selectedSessionCreateProvider();
    void ctx.sessionAgentPresetController.load();
  }


  function handleSessionCreateModelChange() {
    renderSessionCreateReasoningOptions();
    renderSessionCreateSpeedOptions();
  }
  Object.assign(ctx, {
    buildSessionCreateReasoningState,
    sessionCreateModelButton,
    sessionCreateModelLabel,
    sessionCreateModelPicker,
    renderCreateModelPicker,
    sessionCreateControls,
    sessionProviderModels,
    sessionProviderCapabilities,
    sessionBranchCapabilities,
    findModelOption,
    appendSelectOption,
    renderSessionCreateProviderOptions,
    selectedSessionCreateProvider,
    renderReasoningSelectOptions,
    renderSessionCreateModelOptions,
    renderSessionCreatePermissionOptions,
    renderSessionCreateReasoningOptions,
    renderSessionCreateSpeedOptions,
    handleSessionCreateProviderChange,
    handleSessionCreateModelChange,
  });
}
