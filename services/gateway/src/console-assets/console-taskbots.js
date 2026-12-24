import {
  TASKBOT_ACCESSORIES,
  TASKBOT_AVATAR_ACCEPT_ATTR,
  TASKBOT_MASCOTS,
  TASKBOT_PALETTES,
  hydrateTaskBotAvatarMedia,
  prepareTaskBotAvatarUpload,
  randomTaskBotAvatar,
  renderTaskBotAvatarSvg,
  resolveTaskBotAvatar,
  seedTaskBotAvatarMediaCache,
} from "./console-taskbot-avatar.js?v=taskbots-avatar-media-20261201-v2";

const STATUS_META = {
  queued: { label: "排队中", tone: "default" },
  analyzing: { label: "分析中", tone: "primary" },
  awaiting_confirmation: { label: "待确认方案", tone: "warn" },
  queued_execute: { label: "待执行", tone: "primary" },
  running: { label: "执行中", tone: "primary" },
  executing: { label: "研发执行中", tone: "primary" },
  waiting_approval: { label: "等待审批", tone: "warn" },
  completed: { label: "已完成", tone: "ok" },
  failed: { label: "失败", tone: "danger" },
  cancelled: { label: "已取消", tone: "default" },
};

const ACTIVE_TASK_STATUSES = new Set([
  "queued",
  "analyzing",
  "queued_execute",
  "running",
  "executing",
  "waiting_approval",
]);

