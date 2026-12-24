import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { AppController, deriveP2pPresentation } from "../src/app-controller.js";
import { gatewayConsoleUrl, relayGatewayId } from "../src/gateway-url.js";
import { IPC_CHANNELS, IPC_EVENTS } from "../src/ipc-channels.js";

class FakeContents extends EventEmitter {
  constructor(options = {}) {
    super();
    this.currentUrl = "";
    this.destroyed = false;
    this.failOrigins = options.failOrigins || new Set();
    this.failUrls = options.failUrls || new Set();
    this.reloadCalls = 0;
    this.forceReloadCalls = 0;
    this.zoomLevel = 0;
    this.sent = [];
    this.executeJavaScriptResult = options.executeJavaScriptResult ?? true;
  }

  isDestroyed() {
    return this.destroyed;
  }

  getURL() {
    return this.currentUrl;
  }

  async loadURL(url) {
    const origin = new URL(url).origin;
    if (this.failOrigins.has(origin) || this.failUrls.has(url)) {
      throw new Error(`load failed: ${url}`);
    }
    this.currentUrl = url;
  }

  async loadFile(file) {
    this.loadedFile = file;
  }

  reload() {
    this.reloadCalls += 1;
  }

  reloadIgnoringCache() {
    this.forceReloadCalls += 1;
  }

  setZoomLevel(value) {
    this.zoomLevel = value;
  }

  getZoomLevel() {
    return this.zoomLevel;
  }

  setWindowOpenHandler() {}

  async executeJavaScript() {
    return this.executeJavaScriptResult;
  }

  send(...values) {
    this.sent.push(values);
  }

  close() {
    this.destroyed = true;
  }
}

class FakeWindow extends EventEmitter {
  constructor() {
    super();
    this.destroyed = false;
    this.focused = false;
    this.maximized = false;
    this.minimized = false;
    this.visible = true;
    this.bounds = { x: 30, y: 40, width: 1280, height: 760 };
    this.webContents = new FakeContents();
    this.consoleView = null;
    this.consoleWebContents = null;
    this.spaceModalView = null;
    this.urls = [];
    this.shellLoadPromise = Promise.resolve();
    this.loadPromise = this.shellLoadPromise;
  }

  isDestroyed() {
    return this.destroyed;
  }

  destroy() {
    this.destroyed = true;
    this.emit("closed");
  }

  focus() {
    this.focused = true;
  }

  restore() {
    this.maximized = false;
  }

  isMinimized() {
    return this.minimized;
  }

  isVisible() {
    return this.visible;
  }

  isMaximized() {
    return this.maximized;
  }

  getBounds() {
    return this.bounds;
  }

  getNormalBounds() {
    return this.bounds;
  }
}

const defaultWindow = {
  bounds: { x: 0, y: 0, width: 1440, height: 900 },
  maximized: false,
};

function emptyConfig() {
  return { version: 2, gateways: [], activeGatewayId: null, window: defaultWindow };
}

function configWithGateways(activeGatewayId = "office") {
  return {
    version: 2,
    gateways: [
      {
        id: "office",
        name: "Office",
        origin: "https://office.example.com",
        lastUsedAt: 20,
      },
      {
        id: "home",
        name: "Home",
        origin: "https://home.example.com",
        lastUsedAt: 10,
      },
    ],
    activeGatewayId,
    window: defaultWindow,
  };
}

function configWithRelayGateways(activeGatewayId = "relay-a") {
  return {
    version: 2,
    gateways: [
      {
        id: "relay-a",
        name: "Relay A",
        origin: "https://relay.rcodex.org/gw-1234567890abcdef",
        lastUsedAt: 20,
      },
      {
        id: "relay-b",
        name: "Relay B",
        origin: "https://relay.rcodex.org/gw-fedcba0987654321",
        lastUsedAt: 10,
      },
    ],
    activeGatewayId,
    window: defaultWindow,
  };
}

function createMockGatewayLocalProxy(port = 48787) {
  let started = false;
  let onStateChange = () => {};
  const registered = new Map();
  const snapshots = new Map();
  const proxyCalls = [];

  return {
    proxyCalls,
    snapshots,
    bindOnStateChange(handler) {
      onStateChange = handler || (() => {});
    },
    emitSnapshot(gatewayId, snapshot) {
      snapshots.set(gatewayId, snapshot);
      onStateChange(gatewayId, snapshot);
    },
    get port() {
      return started ? port : null;
    },
    async start() {
      started = true;
      proxyCalls.push(["start"]);
      return { port, baseOrigin: `http://127.0.0.1:${port}` };
    },
    registerRelayGateway(relayOrigin) {
      const gatewayId = relayGatewayId(relayOrigin);
      registered.set(gatewayId, relayOrigin);
      if (!snapshots.has(gatewayId)) {
        snapshots.set(gatewayId, {
          gatewayId,
          state: "disconnected",
          peerFamily: null,
          rttMs: null,
          activeStreams: 0,
          hasAuthToken: false,
          lastError: null,
        });
      }
      proxyCalls.push(["register", gatewayId]);
      return `http://127.0.0.1:${port}/${gatewayId}`;
    },
    getSnapshot(gatewayId) {
      return snapshots.get(gatewayId) || {
        gatewayId,
        state: "disconnected",
        peerFamily: null,
        rttMs: null,
        activeStreams: 0,
        hasAuthToken: false,
        lastError: null,
      };
    },
    async reconnectP2p(gatewayId) {
      proxyCalls.push(["reconnect", gatewayId]);
    },
    async disconnectGateway(gatewayId, reason) {
      registered.delete(gatewayId);
      snapshots.delete(gatewayId);
      proxyCalls.push(["disconnect", gatewayId, reason]);
    },
    async close() {
      started = false;
      registered.clear();
      snapshots.clear();
      proxyCalls.push(["close"]);
    },
  };
}

