const elements = {
  lan: document.querySelector("#lanOrigin"),
  mode: document.querySelector("#connectionMode"),
  modes: document.querySelector("#modeGroup"),
  test: document.querySelector("#testGateway"),
  result: document.querySelector("#testResult"),
  panelTitle: document.querySelector("#spaceModalTitle"),
  addLan: document.querySelector("#addLan"),
  lanField: document.querySelector("#lanField"),
  discard: document.querySelector("#discardBar"),
  keep: document.querySelector("#keepDraft"),
  abandon: document.querySelector("#discardDraft"),
  closeButton: document.querySelector("#spaceModalCloseButton"),
  savedSpacesBlock: document.querySelector("#savedSpacesBlock"),
  savedCountLabel: document.querySelector("#savedCountLabel"),
  newButton: document.querySelector("#newGatewayButton"),
  list: document.querySelector("#gatewayList"),
  editorSection: document.querySelector("#editorSection"),
  editorTitle: document.querySelector("#editorTitle"),
  editorStateBadge: document.querySelector("#editorStateBadge"),
  editorStateDot: document.querySelector("#editorStateDot"),
  editorStateText: document.querySelector("#editorStateText"),
  errorBanner: document.querySelector("#errorBanner"),
  errorBannerTitle: document.querySelector("#errorBannerTitle"),
  error: document.querySelector("#managerError"),
  inlineRetryBtn: document.querySelector("#inlineRetryBtn"),
  form: document.querySelector("#gatewayForm"),
  name: document.querySelector("#gatewayName"),
  origin: document.querySelector("#gatewayOrigin"),
  panelActionBar: document.querySelector("#panelActionBar"),
  removeButton: document.querySelector("#removeGatewayButton"),
  cancelCreateButton: document.querySelector("#cancelCreateButton"),
  saveButton: document.querySelector("#saveGatewayButton"),
  primaryActionSpinner: document.querySelector("#primaryActionSpinner"),
  primaryActionLabel: document.querySelector("#primaryActionLabel"),
  deleteConfirmBar: document.querySelector("#deleteConfirmBar"),
  deleteConfirmTitle: document.querySelector("#deleteConfirmTitle"),
  deleteConfirmSub: document.querySelector("#deleteConfirmSub"),
  cancelDeleteButton: document.querySelector("#cancelDeleteButton"),
  confirmDeleteButton: document.querySelector("#confirmDeleteButton"),
  version: document.querySelector("#appVersion"),
};

let state = {
  gateways: [],
  activeGatewayId: null,
  dismissible: false,
  connectionStatus: "idle",
  connectionLatencyMs: null,
  appVersion: "",
};
let selectedGatewayId = null;
let draftName = "";
let draftOrigin = "";
let confirmingDelete = false;
let busy = false;
let initialized = false;
let beginNewPending = false;
let actionErrorMessage = "";
let startupErrorMessage = "";

let testing = null;

function resetMeasurement() {
  if (testing) void window.rcodexDesktop.testGateway(null);
  testing = null;
  elements.result.textContent = "可先测速验证连通性";
  elements.test.disabled = busy;
  elements.test.removeAttribute("aria-busy");
  elements.test.textContent = "测速";
  elements.modes.hidden = !elements.lan.value.trim();
  if (elements.modes.hidden) elements.form.elements.namedItem("mode").value = "auto";
}

function addresses() {
  return { origin: draftOrigin, lanOrigin: elements.lan.value.trim(), connectionMode: elements.form.elements.namedItem("mode").value };
}

elements.addLan.addEventListener("click", () => {
  elements.addLan.hidden = true;
  elements.lanField.hidden = false;
  elements.lan.focus();
});

elements.mode.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    event.target.click();
  }
});

