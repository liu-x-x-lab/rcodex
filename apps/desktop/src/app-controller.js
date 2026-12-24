import { lanProbeOptions, probeProfile } from "./gateway-probe.js";
import { DesktopFileOpenError, fileOpenFailure } from "./desktop-file-open-policy.js";
import { desktopFileCapabilities } from "./desktop-file-opener.js";
import { GatewayLocalProxy } from "./gateway-local-proxy.js";
import { GatewayManagerController } from "./gateway-manager-controller.js";
import {
  activeGateway,
  connectionFields,
  gatewayNameFromOrigin,
  proxyId,
  MAX_MENU_GATEWAYS,
  recentGateways,
  setGatewayConsoleVersion,
} from "./gateway-profiles.js";
import {
  normalizeGatewayOrigin,
  gatewayConsoleUrl,
  gatewayStoragePartition,
  isUrlWithinGatewayScope,
  relayGatewayId,
} from "./gateway-url.js";
import { IPC_CHANNELS, IPC_EVENTS } from "./ipc-channels.js";
import { normalizeWindowState } from "./window-state.js";

const WINDOW_SAVE_DELAY_MS = 250;
const HEALTH_POLL_INTERVAL_MS = 15_000;
const ERROR_POLL_INTERVAL_MS = 5_000;
const BACKGROUND_LOW_POWER_DELAY_MS = 5 * 60_000;
const APP_CONTROLLER_IPC_CHANNELS = [
  IPC_CHANNELS.GET_GATEWAY_STATE,
  IPC_CHANNELS.GET_FILE_CAPABILITIES,
  IPC_CHANNELS.OPEN_REMOTE_OR_LOCAL_FILE,
  IPC_CHANNELS.GET_TITLEBAR_STATE,
  IPC_CHANNELS.SAVE_GATEWAY,
  IPC_CHANNELS.TEST_GATEWAY,
  IPC_CHANNELS.ACTIVATE_GATEWAY,
  IPC_CHANNELS.REMOVE_GATEWAY,
  IPC_CHANNELS.CLOSE_SPACE_MODAL,
];

function errorMessage(error, fallback) {
  return String(error?.message || fallback);
}

function actionError(code, message) {
  return { ok: false, error: { code, message } };
}

export function deriveP2pPresentation(activeOrigin, connectionStatus, snapshot = null) {
  const relayId = relayGatewayId(activeOrigin);
  if (!relayId) {
    return {
      connectionPath: "direct",
      p2pFamily: null,
      p2pRttMs: null,
      canRetryP2p: false,
    };
  }
  const p2pFamily = snapshot?.peerFamily === "ipv6" || snapshot?.peerFamily === "ipv4"
    ? snapshot.peerFamily
    : null;
  const p2pRttMs = typeof snapshot?.rttMs === "number"
    && Number.isFinite(snapshot.rttMs)
    && snapshot.rttMs >= 0
    ? Math.round(snapshot.rttMs)
    : null;
  const p2pState = String(snapshot?.state || "disconnected");
  let connectionPath = "relay";
  if (p2pState === "connected" && connectionStatus === "connected") {
    connectionPath = "p2p";
  } else if (
    (p2pState === "connecting" || p2pState === "reconnecting")
    && (connectionStatus === "connected" || connectionStatus === "connecting")
  ) {
    connectionPath = "punching";
  }
  return {
    connectionPath,
    p2pFamily,
    p2pRttMs,
    canRetryP2p: Boolean(snapshot?.hasAuthToken && p2pState !== "connected"),
  };
}

export class AppController {
  constructor(options) {
    Object.assign(this, options);
    this.consoleWindow = null;
    this.consoleFocusImmediate = null;
    this.spaceModalView = null;
    this.spaceModalDismissible = false;
    this.mode = "idle";
    this.activeOrigin = "";
    this.activeProxyOrigin = "";
    this.p2pSnapshots = new Map();
    this.gatewayLocalProxy = options.gatewayLocalProxy || null;
    this.createGatewayLocalProxy = options.createGatewayLocalProxy
      || ((proxyOptions) => new GatewayLocalProxy(proxyOptions));
    this.gatewayLocalProxyStartPromise = null;
    this.saveTimer = null;
    this.saveChain = Promise.resolve();
    this.ipcRegistered = false;
    this.securedConsolePartitions = new Set();
    this.recoveringConsole = false;
    this.recoveringSpaceModal = false;
    this.profileActionPending = false;
    this.pendingWindowSave = false;
    this.navigationSequence = 0;
    this.uninstallConsoleContextMenu = null;
    this.connecting = false;
    this.lastLoadError = false;
    this.stopped = false;
    this.connectionLatencyMs = null;
    this.healthPollTimer = null;
    this.healthCheckInFlight = false;
    this.lastHealthCheckAt = 0;
    this.healthPollIntervalMs = options.healthPollIntervalMs ?? HEALTH_POLL_INTERVAL_MS;
    this.errorPollIntervalMs = options.errorPollIntervalMs ?? ERROR_POLL_INTERVAL_MS;
    this.healthPollEnabled = options.healthPollEnabled !== false;
    this.backgroundLowPowerTimer = null;
    this.lowPowerModeActive = false;
    this.backgroundLowPowerDelayMs = options.backgroundLowPowerDelayMs ?? BACKGROUND_LOW_POWER_DELAY_MS;
    this.titlebarMenuOpen = false;
    this.switchingTargetGateway = null;
    this.lastSwitchError = null;
    this.titlebarRevision = 0;

    this.gatewayManager = new GatewayManagerController({
      appVersion: this.appVersion,
      configStore: this.configStore,
      probe: (origin, options) => this.probeOrigin(origin, options),
      onProbed: (probeResult) => this.recordProbeLatency(probeResult),
      shouldForceReactivate: () => this.lastLoadError || !this.canCloseSpaceModal(),
      onActivated: (profile, previous, probeResult) => (
        this.handleGatewayActivated(profile, previous, probeResult)
      ),
      onRemoved: (profile, nextActive) => this.handleGatewayRemoved(profile, nextActive),
    });
  }

  get currentWindow() {
    return this.consoleWindow;
  }

  effectiveConsoleOrigin() {
    return this.activeProxyOrigin || this.activeOrigin || "";
  }

  testGateway(value) {
    const key = value && JSON.stringify([value.origin, value.lanOrigin]);
    if (key && this.speedKey === key && this.speedTest && !this.speedTest.signal.aborted) {
      return this.speedPromise;
    }
    this.speedKey = key;
    this.speedPromise = this.measureGateway(value);
    return this.speedPromise;
  }

  async measureGateway(value) {
    this.speedTest?.abort();
    if (!value) return null;
    const task = this.speedTest = new AbortController();
    try {
      return await this.measureRoutes(value, task.signal);
    } finally {
      if (this.speedTest === task) this.speedTest = null;
    }
  }