function createHarness(initialConfig, options = {}) {
  let config = structuredClone(initialConfig);
  const calls = [];
  const saved = [];
  const consoleWindows = [];
  const consoleViews = [];
  const spaceModalViews = [];
  const ipcHandlers = new Map();
  const sessionSecurityOptions = new Map();
  const consoleSessions = new Map();
  const localProxy = options.gatewayLocalProxy || createMockGatewayLocalProxy();
  let webSecurityOptions;

  const controller = new AppController({
    appVersion: "0.3.0",
    healthPollEnabled: options.healthPollEnabled ?? false,
    healthPollIntervalMs: options.healthPollIntervalMs ?? 25,
    errorPollIntervalMs: options.errorPollIntervalMs ?? 20,
    backgroundLowPowerDelayMs: options.backgroundLowPowerDelayMs,
    createGatewayLocalProxy: ({ onStateChange }) => {
      localProxy.bindOnStateChange?.(onStateChange);
      return localProxy;
    },
    configStore: {
      load: async () => structuredClone(config),
      save: async (value) => {
        saved.push(structuredClone(value));
        config = structuredClone(value);
        return structuredClone(value);
      },
    },
    probe: options.probe || (async (origin) => ({ origin, gatewayName: "Gateway" })),
    displays: () => [{
      primary: true,
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    }],
    ipcMain: {
      handle(channel, handler) {
        ipcHandlers.set(channel, handler);
      },
      removeHandler(channel) {
        ipcHandlers.delete(channel);
      },
    },
    desktopFileOpener: options.desktopFileOpener,
    getConsoleSession: (partition) => {
      if (!consoleSessions.has(partition)) {
        consoleSessions.set(partition, {
          partition,
          clearCache: async () => calls.push(["clear-cache", partition]),
        });
      }
      return consoleSessions.get(partition);
    },
    createConsoleWindow: (windowOptions) => {
      const window = new FakeWindow();
      window.factoryOptions = windowOptions;
      consoleWindows.push(window);
      calls.push(["main-window"]);
      return window;
    },
    attachConsoleView: (window, viewOptions) => {
      const contents = new FakeContents({
        failOrigins: options.failOrigins,
        failUrls: options.failUrls,
      });
      const view = { webContents: contents, factoryOptions: viewOptions };
      window.consoleView = view;
      window.consoleWebContents = contents;
      window.loadConsoleURL = async (url) => {
        window.urls.push(url);
        await contents.loadURL(url);
      };
      view.loadPromise = window.loadConsoleURL(gatewayConsoleUrl(viewOptions.gatewayOrigin));
      window.consoleLoadPromise = view.loadPromise;
      consoleViews.push(view);
      calls.push(["attach-console", viewOptions.gatewayOrigin]);
      return view;
    },
    detachConsoleView: (window) => {
      if (!window.consoleView) return;
      calls.push(["detach-console"]);
      window.consoleView.webContents.close();
      window.consoleView = null;
      window.consoleWebContents = null;
      window.loadConsoleURL = null;
    },
    createSpaceModalView: (viewOptions) => {
      const view = {
        webContents: new FakeContents(),
        factoryOptions: viewOptions,
        loadPromise: Promise.resolve(),
      };
      viewOptions.parentWindow.spaceModalView = view;
      spaceModalViews.push(view);
      calls.push(["space-modal"]);
      return view;
    },
    destroySpaceModalView: (window, view) => {
      calls.push(["destroy-space-modal"]);
      if (window?.spaceModalView === view) window.spaceModalView = null;
      view.webContents.close();
    },
    installWebContentsSecurity: (webContents, securityOptions) => {
      webSecurityOptions = securityOptions;
      calls.push(["web-security", webContents]);
    },
    installConsoleSessionSecurity: (consoleSession, securityOptions) => {
      sessionSecurityOptions.set(consoleSession.partition, securityOptions);
      calls.push(["session-security", consoleSession.partition]);
    },
    installContextMenu: (webContents) => {
      calls.push(["context-menu", webContents]);
      return () => calls.push(["context-menu-cleanup", webContents]);
    },
    clearConsoleOriginStorage: async (consoleSession, origin) => {
      calls.push(["clear", origin, consoleSession.partition]);
    },
    waitForConsoleReady: options.waitForConsoleReady || (async () => true),
    openExternal: async () => {},
  });

  return {
    calls,
    consoleViews,
    consoleWindows,
    controller,
    getConfig: () => structuredClone(config),
    getConsoleSessions: () => new Map(consoleSessions),
    getSessionSecurityOptions: (partition = "persist:rcodex-console") => (
      sessionSecurityOptions.get(partition)
    ),
    getWebSecurityOptions: () => webSecurityOptions,
    ipcHandlers,
    localProxy,
    saved,
    spaceModalViews,
  };
}

test("无空间配置时创建一个主窗口和不可关闭模态", async () => {
  const harness = createHarness(emptyConfig());
  await harness.controller.start();

  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.consoleViews.length, 0);
  assert.equal(harness.spaceModalViews.length, 1);
  assert.equal(harness.controller.mode, "space-modal");
  assert.equal(harness.controller.canCloseSpaceModal(), false);
  assert.deepEqual(harness.spaceModalViews[0].webContents.sent, [
    ["desktop:begin-new-gateway"],
  ]);
  assert.deepEqual(new Set(harness.ipcHandlers.keys()), new Set([
    IPC_CHANNELS.GET_GATEWAY_STATE,
    IPC_CHANNELS.GET_FILE_CAPABILITIES,
    IPC_CHANNELS.OPEN_REMOTE_OR_LOCAL_FILE,
    IPC_CHANNELS.GET_TITLEBAR_STATE,
    IPC_CHANNELS.SAVE_GATEWAY,
    IPC_CHANNELS.TEST_GATEWAY,
    IPC_CHANNELS.ACTIVATE_GATEWAY,
    IPC_CHANNELS.REMOVE_GATEWAY,
    IPC_CHANNELS.CLOSE_SPACE_MODAL,
  ]));
});

test("已有健康空间时在同一主窗口挂载受限 Console", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();

  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.consoleViews.length, 1);
  assert.equal(harness.spaceModalViews.length, 0);
  assert.equal(harness.controller.mode, "console");
  assert.equal(harness.getSessionSecurityOptions().getGatewayOrigin(), "https://office.example.com");
  assert.equal(harness.getWebSecurityOptions().getGatewayOrigin(), "https://office.example.com");
});

