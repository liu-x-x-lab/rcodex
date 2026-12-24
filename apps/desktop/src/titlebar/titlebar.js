const menuButton = document.querySelector("#titlebarMenuButton");
const pillDot = document.querySelector("#pillDot");
const pillLabel = document.querySelector("#pillLabel");
const pillSub = document.querySelector("#pillSub");
const platform = String(window.rcodexTitlebar.platform || "");

if (platform) {
  document.documentElement.dataset.platform = platform;
}

function normalizeLatencyMs(rawLatencyMs) {
  if (typeof rawLatencyMs !== "number" || !Number.isFinite(rawLatencyMs) || rawLatencyMs < 0) {
    return null;
  }
  return Math.round(rawLatencyMs);
}

function latencyTone(ms, fallback = "connected") {
  if (ms === null) return fallback;
  if (ms >= 500) return "error";
  if (ms >= 150) return "slow";
  return fallback;
}

function setSubBadge(text, status) {
  if (!text) {
    pillSub.textContent = "";
    pillSub.hidden = true;
    delete pillSub.dataset.status;
    return;
  }
  pillSub.textContent = text;
  pillSub.hidden = false;
  pillSub.dataset.status = status;
}

let pendingStatus;
function renderTitlebarState(state, delayed = false) {
  clearTimeout(pendingStatus);
  const menuOpen = Boolean(state?.menuOpen);
  const activeGateway = state?.activeGateway || null;
  const status = String(state?.connectionStatus || "idle");
  const connectionPath = String(state?.connectionPath || "direct");

  menuButton.setAttribute("aria-expanded", String(menuOpen));
  const target = state?.switchingTargetGateway;
  const failure = state?.lastSwitchError;
  menuButton.dataset.switch = target ? "pending" : failure ? "failed" : "";
  if (target || failure) {
    pillDot.className = target ? "pill-spinner" : "status-dot error";
    pillLabel.textContent = target ? `正在切换至 ${target.name}` : `切换「${failure.targetName}」失败`;
    setSubBadge("", "");
    return;
  }
  if (!delayed && status === "connected" && connectionPath === "punching") {
    pendingStatus = setTimeout(() => renderTitlebarState(state, true), 200);
    return;
  }
  pillDot.className = "status-dot";

  if (!activeGateway) {
    pillDot.classList.add("idle");
    pillLabel.textContent = "添加空间";
    setSubBadge("", "");
    return;
  }

  pillLabel.textContent = activeGateway.name || "未命名空间";
  if (status === "error") {
    pillDot.classList.add("error");
    setSubBadge("· 连接失败", "error");
    return;
  }

  if (connectionPath === "punching" && (status === "connected" || status === "connecting")) {
    pillDot.classList.add("punching");
    setSubBadge("· 正在连接 P2P", "punching");
    return;
  }

  if (status === "connecting") {
    pillDot.classList.add("connecting");
    setSubBadge("· 连接中", "connecting");
    return;
  }

  if (status === "connected") {
    pillDot.classList.add("connected");
    if (connectionPath === "p2p") {
      const p2pMs = normalizeLatencyMs(state?.p2pRttMs) ?? normalizeLatencyMs(state?.connectionLatencyMs);
      const text = p2pMs !== null ? `· P2P · ${p2pMs}ms` : "· P2P";
      setSubBadge(text, latencyTone(p2pMs, "connected"));
      return;
    }
    if (connectionPath === "relay") {
      const relayMs = normalizeLatencyMs(state?.connectionLatencyMs);
      const text = relayMs !== null ? `· 中继 · ${relayMs}ms` : "· 中继";
      setSubBadge(text, latencyTone(relayMs, "relay"));
      return;
    }
    const directMs = normalizeLatencyMs(state?.connectionLatencyMs);
    const label = connectionPath === "lan" ? "局域网" : "远程";
    setSubBadge(directMs === null ? `· ${label}` : `· ${label} · ${directMs}ms`, latencyTone(directMs, "connected"));
    return;
  }

  pillDot.classList.add("idle");
  setSubBadge("", "");
}

menuButton.addEventListener("click", () => {
  window.rcodexTitlebar.toggleMenu();
});

if (typeof window.rcodexTitlebar.onTitlebarStateChanged === "function") {
  window.rcodexTitlebar.onTitlebarStateChanged((state) => {
    renderTitlebarState(state);
  });
}

if (typeof window.rcodexTitlebar.getTitlebarState === "function") {
  window.rcodexTitlebar.getTitlebarState().then((state) => {
    renderTitlebarState(state);
  }).catch(() => {});
}