  async measureRoutes(value, signal) {
    try {
      const origin = normalizeGatewayOrigin(value.origin);
      const { lanOrigin } = connectionFields(value);
      const measure = async (address, lan) => {
        try {
          const result = await this.probe(address, lan
            ? lanProbeOptions(origin, signal) : { signal });
          return result.latencyMs;
        } catch {
          return null;
        }
      };
      const [primary, lan] = await Promise.all([measure(origin, false), lanOrigin && measure(lanOrigin, true)]);
      return signal.aborted ? null : { primary, lan };
    } catch (error) {
      return { error: error.message };
    }
  }

  async measureMenuGateway() {
    if (this.switchTask || this.profileActionPending || this.menuTest) return null;
    this.healthTask?.abort();
    const task = this.menuTest = new AbortController();
    try {
      const profile = activeGateway(await this.configStore.load());
      if (!profile || task.signal.aborted) return null;
      const routes = await this.measureRoutes(profile, task.signal);
      if (task.signal.aborted || !routes) return null;
      const relay = Boolean(relayGatewayId(profile.origin));
      const snapshot = relay && this.getActiveP2pSnapshot(profile.origin);
      // 直连 RTT 来自隧道实时回声，主地址探测绕过本地代理，避免重复计算同一路径。
      const p2p = snapshot?.state === "connected" ? snapshot.rttMs : null;
      const current = this.viaLan ? routes.lan : routes.primary;
      this.connectionLatencyMs = Number.isFinite(current) ? current : null;
      await this.pushTitlebarState();
      return task.signal.aborted ? null : {
        ...routes, relay, p2p, hasLan: Boolean(profile.lanOrigin),
        preferLan: profile.connectionMode !== "primary_only",
      };
    } finally {
      if (this.menuTest === task) this.menuTest = null;
    }
  }

  cancelMenuTest() {
    this.menuTest?.abort();
    this.menuTest = null;
  }

  retryLan() {
    if (this.lanRetry) return this.lanRetry;
    const profile = this.routeProfile;
    if (!profile?.lanOrigin || profile.connectionMode !== "auto" || this.viaLan
        || this.profileActionPending || !this.activeProxyOrigin) return Promise.resolve({ ok: false });
    this.healthTask?.abort();
    const task = this.retryTask = new AbortController();
    this.lanRetry = this.probe(profile.lanOrigin, lanProbeOptions(profile.origin, task.signal))
      .then(async (result) => {
        if (task.signal.aborted || profile !== this.routeProfile) return { ok: false };
        this.gatewayLocalProxy.registerProfile(profile, true);
        this.viaLan = true;
        this.lastLoadError = false;
        this.recordProbeLatency(result);
        await this.pushTitlebarState();
        return { ok: true };
      }, () => ({ ok: false }))
      .finally(() => { this.lanRetry = null; });
    return this.lanRetry;
  }

  probeOrigin(origin, options = {}) {
    const relayId = relayGatewayId(origin);
    if (!this.viaLan && relayId && relayId === relayGatewayId(this.activeOrigin) && this.activeProxyOrigin) {
      return this.probe(origin, { ...options, targetOrigin: this.activeProxyOrigin });
    }
    return this.probe(origin, options);
  }

  async ensureGatewayLocalProxy() {
    if (!this.gatewayLocalProxy) {
      this.gatewayLocalProxy = this.createGatewayLocalProxy({
        onStateChange: (gatewayId, snapshot) => this.handleP2pStateChange(gatewayId, snapshot),
      });
    }
    if (!this.gatewayLocalProxyStartPromise) {
      this.gatewayLocalProxyStartPromise = Promise.resolve(this.gatewayLocalProxy.start())
        .catch((error) => {
          this.gatewayLocalProxyStartPromise = null;
          throw error;
        });
    }
    await this.gatewayLocalProxyStartPromise;
    return this.gatewayLocalProxy;
  }

  async resolveConsoleOrigin(origin) {
    if (this.routeProfile?.origin === origin && this.routeProfile.lanOrigin) {
      const proxy = await this.ensureGatewayLocalProxy();
      return proxy.registerProfile(this.routeProfile, this.viaLan);
    }
    const relayId = relayGatewayId(origin);
    if (!relayId) return "";
    const proxy = await this.ensureGatewayLocalProxy();
    return String(proxy.registerRelayGateway(origin) || "");
  }

  async disconnectRelayGateway(origin, reason) {
    const relayId = relayGatewayId(origin);
    if (!relayId) return;
    this.p2pSnapshots.delete(relayId);
    if (!this.gatewayLocalProxy) return;
    try {
      await this.gatewayLocalProxy.disconnectGateway?.(relayId, reason);
    } catch {
      // 断开旧 P2P 隧道失败不应阻塞空间切换或移除流程。
    }
  }

  getActiveP2pSnapshot(origin = this.activeOrigin) {
    const relayId = relayGatewayId(origin);
    if (!relayId) return null;
    return this.gatewayLocalProxy?.getSnapshot?.(relayId)
      || this.p2pSnapshots.get(relayId)
      || null;
  }

  handleP2pStateChange(gatewayId, snapshot) {
    if (this.stopped || !gatewayId) return;
    if (snapshot) {
      this.p2pSnapshots.set(gatewayId, snapshot);
    } else {
      this.p2pSnapshots.delete(gatewayId);
    }
    if (gatewayId === relayGatewayId(this.activeOrigin)) {
      void this.pushTitlebarState();
    }
  }

  async retryP2p() {
    const relayId = relayGatewayId(this.activeOrigin);
    if (!relayId || !this.gatewayLocalProxy) return { ok: false };
    await this.gatewayLocalProxy.reconnectP2p(relayId);
    await this.pushTitlebarState();
    return { ok: true };
  }

  async start() {
    this.registerIpcHandlers();
    this.installDynamicSessionSecurity();
    const config = await this.configStore.load();
    await this.ensureMainWindow(config.window);
    const gateway = activeGateway(config);
    if (!gateway) {
      await this.showSpaceModal({ beginNew: true, dismissible: false });
      return;
    }

    this.activeOrigin = gateway.origin;
    this.connecting = true;
    this.lastLoadError = false;
    this.connectionLatencyMs = null;
    void this.pushTitlebarState(config);
    try {
      const probeResult = await probeProfile(gateway, this.gatewayManager.probe);
      this.recordProbeLatency(probeResult);
      await this.showConsole(gateway.origin, {
        profile: gateway, viaLan: Boolean(probeResult.viaLan),
        gatewayId: gateway.id,
        storedConsoleVersion: gateway.consoleVersion,
        detectedConsoleVersion: probeResult.gatewayVersion,
      });
    } catch (error) {
      this.connecting = false;
      this.lastLoadError = true;
      this.connectionLatencyMs = null;
      await this.showSpaceModal({
        initialError: errorMessage(error, "无法连接 Gateway。"),
        dismissible: false,
      });
      await this.pushTitlebarState(config);
    }
    this.scheduleHealthPoll();
  }