test("打开文件 IPC 仅使用当前 Console 主 frame 的 Gateway 与会话，切换后旧上下文失效", async () => {
  const calls = [];
  const harness = createHarness(configWithGateways(), {
    desktopFileOpener: {
      shell: { openPath() {}, showItemInFolder() {} },
      async openRemoteOrLocalFile(request, token, context) {
        calls.push({ request, token, context });
        return Boolean(context);
      },
    },
  });
  await harness.controller.start();
  const contents = harness.controller.consoleContents();
  contents.mainFrame = { url: "https://office.example.com/console/botgroups" };
  contents.session = { fetch: () => "current-partition" };
  const open = harness.ipcHandlers.get(IPC_CHANNELS.OPEN_REMOTE_OR_LOCAL_FILE);
  const capabilities = harness.ipcHandlers.get(IPC_CHANNELS.GET_FILE_CAPABILITIES);
  const request = { action: "default", fileName: "map.drawio" };
  const main = { sender: contents, senderFrame: contents.mainFrame };
  assert.equal(capabilities(main).canOpenWithSystemApp, true);
  assert.equal(await open(main, request, "session-token"), true);
  const { context } = calls[0];
  assert.equal(calls[0].request, request);
  assert.equal(calls[0].token, "session-token");
  assert.equal((await context.getActiveGateway()).id, "office");
  assert.equal(context.fetch(), "current-partition");

  const child = { ...main, senderFrame: { url: contents.mainFrame.url } };
  assert.equal(capabilities(child).canRevealInFolder, false);
  assert.equal(await open(child, request), false);
  assert.equal(await open({ ...main, sender: harness.controller.consoleWindow.webContents }, request), false);
  contents.mainFrame.url = "https://office.example.com/plugins/other";
  assert.equal(await open(main, request), false);
  contents.mainFrame.url = "https://other.example.com/console";
  assert.equal(await open(main, request), false);
  contents.mainFrame.url = "https://office.example.com/console/";
  assert.equal(context.isCurrent(), true);
  await harness.controller.activateGateway("home");
  assert.equal(context.isCurrent(), false);
  assert.equal(await open(main, request), false);

  await harness.controller.shutdown();
  assert.equal(harness.ipcHandlers.has(IPC_CHANNELS.OPEN_REMOTE_OR_LOCAL_FILE), false);
  assert.equal(harness.ipcHandlers.has(IPC_CHANNELS.GET_FILE_CAPABILITIES), false);
});

test("Console 版本一致时复用缓存且不改写 profile", async () => {
  const config = configWithGateways();
  config.gateways[0].consoleVersion = "1.5.1";
  const harness = createHarness(config, {
    probe: async (origin) => ({
      origin,
      gatewayName: "Office",
      gatewayVersion: "1.5.1",
    }),
  });

  await harness.controller.start();

  assert.deepEqual(harness.calls.filter(([name]) => name === "clear-cache"), []);
  assert.equal(harness.getConfig().gateways[0].consoleVersion, "1.5.1");
});

test("首次记录或版本变化时清理当前 HTTP 缓存并保存成功版本", async () => {
  const config = configWithRelayGateways();
  config.gateways[0].consoleVersion = "1.5.0";
  const harness = createHarness(config, {
    probe: async (origin) => ({
      origin,
      gatewayName: "Relay A",
      gatewayVersion: "1.5.1",
    }),
  });

  await harness.controller.start();

  assert.deepEqual(harness.calls.filter(([name]) => name === "clear-cache"), [[
    "clear-cache",
    "persist:rcodex-console-relay-gw-1234567890abcdef",
  ]]);
  assert.equal(harness.getConfig().gateways[0].consoleVersion, "1.5.1");
});

test("Console 未完整就绪时不记录新版本并显示错误模态", async () => {
  const config = configWithGateways();
  config.gateways[0].consoleVersion = "1.5.0";
  const harness = createHarness(config, {
    probe: async (origin) => ({
      origin,
      gatewayName: "Office",
      gatewayVersion: "1.5.1",
    }),
    waitForConsoleReady: async () => {
      throw Object.assign(new Error("Console 页面资源未完整加载，请重试。"), {
        code: "console_not_ready",
      });
    },
  });

  await harness.controller.start();

  assert.equal(harness.getConfig().gateways[0].consoleVersion, "1.5.0");
  assert.equal(harness.controller.mode, "space-modal");
  assert.equal(harness.controller.consoleContents(), null);
});

test("旧 Gateway 未返回版本时保持兼容且不强制要求就绪标记", async () => {
  const harness = createHarness(configWithGateways(), {
    probe: async (origin) => ({ origin, gatewayName: "Office" }),
    waitForConsoleReady: async () => {
      throw new Error("旧 Gateway 不包含就绪标记");
    },
  });

  await harness.controller.start();

  assert.equal(harness.controller.mode, "console");
  assert.equal(harness.spaceModalViews.length, 0);
});

test("Relay空间为独立分区安装Session安全策略", async () => {
  const harness = createHarness(configWithRelayGateways());
  await harness.controller.start();

  const partition = "persist:rcodex-console-relay-gw-1234567890abcdef";
  const expectedProxyOrigin = "http://127.0.0.1:48787/gw-1234567890abcdef";
  assert.equal(harness.getConsoleSessions().has(partition), true);
  assert.equal(
    harness.getSessionSecurityOptions(partition).getGatewayOrigin(),
    expectedProxyOrigin,
  );
  assert.equal(
    harness.getWebSecurityOptions().getGatewayOrigin(),
    expectedProxyOrigin,
  );
  assert.deepEqual(harness.consoleWindows[0].urls, [`${expectedProxyOrigin}/console`]);
  assert.equal(
    harness.calls.filter(
      ([name, installedPartition]) =>
        name === "session-security" && installedPartition === partition,
    ).length,
    1,
  );
});

