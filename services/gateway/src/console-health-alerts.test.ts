import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

class Element {
  children: Element[] = [];
  hidden = false;
  title = '';
  constructor(readonly name = 'div', readonly className = '', readonly textContent = '') {}
  append(...items: Element[]) { this.children.push(...items); }
  get childElementCount() { return this.children.length; }
  querySelectorAll(selector: string) { return this.children.filter(item => item.className.split(' ').includes(selector.slice(1))); }
  querySelector(selector: string) {
    const item = selector.startsWith('.')
      ? this.children.find(child => child.className.split(' ').includes(selector.slice(1)))
      : this.children.find(child => child.name === selector);
    return item ? {
      textContent: item.textContent,
      remove: () => { this.children = this.children.filter(child => child !== item); },
    } : null;
  }
  cloneNode() {
    const copy = new Element(this.name, this.className, this.textContent);
    copy.children = this.children.map(child => child.cloneNode());
    return copy;
  }
}

test('顶部仅常驻红色监控，降级、恢复或探针清空后移除，折叠内仍保留全部项目', () => {
  const source = readFileSync(new URL('./console-assets/console-health.js', import.meta.url), 'utf8');
  const elements = { topbarHealthStrip: new Element(), topbarHealthAlerts: new Element() };
  const context = vm.createContext({
    elements, state: {}, formatNumber: String, formatDateTime: String,
    el: (name: string, className: string, text: string) => new Element(name, className, text),
    clearNode: (node: Element) => { node.children = []; },
    isConsoleEnglish: () => false, t: (text: string) => text, tf: (text: string) => text,
  });
  vm.runInContext(source.replace(/^import .*\r?\n/, '').replaceAll('export function', 'function') +
    '\nconst controller = createHealthController({elements, state, formatNumber, formatDateTime, el, clearNode});', context);
  const render = (cpu: number, memory: number, disk: number, risk = false) => vm.runInContext(
    `controller.renderTopbarHealth({risks: ${risk ? '[{id:"memory-critical",tone:"risk"}]' : '[]'}, cpu: {usagePercent: ${cpu}}, memory: {usedPercent: ${memory}}, disks: [{usedPercent: ${disk}}]});`, context);
  render(90, 95, 95, true);
  assert.equal(elements.topbarHealthAlerts.childElementCount, 3);
  assert.equal(elements.topbarHealthAlerts.hidden, false);
  assert.equal(elements.topbarHealthStrip.childElementCount, 5);
  assert.equal(elements.topbarHealthAlerts.children[2].title, '风险 · 磁盘 95% · 未返回');
  render(80, 95, 85, true);
  assert.equal(elements.topbarHealthAlerts.childElementCount, 1);
  assert.equal(elements.topbarHealthAlerts.children[0].children[0].textContent, '内存');
  render(10, 30, 40);
  assert.equal(elements.topbarHealthAlerts.hidden, true);
  assert.equal(elements.topbarHealthAlerts.childElementCount, 0);
  render(95, 95, 95, true);
  vm.runInContext('controller.renderTopbarHealth(null);', context);
  assert.equal(elements.topbarHealthAlerts.hidden, true);
  assert.equal(elements.topbarHealthAlerts.childElementCount, 0);
  assert.equal(elements.topbarHealthStrip.childElementCount, 5);
});

test('左侧窄导航栏中的风险告警采用纵向双行徽章且不横向裁剪', () => {
  const clawCss = readFileSync(new URL('./console-assets/console-claw.css', import.meta.url), 'utf8');
  const convCss = readFileSync(new URL('./console-assets/console-claw-conversation.css', import.meta.url), 'utf8');
  const alertsBlock = clawCss.match(/\.app-shell\s*>\s*\.topbar\s+\.topbar-health-alerts\s*\{[^}]*\}/)?.[0] ?? '';
  const itemBlock = clawCss.match(/\.app-shell\s*>\s*\.topbar\s+\.topbar-health-alerts\s+\.topbar-health-item\s*\{[^}]*\}/)?.[0] ?? '';
  const convBlock = convCss.match(/\.session-rail-vertical\s+\.topbar\s+\.topbar-health-alerts\s*\{[^}]*\}/)?.[0] ?? '';

  assert.match(alertsBlock, /flex-direction:\s*column;/);
  assert.match(alertsBlock, /overflow:\s*visible;/);
  assert.match(itemBlock, /flex-direction:\s*column;/);
  assert.match(itemBlock, /width:\s*100%;/);
  assert.match(convBlock, /overflow:\s*visible;/);
});
