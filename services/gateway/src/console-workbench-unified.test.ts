import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

const consoleAssetsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "console-assets",
);

function readAsset(name: string): string {
  return fs.readFileSync(path.join(consoleAssetsDir, name), "utf8");
}

test("index.html 在会话样式之后引入统一工作台样式表", () => {
  const html = readAsset("index.html");
  const convIndex = html.indexOf("console/console-claw-conversation.css");
  const unifiedIndex = html.indexOf("console/console-workbench-unified.css");
  assert.ok(convIndex > 0, "缺少 console-claw-conversation.css");
  assert.ok(unifiedIndex > convIndex, "console-workbench-unified.css 必须排在会话样式之后");
});

test("openclaw 根色板与会话页中性灰白/炭灰体系统一，避免切页串色", () => {
  const clawCss = readAsset("console-claw.css");
  const convCss = readAsset("console-claw-conversation.css");
  assert.match(clawCss, /--canvas:\s*#f8f8f8\b/);
  assert.match(clawCss, /--console-rail:\s*#f0f0f0\b/);
  assert.match(clawCss, /--primary:\s*#2563eb\b/);
  assert.match(clawCss, /--canvas:\s*#1b1b1b\b/);
  assert.match(clawCss, /--console-rail:\s*#242424\b/);
  assert.match(clawCss, /--primary:\s*#60a5fa\b/);
  assert.match(convCss, /--chat-accent:\s*#2563eb\b/);
  assert.match(convCss, /--chat-accent:\s*#60a5fa\b/);
});

test("统一工作台样式定义 258px 同构侧栏、44px 页头与会话同款曲线纹理画布", () => {
  const css = readAsset("console-workbench-unified.css");
  assert.match(css, /\.console-workbench\b/);
  assert.match(css, /grid-template-columns:\s*258px minmax\(0,\s*1fr\)/);
  assert.match(css, /\.console-workbench-sidebar\b/);
  assert.match(css, /var\(--chat-list\b/);
  assert.match(css, /var\(--chat-side-shadow\b/);
  assert.match(css, /\.console-workbench-main::before\b/);
  assert.match(css, /var\(--chat-pattern\)/);
  assert.match(css, /prefers-reduced-transparency:\s*reduce/);
});

test("左侧一级导航包含 7 项主视图且合并路由在 console.js 中兼容映射", () => {
  const html = readAsset("index.html");
  const navMatch = html.match(/<nav class="story-nav console-rail"[\s\S]*?<\/nav>/);
  assert.ok(navMatch, "缺少左侧主导航");
  const views = [...navMatch[0].matchAll(/data-view="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(views, ["sessions", "providers", "automation", "taskbots", "botgroups", "memory", "system"]);

  const consoleJs = readConsoleCoreJs();
  assert.match(consoleJs, /extensions:\s*"providers"/);
  assert.match(consoleJs, /notifications:\s*"automation"/);
  assert.match(consoleJs, /syncProviderTab\(/);
  assert.match(consoleJs, /syncAutomationTab\(/);
});

test("模型与扩展采用同构两栏工作台，合并原扩展中心并保留全部业务 ID", () => {
  const html = readAsset("index.html");
  assert.doesNotMatch(html, /<section id="view-extensions"/, "独立 #view-extensions 应合并入 #view-providers");
  const providersSection = html.match(/<section id="view-providers"[\s\S]*?<\/section>\s*<section id="view-(?:taskbots|memory)"/)?.[0] ?? "";
  assert.match(providersSection, /class="[^"]*console-workbench-page/);
  assert.match(providersSection, /class="console-workbench provider-workbench"/);
  assert.match(providersSection, /id="providerConfigTab"[^>]*data-tool-tab="config"/);
  assert.match(providersSection, /id="providerUsageTab"[^>]*data-tool-tab="usage"/);
  assert.match(providersSection, /id="providerExtensionsTab"[^>]*data-tool-tab="extensions"/);
  assert.match(providersSection, /id="providerExtensionsPanel"[^>]*data-tool-panel="extensions"/);
  assert.match(providersSection, /id="extensionSourceSwitcher"/);
  assert.match(providersSection, /id="extensionList"/);
  assert.match(providersSection, /id="providerStrip"/);
  assert.match(providersSection, /id="modelReasoningTrigger"/);
  assert.match(providersSection, /id="addProviderButton"/);
});

test("自动化采用同构两栏工作台，合并原通知渠道并保留任务与渠道业务 ID", () => {
  const html = readAsset("index.html");
  const automationSection = html.match(/<section id="view-automation"[\s\S]*?<\/section>\s*<section id="view-health"/)?.[0] ?? "";
  assert.match(automationSection, /class="[^"]*console-workbench-page/);
  assert.match(automationSection, /class="console-workbench automation-workbench"/);
  assert.match(automationSection, /data-tool-tab="tasks"/);
  assert.match(automationSection, /data-tool-tab="runs"/);
  assert.match(automationSection, /data-tool-tab="notifications"/);
  assert.match(automationSection, /id="scheduleTasksPanel"[^>]*data-tool-panel="tasks"/);
  assert.match(automationSection, /id="scheduleRunsPanel"[^>]*data-tool-panel="runs"/);
  assert.match(automationSection, /id="gatewayNotificationSection"[^>]*data-tool-panel="notifications"/);
  assert.match(automationSection, /id="gatewayChannelList"/);
  assert.match(automationSection, /id="scheduleTaskList"/);

  const systemSection = html.match(/<section id="view-system"[\s\S]*?<\/section>\s*<section id="view-providers"/)?.[0] ?? "";
  assert.doesNotMatch(systemSection, /id="gatewayNotificationSection"/, "通知服务应从系统页迁入自动化页");
});

test("记忆页升级为全视口记忆星系工作台，顶部悬浮精简导航与操作条且画布无遮挡", () => {
  const html = readAsset("index.html");
  assert.match(html, /<section id="view-memory"[^>]*console-workbench-page/);
  const memoryJs = readAsset("console-memory.js");
  assert.match(memoryJs, /memory-workbench memory-fullscreen/);
  assert.match(memoryJs, /memory-workbench-main/);
  assert.match(memoryJs, /memory-floating-nav/);
  assert.match(memoryJs, /console-memory-galaxy\.js\?v=[^"']*memory-galaxy-unified-20261125-v2/);
  const memoryCss = readAsset("console-memory.css");
  assert.match(memoryCss, /\.galaxy-header\s*\{/);
  assert.doesNotMatch(memoryCss, /calc\(100dvh - 104px\)/, "不再残留旧顶栏时代的 104px 底部空白");
});

test("系统页采用同构两栏工作台，仅保留 3 大分区，Gateway 版本与退出按钮收至侧栏底部", () => {
  const html = readAsset("index.html");
  const systemSection = html.match(/<section id="view-system"[\s\S]*?<\/section>\s*<section id="view-providers"/)?.[0] ?? "";
  assert.match(systemSection, /class="[^"]*console-workbench-page/);
  assert.match(systemSection, /class="console-workbench system-workbench"/);
  const tabMatches = [...systemSection.matchAll(/data-tool-tab="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabMatches, ["connection", "diagnostics", "security"]);
  assert.match(systemSection, /class="console-workbench-sidebar-footer[\s\S]*id="systemGatewayVersion"[\s\S]*id="logoutButton"/);
});

test("8 处遗留弹窗与菜单统一采用会话浮层表面、描边、圆角与阴影规范", () => {
  const unifiedCss = readAsset("console-workbench-unified.css");
  const adminCss = readAsset("console-admin-pages.css");
  assert.doesNotMatch(adminCss, /#bbb/, "Codex 导入对话框不应硬编码 #bbb 边框");
  for (const selector of [
    ".session-action-menu",
    ".session-workspace-picker-card",
    ".workspace-git-branches",
    ".codex-import-dialog",
    ".schedule-run-details",
    ".reply-web-dialog",
    ".image-feedback-dialog",
    ".handoff-dialog::backdrop",
    ".login-card",
  ]) {
    assert.ok(unifiedCss.includes(selector), `缺少统一换肤规则: ${selector}`);
  }
});