test("Relay主框架加载失败时显示连接错误模态", async () => {
  const harness = createHarness(configWithRelayGateways());
  await harness.controller.start();
  const view = harness.consoleViews[0];

  await view.factoryOptions.onLoadFailure({
    errorCode: -105,
    validatedUrl: "http://127.0.0.1:48787/gw-1234567890abcdef/console",
  });

  assert.equal(harness.controller.mode, "space-modal");
  const state = await harness.ipcHandlers.get(IPC_CHANNELS.GET_GATEWAY_STATE)({
    sender: harness.spaceModalViews[0].webContents,
  });
  assert.equal(state.errorMessage, "无法加载 Gateway Console，请检查地址和网络。");
});

test("启动探测失败时保留主窗口并显示不可关闭错误模态", async () => {
  const harness = createHarness(configWithGateways(), {
    probe: async () => { throw new Error("Gateway 当前不可用。"); },
  });
  await harness.controller.start();

  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.consoleViews.length, 0);
  assert.equal(harness.spaceModalViews.length, 1);
  assert.equal(harness.controller.mode, "space-modal");
  const state = await harness.ipcHandlers.get(IPC_CHANNELS.GET_GATEWAY_STATE)({
    sender: harness.spaceModalViews[0].webContents,
  });
  assert.equal(state.dismissible, false);
  assert.equal(state.errorMessage, "Gateway 当前不可用。");
});

test("断网启动后重新激活当前空间会原地挂载 Console", async () => {
  let online = false;
  const harness = createHarness(configWithGateways(), {
    probe: async (origin) => {
      if (!online) throw new Error("Gateway 当前不可用。");
      return { origin, gatewayName: "Office" };
    },
  });
  await harness.controller.start();
  const window = harness.consoleWindows[0];

  online = true;
  const result = await harness.controller.activateGateway("office");

  assert.equal(result.ok, true);
  assert.equal(result.dismissible, true);
  assert.equal(harness.controller.consoleWindow, window);
  assert.equal(harness.consoleViews.length, 1);
  assert.equal(harness.controller.spaceModalView, null);
  assert.equal(harness.controller.mode, "console");
  assert.equal(harness.getConfig().activeGatewayId, "office");
  assert.deepEqual(harness.calls.filter(([name]) => name === "clear"), []);
});

test("已有 Console 时空间模态支持关闭且校验发送者", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  await harness.controller.openConnectionSettings();
  const view = harness.spaceModalViews[0];

  const rejected = harness.controller.closeSpaceModal(new FakeContents());
  assert.equal(rejected.ok, false);
  assert.equal(harness.controller.spaceModalView, view);

  const closed = harness.controller.closeSpaceModal(view.webContents);
  assert.equal(closed.ok, true);
  assert.equal(harness.controller.spaceModalView, null);
  assert.equal(harness.controller.mode, "console");
  assert.equal(harness.consoleWindows.length, 1);
});

test("冷启动时主窗口在探测前已聚焦，异步挂载后正文获得焦点", async () => {
  const { controller } = createHarness(configWithGateways(), {
    probe: async (origin) => {
      const win = controller.consoleWindow;
      win.isFocused = () => win.focused;
      win.focus();
      win.emit("focus");
      await new Promise((resolve) => setImmediate(resolve));
      return { origin, gatewayName: "Office" };
    },
  });
  await controller.start();
  let calls = 0;
  controller.consoleContents().focus = () => { calls += 1; };
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.equal(controller.consoleFocusImmediate, null);
});

test("菜单、空间弹层关闭及窗口恢复后仅向前台未聚焦正文归还焦点", async () => {
  const { controller } = createHarness(configWithGateways());
  await controller.start();
  const win = controller.consoleWindow;
  const contents = controller.consoleContents();
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  await tick();
  let calls = 0;
  win.isFocused = () => win.focused;
  win.focus();
  contents.isFocused = () => false;
  contents.focus = () => { calls += 1; };

  controller.setTitlebarMenuOpen(true);
  win.emit("focus");
  await tick();
  assert.equal(calls, 0);
  controller.setTitlebarMenuOpen(false);
  await tick();
  assert.equal(calls, 1);
  await controller.openConnectionSettings();
  await tick();
  assert.equal(calls, 1);
  win.emit("restore");
  await tick();
  assert.equal(calls, 1);
  controller.closeSpaceModal(controller.spaceModalView.webContents);
  await tick();
  assert.equal(calls, 2);
  win.emit("restore");
  await tick();
  assert.equal(calls, 3);

  for (const field of ["focused", "visible", "minimized"]) {
    win.emit("focus");
    win[field] = !win[field];
    await tick();
    win[field] = !win[field];
    assert.equal(calls, 3);
  }
  contents.isFocused = () => true;
  win.emit("focus");
  await tick();
  assert.equal(calls, 3);
  contents.isFocused = () => false;
  win.emit("focus");
  controller.setTitlebarMenuOpen(true);
  await tick();
  assert.equal(calls, 3);
});

test("新增空间菜单在当前窗口打开空白模态", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  await harness.controller.openNewGateway();

  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.spaceModalViews.length, 1);
  assert.deepEqual(harness.spaceModalViews[0].webContents.sent, [
    ["desktop:begin-new-gateway"],
  ]);
});

test("首个空间保存成功后原地挂载 Console 并关闭模态", async () => {
  const harness = createHarness(emptyConfig());
  await harness.controller.start();
  const result = await harness.controller.runGatewayAction(() => (
    harness.controller.gatewayManager.saveGateway({
      name: "New",
      origin: "https://new.example.com",
    })
  ));

  assert.equal(result.ok, true);
  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.consoleViews.length, 1);
  assert.equal(harness.controller.spaceModalView, null);
  assert.equal(harness.controller.mode, "console");
});

test("首个 Console 加载失败时回滚配置并保留模态", async () => {
  const harness = createHarness(emptyConfig(), {
    failOrigins: new Set(["https://new.example.com"]),
  });
  await harness.controller.start();
  const result = await harness.controller.runGatewayAction(() => (
    harness.controller.gatewayManager.saveGateway({
      name: "New",
      origin: "https://new.example.com",
    })
  ));

  assert.equal(result.ok, false);
  assert.equal(harness.getConfig().gateways.length, 0);
  assert.equal(harness.controller.activeOrigin, "");
  assert.equal(harness.controller.consoleWindow.isDestroyed(), false);
  assert.equal(harness.controller.consoleContents(), null);
  assert.equal(harness.controller.mode, "space-modal");
});

