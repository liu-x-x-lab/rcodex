import assert from "node:assert/strict";
import test from "node:test";

import {
  attachConsoleView,
  buildConsoleViewOptions,
  buildConsoleWindowOptions,
  buildTitlebarOverlay,
  detachConsoleView,
  TITLEBAR_HEIGHT,
} from "../src/window-factory.js";
import {
  buildSpaceModalViewOptions,
  createSpaceModalView,
  destroySpaceModalView,
} from "../src/space-modal-view.js";

test("Console 宿主窗口只加载受限本地标题栏", () => {
  const options = buildConsoleWindowOptions({
    platform: "win32",
    bounds: { x: 10, y: 20, width: 1440, height: 900 },
    iconPath: "/tmp/rcodex.ico",
    titlebarPreloadPath: "/tmp/titlebar-preload.cjs",
  });

  assert.deepEqual(options.webPreferences, {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    preload: "/tmp/titlebar-preload.cjs",
  });
  assert.equal(options.title, "rCodex");
  assert.equal(options.titleBarStyle, "hidden");
  assert.equal(options.autoHideMenuBar, true);
  assert.equal(options.titleBarOverlay.height, TITLEBAR_HEIGHT);
  assert.equal(options.minWidth, 720);
  assert.equal(options.minHeight, 680);
  assert.equal(options.show, false);
});

test("macOS Console 保留原生窗口按钮并移除 Windows overlay", () => {
  const options = buildConsoleWindowOptions({
    platform: "darwin",
    bounds: { x: 10, y: 20, width: 1440, height: 900 },
    iconPath: "/tmp/rcodex.png",
    titlebarPreloadPath: "/tmp/titlebar-preload.cjs",
  });

  assert.equal(options.titleBarStyle, "hiddenInset");
  assert.deepEqual(options.trafficLightPosition, { x: 12, y: 12 });
  assert.equal("titleBarOverlay" in options, false);
  assert.equal(options.icon, "/tmp/rcodex.png");
});

test("远程 Console WebContentsView 使用显式分区且只注入固定主题 preload", () => {
  const options = buildConsoleViewOptions("persist:rcodex-console-relay-gw-1234567890abcdef");

  const { preload, ...preferences } = options.webPreferences;
  assert.deepEqual(preferences, {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    partition: "persist:rcodex-console-relay-gw-1234567890abcdef",
  });
  assert.match(preload, /console-theme-preload\.cjs$/);
});

test("Windows 原生标题栏按钮区域跟随系统浅色和深色模式", () => {
  assert.deepEqual(buildTitlebarOverlay(false), {
    color: "#f4f3ef",
    symbolColor: "#191918",
    height: TITLEBAR_HEIGHT,
  });
  assert.deepEqual(buildTitlebarOverlay(true), {
    color: "#121417",
    symbolColor: "#F0F2F4",
    height: TITLEBAR_HEIGHT,
  });
});

test("空间模态视图只允许受限 preload", () => {
  const options = buildSpaceModalViewOptions({
    preloadPath: "/tmp/space-modal-preload.cjs",
  });

  assert.deepEqual(options.webPreferences, {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    preload: "/tmp/space-modal-preload.cjs",
  });
});

test("空间模态默认 preload 使用 sandbox 兼容的 CommonJS 文件", () => {
  const options = buildSpaceModalViewOptions();

  assert.match(options.webPreferences.preload, /space-modal-preload\.cjs$/);
});

