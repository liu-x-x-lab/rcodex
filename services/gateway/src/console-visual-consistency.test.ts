import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  applySessionPrimarySectionState,
  loadCollapsedSessionPrimarySections,
  saveCollapsedSessionPrimarySections,
  sessionPrimarySectionKind,
} from "./console-assets/console-session-primary-collapse.js";
import { workspaceSessionGroups } from "./console-assets/console-utils.js";
import {readConsoleBaseCss, readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

const visualCss = readFileSync(
  new URL("./console-assets/console-visual-consistency.css", import.meta.url),
  "utf8",
);
const consoleCss = readConsoleBaseCss();
const schedulesCss = readFileSync(
  new URL("./console-assets/console-schedules.css", import.meta.url),
  "utf8",
);
const consoleHtml = readFileSync(
  new URL("./console-assets/index.html", import.meta.url),
  "utf8",
);
const consoleSource = readConsoleCoreJs();

test("Console 顶部菜单取消彩色底线，保留选中背景和图标高亮", () => {
  const selectedRules = [...consoleCss.matchAll(/\.tab-button\[aria-selected="true"\]\s*\{([^}]*)\}/g)];
  assert.equal(selectedRules.length, 1);
  assert.match(selectedRules[0][1], /box-shadow:\s*none;/);
  assert.match(selectedRules[0][1], /background:\s*var\(--surface-active\);/);
  assert.match(consoleCss, /\.tab-button\[aria-selected="true"\] svg\s*\{\s*color:\s*var\(--primary\);/);
  assert.match(consoleHtml, /console\.css\?v=[^"]*topbar-no-underline-20261030/);
});

test("Console 视觉一致性使用 Tab 式表面分层并保留必要控件边界", () => {
  assert.match(visualCss, /Console visual consistency 20260923/);
  assert.match(visualCss, /--workbench-panel-gap:\s*4px/);
  assert.match(visualCss, /--workbench-side-surface:/);
  assert.match(visualCss, /--workbench-edge-shadow:/);
  assert.match(visualCss, /--chrome-separator-shadow:/);
  assert.match(
    visualCss,
    /\.topbar\s*\{[^}]*padding-block:\s*11px;[^}]*border-bottom:\s*0;[^}]*box-shadow:\s*var\(--chrome-separator-shadow\);/s,
  );
  assert.match(
    visualCss,
    /\.topbar-version,\s*\.topbar-health-item\s*\{[^}]*border-left:\s*0;/s,
  );
  assert.match(
    visualCss,
    /\.session-workbench\s*\{[^}]*gap:\s*var\(--workbench-panel-gap\);[^}]*padding:\s*0;/s,
  );
  assert.match(
    visualCss,
    /\.session-list-pane,\s*\.session-detail-pane,\s*\.session-drawer\s*\{[^}]*border-radius:\s*0;/s,
  );
  assert.match(
    visualCss,
    /\.session-list-pane\s*\{[^}]*border-right:\s*0;[^}]*box-shadow:\s*var\(--workbench-left-shadow\);/s,
  );
  assert.match(
    visualCss,
    /\.session-detail-pane\s*\{[^}]*background:\s*var\(--console-content, var\(--surface-section\)\);[^}]*box-shadow:\s*var\(--workbench-center-shadow\);/s,
  );
  assert.match(
    visualCss,
    /\.session-drawer\s*\{[^}]*border-left:\s*0;[^}]*box-shadow:\s*var\(--workbench-right-shadow\);/s,
  );
  assert.match(
    visualCss,
    /\.session-drawer-header\s*\{[^}]*border-bottom:\s*0;[^}]*box-shadow:\s*var\(--chrome-separator-shadow\);/s,
  );
  assert.match(
    visualCss,
    /\.workspace-toolbar,\s*\.extension-toolbar\s*{[^}]*border-bottom:\s*0;/s,
  );
  assert.match(
    visualCss,
    /\.session-list-row\s*{[^}]*border-bottom:\s*0;[^}]*border-radius:\s*var\(--radius\);/s,
  );
  assert.match(
    visualCss,
    /\.gateway-section-heading\s*{[^}]*border-bottom:\s*0;/s,
  );
  assert.match(consoleCss, /\.session-list-pane\s*{[^}]*border-right:\s*1px solid var\(--border\);/s);

  assert.match(
    visualCss,
    /\.extension-tabs,\s*\.schedule-tabs\s*{[^}]*border:\s*0;[^}]*background:\s*var\(--surface-subtle\);/s,
  );
  assert.match(
    schedulesCss,
    /\.schedule-table-shell\s*{[^}]*border:\s*0;[^}]*border-radius:\s*var\(--radius-lg\);/s,
  );
  assert.match(
    visualCss,
    /\.schedule-task-row,\s*\.schedule-run-row\s*{[^}]*border-bottom:\s*0;/s,
  );

  assert.match(
    consoleHtml,
    /console\/console-visual-consistency\.css\?v=console-visual-consistency-20260929-tabbed-workbench/,
  );
  assert.match(
    consoleHtml,
    /console\/console-session-primary-collapse\.js\?v=console-session-primary-collapse-20260923/,
  );
});