test("切换空间复用同一 Console 视图并关闭模态", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  const view = harness.consoleViews[0];
  await harness.controller.openConnectionSettings();

  const result = await harness.controller.activateGateway("home");

  assert.equal(result.ok, true);
  assert.equal(harness.controller.consoleWindow, window);
  assert.equal(harness.controller.consoleWindow.consoleView, view);
  assert.equal(harness.controller.spaceModalView, null);
  assert.deepEqual(window.urls, [
    "https://office.example.com/console",
    "https://home.example.com/console",
  ]);
});

test("切换加载失败时恢复旧 Console 并保留错误模态", async () => {
  const harness = createHarness(configWithGateways(), {
    failOrigins: new Set(["https://home.example.com"]),
  });
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  await harness.controller.openConnectionSettings();

  const result = await harness.controller.activateGateway("home");

  assert.equal(result.ok, false);
  assert.equal(harness.getConfig().activeGatewayId, "office");
  assert.equal(harness.controller.activeOrigin, "https://office.example.com");
  assert.equal(harness.controller.mode, "space-modal");
  assert.deepEqual(window.urls, [
    "https://office.example.com/console",
    "https://home.example.com/console",
    "https://office.example.com/console",
  ]);
});

test("删除非活动空间只清理对应 origin 并保留模态", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  await harness.controller.openConnectionSettings();
  const result = await harness.controller.runGatewayAction(() => (
    harness.controller.gatewayManager.removeGateway("home")
  ));

  assert.equal(result.ok, true);
  assert.equal(harness.controller.mode, "space-modal");
  assert.deepEqual(harness.calls.filter(([name]) => name === "clear"), [
    ["clear", "https://home.example.com", "persist:rcodex-console"],
  ]);
});

test("删除活动空间后在同一 Console 切换到下一项", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  await harness.controller.openConnectionSettings();
  const result = await harness.controller.runGatewayAction(() => (
    harness.controller.gatewayManager.removeGateway("office")
  ));

  assert.equal(result.ok, true);
  assert.equal(result.activeGateway.id, "home");
  assert.equal(harness.controller.consoleWindow, window);
  assert.equal(harness.controller.spaceModalView, null);
  assert.deepEqual(window.urls, [
    "https://office.example.com/console",
    "https://home.example.com/console",
  ]);
});

test("删除最后一个空间只卸载 Console 并保留主窗口", async () => {
  const config = configWithGateways("office");
  config.gateways = [config.gateways[0]];
  const harness = createHarness(config);
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  await harness.controller.openConnectionSettings();
  const result = await harness.controller.runGatewayAction(() => (
    harness.controller.gatewayManager.removeGateway("office")
  ));

  assert.equal(result.ok, true);
  assert.equal(harness.controller.consoleWindow, window);
  assert.equal(window.isDestroyed(), false);
  assert.equal(harness.controller.consoleContents(), null);
  assert.equal(harness.controller.canCloseSpaceModal(), false);
  assert.equal(harness.controller.mode, "space-modal");
});

test("空间模态异常退出时按 Console 可用性决定关闭或重建", async () => {
  const withConsole = createHarness(configWithGateways());
  await withConsole.controller.start();
  await withConsole.controller.openConnectionSettings();
  const dismissible = withConsole.spaceModalViews[0];
  await dismissible.factoryOptions.onRendererGone({ reason: "crashed" });
  assert.equal(withConsole.spaceModalViews.length, 1);
  assert.equal(withConsole.controller.spaceModalView, null);
  assert.equal(withConsole.controller.mode, "console");

  const withoutConsole = createHarness(emptyConfig());
  await withoutConsole.controller.start();
  const required = withoutConsole.spaceModalViews[0];
  await required.factoryOptions.onRendererGone({ reason: "crashed" });
  assert.equal(withoutConsole.spaceModalViews.length, 2);
  assert.equal(withoutConsole.controller.spaceModalView, withoutConsole.spaceModalViews[1]);
  assert.equal(withoutConsole.controller.mode, "space-modal");
});

test("Console renderer 异常退出后在同一主窗口重建视图", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  const first = harness.consoleViews[0];
  window.isFocused = () => window.focused;
  await new Promise((resolve) => setImmediate(resolve));
  await first.factoryOptions.onRendererGone({ reason: "crashed" });
  let calls = 0;
  harness.consoleViews[1].webContents.focus = () => { calls += 1; };
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);

  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.consoleViews.length, 2);
  assert.equal(harness.controller.consoleWindow, window);
  assert.equal(harness.controller.mode, "console");
});

test("刷新缩放和右键菜单只作用于远程 Console", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  const contents = harness.consoleViews[0].webContents;

  harness.controller.reload();
  harness.controller.forceReload();
  harness.controller.zoomIn();
  harness.controller.zoomOut();
  harness.controller.resetZoom();

  assert.equal(contents.reloadCalls, 1);
  assert.equal(contents.forceReloadCalls, 1);
  assert.equal(contents.zoomLevel, 0);
  assert.deepEqual(harness.calls.filter(([name]) => name === "context-menu"), [
    ["context-menu", contents],
  ]);
});

test("空间菜单状态始终包含当前项且最多返回 8 项", async () => {
  const config = configWithGateways();
  config.gateways.push(...Array.from({ length: 9 }, (_, index) => ({
    id: `gateway-${index}`,
    name: `Gateway ${index}`,
    origin: `https://gateway-${index}.example.com`,
    lastUsedAt: 100 + index,
  })));
  const harness = createHarness(config);
  const state = await harness.controller.getGatewayMenuState();

  assert.equal(state.gateways.length, 8);
  assert.equal(state.gateways[0].id, "office");
  assert.equal(state.activeGatewayId, "office");
});

