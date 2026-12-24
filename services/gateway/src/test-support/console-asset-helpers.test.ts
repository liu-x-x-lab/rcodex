import { readFileSync } from "node:fs";

/**
 * Console 基础样式表按 index.html 实际加载级联顺序拆分后的文件清单。
 */
export const CONSOLE_BASE_CSS_FILES = [
  "console.css",
  "console-shell-nav.css",
  "console-forms-and-charts.css",
  "console-session-workspace-picker.css",
  "console-session-import-workbench.css",
  "console-session-sidebar-list.css",
  "console-session-dialogs-plan.css",
  "console-session-messages.css",
  "console-session-events-and-agents.css",
  "console-session-composer.css",
  "console-session-drawer-markdown.css",
  "console-system-and-providers.css",
  "console-provider-dialogs-extensions.css",
  "console-responsive.css",
] as const;

/**
 * Console 核心脚本拆分后的 ES 模块文件清单（按注册顺序排列）。
 */
export const CONSOLE_CORE_JS_FILES = [
  "console.js",
  "console-core-elements.js",
  "console-core-animations.js",
  "console-core-shell.js",
  "console-core-gateway-tabs.js",
  "console-core-session-sidebar.js",
  "console-core-session-actions.js",
  "console-core-session-composer.js",
  "console-core-session-agents.js",
  "console-core-session-stage-render.js",
  "console-core-session-tools.js",
  "console-core-session-loader.js",
  "console-core-session-realtime.js",
  "console-core-dashboard-live.js",
  "console-core-session-create.js",
  "console-core-session-create-options.js",
  "console-core-workbench-controllers.js",
  "console-core-admin-controllers.js",
  "console-core-session-message-helpers.js",
  "console-core-session-events.js",
  "console-core-events-boot.js",
] as const;

const CONSOLE_ASSETS_DIR = new URL("../console-assets/", import.meta.url);

export function readConsoleAsset(fileName: string): string {
  return readFileSync(new URL(fileName, CONSOLE_ASSETS_DIR), "utf8");
}

/**
 * 按浏览器级联顺序读取完整 Console 基础样式表源码，供静态源码断言测试复用。
 */
export function readConsoleBaseCss(): string {
  return CONSOLE_BASE_CSS_FILES.map((fileName) => readConsoleAsset(fileName)).join("");
}

/**
 * 读取 Console 核心入口及全部拆分后的核心 ES 模块源码，供源码断言测试复用。
 */
export function readConsoleCoreJs(): string {
  return CONSOLE_CORE_JS_FILES.map((fileName) => readConsoleAsset(fileName)).join("\n");
}
