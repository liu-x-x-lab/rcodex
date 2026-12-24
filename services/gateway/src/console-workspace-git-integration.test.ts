import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createConsoleState } from "./console-assets/console-state.js";
import { createSessionTabsState, openSessionTab } from "./console-assets/console-session-tabs.js";
import { createConsoleI18n } from "./console-assets/console-i18n.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

const asset = (name: string) => fs.readFileSync(new URL("./console-assets/" + name, import.meta.url), "utf8");

test("Console文件/详情/Git顺序与共享侧栏语义", () => {
  const html = asset("index.html");
  assert.ok(html.indexOf('id="sessionFilesToggle"') < html.indexOf('id="sessionDrawerToggle"'));
  assert.ok(html.indexOf('id="sessionDrawerToggle"') < html.indexOf('id="sessionGitToggle"'));
  assert.match(html, /id="sessionGitToggle"[^>]*aria-controls="sessionDrawer"/);
  assert.match(html, /id="sessionGitPanel"/);
  assert.match(html, /id="sessionGitFilesList"[^>]*tabindex="0"/);
  assert.match(html, /id="sessionGitHistoryList"[^>]*tabindex="0"/);
  assert.match(html, /console-workspace-git.css\?v=console-workspace-git-20261008/);
});

test("Console Git侧栏选择按会话保存且退出清理缓存", () => {
  const state = createConsoleState({ storage: { getItem: () => null } });
  assert.equal(state.sessionSidePanel, null);
  const tabs = createSessionTabsState();
  const tab = openSessionTab(tabs, { id: "session-one" }).tab;
  assert.equal(tab.sidePanel, "details");
  const main = readConsoleCoreJs();
  assert.match(main, /\["sessionSidePanel", "sidePanel"\]/);
  assert.match(main, /workspaceGitController\.clear\(\)/);
  assert.match(main, /workspaceGitController\.deactivate\(\)/);
  assert.match(main, /sessionSidePanel === "git"/);
  assert.match(main, /function closeSessionSidePanel\(/);
  assert.doesNotMatch(main, /state\.sessionDrawerOpen|state\.sessionFilePaneOpen/);
});

test("Git渲染不使用innerHTML，消息路径不重新分组Git文件", () => {
  const view = asset("console-workspace-git-view.js");
  assert.equal(/innerHTML|insertAdjacentHTML/.test(view), false);
  assert.match(view, /textContent/);
  assert.match(view, /lastFiles/);
  assert.match(view, /lastHistory/);
  assert.match(view, /scrollTop/);
  assert.match(view, /aria-selected/);
  const main = readConsoleCoreJs();
  assert.match(main, /function syncWorkspaceGitPanel/);
});

test("Git新文案提供明确英文且不混用默认分支", () => {
  const i18n = createConsoleI18n({ localStorage: { getItem: () => "en", setItem() {} } });
  i18n.setLocale("en");
  const sources = [
    "Git 信息", "刷新 Git 信息", "变更文件", "提交记录", "已暂存", "未暂存", "未跟踪",
    "分离 HEAD", "仓库暂无提交记录。", "当前工作区不是 Git 仓库。",
    "当前没有文件变化。", "仅展示部分数据，请在本机查看完整结果。",
    "文件状态已变化，请刷新。", "提交记录已变化，请刷新。", "正在读取 Git 状态",
    "正在读取提交记录", "无法读取 Git 数据，请重试。", "类型变化",
    "关闭侧栏", "查看 Git 文件变更", "查看 Git 提交记录",
    "变更分组", "已加载 {count} 条提交", "已读取 {count} 个文件",
  ];
  for (const source of sources) assert.notEqual(i18n.t(source), source, source);
});