elements.test.addEventListener("click", async () => {
  if (testing || busy) return;
  const request = testing = addresses();
  elements.test.textContent = "测速中…";
  elements.test.disabled = true;
  elements.test.setAttribute("aria-busy", "true");
  try {
    const result = await window.rcodexDesktop.testGateway(request);
    if (request !== testing || !result) return;
    const { primary, lan } = result;
    const preferLan = request.connectionMode !== "primary_only" && Number.isFinite(lan);
    const format = (ms, preferred) => Number.isFinite(ms)
      ? `${ms}ms${preferred && request.lanOrigin ? "（优先）" : ""}` : "不可用";
    elements.result.textContent = result.error || [
      request.lanOrigin && `局域网 ${format(lan, preferLan)}`,
      `主地址 ${format(primary, !preferLan && request.connectionMode !== "lan_only")}`,
    ].filter(Boolean).join(" · ");
  } catch {
    if (testing === request) elements.result.textContent = "测速失败，请重试";
  } finally {
    if (testing === request) {
      testing = null;
      elements.test.disabled = busy;
      elements.test.removeAttribute("aria-busy");
      elements.test.textContent = "测速";
    }
  }
});

for (const control of [elements.lan, elements.mode]) {
  control.addEventListener("input", () => {
    resetMeasurement();
    actionErrorMessage = "";
    renderEditor(effectiveStatus());
  });
}

function selectedGateway() {
  return state.gateways.find((item) => item.id === selectedGatewayId) || null;
}

function isDirty(gateway = selectedGateway()) {
  if (addresses().lanOrigin !== (gateway?.lanOrigin || "")
      || elements.form.elements.namedItem("mode").value !== (gateway?.connectionMode || "auto")) return true;
  if (!gateway) {
    return Boolean(draftName.trim() || draftOrigin.trim());
  }
  return draftName.trim() !== gateway.name || draftOrigin.trim() !== gateway.origin;
}

function syncDraftFromSelection() {
  const gateway = selectedGateway();
  draftName = gateway ? gateway.name : "";
  draftOrigin = gateway ? gateway.origin : "";
  elements.name.value = draftName;
  elements.origin.value = draftOrigin;
  elements.lan.value = gateway?.lanOrigin || "";
  elements.lanField.hidden = !state.gateways.length;
  elements.addLan.hidden = !elements.lanField.hidden;
  elements.form.elements.namedItem("mode").value = gateway?.connectionMode || "auto";
  resetMeasurement();
}

function effectiveStatus() {
  if (busy) return "connecting";
  if (state.connectionStatus) return state.connectionStatus;
  if (!state.activeGatewayId || state.gateways.length === 0) return "idle";
  return state.dismissible ? "connected" : "error";
}

function updateState(nextState) {
  state = {
    gateways: Array.isArray(nextState?.gateways) ? nextState.gateways : [],
    activeGatewayId: nextState?.activeGatewayId || null,
    dismissible: Boolean(nextState?.dismissible),
    connectionStatus: String(
      nextState?.connectionStatus
      || (nextState?.activeGatewayId ? (nextState?.dismissible ? "connected" : "error") : "idle"),
    ),
    connectionLatencyMs:
      typeof nextState?.connectionLatencyMs === "number"
      && Number.isFinite(nextState.connectionLatencyMs)
        ? Math.max(0, Math.round(nextState.connectionLatencyMs))
        : null,
    appVersion: String(nextState?.appVersion || state.appVersion || ""),
  };
  elements.closeButton.hidden = !state.dismissible;
}

function setLoading(loading) {
  busy = loading;
  resetMeasurement();
  elements.lan.disabled = loading;
  for (const radio of elements.mode.querySelectorAll("input")) radio.disabled = loading;
  elements.saveButton.dataset.loading = loading ? "true" : "false";
  elements.newButton.disabled = loading;
  elements.closeButton.disabled = loading;
  elements.saveButton.disabled = loading;
  elements.cancelCreateButton.disabled = loading;
  elements.removeButton.disabled = loading;
  elements.inlineRetryBtn.disabled = loading;
  elements.cancelDeleteButton.disabled = loading;
  elements.confirmDeleteButton.disabled = loading;
  elements.name.disabled = loading;
  elements.origin.disabled = loading;
}

