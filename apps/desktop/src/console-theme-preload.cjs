const { contextBridge, ipcRenderer: ipc, webUtils: electronWebUtils } = require("electron");

const CHANNEL = "desktop:console-theme-changed";
const GET_FILE_CAPABILITIES = "desktop:get-file-capabilities";
const OPEN_REMOTE_OR_LOCAL_FILE = "desktop:open-remote-or-local-file";
const LOW_POWER_MODE_EVENT = "desktop:low-power-mode";
const THEME_MODES = new Set(["system", "light", "dark"]);
const RESOLVED_THEME_MODES = new Set(["light", "dark"]);

if (process.isMainFrame) {
  let observer = null;
  let lastSignature = "";
  const lowPowerCleanups = new Set();

  const markDesktopShell = () => {
    const root = document.documentElement;
    if (root) {
      root.dataset.desktopShell = "1";
    }
  };

  const reportTheme = () => {
    const root = document.documentElement;
    if (!root) return;
    const mode = String(root.dataset.themeMode || "");
    const resolvedMode = String(root.dataset.resolvedTheme || "");
    if (!THEME_MODES.has(mode) || !RESOLVED_THEME_MODES.has(resolvedMode)) return;
    if (mode !== "system" && mode !== resolvedMode) return;
    const signature = `${mode}:${resolvedMode}`;
    if (signature === lastSignature) return;
    lastSignature = signature;
    ipc.send(CHANNEL, { mode, resolvedMode });
  };

  const installObserver = () => {
    markDesktopShell();
    const root = document.documentElement;
    if (!root || observer) return;
    reportTheme();
    observer = new MutationObserver(reportTheme);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-theme-mode", "data-resolved-theme"],
    });
  };

  const resolveDroppedFilePath = (file) => {
    if (!file || typeof electronWebUtils?.getPathForFile !== "function") return "";
    try {
      const resolved = electronWebUtils.getPathForFile(file);
      return typeof resolved === "string" ? resolved : "";
    } catch {
      return "";
    }
  };

  const readConsoleToken = () => {
    try {
      // 只复用当前 Console 已登录的令牌，不接受网页把鉴权头作为参数传入。
      return globalThis.localStorage.getItem(`rcodexConsoleToken:${globalThis.location.origin}`)?.trim() || "";
    } catch {
      return "";
    }
  };

  const subscribeLowPowerMode = (listener) => {
    if (typeof listener !== "function" || typeof ipc?.on !== "function") {
      return () => {};
    }
    const wrapped = (_event, payload) => {
      try {
        listener(payload && typeof payload === "object" ? payload : { active: Boolean(payload) });
      } catch {
        // 忽略业务侧监听异常，避免影响 preload 稳定
      }
    };
    ipc.on(LOW_POWER_MODE_EVENT, wrapped);
    const cleanup = () => {
      lowPowerCleanups.delete(cleanup);
      if (typeof ipc.removeListener === "function") {
        ipc.removeListener(LOW_POWER_MODE_EVENT, wrapped);
      } else if (typeof ipc.off === "function") {
        ipc.off(LOW_POWER_MODE_EVENT, wrapped);
      }
    };
    lowPowerCleanups.add(cleanup);
    return cleanup;
  };

  if (contextBridge && typeof contextBridge.exposeInMainWorld === "function") {
    contextBridge.exposeInMainWorld(
      "rcodexDesktopShell",
      Object.freeze({
        getPathForFile: resolveDroppedFilePath,
        getCapabilities: () => ipc.invoke(GET_FILE_CAPABILITIES),
        openRemoteOrLocalFile: (request) => ipc.invoke(OPEN_REMOTE_OR_LOCAL_FILE, request, readConsoleToken()),
        onLowPowerMode: subscribeLowPowerMode,
      })
    );
  }

  markDesktopShell();
  if (document.readyState === "loading") {
    globalThis.addEventListener("DOMContentLoaded", installObserver, { once: true });
  } else {
    installObserver();
  }

  globalThis.addEventListener("pagehide", () => {
    observer?.disconnect();
    observer = null;
    for (const cleanup of Array.from(lowPowerCleanups)) {
      cleanup();
    }
  }, { once: true });
}
