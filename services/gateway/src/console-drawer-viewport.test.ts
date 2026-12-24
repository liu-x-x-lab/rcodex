import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

const source = readConsoleCoreJs();
const functions = source.slice(source.indexOf('function syncCompactSessionLayout('), source.indexOf('function handleTabKeydown('));

test('调整视口不替用户切换、关闭或重新打开浮窗', () => {
  for (const panel of [null, 'files', 'details', 'usage', 'pending', 'git']) {
    const state = { view: 'sessions', sessionSidePanel: panel, sessionListCompactOpen: true };
    const context = vm.createContext({ state, renderSessionWorkbench() {} });
    context.ctx = context;
    vm.runInContext('let compactSessionViewportActive = false;\n' + functions, context);
    vm.runInContext('syncCompactSessionLayout(true); syncCompactSessionLayout(true);', context);
    assert.equal(state.sessionSidePanel, panel);
    assert.equal(state.sessionListCompactOpen, false);
    vm.runInContext('syncCompactSessionLayout(false);', context);
    assert.equal(state.sessionSidePanel, panel);
  }
});

test('五个会话工具入口仅图标且保留可访问名称', () => {
  const html = readFileSync(new URL('./console-assets/index.html', import.meta.url), 'utf8');
  for (const id of ['sessionFilesToggle', 'sessionDrawerToggle', 'sessionUsageToggle', 'sessionPendingToggle', 'sessionGitToggle']) {
    const button = html.match(new RegExp('<button id="' + id + '"[\\s\\S]*?</button>'))?.[0] || '';
    assert.match(button, /aria-label="[^"]+"/);
    assert.match(button, /<svg/);
    assert.doesNotMatch(button, /data-i18n="(?:文件|详情|Git)"/);
  }
});
