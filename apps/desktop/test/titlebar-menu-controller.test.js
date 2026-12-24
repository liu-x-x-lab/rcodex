import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { IPC_CHANNELS } from "../src/ipc-channels.js";
import { TitlebarMenuController } from "../src/titlebar-menu-controller.js";

class FakeIpcMain extends EventEmitter {
  constructor() {
    super();
    this.handlers = new Map();
  }

  handle(channel, handler) { this.handlers.set(channel, handler); }
  removeHandler(channel) { this.handlers.delete(channel); }
  invoke(channel, event, ...args) { return this.handlers.get(channel)(event, ...args); }
}

function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

function createHarness() {
  const ipcMain = new FakeIpcMain();
  const titlebarSender = {};
  const calls = [];
  const parent = new EventEmitter();
  parent.webContents = titlebarSender;
  parent.isDestroyed = () => false;
  const appController = {
    consoleWindow: parent,
    getGatewayMenuState: async () => ({
      activeGatewayId: "gateway-0",
      gateways: Array.from({ length: 10 }, (_, index) => ({
        id: `gateway-${index}`,
        name: `空间 ${index}`,
        origin: `https://gateway-${index}.example.com`,
        secret: "不应下发",
      })),
    }),
    activateGateway: async (id) => calls.push(["activate", id]),
    openNewGateway: async () => calls.push(["new"]),
    openConnectionSettings: async () => calls.push(["manage"]),
    reload: () => calls.push(["reload"]),
    forceReload: () => calls.push(["forceReload"]),
    resetZoom: () => calls.push(["resetZoom"]),
    zoomIn: () => calls.push(["zoomIn"]),
    zoomOut: () => calls.push(["zoomOut"]),
    commandWebContents: () => ({ getZoomLevel: () => 0.5 }),
  };
  const windows = [];
  const createMenuWindow = ({ onClosed }) => {
    const window = new EventEmitter();
    window.webContents = {};
    window.destroyed = false;
    window.isDestroyed = () => window.destroyed;
    window.destroy = () => {
      window.destroyed = true;
      onClosed?.();
    };
    windows.push(window);
    return window;
  };
  const controller = new TitlebarMenuController({
    ipcMain,
    appController: {
      ...appController,
    },
    app: { quit: () => calls.push(["quit"]) },
    updateController: {
      checkForUpdates: async (options) => calls.push(["checkUpdate", options]),
    },
    createMenuWindow,
  });
  controller.start();
  return { appController, calls, controller, ipcMain, titlebarSender, windows };
}

test("切换菜单 IPC 只接受当前标题栏 sender 且重复点击关闭", async () => {
  const harness = createHarness();

  harness.ipcMain.emit(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, { sender: {} });
  await tick();
  assert.equal(harness.windows.length, 0);

  harness.ipcMain.emit(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, {
    sender: harness.titlebarSender,
  });
  await tick();
  assert.equal(harness.windows.length, 1);

  harness.ipcMain.emit(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, {
    sender: harness.titlebarSender,
  });
  await tick();
  assert.equal(harness.windows[0].destroyed, true);
});

test("菜单状态最多下发 8 个清洗后的空间和当前缩放比例", async () => {
  const harness = createHarness();
  harness.ipcMain.emit(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, {
    sender: harness.titlebarSender,
  });
  await tick();
  const menuSender = harness.windows[0].webContents;
  const state = await harness.ipcMain.invoke(
    IPC_CHANNELS.GET_TITLEBAR_MENU_STATE,
    { sender: menuSender },
  );

  assert.equal(state.gateways.length, 8);
  assert.deepEqual(Object.keys(state.gateways[0]).sort(), ["id", "name", "origin"]);
  assert.equal(state.activeGatewayId, "gateway-0");
  assert.equal(state.zoomPercent, 110);
  await assert.rejects(() => harness.ipcMain.invoke(
    IPC_CHANNELS.GET_TITLEBAR_MENU_STATE,
    { sender: {} },
  ));
});

test("菜单动作使用固定白名单并校验激活空间 ID", async () => {
  const harness = createHarness();
  harness.ipcMain.emit(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, {
    sender: harness.titlebarSender,
  });
  await tick();
  const menuSender = harness.windows[0].webContents;
  await harness.ipcMain.invoke(
    IPC_CHANNELS.GET_TITLEBAR_MENU_STATE,
    { sender: menuSender },
  );

  await assert.rejects(() => harness.ipcMain.invoke(
    IPC_CHANNELS.RUN_TITLEBAR_MENU_ACTION,
    { sender: menuSender },
    "unknown",
  ));
  await assert.rejects(() => harness.ipcMain.invoke(
    IPC_CHANNELS.RUN_TITLEBAR_MENU_ACTION,
    { sender: menuSender },
    "activate",
    "missing",
  ));

  for (const [action, id] of [
    ["activate", "gateway-1"],
    ["new"],
    ["manage"],
    ["reload"],
    ["forceReload"],
    ["checkUpdate"],
    ["resetZoom"],
    ["zoomIn"],
    ["zoomOut"],
    ["quit"],
  ]) {
    harness.controller.closeMenu();
    harness.ipcMain.emit(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, {
      sender: harness.titlebarSender,
    });
    await tick();
    const sender = harness.windows.at(-1).webContents;
    await harness.ipcMain.invoke(
      IPC_CHANNELS.GET_TITLEBAR_MENU_STATE,
      { sender },
    );
    await harness.ipcMain.invoke(
      IPC_CHANNELS.RUN_TITLEBAR_MENU_ACTION,
      { sender },
      action,
      id,
    );
    assert.equal(harness.windows.at(-1).destroyed, true);
  }

  assert.deepEqual(harness.calls, [
    ["activate", "gateway-1"],
    ["new"],
    ["manage"],
    ["reload"],
    ["forceReload"],
    ["checkUpdate", { manual: true }],
    ["resetZoom"],
    ["zoomIn"],
    ["zoomOut"],
    ["quit"],
  ]);
});

