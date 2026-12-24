import { fileURLToPath } from "node:url";

const MENU_HTML_PATH = fileURLToPath(new URL("./menu/index.html", import.meta.url));
const MENU_PRELOAD_PATH = fileURLToPath(new URL("./menu-preload.cjs", import.meta.url));

export const MENU_WIDTH = 320;
export const MENU_HEIGHT = 520;

const TITLEBAR_HEIGHT = 40;
const MENU_GAP = 4;
const WINDOWS_CAPTION_AREA_WIDTH = 146;
const MACOS_RIGHT_INSET = 8;

function clamp(value, minimum, maximum) {
  return Math.min(Math.max(value, minimum), maximum);
}

export function calculateTitlebarMenuBounds(
  parentBounds,
  workArea,
  platform = process.platform,
) {
  const width = Math.min(MENU_WIDTH, workArea.width);
  const height = Math.min(MENU_HEIGHT, workArea.height);
  const rightInset = platform === "darwin"
    ? MACOS_RIGHT_INSET
    : WINDOWS_CAPTION_AREA_WIDTH;
  const desiredX = parentBounds.x + parentBounds.width
    - rightInset - width;
  const desiredY = parentBounds.y + TITLEBAR_HEIGHT + MENU_GAP;
  return {
    x: clamp(desiredX, workArea.x, workArea.x + workArea.width - width),
    y: clamp(desiredY, workArea.y, workArea.y + workArea.height - height),
    width,
    height,
  };
}

export function buildTitlebarMenuWindowOptions(options = {}) {
  return {
    title: "rCodex",
    parent: options.parent,
    width: MENU_WIDTH,
    height: MENU_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    movable: false,
    show: false,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      preload: options.preloadPath || MENU_PRELOAD_PATH,
    },
  };
}

export function createTitlebarMenuWindow(options = {}) {
  const Window = options.BrowserWindow;
  if (!Window) throw new TypeError("createTitlebarMenuWindow 需要 BrowserWindow。");
  if (!options.parent) throw new TypeError("createTitlebarMenuWindow 需要父窗口。");
  if (!options.screen) throw new TypeError("createTitlebarMenuWindow 需要 screen。");

  const parentBounds = options.parent.getBounds();
  const display = options.screen.getDisplayMatching(parentBounds);
  const window = new Window(buildTitlebarMenuWindowOptions(options));
  window.setBounds(calculateTitlebarMenuBounds(
    parentBounds,
    display.workArea,
    options.platform || process.platform,
  ));

  const dismiss = () => {
    if (!window.isDestroyed?.()) window.destroy();
  };
  const parentEvents = ["move", "resize", "minimize", "maximize", "unmaximize", "closed"];
  for (const eventName of parentEvents) options.parent.on(eventName, dismiss);

  window.once("ready-to-show", () => {
    if (window.isDestroyed?.()) return;
    window.show();
    window.focus();
  });
  window.on("blur", dismiss);
  window.webContents.on("render-process-gone", dismiss);
  window.once("closed", () => {
    for (const eventName of parentEvents) {
      options.parent.removeListener(eventName, dismiss);
    }
    options.onClosed?.();
  });
  window.loadPromise = window.loadFile(options.menuHtmlPath || MENU_HTML_PATH);
  window.loadPromise.catch(() => dismiss());
  return window;
}