  installDynamicSessionSecurity(explicitPartition) {
    const partition = explicitPartition || (this.activeOrigin
      ? gatewayStoragePartition(this.activeOrigin)
      : "persist:rcodex-console");
    if (this.securedConsolePartitions.has(partition)) return;
    this.activeConsolePartition = partition;
    this.installConsoleSessionSecurity(this.getConsoleSession(partition), {
      getGatewayOrigin: () => this.effectiveConsoleOrigin(),
    });
    this.securedConsolePartitions.add(partition);
  }

  registerIpcHandlers() {
    if (this.ipcRegistered) return;
    this.ipcRegistered = true;
    const fromModal = (handler) => (event, ...args) => {
      const sender = this.spaceModalView?.webContents;
      if (!sender || sender.isDestroyed?.() || sender !== event?.sender) {
        return actionError("invalid_sender", "无权操作空间。");
      }
      return handler(...args);
    };
    this.ipcMain.handle(IPC_CHANNELS.GET_GATEWAY_STATE, fromModal(async () => {
      const state = await this.gatewayManager.getState();
      const connectionStatus = this.getConnectionStatus(state);
      return {
        ...state,
        dismissible: this.canCloseSpaceModal(),
        connectionStatus,
        connectionLatencyMs: connectionStatus === "connected" ? this.connectionLatencyMs : null,
      };
    }));
    this.ipcMain.handle(IPC_CHANNELS.GET_TITLEBAR_STATE, () => this.getTitlebarState());
    this.ipcMain.handle(IPC_CHANNELS.TEST_GATEWAY, (event, value) => {
      if (!this.spaceModalView || event.sender !== this.spaceModalView.webContents) return null;
      return this.testGateway(value);
    });
    this.ipcMain.handle(IPC_CHANNELS.SAVE_GATEWAY, fromModal((value) => (
      this.runGatewayAction(() => this.gatewayManager.saveGateway(value), {
        connectingOnStart: !this.canCloseSpaceModal() || value?.id === this.activeGatewayIdCached,
      })
    )));
    this.ipcMain.handle(IPC_CHANNELS.ACTIVATE_GATEWAY, fromModal((id) => this.activateGateway(id)));
    this.ipcMain.handle(IPC_CHANNELS.REMOVE_GATEWAY, fromModal((id) => (
      this.runGatewayAction(() => this.gatewayManager.removeGateway(id))
    )));
    this.ipcMain.handle(IPC_CHANNELS.CLOSE_SPACE_MODAL, (event) => (
      this.closeSpaceModal(event.sender)
    ));
    this.ipcMain.handle(IPC_CHANNELS.GET_FILE_CAPABILITIES, (event) => (
      desktopFileCapabilities(this.consoleFileContext(event) && this.desktopFileOpener?.shell)
    ));
    this.ipcMain.handle(IPC_CHANNELS.OPEN_REMOTE_OR_LOCAL_FILE, (event, request, token) => (
      this.desktopFileOpener?.openRemoteOrLocalFile(request, token, this.consoleFileContext(event))
        ?? fileOpenFailure(new DesktopFileOpenError("unavailable"))
    ));
  }

  consoleFileContext(event) {
    const contents = this.consoleContents();
    const frame = event.senderFrame;
    const origin = this.activeOrigin;
    const proxyOrigin = this.activeProxyOrigin;
    const base = proxyOrigin || origin;
    const sequence = this.navigationSequence;
    if (!base || !frame || !contents || event.sender !== contents) return null;
    const consolePath = new URL(gatewayConsoleUrl(base)).pathname;
    const isCurrent = () => {
      if (this.stopped || contents.isDestroyed() || contents !== this.consoleContents()
          || frame !== contents.mainFrame || sequence !== this.navigationSequence
          || origin !== this.activeOrigin || proxyOrigin !== this.activeProxyOrigin
          || !isUrlWithinGatewayScope(frame.url, base)) return false;
      const pathname = new URL(frame.url).pathname;
      return [consolePath, `${consolePath}-v2`].some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
    };
    if (!isCurrent()) return null;
    return {
      origin,
      proxyOrigin,
      isCurrent,
      fetch: (url, options) => contents.session.fetch(url, options),
      getActiveGateway: async () => activeGateway(await this.configStore.load()),
    };
  }

  getConnectionStatus(config = null) {
    const active = config
      ? (config.gateways || []).find((item) => item.id === config.activeGatewayId) || null
      : null;
    if (config && !active) return "idle";
    if (!config && !this.activeOrigin) return "idle";
    if (this.switchTask || this.connecting) return "connecting";
    if (this.lastLoadError || !this.canCloseSpaceModal()) return "error";
    return "connected";
  }

