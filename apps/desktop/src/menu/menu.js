const elements = {
  shell: document.querySelector("#menuShell"),
  gatewayList: document.querySelector("#gatewayList"),
  emptyState: document.querySelector("#emptyState"),
  spaceCount: document.querySelector("#menuSpaceCount"),
  connectionSection: document.querySelector("#connectionSection"),
  connectionDot: document.querySelector("#connectionDot"),
  connectionSummary: document.querySelector("#connectionSummary"),
  retryP2pButton: document.querySelector("#retryP2pButton"),
  zoomValue: document.querySelector("#zoomValue"),
  menuVersion: document.querySelector("#menuVersion"),
  reloadKbd: document.querySelector("#reloadKbd"),
};

let busy = false;

if (window.rcodexMenu.platform === "darwin" && elements.reloadKbd) {
  elements.reloadKbd.textContent = "⌘R";
}

function createCheckSvg() {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS(svgNS, "path");
  path.setAttribute("d", "M3.5 8.5l3 3 6-6.5");
  svg.appendChild(path);
  return svg;
}

function resolveDotState(connectionStatus, connectionPath) {
  if (connectionStatus === "error") return "error";
  if (connectionPath === "punching" && (connectionStatus === "connected" || connectionStatus === "connecting")) {
    return "punching";
  }
  return connectionStatus || "idle";
}

function normalizeMs(raw) {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0
    ? Math.round(raw)
    : null;
}

function buildConnectionSummary(state) {
  const status = String(state?.connectionStatus || "idle");
  const path = String(state?.connectionPath || "direct");
  if (status === "error") return "连接失败";
  if (path === "punching" && (status === "connected" || status === "connecting")) {
    return "正在连接 P2P…";
  }
  if (status === "connecting") return "连接中…";
  if (status !== "connected") return "";
  if (path === "p2p") {
    const parts = ["P2P 直连"];
    if (state?.p2pFamily === "ipv6") parts.push("IPv6");
    else if (state?.p2pFamily === "ipv4") parts.push("IPv4");
    const rtt = normalizeMs(state?.p2pRttMs) ?? normalizeMs(state?.connectionLatencyMs);
    if (rtt !== null) parts.push(`${rtt}ms`);
    return parts.join(" · ");
  }
  if (path === "relay") {
    const rtt = normalizeMs(state?.connectionLatencyMs);
    return rtt !== null ? `中继连接 · ${rtt}ms` : "中继连接";
  }
  const rtt = normalizeMs(state?.connectionLatencyMs);
  const label = path === "lan" ? "局域网" : "远程";
  return rtt !== null ? `${label} · ${rtt}ms` : label;
}

function createGatewayItem(gateway, activeGatewayId, dotState, pendingId) {
  const button = document.createElement("button");
  const active = gateway.id === activeGatewayId;
  button.type = "button";
  button.className = "gateway-item";
  button.dataset.action = "activate";
  button.dataset.gatewayId = gateway.id;
  button.setAttribute("role", "option");
  button.setAttribute("aria-selected", active ? "true" : "false");

  const check = document.createElement("span");
  check.className = "gateway-check";
  check.setAttribute("aria-hidden", "true");
  if (active) {
    check.appendChild(createCheckSvg());
  }

  const meta = document.createElement("span");
  meta.className = "gateway-meta";

  const name = document.createElement("span");
  name.className = "gateway-name";
  name.textContent = gateway.name;

  const origin = document.createElement("span");
  origin.className = "gateway-origin";
  origin.textContent = gateway.origin;

  meta.append(name, origin);

  const dot = document.createElement("span");
  dot.className = `status-dot ${active ? dotState : "idle"}`;
  dot.setAttribute("aria-hidden", "true");

  if (gateway.id === pendingId) {
    dot.className = "switch-pending";
    dot.textContent = "切换中…";
    dot.removeAttribute("aria-hidden");
    button.disabled = true;
  }
  button.append(check, meta, dot);
  return button;
}

function syncMenuHeight() {
  if (typeof window.rcodexMenu.resize !== "function") return;
  requestAnimationFrame(() => {
    const height = Math.ceil(document.body.getBoundingClientRect().height);
    if (height > 0) window.rcodexMenu.resize(height);
  });
}