function statusTagLabel(status) {
  if (status === "connected") return "已连接";
  if (status === "connecting") return "连接中";
  return "连接失败";
}

function createGatewayItem(gateway, status) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "space-row-item";
  const isActive = gateway.id === state.activeGatewayId;
  if (isActive) {
    button.classList.add("gateway-item-current");
  }
  button.dataset.gatewayId = gateway.id;
  button.setAttribute("role", "option");
  button.setAttribute("aria-selected", gateway.id === selectedGatewayId ? "true" : "false");

  const left = document.createElement("div");
  left.className = "space-row-left";

  const dot = document.createElement("span");
  dot.className = `status-dot ${isActive ? status : "idle"}`;
  dot.setAttribute("aria-hidden", "true");

  const meta = document.createElement("div");
  meta.className = "space-row-meta";

  const name = document.createElement("span");
  name.className = "space-row-name";
  name.textContent = gateway.name;

  const origin = document.createElement("span");
  origin.className = "space-row-origin";
  origin.textContent = gateway.origin;

  meta.append(name, origin);
  left.append(dot, meta);
  button.appendChild(left);

  if (isActive) {
    const tag = document.createElement("span");
    tag.className = `space-row-tag ${status}`;
    tag.textContent = status === "connected" && Number.isFinite(state.connectionLatencyMs)
      ? `${state.connectionLatencyMs}ms` : statusTagLabel(status);
    button.appendChild(tag);
  }

  return button;
}

function renderList(status) {
  const isOnboarding = state.gateways.length === 0;
  elements.savedSpacesBlock.hidden = isOnboarding;
  elements.savedCountLabel.textContent = `已保存空间 · ${state.gateways.length} / 20`;
  elements.list.replaceChildren(...state.gateways.map((item) => createGatewayItem(item, status)));
  elements.newButton.classList.toggle("is-active", !isOnboarding && selectedGatewayId === null);
}

function renderEditor(status) {
  const isOnboarding = state.gateways.length === 0;
  const gateway = selectedGateway();
  const isCreating = !gateway;
  const isSelectedActive = Boolean(gateway && gateway.id === state.activeGatewayId);

  elements.editorSection.classList.toggle("is-onboarding", isOnboarding);
  elements.panelTitle.textContent = isOnboarding ? "添加空间" : "空间管理";

  elements.editorTitle.textContent = isOnboarding
    ? "填写 Gateway 连接信息"
    : isCreating
      ? "新增空间"
      : gateway.name;

  elements.editorStateBadge.className = "state-badge";
  if (isCreating) {
    elements.editorStateBadge.hidden = true;
  } else if (isSelectedActive) {
    elements.editorStateBadge.hidden = false;
    elements.editorStateBadge.classList.add(status);
    elements.editorStateDot.className = `status-dot ${status}`;
    elements.editorStateText.textContent = status === "connected"
      ? (typeof state.connectionLatencyMs === "number" && Number.isFinite(state.connectionLatencyMs)
        ? `已连接 · ${Math.round(state.connectionLatencyMs)}ms`
        : "已连接")
      : status === "connecting"
        ? "连接中…"
        : "连接失败";
  } else {
    elements.editorStateBadge.hidden = false;
    elements.editorStateBadge.classList.add("idle");
    elements.editorStateDot.className = "status-dot idle";
    elements.editorStateText.textContent = "未连接";
  }

  const activeDisconnectedError = isSelectedActive && status === "error"
    ? (startupErrorMessage || "当前无法连接到 Gateway，请检查地址、端口或网络状态。")
    : "";
  const bannerMessage = actionErrorMessage || activeDisconnectedError;
  const showError = Boolean(bannerMessage);

  elements.errorBanner.hidden = !showError;
  elements.errorBannerTitle.textContent = isCreating
    ? "无法添加空间"
    : "无法加载 Gateway Console";
  elements.error.textContent = bannerMessage;
  elements.inlineRetryBtn.hidden = isCreating || busy;
  elements.origin.setAttribute("aria-invalid", showError ? "true" : "false");

  if (confirmingDelete && gateway) {
    elements.panelActionBar.hidden = true;
    elements.deleteConfirmBar.hidden = false;
    elements.deleteConfirmTitle.textContent = `确认删除空间「${gateway.name}」？`;
    elements.deleteConfirmSub.textContent = isSelectedActive
      ? "该空间为当前连接目标，删除后将断开连接，按 Esc 取消。"
      : "删除后将从本地列表移除，可随时重新添加。按 Esc 取消。";
    return;
  }

  elements.panelActionBar.hidden = Boolean(pendingLeave);
  elements.deleteConfirmBar.hidden = true;

  const dirty = isDirty(gateway);
  elements.removeButton.hidden = isCreating;
  elements.cancelCreateButton.hidden = !(isCreating && !isOnboarding);
  elements.primaryActionSpinner.hidden = !busy;

  if (busy) {
    elements.primaryActionLabel.textContent = "连接中…";
  } else if (isCreating) {
    elements.primaryActionLabel.textContent = "保存并连接";
  } else if (dirty) {
    elements.primaryActionLabel.textContent = isSelectedActive ? "保存并重连" : "保存修改";
  } else if (isSelectedActive) {
    elements.primaryActionLabel.textContent = status === "error" ? "重试连接" : "重新连接";
  } else {
    elements.primaryActionLabel.textContent = "切换至此空间";
  }
}