test("Console 紧凑顶栏和侧栏不会恢复结构分割线", () => {
  assert.match(
    visualCss,
    /@media \(max-width:\s*1500px\)[\s\S]*?\.topbar-runtime-strip\.is-open\s*\{[^}]*gap:\s*4px;/,
  );
  assert.match(
    visualCss,
    /\.topbar-runtime-strip \.topbar-version\s*\{[^}]*border-bottom:\s*0;/s,
  );
  assert.match(
    visualCss,
    /\.topbar-runtime-strip \.topbar-health-strip\s*\{[^}]*gap:\s*4px;/s,
  );
  assert.match(
    visualCss,
    /\.topbar-runtime-strip \.topbar-health-item,\s*\.topbar-runtime-strip \.topbar-health-item:first-child\s*\{[^}]*border-top:\s*0;/s,
  );
  assert.match(
    visualCss,
    /@media \(max-width:\s*1100px\)[\s\S]*?\.session-workbench\.session-layout-compact \.session-list-pane\s*\{[^}]*border-right:\s*0;/,
  );
});

test("Console Plan 与会话消息使用同一阅读列", () => {
  assert.match(
    visualCss,
    /\.session-plan-panel\s*\{[^}]*width:\s*min\(820px,\s*calc\(100% - 32px\)\);[^}]*margin:\s*8px auto 0;/s,
  );
  assert.match(
    consoleCss,
    /\.session-message-list,\s*\.session-history-control\s*\{[^}]*width:\s*min\(820px,\s*100%\);/s,
  );
});

test("Console Gateway 连接区按内容撑开并避免二维码被裁切", () => {
  assert.match(
    visualCss,
    /\.gateway-page\s*\{[^}]*grid-auto-rows:\s*max-content;/s,
  );
  assert.match(
    visualCss,
    /\.gateway-section-block\s*\{[^}]*overflow:\s*hidden;/s,
  );
});

test("Console 研发项目仅在存在进行中会话时高亮文件夹", () => {
  const groups = workspaceSessionGroups([
    { id: "running", workspacePath: "/data/running", status: "running" },
    { id: "starting", workspacePath: "/data/starting", status: "starting" },
    { id: "waiting", workspacePath: "/data/waiting", status: "waiting-approval" },
    { id: "resumable", workspacePath: "/data/resumable", status: "completed", canResume: true },
  ]);
  const byPath = new Map(groups.map((group) => [group.workspacePath, group]));

  assert.equal(byPath.get("/data/running")?.hasRunningSession, true);
  assert.equal(byPath.get("/data/starting")?.hasRunningSession, true);
  assert.equal(byPath.get("/data/waiting")?.hasRunningSession, false);
  assert.equal(byPath.get("/data/resumable")?.hasRunningSession, false);
  assert.match(
    consoleSource,
    /session-workspace-group\$\{group\.hasRunningSession \? " has-running-session" : ""\}/,
  );
  assert.match(
    visualCss,
    /\.session-workspace-group\.has-running-session \.session-workspace-folder-icon\s*\{[^}]*color:\s*var\(--primary\);/s,
  );
});

test("Console 对话与研发主分区支持持久化收起并保留可访问状态", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const collapsed = new Set(["conversation", "development", "invalid"]);
  saveCollapsedSessionPrimarySections(storage, collapsed);
  assert.deepEqual(
    [...loadCollapsedSessionPrimarySections(storage)],
    ["conversation", "development"],
  );

  const attributes = new Map();
  const classNames = new Set();
  const head = {
    dataset: {},
    setAttribute: (key, value) => attributes.set(key, value),
  };
  const body = { id: "", hidden: false };
  const section = {
    dataset: {},
    classList: {
      toggle: (key, enabled) => enabled ? classNames.add(key) : classNames.delete(key),
    },
    querySelector: (selector) => {
      if (selector === ".session-primary-conversation-list") return {};
      if (selector === ":scope > .session-primary-head") return head;
      if (selector === ":scope > .session-primary-body") return body;
      return null;
    },
  };

  assert.equal(sessionPrimarySectionKind(section), "conversation");
  assert.equal(applySessionPrimarySectionState(section, new Set(["conversation"])), "conversation");
  assert.equal(classNames.has("collapsed"), true);
  assert.equal(attributes.get("role"), "button");
  assert.equal(attributes.get("tabindex"), "0");
  assert.equal(attributes.get("aria-expanded"), "false");
  assert.equal(attributes.get("aria-controls"), "sessionPrimaryBody-conversation");
  assert.equal(body.hidden, true);
  assert.match(
    visualCss,
    /\.session-primary-section\s*{[^}]*border-top:\s*0;[^}]*border-radius:\s*var\(--radius-lg\);/s,
  );
  assert.match(
    visualCss,
    /\.session-workspace-head\s*{[^}]*border-bottom:\s*0;/s,
  );
});