  recordProbeLatency(probeResult) {
    const raw = probeResult?.latencyMs;
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
      this.connectionLatencyMs = Math.round(raw);
    }
    this.lastHealthCheckAt = Date.now();
  }

  getConnectionLatencyMs(config = null) {
    return this.getConnectionStatus(config) === "connected" ? this.connectionLatencyMs : null;
  }

  async getTitlebarState(preloadedConfig = null) {
    const config = preloadedConfig || await this.configStore.load();
    const active = activeGateway(config);
    this.activeGatewayIdCached = active?.id || null;
    const connectionStatus = this.getConnectionStatus(config);
    const p2p = deriveP2pPresentation(
      active?.origin || "",
      connectionStatus,
      this.getActiveP2pSnapshot(active?.origin || ""),
    );
    return {
      activeGateway: active
        ? { id: active.id, name: active.name, origin: active.origin }
        : null,
      connectionStatus,
      connectionLatencyMs: connectionStatus === "connected" ? this.connectionLatencyMs : null,
      switchingTargetGateway: this.switchingTargetGateway,
      lastSwitchError: this.lastSwitchError,
      ...p2p,
      ...(active?.lanOrigin && this.viaLan
        ? { connectionPath: "lan", canRetryP2p: false } : {}),
      menuOpen: Boolean(this.titlebarMenuOpen),
    };
  }

  async pushTitlebarState(preloadedConfig = null) {
    const window = this.consoleWindow;
    if (!window || window.isDestroyed?.() || !window.webContents || window.webContents.isDestroyed?.()) {
      return;
    }
    try {
      const revision = ++this.titlebarRevision;
      const payload = await this.getTitlebarState(preloadedConfig);
      if (revision !== this.titlebarRevision) return;
      window.webContents.send?.(IPC_EVENTS.TITLEBAR_STATE_CHANGED, payload);
    } catch {
      // 标题栏状态推送失败不影响主流程。
    }
  }

  setTitlebarMenuOpen(open) {
    const next = Boolean(open);
    if (this.titlebarMenuOpen === next) return;
    this.titlebarMenuOpen = next;
    if (!next) this.scheduleConsoleFocus();
    void this.pushTitlebarState();
  }

  async runGatewayAction(action, options = {}) {
    if (this.profileActionPending || (this.switchTask && !options.switching)) {
      return actionError("busy", "空间操作进行中，请稍后重试。");
    }
    const flushed = this.flushWindowState();
    this.profileActionPending = true;
    this.cancelProbes();
    const wasConnecting = this.connecting;
    if (options.connectingOnStart) {
      this.connecting = true;
      void this.pushTitlebarState();
    }
    try {
      await flushed;
      const result = await action();
      if (result?.ok) {
        this.connecting = false;
        this.lastLoadError = false;
        this.lastSwitchError = null;
        await this.onGatewayStateChanged?.();
        await this.pushTitlebarState(result);
        this.scheduleHealthPoll();
        const connectionStatus = this.getConnectionStatus(result);
        return {
          ...result,
          dismissible: this.canCloseSpaceModal(),
          connectionStatus,
          connectionLatencyMs: connectionStatus === "connected" ? this.connectionLatencyMs : null,
        };
      }
      if (options.connectingOnStart) {
        this.connecting = wasConnecting;
        void this.pushTitlebarState();
      }
      return result;
    } finally {
      this.connecting = false;
      this.profileActionPending = false;
      if (this.pendingWindowSave) {
        this.pendingWindowSave = false;
        this.scheduleWindowStateSave(this.consoleWindow);
      }
    }
  }

  async ensureMainWindow(rawWindowState) {
    if (this.consoleWindow && !this.consoleWindow.isDestroyed?.()) return this.consoleWindow;
    const config = rawWindowState
      ? { window: rawWindowState }
      : await this.configStore.load();
    const windowState = normalizeWindowState(config.window, this.displays());
    let window;
    window = this.createConsoleWindow({
      windowState,
      onClosed: () => this.clearMainWindow(window),
      onShellRendererGone: (details) => this.handleShellRendererGone(window, details),
    });
    this.consoleWindow = window;
    this.installWindowStateTracking(window);
    this.installHealthVisibilityTracking(window);
    this.updateMode();
    await (window.shellLoadPromise || window.loadPromise);
    return window;
  }

  async showSpaceModal(options = {}) {
    const window = await this.ensureMainWindow();
    const dismissible = options.dismissible ?? this.canCloseSpaceModal();
    if (options.initialError) this.gatewayManager.initialError = options.initialError;
    this.spaceModalDismissible = Boolean(dismissible && this.consoleContents());

    let view = this.spaceModalView;
    if (!view || view.webContents?.isDestroyed?.()) {
      view = this.createSpaceModalView({
        parentWindow: window,
        onRendererGone: (details) => this.handleSpaceModalRendererGone(view, details),
      });
      this.spaceModalView = view;
      window.spaceModalView = view;
    } else if (options.initialError || options.dismissible !== undefined) {
      view.webContents.reload?.();
    }
    this.updateMode();
    this.focusWindow(window);
    await view.loadPromise;
    if (options.beginNew && !view.webContents?.isDestroyed?.()) {
      view.webContents.send(IPC_EVENTS.BEGIN_NEW_GATEWAY);
    }
    return view;
  }

  canCloseSpaceModal() {
    const contents = this.consoleContents();
    return Boolean(contents && !contents.isDestroyed?.());
  }

  closeSpaceModal(sender) {
    const contents = this.spaceModalView?.webContents;
    if (!contents || sender !== contents) {
      return actionError("invalid_sender", "无法关闭空间管理。");
    }
    if (!this.canCloseSpaceModal()) {
      return actionError("space_required", "请先添加可用空间。");
    }
    this.destroySpaceModal();
    return { ok: true };
  }

  destroySpaceModal() {
    this.speedTest?.abort();
    const view = this.spaceModalView;
    this.spaceModalView = null;
    this.spaceModalDismissible = false;
    if (view) {
      this.destroySpaceModalView(this.consoleWindow, view);
      this.scheduleConsoleFocus();
    }
    this.updateMode();
  }

  refreshSpaceModal() {
    const contents = this.spaceModalView?.webContents;
    if (contents && !contents.isDestroyed?.()) contents.reload?.();
  }

  async showConsole(origin, options = {}) {
    const previous = this.routeProfile;
    const previousLan = this.viaLan;
    const profile = options.profile || (previous?.origin === origin ? previous : { origin });
    this.routeProfile = profile;
    this.viaLan = options.viaLan ?? (profile === previous && previousLan);
    try {
      const window = await this.mountConsole(origin, options);
      if (previous?.lanOrigin && !relayGatewayId(previous.origin) && proxyId(previous) !== proxyId(profile)) {
        await this.gatewayLocalProxy?.disconnectGateway(proxyId(previous));
      }
      return window;
    } catch (error) {
      this.routeProfile = previous;
      this.viaLan = previousLan;
      if (profile.lanOrigin && !relayGatewayId(origin) && (!previous || proxyId(previous) !== proxyId(profile))) {
        await this.gatewayLocalProxy?.disconnectGateway(proxyId(profile));
      }
      if (previous?.lanOrigin) this.gatewayLocalProxy?.registerProfile(previous, previousLan);
      else if (previous && relayGatewayId(previous.origin)) this.gatewayLocalProxy?.registerRelayGateway(previous.origin);
      throw error;
    }
  }

  async mountConsole(origin, options) {
    const window = await this.ensureMainWindow(options.windowState);
    const nextProxyOrigin = await this.resolveConsoleOrigin(origin);
    const consoleLoadOrigin = nextProxyOrigin || origin;
    // 普通主地址使用独立命名空间，避免与同前缀的中继共享凭据。
    const partition = nextProxyOrigin && !relayGatewayId(origin)
      ? `persist:rcodex-console-direct-${proxyId(this.routeProfile)}`
      : gatewayStoragePartition(origin);
    const cacheInvalidated = await this.prepareConsoleCache(partition, options);
    if (this.consoleContents(window)) {
      if (partition !== this.activeConsolePartition) {
        // 分区不同（如直连↔Relay 或不同 Relay Gateway），必须销毁旧 View 重建。
        this.detachCurrentConsoleView(window);
      } else {
        await this.navigateConsole(origin, {
          ...options,
          forceReload: cacheInvalidated,
          proxyOrigin: nextProxyOrigin,
        });
        if (options.closeModal !== false) this.destroySpaceModal();
        return window;
      }
    }

    const previousOrigin = this.activeOrigin;
    const previousProxyOrigin = this.activeProxyOrigin;
    this.activeOrigin = origin;
    this.activeProxyOrigin = nextProxyOrigin;
    this.activeConsolePartition = partition;
    // 每个 Relay Gateway 使用独立持久化分区。首次挂载前必须通过统一
    // Session 入口安装权限和下载处理器，不能只保护默认直连分区。
    this.installDynamicSessionSecurity(partition);
    let view;
    view = this.attachConsoleView(window, {
      gatewayOrigin: consoleLoadOrigin,
      partition,
      onLoadFailure: (details) => this.handleConsoleLoadFailure(window, view, details),
      onLoadSuccess: (details) => this.handleConsoleLoadSuccess(window, view, details),
      onRendererGone: (details) => this.handleConsoleRendererGone(window, view, details),
    });
    this.installConsoleIntegrations(window);
    this.updateMode();
    try {
      await (view.loadPromise || window.consoleLoadPromise || window.loadPromise);
      await this.completeConsoleLoad(options);
      if (
        previousOrigin
        && relayGatewayId(previousOrigin)
        && relayGatewayId(previousOrigin) !== relayGatewayId(origin)
      ) {
        await this.disconnectRelayGateway(previousOrigin, "gateway-switched");
      }
      this.connecting = false;
      this.lastLoadError = false;
      if (options.closeModal !== false) this.destroySpaceModal();
      void this.pushTitlebarState();
      this.focusWindow(window);
      return window;
    } catch (error) {
      this.detachCurrentConsoleView(window);
      this.activeOrigin = previousOrigin;
      this.activeProxyOrigin = previousProxyOrigin;
      if (
        relayGatewayId(origin)
        && relayGatewayId(origin) !== relayGatewayId(previousOrigin)
      ) {
        await this.disconnectRelayGateway(origin, "gateway-load-failed");
      }
      this.connecting = false;
      this.lastLoadError = true;
      if (!this.switchTask) await this.showSpaceModal({
        initialError: errorMessage(error, "无法加载 Gateway Console，请检查地址和网络。"),
        dismissible: false,
      });
      void this.pushTitlebarState();
      throw error;
    }
  }

  async prepareConsoleCache(partition, options = {}) {
    const detectedVersion = String(options.detectedConsoleVersion || "");
    if (!detectedVersion || detectedVersion === String(options.storedConsoleVersion || "")) {
      return false;
    }
    const consoleSession = this.getConsoleSession(partition);
    // 只清 HTTP Cache，保留 Cookie、LocalStorage 和登录态。
    await consoleSession.clearCache();
    return true;
  }

  async completeConsoleLoad(options = {}) {
    if (!options.detectedConsoleVersion) return;
    const contents = this.consoleContents();
    await this.waitForConsoleReady(contents);
    await this.rememberConsoleVersion(
      options.gatewayId,
      options.detectedConsoleVersion,
    );
  }

  async rememberConsoleVersion(gatewayId, detectedVersion) {
    if (!gatewayId || !detectedVersion) return;
    try {
      const config = await this.configStore.load();
      const gateway = config.gateways.find((item) => item.id === gatewayId);
      if (!gateway || gateway.consoleVersion === detectedVersion) return;
      await this.configStore.save(setGatewayConsoleVersion(
        config,
        gatewayId,
        detectedVersion,
      ));
    } catch (error) {
      // 版本记录失败不应让已经可用的 Console 退出；下次启动会再次刷新缓存。
      console.warn("[desktop] Console 缓存版本保存失败:", error);
    }
  }

  installConsoleIntegrations(window) {
    const contents = this.consoleContents(window);
    this.installWebContentsSecurity(contents, {
      getGatewayOrigin: () => this.effectiveConsoleOrigin(),
      getRelayOrigin: () => (relayGatewayId(this.activeOrigin) ? this.activeOrigin : ""),
      openExternal: this.openExternal,
    });
    this.uninstallConsoleContextMenu?.();
    this.uninstallConsoleContextMenu = this.installContextMenu?.(contents) || null;
  }

  detachCurrentConsoleView(window = this.consoleWindow) {
    this.uninstallConsoleContextMenu?.();
    this.uninstallConsoleContextMenu = null;
    if (window) this.detachConsoleView(window);
    this.updateMode();
  }

  async navigateConsole(origin, options = {}) {
    const window = this.consoleWindow;
    if (!window || window.isDestroyed?.() || !this.consoleContents(window)) {
      return this.showConsole(origin);
    }
    const nextProxyOrigin = options.proxyOrigin !== undefined
      ? options.proxyOrigin
      : await this.resolveConsoleOrigin(origin);
    const consoleLoadOrigin = nextProxyOrigin || origin;
    const contents = this.consoleContents(window);
    if (
      !options.forceReload
      && !this.lastLoadError
      && origin === this.activeOrigin
      && contents.getURL?.().startsWith(consoleLoadOrigin)
    ) {
      this.focusWindow(window);
      return window;
    }

    const previousOrigin = this.activeOrigin;
    const previousProxyOrigin = this.activeProxyOrigin;
    const sequence = ++this.navigationSequence;
    this.activeOrigin = origin;
    this.activeProxyOrigin = nextProxyOrigin;
    const loadPromise = this.loadConsoleURL(window, gatewayConsoleUrl(consoleLoadOrigin));
    window.consoleLoadPromise = loadPromise;
    window.loadPromise = loadPromise;
    try {
      await loadPromise;
      await this.completeConsoleLoad(options);
      if (sequence === this.navigationSequence) {
        if (
          previousOrigin
          && relayGatewayId(previousOrigin)
          && relayGatewayId(previousOrigin) !== relayGatewayId(origin)
        ) {
          await this.disconnectRelayGateway(previousOrigin, "gateway-switched");
        }
        this.connecting = false;
        this.lastLoadError = false;
        this.focusWindow(window);
        this.updateMode();
        void this.pushTitlebarState();
      }
      return window;
    } catch (error) {
      if (sequence !== this.navigationSequence) throw error;
      this.activeOrigin = previousOrigin;
      this.activeProxyOrigin = previousProxyOrigin;
      if (
        relayGatewayId(origin)
        && relayGatewayId(origin) !== relayGatewayId(previousOrigin)
      ) {
        await this.disconnectRelayGateway(origin, "gateway-load-failed");
      }
      this.connecting = false;
      let recovered = false;
      if (previousOrigin) {
        try {
          const recovery = this.loadConsoleURL(
            window,
            gatewayConsoleUrl(previousProxyOrigin || previousOrigin),
          );
          window.consoleLoadPromise = recovery;
          window.loadPromise = recovery;
          await recovery;
          recovered = true;
        } catch {
          this.detachCurrentConsoleView(window);
        }
      }
      this.lastLoadError = !recovered;
      if (!this.switchTask) await this.showSpaceModal({
        initialError: "无法加载 Gateway Console，请检查地址和网络。",
        dismissible: recovered,
      });
      void this.pushTitlebarState();
      throw error;
    }
  }

  async handleGatewayActivated(profile, previous, probeResult = {}) {
    const previousOrigin = previous?.origin || this.activeOrigin;
    const previousLatency = this.connectionLatencyMs;
    const previousLan = this.viaLan;
    const restore = this.switchTask && previous && this.canCloseSpaceModal();
    this.recordProbeLatency(probeResult);
    try {
      await this.showConsole(profile.origin, {
        profile, viaLan: Boolean(probeResult.viaLan),
        gatewayId: profile.id,
        storedConsoleVersion: profile.consoleVersion,
        detectedConsoleVersion: probeResult.gatewayVersion,
      });
    } catch (error) {
      this.activeOrigin = previousOrigin;
      this.connectionLatencyMs = previousLatency;
      // 跨存储分区时旧视图已释放，需按原配置重新挂载。
      if (restore && !this.canCloseSpaceModal()) {
        await this.showConsole(previous.origin, { profile: previous, viaLan: previousLan, gatewayId: previous.id });
      }
      throw error;
    }
  }

  async handleGatewayRemoved(profile, nextActive) {
    if (profile.lanOrigin && !relayGatewayId(profile.origin)) {
      const id = proxyId(profile);
      await this.gatewayLocalProxy?.disconnectGateway(id);
      const partition = this.getConsoleSession(`persist:rcodex-console-direct-${id}`);
      await partition.clearStorageData({ storages: ["cookies", "localstorage"] });
    }
    if (this.routeProfile?.origin === profile.origin) this.routeProfile = null;
    await this.disconnectRelayGateway(profile.origin, "gateway-removed");
    const removedPartition = gatewayStoragePartition(profile.origin);
    await this.clearConsoleOriginStorage(this.getConsoleSession(removedPartition), profile.origin);
    if (profile.origin !== this.activeOrigin) {
      this.refreshSpaceModal();
      return;
    }
    if (!nextActive) {
      this.activeOrigin = "";
      this.activeProxyOrigin = "";
      this.lastLoadError = false;
      this.connectionLatencyMs = null;
      this.clearHealthPollTimer();
      this.detachCurrentConsoleView();
      await this.showSpaceModal({ beginNew: true, dismissible: false });
      void this.pushTitlebarState();
      return;
    }

    try {
      this.connecting = true;
      const probeResult = await probeProfile(nextActive, this.gatewayManager.probe);
      this.recordProbeLatency(probeResult);
      await this.showConsole(nextActive.origin, {
        profile: nextActive, viaLan: Boolean(probeResult.viaLan),
        gatewayId: nextActive.id,
        storedConsoleVersion: nextActive.consoleVersion,
        detectedConsoleVersion: probeResult.gatewayVersion,
      });
    } catch (error) {
      this.connecting = false;
      this.lastLoadError = true;
      this.connectionLatencyMs = null;
      this.activeOrigin = nextActive.origin;
      this.activeProxyOrigin = "";
      this.detachCurrentConsoleView();
      await this.showSpaceModal({
        initialError: errorMessage(error, "无法连接下一个 Gateway。"),
        dismissible: false,
      });
      void this.pushTitlebarState();
    }
    this.scheduleHealthPoll();
  }

  openConnectionSettings() {
    return this.showSpaceModal();
  }

  openNewGateway() {
    return this.showSpaceModal({ beginNew: true });
  }

  async getGatewayMenuState() {
    const config = await this.configStore.load();
    const active = activeGateway(config);
    const recent = recentGateways(config, MAX_MENU_GATEWAYS);
    // 管理页也能切换非最近空间，确保失败后可在菜单内重试。
    const targetId = this.switchingTargetGateway?.id || this.lastSwitchError?.targetId;
    const target = config.gateways.find((item) => item.id === targetId);
    const byId = new Map([active, target, ...recent].filter(Boolean).map((item) => [item.id, item]));
    const gateways = [...byId.values()].slice(0, MAX_MENU_GATEWAYS);
    const connectionStatus = this.getConnectionStatus(config);
    const p2p = deriveP2pPresentation(
      active?.origin || "",
      connectionStatus,
      this.getActiveP2pSnapshot(active?.origin || ""),
    );
    return {
      appVersion: this.appVersion,
      connectionStatus,
      connectionLatencyMs: connectionStatus === "connected" ? this.connectionLatencyMs : null,
      switchingTargetGateway: this.switchingTargetGateway,
      lastSwitchError: this.lastSwitchError,
      ...p2p,
      ...(active?.lanOrigin && this.viaLan
        ? { connectionPath: "lan", canRetryP2p: false } : {}),
      connectionHost: active ? gatewayNameFromOrigin((this.viaLan && active.lanOrigin) || active.origin) : "",
      canRetryLan: Boolean(active?.lanOrigin && active.connectionMode === "auto" && !this.viaLan),
      gateways: gateways.map((item) => ({ ...item })),
      activeGatewayId: config.activeGatewayId,
    };
  }

  async activateGateway(id, knownName) {
    // 管理页打开时由表单先处理未保存的编辑，再经受限 IPC 回到此处。
    if (knownName && this.spaceModalView && !this.switchTask) {
      this.spaceModalView.webContents.send(IPC_EVENTS.BEGIN_NEW_GATEWAY, id);
      return;
    }
    if (this.profileActionPending && !this.switchTask) {
      return actionError("busy", "空间操作进行中，请稍后重试。");
    }
    this.switchTask?.abort();
    this.cancelProbes();
    const task = this.switchTask = new AbortController();
    this.lastSwitchError = null;
    this.switchingTargetGateway = { id, name: knownName || "目标空间" };
    if (knownName) void this.pushTitlebarState();
    let result;
    try {
      // 只串行化落盘与导航。旧探测即使忽略 abort，也无法覆盖新选择。
      await this.switchCommit?.catch(() => {});
      task.signal.throwIfAborted();
      const config = await this.configStore.load();
      task.signal.throwIfAborted();
      const target = config.gateways.find((item) => item.id === id);
      if (!target) throw new Error("空间不存在。");
      this.switchingTargetGateway = { id, name: target.name };
      void this.pushTitlebarState(config);
      const probe = await probeProfile(target, this.gatewayManager.probe, task.signal);
      task.signal.throwIfAborted();
      this.switchCommit = this.runGatewayAction(() => this.gatewayManager.activateGateway(id, {
        target, result: probe, signal: task.signal,
      }), { switching: true });
      result = await this.switchCommit;
    } catch (error) {
      result = actionError("switch_failed", errorMessage(error, "无法连接到空间。"));
    }
    if (task.signal.aborted) return actionError("cancelled", "已切换目标。");
    const targetName = this.switchingTargetGateway.name;
    this.switchTask = this.switchCommit = this.switchingTargetGateway = null;
    if (!result.ok) {
      const message = result.error.message;
      this.lastSwitchError = { targetId: id, targetName, message };
      if (!this.canCloseSpaceModal() && !this.spaceModalView) {
        await this.showSpaceModal({ initialError: message, dismissible: false });
      }
    } else {
      result.connectionStatus = this.getConnectionStatus(result);
      result.connectionLatencyMs = this.getConnectionLatencyMs(result);
    }
    await this.pushTitlebarState();
    this.onSwitchSettled?.();
    return result;
  }

  installWindowStateTracking(window) {
    const schedule = () => this.scheduleWindowStateSave(window);
    for (const eventName of ["move", "resize", "maximize", "unmaximize"]) {
      window.on(eventName, schedule);
    }
  }

  clearConsoleFocusImmediate() {
    clearImmediate(this.consoleFocusImmediate);
    this.consoleFocusImmediate = null;
  }

  scheduleConsoleFocus() {
    this.clearConsoleFocusImmediate();
    if (this.stopped) return;
    const window = this.consoleWindow;
    const contents = this.consoleContents(window);
    if (!window || !contents) return;
    // 菜单关闭通知早于原生窗口销毁，下一轮再核对焦点，避免覆盖新弹层或切换后的空间。
    this.consoleFocusImmediate = setImmediate(() => {
      this.consoleFocusImmediate = null;
      if (this.stopped || this.consoleWindow !== window || window.isDestroyed?.()
        || this.titlebarMenuOpen || this.spaceModalView || window.spaceModalView
        || !window.isVisible?.() || window.isMinimized?.() || !window.isFocused?.()
        || contents !== this.consoleContents(window) || contents.isDestroyed?.()
        || contents.isFocused?.()) return;
      contents.focus?.();
    });
  }

  installHealthVisibilityTracking(window) {
    const resume = () => {
      if (this.consoleWindow !== window) return;
      this.clearBackgroundLowPowerTimer();
      this.scheduleConsoleFocus();
      this.dispatchLowPowerMode(window, false, "window_resumed");
      const elapsed = Date.now() - this.lastHealthCheckAt;
      if (this.lastLoadError || elapsed >= 3000) {
        void this.checkActiveGatewayHealth();
      } else {
        this.scheduleHealthPoll();
      }
    };
    const pause = () => {
      if (this.consoleWindow === window) {
        this.clearHealthPollTimer();
        this.scheduleBackgroundLowPower(window);
      }
    };
    window.on("show", resume);
    window.on("focus", resume);
    window.on("restore", resume);
    window.on("minimize", pause);
    window.on("hide", pause);
  }

  clearBackgroundLowPowerTimer() {
    if (this.backgroundLowPowerTimer) {
      clearTimeout(this.backgroundLowPowerTimer);
      this.backgroundLowPowerTimer = null;
    }
  }

  dispatchLowPowerMode(window, active, reason) {
    if (this.stopped || this.consoleWindow !== window) return;
    if (Boolean(active) === this.lowPowerModeActive) return;
    const contents = this.consoleContents(window);
    if (!contents || contents.isDestroyed?.()) return;
    this.lowPowerModeActive = Boolean(active);
    contents.send(IPC_EVENTS.LOW_POWER_MODE, {
      active: this.lowPowerModeActive,
      reason,
    });
  }

  scheduleBackgroundLowPower(window) {
    this.clearBackgroundLowPowerTimer();
    if (this.stopped || this.consoleWindow !== window || this.lowPowerModeActive) return;
    const delayMs = Math.max(10, Number(this.backgroundLowPowerDelayMs) || BACKGROUND_LOW_POWER_DELAY_MS);
    this.backgroundLowPowerTimer = setTimeout(() => {
      this.backgroundLowPowerTimer = null;
      if (this.stopped || this.consoleWindow !== window || this.canPollHealth()) return;
      this.dispatchLowPowerMode(window, true, "background_idle");
    }, delayMs);
    this.backgroundLowPowerTimer.unref?.();
  }

  clearHealthPollTimer() {
    if (this.healthPollTimer) {
      clearTimeout(this.healthPollTimer);
      this.healthPollTimer = null;
    }
  }

  canPollHealth() {
    if (!this.healthPollEnabled || this.stopped || this.mode === "stopped" || !this.activeOrigin) {
      return false;
    }
    const window = this.consoleWindow;
    if (!window || window.isDestroyed?.() || window.isMinimized?.()) {
      return false;
    }
    if (typeof window.isVisible === "function" && !window.isVisible()) {
      return false;
    }
    return true;
  }

  scheduleHealthPoll() {
    this.clearHealthPollTimer();
    if (!this.canPollHealth()) return;
    const delay = this.lastLoadError ? this.errorPollIntervalMs : this.healthPollIntervalMs;
    this.healthPollTimer = setTimeout(() => {
      this.healthPollTimer = null;
      void this.checkActiveGatewayHealth();
    }, Math.max(20, delay));
    this.healthPollTimer.unref?.();
  }

  async checkActiveGatewayHealth() {
    if (!this.canPollHealth() || this.menuTest || this.switchTask || this.connecting || this.profileActionPending || this.lanRetry || this.healthCheckInFlight) {
      this.scheduleHealthPoll();
      return;
    }
    const origin = this.activeOrigin;
    this.healthCheckInFlight = true;
    const task = this.healthTask = new AbortController();
    try {
      const profile = this.routeProfile?.origin === origin
        ? this.routeProfile : activeGateway(await this.configStore.load());
      if (task.signal.aborted || profile?.origin !== origin) return;
      // 正常运行时仅检查当前通道。局域网断开后复用代理回退，远程正常时不轮询局域网。
      const probeResult = profile.lanOrigin && (this.viaLan || !this.activeProxyOrigin || this.lastLoadError)
        ? await probeProfile(profile, this.gatewayManager.probe, task.signal)
        : await this.probeOrigin(origin, { signal: task.signal });
      if (task.signal.aborted) return;
      if (profile.lanOrigin && this.activeProxyOrigin && this.viaLan !== Boolean(probeResult.viaLan)) {
        this.viaLan = Boolean(probeResult.viaLan);
        this.gatewayLocalProxy.registerProfile(profile, this.viaLan);
      }
      if (task.signal.aborted || origin !== this.activeOrigin || this.stopped || this.mode === "stopped") return;
      const wasError = this.lastLoadError;
      this.recordProbeLatency(probeResult);
      if (wasError) {
        this.lastLoadError = false;
        const hasConsole = Boolean(this.consoleContents() && !this.consoleContents()?.isDestroyed?.());
        if (!hasConsole) {
          const config = await this.configStore.load();
          const gateway = activeGateway(config);
          if (task.signal.aborted || gateway?.origin !== origin) return;
          await this.showConsole(origin, {
            profile, viaLan: Boolean(probeResult.viaLan),
            gatewayId: gateway?.id,
            storedConsoleVersion: gateway?.consoleVersion,
            detectedConsoleVersion: probeResult.gatewayVersion,
            closeModal: !this.spaceModalDismissible,
          });
        } else {
          if (this.spaceModalView && !this.spaceModalDismissible) {
            this.destroySpaceModal();
          }
          this.consoleContents()?.reload?.();
        }
      }
      await this.pushTitlebarState();
    } catch {
      if (task.signal.aborted || origin !== this.activeOrigin || this.stopped || this.mode === "stopped") return;
      this.lastHealthCheckAt = Date.now();
      this.connectionLatencyMs = null;
      if (!this.connecting) {
        this.lastLoadError = true;
        await this.pushTitlebarState();
      }
    } finally {
      this.healthCheckInFlight = false;
      this.scheduleHealthPoll();
    }
  }

  scheduleWindowStateSave(window) {
    if (!window || window !== this.consoleWindow) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.persistWindowState(window);
    }, WINDOW_SAVE_DELAY_MS);
  }

  persistWindowState(window = this.consoleWindow) {
    if (!window || window.isDestroyed?.()) return this.saveChain;
    if (this.profileActionPending) {
      this.pendingWindowSave = true;
      return this.saveChain;
    }
    const bounds = window.isMaximized?.() ? window.getNormalBounds() : window.getBounds();
    const windowState = { bounds, maximized: Boolean(window.isMaximized?.()) };
    this.saveChain = this.saveChain
      .catch(() => {})
      .then(async () => {
        const config = await this.configStore.load();
        await this.configStore.save({ ...config, window: windowState });
      });
    return this.saveChain;
  }

  async flushWindowState() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.consoleWindow && !this.consoleWindow.isDestroyed?.()) {
      await this.persistWindowState(this.consoleWindow);
    }
    await this.saveChain;
  }

  async destroyMainWindow() {
    const window = this.consoleWindow;
    this.clearHealthPollTimer();
    if (!window) return;
    await this.flushWindowState();
    this.destroySpaceModal();
    this.detachCurrentConsoleView(window);
    this.consoleWindow = null;
    this.clearConsoleFocusImmediate();
    if (!window.isDestroyed?.()) window.destroy();
    this.updateMode();
  }

  clearMainWindow(window) {
    if (this.consoleWindow !== window) return;
    this.clearConsoleFocusImmediate();
    this.clearHealthPollTimer();
    this.uninstallConsoleContextMenu?.();
    this.uninstallConsoleContextMenu = null;
    this.consoleWindow = null;
    this.spaceModalView = null;
    this.updateMode();
  }

  updateMode() {
    this.mode = this.spaceModalView
      ? "space-modal"
      : this.consoleContents()
        ? "console"
        : "idle";
  }

  async handleConsoleLoadSuccess(window, view, details = {}) {
    if (window !== this.consoleWindow || view !== window.consoleView) return;
    const scopeOrigin = this.effectiveConsoleOrigin();
    if (details.validatedUrl && scopeOrigin) {
      if (!isUrlWithinGatewayScope(details.validatedUrl, scopeOrigin)) return;
    }
    const wasError = this.lastLoadError;
    this.connecting = false;
    this.lastLoadError = false;
    if (wasError && this.spaceModalView && !this.spaceModalDismissible) {
      this.destroySpaceModal();
    }
    if (wasError) {
      await this.pushTitlebarState();
    }
  }

  async handleConsoleLoadFailure(window, view, details = {}) {
    if (this.switchCommit || window !== this.consoleWindow || view !== window.consoleView || details.errorCode === -3) return;
    const scopeOrigin = this.effectiveConsoleOrigin();
    if (details.validatedUrl && scopeOrigin) {
      if (!isUrlWithinGatewayScope(details.validatedUrl, scopeOrigin)) return;
    }
    this.lastLoadError = true;
    this.connectionLatencyMs = null;
    await this.showSpaceModal({
      initialError: "无法加载 Gateway Console，请检查地址和网络。",
      dismissible: this.canCloseSpaceModal(),
    });
    void this.pushTitlebarState();
    this.scheduleHealthPoll();
  }

  async handleConsoleRendererGone(window, view, details = {}) {
    if (details.reason === "clean-exit") return;
    if (window !== this.consoleWindow || view !== window.consoleView || this.recoveringConsole) return;
    this.recoveringConsole = true;
    const keepModal = Boolean(this.spaceModalView);
    try {
      this.detachCurrentConsoleView(window);
      if (this.activeOrigin) {
        await this.showConsole(this.activeOrigin, { closeModal: !keepModal });
      } else {
        await this.showSpaceModal({ beginNew: true, dismissible: false });
      }
    } finally {
      this.recoveringConsole = false;
    }
  }

  async handleSpaceModalRendererGone(view, details = {}) {
    if (details.reason === "clean-exit") return;
    if (view !== this.spaceModalView || this.recoveringSpaceModal) return;
    this.recoveringSpaceModal = true;
    const canDismiss = this.canCloseSpaceModal();
    try {
      this.destroySpaceModal();
      if (!canDismiss) {
        await this.showSpaceModal({
          initialError: "空间管理异常退出，已自动恢复。",
          beginNew: true,
          dismissible: false,
        });
      }
    } finally {
      this.recoveringSpaceModal = false;
    }
  }

  async handleShellRendererGone(window, details = {}) {
    if (details.reason === "clean-exit" || window !== this.consoleWindow) return;
    const config = await this.configStore.load();
    const gateway = activeGateway(config);
    await this.destroyMainWindow();
    await this.ensureMainWindow(config.window);
    if (gateway) {
      this.activeOrigin = gateway.origin;
      const result = gateway.lanOrigin ? await probeProfile(gateway, this.gatewayManager.probe) : null;
      await this.showConsole(gateway.origin, { profile: gateway, viaLan: Boolean(result?.viaLan) });
    } else {
      await this.showSpaceModal({ beginNew: true, dismissible: false });
    }
  }

  focusWindow(window) {
    if (!window || window.isDestroyed?.()) return;
    if (window.isMinimized?.()) window.restore();
    window.focus();
    // 冷启动或重建正文时外窗可能早已聚焦，不会再次触发 focus 事件。
    if (window === this.consoleWindow) this.scheduleConsoleFocus();
  }

  focusCurrentWindow() {
    this.focusWindow(this.consoleWindow);
  }

  consoleContents(window = this.consoleWindow) {
    return window?.consoleWebContents || null;
  }

  loadConsoleURL(window, url) {
    if (typeof window?.loadConsoleURL === "function") return window.loadConsoleURL(url);
    return this.consoleContents(window)?.loadURL(url);
  }

  commandWebContents() {
    return this.consoleContents() || this.spaceModalView?.webContents || null;
  }

  reload() {
    this.commandWebContents()?.reload();
  }

  forceReload() {
    this.commandWebContents()?.reloadIgnoringCache();
  }

  resetZoom() {
    this.commandWebContents()?.setZoomLevel(0);
  }

  changeZoom(delta) {
    const contents = this.commandWebContents();
    if (!contents) return;
    const next = Math.max(-3, Math.min(3, contents.getZoomLevel() + delta));
    contents.setZoomLevel(next);
  }

  zoomIn() {
    this.changeZoom(0.5);
  }

  zoomOut() {
    this.changeZoom(-0.5);
  }

  cancelProbes() {
    this.cancelMenuTest();
    this.speedTest?.abort();
    this.retryTask?.abort();
    this.healthTask?.abort();
  }

  async shutdown() {
    this.switchTask?.abort();
    this.cancelProbes();
    this.stopped = true;
    this.clearHealthPollTimer();
    this.clearConsoleFocusImmediate();
    this.clearBackgroundLowPowerTimer();
    await this.destroyMainWindow();
    await this.gatewayLocalProxy?.close?.();
    this.p2pSnapshots.clear();
    this.activeProxyOrigin = "";
    if (this.ipcRegistered) {
      for (const channel of APP_CONTROLLER_IPC_CHANNELS) this.ipcMain.removeHandler(channel);
      this.ipcRegistered = false;
    }
    this.mode = "stopped";
  }
}