test("关闭主窗口保存状态并注销全部 IPC", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  window.bounds = { x: 100, y: 120, width: 1500, height: 920 };

  await harness.controller.shutdown();

  assert.equal(harness.saved.at(-1).activeGatewayId, "office");
  assert.deepEqual(harness.saved.at(-1).window, {
    bounds: { x: 100, y: 120, width: 1500, height: 920 },
    maximized: false,
  });
  assert.equal(harness.ipcHandlers.size, 0);
  assert.equal(harness.controller.mode, "stopped");
});

test("标题栏状态同步反映空闲、连接中、已连接与连接失败", async () => {
  const emptyHarness = createHarness(emptyConfig());
  await emptyHarness.controller.start();
  const emptyTitlebar = await emptyHarness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(emptyTitlebar.connectionStatus, "idle");
  assert.equal(emptyTitlebar.activeGateway, null);

  const onlineHarness = createHarness(configWithGateways());
  await onlineHarness.controller.start();
  const onlineTitlebar = await onlineHarness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(onlineTitlebar.connectionStatus, "connected");
  assert.equal(onlineTitlebar.activeGateway.id, "office");

  const view = onlineHarness.consoleViews[0];
  await view.factoryOptions.onLoadFailure({
    errorCode: -105,
    validatedUrl: "https://office.example.com/console",
  });
  const failedState = await onlineHarness.ipcHandlers.get(IPC_CHANNELS.GET_GATEWAY_STATE)({
    sender: onlineHarness.controller.spaceModalView.webContents,
  });
  assert.equal(failedState.connectionStatus, "error");
  assert.equal(failedState.connectionLatencyMs, null);
  const failedTitlebar = await onlineHarness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(failedTitlebar.connectionStatus, "error");
  assert.equal(failedTitlebar.connectionLatencyMs, null);
});

test("did-finish-load 与同源保存均可清除连接失败并透出 RTT 延迟", async () => {
  const harness = createHarness(configWithGateways(), {
    probe: async (origin) => ({ origin, gatewayName: "Office", latencyMs: 18 }),
  });
  await harness.controller.start();

  const initialTitlebar = await harness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(initialTitlebar.connectionStatus, "connected");
  assert.equal(initialTitlebar.connectionLatencyMs, 18);

  const view = harness.consoleViews[0];
  await view.factoryOptions.onLoadFailure({
    errorCode: -105,
    validatedUrl: "https://office.example.com/console",
  });
  let state = await harness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(state.connectionStatus, "error");
  assert.equal(state.connectionLatencyMs, null);

  await view.factoryOptions.onLoadSuccess({
    validatedUrl: "https://office.example.com/console",
  });
  state = await harness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(state.connectionStatus, "connected");

  // 再次模拟断线后保存同源空间，确认不会因同源早退而卡在连接失败
  await view.factoryOptions.onLoadFailure({
    errorCode: -105,
    validatedUrl: "https://office.example.com/console",
  });
  const saveRes = await harness.ipcHandlers.get(IPC_CHANNELS.SAVE_GATEWAY)({
    sender: harness.controller.spaceModalView.webContents,
  }, {
    id: "office",
    name: "Office",
    origin: "https://office.example.com",
  });
  assert.equal(saveRes.ok, true);
  assert.equal(saveRes.connectionStatus, "connected");
  assert.equal(saveRes.connectionLatencyMs, 18);
  await harness.controller.shutdown();
});

test("后台健康探测在 Gateway 恢复后自动解除连接失败并刷新延迟", async () => {
  let failProbe = true;
  let latency = 42;
  const harness = createHarness(configWithGateways(), {
    healthPollEnabled: true,
    healthPollIntervalMs: 25,
    errorPollIntervalMs: 20,
    probe: async (origin) => {
      if (failProbe) throw new Error("ECONNREFUSED");
      return { origin, gatewayName: "Office", latencyMs: latency };
    },
  });

  await harness.controller.start();
  let state = await harness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(state.connectionStatus, "error");
  assert.equal(state.connectionLatencyMs, null);

  failProbe = false;
  latency = 36;
  await new Promise((resolve) => setTimeout(resolve, 60));

  state = await harness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(state.connectionStatus, "connected");
  assert.equal(state.connectionLatencyMs, 36);
  assert.equal(harness.consoleViews.length, 1);

  await harness.controller.shutdown();
});

test("非 Relay 空间不启动本地代理且连接路径固定为 direct", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();

  assert.deepEqual(harness.localProxy.proxyCalls, []);
  const titlebar = await harness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(titlebar.connectionPath, "direct");
  assert.equal(titlebar.p2pFamily, null);
  assert.equal(titlebar.p2pRttMs, null);
  assert.equal(titlebar.canRetryP2p, false);
  await harness.controller.shutdown();
});

