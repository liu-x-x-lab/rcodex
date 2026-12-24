import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { typographyRoles } from '../scripts/check-console-typography.mjs';
import { readConsoleBaseCss } from './test-support/console-asset-helpers.test.js';
const asset = (name: string) => name === 'console.css'
  ? readConsoleBaseCss()
  : readFileSync(new URL('./console-assets/' + name, import.meta.url), 'utf8');
test('辅助、工具、正文和代码各自保留约定的字号与行高', () => {
  for (const role of ['content', 'control', 'name', 'code']) assert.deepEqual(typographyRoles[role], [13, 20]);
  assert.deepEqual(typographyRoles.reading, [15, 24]);
  assert.deepEqual(typographyRoles.meta, [12, 18]);
  assert.deepEqual(typographyRoles.section, [14, 20]);
});
test('管理页样式在密度样式后加载且不改工作台结构', () => {
  const links = [...asset('index.html').matchAll(/<link[^>]+rel="stylesheet"[^>]+href="console\/([^?"]+)/g)].map(match => match[1]);
  const importance = ['console-density.css', 'console-admin-pages.css', 'console-extension-toolbar.css', 'console-admin-fields.css'];
  assert.deepEqual(links.filter(link => importance.includes(link)), importance);
  const css = asset('console-density.css');
  assert.doesNotMatch(css, /!important|zoom:|(?:^|[;{\s])transform:|content-visibility:/);
  assert.doesNotMatch(css, /\.session-workbench\s*\{/);
  assert.match(css, /@media \(hover: hover\) and \(pointer: fine\)/);
  assert.match(css, /@media \(any-pointer: coarse\)/);
});
test('管理页默认配置与连接，统计独立且原连接详情保持展开', () => {
  const html = asset('index.html');
  assert.doesNotMatch(html, /<button[^>]*data-view="workspaces"/);
  assert.match(html, /id="providerUsagePanel"[^>]*data-tool-panel="usage"[^>]*hidden>/);
  assert.match(html, /id="providerConfigPanel"[^>]*data-tool-panel="config"/);
  const system = html.split('id="view-system"')[1].split('id="view-providers"')[0];
  assert.match(system, /id="systemConnectionTab"[^>]*aria-selected="true"/);
  assert.match(system, /id="gatewaySecuritySection"[^>]*hidden>/);
  const groups = [...system.matchAll(/id="(gateway(?:Connection|Security|Diagnostics)Section)"/g)].map(match => match[1]);
  assert.deepEqual(groups, ['gatewayConnectionSection', 'gatewayDiagnosticsSection', 'gatewaySecuritySection']);
  assert.match(asset('console-admin-pages.css'), /\.console-admin-page \.provider-strip\s*\{[^}]*max-height: min\(66vh, 720px\);[^}]*overflow-y: auto/);
  assert.match(asset('console-connection-page.js'), /let connectionDetailsExpanded = true/);
  assert.match(asset('console-relay-access.js'), /let detailsExpanded = true/);
});
test('保留长消息跳过布局与最新20条真实布局', () => {
  const css = asset('console.css');
  assert.match(css, /\.session-message-list > \.session-message\s*\{[^}]*content-visibility: auto/);
  assert.match(css, /nth-last-child\(-n \+ 20\)\s*\{[^}]*content-visibility: visible/);
});
