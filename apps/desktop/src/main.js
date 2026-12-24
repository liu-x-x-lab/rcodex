import path from "node:path";

import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  screen,
  session,
  shell,
  WebContentsView,
} from "electron";
import updaterPackage from "electron-updater";

import { AppController } from "./app-controller.js";
import { DesktopFileOpener } from "./desktop-file-opener.js";
import { installConsoleCachePolicy } from "./console-cache-policy.js";
import { waitForConsoleReady } from "./console-readiness.js";
import { DesktopConfigStore } from "./config-store.js";
import { DesktopUpdateController } from "./desktop-update-controller.js";
import { ConsoleThemeController } from "./console-theme-controller.js";
import { installContextMenu } from "./context-menu.js";
import { installDesktopShortcuts } from "./desktop-shortcuts.js";
import { installDownloadFailureHandler } from "./downloads.js";
import {
  clearConsoleOriginStorage,
  installCertificateRejection,
  installConsoleSessionSecurity,
  installWebContentsSecurity,
} from "./electron-security.js";
import { probeGateway } from "./gateway-probe.js";
import { applyMacDockIcon } from "./mac-dock-icon.js";
import { TitlebarMenuController } from "./titlebar-menu-controller.js";
import { createTitlebarMenuWindow } from "./titlebar-menu-window.js";
import {
  createSpaceModalView,
  destroySpaceModalView,
} from "./space-modal-view.js";
import {
  attachConsoleView,
  buildTitlebarOverlay,
  createConsoleWindow,
  detachConsoleView,
} from "./window-factory.js";

let controller;
let consoleThemeController;
let titlebarMenuController;
let updateController;
let quitting = false;

const { autoUpdater } = updaterPackage;

const smokeMode = process.argv.includes("--smoke");
const gatewayArgumentIndex = process.argv.indexOf("--gateway-origin");
const smokeGatewayOrigin = gatewayArgumentIndex >= 0
  ? String(process.argv[gatewayArgumentIndex + 1] || "")
  : "";
const secondaryGatewayArgumentIndex = process.argv.indexOf("--secondary-gateway-origin");
const smokeSecondaryGatewayOrigin = secondaryGatewayArgumentIndex >= 0
  ? String(process.argv[secondaryGatewayArgumentIndex + 1] || "")
  : "";

function createSmokeConfigStore(gatewayOrigin, secondaryGatewayOrigin = "") {
  const gateways = gatewayOrigin ? [{
    id: "smoke-primary",
    name: "Gateway A",
    origin: gatewayOrigin,
    lastUsedAt: 2,
  }] : [];
  if (secondaryGatewayOrigin) {
    gateways.push({
      id: "smoke-secondary",
      name: "Gateway B",
      origin: secondaryGatewayOrigin,
      lastUsedAt: 1,
    });
  }
  let config = {
    version: 2,
    gateways,
    activeGatewayId: gatewayOrigin ? "smoke-primary" : null,
    window: {
      bounds: { x: 0, y: 0, width: 1200, height: 760 },
      maximized: false,
    },
  };
  return {
    load: async () => structuredClone(config),
    save: async (value) => {
      config = structuredClone(value);
      return structuredClone(config);
    },
  };
}

function availableDisplays() {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((display) => ({
    ...display,
    primary: display.id === primaryId,
  }));
}

function notifyDownloadFailure(message) {
  return dialog.showMessageBox(controller?.consoleWindow || controller?.currentWindow || undefined, {
    type: "warning",
    title: "rCodex",
    message,
    buttons: ["确定"],
  });
}

function currentTitlebarOverlay() {
  if (process.platform === "darwin") return undefined;
  return buildTitlebarOverlay(nativeTheme.shouldUseDarkColors);
}

function applyDesktopTheme() {
  const window = controller?.consoleWindow;
  if (process.platform !== "darwin" && window && !window.isDestroyed?.()) {
    window.setTitleBarOverlay(currentTitlebarOverlay());
  }
}

function desktopDownloadUrl() {
  return process.platform === "darwin"
    ? "https://dl.rcodex.org/rcodex/desktop/rCodex-macos-arm64.dmg"
    : "https://dl.rcodex.org/rcodex/desktop/rCodex-windows-x64-setup.exe";
}

