import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import {
  buildTitlebarMenuWindowOptions,
  calculateTitlebarMenuBounds,
  createTitlebarMenuWindow,
  MENU_HEIGHT,
  MENU_WIDTH,
} from "../src/titlebar-menu-window.js";

test("标题栏菜单窗口保持受限且不进入任务栏", () => {
  const parent = {};
  const options = buildTitlebarMenuWindowOptions({
    parent,
    preloadPath: "/tmp/menu-preload.cjs",
  });

  assert.equal(options.parent, parent);
  assert.equal(options.width, MENU_WIDTH);
  assert.equal(options.height, MENU_HEIGHT);
  assert.equal(options.frame, false);
  assert.equal(options.transparent, true);
  assert.equal(options.backgroundColor, "#00000000");
  assert.equal(options.hasShadow, false);
  assert.equal(options.resizable, false);
  assert.equal(options.skipTaskbar, true);
  assert.equal(options.show, false);
  assert.deepEqual(options.webPreferences, {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    preload: "/tmp/menu-preload.cjs",
  });
});

test("菜单位置以标题栏按钮为锚点并限制在屏幕工作区", () => {
  assert.deepEqual(calculateTitlebarMenuBounds(
    { x: 100, y: 60, width: 1200, height: 760 },
    { x: 0, y: 0, width: 1920, height: 1040 },
    "win32",
  ), {
    x: 100 + 1200 - 146 - MENU_WIDTH,
    y: 104,
    width: MENU_WIDTH,
    height: MENU_HEIGHT,
  });

  assert.deepEqual(calculateTitlebarMenuBounds(
    { x: 10, y: 10, width: 500, height: 400 },
    { x: 200, y: 100, width: 420, height: 360 },
    "win32",
  ), {
    x: 200,
    y: 100,
    width: MENU_WIDTH,
    height: 360,
  });
});

test("macOS 菜单按窗口右缘定位", () => {
  assert.deepEqual(calculateTitlebarMenuBounds(
    { x: 100, y: 60, width: 1200, height: 760 },
    { x: 0, y: 0, width: 1920, height: 1040 },
    "darwin",
  ), {
    x: 100 + 1200 - 8 - MENU_WIDTH,
    y: 104,
    width: MENU_WIDTH,
    height: MENU_HEIGHT,
  });
});

test("菜单失焦、父窗口变化或渲染器异常时立即销毁", async () => {
  const created = [];
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.destroyed = false;
      this.webContents = new EventEmitter();
      this.webContents.isDestroyed = () => this.destroyed;
      created.push(this);
    }

    setBounds(bounds) { this.bounds = bounds; }
    loadFile(path) { this.loadedFile = path; return Promise.resolve(); }
    isDestroyed() { return this.destroyed; }
    show() { this.shown = true; }
    focus() { this.focused = true; }
    destroy() { this.destroyed = true; this.emit("closed"); }
  }
  class FakeParent extends EventEmitter {
    getBounds() { return { x: 100, y: 60, width: 1200, height: 760 }; }
  }
  const parent = new FakeParent();
  const screen = {
    getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
  };
  const menu = createTitlebarMenuWindow({ BrowserWindow: FakeWindow, parent, screen });
  await menu.loadPromise;

  menu.emit("ready-to-show");
  assert.equal(menu.shown, true);
  assert.equal(menu.focused, true);
  assert.match(menu.loadedFile, /menu[\\/]index\.html$/);

  menu.emit("blur");
  assert.equal(menu.destroyed, true);

  for (const eventName of ["move", "resize", "minimize", "maximize", "unmaximize", "closed"]) {
    const next = createTitlebarMenuWindow({ BrowserWindow: FakeWindow, parent, screen });
    parent.emit(eventName);
    assert.equal(next.destroyed, true, eventName);
  }

  const crashed = createTitlebarMenuWindow({ BrowserWindow: FakeWindow, parent, screen });
  crashed.webContents.emit("render-process-gone", {}, { reason: "crashed" });
  assert.equal(crashed.destroyed, true);
  assert.equal(created.length > 0, true);
});
