import { fileURLToPath } from "node:url";

import { gatewayConsoleUrl } from "./gateway-url.js";
import { MIN_WINDOW_WIDTH } from "./window-state.js";

const TITLEBAR_HTML_PATH = fileURLToPath(new URL("./titlebar/index.html", import.meta.url));
const TITLEBAR_PRELOAD_PATH = fileURLToPath(new URL("./titlebar-preload.cjs", import.meta.url));
const CONSOLE_THEME_PRELOAD_PATH = fileURLToPath(new URL("./console-theme-preload.cjs", import.meta.url));
const ICON_PATH = fileURLToPath(new URL("../assets/rcodex.ico", import.meta.url));

export const TITLEBAR_HEIGHT = 40;

export function buildTitlebarOverlay(darkMode = false) {
  return {
    color: darkMode ? "#121417" : "#f4f3ef",
    symbolColor: darkMode ? "#F0F2F4" : "#191918",
    height: TITLEBAR_HEIGHT,
  };
}

export function buildConsoleWindowOptions(options = {}) {
  const bounds = options.bounds || {};
  const platform = options.platform || process.platform;
  const windowOptions = {
    title: "rCodex",
    x: bounds.x,
    y: bounds.y,
    width: bounds.width || 1440,
    height: bounds.height || 900,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: platform === "darwin" ? "hiddenInset" : "hidden",
    icon: options.iconPath || ICON_PATH,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      preload: options.titlebarPreloadPath || TITLEBAR_PRELOAD_PATH,
    },
  };
  if (platform === "darwin") {
    windowOptions.trafficLightPosition = options.trafficLightPosition || { x: 12, y: 12 };
  } else {
    windowOptions.titleBarOverlay = options.titlebarOverlay || buildTitlebarOverlay();
  }
  return windowOptions;
}

export function buildConsoleViewOptions(partition = "persist:rcodex-console") {
  return {
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      partition,
      preload: CONSOLE_THEME_PRELOAD_PATH,
    },
  };
}

function installCommonWindowEvents(window, options) {
  window.once("ready-to-show", () => {
    if (!window.isDestroyed?.()) {
      window.show();
    }
  });
  if (options.onClosed) {
    window.on("closed", options.onClosed);
  }
  if (options.onRendererGone) {
    window.webContents.on("render-process-gone", (_event, details) => {
      options.onRendererGone(details);
    });
  }
}

function contentBounds(window) {
  const [width, height] = window.getContentSize();
  return {
    x: 0,
    y: TITLEBAR_HEIGHT,
    width: Math.max(0, width),
    height: Math.max(0, height - TITLEBAR_HEIGHT),
  };
}

function raiseSpaceModal(window) {
  const view = window.spaceModalView;
  if (!view) return;
  window.contentView.removeChildView?.(view);
  window.contentView.addChildView(view);
}

export function attachConsoleView(window, options = {}) {
  const View = options.WebContentsView || window.WebContentsView;
  if (!View) throw new TypeError("attachConsoleView 需要 WebContentsView。");
  if (!options.gatewayOrigin) throw new TypeError("attachConsoleView 需要 Gateway origin。");

  if (window.consoleView) {
    window.consoleLoadPromise = window.loadConsoleURL(gatewayConsoleUrl(options.gatewayOrigin));
    window.consoleView.loadPromise = window.consoleLoadPromise;
    window.loadPromise = Promise.all([
      window.shellLoadPromise,
      window.consoleLoadPromise,
    ]).then(() => undefined);
    return window.consoleView;
  }

  const consoleView = new View(buildConsoleViewOptions(options.partition));
  const consoleWebContents = consoleView.webContents;
  window.contentView.addChildView(consoleView);
  window.consoleView = consoleView;
  window.consoleWebContents = consoleWebContents;
  window.loadConsoleURL = (url) => consoleWebContents.loadURL(url);

  if (options.onLoadFailure) {
    consoleWebContents.on(
      "did-fail-load",
      (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
        // 子框架和资源失败不应把整个客户端退回空间模态层。
        if (isMainFrame) {
          options.onLoadFailure({ errorCode, errorDescription, validatedUrl });
        }
      },
    );
  }
  if (options.onLoadSuccess) {
    consoleWebContents.on("did-finish-load", () => {
      options.onLoadSuccess({
        validatedUrl: consoleWebContents.getURL?.() || "",
      });
    });
  }
  if (options.onRendererGone) {
    consoleWebContents.on("render-process-gone", (_event, details) => {
      options.onRendererGone(details);
    });
  }

  window.layoutChildViews();
  raiseSpaceModal(window);
  window.consoleLoadPromise = window.loadConsoleURL(gatewayConsoleUrl(options.gatewayOrigin));
  consoleView.loadPromise = window.consoleLoadPromise;
  window.loadPromise = Promise.all([
    window.shellLoadPromise,
    window.consoleLoadPromise,
  ]).then(() => undefined);
  return consoleView;
}

export function detachConsoleView(window) {
  const view = window?.consoleView;
  if (!view) return;
  window.contentView.removeChildView?.(view);
  clearConsoleViewReferences(window);
  if (!view.webContents.isDestroyed?.()) {
    view.webContents.close();
  }
}

function clearConsoleViewReferences(window) {
  if (!window) return;
  window.consoleView = null;
  window.consoleWebContents = null;
  window.consoleLoadPromise = null;
  window.loadConsoleURL = null;
}

export function createConsoleWindow(options = {}) {
  const Window = options.BrowserWindow;
  if (!Window) throw new TypeError("createConsoleWindow 需要 BrowserWindow。");
  const View = options.WebContentsView;
  if (!View) throw new TypeError("createConsoleWindow 需要 WebContentsView。");

  const state = options.windowState || {};
  const window = new Window(buildConsoleWindowOptions({
    platform: options.platform,
    bounds: state.bounds,
    iconPath: options.iconPath,
    titlebarPreloadPath: options.titlebarPreloadPath,
    titlebarOverlay: options.titlebarOverlay,
  }));
  installCommonWindowEvents(window, {
    ...options,
    onRendererGone: options.onShellRendererGone || options.onRendererGone,
  });
  window.WebContentsView = View;
  window.consoleView = null;
  window.consoleWebContents = null;
  window.spaceModalView = null;
  window.layoutChildViews = () => {
    const bounds = contentBounds(window);
    window.consoleView?.setBounds(bounds);
    window.spaceModalView?.setBounds(bounds);
  };
  for (const eventName of ["resize", "maximize", "unmaximize"]) {
    window.on(eventName, window.layoutChildViews);
  }

  if (state.maximized) {
    window.maximize();
  }
  window.on("closed", () => {
    // closed 触发时原生窗口已经销毁，只能清理 JavaScript 引用。
    clearConsoleViewReferences(window);
  });

  window.shellLoadPromise = window.loadFile(options.titlebarHtmlPath || TITLEBAR_HTML_PATH);
  window.loadPromise = window.shellLoadPromise;
  if (options.gatewayOrigin) {
    attachConsoleView(window, {
      WebContentsView: View,
      gatewayOrigin: options.gatewayOrigin,
      onLoadFailure: options.onLoadFailure,
      onRendererGone: options.onConsoleRendererGone || options.onRendererGone,
    });
  }
  return window;
}