function render() {
  const status = effectiveStatus();
  renderList(status);
  renderEditor(status);
}

// 保存意图而不是覆盖表单；只有明确放弃才跨空间、更换草稿或关闭。
let pendingLeave = null;
function guardLeave(action, label = "放弃并切换") {
  if (!isDirty() && !pendingLeave) return action();
  pendingLeave = action;
  confirmingDelete = false;
  elements.discard.hidden = false;
  elements.abandon.textContent = label;
  renderEditor(effectiveStatus());
  elements.keep.focus();
}

function resolveLeave(discard) {
  const action = pendingLeave;
  pendingLeave = null;
  elements.discard.hidden = true;
  renderEditor(effectiveStatus());
  if (discard) action?.();
  else elements.name.focus();
}

elements.keep.addEventListener("click", () => resolveLeave(false));
elements.abandon.addEventListener("click", () => resolveLeave(true));

function selectGateway(id) {
  if (id && id === selectedGatewayId) return;
  guardLeave(() => applySelection(id));
}

function applySelection(id) {
  selectedGatewayId = state.gateways.some((item) => item.id === id) ? id : null;
  confirmingDelete = false;
  actionErrorMessage = "";
  syncDraftFromSelection();
  render();
  elements.name.focus();
}

async function runAction(action) {
  if (busy) return null;
  actionErrorMessage = "";
  setLoading(true);
  render();
  try {
    const result = await action();
    if (!result?.ok) {
      actionErrorMessage = String(result?.error?.message || "Gateway 操作失败，请重试。");
      return null;
    }
    startupErrorMessage = "";
    updateState(result);
    return result;
  } catch {
    actionErrorMessage = "Gateway 操作失败，请重试。";
    return null;
  } finally {
    setLoading(false);
    render();
  }
}

async function requestClose() {
  if (busy || !state.dismissible) return;
  const result = await window.rcodexDesktop.closeSpaceModal();
  if (result?.ok === false) {
    actionErrorMessage = String(result?.error?.message || "暂时无法关闭空间管理。");
    render();
  }
}