function renderConnectionSection(state, dotState) {
  const summary = state?.activeGatewayId ? buildConnectionSummary(state) : "";
  const lan = state.canRetryLan && Number.isFinite(measurement?.lan);
  const canRetry = lan || state.canRetryP2p;
  measureButton.disabled = Boolean(state.switchingTargetGateway || measuring);
  elements.retryP2pButton.dataset.action = lan ? "retry-lan" : "retry-p2p";
  elements.retryP2pButton.textContent = lan ? "切回局域网" : "重试直连";
  if (!summary && !canRetry) {
    elements.connectionSection.hidden = true;
    elements.connectionSummary.textContent = "";
    elements.retryP2pButton.hidden = true;
    return;
  }
  elements.connectionSection.hidden = false;
  elements.connectionDot.className = `status-dot ${dotState}`;
  elements.connectionSummary.textContent = [summary, state.connectionHost].filter(Boolean).join(" · ");
  elements.connectionSummary.title = elements.connectionSummary.textContent;
  elements.retryP2pButton.hidden = !canRetry;
}

function render(state) {
  const gateways = Array.isArray(state?.gateways) ? state.gateways : [];
  const connectionStatus = String(state?.connectionStatus || "idle");
  const connectionPath = String(state?.connectionPath || "direct");
  const dotState = resolveDotState(connectionStatus, connectionPath);
  elements.gatewayList.replaceChildren(...gateways.map((gateway) => (
    createGatewayItem(gateway, state.activeGatewayId, dotState, state.switchingTargetGateway?.id)
  )));
  const failure = state.lastSwitchError;
  document.querySelector("#switchError").hidden = !failure;
  if (failure) {
    const suffix = connectionStatus === "connected" ? "，已保留当前空间" : "";
    document.querySelector("#switchMessage").textContent =
      `无法连接到「${failure.targetName}」（${failure.message}）${suffix}`;
    const retry = document.querySelector("#retrySwitch");
    retry.dataset.gatewayId = failure.targetId;
    retry.hidden = !gateways.some((gateway) => gateway.id === failure.targetId);
  }
  elements.emptyState.hidden = gateways.length > 0;
  elements.spaceCount.textContent = String(gateways.length);
  renderConnectionSection(state, dotState);
  elements.zoomValue.textContent = `${Number(state?.zoomPercent) || 100}%`;
  elements.menuVersion.textContent = state?.appVersion ? `v${state.appVersion}` : "";
  syncMenuHeight();
}

const measureButton = document.querySelector("#measure");
const routes = document.querySelector("#routes");
let measurement;
let measuring = false;

async function measure() {
  if (measuring) return;
  measuring = true;
  measureButton.disabled = true;
  measureButton.textContent = "测速中…";
  measureButton.classList.add("measuring");
  routes.textContent = "";
  elements.retryP2pButton.hidden = true;
  syncMenuHeight();
  let failed = true;
  try {
    measurement = await window.rcodexMenu.runAction("measure");
    if (!measurement) return;
    const { primary, lan, p2p, relay, hasLan, preferLan } = measurement;
    const format = (ms) => Number.isFinite(ms) ? `${Math.round(ms)}ms` : "不可用";
    failed = ![primary, lan, p2p].some(Number.isFinite);
    routes.textContent = [
      hasLan && `局域网 ${format(lan)}${preferLan && Number.isFinite(lan) ? "（优先）" : ""}`,
      relay && `P2P 直连 ${format(p2p)}`,
      `${relay ? "中继" : "主地址"} ${format(primary)}`,
    ].filter(Boolean).join(" · ");
    const state = await window.rcodexMenu.getState();
    renderConnectionSection(state, resolveDotState(state.connectionStatus, state.connectionPath));
  } catch {
    failed = true;
  } finally {
    measuring = false;
    if (failed) routes.textContent = "测速失败，网络不可达";
    routes.classList.toggle("failed", failed);
    measureButton.classList.remove("measuring");
    measureButton.textContent = failed ? "重新测速" : "测速";
    measureButton.disabled = false;
    syncMenuHeight();
  }
}

window.rcodexMenu.onRefresh?.(() => window.rcodexMenu.getState().then(render));

async function runAction(action, gatewayId) {
  if (busy) return;
  if (action === "measure") return measure();
  busy = true;
  try {
    await window.rcodexMenu.runAction(action, gatewayId);
  } finally {
    busy = false;
  }
}

document.addEventListener("click", (event) => {
  if (elements.shell && !elements.shell.contains(event.target)) {
    window.rcodexMenu.dismiss();
    return;
  }
  const control = event.target.closest("[data-action]");
  if (!control) return;
  void runAction(control.dataset.action, control.dataset.gatewayId);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") window.rcodexMenu.dismiss();
});

window.rcodexMenu.getState().then((state) => {
  render(state);
  document.querySelector(".gateway-item:not(:disabled), [data-action=new]")?.focus();
}).catch(() => {
  window.rcodexMenu.dismiss();
});
