import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";

import { createConsoleApi } from "./console-assets/console-api.js";
import { registerConsoleDashboardLive } from "./console-assets/console-core-dashboard-live.js";
import { createConsoleI18n } from "./console-assets/console-i18n.js";
import {
  bindMenuPopover,
  bindNativeDialogBackdrop,
  registerEscapeLayer,
} from "./console-assets/console-overlay.js";
import { createTopbarStatusController } from "./console-assets/console-topbar-status.js";
import * as topbarQuota from "./console-assets/console-topbar-quota.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

type Listener = (event: FakeEvent) => void;

class FakeEvent {
  type: string;
  bubbles: boolean;
  defaultPrevented = false;
  propagationStopped = false;
  target: unknown = null;
  currentTarget: unknown = null;
  key = "";
  clientX = 0;
  clientY = 0;

  constructor(type: string, init: Partial<FakeEvent> = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    if (init.key !== undefined) this.key = init.key;
    if (init.clientX !== undefined) this.clientX = init.clientX;
    if (init.clientY !== undefined) this.clientY = init.clientY;
    if (init.target !== undefined) this.target = init.target;
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this.propagationStopped = true;
  }
}

class FakeClassList {
  private set = new Set<string>();

  add(...names: string[]) {
    for (const name of names) if (name) this.set.add(name);
  }

  remove(...names: string[]) {
    for (const name of names) this.set.delete(name);
  }

  toggle(name: string, force?: boolean) {
    const next = force === undefined ? !this.set.has(name) : Boolean(force);
    if (next) this.set.add(name);
    else this.set.delete(name);
    return next;
  }

  contains(name: string) {
    return this.set.has(name);
  }
}

class FakeElement {
  tagName: string;
  hidden = false;
  disabled = false;
  isConnected = true;
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  ownerDocument: FakeDocument;
  classList = new FakeClassList();
  private text = "";
  private listeners = new Map<string, Listener[]>();

  constructor(tagName: string, ownerDocument: FakeDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
  }

  append(...nodes: FakeElement[]) {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  get childElementCount() {
    return this.children.length;
  }

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(text: string) {
    this.replaceChildren();
    this.text = text;
  }

  replaceChildren(...nodes: FakeElement[]) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.text = "";
    this.append(...nodes);
  }