async function prepareForQuit() {
  if (quitting) return;
  quitting = true;
  updateController?.shutdown();
  titlebarMenuController?.shutdown();
  consoleThemeController?.shutdown();
  nativeTheme.removeListener("updated", applyDesktopTheme);
  await controller?.shutdown();
}

// 产品显示名改为 rCodex 后继续沿用旧目录，避免升级时丢失 Gateway 配置和登录态。
// 注意：不在全局覆盖 Chromium --proxy-bypass-list，以免抹掉 macOS 系统原有的 192.168.*/10.*/*.local 等绕过规则；
// 回环地址直连探测由 gateway-probe.js 的 fetchLoopbackDirect（agent: false）独立处理。
app.setPath("userData", path.join(app.getPath("appData"), "rCodex Desktop"));

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  installCertificateRejection(app);
  app.on("second-instance", () => controller?.focusCurrentWindow());

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    const macDockIconApplied = applyMacDockIcon(app);
    const consoleSessions = new Map();
    const downloadHandlerInstalled = new WeakSet();
    function getConsoleSession(partition = "persist:rcodex-console") {
      if (!consoleSessions.has(partition)) {
        const consoleSession = session.fromPartition(partition);
        installConsoleCachePolicy(consoleSession, {
          getGatewayOrigin: () => controller?.effectiveConsoleOrigin?.() || controller?.activeOrigin || "",
        });
        consoleSessions.set(partition, consoleSession);
      }
      const consoleSession = consoleSessions.get(partition);
      if (!downloadHandlerInstalled.has(consoleSession)) {
        downloadHandlerInstalled.add(consoleSession);
        installDownloadFailureHandler(consoleSession, { notifyFailure: notifyDownloadFailure });
      }
      return consoleSession;
    }
    // Pre-create the default partition to preserve backward compatibility.
    getConsoleSession("persist:rcodex-console");

    const configStore = smokeMode
      ? createSmokeConfigStore(smokeGatewayOrigin, smokeSecondaryGatewayOrigin)
      : new DesktopConfigStore(
        path.join(app.getPath("userData"), "desktop-config.json"),
      );
    const shortcutActions = {
      new: () => controller.openNewGateway(),
      manage: () => controller.openConnectionSettings(),
      reload: () => controller.reload(),
      forceReload: () => controller.forceReload(),
      resetZoom: () => controller.resetZoom(),
      zoomIn: () => controller.zoomIn(),
      zoomOut: () => controller.zoomOut(),
    };
    controller = new AppController({
      appVersion: app.getVersion(),
      configStore,
      probe: probeGateway,
      displays: availableDisplays,
      ipcMain,
      desktopFileOpener: new DesktopFileOpener({ shell }),
      getConsoleSession,
      createConsoleWindow: (options) => {
        const window = createConsoleWindow({
          BrowserWindow,
          WebContentsView,
          titlebarOverlay: currentTitlebarOverlay(),
          ...options,
        });
        const uninstallShortcuts = installDesktopShortcuts(
          [window.webContents],
          shortcutActions,
        );
        window.once("closed", uninstallShortcuts);
        return window;
      },
      attachConsoleView: (window, options) => {
        const view = attachConsoleView(window, { WebContentsView, ...options });
        view.uninstallShortcuts = installDesktopShortcuts(
          [view.webContents],
          shortcutActions,
        );
        return view;
      },
      detachConsoleView: (window) => {
        window.consoleView?.uninstallShortcuts?.();
        detachConsoleView(window);
      },
      createSpaceModalView: (options) => createSpaceModalView({
        WebContentsView,
        ...options,
      }),
      destroySpaceModalView,
      installContextMenu: (webContents) => installContextMenu(webContents, {
        popup: (template) => Menu.buildFromTemplate(template).popup(),
      }),
      installWebContentsSecurity,
      installConsoleSessionSecurity,
      clearConsoleOriginStorage,
      waitForConsoleReady,
      openExternal: (url) => shell.openExternal(url),
    });
    updateController = new DesktopUpdateController({
      autoUpdater,
      dialog,
      downloadUrl: desktopDownloadUrl(),
      enabled: app.isPackaged && !smokeMode,
      getParentWindow: () => controller?.consoleWindow || controller?.currentWindow,
      openExternal: (url) => shell.openExternal(url),
      prepareForInstall: prepareForQuit,
    });
    updateController.start();
    titlebarMenuController = new TitlebarMenuController({
      ipcMain,
      appController: controller,
      app,
      updateController,
      createMenuWindow: (options) => createTitlebarMenuWindow({
        BrowserWindow,
        screen,
        ...options,
      }),
    });
    titlebarMenuController.start();
    consoleThemeController = new ConsoleThemeController({
      ipcMain,
      nativeTheme,
      getConsoleContents: () => controller?.consoleContents(),
    });
    consoleThemeController.start();
    nativeTheme.on("updated", applyDesktopTheme);

    await controller.start();
    updateController.startAutomaticCheck();

    if (smokeMode) {
      const window = controller.currentWindow;
      await window.loadPromise;
      const commandContents = controller.commandWebContents();
      const gatewaySequence = [commandContents.getURL()];
      let sessionStoragePreserved = null;
      if (smokeSecondaryGatewayOrigin) {
        await commandContents.executeJavaScript(
          "sessionStorage.setItem('rcodex-smoke-marker', 'gateway-a')",
        );
        const switched = await controller.activateGateway("smoke-secondary");
        if (!switched?.ok) throw new Error(switched?.error?.message || "切换 Gateway B 失败。");
        gatewaySequence.push(commandContents.getURL());
        const restored = await controller.activateGateway("smoke-primary");
        if (!restored?.ok) throw new Error(restored?.error?.message || "切回 Gateway A 失败。");
        gatewaySequence.push(commandContents.getURL());
        sessionStoragePreserved = await commandContents.executeJavaScript(
          "sessionStorage.getItem('rcodex-smoke-marker') === 'gateway-a'",
        );
      }
      await commandContents.executeJavaScript(`
        document.documentElement.dataset.themeMode = "dark";
        document.documentElement.dataset.resolvedTheme = "dark";
      `);
      const themeSource = await new Promise((resolve) => {
        const startedAt = Date.now();
        const inspect = () => {
          if (nativeTheme.themeSource === "dark" || Date.now() - startedAt >= 2000) {
            resolve(nativeTheme.themeSource);
            return;
          }
          setTimeout(inspect, 20);
        };
        inspect();
      });
      await controller.openConnectionSettings();
      const modalContents = controller.spaceModalView?.webContents;
      if (!modalContents) throw new Error("空间模态层未创建。");
      const modalPreferences = modalContents.getLastWebPreferences();
      const modalLayout = await modalContents.executeJavaScript(`
        new Promise((resolve) => {
          const startedAt = Date.now();
          const inspect = () => {
            const closeButton = document.querySelector("#spaceModalCloseButton");
            if (!closeButton?.hidden || Date.now() - startedAt >= 2000) {
              resolve({
                title: document.querySelector("#spaceModalTitle")?.textContent || "",
                closeVisible: Boolean(closeButton && !closeButton.hidden),
                horizontalOverflow: document.documentElement.scrollWidth
                  > document.documentElement.clientWidth,
                desktopApiAvailable: typeof window.rcodexDesktop?.getGatewayState === "function",
                nodeExposed: typeof process !== "undefined",
              });
              return;
            }
            setTimeout(inspect, 20);
          };
          inspect();
        })
      `);
      const modalWindowCount = BrowserWindow.getAllWindows().length;
      const modalCloseResult = controller.closeSpaceModal(modalContents);
      const preferences = commandContents.getLastWebPreferences();
      // Electron 44 的 WebContentsView 不稳定回显 preload 路径，主题实际切换结果才是端到端证据。
      console.log(JSON.stringify({
        ok: true,
        macDockIconApplied,
        windowCount: BrowserWindow.getAllWindows().length,
        url: commandContents.getURL(),
        nodeIntegration: preferences.nodeIntegration,
        contextIsolation: preferences.contextIsolation,
        sandbox: preferences.sandbox,
        themeSource,
        gatewaySequence,
        sessionStoragePreserved,
        spaceModal: {
          ...modalLayout,
          windowCount: modalWindowCount,
          nodeIntegration: modalPreferences.nodeIntegration,
          contextIsolation: modalPreferences.contextIsolation,
          sandbox: modalPreferences.sandbox,
          closeSucceeded: modalCloseResult?.ok === true,
          returnedToConsole: controller.commandWebContents() === commandContents,
        },
      }));
      await prepareForQuit();
      app.quit();
    }
  });

  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (!controller || quitting) return;
    event.preventDefault();
    void prepareForQuit().finally(() => app.quit());
  });
}