test("主窗口按需叠加 Console 和本地空间模态视图", async () => {
  const windows = [];
  const views = [];
  function fakeContents() {
    return {
      events: new Map(),
      on(name, handler) {
        this.events.set(name, handler);
      },
      async loadURL(value) {
        this.loadedUrl = value;
      },
      async loadFile(value) {
        this.loadedFile = value;
      },
      close() {
        this.closed = true;
      },
    };
  }

  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.events = new Map();
      this.webContents = fakeContents();
      this.contentSize = [1200, 760];
      this.childViews = [];
      this.contentView = {
        addChildView: (view) => {
          this.childViews = this.childViews.filter((item) => item !== view);
          this.childViews.push(view);
        },
        removeChildView: (view) => {
          this.childViews = this.childViews.filter((item) => item !== view);
        },
      };
      windows.push(this);
    }

    once(name, handler) {
      this.events.set(name, handler);
    }

    on(name, handler) {
      this.events.set(name, handler);
    }

    show() {}
    maximize() {}

    getContentSize() {
      return this.contentSize;
    }

    async loadFile(value) {
      this.loadedFile = value;
    }
  }

  class FakeWebContentsView {
    constructor(options) {
      this.options = options;
      this.webContents = fakeContents();
      views.push(this);
    }

    setBounds(value) {
      this.bounds = value;
    }
  }

  const { createConsoleWindow } = await import(
    "../src/window-factory.js"
  );
  const consoleWindow = createConsoleWindow({
    BrowserWindow: FakeWindow,
    WebContentsView: FakeWebContentsView,
    windowState: {
      bounds: { x: 0, y: 0, width: 1440, height: 900 },
      maximized: false,
    },
  });

  await consoleWindow.loadPromise;
  assert.equal(windows.length, 1);
  assert.match(windows[0].loadedFile, /titlebar[\\/]index\.html$/);
  assert.equal(consoleWindow.consoleView, null);

  attachConsoleView(consoleWindow, {
    WebContentsView: FakeWebContentsView,
    gatewayOrigin: "http://127.0.0.1:8787",
    partition: "persist:rcodex-console",
  });
  await consoleWindow.consoleLoadPromise;
  const consoleView = views[0];
  assert.equal(consoleView.webContents.loadedUrl, "http://127.0.0.1:8787/console");
  assert.equal(consoleWindow.consoleWebContents, consoleView.webContents);

  const spaceModal = createSpaceModalView({
    WebContentsView: FakeWebContentsView,
    parentWindow: consoleWindow,
  });
  await spaceModal.loadPromise;
  assert.match(spaceModal.webContents.loadedFile, /space-modal[\\/]index\.html$/);
  assert.deepEqual(consoleWindow.childViews, [consoleView, spaceModal]);
  assert.deepEqual(spaceModal.bounds, {
    x: 0,
    y: TITLEBAR_HEIGHT,
    width: 1200,
    height: 760 - TITLEBAR_HEIGHT,
  });
  assert.deepEqual(views[0].bounds, {
    x: 0,
    y: TITLEBAR_HEIGHT,
    width: 1200,
    height: 760 - TITLEBAR_HEIGHT,
  });

  windows[0].contentSize = [1500, 940];
  windows[0].events.get("resize")();
  assert.deepEqual(views[0].bounds, {
    x: 0,
    y: TITLEBAR_HEIGHT,
    width: 1500,
    height: 940 - TITLEBAR_HEIGHT,
  });
  assert.deepEqual(spaceModal.bounds, {
    x: 0,
    y: TITLEBAR_HEIGHT,
    width: 1500,
    height: 940 - TITLEBAR_HEIGHT,
  });

  destroySpaceModalView(consoleWindow, spaceModal);
  assert.deepEqual(consoleWindow.childViews, [consoleView]);
  assert.equal(spaceModal.webContents.closed, true);

  detachConsoleView(consoleWindow);
  assert.deepEqual(consoleWindow.childViews, []);
  assert.equal(consoleView.webContents.closed, true);

  const closingView = attachConsoleView(consoleWindow, {
    WebContentsView: FakeWebContentsView,
    gatewayOrigin: "http://127.0.0.1:8787",
    partition: "persist:rcodex-console",
  });
  await closingView.loadPromise;
  Object.defineProperty(consoleWindow, "contentView", {
    configurable: true,
    get() {
      throw new TypeError("Object has been destroyed");
    },
  });

  assert.doesNotThrow(() => windows[0].events.get("closed")());
  assert.equal(consoleWindow.consoleView, null);
  assert.equal(consoleWindow.consoleWebContents, null);
  assert.equal(consoleWindow.consoleLoadPromise, null);
  assert.equal(consoleWindow.loadConsoleURL, null);
  assert.notEqual(closingView.webContents.closed, true);
});
