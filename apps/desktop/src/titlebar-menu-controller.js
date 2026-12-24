import { MAX_MENU_GATEWAYS } from "./gateway-profiles.js";
import { IPC_CHANNELS } from "./ipc-channels.js";

const MENU_ACTIONS = new Set([
  "activate",
  "measure",
  "new",
  "manage",
  "retry-p2p",
  "retry-lan",
  "reload",
  "forceReload",
  "checkUpdate",
  "resetZoom",
  "zoomIn",
  "zoomOut",
  "quit",
]);
const CONNECTION_PATHS = new Set(["lan", "direct", "p2p", "punching", "relay"]);
const P2P_FAMILIES = new Set(["ipv6", "ipv4"]);

function cleanText(value, maximumLength) {
  return String(value || "").trim().slice(0, maximumLength);
}

function sanitizeGatewayState(rawState) {
  const gateways = [];
  const ids = new Set();
  for (const rawGateway of Array.isArray(rawState?.gateways) ? rawState.gateways : []) {
    if (gateways.length >= MAX_MENU_GATEWAYS) break;
    const gateway = {
      id: cleanText(rawGateway?.id, 120),
      name: cleanText(rawGateway?.name, 60),
      origin: cleanText(rawGateway?.origin, 2048),
    };
    if (!gateway.id || ids.has(gateway.id)) continue;
    ids.add(gateway.id);
    gateways.push(gateway);
  }
  const activeGatewayId = cleanText(rawState?.activeGatewayId, 120);
  return {
    gateways,
    activeGatewayId: ids.has(activeGatewayId) ? activeGatewayId : null,
  };
}

function zoomPercent(contents) {
  const level = Number(contents?.getZoomLevel?.());
  if (!Number.isFinite(level)) return 100;
  return Math.round(100 * (1.2 ** level));
}

export class TitlebarMenuController {
  constructor(options) {
    Object.assign(this, options);
    this.menuWindow = null;
    this.allowedGatewayIds = new Set();
    this.started = false;
    this.toggleListener = (event) => this.toggle(event.sender);
    this.dismissListener = (event) => {
      if (this.isMenuSender(event.sender)) this.closeMenu();
    };
    this.resizeListener = (event, height) => {
      if (this.isMenuSender(event.sender)) this.resizeMenu(height);
    };
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.appController.onSwitchSettled = () => {
      this.menuWindow?.webContents.send?.("desktop:menu-refresh");
    };
    this.ipcMain.on(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, this.toggleListener);
    this.ipcMain.on(IPC_CHANNELS.DISMISS_TITLEBAR_MENU, this.dismissListener);
    this.ipcMain.on(IPC_CHANNELS.RESIZE_TITLEBAR_MENU, this.resizeListener);
    this.ipcMain.handle(IPC_CHANNELS.GET_TITLEBAR_MENU_STATE, (event) => (
      this.getMenuState(event.sender)
    ));
    this.ipcMain.handle(
      IPC_CHANNELS.RUN_TITLEBAR_MENU_ACTION,
      (event, action, gatewayId) => this.runMenuAction(event.sender, action, gatewayId),
    );
  }

  isTitlebarSender(sender) {
    const parent = this.appController.consoleWindow;
    return Boolean(
      parent
      && !parent.isDestroyed?.()
      && sender === parent.webContents,
    );
  }

  isMenuSender(sender) {
    return Boolean(
      this.menuWindow
      && !this.menuWindow.isDestroyed?.()
      && sender === this.menuWindow.webContents,
    );
  }

  toggle(sender) {
    if (!this.isTitlebarSender(sender)) return;
    if (this.menuWindow && !this.menuWindow.isDestroyed?.()) {
      this.closeMenu();
      return;
    }

    const parent = this.appController.consoleWindow;
    let window;
    window = this.createMenuWindow({
      parent,
      onClosed: () => {
        if (this.menuWindow === window) {
          this.appController.cancelMenuTest?.();
          this.menuWindow = null;
          this.appController.setTitlebarMenuOpen?.(false);
        }
      },
    });
    this.allowedGatewayIds = new Set();
    this.menuWindow = window;
    this.appController.setTitlebarMenuOpen?.(true);
  }

  resizeMenu(rawHeight) {
    const window = this.menuWindow;
    const height = Math.round(Number(rawHeight));
    if (!window || window.isDestroyed?.() || !Number.isFinite(height)) return;
    const clampedHeight = Math.min(Math.max(height, 180), 560);
    const bounds = window.getBounds?.();
    if (!bounds || bounds.height === clampedHeight) return;
    window.setBounds?.({ ...bounds, height: clampedHeight });
  }