test("Escape 关闭和 shutdown 只销毁菜单并注销 IPC", async () => {
  const harness = createHarness();
  harness.ipcMain.emit(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, {
    sender: harness.titlebarSender,
  });
  await tick();
  const menu = harness.windows[0];

  harness.ipcMain.emit(IPC_CHANNELS.DISMISS_TITLEBAR_MENU, {
    sender: menu.webContents,
  });
  assert.equal(menu.destroyed, true);

  harness.controller.shutdown();
  assert.equal(harness.ipcMain.handlers.size, 0);
  assert.equal(harness.ipcMain.listenerCount(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU), 0);
});

test("菜单状态透传并清洗 P2P 字段且支持 retry-p2p 动作", async () => {
  const ipcMain = new FakeIpcMain();
  const titlebarSender = {};
  const calls = [];
  const parent = new EventEmitter();
  parent.webContents = titlebarSender;
  parent.isDestroyed = () => false;
  const menuWindows = [];
  const controller = new TitlebarMenuController({
    ipcMain,
    appController: {
      consoleWindow: parent,
      getGatewayMenuState: async () => ({
        appVersion: "2.0.5",
        activeGatewayId: "relay-a",
        connectionStatus: "connected",
        connectionLatencyMs: 120.4,
        connectionPath: "p2p",
        p2pFamily: "ipv6",
        p2pRttMs: 22.6,
        canRetryP2p: true,
        gateways: [{
          id: "relay-a",
          name: "Relay A",
          origin: "https://relay.rcodex.org/gw-1234567890abcdef",
        }],
      }),
      retryP2p: async () => calls.push(["retry-p2p"]),
      commandWebContents: () => ({ getZoomLevel: () => 0 }),
    },
    app: { quit: () => {} },
    createMenuWindow: ({ onClosed }) => {
      const win = new EventEmitter();
      win.webContents = {};
      win.destroyed = false;
      win.isDestroyed = () => win.destroyed;
      win.destroy = () => {
        win.destroyed = true;
        onClosed?.();
      };
      menuWindows.push(win);
      return win;
    },
  });
  controller.start();

  ipcMain.emit(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, { sender: titlebarSender });
  await tick();
  const sender = menuWindows[0].webContents;
  const state = await ipcMain.invoke(IPC_CHANNELS.GET_TITLEBAR_MENU_STATE, { sender });

  assert.equal(state.connectionPath, "p2p");
  assert.equal(state.p2pFamily, "ipv6");
  assert.equal(state.p2pRttMs, 23);
  assert.equal(state.canRetryP2p, true);

  await ipcMain.invoke(IPC_CHANNELS.RUN_TITLEBAR_MENU_ACTION, { sender }, "retry-p2p");
  assert.deepEqual(calls, [["retry-p2p"]]);
  assert.equal(menuWindows[0].destroyed, true);
  controller.shutdown();
});

test("测速仅接受菜单 sender，原位执行，关闭取消，切换无需等回包", async () => {
  const { controller, titlebarSender, windows } = createHarness();
  let cancelled = false;
  controller.appController.measureMenuGateway = async () => ({ primary: 19 });
  controller.appController.cancelMenuTest = () => { cancelled = true; };
  controller.toggle(titlebarSender);
  const first = windows[0].webContents;
  await assert.rejects(controller.runMenuAction(titlebarSender, "measure"));
  assert.deepEqual(await controller.runMenuAction(first, "measure"), { primary: 19 });
  assert.equal(windows[0].destroyed, false);
  controller.dismissListener({ sender: first });
  assert.equal(cancelled, true);
  controller.toggle(titlebarSender);
  const sender = windows[1].webContents;
  await controller.getMenuState(sender);
  let finish;
  controller.appController.activateGateway = () => new Promise((resolve) => { finish = resolve; });
  const pending = controller.runMenuAction(sender, "activate", "gateway-1");
  assert.equal(windows[1].destroyed, true);
  controller.toggle(titlebarSender);
  finish();
  await pending;
  assert.equal(windows[2].destroyed, false);
});