test("Relay 空间 P2P 状态流转、重试直连与空间切换/退出清理", async () => {
  const probeTargets = [];
  const harness = createHarness(configWithRelayGateways(), {
    probe: async (origin, options = {}) => {
      probeTargets.push([origin, options.targetOrigin || null]);
      return { origin, gatewayName: "Relay A", latencyMs: 120 };
    },
  });
  await harness.controller.start();

  const relayA = "gw-1234567890abcdef";
  const relayB = "gw-fedcba0987654321";

  let titlebar = await harness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(titlebar.connectionPath, "relay");
  assert.equal(titlebar.connectionLatencyMs, 120);
  assert.equal(titlebar.canRetryP2p, false);

  harness.localProxy.emitSnapshot(relayA, {
    gatewayId: relayA,
    state: "connecting",
    peerFamily: null,
    rttMs: null,
    activeStreams: 0,
    hasAuthToken: true,
    lastError: null,
  });
  await new Promise((resolve) => setImmediate(resolve));
  titlebar = await harness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(titlebar.connectionPath, "punching");
  assert.equal(titlebar.canRetryP2p, true);
  assert.equal(
    harness.consoleWindows[0].webContents.sent.at(-1)[0],
    IPC_EVENTS.TITLEBAR_STATE_CHANGED,
  );
  assert.equal(
    harness.consoleWindows[0].webContents.sent.at(-1)[1].connectionPath,
    "punching",
  );

  harness.localProxy.emitSnapshot(relayA, {
    gatewayId: relayA,
    state: "connected",
    peerFamily: "ipv6",
    rttMs: 22.4,
    activeStreams: 1,
    hasAuthToken: true,
    lastError: null,
  });
  await new Promise((resolve) => setImmediate(resolve));
  const menuState = await harness.controller.getGatewayMenuState();
  assert.equal(menuState.connectionPath, "p2p");
  assert.equal(menuState.p2pFamily, "ipv6");
  assert.equal(menuState.p2pRttMs, 22);
  assert.equal(menuState.canRetryP2p, false);

  harness.localProxy.emitSnapshot(relayA, {
    gatewayId: relayA,
    state: "disconnected",
    peerFamily: null,
    rttMs: null,
    activeStreams: 0,
    hasAuthToken: true,
    lastError: "timeout",
  });
  await new Promise((resolve) => setImmediate(resolve));
  titlebar = await harness.ipcHandlers.get(IPC_CHANNELS.GET_TITLEBAR_STATE)();
  assert.equal(titlebar.connectionPath, "relay");
  assert.equal(titlebar.canRetryP2p, true);

  await harness.controller.retryP2p();
  assert.deepEqual(
    harness.localProxy.proxyCalls.filter(([action]) => action === "reconnect"),
    [["reconnect", relayA]],
  );

  // 切换到 Relay B 会注册 Relay B 并断开 Relay A。
  await harness.controller.activateGateway("relay-b");
  assert.ok(
    harness.localProxy.proxyCalls.some(
      ([action, id]) => action === "register" && id === relayB,
    ),
  );
  assert.ok(
    harness.localProxy.proxyCalls.some(
      ([action, id, reason]) => action === "disconnect" && id === relayA && reason === "gateway-switched",
    ),
  );

  // 后台健康探测对活动 Relay 空间通过本地代理目标探测。
  harness.controller.healthPollEnabled = true;
  await harness.controller.checkActiveGatewayHealth();
  assert.deepEqual(probeTargets.at(-1), [
    "https://relay.rcodex.org/gw-fedcba0987654321",
    "http://127.0.0.1:48787/gw-fedcba0987654321",
  ]);

  await harness.controller.shutdown();
  assert.deepEqual(harness.localProxy.proxyCalls.at(-1), ["close"]);
});

test("deriveP2pPresentation 边界枚举映射正确", () => {
  assert.deepEqual(
    deriveP2pPresentation("https://office.example.com", "connected", { state: "connected" }),
    { connectionPath: "direct", p2pFamily: null, p2pRttMs: null, canRetryP2p: false },
  );
  assert.deepEqual(
    deriveP2pPresentation(
      "https://relay.rcodex.org/gw-1234567890abcdef",
      "connected",
      { state: "reconnecting", peerFamily: "ipv4", rttMs: null, hasAuthToken: true },
    ),
    { connectionPath: "punching", p2pFamily: "ipv4", p2pRttMs: null, canRetryP2p: true },
  );
  assert.deepEqual(
    deriveP2pPresentation(
      "https://relay.rcodex.org/gw-1234567890abcdef",
      "error",
      { state: "connected", peerFamily: "ipv6", rttMs: 18, hasAuthToken: true },
    ),
    { connectionPath: "relay", p2pFamily: "ipv6", p2pRttMs: 18, canRetryP2p: false },
  );
});

test("直连 Gateway 不初始化 GatewayLocalProxy 且后台最小化超时触发低功耗信号", async () => {
  const harness = createHarness(configWithGateways("office"), {
    healthPollEnabled: true,
    backgroundLowPowerDelayMs: 30,
  });
  await harness.controller.start();
  const win = harness.consoleWindows[0];
  const contents = harness.controller.consoleContents(win);
  assert.ok(win);
  assert.ok(contents);

  // 1. 直连模式不得拉起 GatewayLocalProxy / P2pTunnelClient
  assert.equal(harness.controller.gatewayLocalProxy, null);
  assert.equal(harness.localProxy.proxyCalls.length, 0);

  // 2. minimize 未超时前 restore 应取消低功耗触发
  win.minimized = true;
  win.emit("minimize");
  await new Promise((r) => setTimeout(r, 12));
  win.minimized = false;
  win.emit("restore");
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(
    contents.sent.filter(([ch]) => ch === IPC_EVENTS.LOW_POWER_MODE).length,
    0,
  );

  // 3. hide 超过阈值后向 Console 发送 low-power-mode=true；show 恢复时解除
  win.visible = false;
  win.emit("hide");
  await new Promise((r) => setTimeout(r, 55));
  const powerSignals = contents.sent.filter(([ch]) => ch === IPC_EVENTS.LOW_POWER_MODE);
  assert.deepEqual(powerSignals, [
    [IPC_EVENTS.LOW_POWER_MODE, { active: true, reason: "background_idle" }],
  ]);

  win.visible = true;
  win.emit("show");
  const allPowerSignals = contents.sent.filter(([ch]) => ch === IPC_EVENTS.LOW_POWER_MODE);
  assert.deepEqual(allPowerSignals, [
    [IPC_EVENTS.LOW_POWER_MODE, { active: true, reason: "background_idle" }],
    [IPC_EVENTS.LOW_POWER_MODE, { active: false, reason: "window_resumed" }],
  ]);

  await harness.controller.shutdown();
});