  async getMenuState(sender) {
    if (!this.isMenuSender(sender)) throw new Error("无权读取标题栏菜单状态。");
    const rawState = await this.appController.getGatewayMenuState();
    if (!this.isMenuSender(sender)) throw new Error("菜单已关闭。");
    const state = sanitizeGatewayState(rawState);
    this.gateways = state.gateways;
    const target = rawState.switchingTargetGateway;
    const failure = rawState.lastSwitchError;
    this.allowedGatewayIds = new Set(state.gateways.map((gateway) => gateway.id));
    const connectionPath = cleanText(rawState?.connectionPath, 16);
    const p2pFamily = cleanText(rawState?.p2pFamily, 8);
    return {
      ...state,
      switchingTargetGateway: target && { id: cleanText(target.id, 120), name: cleanText(target.name, 60) },
      lastSwitchError: failure && {
        targetId: cleanText(failure.targetId, 120), targetName: cleanText(failure.targetName, 60),
        message: cleanText(failure.message, 160),
      },
      appVersion: cleanText(rawState?.appVersion, 40),
      connectionStatus: cleanText(rawState?.connectionStatus, 24) || "idle",
      connectionLatencyMs:
        typeof rawState?.connectionLatencyMs === "number"
        && Number.isFinite(rawState.connectionLatencyMs)
          ? Math.max(0, Math.round(rawState.connectionLatencyMs))
          : null,
      connectionPath: CONNECTION_PATHS.has(connectionPath) ? connectionPath : "direct",
      p2pFamily: P2P_FAMILIES.has(p2pFamily) ? p2pFamily : null,
      p2pRttMs:
        typeof rawState?.p2pRttMs === "number"
        && Number.isFinite(rawState.p2pRttMs)
        && rawState.p2pRttMs >= 0
          ? Math.round(rawState.p2pRttMs)
          : null,
      connectionHost: cleanText(rawState?.connectionHost, 255),
      canRetryLan: Boolean(rawState?.canRetryLan),
      canRetryP2p: Boolean(rawState?.canRetryP2p),
      zoomPercent: zoomPercent(this.appController.commandWebContents()),
    };
  }

  async runMenuAction(sender, action, gatewayId) {
    if (!this.isMenuSender(sender)) throw new Error("无权执行标题栏菜单操作。");
    if (!MENU_ACTIONS.has(action)) throw new Error("不支持的标题栏菜单操作。");
    if (action === "activate" && !this.allowedGatewayIds.has(gatewayId)) {
      throw new Error("空间不存在或菜单状态已失效。");
    }

    if (action === "measure") return this.appController.measureMenuGateway();
    if (action === "activate") {
      const target = this.gateways.find((item) => item.id === gatewayId);
      this.closeMenu();
      return this.appController.activateGateway(gatewayId, target.name);
    }
    try {
      switch (action) {
        case "new":
          return await this.appController.openNewGateway();
        case "manage":
          return await this.appController.openConnectionSettings();
        case "retry-lan":
          return await this.appController.retryLan();
        case "retry-p2p":
          return await this.appController.retryP2p?.();
        case "reload":
          return this.appController.reload();
        case "forceReload":
          return this.appController.forceReload();
        case "checkUpdate":
          return this.updateController?.checkForUpdates({ manual: true });
        case "resetZoom":
          return this.appController.resetZoom();
        case "zoomIn":
          return this.appController.zoomIn();
        case "zoomOut":
          return this.appController.zoomOut();
        case "quit":
          return this.app.quit();
        default:
          return undefined;
      }
    } finally {
      if (this.isMenuSender(sender)) this.closeMenu();
    }
  }

  closeMenu() {
    this.appController.cancelMenuTest?.();
    const window = this.menuWindow;
    this.menuWindow = null;
    this.allowedGatewayIds = new Set();
    this.appController.setTitlebarMenuOpen?.(false);
    if (window && !window.isDestroyed?.()) window.destroy();
  }

  shutdown() {
    if (!this.started) return;
    this.closeMenu();
    this.ipcMain.removeListener(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, this.toggleListener);
    this.ipcMain.removeListener(IPC_CHANNELS.DISMISS_TITLEBAR_MENU, this.dismissListener);
    this.ipcMain.removeListener(IPC_CHANNELS.RESIZE_TITLEBAR_MENU, this.resizeListener);
    this.ipcMain.removeHandler(IPC_CHANNELS.GET_TITLEBAR_MENU_STATE);
    this.ipcMain.removeHandler(IPC_CHANNELS.RUN_TITLEBAR_MENU_ACTION);
    this.started = false;
  }
}