const FALLBACK_PROVIDERS = [
  { provider: "codex", providerConfigId: "", label: "Codex", models: [], defaultModel: "" },
  { provider: "claude-code", providerConfigId: "", label: "Claude Code", models: [], defaultModel: "" },
];

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KiB`;
}

function formatTime(iso) {
  if (!iso) return "--";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", { hour12: false });
}

function statusBadgeHtml(status) {
  const info = STATUS_META[status] || { label: status || "--", tone: "default" };
  return `<span class="taskbot-badge tone-${info.tone}">${escapeHtml(info.label)}</span>`;
}

function normalizeModelList(catalog) {
  const raw = Array.isArray(catalog?.models) ? catalog.models : [];
  const items = [];
  const seen = new Set();
  for (const item of raw) {
    const id = typeof item === "string" ? item.trim() : String(item?.id || item?.model || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (typeof item === "string") {
      items.push({ id, label: id });
    } else {
      items.push({
        ...item,
        id,
        label: String(item?.label || item?.displayName || id).trim(),
      });
    }
  }
  const def = String(catalog?.defaultModel || "").trim();
  if (def && !seen.has(def)) items.unshift({ id: def, label: def });
  return items;
}

export function createConsoleTaskBotsController({
  requestJson,
  requestBlob,
  renderMarkdown,
  copyText,
  notify,
  confirmAction,
  getProviderCatalogs,
  createModelPicker,
  formatShortEffortLabel,
  reasoningOptionsForModel,
  providerIconDescriptor,
  resolveModelBrandKey,
  t = (text) => text,
  documentRef = document,
  windowRef = window,
}) {
  const state = {
    active: false,
    loadingBots: false,
    loadingContent: false,
    contentLoadSeq: 0,
    extractingMemory: false,
    extractingPersona: false,
    bots: [],
    selectedBotId: "",
    subTab: "chat",
    primaryChat: null,
    activeTasks: [],
    liveActivity: null,
    personaState: null,
    memoryState: null,
    taskDecisionNotes: {},
    lastChatFingerprint: "",
    chatDraft: "",
    chatPickerConfigId: "",
    chatModel: "",
    chatReasoningEffort: "",
    coreFiles: null,
    knowledgeFiles: [],
    activeDocKey: "__IDENTITY__",
    activeDocContent: "",
    brainDraft: null,
    brainViewMode: "edit",
    newKnowledgeMode: false,
    freshHookToken: "",
    showCreateModal: false,
    createAvatar: { mascot: "coral", accessory: "hardhat", palette: "coral" },
    createPickerConfigId: "",
    createModel: "",
    createReasoningEffort: "",
    createDraft: { name: "", template: "dev-assistant", workspacePath: "", description: "" },
    editAvatar: null,
    editPickerConfigId: "",
    editModel: "",
    editReasoningEffort: "",
    pollTimer: null,
  };

  /** 追踪已挂载的会话同款 modelPicker 实例，确保重渲染或离开页面时彻底销毁浮层。 */
  const activePickers = [];

  function disposePickers() {
    while (activePickers.length > 0) {
      const entry = activePickers.pop();
      try {
        entry.picker?.destroy?.();
      } catch {
        // 忽略重复清理
      }
      try {
        entry.popover?.remove?.();
      } catch {
        // 忽略无 DOM 环境
      }
    }
  }

  function rootEl() {
    return documentRef.getElementById("taskbotsContent");
  }

  function currentBot() {
    return state.bots.find((item) => item.id === state.selectedBotId) || null;
  }

  function providerCatalogs() {
    const live = typeof getProviderCatalogs === "function" ? getProviderCatalogs() : [];
    const list = Array.isArray(live) && live.length > 0 ? live : FALLBACK_PROVIDERS;
    return list.map((item) => {
      const provider = String(item.provider || "codex");
      const rawProviderConfigId = String(item.providerConfigId || "");
      const pickerConfigId = String(item.pickerConfigId || rawProviderConfigId || provider);
      return {
        ...item,
        provider,
        rawProviderConfigId,
        pickerConfigId,
        providerConfigId: pickerConfigId,
        label: String(item.label || item.displayName || provider),
        defaultModel: String(item.defaultModel || ""),
        models: normalizeModelList(item),
      };
    });
  }

  function resolveCatalogByBot(bot) {
    const list = providerCatalogs();
    if (!bot) return list[0];
    if (bot.providerConfigId) {
      const exact = list.find((c) => c.rawProviderConfigId === bot.providerConfigId || c.pickerConfigId === bot.providerConfigId);
      if (exact) return exact;
    }
    return list.find((c) => c.provider === bot.provider) || list[0];
  }

  function resolveCatalogByPickerId(pickerConfigId) {
    const list = providerCatalogs();
    return list.find((c) => c.pickerConfigId === pickerConfigId) || list[0];
  }

  function syncBotRuntimeDrafts(bot) {
    const cat = resolveCatalogByBot(bot);
    state.chatPickerConfigId = cat?.pickerConfigId || "";
    state.chatModel = bot?.model || cat?.defaultModel || cat?.models?.[0]?.id || "";
    state.chatReasoningEffort = bot?.reasoningEffort || "";
    state.editPickerConfigId = state.chatPickerConfigId;
    state.editModel = state.chatModel;
    state.editReasoningEffort = state.chatReasoningEffort;
    state.editAvatar = bot ? resolveTaskBotAvatar(bot.avatar, bot.id) : null;
  }

  function shortEffortText(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (typeof formatShortEffortLabel === "function") return formatShortEffortLabel(raw);
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }

  function buildReasoningState(pickerConfigId, modelId, currentEffort) {
    const cat = resolveCatalogByPickerId(pickerConfigId);
    if (!cat) return null;
    if (cat.capabilities?.runtimeConfig?.reasoningEffort === false) {
      return { options: [], value: "", showSpeed: false, fastEnabled: false, disabled: false };
    }
    const effectiveModelId = String(modelId || cat.defaultModel || cat.models?.[0]?.id || "").trim();
    const model = (cat.models || []).find((m) => m.id === effectiveModelId);
    let options = [];
    if (typeof reasoningOptionsForModel === "function") {
      options = reasoningOptionsForModel(model).filter((item) => item && item.value);
    } else if (
      model
      && !["unsupported", "unknown"].includes(model?.reasoning?.status)
      && Array.isArray(model?.supportedReasoningEfforts)
    ) {
      options = model.supportedReasoningEfforts
        .map((entry) => {
          const val = typeof entry === "string" ? entry : String(entry?.value || "");
          return val ? { value: val, label: typeof entry === "string" ? shortEffortText(val) : (entry.label || shortEffortText(val)) } : null;
        })
        .filter(Boolean);
    }
    const defaultEffort = String(model?.reasoning?.defaultEffort || "");
    if (defaultEffort && options.some((item) => item.value === defaultEffort)) {
      options = options.map((item) => (item.value === defaultEffort ? { ...item, subtitle: t("默认") } : item));
    }
    const normalizedCurrent = String(currentEffort || "").trim();
    const value = (normalizedCurrent && options.some((item) => item.value === normalizedCurrent))
      ? normalizedCurrent
      : (options.some((item) => item.value === defaultEffort) ? defaultEffort : "");
    return {
      options,
      value,
      showSpeed: false,
      fastEnabled: false,
      disabled: false,
    };
  }

  function resolveBrandKeyFor(catalog, modelId, modelLabel) {
    if (typeof resolveModelBrandKey === "function") {
      const byModel = resolveModelBrandKey(`${modelId || ""} ${modelLabel || ""}`);
      if (byModel) return byModel;
    }
    const p = String(catalog?.provider || "").toLowerCase();
    if (p === "claude-code") return "anthropic";
    if (p === "deepseek-harness") return "deepseek";
    if (p === "codex") return "openai";
    if (p === "antigravity") return "google";
    return "";
  }

  function buildModelPickerSummaryParts({ pickerConfigId, modelId, reasoningEffort, showProvider = false }) {
    const cat = resolveCatalogByPickerId(pickerConfigId);
    const effectiveModelId = modelId || cat?.defaultModel || cat?.models?.[0]?.id || "";
    const matched = (cat?.models || []).find((m) => m.id === effectiveModelId);
    const modelLabel = matched?.label || effectiveModelId || (cat?.defaultModelSource === "runtime-default" ? "由 Provider 决定" : "选择模型");
    const providerLabel = cat?.label || "";
    const rs = buildReasoningState(pickerConfigId, effectiveModelId, reasoningEffort);
    const effortValue = rs && rs.options.length > 0 ? rs.value : "";
    const shortEffort = effortValue ? shortEffortText(effortValue) : "";
    const brandKey = resolveBrandKeyFor(cat, effectiveModelId, modelLabel);
    const iconDesc = typeof providerIconDescriptor === "function" ? providerIconDescriptor(brandKey) : null;
    const isDark = documentRef?.documentElement?.dataset?.resolvedTheme === "dark";
    const filterAttr = iconDesc?.darkFilter && isDark ? ` style="filter:${escapeHtml(iconDesc.darkFilter)}"` : "";
    const iconHtml = iconDesc
      ? `<img class="runtime-summary-brand-icon" src="${escapeHtml(iconDesc.src)}" width="15" height="15" alt="" aria-hidden="true" draggable="false"${filterAttr}>`
      : "";
    const effortHtml = shortEffort
      ? `<span class="runtime-summary-effort${effortValue === "ultra" ? " is-ultra" : ""}">${escapeHtml(shortEffort)}</span>`
      : "";
    const providerHtml = showProvider && providerLabel
      ? `<span class="taskbots-picker-provider-pill">${escapeHtml(providerLabel)}</span>`
      : "";
    const summaryHtml = `${iconHtml}<span class="runtime-summary-model">${escapeHtml(modelLabel)}</span>${effortHtml}${providerHtml}`;
    const titleText = [providerLabel, modelLabel, shortEffort].filter(Boolean).join(" · ");
    return { summaryHtml, titleText };
  }

  function renderModelPickerTriggerHtml({ id, pickerConfigId, modelId, reasoningEffort, fullWidth = false, showProvider = false }) {
    const { summaryHtml, titleText } = buildModelPickerSummaryParts({
      pickerConfigId,
      modelId,
      reasoningEffort,
      showProvider,
    });
    const extraCls = fullWidth ? " taskbots-model-picker-field-btn" : "";
    return `
      <button type="button" id="${id}" class="session-runtime-config-button is-unified-trigger${extraCls}" aria-haspopup="dialog" aria-expanded="false" title="${escapeHtml(titleText)}">
        <span class="session-runtime-config-summary is-unified-summary">${summaryHtml}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>
      </button>
    `;
  }

  function syncModelPickerTriggerButton(anchor, { pickerConfigId, modelId, reasoningEffort, showProvider = false }) {
    if (!anchor) return;
    const { summaryHtml, titleText } = buildModelPickerSummaryParts({
      pickerConfigId,
      modelId,
      reasoningEffort,
      showProvider,
    });
    anchor.title = titleText;
    const summaryEl = anchor.querySelector?.(".session-runtime-config-summary");
    if (summaryEl) summaryEl.innerHTML = summaryHtml;
  }

  function mountModelPicker(container, {
    buttonId,
    getPickerConfigId,
    getModelId,
    getReasoningEffort,
    setSelection,
    setReasoningEffort,
    showProvider = false,
  }) {
    if (typeof createModelPicker !== "function") return;
    const anchor = container.querySelector(`#${buttonId}`);
    if (!anchor || !documentRef?.body || typeof documentRef.createElement !== "function") return;
    const popover = documentRef.createElement("div");
    documentRef.body.append(popover);
    let picker = null;
    const refreshAnchor = () => {
      syncModelPickerTriggerButton(anchor, {
        pickerConfigId: getPickerConfigId(),
        modelId: getModelId(),
        reasoningEffort: getReasoningEffort(),
        showProvider,
      });
    };
    picker = createModelPicker({
      anchor,
      popover,
      unified: true,
      expandSelectedGroup: true,
      keepOpenOnSelect: true,
      t,
      getCatalog: () => providerCatalogs(),
      getSelection: () => {
        const cat = resolveCatalogByPickerId(getPickerConfigId());
        const modelId = getModelId() || cat?.defaultModel || "";
        return {
          providerConfigId: cat?.pickerConfigId || "",
          modelId,
          providerLabel: cat?.label || "",
        };
      },
      getReasoning: () => buildReasoningState(getPickerConfigId(), getModelId(), getReasoningEffort()),
      onSelect: ({ providerConfigId, modelId }) => {
        const nextRs = buildReasoningState(providerConfigId, modelId, getReasoningEffort());
        setSelection({ pickerConfigId: providerConfigId, modelId, reasoningEffort: nextRs?.value || "" });
        refreshAnchor();
      },
      onSelectReasoning: (value) => {
        setReasoningEffort(String(value || ""));
        refreshAnchor();
        picker?.render?.();
      },
    });
    activePickers.push({ picker, popover });
  }

  function stopPolling() {
    if (state.pollTimer) {
      windowRef.clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function buildChatStructuralFingerprint() {
    const messages = state.primaryChat?.messages || [];
    const lastMsgId = messages[messages.length - 1]?.id || "";
    const tasksSig = (state.activeTasks || [])
      .map((item) => `${item.id}:${item.status}:${item.pendingApproval?.approvalId || ""}`)
      .join(",");
    return [
      state.selectedBotId,
      state.primaryChat?.status || "",
      state.primaryChat?.pendingApproval?.approvalId || "",
      state.primaryChat?.errorMessage || "",
      String(messages.length),
      lastMsgId,
      tasksSig,
    ].join("|");
  }

  function syncPolling() {
    stopPolling();
    if (!state.active) return;
    const chatBusy = state.primaryChat
      && (state.primaryChat.status === "running" || state.primaryChat.status === "waiting_approval");
    const taskBusy = (state.activeTasks || []).some((item) => ACTIVE_TASK_STATUSES.has(item.status));
    if (!chatBusy && !taskBusy) return;
    state.pollTimer = windowRef.setInterval(() => {
      if (!state.active || !state.selectedBotId) return;
      void refreshCurrentBotData({ silent: true, preserveInput: true });
    }, 2500);
  }

  async function loadBots({ keepSelection = true } = {}) {
    const data = await requestJson("/taskbots");
    state.bots = Array.isArray(data?.bots) ? data.bots : [];
    if (!keepSelection || !state.bots.some((b) => b.id === state.selectedBotId)) {
      state.selectedBotId = state.bots[0]?.id || "";
      state.primaryChat = null;
      state.activeTasks = [];
      state.liveActivity = null;
      state.lastChatFingerprint = "";
      state.freshHookToken = "";
      syncBotRuntimeDrafts(currentBot());
    }
  }

  function updateLiveActivityInPlace(container) {
    const host = container?.querySelector("#taskbotsLiveActivity");
    const bot = currentBot();
    if (!host || !bot) return false;
    const liveHtml = renderLiveActivityInnerHtml(bot);
    if (!liveHtml) return false;
    host.innerHTML = liveHtml;
    for (const scrollBox of host.querySelectorAll(".taskbots-live-steps, .taskbots-live-reasoning, .taskbots-live-preview")) {
      scrollBox.scrollTop = scrollBox.scrollHeight;
    }
    host.querySelectorAll("[data-inline-cancel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const taskId = btn.getAttribute("data-inline-cancel");
        if (taskId) void cancelInlineTask(taskId);
      });
    });
    return true;
  }

  async function refreshCurrentBotData({ silent = false, preserveInput = false, showSkeleton = false } = {}) {
    const container = rootEl();
    let prevScrollTop = null;
    let wasNearBottom = true;
    const prevMsgCount = state.primaryChat?.messages?.length || 0;

    if (preserveInput && container) {
      const inputEl = container.querySelector("#taskbotChatInput");
      if (inputEl) state.chatDraft = inputEl.value;
      for (const noteEl of container.querySelectorAll("[data-task-note]")) {
        const tid = noteEl.getAttribute("data-task-note");
        if (tid) state.taskDecisionNotes[tid] = noteEl.value;
      }
      const feedEl = container.querySelector("#taskbotsChatFeed");
      if (feedEl) {
        prevScrollTop = feedEl.scrollTop;
        wasNearBottom = (feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight) < 80;
      }
    }

    if (!state.selectedBotId) {
      state.loadingContent = false;
      state.primaryChat = null;
      state.activeTasks = [];
      state.liveActivity = null;
      state.personaState = null;
      state.memoryState = null;
      state.lastChatFingerprint = "";
      render();
      syncPolling();
      return;
    }

    if (showSkeleton && !silent) {
      state.loadingContent = true;
      render();
    }

    const loadSeq = ++state.contentLoadSeq;
    const targetBotId = state.selectedBotId;
    const botId = encodeURIComponent(targetBotId);
    try {
      const botsRes = await requestJson("/taskbots");
      if (loadSeq !== state.contentLoadSeq || targetBotId !== state.selectedBotId) return;
      if (Array.isArray(botsRes?.bots)) state.bots = botsRes.bots;

      if (state.subTab === "chat") {
        const chatRes = await requestJson(`/taskbots/${botId}/chat`);
        if (loadSeq !== state.contentLoadSeq || targetBotId !== state.selectedBotId) return;
        state.primaryChat = chatRes?.thread || null;
        state.activeTasks = Array.isArray(chatRes?.activeTasks) ? chatRes.activeTasks : [];
        state.liveActivity = chatRes?.liveActivity || null;
        state.personaState = chatRes?.personaState || currentBot()?.personaState || null;
        state.memoryState = chatRes?.memoryState || null;
      } else if (state.subTab === "brain") {
        const [filesRes, kbRes] = await Promise.all([
          requestJson(`/taskbots/${botId}/files`),
          requestJson(`/taskbots/${botId}/knowledge`),
        ]);
        if (loadSeq !== state.contentLoadSeq || targetBotId !== state.selectedBotId) return;
        state.coreFiles = filesRes?.files || null;
        state.personaState = state.coreFiles?.personaState || state.personaState;
        state.memoryState = state.coreFiles?.memoryState || state.memoryState;
        state.knowledgeFiles = Array.isArray(kbRes?.files) ? kbRes.files : [];
        if (!state.newKnowledgeMode) {
          if (state.activeDocKey === "__IDENTITY__") {
            state.activeDocContent = state.coreFiles?.identity || "";
          } else if (state.activeDocKey === "__SOUL__") {
            state.activeDocContent = state.coreFiles?.soul || "";
          } else if (state.activeDocKey === "__MEMORY__") {
            state.activeDocContent = state.coreFiles?.memory || "";
          } else if (state.activeDocKey.startsWith("__DAILY__:")) {
            const date = state.activeDocKey.slice("__DAILY__:".length);
            const dailyRes = await requestJson(`/taskbots/${botId}/memory/daily?date=${encodeURIComponent(date)}`);
            if (loadSeq !== state.contentLoadSeq || targetBotId !== state.selectedBotId) return;
            state.activeDocContent = dailyRes?.log?.content ?? "";
          } else if (state.knowledgeFiles.some((f) => f.path === state.activeDocKey)) {
            const fileRes = await requestJson(`/taskbots/${botId}/knowledge/file?path=${encodeURIComponent(state.activeDocKey)}`);
            if (loadSeq !== state.contentLoadSeq || targetBotId !== state.selectedBotId) return;
            state.activeDocContent = fileRes?.file?.content ?? "";
          } else {
            state.activeDocKey = "__IDENTITY__";
            state.activeDocContent = state.coreFiles?.identity || "";
          }
          if (!preserveInput) {
            state.brainDraft = null;
          }
        }
      } else if (state.subTab === "settings") {
        if (!state.editAvatar) syncBotRuntimeDrafts(currentBot());
      }

      state.loadingContent = false;
      const nextFingerprint = state.subTab === "chat" ? buildChatStructuralFingerprint() : "";
      const canPatchLiveOnly = Boolean(
        silent
        && preserveInput
        && state.subTab === "chat"
        && nextFingerprint
        && nextFingerprint === state.lastChatFingerprint
        && container?.querySelector("#taskbotsLiveActivity"),
      );

      if (canPatchLiveOnly && updateLiveActivityInPlace(container)) {
        syncPolling();
        return;
      }

      state.lastChatFingerprint = nextFingerprint;
      render();
      syncPolling();
      if (state.subTab === "chat") {
        const feed = rootEl()?.querySelector("#taskbotsChatFeed");
        if (feed) {
          const nextMsgCount = state.primaryChat?.messages?.length || 0;
          if (!preserveInput || wasNearBottom || nextMsgCount > prevMsgCount) {
            feed.scrollTop = feed.scrollHeight;
          } else if (prevScrollTop !== null) {
            feed.scrollTop = prevScrollTop;
          }
        }
      }
    } catch (error) {
      if (loadSeq !== state.contentLoadSeq) return;
      state.loadingContent = false;
      render();
      if (!silent) notify?.(t(error?.message || "加载智能体数据失败"), "error");
    }
  }

  /** 暂存当前渲染轮次需要挂载为真实 DOM 的 Markdown 正文（renderMarkdown 返回 HTMLElement 而非 HTML 字符串）。 */
  let pendingMarkdownSlots = [];

  function queueMdSlot(markdown) {
    const idx = pendingMarkdownSlots.length;
    pendingMarkdownSlots.push(String(markdown ?? ""));
    return `data-md-slot="${idx}"`;
  }

  function hydrateMarkdownSlots(container) {
    const slots = container.querySelectorAll("[data-md-slot]");
    for (const slot of slots) {
      const idx = Number(slot.getAttribute("data-md-slot"));
      const raw = Number.isInteger(idx) ? (pendingMarkdownSlots[idx] ?? "") : "";
      if (typeof renderMarkdown === "function") {
        try {
          const rendered = renderMarkdown(raw, {});
          if (typeof rendered === "string") {
            slot.innerHTML = rendered;
            continue;
          }
          if (rendered && typeof slot.replaceChildren === "function") {
            slot.replaceChildren(rendered);
            continue;
          }
        } catch {
          // 渲染失败降级纯文本
        }
      }
      slot.innerHTML = `<pre class="taskbots-pre">${escapeHtml(raw)}</pre>`;
    }
    pendingMarkdownSlots = [];
  }

  function renderAvatarStudio(prefix, avatar, seed) {
    const resolved = resolveTaskBotAvatar(avatar, seed);
    const hasCustomMedia = Boolean(resolved.mediaUrl);
    return `
      <div class="taskbots-avatar-studio" data-avatar-studio="${prefix}">
        <div class="taskbots-avatar-preview-col">
          <div id="${prefix}AvatarPreview">${renderTaskBotAvatarSvg(resolved, { seed, sizeClass: "xl" })}</div>
          <input type="file" id="${prefix}AvatarFileInput" class="taskbots-avatar-file-input" accept="${TASKBOT_AVATAR_ACCEPT_ATTR}" hidden>
          <div class="taskbots-avatar-preview-actions">
            <button type="button" class="taskbots-avatar-upload-btn" id="${prefix}UploadAvatarBtn">上传头像</button>
            <button type="button" class="taskbots-inline-link" id="${prefix}ClearAvatarMediaBtn"${hasCustomMedia ? "" : " hidden"}>恢复默认</button>
            <button type="button" class="taskbots-inline-link" id="${prefix}RandomAvatarBtn"${hasCustomMedia ? " hidden" : ""}>随机形象</button>
          </div>
        </div>
        <div class="taskbots-avatar-rows">
          <div class="taskbots-chip-row" aria-label="选择角色">
            ${TASKBOT_MASCOTS.map((m) => (
              `<button type="button" class="taskbots-mascot-chip${!hasCustomMedia && m.id === resolved.mascot ? " active" : ""}" data-av-prefix="${prefix}" data-av-field="mascot" data-av-value="${m.id}">${escapeHtml(m.label)}</button>`
            )).join("")}
          </div>
          <div class="taskbots-chip-row" aria-label="选择配饰">
            ${TASKBOT_ACCESSORIES.map((a) => (
              `<button type="button" class="taskbots-mascot-chip${!hasCustomMedia && a.id === resolved.accessory ? " active" : ""}" data-av-prefix="${prefix}" data-av-field="accessory" data-av-value="${a.id}">${escapeHtml(a.label)}</button>`
            )).join("")}
          </div>
          <div class="taskbots-chip-row" aria-label="选择配色">
            ${TASKBOT_PALETTES.map((p) => (
              `<button type="button" class="taskbots-swatch-btn taskbots-swatch-${p.id}${!hasCustomMedia && p.id === resolved.palette ? " active" : ""}" title="${escapeHtml(p.label)}" aria-label="${escapeHtml(p.label)}" data-av-prefix="${prefix}" data-av-field="palette" data-av-value="${p.id}"></button>`
            )).join("")}
          </div>
          <div class="taskbots-avatar-hint">支持 PNG / JPG / WebP（≤2MB）、GIF（≤5MB）、MP4 / WebM 小视频（≤8MB）</div>
        </div>
      </div>
    `;
  }

  /** 生成与会话页 #sessionRestoreLoading 一致的统一加载蒙层，消除各页差异化骨架或纯文本占位。 */
  function renderUnifiedOverlay({ mainOnly = false, label = "正在加载智能体" } = {}) {
    return `
      <div class="session-restore-loading${mainOnly ? " is-main-only" : ""}" role="status" aria-live="polite">
        <span class="sr-only">${escapeHtml(t(label))}</span>
        <div class="session-restore-sidebar" aria-hidden="true">
          <div class="session-restore-sidebar-lines">
            <span class="session-restore-line session-restore-line-long"></span>
            <span class="session-restore-line session-restore-line-medium"></span>
            <span class="session-restore-line session-restore-line-short"></span>
          </div>
        </div>
        <div class="session-restore-main" aria-hidden="true">
          <div class="session-restore-signal">
            <span class="session-restore-pixels">
              <i class="session-restore-pixel"></i>
              <i class="session-restore-pixel"></i>
              <i class="session-restore-pixel"></i>
              <i class="session-restore-pixel"></i>
            </span>
          </div>
          <div class="session-restore-message-stack">
            <div class="session-restore-message">
              <span class="session-restore-line session-restore-line-long"></span>
              <span class="session-restore-line session-restore-line-medium"></span>
              <span class="session-restore-line session-restore-line-short"></span>
            </div>
            <div class="session-restore-message session-restore-message-compact">
              <span class="session-restore-line session-restore-line-medium"></span>
              <span class="session-restore-line session-restore-line-short"></span>
            </div>
          </div>
          <div class="session-restore-composer"></div>
        </div>
      </div>
    `;
  }

  function renderSidebar() {
    const itemsHtml = state.loadingBots && state.bots.length === 0
      ? ""
      : state.bots.length === 0
        ? `<div class="taskbots-empty">${escapeHtml(t("点击右上角 + 创建智能体"))}</div>`
        : state.bots.map((bot) => {
          const activeClass = bot.id === state.selectedBotId ? " active" : "";
          const cat = resolveCatalogByBot(bot);
          const subText = [cat?.label || bot.provider, bot.model || cat?.defaultModel].filter(Boolean).join(" · ");
          const dot = bot.stats?.awaitingConfirmation > 0
            ? `<span class="taskbot-dot tone-warn" title="有待确认方案"></span>`
            : bot.stats?.activeTasks > 0
              ? `<span class="taskbot-dot tone-primary" title="运行中"></span>`
              : "";
          return `
            <button type="button" class="taskbot-list-item${activeClass}" data-select-bot="${escapeHtml(bot.id)}">
              ${renderTaskBotAvatarSvg(bot.avatar, { seed: bot.id, sizeClass: "sm" })}
              <div class="taskbot-list-item-body">
                <div class="taskbot-list-item-head">
                  <span class="taskbot-list-item-name">${escapeHtml(bot.name)}</span>
                  ${dot}
                </div>
                <span class="taskbot-list-item-sub">${escapeHtml(subText)}</span>
              </div>
            </button>
          `;
        }).join("");

    return `
      <aside class="console-workbench-sidebar" aria-label="${escapeHtml(t("智能体列表"))}">
        <div class="console-workbench-sidebar-head">
          <strong class="console-workbench-sidebar-title">${escapeHtml(t("智能体"))}</strong>
          <div class="console-workbench-sidebar-actions">
            <button type="button" class="icon-button" id="taskbotsCreateOpenBtn" title="${escapeHtml(t("新建智能体"))}" aria-label="${escapeHtml(t("新建智能体"))}">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg>
            </button>
          </div>
        </div>
        <div class="console-workbench-sidebar-scroll">
          <div class="console-workbench-sidebar-group">
            <div class="taskbot-sidebar-list">${itemsHtml}</div>
          </div>
        </div>
      </aside>
    `;
  }

  function renderTaskMessageEyebrow(msg) {
    if (!msg.taskId) return "";
    const eventLabelMap = {
      submitted: "群任务",
      confirmed: "确认执行",
      revised: "补充重析",
      cancelled: "取消任务",
    };
    const prefix = eventLabelMap[msg.taskEvent] || "任务";
    const sourceText = msg.sourceLabel ? ` · ${msg.sourceLabel}` : "";
    return `
      <div class="taskbots-msg-task-eyebrow">
        <span class="taskbot-badge tone-primary">${escapeHtml(`${prefix}${sourceText}`)}</span>
        <span class="taskbots-msg-task-id">${escapeHtml(msg.taskId)}</span>
      </div>
    `;
  }

  function renderAssistantTaskBadges(msg, awaitingTaskIds) {
    if (!msg.taskId) return "";
    const badges = [];
    if (msg.taskEvent === "plan_ready") {
      const stillWaiting = awaitingTaskIds.has(msg.taskId);
      badges.push(`<span class="taskbot-badge ${stillWaiting ? "tone-warn" : "tone-default"}">${stillWaiting ? "待确认方案" : "分析方案"}</span>`);
    } else if (msg.taskEvent === "completed") {
      badges.push(`<span class="taskbot-badge tone-ok">已完成交付</span>`);
    } else if (msg.taskEvent === "failed") {
      badges.push(`<span class="taskbot-badge tone-danger">执行失败</span>`);
    }
    if (msg.gitBranch) {
      badges.push(`<span class="taskbot-badge tone-default">${escapeHtml(msg.gitBranch)}</span>`);
    }
    badges.push(`<span class="taskbots-msg-task-id">${escapeHtml(msg.taskId)}</span>`);
    return badges.join("");
  }

  function renderLiveActivityInnerHtml(bot) {
    const activity = state.liveActivity;
    const isChatRunning = state.primaryChat?.status === "running";
    if (!activity && !isChatRunning) return "";
    const label = activity?.label || "思考与执行中…";
    const taskId = activity?.kind === "task" ? activity.taskId : "";
    const steps = Array.isArray(activity?.steps) ? activity.steps : [];
    const reasoning = activity?.reasoning ? String(activity.reasoning).trim() : "";
    const preview = activity?.preview ? String(activity.preview).trim() : "";

    const stepsHtml = steps.length > 0
      ? `
        <div class="taskbots-live-steps" aria-label="执行过程">
          ${steps.map((step) => {
            const stateCls = step.status === "completed"
              ? "is-done"
              : step.status === "failed"
                ? "is-failed"
                : "is-running";
            const kindCls = step.kind === "command" ? " is-cmd" : "";
            const marker = step.status === "completed"
              ? "✓"
              : step.status === "failed"
                ? "!"
                : "●";
            return `
              <div class="taskbots-live-step ${stateCls}">
                <span class="taskbots-live-step-mark" aria-hidden="true">${marker}</span>
                <span class="taskbots-live-step-text${kindCls}">${escapeHtml(step.title)}</span>
              </div>
            `;
          }).join("")}
        </div>
      `
      : "";

    const reasoningHtml = reasoning
      ? `<div class="taskbots-live-reasoning"><span class="taskbots-live-section-tag">思考过程</span><div class="taskbots-live-reasoning-text">${escapeHtml(reasoning)}</div></div>`
      : "";

    const previewHtml = preview
      ? `<div class="taskbots-live-preview">${escapeHtml(preview)}</div>`
      : "";

    const hasDetails = Boolean(stepsHtml || reasoningHtml || previewHtml);

    return `
      <div class="taskbots-msg-bot-head">
        ${renderTaskBotAvatarSvg(bot.avatar, { seed: bot.id, sizeClass: "xs" })}
        <span class="taskbots-msg-bot-name">${escapeHtml(bot.name)}</span>
        <span class="taskbots-live-pill">
          <span class="taskbots-live-dot" aria-hidden="true"></span>
          <span>${escapeHtml(label)}</span>
        </span>
        ${taskId ? `<span class="taskbots-msg-task-id">${escapeHtml(taskId)}</span>` : ""}
        ${taskId ? `<button type="button" class="taskbots-inline-link" data-inline-cancel="${escapeHtml(taskId)}">取消任务</button>` : ""}
      </div>
      ${hasDetails ? `<div class="taskbots-live-panel">${stepsHtml}${reasoningHtml}${previewHtml}</div>` : ""}
    `;
  }

  function renderInlineActiveTaskCards(bot) {
    const active = state.activeTasks || [];
    if (active.length === 0) return "";
    const parts = [];
    for (const task of active) {
      if (task.pendingApproval) {
        parts.push(`
          <div class="taskbots-notice-bar" data-inline-task-card="${escapeHtml(task.id)}">
            <div class="taskbots-inline-card-head">
              <strong>需要授权后继续执行</strong>
              <span class="taskbots-msg-task-id">${escapeHtml(task.id)}</span>
            </div>
            <div class="taskbots-meta-note">${escapeHtml(task.pendingApproval.summary)}${task.pendingApproval.command ? `（命令：${escapeHtml(task.pendingApproval.command)}）` : ""}</div>
            <div class="taskbots-actions">
              <button type="button" class="primary-button" data-inline-task-approval="approved" data-task-id="${escapeHtml(task.id)}" data-approval-id="${escapeHtml(task.pendingApproval.approvalId)}">允许执行</button>
              <button type="button" class="ghost-button" data-inline-task-approval="rejected" data-task-id="${escapeHtml(task.id)}" data-approval-id="${escapeHtml(task.pendingApproval.approvalId)}">拒绝</button>
            </div>
          </div>
        `);
        continue;
      }
      if (task.status === "awaiting_confirmation") {
        const savedNote = state.taskDecisionNotes[task.id] || "";
        const canReplay = Boolean(task.callbackUrl || bot.webhook?.url);
        parts.push(`
          <div class="taskbots-inline-task-card" data-inline-task-card="${escapeHtml(task.id)}">
            <div class="taskbots-inline-card-head">
              <div class="taskbots-inline-card-title-row">
                ${statusBadgeHtml(task.status)}
                <span class="taskbots-inline-card-title">${escapeHtml(task.title)}</span>
              </div>
              <span class="taskbots-msg-task-id">${escapeHtml(task.id)}</span>
            </div>
            <input
              type="text"
              class="taskbots-inline-note-input"
              data-task-note="${escapeHtml(task.id)}"
              value="${escapeHtml(savedNote)}"
              placeholder="可选：补充要求或重析意见（例如：确认执行，先只做 P0）"
            >
            <div class="taskbots-actions">
              <button type="button" class="primary-button" data-inline-confirm="${escapeHtml(task.id)}">确认并执行</button>
              <button type="button" class="ghost-button" data-inline-revise="${escapeHtml(task.id)}">按意见重析</button>
              <button type="button" class="ghost-button" data-inline-cancel="${escapeHtml(task.id)}">取消</button>
              ${canReplay ? `<button type="button" class="taskbots-inline-link" data-inline-replay="${escapeHtml(task.id)}">重发群通知</button>` : ""}
            </div>
          </div>
        `);
      }
    }
    return parts.join("");
  }

  function renderPersonaBootstrapCard(bot) {
    const policy = bot?.memoryPolicy || { autoExtract: true, autoPersonaBootstrap: true };
    const persona = state.personaState || bot?.personaState;
    if (!policy.autoPersonaBootstrap || !persona || persona.bootstrapStatus !== "pending") {
      return "";
    }
    const missing = Array.isArray(persona.missingDimensions) ? persona.missingDimensions : [];
    const completeness = Number(persona.completeness || 0);
    return `
      <div class="taskbots-persona-guide" id="taskbotsPersonaGuideCard">
        <div class="taskbots-persona-guide-head">
          <div>
            <strong>完善「${escapeHtml(bot.name)}」的人格与协作偏好</strong>
            <span class="taskbot-badge tone-primary">人格完整度 ${completeness}%</span>
          </div>
          <button type="button" class="taskbots-inline-link" id="taskbotDismissPersonaGuideBtn">暂不需要</button>
        </div>
        <div class="taskbots-meta-note">
          尚未明确：${escapeHtml(missing.length > 0 ? missing.join("、") : "服务对象、沟通风格、汇报偏好、协作红线")}。设定后将持久保存在 IDENTITY.md，跨会话自动遵循。
        </div>
        <div class="taskbots-actions">
          <button type="button" class="primary-button" id="taskbotStartPersonaGuideBtn">对话引导设定</button>
          <button type="button" class="ghost-button" id="taskbotQuickExtractPersonaBtn" ${state.extractingPersona ? "disabled" : ""}>${state.extractingPersona ? "正在提炼…" : "从仓库与历史自动提炼"}</button>
        </div>
      </div>
    `;
  }

  function renderChatTab(bot) {
    const thread = state.primaryChat;
    const messages = thread?.messages || [];
    const activeTasks = state.activeTasks || [];
    const awaitingTaskIds = new Set(
      activeTasks.filter((item) => item.status === "awaiting_confirmation").map((item) => item.id),
    );
    const isBusy = thread?.status === "running" || thread?.status === "waiting_approval";
    const pendingApproval = thread?.pendingApproval;
    const hasRunningActivity = Boolean(state.liveActivity) || thread?.status === "running";
    const personaGuideHtml = renderPersonaBootstrapCard(bot);

    let streamHtml = "";
    if (state.loadingContent && !thread) {
      streamHtml = "";
    } else if (messages.length === 0 && activeTasks.length === 0 && !hasRunningActivity) {
      streamHtml = `
        <div class="taskbots-chat-welcome">
          ${renderTaskBotAvatarSvg(bot.avatar, { seed: bot.id, sizeClass: "xl" })}
          <h4>${escapeHtml(bot.name)}</h4>
          ${bot.description ? `<p>${escapeHtml(bot.description)}</p>` : ""}
        </div>
        ${personaGuideHtml}
      `;
    } else {
      streamHtml = (personaGuideHtml ? `${personaGuideHtml}` : "") + messages.map((msg) => {
        if (msg.role === "user") {
          return `
            <div class="taskbots-msg-user-row">
              <div class="taskbots-msg-user-wrap">
                ${renderTaskMessageEyebrow(msg)}
                <div class="taskbots-msg-user-bubble">${escapeHtml(msg.content)}</div>
              </div>
            </div>
          `;
        }
        const meta = [msg.model || msg.provider, formatTime(msg.createdAt)].filter(Boolean).join(" · ");
        const taskBadges = renderAssistantTaskBadges(msg, awaitingTaskIds);
        const changedFilesHtml = Array.isArray(msg.changedFiles) && msg.changedFiles.length > 0
          ? `<details class="taskbots-changed-files"><summary>改动文件（${msg.changedFiles.length}）</summary><pre class="taskbots-pre">${escapeHtml(msg.changedFiles.join("\n"))}</pre></details>`
          : "";
        return `
          <div class="taskbots-msg-bot-row">
            <div class="taskbots-msg-bot-head">
              ${renderTaskBotAvatarSvg(bot.avatar, { seed: bot.id, sizeClass: "xs" })}
              <span class="taskbots-msg-bot-name">${escapeHtml(bot.name)}</span>
              ${taskBadges}
              <span class="taskbots-msg-bot-meta">${escapeHtml(meta)}</span>
            </div>
            <div class="taskbots-msg-bot-body" ${queueMdSlot(msg.content)}></div>
            ${changedFilesHtml}
          </div>
        `;
      }).join("");

      if (pendingApproval) {
        streamHtml += `
          <div class="taskbots-notice-bar">
            <strong>需要授权后继续执行</strong>
            <div class="taskbots-meta-note">${escapeHtml(pendingApproval.summary)}${pendingApproval.command ? `（命令：${escapeHtml(pendingApproval.command)}）` : ""}</div>
            <div class="taskbots-actions">
              <button type="button" class="primary-button" data-chat-approval="approved" data-approval-id="${escapeHtml(pendingApproval.approvalId)}">允许执行</button>
              <button type="button" class="ghost-button" data-chat-approval="rejected" data-approval-id="${escapeHtml(pendingApproval.approvalId)}">拒绝</button>
            </div>
          </div>
        `;
      }

      streamHtml += renderInlineActiveTaskCards(bot);

      if (hasRunningActivity) {
        streamHtml += `<div class="taskbots-msg-bot-row taskbots-live-activity" id="taskbotsLiveActivity">${renderLiveActivityInnerHtml(bot)}</div>`;
      }

      if (thread?.errorMessage && thread.status === "error") {
        streamHtml += `<div class="taskbots-notice-bar"><strong>执行异常</strong><div class="taskbots-meta-note">${escapeHtml(thread.errorMessage)}</div></div>`;
      }
    }

    const modelPickerBtnHtml = renderModelPickerTriggerHtml({
      id: "tbChatModelPickerBtn",
      pickerConfigId: state.chatPickerConfigId,
      modelId: state.chatModel,
      reasoningEffort: state.chatReasoningEffort,
      fullWidth: false,
      showProvider: false,
    });

    const actionButton = isBusy
      ? `<button type="button" class="session-send-button is-interrupt" id="taskbotInterruptChatBtn" title="停止回复" aria-label="停止回复"><svg class="session-stop-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"></rect></svg></button>`
      : `<button type="button" class="session-send-button" id="taskbotSendChatBtn" title="发送消息" aria-label="发送消息"><svg class="session-send-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"></path><path d="m5 12 7-7 7 7"></path></svg></button>`;

    const clearBtnHtml = messages.length > 0 && !isBusy
      ? `<button type="button" class="icon-button taskbots-clear-btn" id="taskbotClearChatBtn" title="清空对话记录" aria-label="清空对话记录"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="M19 6l-1 14H6L5 6"></path></svg></button>`
      : "";

    return `
      <div class="taskbots-chat-stage">
        <div class="taskbots-chat-feed" id="taskbotsChatFeed">
          <div class="taskbots-chat-stream">${streamHtml}</div>
        </div>
        <div class="session-input-bar taskbots-input-bar">
          <div class="session-input-box">
            <div class="session-composer-body">
              <textarea id="taskbotChatInput" rows="1" placeholder="给「${escapeHtml(bot.name)}」发消息，Enter 发送">${escapeHtml(state.chatDraft)}</textarea>
            </div>
            <div class="session-composer-toolbar">
              <div class="taskbots-composer-left">${clearBtnHtml}</div>
              <div class="session-runtime-config-wrap">${modelPickerBtnHtml}</div>
              ${actionButton}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderBrainTab(bot) {
    if (state.loadingContent && !state.coreFiles) {
      return `<div class="taskbots-body taskbots-brain-body"></div>`;
    }
    const files = state.coreFiles || {
      identityBytes: 0,
      soulBytes: 0,
      memoryBytes: 0,
      maxIdentityBytes: 8192,
      maxSoulBytes: 16384,
      maxMemoryBytes: 24576,
      dailyLogs: [],
    };
    const persona = files.personaState || state.personaState || bot?.personaState;
    const memState = files.memoryState || state.memoryState;
    const policy = bot?.memoryPolicy || { autoExtract: true, autoPersonaBootstrap: true };
    const dailyLogs = Array.isArray(files.dailyLogs) ? files.dailyLogs : [];
    const isDailyReadonly = !state.newKnowledgeMode && state.activeDocKey.startsWith("__DAILY__:");
    const isCore = !state.newKnowledgeMode
      && (state.activeDocKey === "__IDENTITY__" || state.activeDocKey === "__SOUL__" || state.activeDocKey === "__MEMORY__");

    const currentText = state.brainDraft !== null
      ? state.brainDraft
      : (state.newKnowledgeMode ? "" : state.activeDocContent);
    const isDirty = !isDailyReadonly && state.brainDraft !== null && state.brainDraft !== (state.newKnowledgeMode ? "" : state.activeDocContent);
    const viewMode = state.newKnowledgeMode ? "edit" : (state.brainViewMode === "preview" ? "preview" : "edit");

    const maxBytes = state.activeDocKey === "__IDENTITY__"
      ? files.maxIdentityBytes
      : state.activeDocKey === "__SOUL__"
        ? files.maxSoulBytes
        : state.activeDocKey === "__MEMORY__"
          ? files.maxMemoryBytes
          : 512 * 1024;
    const currentBytes = new TextEncoder().encode(currentText || "").length;
    const lineCount = currentText ? currentText.split(/\r?\n/).length : 0;
    const quotaPct = maxBytes > 0 ? Math.min(100, Math.round((currentBytes / maxBytes) * 100)) : 0;
    const quotaTone = quotaPct >= 90 ? "danger" : quotaPct >= 75 ? "warn" : "primary";

    const docHeading = state.newKnowledgeMode
      ? { name: "新建知识文档", subtitle: t("Markdown / 文本 · 自动纳入该智能体知识检索") }
      : state.activeDocKey === "__IDENTITY__"
        ? { name: "IDENTITY.md", subtitle: "身份定位、服务对象与沟通风格" }
        : state.activeDocKey === "__SOUL__"
          ? { name: "SOUL.md", subtitle: "行为准则、工程红线与协作规范" }
          : state.activeDocKey === "__MEMORY__"
            ? { name: "MEMORY.md", subtitle: "独立沉淀的长期约定、技术决策与业务事实" }
            : isDailyReadonly
              ? { name: `${state.activeDocKey.slice("__DAILY__:".length)}.md`, subtitle: "每日自动沉淀的记忆流水（只读归档）" }
              : { name: state.activeDocKey, subtitle: "专属知识库文档" };

    const personaPct = Math.max(0, Math.min(100, Number(persona?.completeness || 0)));
    const statusSummary = memState?.lastExtractedAt
      ? `最近提炼：${formatTime(memState.lastExtractedAt)}${memState.lastExtractedSummary ? `（${memState.lastExtractedSummary}）` : ""}`
      : "对话与任务完成后自动提炼长期记忆与风格偏好";

    const previewHtml = currentText.trim()
      ? `<div id="taskbotDocPreview" class="taskbots-brain-preview markdown-body" ${queueMdSlot(currentText)}></div>`
      : `<div id="taskbotDocPreview" class="taskbots-brain-preview taskbots-empty">当前文档为空，切换至「编辑」开始编写内容。</div>`;

    return `
      <div class="taskbots-body taskbots-brain-body">
        <div class="taskbots-body-inner taskbots-brain-inner">
          <div class="taskbots-brain-toolbar">
            <div class="taskbots-brain-status">
              <span class="taskbot-badge ${policy.autoExtract ? "tone-ok" : "tone-default"}">${policy.autoExtract ? "自动记忆已开启" : "自动记忆已关闭"}</span>
              ${persona ? `
                <div class="taskbots-completeness-chip" title="人格档案完整度">
                  <span class="taskbots-completeness-label">人格完整度 ${personaPct}%</span>
                  <span class="taskbots-progress-track" aria-hidden="true">
                    <span class="taskbots-progress-fill tone-primary" style="width:${personaPct}%"></span>
                  </span>
                </div>
              ` : ""}
              <span class="taskbots-meta-note taskbots-brain-summary" title="${escapeHtml(statusSummary)}">${escapeHtml(statusSummary)}</span>
            </div>
            <div class="taskbots-actions">
              <button type="button" class="ghost-button" id="taskbotExtractMemoryBtn" aria-busy="${state.extractingMemory ? "true" : "false"}" ${state.extractingMemory ? "disabled" : ""}>${state.extractingMemory ? "正在提炼记忆…" : "立即提炼记忆"}</button>
              <button type="button" class="ghost-button" id="taskbotExtractPersonaBtn" aria-busy="${state.extractingPersona ? "true" : "false"}" ${state.extractingPersona ? "disabled" : ""}>${state.extractingPersona ? "正在提炼人格…" : "自动提炼人格"}</button>
            </div>
          </div>
          <div class="taskbots-split taskbots-brain-split">
            <nav class="taskbots-sublist taskbots-brain-nav" aria-label="记忆与知识文档目录">
              <div class="taskbots-sublist-section-label is-first">核心档案</div>
              <button type="button" class="taskbots-sublist-row${!state.newKnowledgeMode && state.activeDocKey === "__IDENTITY__" ? " active" : ""}" data-select-doc="__IDENTITY__">
                <div class="taskbots-sublist-row-top">
                  <span class="taskbots-sublist-title">IDENTITY.md</span>
                  <span class="taskbots-size-tag">${formatBytes(files.identityBytes)}</span>
                </div>
                <div class="taskbots-meta-note">身份与沟通风格</div>
              </button>
              <button type="button" class="taskbots-sublist-row${!state.newKnowledgeMode && state.activeDocKey === "__SOUL__" ? " active" : ""}" data-select-doc="__SOUL__">
                <div class="taskbots-sublist-row-top">
                  <span class="taskbots-sublist-title">SOUL.md</span>
                  <span class="taskbots-size-tag">${formatBytes(files.soulBytes)}</span>
                </div>
                <div class="taskbots-meta-note">人设与行为规范</div>
              </button>
              <button type="button" class="taskbots-sublist-row${!state.newKnowledgeMode && state.activeDocKey === "__MEMORY__" ? " active" : ""}" data-select-doc="__MEMORY__">
                <div class="taskbots-sublist-row-top">
                  <span class="taskbots-sublist-title">MEMORY.md</span>
                  <span class="taskbots-size-tag">${formatBytes(files.memoryBytes)}</span>
                </div>
                <div class="taskbots-meta-note">长期记忆 · 独立隔离</div>
              </button>
              ${dailyLogs.length > 0 ? `
                <div class="taskbots-sublist-section-label">每日记忆流水（最近 ${dailyLogs.length} 天）</div>
                ${dailyLogs.slice(0, 7).map((log) => {
                  const key = `__DAILY__:${log.date}`;
                  return `
                    <button type="button" class="taskbots-sublist-row${!state.newKnowledgeMode && state.activeDocKey === key ? " active" : ""}" data-select-doc="${escapeHtml(key)}">
                      <div class="taskbots-sublist-row-top">
                        <span class="taskbots-sublist-title">${escapeHtml(log.date)}.md</span>
                        <span class="taskbots-size-tag">${formatBytes(log.sizeBytes)}</span>
                      </div>
                      <div class="taskbots-meta-note">自动沉淀归档</div>
                    </button>
                  `;
                }).join("")}
              ` : ""}
              <div class="taskbots-sublist-section-head">
                <span class="taskbots-sublist-section-label">专属知识库</span>
                <div class="taskbots-sublist-section-tools">
                  <button type="button" class="taskbots-inline-link" id="taskbotNewKnowledgeBtn">+ 新建</button>
                  <label class="taskbots-inline-link" for="taskbotUploadKnowledgeInput">上传</label>
                  <input id="taskbotUploadKnowledgeInput" type="file" accept=".md,.markdown,.txt,.json,.yaml,.yml,.csv" hidden>
                </div>
              </div>
              ${state.knowledgeFiles.length > 0 ? state.knowledgeFiles.map((file) => `
                <button type="button" class="taskbots-sublist-row${!state.newKnowledgeMode && state.activeDocKey === file.path ? " active" : ""}" data-select-doc="${escapeHtml(file.path)}">
                  <div class="taskbots-sublist-row-top">
                    <span class="taskbots-sublist-title">${escapeHtml(file.title)}</span>
                    <span class="taskbots-size-tag">${formatBytes(file.sizeBytes)}</span>
                  </div>
                  <div class="taskbots-meta-note">${escapeHtml(file.path)}</div>
                </button>
              `).join("") : `<div class="taskbots-sublist-empty">暂无知识库文档</div>`}
            </nav>
            <section class="taskbots-card taskbots-brain-editor-card" aria-label="文档内容区">
              <div class="taskbots-brain-editor-head">
                <div class="taskbots-brain-doc-meta">
                  <h4 class="taskbots-card-title">${escapeHtml(docHeading.name)}</h4>
                  <span class="taskbots-meta-note">${escapeHtml(docHeading.subtitle)}</span>
                </div>
                <div class="taskbots-actions">
                  ${!state.newKnowledgeMode ? `
                    <div class="taskbots-doc-mode-switch" role="tablist" aria-label="视图切换">
                      <button type="button" class="taskbots-doc-mode-btn${viewMode === "edit" ? " active" : ""}" data-brain-view="edit" role="tab" aria-selected="${viewMode === "edit" ? "true" : "false"}">${isDailyReadonly ? "源码" : "编辑"}</button>
                      <button type="button" class="taskbots-doc-mode-btn${viewMode === "preview" ? " active" : ""}" data-brain-view="preview" role="tab" aria-selected="${viewMode === "preview" ? "true" : "false"}">预览</button>
                    </div>
                  ` : ""}
                  <button type="button" class="ghost-button" id="taskbotCopyDocBtn">复制</button>
                  ${!isDailyReadonly ? `<button type="button" class="primary-button" id="taskbotSaveDocBtn">保存</button>` : `<span class="taskbot-badge tone-default">只读归档</span>`}
                  ${!isCore && !isDailyReadonly && !state.newKnowledgeMode ? `<button type="button" class="ghost-button" id="taskbotDeleteKnowledgeBtn">删除</button>` : ""}
                </div>
              </div>
              ${state.newKnowledgeMode ? `
                <div class="taskbots-field taskbots-brain-path-field">
                  <label for="taskbotKnowledgePathInput">相对路径</label>
                  <input id="taskbotKnowledgePathInput" class="taskbots-input" placeholder="guide/release.md">
                </div>
              ` : ""}
              <div class="taskbots-brain-editor-surface">
                ${viewMode === "preview"
                  ? previewHtml
                  : `<textarea id="taskbotDocEditor" class="taskbots-textarea code" spellcheck="false" placeholder="在此编写 Markdown 内容，支持 Ctrl/Cmd + S 快捷保存…" ${isDailyReadonly ? "readonly" : ""}>${escapeHtml(currentText)}</textarea>`}
              </div>
              <div class="taskbots-brain-editor-foot">
                <div class="taskbots-brain-foot-left">
                  <span id="taskbotDocStats">${lineCount} 行 · ${currentText.length} 字符 · ${formatBytes(currentBytes)} / ${formatBytes(maxBytes)}</span>
                  <span class="taskbots-progress-track is-compact" aria-hidden="true">
                    <span id="taskbotDocQuotaFill" class="taskbots-progress-fill tone-${quotaTone}" style="width:${quotaPct}%"></span>
                  </span>
                </div>
                <span id="taskbotDocDirtyHint" class="taskbots-meta-note">${isDirty ? "有未保存修改 · Ctrl/Cmd + S 保存" : (isDailyReadonly ? "只读归档文档" : "Ctrl/Cmd + S 快捷保存")}</span>
              </div>
            </section>
          </div>
        </div>
      </div>
    `;
  }

  function renderSettingsTab(bot) {
    const origin = windowRef.location?.origin || "http://127.0.0.1:8787";
    const hookBase = `${origin}/hooks/taskbots/${bot.id}`;
    const curlSample = [
      `curl -X POST "${hookBase}/tasks" \\`,
      `  -H "Authorization: Bearer <BOT_HOOK_TOKEN>" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '{"prompt":"汇总群内需求与Bug，输出优先级与方案"}'`,
    ].join("\n");

    const modelPickerHtml = renderModelPickerTriggerHtml({
      id: "tbEditModelPickerBtn",
      pickerConfigId: state.editPickerConfigId,
      modelId: state.editModel,
      reasoningEffort: state.editReasoningEffort,
      fullWidth: true,
      showProvider: true,
    });

    return `
      <div class="taskbots-body">
        <div class="taskbots-body-inner">
          <div class="taskbots-card">
            <div class="taskbots-card-head">
              <h4 class="taskbots-card-title">形象与模型配置</h4>
              <button type="button" class="ghost-button" id="taskbotDeleteBotBtn">${escapeHtml(t("删除智能体"))}</button>
            </div>
            ${renderAvatarStudio("tbEdit", state.editAvatar || bot.avatar, bot.id)}
            <div class="taskbots-form-grid">
              <div class="taskbots-field">
                <label for="tbEditName">名称</label>
                <input id="tbEditName" class="taskbots-input" value="${escapeHtml(bot.name)}">
              </div>
              <div class="taskbots-field">
                <label for="tbEditEnabled">状态</label>
                <select id="tbEditEnabled" class="taskbots-select">
                  <option value="true" ${bot.enabled ? "selected" : ""}>已启用</option>
                  <option value="false" ${!bot.enabled ? "selected" : ""}>已停用</option>
                </select>
              </div>
              <div class="taskbots-field full">
                <label for="tbEditDesc">简介</label>
                <input id="tbEditDesc" class="taskbots-input" value="${escapeHtml(bot.description || "")}">
              </div>
              <div class="taskbots-field full">
                <label for="tbEditModelPickerBtn">默认 Provider 与模型</label>
                ${modelPickerHtml}
              </div>
              <div class="taskbots-field">
                <label for="tbEditMode">外部任务模式</label>
                <select id="tbEditMode" class="taskbots-select">
                  <option value="plan-then-execute" ${bot.executionMode === "plan-then-execute" ? "selected" : ""}>先方案后确认执行</option>
                  <option value="direct" ${bot.executionMode === "direct" ? "selected" : ""}>直接执行并输出</option>
                </select>
              </div>
              <div class="taskbots-field">
                <label for="tbEditWorktree">仓库隔离策略</label>
                <select id="tbEditWorktree" class="taskbots-select">
                  <option value="isolated" ${bot.worktreeMode === "isolated" ? "selected" : ""}>独立 Git Worktree 分支</option>
                  <option value="direct" ${bot.worktreeMode === "direct" ? "selected" : ""}>直接绑定目录</option>
                </select>
              </div>
              <div class="taskbots-field full">
                <label for="tbEditWorkspace">绑定代码仓库目录（可选）</label>
                <input id="tbEditWorkspace" class="taskbots-input" value="${escapeHtml(bot.workspacePath || "")}" placeholder="/data/your-repo">
              </div>
              <div class="taskbots-field full">
                <label for="tbEditRepoKnowledge">仓库关联只读文档路径（每行一条）</label>
                <textarea id="tbEditRepoKnowledge" class="taskbots-textarea">${escapeHtml((bot.repoKnowledgePaths || []).join("\n"))}</textarea>
              </div>
              <div class="taskbots-field">
                <label for="tbEditPermission">执行权限模式</label>
                <select id="tbEditPermission" class="taskbots-select">
                  <option value="auto" ${bot.permissionMode === "auto" ? "selected" : ""}>auto</option>
                  <option value="ask" ${bot.permissionMode === "ask" ? "selected" : ""}>ask</option>
                  <option value="full" ${bot.permissionMode === "full" ? "selected" : ""}>full</option>
                </select>
              </div>
              <div class="taskbots-field">
                <label for="tbEditAutoExtract">自动记忆提取（Orca 双层沉淀）</label>
                <select id="tbEditAutoExtract" class="taskbots-select">
                  <option value="true" ${bot.memoryPolicy?.autoExtract !== false ? "selected" : ""}>开启（自动沉淀至 MEMORY.md 与每日流水）</option>
                  <option value="false" ${bot.memoryPolicy?.autoExtract === false ? "selected" : ""}>关闭（仅手动提炼与编辑）</option>
                </select>
              </div>
              <div class="taskbots-field">
                <label for="tbEditAutoBootstrap">人格首次引导</label>
                <select id="tbEditAutoBootstrap" class="taskbots-select">
                  <option value="true" ${bot.memoryPolicy?.autoPersonaBootstrap !== false ? "selected" : ""}>开启（未完善人格时自动引导）</option>
                  <option value="false" ${bot.memoryPolicy?.autoPersonaBootstrap === false ? "selected" : ""}>关闭</option>
                </select>
              </div>
            </div>
            <div class="taskbots-actions">
              <button type="button" class="primary-button" id="taskbotSaveSettingsBtn">保存配置</button>
            </div>
          </div>

          <div class="taskbots-card">
            <div class="taskbots-card-head">
              <h4 class="taskbots-card-title">开放 Hook 与 Webhook</h4>
              <button type="button" class="ghost-button" id="taskbotRotateTokenBtn">轮换 Hook Token</button>
            </div>
            <div class="taskbots-meta-note">
              Bot ID：${escapeHtml(bot.id)} · Token：${bot.hasHookToken ? `已签发（${escapeHtml(bot.hookTokenPrefix || "tbk_***")}）` : "未签发"}
            </div>
            ${state.freshHookToken ? `
              <div class="taskbots-notice-bar">
                <strong>新签发 Hook Token（仅本次展示）</strong>
                <pre class="taskbots-pre">${escapeHtml(state.freshHookToken)}</pre>
                <div class="taskbots-actions"><button type="button" class="primary-button" id="taskbotCopyFreshTokenBtn">复制 Token</button></div>
              </div>
            ` : ""}
            <div class="taskbots-form-grid">
              <div class="taskbots-field">
                <label for="tbEditWebhookEnabled">出站 Webhook</label>
                <select id="tbEditWebhookEnabled" class="taskbots-select">
                  <option value="true" ${bot.webhook?.enabled ? "selected" : ""}>启用</option>
                  <option value="false" ${!bot.webhook?.enabled ? "selected" : ""}>关闭</option>
                </select>
              </div>
              <div class="taskbots-field">
                <label for="tbEditWebhookSecret">HMAC 密钥（${bot.hasWebhookSecret ? "已配置" : "可选"}）</label>
                <input id="tbEditWebhookSecret" type="password" class="taskbots-input" placeholder="${bot.hasWebhookSecret ? "留空保持原密钥" : "可选"}">
              </div>
              <div class="taskbots-field full">
                <label for="tbEditWebhookUrl">回调地址</label>
                <input id="tbEditWebhookUrl" class="taskbots-input" value="${escapeHtml(bot.webhook?.url || "")}" placeholder="https://your-service/hooks/rcodex">
              </div>
            </div>
            <div class="taskbots-actions">
              <button type="button" class="primary-button" id="taskbotSaveWebhookBtn">保存 Webhook</button>
              <button type="button" class="ghost-button" id="taskbotTestWebhookBtn">测试回调</button>
              <button type="button" class="ghost-button" id="taskbotCopyCurlBtn">复制示例</button>
            </div>
            <pre class="taskbots-pre" id="taskbotCurlSample">${escapeHtml(curlSample)}</pre>
          </div>
        </div>
      </div>
    `;
  }

  function renderCreateModal() {
    if (!state.showCreateModal) return "";
    const modelPickerHtml = renderModelPickerTriggerHtml({
      id: "tbCreateModelPickerBtn",
      pickerConfigId: state.createPickerConfigId,
      modelId: state.createModel,
      reasoningEffort: state.createReasoningEffort,
      fullWidth: true,
      showProvider: true,
    });
    return `
      <div class="taskbots-modal-backdrop" id="taskbotsCreateBackdrop">
        <div class="taskbots-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(t("新建智能体"))}">
          <h3>${escapeHtml(t("新建智能体"))}</h3>
          ${renderAvatarStudio("tbCreate", state.createAvatar, "new-bot")}
          <div class="taskbots-form-grid">
            <div class="taskbots-field">
              <label for="tbCreateName">名称</label>
              <input id="tbCreateName" class="taskbots-input" value="${escapeHtml(state.createDraft.name)}" placeholder="${escapeHtml(t("例如：rCodex 研发智能体"))}">
            </div>
            <div class="taskbots-field">
              <label for="tbCreateTemplate">模板</label>
              <select id="tbCreateTemplate" class="taskbots-select">
                <option value="dev-assistant" ${state.createDraft.template === "dev-assistant" ? "selected" : ""}>${escapeHtml(t("研发智能体（两阶段门禁）"))}</option>
                <option value="qa-analyst" ${state.createDraft.template === "qa-analyst" ? "selected" : ""}>${escapeHtml(t("知识问答智能体（直出）"))}</option>
                <option value="blank" ${state.createDraft.template === "blank" ? "selected" : ""}>空白模板</option>
              </select>
            </div>
            <div class="taskbots-field full">
              <label for="tbCreateModelPickerBtn">Provider 与模型</label>
              ${modelPickerHtml}
            </div>
            <div class="taskbots-field full">
              <label for="tbCreateWorkspace">绑定代码仓库目录（可选）</label>
              <input id="tbCreateWorkspace" class="taskbots-input" value="${escapeHtml(state.createDraft.workspacePath)}" placeholder="/data/remote_vibecoding_app">
            </div>
            <div class="taskbots-field full">
              <label for="tbCreateDesc">简介（可选）</label>
              <input id="tbCreateDesc" class="taskbots-input" value="${escapeHtml(state.createDraft.description)}" placeholder="${escapeHtml(t("说明智能体负责什么任务"))}">
            </div>
          </div>
          <div class="taskbots-actions">
            <button type="button" class="primary-button" id="taskbotsCreateSubmitBtn">创建并开始对话</button>
            <button type="button" class="ghost-button" id="taskbotsCreateCancelBtn">取消</button>
          </div>
        </div>
      </div>
    `;
  }

  function render() {
    const container = rootEl();
    if (!container) return;
    disposePickers();
    pendingMarkdownSlots = [];
    const bot = currentBot();
    const showFullOverlay = state.loadingBots && state.bots.length === 0;
    const showMainOverlay = !showFullOverlay && Boolean(bot) && state.loadingContent;

    let mainHtml = showFullOverlay
      ? `<div class="console-workbench-main"></div>`
      : `
        <div class="console-workbench-main">
          <div class="taskbots-chat-welcome">
            <h4>${escapeHtml(t("创建你的第一个智能体"))}</h4>
            <p>${escapeHtml(t("每个智能体拥有独立的身份档案、记忆、知识库与专属形象，既能直接对话，也可承接群聊任务。"))}</p>
            <button type="button" class="primary-button" id="taskbotsEmptyCreateBtn">${escapeHtml(t("新建智能体"))}</button>
          </div>
        </div>
      `;
    if (bot) {
      const pendingCount = (state.activeTasks || []).filter(
        (item) => item.status === "awaiting_confirmation" || item.status === "waiting_approval",
      ).length || Number(bot.stats?.awaitingConfirmation || 0);
      const pendingPill = pendingCount > 0
        ? `<span class="taskbot-pill-count">${pendingCount}</span>`
        : "";
      let contentHtml = "";
      if (state.subTab === "brain") contentHtml = renderBrainTab(bot);
      else if (state.subTab === "settings") contentHtml = renderSettingsTab(bot);
      else contentHtml = renderChatTab(bot);

      mainHtml = `
        <div class="console-workbench-main">
          <div class="taskbots-topbar">
            <div class="taskbots-topbar-identity">
              ${renderTaskBotAvatarSvg(bot.avatar, { seed: bot.id, sizeClass: "sm" })}
              <h3 class="taskbots-topbar-title">${escapeHtml(bot.name)}</h3>
              <span class="taskbots-topbar-sub">${escapeHtml(bot.workspacePath || bot.id)}</span>
            </div>
            <div class="taskbots-segmented" role="tablist">
              <button type="button" class="taskbots-seg-btn${state.subTab === "chat" ? " active" : ""}" data-subtab="chat">对话 ${pendingPill}</button>
              <button type="button" class="taskbots-seg-btn${state.subTab === "brain" ? " active" : ""}" data-subtab="brain">记忆与知识</button>
              <button type="button" class="taskbots-seg-btn${state.subTab === "settings" ? " active" : ""}" data-subtab="settings">配置</button>
            </div>
          </div>
          ${contentHtml}
          ${showMainOverlay ? renderUnifiedOverlay({ mainOnly: true, label: "正在加载智能体内容" }) : ""}
        </div>
      `;
    }

    container.innerHTML = `<div class="console-workbench taskbots-workbench">${renderSidebar()}${mainHtml}${showFullOverlay ? renderUnifiedOverlay({ mainOnly: false, label: "正在加载智能体" }) : ""}</div>${renderCreateModal()}`;
    hydrateMarkdownSlots(container);
    hydrateTaskBotAvatarMedia(container, requestBlob);
    bindEvents(container);
  }

  function bindAvatarStudioEvents(container, prefix, getAvatar, setAvatar, seed, { onPersistAvatar } = {}) {
    const syncStudio = () => {
      const next = getAvatar();
      const hasCustom = Boolean(next?.mediaUrl);
      const preview = container.querySelector(`#${prefix}AvatarPreview`);
      if (preview) {
        preview.innerHTML = renderTaskBotAvatarSvg(next, { seed, sizeClass: "xl" });
        hydrateTaskBotAvatarMedia(preview, requestBlob);
      }
      const clearBtn = container.querySelector(`#${prefix}ClearAvatarMediaBtn`);
      const randomBtn = container.querySelector(`#${prefix}RandomAvatarBtn`);
      if (clearBtn) clearBtn.hidden = !hasCustom;
      if (randomBtn) randomBtn.hidden = hasCustom;
      for (const btn of container.querySelectorAll(`[data-av-prefix="${prefix}"]`)) {
        const field = btn.getAttribute("data-av-field");
        const val = btn.getAttribute("data-av-value");
        btn.classList.toggle("active", !hasCustom && next[field] === val);
      }
    };
    for (const btn of container.querySelectorAll(`[data-av-prefix="${prefix}"]`)) {
      btn.addEventListener("click", () => {
        const field = btn.getAttribute("data-av-field");
        const val = btn.getAttribute("data-av-value");
        if (!field || !val) return;
        setAvatar({ ...getAvatar(), [field]: val, mediaUrl: null, mediaKind: null, posterUrl: null });
        syncStudio();
      });
    }
    container.querySelector(`#${prefix}RandomAvatarBtn`)?.addEventListener("click", () => {
      setAvatar({ ...randomTaskBotAvatar(), mediaUrl: null, mediaKind: null, posterUrl: null });
      syncStudio();
    });
    container.querySelector(`#${prefix}ClearAvatarMediaBtn`)?.addEventListener("click", async () => {
      const next = { ...getAvatar(), mediaUrl: null, mediaKind: null, posterUrl: null };
      setAvatar(next);
      syncStudio();
      if (typeof onPersistAvatar === "function") {
        try {
          await onPersistAvatar(next);
          notify?.("已恢复默认头像", "success");
        } catch {
          notify?.("已切换为默认头像，请点击保存配置生效", "info");
        }
      }
    });

    const uploadBtn = container.querySelector(`#${prefix}UploadAvatarBtn`);
    const fileInput = container.querySelector(`#${prefix}AvatarFileInput`);
    uploadBtn?.addEventListener("click", () => {
      fileInput?.click();
    });
    fileInput?.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (!file) return;
      const originalText = uploadBtn?.textContent || "上传头像";
      if (uploadBtn) {
        uploadBtn.disabled = true;
        uploadBtn.textContent = "上传中…";
      }
      try {
        const payload = await prepareTaskBotAvatarUpload(file);
        const uploaded = await requestJson("/taskbots/avatar-media", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (!uploaded?.mediaUrl) {
          throw new Error("头像上传响应无效");
        }
        // 本地文件直接预热 Blob 缓存，预览区可立即无等待播放。
        seedTaskBotAvatarMediaCache(uploaded.mediaUrl, file);
        const nextAvatar = {
          ...getAvatar(),
          mediaUrl: uploaded.mediaUrl,
          mediaKind: uploaded.mediaKind || "image",
          posterUrl: uploaded.posterUrl || null,
        };
        setAvatar(nextAvatar);
        syncStudio();
        if (typeof onPersistAvatar === "function") {
          try {
            await onPersistAvatar(nextAvatar);
            notify?.(uploaded.mediaKind === "video" ? "动态视频头像已上传并生效" : "自定义头像已上传并生效", "success");
          } catch {
            notify?.(uploaded.mediaKind === "video" ? "动态视频头像已上传，请点击保存配置生效" : "自定义头像已上传，请点击保存配置生效", "info");
          }
        } else {
          notify?.(uploaded.mediaKind === "video" ? "动态视频头像已上传" : "自定义头像已上传", "success");
        }
      } catch (error) {
        notify?.(error?.message || "上传头像失败", "error");
      } finally {
        if (uploadBtn) {
          uploadBtn.disabled = false;
          uploadBtn.textContent = originalText;
        }
      }
    });
  }

  function captureCreateDraft(container) {
    state.createDraft = {
      name: container.querySelector("#tbCreateName")?.value ?? state.createDraft.name,
      template: container.querySelector("#tbCreateTemplate")?.value ?? state.createDraft.template,
      workspacePath: container.querySelector("#tbCreateWorkspace")?.value ?? state.createDraft.workspacePath,
      description: container.querySelector("#tbCreateDesc")?.value ?? state.createDraft.description,
    };
  }

  function autoResizeChatInput(textarea) {
    if (!textarea || !textarea.style) return;
    if (!textarea.value) {
      textarea.style.height = "";
      textarea.style.overflowY = "hidden";
      return;
    }
    textarea.style.height = "auto";
    const nextHeight = Math.min(126, Math.max(38, textarea.scrollHeight || 38));
    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY = (textarea.scrollHeight || 0) > 126 ? "auto" : "hidden";
  }

  async function sendChatNow(textOverride) {
    const bot = currentBot();
    if (!bot) return;
    const inputEl = rootEl()?.querySelector("#taskbotChatInput");
    const content = (textOverride ?? inputEl?.value ?? "").trim();
    if (!content) return;
    try {
      const catalog = resolveCatalogByPickerId(state.chatPickerConfigId);
      state.chatDraft = "";
      if (inputEl) {
        inputEl.value = "";
        autoResizeChatInput(inputEl);
      }
      const res = await requestJson(`/taskbots/${encodeURIComponent(bot.id)}/chat/messages`, {
        method: "POST",
        body: JSON.stringify({
          content,
          provider: catalog?.provider || bot.provider,
          providerConfigId: catalog?.rawProviderConfigId || null,
          model: state.chatModel || null,
          reasoningEffort: state.chatReasoningEffort || null,
        }),
      });
      state.primaryChat = res?.thread || state.primaryChat;
      await refreshCurrentBotData();
    } catch (error) {
      notify?.(error?.message || "发送消息失败", "error");
    }
  }

  async function confirmInlineTask(taskId, noteInputEl) {
    if (!state.selectedBotId || !taskId) return;
    const note = (noteInputEl?.value ?? state.taskDecisionNotes[taskId] ?? "").trim();
    try {
      await requestJson(
        `/taskbots/${encodeURIComponent(state.selectedBotId)}/tasks/${encodeURIComponent(taskId)}/confirm`,
        { method: "POST", body: JSON.stringify({ note }) },
      );
      delete state.taskDecisionNotes[taskId];
      notify?.("已确认并开始执行", "success");
      await refreshCurrentBotData();
    } catch (error) {
      notify?.(error?.message || "确认任务失败", "error");
    }
  }

  async function reviseInlineTask(taskId, noteInputEl) {
    if (!state.selectedBotId || !taskId) return;
    const note = (noteInputEl?.value ?? state.taskDecisionNotes[taskId] ?? "").trim();
    if (!note) {
      notify?.("请先在上方输入框填写修改意见", "error");
      noteInputEl?.focus?.();
      return;
    }
    try {
      await requestJson(
        `/taskbots/${encodeURIComponent(state.selectedBotId)}/tasks/${encodeURIComponent(taskId)}/revise`,
        { method: "POST", body: JSON.stringify({ note }) },
      );
      delete state.taskDecisionNotes[taskId];
      notify?.("已提交重析", "success");
      await refreshCurrentBotData();
    } catch (error) {
      notify?.(error?.message || "提交重析失败", "error");
    }
  }

  async function cancelInlineTask(taskId) {
    if (!state.selectedBotId || !taskId) return;
    try {
      await requestJson(
        `/taskbots/${encodeURIComponent(state.selectedBotId)}/tasks/${encodeURIComponent(taskId)}/cancel`,
        { method: "POST", body: JSON.stringify({}) },
      );
      delete state.taskDecisionNotes[taskId];
      notify?.("任务已取消", "success");
      await refreshCurrentBotData();
    } catch (error) {
      notify?.(error?.message || "取消任务失败", "error");
    }
  }

  async function replayInlineTaskWebhook(taskId) {
    if (!state.selectedBotId || !taskId) return;
    try {
      const res = await requestJson(
        `/taskbots/${encodeURIComponent(state.selectedBotId)}/tasks/${encodeURIComponent(taskId)}/webhook/replay`,
        { method: "POST", body: JSON.stringify({}) },
      );
      notify?.(res?.ok ? "群通知重发成功" : "群通知重发失败", res?.ok ? "success" : "error");
      await refreshCurrentBotData();
    } catch (error) {
      notify?.(error?.message || "重发群通知失败", "error");
    }
  }

  function openCreateDialog() {
    const firstCat = providerCatalogs()[0];
    state.createPickerConfigId = firstCat?.pickerConfigId || "";
    state.createModel = firstCat?.defaultModel || firstCat?.models?.[0]?.id || "";
    state.createReasoningEffort = buildReasoningState(state.createPickerConfigId, state.createModel, "")?.value || "";
    state.createAvatar = { mascot: "coral", accessory: "hardhat", palette: "coral" };
    state.createDraft = { name: "", template: "dev-assistant", workspacePath: "", description: "" };
    state.showCreateModal = true;
    render();
  }

  function bindEvents(container) {
    container.querySelector("#taskbotsCreateOpenBtn")?.addEventListener("click", openCreateDialog);
    container.querySelector("#taskbotsEmptyCreateBtn")?.addEventListener("click", openCreateDialog);
    container.querySelector("#taskbotsCreateCancelBtn")?.addEventListener("click", () => {
      state.showCreateModal = false;
      render();
    });
    container.querySelector("#taskbotsCreateBackdrop")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) {
        state.showCreateModal = false;
        render();
      }
    });

    if (state.showCreateModal) {
      bindAvatarStudioEvents(
        container,
        "tbCreate",
        () => state.createAvatar,
        (next) => { state.createAvatar = next; },
        "new-bot",
      );
      mountModelPicker(container, {
        buttonId: "tbCreateModelPickerBtn",
        getPickerConfigId: () => state.createPickerConfigId,
        getModelId: () => state.createModel,
        getReasoningEffort: () => state.createReasoningEffort,
        showProvider: true,
        setSelection: ({ pickerConfigId, modelId, reasoningEffort }) => {
          captureCreateDraft(container);
          state.createPickerConfigId = pickerConfigId;
          state.createModel = modelId;
          state.createReasoningEffort = reasoningEffort;
        },
        setReasoningEffort: (value) => {
          state.createReasoningEffort = value;
        },
      });
      container.querySelector("#tbCreateTemplate")?.addEventListener("change", (e) => {
        captureCreateDraft(container);
        const tpl = e.target.value;
        state.createDraft.template = tpl;
        state.createAvatar = tpl === "qa-analyst"
          ? { mascot: "owl", accessory: "headset", palette: "iris" }
          : tpl === "dev-assistant"
            ? { mascot: "coral", accessory: "hardhat", palette: "coral" }
            : randomTaskBotAvatar();
        render();
      });
      container.querySelector("#taskbotsCreateSubmitBtn")?.addEventListener("click", async () => {
        captureCreateDraft(container);
        const name = state.createDraft.name.trim();
        const template = state.createDraft.template || "dev-assistant";
        const workspacePath = state.createDraft.workspacePath.trim() || undefined;
        const description = state.createDraft.description.trim();
        if (!name) {
          notify?.(t("请输入智能体名称"), "error");
          return;
        }
        const cat = resolveCatalogByPickerId(state.createPickerConfigId);
        try {
          const res = await requestJson("/taskbots", {
            method: "POST",
            body: JSON.stringify({
              name,
              template,
              avatar: state.createAvatar,
              provider: cat?.provider || "codex",
              ...(cat?.rawProviderConfigId ? { providerConfigId: cat.rawProviderConfigId } : {}),
              ...(state.createModel ? { model: state.createModel } : {}),
              ...(state.createReasoningEffort ? { reasoningEffort: state.createReasoningEffort } : {}),
              executionMode: template === "qa-analyst" ? "direct" : "plan-then-execute",
              ...(workspacePath ? { workspacePath } : {}),
              description,
            }),
          });
          state.showCreateModal = false;
          state.selectedBotId = res?.bot?.id || "";
          state.freshHookToken = res?.hookToken || "";
          state.primaryChat = null;
          state.subTab = "chat";
          await loadBots({ keepSelection: true });
          syncBotRuntimeDrafts(currentBot());
          await refreshCurrentBotData();
          notify?.(t("已创建智能体「{name}」").replace("{name}", () => name), "success");
        } catch (error) {
          notify?.(t(error?.message || "创建智能体失败"), "error");
        }
      });
    }

    for (const btn of container.querySelectorAll("[data-select-bot]")) {
      btn.addEventListener("click", async () => {
        const nextId = btn.getAttribute("data-select-bot") || "";
        if (nextId === state.selectedBotId) return;
        state.selectedBotId = nextId;
        state.primaryChat = null;
        state.coreFiles = null;
        state.activeTasks = [];
        state.liveActivity = null;
        state.personaState = null;
        state.memoryState = null;
        state.lastChatFingerprint = "";
        state.activeDocKey = "__IDENTITY__";
        state.newKnowledgeMode = false;
        state.freshHookToken = "";
        syncBotRuntimeDrafts(currentBot());
        await refreshCurrentBotData({ showSkeleton: true });
      });
    }

    for (const btn of container.querySelectorAll("[data-subtab]")) {
      btn.addEventListener("click", async () => {
        const nextTab = btn.getAttribute("data-subtab") || "chat";
        state.subTab = nextTab;
        state.newKnowledgeMode = false;
        if (state.subTab === "settings") syncBotRuntimeDrafts(currentBot());
        const needSkeleton = (nextTab === "chat" && !state.primaryChat)
          || (nextTab === "brain" && !state.coreFiles);
        await refreshCurrentBotData({ showSkeleton: needSkeleton });
      });
    }

    // 对话页交互：挂载与会话页一致的悬浮模型选择器及群任务内联操作
    if (state.subTab === "chat" && currentBot()) {
      mountModelPicker(container, {
        buttonId: "tbChatModelPickerBtn",
        getPickerConfigId: () => state.chatPickerConfigId,
        getModelId: () => state.chatModel,
        getReasoningEffort: () => state.chatReasoningEffort,
        showProvider: false,
        setSelection: ({ pickerConfigId, modelId, reasoningEffort }) => {
          state.chatDraft = container.querySelector("#taskbotChatInput")?.value ?? state.chatDraft;
          state.chatPickerConfigId = pickerConfigId;
          state.chatModel = modelId;
          state.chatReasoningEffort = reasoningEffort;
        },
        setReasoningEffort: (value) => {
          state.chatReasoningEffort = value;
        },
      });
      const chatInput = container.querySelector("#taskbotChatInput");
      if (chatInput) {
        autoResizeChatInput(chatInput);
        chatInput.addEventListener("input", () => {
          state.chatDraft = chatInput.value;
          autoResizeChatInput(chatInput);
        });
        chatInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            void sendChatNow();
          }
        });
      }
      container.querySelector("#taskbotSendChatBtn")?.addEventListener("click", () => {
        void sendChatNow();
      });
      container.querySelector("#taskbotInterruptChatBtn")?.addEventListener("click", async () => {
        if (!state.selectedBotId) return;
        await requestJson(
          `/taskbots/${encodeURIComponent(state.selectedBotId)}/chat/interrupt`,
          { method: "POST", body: JSON.stringify({}) },
        ).catch(() => undefined);
        await refreshCurrentBotData();
      });
      container.querySelector("#taskbotClearChatBtn")?.addEventListener("click", async () => {
        if (!state.selectedBotId) return;
        const ok = confirmAction
          ? await confirmAction({ title: "清空对话记录", message: t("将清空当前智能体的历史消息并重置对话上下文，确认继续？") })
          : true;
        if (!ok) return;
        await requestJson(`/taskbots/${encodeURIComponent(state.selectedBotId)}/chat`, { method: "DELETE" }).catch(() => undefined);
        await refreshCurrentBotData();
      });
      for (const btn of container.querySelectorAll("[data-chat-approval]")) {
        btn.addEventListener("click", async () => {
          const decision = btn.getAttribute("data-chat-approval");
          const approvalId = btn.getAttribute("data-approval-id");
          if (!decision || !approvalId || !state.selectedBotId) return;
          await requestJson(
            `/taskbots/${encodeURIComponent(state.selectedBotId)}/chat/approvals/${encodeURIComponent(approvalId)}`,
            { method: "POST", body: JSON.stringify({ decision }) },
          ).catch(() => undefined);
          await refreshCurrentBotData();
        });
      }

      // 群任务内联交互（待确认方案、重析、取消、重发群通知与权限审批）
      for (const noteInput of container.querySelectorAll("[data-task-note]")) {
        noteInput.addEventListener("input", () => {
          const tid = noteInput.getAttribute("data-task-note");
          if (tid) state.taskDecisionNotes[tid] = noteInput.value;
        });
      }
      for (const btn of container.querySelectorAll("[data-inline-confirm]")) {
        btn.addEventListener("click", () => {
          const taskId = btn.getAttribute("data-inline-confirm");
          if (!taskId) return;
          const noteEl = container.querySelector(`[data-task-note="${taskId}"]`);
          void confirmInlineTask(taskId, noteEl);
        });
      }
      for (const btn of container.querySelectorAll("[data-inline-revise]")) {
        btn.addEventListener("click", () => {
          const taskId = btn.getAttribute("data-inline-revise");
          if (!taskId) return;
          const noteEl = container.querySelector(`[data-task-note="${taskId}"]`);
          void reviseInlineTask(taskId, noteEl);
        });
      }
      for (const btn of container.querySelectorAll("[data-inline-cancel]")) {
        btn.addEventListener("click", () => {
          const taskId = btn.getAttribute("data-inline-cancel");
          if (taskId) void cancelInlineTask(taskId);
        });
      }
      for (const btn of container.querySelectorAll("[data-inline-replay]")) {
        btn.addEventListener("click", () => {
          const taskId = btn.getAttribute("data-inline-replay");
          if (taskId) void replayInlineTaskWebhook(taskId);
        });
      }
      for (const btn of container.querySelectorAll("[data-inline-task-approval]")) {
        btn.addEventListener("click", async () => {
          const decision = btn.getAttribute("data-inline-task-approval");
          const taskId = btn.getAttribute("data-task-id");
          const approvalId = btn.getAttribute("data-approval-id");
          if (!decision || !taskId || !approvalId || !state.selectedBotId) return;
          await requestJson(
            `/taskbots/${encodeURIComponent(state.selectedBotId)}/tasks/${encodeURIComponent(taskId)}/approvals/${encodeURIComponent(approvalId)}`,
            { method: "POST", body: JSON.stringify({ decision }) },
          ).catch(() => undefined);
          await refreshCurrentBotData();
        });
      }
      for (const scrollBox of container.querySelectorAll("#taskbotsLiveActivity .taskbots-live-steps, #taskbotsLiveActivity .taskbots-live-reasoning, #taskbotsLiveActivity .taskbots-live-preview")) {
        scrollBox.scrollTop = scrollBox.scrollHeight;
      }

      // 人格首次引导操作
      container.querySelector("#taskbotStartPersonaGuideBtn")?.addEventListener("click", async () => {
        if (!state.selectedBotId) return;
        try {
          const res = await requestJson(
            `/taskbots/${encodeURIComponent(state.selectedBotId)}/persona/bootstrap`,
            { method: "POST", body: JSON.stringify({ action: "start" }) },
          );
          if (res?.thread) state.primaryChat = res.thread;
          if (res?.personaState) state.personaState = res.personaState;
          await refreshCurrentBotData();
          rootEl()?.querySelector("#taskbotChatInput")?.focus?.();
        } catch (error) {
          notify?.(error?.message || "启动人格引导失败", "error");
        }
      });
      container.querySelector("#taskbotQuickExtractPersonaBtn")?.addEventListener("click", async () => {
        if (!state.selectedBotId || state.extractingPersona) return;
        state.extractingPersona = true;
        render();
        try {
          const res = await requestJson(
            `/taskbots/${encodeURIComponent(state.selectedBotId)}/persona/extract`,
            { method: "POST", body: JSON.stringify({}) },
          );
          if (res?.personaState) state.personaState = res.personaState;
          if (res?.files) state.coreFiles = res.files;
          notify?.(`已自动提炼并更新人格档案（完整度 ${Number(res?.personaState?.completeness || 0)}%）`, "success");
        } catch (error) {
          notify?.(error?.message || "自动提炼人格失败", "error");
        } finally {
          state.extractingPersona = false;
          await refreshCurrentBotData();
        }
      });
      container.querySelector("#taskbotDismissPersonaGuideBtn")?.addEventListener("click", async () => {
        if (!state.selectedBotId) return;
        try {
          const res = await requestJson(
            `/taskbots/${encodeURIComponent(state.selectedBotId)}/persona/bootstrap`,
            { method: "POST", body: JSON.stringify({ action: "dismiss" }) },
          );
          if (res?.personaState) state.personaState = res.personaState;
          await refreshCurrentBotData();
        } catch (error) {
          notify?.(error?.message || "操作失败", "error");
        }
      });
    }

    // 记忆与知识库
    container.querySelector("#taskbotExtractMemoryBtn")?.addEventListener("click", async () => {
      if (!state.selectedBotId || state.extractingMemory) return;
      state.extractingMemory = true;
      render();
      try {
        const res = await requestJson(
          `/taskbots/${encodeURIComponent(state.selectedBotId)}/memory/extract`,
          { method: "POST", body: JSON.stringify({}) },
        );
        const addedMem = Number(res?.addedMemories || 0);
        const addedPersona = Number(res?.appliedPersonaUpdates || 0);
        if (addedMem + addedPersona > 0) {
          notify?.(`已沉淀 ${addedMem} 条记忆${addedPersona > 0 ? `、更新 ${addedPersona} 项人格` : ""}`, "success");
        } else {
          notify?.("近期记录中暂无需要新增的长期记忆", "info");
        }
      } catch (error) {
        notify?.(error?.message || "提炼记忆失败", "error");
      } finally {
        state.extractingMemory = false;
        await refreshCurrentBotData();
      }
    });
    container.querySelector("#taskbotExtractPersonaBtn")?.addEventListener("click", async () => {
      if (!state.selectedBotId || state.extractingPersona) return;
      state.extractingPersona = true;
      render();
      try {
        const res = await requestJson(
          `/taskbots/${encodeURIComponent(state.selectedBotId)}/persona/extract`,
          { method: "POST", body: JSON.stringify({}) },
        );
        state.activeDocKey = "__IDENTITY__";
        state.newKnowledgeMode = false;
        notify?.(`已自动提炼人格档案（完整度 ${Number(res?.personaState?.completeness || 0)}%）`, "success");
      } catch (error) {
        notify?.(error?.message || "提炼人格失败", "error");
      } finally {
        state.extractingPersona = false;
        await refreshCurrentBotData();
      }
    });
    for (const btn of container.querySelectorAll("[data-select-doc]")) {
      btn.addEventListener("click", async () => {
        const nextKey = btn.getAttribute("data-select-doc") || "__IDENTITY__";
        state.newKnowledgeMode = false;
        state.activeDocKey = nextKey;
        state.brainDraft = null;
        // 只读每日流水默认打开渲染预览，可编辑文档默认打开编辑器。
        state.brainViewMode = nextKey.startsWith("__DAILY__:") ? "preview" : "edit";
        await refreshCurrentBotData();
      });
    }
    for (const btn of container.querySelectorAll("[data-brain-view]")) {
      btn.addEventListener("click", () => {
        const nextMode = btn.getAttribute("data-brain-view") === "preview" ? "preview" : "edit";
        if (state.brainViewMode === nextMode) return;
        const editorEl = container.querySelector("#taskbotDocEditor");
        if (editorEl) state.brainDraft = editorEl.value;
        state.brainViewMode = nextMode;
        render();
      });
    }
    container.querySelector("#taskbotCopyDocBtn")?.addEventListener("click", async () => {
      const editorEl = container.querySelector("#taskbotDocEditor");
      const content = editorEl ? editorEl.value : (state.brainDraft ?? state.activeDocContent ?? "");
      await copyText?.(content);
      notify?.("已复制文档内容", "info");
    });
    const docEditor = container.querySelector("#taskbotDocEditor");
    const saveCurrentBrainDoc = async () => {
      const editorEl = container.querySelector("#taskbotDocEditor");
      const content = editorEl ? editorEl.value : (state.brainDraft ?? state.activeDocContent ?? "");
      if (
        !state.newKnowledgeMode
        && (state.activeDocKey === "__IDENTITY__" || state.activeDocKey === "__SOUL__" || state.activeDocKey === "__MEMORY__")
      ) {
        const patch = state.activeDocKey === "__IDENTITY__"
          ? { identity: content }
          : state.activeDocKey === "__SOUL__"
            ? { soul: content }
            : { memory: content };
        await requestJson(`/taskbots/${encodeURIComponent(state.selectedBotId)}/files`, {
          method: "PUT",
          body: JSON.stringify(patch),
        });
      } else {
        const relPath = state.newKnowledgeMode
          ? (container.querySelector("#taskbotKnowledgePathInput")?.value?.trim() || "")
          : state.activeDocKey;
        if (!relPath) {
          notify?.("请填写文档路径", "error");
          return;
        }
        await requestJson(`/taskbots/${encodeURIComponent(state.selectedBotId)}/knowledge/file`, {
          method: "PUT",
          body: JSON.stringify({ path: relPath, content }),
        });
        state.newKnowledgeMode = false;
        state.activeDocKey = relPath;
      }
      state.brainDraft = null;
      notify?.("已保存", "success");
      await refreshCurrentBotData();
    };
    if (docEditor) {
      docEditor.addEventListener("input", () => {
        state.brainDraft = docEditor.value;
        const files = state.coreFiles || { maxIdentityBytes: 8192, maxSoulBytes: 16384, maxMemoryBytes: 24576 };
        const maxBytes = state.activeDocKey === "__IDENTITY__"
          ? files.maxIdentityBytes
          : state.activeDocKey === "__SOUL__"
            ? files.maxSoulBytes
            : state.activeDocKey === "__MEMORY__"
              ? files.maxMemoryBytes
              : 512 * 1024;
        const bytes = new TextEncoder().encode(docEditor.value).length;
        const lines = docEditor.value ? docEditor.value.split(/\r?\n/).length : 0;
        const pct = maxBytes > 0 ? Math.min(100, Math.round((bytes / maxBytes) * 100)) : 0;
        const statsEl = container.querySelector("#taskbotDocStats");
        if (statsEl) {
          statsEl.textContent = `${lines} 行 · ${docEditor.value.length} 字符 · ${formatBytes(bytes)} / ${formatBytes(maxBytes)}`;
        }
        const fillEl = container.querySelector("#taskbotDocQuotaFill");
        if (fillEl) {
          fillEl.style.width = `${pct}%`;
          fillEl.className = `taskbots-progress-fill tone-${pct >= 90 ? "danger" : pct >= 75 ? "warn" : "primary"}`;
        }
        const dirtyEl = container.querySelector("#taskbotDocDirtyHint");
        if (dirtyEl) {
          const dirty = docEditor.value !== (state.newKnowledgeMode ? "" : state.activeDocContent);
          dirtyEl.textContent = dirty ? "有未保存修改 · Ctrl/Cmd + S 保存" : "Ctrl/Cmd + S 快捷保存";
        }
      });
      docEditor.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          if (!docEditor.readOnly) {
            void saveCurrentBrainDoc();
          }
        }
      });
    }
    container.querySelector("#taskbotNewKnowledgeBtn")?.addEventListener("click", () => {
      state.newKnowledgeMode = true;
      state.brainDraft = "";
      state.brainViewMode = "edit";
      render();
    });
    container.querySelector("#taskbotUploadKnowledgeInput")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file || !state.selectedBotId) return;
      const content = await file.text();
      await requestJson(`/taskbots/${encodeURIComponent(state.selectedBotId)}/knowledge/file`, {
        method: "PUT",
        body: JSON.stringify({ path: file.name, content }),
      });
      state.newKnowledgeMode = false;
      state.activeDocKey = file.name;
      state.brainDraft = null;
      state.brainViewMode = "edit";
      notify?.(`已上传 ${file.name}`, "success");
      await refreshCurrentBotData();
    });
    container.querySelector("#taskbotSaveDocBtn")?.addEventListener("click", () => {
      void saveCurrentBrainDoc();
    });
    container.querySelector("#taskbotDeleteKnowledgeBtn")?.addEventListener("click", async () => {
      if (!state.activeDocKey || state.activeDocKey.startsWith("__")) return;
      const ok = confirmAction ? await confirmAction({ title: "删除文档", message: `确认删除 ${state.activeDocKey}？` }) : true;
      if (!ok) return;
      await requestJson(
        `/taskbots/${encodeURIComponent(state.selectedBotId)}/knowledge/file?path=${encodeURIComponent(state.activeDocKey)}`,
        { method: "DELETE" },
      );
      state.activeDocKey = "__IDENTITY__";
      notify?.("已删除", "success");
      await refreshCurrentBotData();
    });

    // 配置页
    if (state.subTab === "settings" && currentBot()) {
      const bot = currentBot();
      bindAvatarStudioEvents(
        container,
        "tbEdit",
        () => state.editAvatar || resolveTaskBotAvatar(bot.avatar, bot.id),
        (next) => { state.editAvatar = next; },
        bot.id,
        {
          onPersistAvatar: async (nextAvatar) => {
            const resp = await requestJson(`/taskbots/${encodeURIComponent(bot.id)}`, {
              method: "PUT",
              body: JSON.stringify({ avatar: nextAvatar }),
            });
            const savedAvatar = resp?.bot?.avatar || nextAvatar;
            state.editAvatar = resolveTaskBotAvatar(savedAvatar, bot.id);
            const target = state.bots.find((item) => item.id === bot.id);
            if (target) target.avatar = savedAvatar;
            // 原地同步左侧列表与顶部标题栏头像，不重置配置页未保存的文本输入。
            const freshHtml = renderTaskBotAvatarSvg(savedAvatar, { seed: bot.id, sizeClass: "sm" });
            const topbarAvatar = container.querySelector(".taskbots-topbar-identity > .taskbot-avatar");
            if (topbarAvatar) {
              topbarAvatar.outerHTML = freshHtml;
              hydrateTaskBotAvatarMedia(container.querySelector(".taskbots-topbar-identity"), requestBlob);
            }
            const sideBtn = Array.from(container.querySelectorAll("[data-select-bot]"))
              .find((el) => el.getAttribute("data-select-bot") === bot.id);
            const sideAvatar = sideBtn?.querySelector(":scope > .taskbot-avatar");
            if (sideAvatar) {
              sideAvatar.outerHTML = freshHtml;
              hydrateTaskBotAvatarMedia(sideBtn, requestBlob);
            }
          },
        },
      );
      mountModelPicker(container, {
        buttonId: "tbEditModelPickerBtn",
        getPickerConfigId: () => state.editPickerConfigId,
        getModelId: () => state.editModel,
        getReasoningEffort: () => state.editReasoningEffort,
        showProvider: true,
        setSelection: ({ pickerConfigId, modelId, reasoningEffort }) => {
          state.editPickerConfigId = pickerConfigId;
          state.editModel = modelId;
          state.editReasoningEffort = reasoningEffort;
        },
        setReasoningEffort: (value) => {
          state.editReasoningEffort = value;
        },
      });
      container.querySelector("#taskbotSaveSettingsBtn")?.addEventListener("click", async () => {
        const cat = resolveCatalogByPickerId(state.editPickerConfigId);
        const repoKnowledgePaths = (container.querySelector("#tbEditRepoKnowledge")?.value || "")
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        const workspaceVal = container.querySelector("#tbEditWorkspace")?.value?.trim() || "";
        await requestJson(`/taskbots/${encodeURIComponent(state.selectedBotId)}`, {
          method: "PUT",
          body: JSON.stringify({
            name: container.querySelector("#tbEditName")?.value?.trim() || "",
            description: container.querySelector("#tbEditDesc")?.value?.trim() || "",
            avatar: state.editAvatar || bot.avatar,
            enabled: container.querySelector("#tbEditEnabled")?.value === "true",
            provider: cat?.provider || bot.provider,
            providerConfigId: cat?.rawProviderConfigId || null,
            model: state.editModel || null,
            reasoningEffort: state.editReasoningEffort || null,
            executionMode: container.querySelector("#tbEditMode")?.value,
            worktreeMode: container.querySelector("#tbEditWorktree")?.value,
            workspacePath: workspaceVal || null,
            repoKnowledgePaths,
            permissionMode: container.querySelector("#tbEditPermission")?.value,
            memoryPolicy: {
              autoExtract: container.querySelector("#tbEditAutoExtract")?.value !== "false",
              autoPersonaBootstrap: container.querySelector("#tbEditAutoBootstrap")?.value !== "false",
            },
          }),
        });
        await loadBots({ keepSelection: true });
        syncBotRuntimeDrafts(currentBot());
        notify?.("已保存", "success");
        await refreshCurrentBotData();
      });
      container.querySelector("#taskbotSaveWebhookBtn")?.addEventListener("click", async () => {
        const secretVal = container.querySelector("#tbEditWebhookSecret")?.value?.trim() || "";
        await requestJson(`/taskbots/${encodeURIComponent(state.selectedBotId)}`, {
          method: "PUT",
          body: JSON.stringify({
            webhook: {
              enabled: container.querySelector("#tbEditWebhookEnabled")?.value === "true",
              url: container.querySelector("#tbEditWebhookUrl")?.value?.trim() || "",
            },
            ...(secretVal ? { webhookSecret: secretVal } : {}),
          }),
        });
        notify?.("Webhook 已保存", "success");
        await refreshCurrentBotData();
      });
      container.querySelector("#taskbotRotateTokenBtn")?.addEventListener("click", async () => {
        const ok = confirmAction
          ? await confirmAction({ title: "轮换 Hook Token", message: "旧 Token 将立即失效。确认继续？" })
          : true;
        if (!ok) return;
        const res = await requestJson(`/taskbots/${encodeURIComponent(state.selectedBotId)}/hook-token/rotate`, {
          method: "POST",
          body: JSON.stringify({}),
        });
        state.freshHookToken = res?.hookToken || "";
        notify?.("已生成新 Token", "success");
        await refreshCurrentBotData();
      });
      container.querySelector("#taskbotCopyFreshTokenBtn")?.addEventListener("click", async () => {
        if (state.freshHookToken) {
          await copyText?.(state.freshHookToken);
          notify?.("已复制", "success");
        }
      });
      container.querySelector("#taskbotCopyCurlBtn")?.addEventListener("click", async () => {
        const sample = container.querySelector("#taskbotCurlSample")?.textContent || "";
        if (sample) {
          await copyText?.(sample);
          notify?.("已复制", "success");
        }
      });
      container.querySelector("#taskbotTestWebhookBtn")?.addEventListener("click", async () => {
        const url = container.querySelector("#tbEditWebhookUrl")?.value?.trim() || "";
        const res = await requestJson(`/taskbots/${encodeURIComponent(state.selectedBotId)}/webhook/test`, {
          method: "POST",
          body: JSON.stringify(url ? { url } : {}),
        });
        notify?.(res?.ok ? "测试成功" : "测试失败", res?.ok ? "success" : "error");
      });
      container.querySelector("#taskbotDeleteBotBtn")?.addEventListener("click", async () => {
        const ok = confirmAction
          ? await confirmAction({ title: t("删除智能体"), message: `确认删除「${bot.name}」吗？` })
          : true;
        if (!ok) return;
        await requestJson(`/taskbots/${encodeURIComponent(bot.id)}`, { method: "DELETE" });
        state.selectedBotId = "";
        state.primaryChat = null;
        notify?.("已删除", "success");
        await loadBots({ keepSelection: false });
        await refreshCurrentBotData();
      });
    }
  }

  return {
    async load() {
      state.active = true;
      const initialLoad = state.bots.length === 0;
      if (initialLoad) {
        state.loadingBots = true;
        state.loadingContent = true;
        render();
      }
      try {
        await loadBots({ keepSelection: true });
      } finally {
        state.loadingBots = false;
      }
      syncBotRuntimeDrafts(currentBot());
      await refreshCurrentBotData({ showSkeleton: !state.primaryChat });
    },
    deactivate() {
      state.active = false;
      state.contentLoadSeq += 1;
      stopPolling();
      disposePickers();
    },
    render,
    reset() {
      state.active = false;
      state.loadingBots = false;
      state.loadingContent = false;
      state.contentLoadSeq += 1;
      state.extractingMemory = false;
      state.extractingPersona = false;
      stopPolling();
      disposePickers();
      state.bots = [];
      state.selectedBotId = "";
      state.primaryChat = null;
      state.coreFiles = null;
      state.activeTasks = [];
      state.liveActivity = null;
      state.personaState = null;
      state.memoryState = null;
      state.taskDecisionNotes = {};
      state.lastChatFingerprint = "";
      state.freshHookToken = "";
      state.showCreateModal = false;
    },
  };
}