  setAttribute(name: string, value: string) {
    const normalized = String(value);
    this.attributes.set(name, normalized);
    if (name === "role" && normalized === "menuitem") {
      // 保留角色以便 querySelector 识别
    }
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  contains(target: unknown): boolean {
    if (target === this) return true;
    for (const child of this.children) {
      if (child.contains(target)) return true;
    }
    return false;
  }

  closest(selector: string): FakeElement | null {
    let cursor: FakeElement | null = this;
    while (cursor) {
      if (cursor.matches(selector)) return cursor;
      cursor = cursor.parent;
    }
    return null;
  }

  matches(selector: string): boolean {
    return selector.split(",").map((s) => s.trim()).some((part) => {
      if (part === 'button:not([disabled])') {
        return this.tagName === "BUTTON" && !this.disabled;
      }
      if (part === '[role="menuitem"]:not([disabled])') {
        return this.getAttribute("role") === "menuitem" && !this.disabled;
      }
      return false;
    });
  }

  querySelectorAll(selector: string): FakeElement[] {
    const result: FakeElement[] = [];
    const walk = (node: FakeElement) => {
      for (const child of node.children) {
        if (child.matches(selector)) result.push(child);
        walk(child);
      }
    };
    walk(this);
    return result;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  click() {
    this.dispatchEvent(new FakeEvent("click", { bubbles: true }));
  }

  getBoundingClientRect() {
    return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
  }

  addEventListener(type: string, listener: Listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: Listener) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(listener);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(event: FakeEvent) {
    if (!event.target) event.target = this;
    let cursor: FakeElement | null = this;
    while (cursor && !event.propagationStopped) {
      event.currentTarget = cursor;
      for (const listener of [...(cursor.listeners.get(event.type) ?? [])]) {
        listener(event);
      }
      cursor = event.bubbles ? cursor.parent : null;
    }
    if (event.bubbles && !event.propagationStopped) {
      this.ownerDocument.dispatchEvent(event);
    }
  }
}

class FakeDocument {
  activeElement: FakeElement | null = null;
  body: FakeElement;
  private listeners = new Map<string, Listener[]>();

  constructor() {
    this.body = new FakeElement("body", this);
  }

  createElement(tag: string) {
    return new FakeElement(tag, this);
  }

  addEventListener(type: string, listener: Listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: Listener) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(listener);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(event: FakeEvent) {
    if (!event.target) event.target = this;
    event.currentTarget = this;
    for (const listener of [...(this.listeners.get(event.type) ?? [])]) {
      listener(event);
    }
  }
}

test("console-overlay bindNativeDialogBackdrop 支持遮罩点击关闭且阻止从内部拖出误关", () => {
  const doc = new FakeDocument();
  const dialog = doc.createElement("dialog");
  dialog.getBoundingClientRect = () => ({ left: 100, right: 500, top: 100, bottom: 400, width: 400, height: 300 });

  let dismissed = 0;
  let allow = true;
  const dispose = bindNativeDialogBackdrop(dialog, () => {
    dismissed += 1;
  }, { canDismiss: () => allow });

  // 从弹窗内部拖到遮罩松开，不应关闭弹窗
  dialog.dispatchEvent(new FakeEvent("pointerdown", { clientX: 220, clientY: 220, target: dialog }));
  dialog.dispatchEvent(new FakeEvent("click", { clientX: 20, clientY: 20, target: dialog }));
  assert.equal(dismissed, 0);

  // 点击对话框实体区域内，不应关闭
  dialog.dispatchEvent(new FakeEvent("pointerdown", { clientX: 250, clientY: 250, target: dialog }));
  dialog.dispatchEvent(new FakeEvent("click", { clientX: 250, clientY: 250, target: dialog }));
  assert.equal(dismissed, 0);

  // 遮罩内按下并松开，正常关闭
  dialog.dispatchEvent(new FakeEvent("pointerdown", { clientX: 20, clientY: 20, target: dialog }));
  dialog.dispatchEvent(new FakeEvent("click", { clientX: 20, clientY: 20, target: dialog }));
  assert.equal(dismissed, 1);

  // canDismiss 返回 false 时拒绝关闭
  allow = false;
  dialog.dispatchEvent(new FakeEvent("pointerdown", { clientX: 20, clientY: 20, target: dialog }));
  dialog.dispatchEvent(new FakeEvent("click", { clientX: 20, clientY: 20, target: dialog }));
  assert.equal(dismissed, 1);

  dispose();
});

test("console-overlay bindMenuPopover 统一管理开关、方向键导航、Escape 关闭与焦点归还", () => {
  const doc = new FakeDocument();
  const trigger = doc.createElement("button");
  const menu = doc.createElement("div");
  menu.hidden = true;
  const itemA = doc.createElement("button");
  const itemB = doc.createElement("button");
  menu.append(itemA, itemB);
  doc.body.append(trigger, menu);

  let opened = 0;
  let closed = 0;
  const popover = bindMenuPopover({
    trigger,
    menu,
    documentRef: doc,
    onOpen: () => { opened += 1; },
    onClose: () => { closed += 1; },
  });

  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  trigger.click();
  assert.equal(popover.isOpen(), true);
  assert.equal(menu.hidden, false);
  assert.equal(opened, 1);
  assert.equal(doc.activeElement, itemA);

  // ArrowDown 移动到下一菜单项
  doc.dispatchEvent(new FakeEvent("keydown", { key: "ArrowDown", bubbles: true }));
  assert.equal(doc.activeElement, itemB);

  // Escape 关闭并归还焦点给触发器
  doc.dispatchEvent(new FakeEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(popover.isOpen(), false);
  assert.equal(menu.hidden, true);
  assert.equal(closed, 1);
  assert.equal(doc.activeElement, trigger);

  // 点击菜单项自动收起
  trigger.click();
  assert.equal(popover.isOpen(), true);
  itemB.click();
  assert.equal(popover.isOpen(), false);

  popover.dispose();
});

test("console-overlay registerEscapeLayer 按优先级栈仅关闭最顶层激活浮层", () => {
  const doc = new FakeDocument();
  let lowerOpen = true;
  let upperOpen = true;
  const order: string[] = [];

  const offLower = registerEscapeLayer({
    isOpen: () => lowerOpen,
    close: () => { lowerOpen = false; order.push("lower"); },
    priority: 10,
    documentRef: doc,
  });
  const offUpper = registerEscapeLayer({
    isOpen: () => upperOpen,
    close: () => { upperOpen = false; order.push("upper"); },
    priority: 100,
    documentRef: doc,
  });

  doc.dispatchEvent(new FakeEvent("keydown", { key: "Escape" }));
  assert.deepEqual(order, ["upper"]);
  assert.equal(lowerOpen, true);

  doc.dispatchEvent(new FakeEvent("keydown", { key: "Escape" }));
  assert.deepEqual(order, ["upper", "lower"]);

  offLower();
  offUpper();
});

test("顶栏状态浮窗开启时触发互斥回调，并同步无障碍状态", () => {
  const doc = new FakeDocument();
  const trigger = doc.createElement("button");
  const panel = doc.createElement("div");
  doc.body.append(trigger, panel);

  let closedQuota = 0;
  const status = createTopbarStatusController({
    document: doc,
    trigger,
    panel,
    onOpen: () => { closedQuota += 1; },
  });

  trigger.click();
  assert.equal(closedQuota, 1);
  assert.equal(panel.classList.contains("is-open"), true);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");

  status.close();
  assert.equal(panel.classList.contains("is-open"), false);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  status.destroy();
});

function createQuotaFixture(requestJson: (path: string) => Promise<unknown>) {
  const document = new FakeDocument();
  const trigger = document.createElement("button");
  const panel = document.createElement("div");
  const list = document.createElement("div");
  const refreshButton = document.createElement("button");
  panel.append(list, refreshButton);
  document.body.append(trigger, panel);
  const controller = topbarQuota.createTopbarQuotaController({ document, trigger, panel, list, refreshButton, requestJson });
  return { controller, trigger, panel, list, refreshButton };
}

test("额度浮窗只过滤明确不限额的余额账户", () => {
  const unlimited = { kind: "balance", snapshot: { unlimited: true } };
  const visible = [
    { kind: "balance", snapshot: { unlimited: false } },
    { kind: "balance", snapshot: { unlimited: "true" } },
    { kind: "balance", snapshot: null },
    { kind: "rate-limits", snapshot: { unlimited: true } },
    { kind: "antigravity", snapshot: { unlimited: true } },
  ];
  assert.deepEqual(topbarQuota.filterVisibleQuotaItems([unlimited, ...visible]), visible);
  assert.deepEqual(topbarQuota.filterVisibleQuotaItems([]), []);
  assert.deepEqual(topbarQuota.filterVisibleQuotaItems({}), []);
});

async function loadQuotaLocale() {
  const source = readFileSync(new URL("./console-assets/console-topbar-quota.js", import.meta.url), "utf8");
  const specifier = source.match(/from "(\.\/console-i18n\.js\?v=[^"]+)"/)?.[1];
  assert.ok(specifier);
  return import(new URL(`./console-assets/${specifier}`, import.meta.url).href);
}

test("额度浮窗双语区分无数据和全部不限额，关闭时不重绘", async () => {
  const { getConsoleLocale, setConsoleLocale } = await loadQuotaLocale();
  const originalLocale = getConsoleLocale();
  for (const { items, zh, en } of [
    { items: [], zh: "当前没有可查询额度的已启用 Provider", en: "No enabled providers with quota support" },
    { items: [{ kind: "balance", snapshot: { unlimited: true } }], zh: "当前没有有限额度的 Provider", en: "No providers with a limited quota" },
  ]) {
    const { controller, trigger, list } = createQuotaFixture(async () => ({ items }));
    try {
      setConsoleLocale("zh", { persist: false });
      trigger.click();
      await setImmediate();
      assert.equal(list.textContent, zh);
      setConsoleLocale("en", { persist: false });
      assert.equal(list.textContent, en);
      controller.close();
      setConsoleLocale("zh", { persist: false });
      assert.equal(list.textContent, en);
      trigger.click();
      assert.equal(list.textContent, zh);
      controller.reset();
      setConsoleLocale("en", { persist: false });
      assert.equal(list.textContent, "");
    } finally {
      controller.destroy();
      setConsoleLocale(originalLocale, { persist: false });
    }
  }
});

test("额度浮窗首次打开使用缓存，重开不请求，仅刷新强制更新", async () => {
  const requests: string[] = [];
  const pending = Promise.withResolvers<unknown>();
  const { controller, trigger, list, refreshButton } = createQuotaFixture((path) => {
    requests.push(path);
    return pending.promise;
  });
  try {
    trigger.click();
    assert.equal(refreshButton.disabled, true);
    refreshButton.click();
    trigger.click();
    trigger.click();
    assert.deepEqual(requests, ["/providers/usage-summary"]);
    pending.resolve({ items: [{ kind: "balance", providerName: "Finite", snapshot: { unlimited: false } }] });
    await setImmediate();
    assert.match(list.textContent, /Finite/);
    assert.equal(refreshButton.disabled, false);
    trigger.click();
    trigger.click();
    assert.equal(requests.length, 1);
    refreshButton.click();
    await setImmediate();
    await controller.refresh?.();
    assert.deepEqual(requests, ["/providers/usage-summary", "/providers/usage-summary?refresh=1", "/providers/usage-summary?refresh=1"]);
  } finally {
    controller.destroy();
  }
});

test("登出重置额度浮窗，迟到的成功或 401 响应均不写回", async () => {
  for (const unauthorized of [false, true]) {
    const pending = Promise.withResolvers<unknown>();
    const { controller, trigger, panel, list, refreshButton } = createQuotaFixture(() => pending.promise);
    try {
      trigger.click();
      assert.equal(trigger.getAttribute("aria-expanded"), "true");
      assert.equal(refreshButton.disabled, true);
      controller.reset();
      if (unauthorized) {
        pending.reject(Object.assign(new Error("unauthorized"), { status: 401 }));
      } else {
        pending.resolve({ items: [{ kind: "rate-limits", providerName: "Old Account" }] });
      }
      await setImmediate();
      assert.equal(list.textContent, "");
      assert.equal(list.childElementCount, 0);
      assert.equal(trigger.getAttribute("aria-expanded"), "false");
      assert.equal(panel.getAttribute("aria-hidden"), "true");
      assert.equal(panel.classList.contains("is-open"), false);
      assert.equal(refreshButton.disabled, false);
    } finally {
      controller.destroy();
    }
  }
});

test("额度旧会话的 401 不会让已重新登录的会话退出，即使再次使用相同 token", async () => {
  const oldResponse = Promise.withResolvers<Response>();
  const session = { token: "same-token", generation: 1 };
  const onUnauthorized = test.mock.fn(() => { session.token = ""; });
  const { requestJson } = createConsoleApi({
    getToken: () => session.token,
    getAuthGeneration: () => session.generation,
    fetchImpl: async () => session.generation === 1
      ? oldResponse.promise
      : Response.json({ items: [{ kind: "balance", providerName: "New Account", snapshot: {} }] }),
    onUnauthorized,
  });
  const { controller, trigger, list } = createQuotaFixture(requestJson);
  try {
    trigger.click();
    controller.reset();
    session.generation += 2;
    trigger.click();
    await setImmediate();
    oldResponse.resolve(Response.json({}, { status: 401 }));
    await setImmediate();
    assert.equal(onUnauthorized.mock.callCount(), 0);
    assert.equal(session.token, "same-token");
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.match(list.textContent, /New Account/);
  } finally {
    controller.destroy();
  }
});

test("额度当前会话的 401 仍触发全局退出并清空浮窗", async () => {
  const onUnauthorized = test.mock.fn(() => controller.reset());
  const { requestJson } = createConsoleApi({
    getToken: () => "current-token",
    getAuthGeneration: () => 1,
    fetchImpl: async () => Response.json({}, { status: 401 }),
    onUnauthorized,
  });
  const { controller, trigger, list } = createQuotaFixture(requestJson);
  try {
    trigger.click();
    await setImmediate();
    assert.equal(onUnauthorized.mock.callCount(), 1);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(list.textContent, "");
  } finally {
    controller.destroy();
  }
});

test("额度刷新失败后切换语言再重开，保留错误且不发送请求", async () => {
  const { getConsoleLocale, setConsoleLocale } = await loadQuotaLocale();
  const originalLocale = getConsoleLocale();
  const requestJson = test.mock.fn(async (path: string) => {
    if (path.endsWith("?refresh=1")) throw new Error("refresh failed");
    return { items: [{ kind: "balance", providerName: "Old Balance", snapshot: {} }] };
  });
  const { controller, trigger, list, refreshButton } = createQuotaFixture(requestJson);
  try {
    setConsoleLocale("zh", { persist: false });
    trigger.click();
    await setImmediate();
    assert.match(list.textContent, /Old Balance/);
    refreshButton.click();
    await setImmediate();
    assert.equal(list.textContent, "获取额度失败，请点击刷新重试");
    trigger.click();
    setConsoleLocale("en", { persist: false });
    assert.equal(list.textContent, "获取额度失败，请点击刷新重试");
    trigger.click();
    assert.equal(list.textContent, "Failed to fetch quota, click refresh to retry");
    assert.equal(requestJson.mock.callCount(), 2);
  } finally {
    controller.destroy();
    setConsoleLocale(originalLocale, { persist: false });
  }
});

test("额度浮窗同语言重开按绝对时间重算倒计时且不发请求", async (context) => {
  const { getConsoleLocale, setConsoleLocale } = await loadQuotaLocale();
  const originalLocale = getConsoleLocale();
  const now = Date.parse("2026-12-01T00:00:00Z");
  const minute = 60_000;
  const clock = context.mock.method(Date, "now", () => now);
  const requestJson = test.mock.fn(async () => ({
    items: [{ kind: "rate-limits", snapshot: { windows: [{ resetsAt: now + 30 * minute }] } }],
  }));
  const { controller, trigger, list } = createQuotaFixture(requestJson);
  try {
    setConsoleLocale("zh", { persist: false });
    trigger.click();
    await setImmediate();
    assert.match(list.textContent, /重置 30m/);
    trigger.click();
    clock.mock.mockImplementation(() => now + 20 * minute);
    trigger.click();
    assert.match(list.textContent, /重置 10m/);
    assert.equal(requestJson.mock.callCount(), 1);
  } finally {
    controller.destroy();
    setConsoleLocale(originalLocale, { persist: false });
  }
});

test("Console 纵栏实际切换中英文 title 和 aria-label，不改变全局译名", () => {
  const html = readFileSync(new URL("./console-assets/index.html", import.meta.url), "utf8");
  const titles = [
    { view: "sessions", zh: "会话", en: "Sessions" },
    { view: "providers", zh: "模型与扩展", en: "Models" },
    { view: "automation", zh: "自动化", en: "Automation" },
    { view: "taskbots", zh: "智能体", en: "Agents" },
  ];
  const document = new FakeDocument();
  const tabButtons = titles.map(({ view }) => {
    const markup = html.match(new RegExp(`<button[^>]*data-view="${view}"[^>]*>`))?.[0];
    assert.ok(markup, view);
    const button = document.createElement("button");
    for (const [, name, value] of markup.matchAll(/([\w-]+)="([^"]*)"/g)) button.setAttribute(name!, value!);
    return button;
  });
  const i18n = createConsoleI18n({ document: {
    querySelectorAll: (selector: string) => tabButtons.filter((button) => button.getAttribute(selector.slice(1, -1)) !== null),
  } });
  const ctx = { elements: { tabButtons }, getConsoleLocale: () => i18n.locale, t: i18n.t, renderLocaleControls: () => {} };
  registerConsoleDashboardLive(ctx);
  i18n.subscribe(ctx.renderLocaleControls);
  i18n.setLocale("en", { persist: false });
  for (const [index, { en }] of titles.entries()) {
    assert.equal(tabButtons[index]!.getAttribute("title"), en);
    assert.equal(tabButtons[index]!.getAttribute("aria-label"), en);
  }
  assert.equal(i18n.t("模型与扩展"), "Models & Extensions");
  assert.equal(i18n.t("智能体"), "Agents");
  assert.equal(i18n.t("新建智能体"), "New agent");
  i18n.setLocale("zh", { persist: false });
  for (const [index, { zh }] of titles.entries()) {
    assert.equal(tabButtons[index]!.getAttribute("title"), zh);
    assert.equal(tabButtons[index]!.getAttribute("aria-label"), zh);
  }
});

test("Console 纵栏版本标记出现在发布验收指定的资源位置", () => {
  const css = readFileSync(new URL("./console-assets/console-design-system.css", import.meta.url));
  const quota = readFileSync(new URL("./console-assets/console-topbar-quota.js", import.meta.url), "utf8");
  assert.match(css.subarray(0, 200).toString("utf8"), /rail-compact-20261201/);
  assert.match(quota.split("\n", 1)[0]!, /rail-compact-20261201/);
});

test("Console 设计系统收敛左栏稳定性、顶栏浮层层级、右侧停靠分栏与管理页子 Tab 显隐规则", () => {
  const html = readFileSync(new URL("./console-assets/index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("./console-assets/console-design-system.css", import.meta.url), "utf8");
  const consoleJs = readConsoleCoreJs();
  const memoryJs = readFileSync(new URL("./console-assets/console-memory.js", import.meta.url), "utf8");

  assert.match(html, /console-design-system\.css/);
  assert.doesNotMatch(html, /id="topbarLogoutButton"/);
  assert.match(html, /id="modelReasoningMoreButton"[^>]*aria-haspopup="menu"/);
  assert.doesNotMatch(html, /<p class="eyebrow">/);

  // 新建会话按钮不再被搬进左侧全局 Rail，避免切换页面造成导航图标垂直跳动
  assert.doesNotMatch(consoleJs, /getElementById\("sessionRailCreateSlot"\)/);
  assert.match(consoleJs, /setAttribute\("data-provider-tab",\s*name \|\| "config"\)/);
  assert.match(consoleJs, /setAttribute\("data-automation-tab",\s*name \|\| "tasks"\)/);

  // 顶栏弹层开启时通过 :has(...) 抬升外层 stacking context 层级
  assert.match(css, /\.app-shell > \.topbar:has\(\.topbar-runtime-strip\.is-open,\s*\.topbar-quota-strip\.is-open\)/);
  assert.match(consoleJs, /ctx\.topbarStatusController\.close\(\);\s*ctx\.topbarQuotaController\?\.reset\(\);/);
  // 会话右侧工具窗口保持原版右上角悬浮卡片形态，不改为全高侧边抽屉，且禁止在 :is() 内嵌套 :has()
  assert.match(css, /\.session-detail-pane > \.session-tool-layer > :is\(/);
  assert.doesNotMatch(css, /has-inspector/);
  assert.doesNotMatch(css, /:is\([^)]*:has\(/);
  // Providers / Automation 切换子 Tab 时隐藏无关列表或按钮
  assert.match(css, /#view-providers\.console-workbench-page\[data-provider-tab\]:not\(\[data-provider-tab="config"\]\)\s*:is\(\.provider-list-panel,\s*#addProviderButton\)/);
  assert.match(css, /#view-automation\.console-workbench-page\[data-automation-tab="notifications"\]\s*#scheduleCreateButton/);

  // 记忆工作台顶部持久化切换头独立于星系画布，不再混入非 tab 动作按钮进 tablist
  assert.match(memoryJs, /memory-workbench-header/);
  assert.match(memoryJs, /memory-header-actions/);
  assert.match(memoryJs, /createMemoryGalaxy\(\{\s*parent:\s*main,\s*topActionsSlot:\s*null/);
  assert.doesNotMatch(memoryJs, /node\("details",\s*"memory-advanced"\)/);

  // 推理强度滑块保留蓝紫星光粒子飘移及 Fast 模式粒子加速特效
  const pickerCss = readFileSync(new URL("./console-assets/console-model-picker.css", import.meta.url), "utf8");
  assert.match(pickerCss, /animation:\s*console-picker-star-flow\s+4\.2s\s+linear\s+infinite/);
  assert.match(pickerCss, /\.console-model-picker-effort-track\.is-fast \.console-model-picker-effort-fill\s*\{\s*animation-duration:\s*1\.5s;/);
  assert.match(pickerCss, /@keyframes console-picker-star-flow/);
});

test("Console 桌面纯图标纵栏、触摸热区与额度浮窗固定几何", () => {
  const css = readFileSync(new URL("./console-assets/console-design-system.css", import.meta.url), "utf8");
  const desktop = css.split("@media (min-width: 761px) {")[1]?.split("\n}\n")[0] ?? "";
  const coarse = css.split("@media (any-pointer: coarse) {")[1]?.split("\n}\n")[0] ?? "";
  assert.match(desktop, /\.app-shell\s*\{[^}]*--nav-rail-width:\s*52px/);
  assert.match(desktop, /\.tab-button > span\s*\{[^}]*display:\s*none/);
  assert.match(css, /\.app-shell > \.topbar\s*\{[^}]*padding: var\(--space-3\) 4px;[^}]*box-shadow: inset -1px 0 var\(--ds-border\);/);
  assert.match(coarse, /body\.session-rail-vertical \.topbar \.console-rail \.tab-button,/);
  assert.match(coarse, /\.topbar \.console-rail \.tab-button,\s*\.app-shell > \.topbar \.topbar-actions \.icon-button\s*\{\s*width: 44px;\s*min-width: 44px;\s*height: 44px;\s*min-height: 44px;/);
  assert.match(css, /\.topbar-quota-strip\s*\{[^}]*height: min\(70vh, 520px\);[^}]*overflow: hidden;/);
  assert.match(css, /\.topbar-quota-list\s*\{[^}]*min-height: 0;[^}]*overflow-y: auto;/);
});