async function handlePrimarySubmit() {
  if (busy || confirmingDelete || pendingLeave) return;
  const gateway = selectedGateway();

  if (!gateway || isDirty(gateway)) {
    const isSelectedActive = Boolean(gateway && gateway.id === state.activeGatewayId);
    const result = await runAction(() => window.rcodexDesktop.saveGateway({
      id: selectedGatewayId,
      name: draftName,
      ...addresses(),
    }));
    if (!result) {
      if (!draftOrigin.trim()) elements.origin.focus();
      return;
    }
    selectedGatewayId = result.gateway?.id || selectedGatewayId;
    syncDraftFromSelection();
    if (isSelectedActive && !result.dismissible) {
      await runAction(() => window.rcodexDesktop.activateGateway(selectedGatewayId));
    }
    render();
    return;
  }

  await runAction(() => window.rcodexDesktop.activateGateway(gateway.id));
}

async function initialize() {
  try {
    const initialState = await window.rcodexDesktop.getGatewayState();
    updateState(initialState);
    initialized = true;
    const shouldBeginNew = beginNewPending;
    beginNewPending = false;
    selectedGatewayId = shouldBeginNew
      ? null
      : (state.activeGatewayId || state.gateways[0]?.id || null);
    elements.version.textContent = initialState.appVersion
      ? `rCodex Desktop v${initialState.appVersion}`
      : "";
    startupErrorMessage = String(initialState.errorMessage || "");
    syncDraftFromSelection();
    render();
    (shouldBeginNew || selectedGatewayId ? elements.name : elements.origin).focus();
  } catch {
    initialized = true;
    actionErrorMessage = "无法读取客户端配置，请重新启动应用。";
    render();
  }
}

elements.list.addEventListener("click", (event) => {
  const item = event.target.closest("[data-gateway-id]");
  if (!item || busy) return;
  selectGateway(item.dataset.gatewayId);
});

elements.newButton.addEventListener("click", () => {
  if (busy) return;
  selectGateway(null);
});

elements.closeButton.addEventListener("click", () => {
  guardLeave(requestClose, "放弃并返回");
});

elements.cancelCreateButton.addEventListener("click", () => {
  if (busy || state.gateways.length === 0) return;
  selectGateway(state.activeGatewayId || state.gateways[0].id);
});

elements.name.addEventListener("input", () => {
  draftName = elements.name.value;
  actionErrorMessage = "";
  renderEditor(effectiveStatus());
});

elements.origin.addEventListener("input", () => {
  draftOrigin = elements.origin.value;
  resetMeasurement();
  actionErrorMessage = "";
  renderEditor(effectiveStatus());
});

elements.inlineRetryBtn.addEventListener("click", () => {
  const gateway = selectedGateway();
  if (!gateway || busy) return;
  void handlePrimarySubmit();
});

elements.form.addEventListener("submit", (event) => {
  event.preventDefault();
  void handlePrimarySubmit();
});

elements.removeButton.addEventListener("click", () => {
  if (busy || !selectedGateway()) return;
  confirmingDelete = true;
  render();
});

elements.cancelDeleteButton.addEventListener("click", () => {
  if (busy) return;
  confirmingDelete = false;
  render();
});

elements.confirmDeleteButton.addEventListener("click", async () => {
  const gateway = selectedGateway();
  if (!gateway || busy) return;
  confirmingDelete = false;
  const result = await runAction(() => window.rcodexDesktop.removeGateway(gateway.id));
  if (!result) return;
  selectedGatewayId = result.activeGateway?.id || state.gateways[0]?.id || null;
  syncDraftFromSelection();
  render();
  elements.name.focus();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || busy) return;
  if (pendingLeave) {
    event.preventDefault();
    resolveLeave(false);
    return;
  }
  if (confirmingDelete) {
    event.preventDefault();
    confirmingDelete = false;
    render();
    return;
  }
  if (state.dismissible) {
    event.preventDefault();
    guardLeave(requestClose, "放弃并返回");
  }
});

window.rcodexDesktop.onBeginNewGateway((id) => {
  if (!initialized) {
    beginNewPending = true;
    return;
  }
  if (busy) return;
  if (id && state.gateways.some((item) => item.id === id)) {
    guardLeave(() => {
      applySelection(id);
      void handlePrimarySubmit();
    });
  } else {
    selectGateway(null);
  }
});

initialize();