test("局域网断开回退、复探合并并切回，同一 Console 不重新加载", async (t) => {
  const config = configWithGateways();
  const lan = config.gateways[0].lanOrigin = "http://lan.local";
  const proxy = createMockGatewayLocalProxy();
  const routes = [];
  proxy.registerProfile = (_, useLan) => {
    routes.push(useLan);
    return "http://127.0.0.1:48787/gw-0123456789abcdef";
  };
  let reachable = true;
  const probes = [];
  const { controller, consoleWindows } = createHarness(config, {
    gatewayLocalProxy: proxy,
    probe: async (origin, options) => {
      probes.push(origin);
      if (origin === lan) {
        assert.equal(options.timeoutMs, 1500);
        if (!reachable) throw new Error("timeout");
      }
      return { origin, gatewayName: "Office", latencyMs: origin === lan ? 4 : 38 };
    },
  });
  t.after(() => controller.shutdown());
  await controller.start();
  assert.equal((await controller.getTitlebarState()).connectionPath, "lan");
  const base = controller.effectiveConsoleOrigin();
  reachable = false;
  controller.healthPollEnabled = true;
  await controller.checkActiveGatewayHealth();
  controller.healthPollEnabled = false;
  assert.equal((await controller.getGatewayMenuState()).canRetryLan, true);
  reachable = true;
  const retry = controller.retryLan();
  assert.equal(controller.retryLan(), retry);
  assert.equal((await retry).ok, true);
  assert.deepEqual(probes, [lan, lan, config.gateways[0].origin, lan]);
  assert.deepEqual(routes, [true, false, true]);
  assert.equal(controller.effectiveConsoleOrigin(), base);
  assert.equal(consoleWindows[0].urls.length, 1);
  assert.equal((await controller.getGatewayMenuState()).connectionHost, "lan.local");
});

test("仅用局域网不回退，仅主地址跳过局域网，关闭弹窗取消并行测速", async (t) => {
  const config = configWithGateways();
  const profile = config.gateways[0];
  profile.lanOrigin = "http://lan.local";
  profile.connectionMode = "lan_only";
  const calls = [];
  const proxy = createMockGatewayLocalProxy();
  proxy.registerProfile = () => "http://127.0.0.1:48787/gw-0123456789abcdef";
  const { controller, ipcHandlers } = createHarness(config, {
    gatewayLocalProxy: proxy,
    probe: async (origin) => {
      calls.push(origin);
      if (origin === profile.lanOrigin) throw new Error("timeout");
      return { origin, gatewayName: "Office" };
    },
  });
  t.after(() => controller.shutdown());
  await controller.start();
  assert.deepEqual(calls, [profile.lanOrigin]);
  const testGateway = ipcHandlers.get(IPC_CHANNELS.TEST_GATEWAY);
  assert.equal(await testGateway({ sender: {} }, profile), null);
  const original = controller.probe;
  const signals = [];
  controller.probe = (_, { signal }) => new Promise((resolve) => {
    signals.push(signal);
    signal.addEventListener("abort", () => resolve({ latencyMs: 1 }), { once: true });
  });
  const pending = testGateway({ sender: controller.spaceModalView.webContents }, profile);
  assert.equal(testGateway({ sender: controller.spaceModalView.webContents }, profile), pending);
  assert.equal(signals.length, 2);
  controller.destroySpaceModal();
  assert.ok(signals.every((signal) => signal.aborted));
  assert.equal(await pending, null);
  controller.probe = original;
  const saved = await controller.gatewayManager.saveGateway({ ...profile, connectionMode: "primary_only" });
  assert.equal(saved.ok, true);
  assert.deepEqual(calls, [profile.lanOrigin, profile.origin]);
  assert.equal((await controller.retryLan()).ok, false);
});

test("切换首帧广播目标，探测失败保留原工作台，重试清除错误", async () => {
  const { controller, getConfig, consoleWindows } = createHarness(configWithGateways());
  await controller.start();
  const original = controller.consoleContents();
  let rejectProbe;
  controller.probe = () => new Promise((_, reject) => { rejectProbe = reject; });
  const switching = controller.activateGateway("home", "Home");
  await new Promise(setImmediate);
  const [, pending] = consoleWindows[0].webContents.sent.at(-1);
  assert.equal(pending.connectionStatus, "connecting");
  assert.deepEqual(pending.switchingTargetGateway, { id: "home", name: "Home" });
  rejectProbe(new Error("超时"));
  assert.equal((await switching).ok, false);
  assert.equal(controller.consoleContents(), original);
  assert.equal(getConfig().activeGatewayId, "office");
  assert.equal(controller.spaceModalView, null);
  const state = await controller.getGatewayMenuState();
  assert.equal(state.connectionStatus, "connected");
  assert.deepEqual(state.lastSwitchError, { targetId: "home", targetName: "Home", message: "超时" });
  controller.probe = async () => ({ latencyMs: 24 });
  assert.equal((await controller.activateGateway("home")).ok, true);
  assert.equal((await controller.getTitlebarState()).lastSwitchError, null);
});

test("不同目标连续切换时丢弃忽略取消的迟到探测", async () => {
  const config = configWithGateways();
  config.gateways.push({ id: "lab", name: "Lab", origin: "https://lab.example.com" });
  const { controller, getConfig } = createHarness(config);
  await controller.start();
  let release;
  controller.probe = (origin) => origin.includes("home")
    ? new Promise((resolve) => { release = resolve; }) : Promise.resolve({ latencyMs: 17 });
  const first = controller.activateGateway("home");
  await new Promise(setImmediate);
  assert.equal((await controller.activateGateway("lab")).ok, true);
  release({ latencyMs: 400 });
  assert.equal((await first).error.code, "cancelled");
  assert.equal(getConfig().activeGatewayId, "lab");
  assert.equal((await controller.getTitlebarState()).connectionLatencyMs, 17);
});

test("菜单测速只测已保存地址，中止不覆盖延迟，切空间取消在途测速", async () => {
  const { controller } = createHarness(configWithGateways());
  await controller.start();
  controller.probe = async () => ({ latencyMs: 22 });
  assert.equal((await controller.measureMenuGateway()).primary, 22);
  assert.equal((await controller.getTitlebarState()).connectionLatencyMs, 22);
  let signal;
  controller.probe = (origin, options) => new Promise((resolve) => {
    signal = options.signal;
    signal.addEventListener("abort", () => resolve({ latencyMs: 99 }));
  });
  const pending = controller.measureMenuGateway();
  await new Promise(setImmediate);
  assert.equal(await controller.measureMenuGateway(), null);
  controller.probe = async () => ({ latencyMs: 8 });
  const switching = controller.activateGateway("home");
  assert.equal(signal.aborted, true);
  assert.equal(await pending, null);
  await switching;
  assert.equal((await controller.getTitlebarState()).connectionLatencyMs, 8);
});
