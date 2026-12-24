import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test, { type TestContext } from "node:test";
import { createApiProviderController } from "./console-assets/console-api-provider.js";
import { createOfficialCodexAccountPanel } from "./console-assets/console-official-codex-account.js";
import { createAntigravityAccountPanel } from "./console-assets/console-antigravity-account.js";
import { GatewayPersistence } from "./persistence.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";
import { createProviderModelEditor } from "./console-assets/console-provider-model-editor.js";
import { providerOverviewModels } from "./console-assets/console-provider-overview.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

// 直接驱动生产控制器，只替代浏览器 DOM；请求/持久化断言不依赖源码字符串。
class TestElement extends EventTarget {
  children: TestElement[] = [];
  parent: TestElement | null = null;
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  className = "";
  value = "";
  name = "";
  type = "";
  checked = false;
  disabled = false;
  hidden = false;
  private ownText = "";
  private readonly attributes = new Map<string, string>();

  constructor(readonly tagName = "div") { super(); }

  get textContent(): string {
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.ownText = value;
  }

  get classList() {
    return {
      toggle: (name: string, force?: boolean) => {
        const classes = new Set(this.className.split(/\s+/).filter(Boolean));
        const enabled = force ?? !classes.has(name);
        if (enabled) classes.add(name); else classes.delete(name);
        this.className = [...classes].join(" ");
        return enabled;
      },
    };
  }

  append(...nodes: TestElement[]) {
    for (const node of nodes) { node.parent = this; this.children.push(node); }
  }

  replaceChildren(...nodes: TestElement[]) {
    this.textContent = "";
    this.append(...nodes);
  }

  replaceWith(node: TestElement) {
    if (!this.parent) return;
    const index = this.parent.children.indexOf(this);
    node.parent = this.parent;
    this.parent.children.splice(index, 1, node);
    this.parent = null;
  }

  setAttribute(name: string, value: string) { this.attributes.set(name, value); }

  getAttribute(name: string): string | null {
    if (name.startsWith("data-")) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
      return this.dataset[key] ?? null;
    }
    if (name === "name" || name === "type" || name === "value") return this[name];
    return this.attributes.get(name) ?? null;
  }

  private matches(selector: string): boolean {
    // 浏览器原生约束校验由真实页面回归验证，DOM替身默认所有字段有效。
    if (selector.includes(":invalid")) return false;
    const tag = selector.match(/^[a-z-]+/i)?.[0];
    if (tag && tag !== this.tagName) return false;
    const className = selector.match(/^\.([\w-]+)/)?.[1];
    if (className && !this.className.split(/\s+/).includes(className)) return false;
    if (selector.includes(":checked") && !this.checked) return false;
    for (const match of selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
      const value = this.getAttribute(match[1]!);
      if (match[2] === undefined ? value === null : value !== match[2]) return false;
    }
    return true;
  }

  private matchesDescendant(selector: string): boolean {
    const parts = selector.trim().split(/\s+/);
    if (!this.matches(parts.pop()!)) return false;
    let ancestor = this.parent;
    while (parts.length) {
      const part = parts.pop()!;
      while (ancestor && !ancestor.matches(part)) ancestor = ancestor.parent;
      if (!ancestor) return false;
      ancestor = ancestor.parent;
    }
    return true;
  }

  querySelectorAll(selector: string): TestElement[] {
    const matches: TestElement[] = [];
    const selectors = selector.split(",");
    const walk = (node: TestElement) => {
      for (const child of node.children) {
        if (selectors.some((item) => child.matchesDescendant(item))) matches.push(child);
        walk(child);
      }
    };
    walk(this);
    return matches;
  }

  querySelector(selector: string): TestElement | null { return this.querySelectorAll(selector)[0] ?? null; }
  contains(node: TestElement): boolean { return node === this || this.children.some((child) => child.contains(node)); }
  focus() {}
  scrollIntoView() {}
  reportValidity() { return true; }
}

function provider(type = "openai-compatible", id = "one") {
  return {
    id, type, providerName: id, displayName: id, enabled: true,
    baseUrl: type === "codex" ? "" : "https://example.invalid/v1",
    models: ["shared"], defaultModel: "shared", hasApiKey: true,
    updatedAt: "2026-10-06T00:00:00.000Z", order: 0,
  };
}

interface RequestRecord {
  url: string;
  method: string;
  body?: Record<string, unknown>;
}

function fixture(
  t: TestContext,
  providers: object[],
  catalogs: object[] = [],
  respond?: (request: RequestRecord) => unknown | Promise<unknown>,
  confirmResult = false,
) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    createElement: (tag: string) => new TestElement(tag),
    createDocumentFragment: () => new TestElement("fragment"),
  } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "document", descriptor);
    else Reflect.deleteProperty(globalThis, "document");
  });
  const requests: RequestRecord[] = [];
  const state = { providers, summary: { models: { providers: catalogs } }, providersLoading: false };
  const elements = {
    providerStrip: new TestElement(), providerConfigGrid: new TestElement(),
    providerSearchInput: new TestElement("input"),
    providerSearchEmpty: new TestElement(), providerCount: new TestElement(),
    apiConfigUpdated: new TestElement(), addProviderButton: new TestElement("button"),
  };
  const controller = createApiProviderController({
    state, elements,
    requestJson: async (url: string, options: { method?: string; body?: string } = {}) => {
      // 运行时横幅状态探测独立于 Provider 表单业务请求，测试默认视为已就绪。
      if (url.startsWith("/runtimes/")) {
        return { runtime: { id: url.slice("/runtimes/".length), label: "Runtime", installed: true, source: "managed", version: "1.0.0" } };
      }
      const request = { url, method: options.method ?? "GET",
        ...(options.body ? { body: JSON.parse(options.body) } : {}) };
      requests.push(request);
      if (url.endsWith("/codex-account")) return { loggedIn: false };
      if (url.endsWith("/antigravity-account")) return { installed: true, loggedIn: false };
      return respond?.(request) ?? {};
    },
    refreshDashboard: async () => {},
    confirmDialogController: { confirmAction: async () => confirmResult },
    formatNumber: String, formatTokenCount: String, formatDateTime: String,
    el: (tag: string, className = "", text = "") => {
      const node = new TestElement(tag); node.className = className; node.textContent = text;
      return node;
    },
    clearNode: (node: TestElement) => node.replaceChildren(),
  });
  controller.renderProviderCards(providers);
  return { controller, elements, requests, state };
}

test("新增 Codex 打开已有官方配置，不重复创建或启用停用项", async (t) => {
  const official = { ...provider("codex", "official"), enabled: false };
  const view = fixture(t, [], [], () => ({ providers: [official] }));
  assert.equal((await view.controller.addProvider("codex")).id, official.id);
  assert.deepEqual(view.requests, [
    { url: "/providers", method: "GET" },
    { url: "/providers/official/codex-account", method: "GET" },
  ]);
  assert.deepEqual(view.state.providers, [official]);
});

test("新增 Codex 以最新列表为准，旧官方项删除后可以重新创建", async (t) => {
  const created = provider("codex", "new-official");
  const view = fixture(t, [provider("codex", "deleted")], [], request =>
    request.method === "GET" ? { providers: [] } : { config: created });
  assert.equal((await view.controller.addProvider("codex")).id, created.id);
  assert.deepEqual(view.requests.filter(request => request.url === "/providers").map(request => request.method), ["GET", "POST"]);
  assert.deepEqual(view.requests.find(request => request.method === "POST")?.body, { type: "codex" });
  assert.deepEqual(view.state.providers, [created]);
});

test("新增 Codex 并发冲突只刷新一次并打开另一端已创建的配置", async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-console-codex-add-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const service = new UnifiedProviderConfigService(new GatewayPersistence(directory));
  let official: ReturnType<typeof service.create>;
  const view = fixture(t, [], [], request => {
    if (request.method === "GET") return { providers: service.list() };
    official = service.ensureOfficialCodexProvider();
    return { config: service.create(request.body!) };
  });
  const result = await view.controller.addProvider("codex");
  assert.equal(result.id, official!.id);
  assert.equal(service.list().length, 1);
  assert.deepEqual(view.state.providers, [official!]);
  assert.deepEqual(view.requests.filter(request => request.url === "/providers").map(request => request.method), ["GET", "POST", "GET"]);
});

test("新增 Codex 列表失败不盲目创建，持续冲突不无限重试或裸露错误码", async (t) => {
  let failList = true;
  const view = fixture(t, [], [], request => {
    if (failList) throw new Error("unauthorized");
    if (request.method === "GET") return { providers: [] };
    throw new Error("provider_name_conflict");
  });
  await assert.rejects(view.controller.addProvider("codex"), /unauthorized/);
  assert.equal(view.requests.length, 1);
  failList = false;
  await assert.rejects(view.controller.addProvider("codex"), /创建 Provider 失败，请重试。/);
  assert.deepEqual(view.requests.slice(1).map(request => request.method), ["GET", "POST", "GET"]);
});

test("新增兼容 Provider 仍直接创建，不复用已有配置", async (t) => {
  const created = provider("openai-compatible", "new-compatible");
  const view = fixture(t, [provider()], [], () => ({ config: created }));
  assert.equal((await view.controller.addProvider("openai-compatible")).id, created.id);
  assert.deepEqual(view.requests, [{ url: "/providers", method: "POST", body: { type: "openai-compatible" } }]);
  assert.equal(view.state.providers.length, 2);
});

async function settle() { await new Promise<void>((resolve) => setImmediate(resolve)); }

const modelMetadata = { source: "models.dev", fetchedAt: "2026-10-28T08:00:00Z", stale: false,
  recommendation: { metadataMethod: "provider", matchedProviderName: "OpenAI",
    preset: { name: "Catalog name", reasoning: true, input: ["text", "image"], contextWindow: 128000,
      maxTokens: 8192, cost: { input: 1, output: 0 } },
    price: { status: "reliable", method: "provider", providerName: "OpenAI", support: 1, total: 1 } } };

test("Pi 查库只发必要字段，按返回时草稿填空，重复查询可撤销且不自动保存", async (t) => {
  const config = { ...provider("pi-agent"), modelProvider: "openai", modelDefinitions: [
    { id: "shared", reasoning: false, cost: { input: 0 }, compat: { supportsStrictMode: false } },
  ] };
  let complete!: (result: unknown) => void;
  const view = fixture(t, [config], [], request => request.url.endsWith("model-metadata")
    ? new Promise(resolve => { complete = resolve; }) : { config: { ...config, ...request.body } });
  view.controller.focusProviderCard("one");
  const root = view.elements.providerConfigGrid;
  const fill = () => root.querySelector('[data-role="piModelAutofill"]')!;
  fill().dispatchEvent(new Event("click"));
  assert.equal(fill().disabled, true);
  root.querySelector('[name="piModelName"]')!.value = "Edited while waiting";
  complete(modelMetadata); await settle();
  assert.equal(root.querySelector('[name="piModelName"]')!.value, "Edited while waiting");
  assert.equal(root.querySelector('[name="piModelReasoning"]')!.value, "false");
  assert.equal(root.querySelector('[name="cost.input"]')!.value, "0");
  assert.equal(root.querySelector('[name="cost.output"]')!.value, "0");
  assert.deepEqual(view.requests[0], { url: "/providers/pi-agent/model-metadata", method: "POST",
    body: { modelId: "shared", modelProvider: "openai", baseUrl: "https://example.invalid/v1" } });
  fill().dispatchEvent(new Event("click")); complete(modelMetadata); await settle();
  assert.equal(root.querySelector('[data-role="piModelAutofillUndo"]')!.hidden, false);
  root.querySelector('[name="piModelOutput"]')!.value = "4096";
  root.querySelector('[data-role="piModelAutofillUndo"]')!.dispatchEvent(new Event("click"));
  assert.equal(root.querySelector('[name="piModelContext"]')!.value, "");
  assert.equal(root.querySelector('[name="piModelOutput"]')!.value, "4096");
  assert.equal(root.querySelector('[name="piModelName"]')!.value, "Edited while waiting");
  assert.equal(view.requests.length, 2);
  root.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true })); await settle();
  const saved = view.requests.at(-1)!.body!;
  assert.equal(saved.defaultModel, "shared");
  assert.deepEqual(saved.models, ["shared"]);
  assert.equal((saved.modelDefinitions as any[])[0].compat.supportsStrictMode, false);
});

test("Pi 切模型和更换连接后忽略迟到资料，查询失败保持手工草稿", async (t) => {
  const config = { ...provider("pi-agent"), modelProvider: "openai", models: ["shared", "other"] };
  let complete!: (result: unknown) => void;
  let fail = false;
  const view = fixture(t, [config], [], () => {
    if (fail) throw new Error("private failed");
    return new Promise(resolve => { complete = resolve; });
  });
  view.controller.focusProviderCard("one");
  const root = view.elements.providerConfigGrid;
  root.querySelector('[data-role="piModelAutofill"]')!.dispatchEvent(new Event("click"));
  root.querySelector('[data-model-id="other"] [data-role="modelEdit"]')!.dispatchEvent(new Event("click"));
  complete(modelMetadata); await settle();
  assert.equal(root.querySelector('[name="piModelName"]')!.value, "");
  root.querySelector('[data-model-id="shared"] [data-role="modelEdit"]')!.dispatchEvent(new Event("click"));
  assert.equal(root.querySelector('[name="piModelName"]')!.value, "");
  root.querySelector('[data-role="piModelAutofill"]')!.dispatchEvent(new Event("click"));
  root.querySelector('[name="baseUrl"]')!.value = "https://changed.invalid";
  complete(modelMetadata); await settle();
  assert.equal(root.querySelector('[name="piModelContext"]')!.value, "");
  fail = true;
  root.querySelector('[name="piModelName"]')!.value = "Manual";
  root.querySelector('[data-role="piModelAutofill"]')!.dispatchEvent(new Event("click")); await settle();
  assert.equal(root.querySelector('[name="piModelName"]')!.value, "Manual");
  assert.match(root.querySelector('[data-role="piModelCatalogStatus"]')!.textContent, /资料暂不可用/);
  assert.equal(root.querySelector('[data-role="piModelAutofill"]')!.disabled, false);
});

test("Pi 模型详情切换和搜索保留草稿，连接探针不覆盖完整名单", async (t) => {
  const config = { ...provider("pi-agent"), models: ["shared", "other"], modelProvider: "openai",
    modelDefinitions: [{ id: "other", reasoning: false, compat: { supportsStrictMode: false } }] };
  const view = fixture(t, [config], [], request => request.url.endsWith("/test")
    ? { ok: true, models: ["shared"], message: "连接可用，模型已响应。" }
    : { config: { ...config, ...request.body } });
  view.controller.focusProviderCard(config.id);
  const root = view.elements.providerConfigGrid;
  root.querySelector('[name="modelApi"]')!.value = "openai-responses";
  root.querySelector('[name="piModelName"]')!.value = "自定义显示名";
  root.querySelector('[name="piModelContext"]')!.value = "128000";
  root.querySelector('[name="piModelOutput"]')!.value = "4096";
  root.querySelector('[data-model-id="other"] [data-role="modelEdit"]')!.dispatchEvent(new Event("click"));
  assert.equal(root.querySelector('[name="piModelReasoning"]')!.value, "false");
  root.querySelector('[data-model-id="shared"] [data-role="modelEdit"]')!.dispatchEvent(new Event("click"));
  assert.equal(root.querySelector('[name="piModelName"]')!.value, "自定义显示名");
  const search = root.querySelector('[data-role="modelSearch"]')!;
  search.value = "other"; search.dispatchEvent(new Event("input"));
  assert.equal(root.querySelectorAll('[data-role="modelEdit"]').length, 1);
  assert.equal(view.requests.length, 0);
  root.querySelector('[data-model-id="other"] [data-role="modelEdit"]')!.dispatchEvent(new Event("click"));
  root.querySelector('[data-role="piModelTest"]')!.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(view.requests.at(-1)!.body!.defaultModel, "other");
  root.querySelector('[data-role="testConfig"]')!.dispatchEvent(new Event("click"));
  await settle();
  root.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle();
  const saved = view.requests.find(request => request.method === "PUT")!.body!;
  assert.equal(saved.modelApi, "openai-responses");
  assert.deepEqual(saved.models, ["shared", "other"]);
  assert.equal(saved.defaultModel, "shared");
  assert.deepEqual((saved.modelDefinitions as any[]).find(m => m.id === "shared"),
    { id: "shared", name: "自定义显示名", contextWindow: 128000, maxTokens: 4096 });
});

test("Pi 最大输出超过上下文时阻止测试和保存", async (t) => {
  const view = fixture(t, [{ ...provider("pi-agent"), modelProvider: "openai" }]);
  view.controller.focusProviderCard("one");
  const root = view.elements.providerConfigGrid;
  root.querySelector('[name="piModelContext"]')!.value = "1024";
  root.querySelector('[name="piModelOutput"]')!.value = "4096";
  root.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  root.querySelector('[data-role="testConfig"]')!.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(view.requests.length, 0);
  assert.match(root.textContent, /最大输出不能超过上下文窗口/);
});

test("Pi 连接测试展示真实模型探针结果，停用状态不被测试改变", async (t) => {
  const config = { ...provider("pi-agent"), enabled: false, modelProvider: "openai" };
  const view = fixture(t, [config], [], () => ({ ok: true,
    models: ["shared"], message: "连接可用，模型已响应。" }));
  view.controller.focusProviderCard(config.id);
  view.elements.providerConfigGrid.querySelector('[data-role="testConfig"]')!.dispatchEvent(new Event("click"));
  await settle();
  assert.match(view.elements.providerConfigGrid.textContent, /连接可用，模型已响应/);
  assert.equal(view.state.providers[0]?.enabled, false);
  assert.equal(view.requests.filter(request => request.method === "PUT").length, 0);
});

test("Provider 左侧没有开关，65 项列表末项直接打开右侧设置", (t) => {
  const providers = Array.from({ length: 65 }, (_, i) => ({ ...provider("openai-compatible", `p${i}`),
    displayName: `服务 ${i}`, defaultModel: i === 64 ? "" : `default-${i}`, enabled: i !== 64 }));
  const view = fixture(t, providers);
  const rows = view.elements.providerStrip.children;
  assert.equal(rows.length, 65);
  assert.match(rows[0]!.textContent, /OpenAI 兼容 API/);
  assert.match(rows[0]!.textContent, /默认模型/);
  assert.match(rows[0]!.textContent, /default-0/);
  assert.match(rows[0]!.textContent, /1 个模型/);
  assert.match(rows[64]!.textContent, /尚未设置默认模型/);
  assert.equal(view.elements.providerStrip.querySelectorAll('[role="switch"]').length, 0);
  rows[64]!.querySelector('[data-role="providerSelect"]')!.dispatchEvent(new Event("click"));
  assert.equal(view.elements.providerConfigGrid.querySelectorAll("form").length, 1);
  assert.equal(view.elements.providerConfigGrid.querySelector('[data-role="providerSwitch"]')?.checked, false);
  assert.equal(view.requests.length, 0);
  assert.equal(view.elements.providerConfigGrid.querySelector('[name="displayName"]')?.value, "服务 64");
});

test("Provider 搜索与切换保持各服务草稿，始终只渲染一个表单", (t) => {
  const view = fixture(t, [provider("openai-compatible", "one"), provider("openai-compatible", "two")]);
  const grid = view.elements.providerConfigGrid;
  grid.querySelector('[name="displayName"]')!.value = "服务一草稿";
  grid.querySelector('[name="apiKey"]')!.value = "draft-secret";
  view.elements.providerSearchInput.value = "two";
  view.elements.providerSearchInput.dispatchEvent(new Event("input"));
  assert.equal(view.elements.providerStrip.children[0]!.hidden, true);
  assert.equal(view.elements.providerStrip.children[1]!.hidden, false);
  assert.equal(view.elements.providerCount.textContent, "1 / 2");
  view.elements.providerStrip.children[1]!.querySelector('[data-role="providerSelect"]')!.dispatchEvent(new Event("click"));
  assert.equal(grid.querySelector('[name="displayName"]')?.value, "two");
  grid.querySelector('[name="displayName"]')!.value = "服务二草稿";
  for (let i = 0; i < 20; i++) {
    const index = i % 2;
    view.elements.providerStrip.children[index]!.querySelector('[data-role="providerSelect"]')!.dispatchEvent(new Event("click"));
    assert.equal(grid.querySelectorAll("form").length, 1);
    assert.equal(grid.querySelector('[name="displayName"]')?.value, index ? "服务二草稿" : "服务一草稿");
    assert.equal(grid.querySelector('[name="apiKey"]')?.value, index ? "" : "draft-secret");
  }
  assert.deepEqual(view.requests, []);
});

test("Provider 删除选中项后回退，保存凭据不回显，空列表保留添加提示", (t) => {
  const one = { ...provider(), hasApiKey: false, apiKey: "never-show-secret", authToken: "never-show-token" };
  const view = fixture(t, [one, provider("openai-compatible", "two")]);
  const grid = view.elements.providerConfigGrid;
  assert.equal(grid.querySelector('[name="apiKey"]')?.value, "");
  view.controller.focusProviderCard("two");
  view.state.providers = [one];
  view.controller.renderProviderCards(view.state.providers);
  assert.equal(grid.querySelector('[name="displayName"]')?.value, "one");
  assert.equal(view.elements.providerStrip.children[0]!.querySelector('[data-role="providerSelect"]')!.getAttribute("aria-pressed"), "true");
  view.state.providers = [];
  view.controller.renderProviderCards([]);
  assert.match(grid.textContent, /请添加 Provider/);
});

test("Provider 模型摘要最多处理 256 项、预览 6 项并优先显示默认模型", () => {
  const models = Array.from({ length: 300 }, (_, index) => `model-${index}`);
  const result = providerOverviewModels({ models, defaultModel: "model-255" });
  assert.equal(result.count, 256);
  assert.equal(result.models.length, 6);
  assert.equal(result.models[0], "model-255");
  assert.equal(models[0], "model-0");
  assert.deepEqual(providerOverviewModels({ models: ["a", "a", "", null] }).models, ["a"]);
});

test("DSH 独立 Token 密码框拆分启动链接并随测试和保存提交", async (t) => {
  const { service } = tempService(t);
  const config = service.create({ type: "deepseek-harness", enabled: true,
    baseUrl: "http://localhost:3080", models: ["model"], authToken: "stored-secret" });
  const view = fixture(t, [config], [], (request) => request.url.endsWith("/test")
    ? { ok: true } : { config: service.save(config.id, request.body!) });
  view.controller.focusProviderCard(config.id);
  const grid = view.elements.providerConfigGrid;
  const token = grid.querySelector('[name="authToken"]');
  assert.ok(token);
  assert.equal(token.type, "password");
  assert.equal(token.value, "");
  assert.equal(grid.textContent.includes("stored-secret"), false);
  assert.equal(grid.querySelector('[name="apiKey"]'), null);
  const url = grid.querySelector('[name="baseUrl"]')!;
  url.value = "http://localhost:3080/?token=pasted-secret";
  url.dispatchEvent(new Event("change"));
  assert.equal(url.value, "http://localhost:3080");
  assert.equal(token.value, "pasted-secret");
  grid.querySelector('[data-role="testConfig"]')!.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(view.requests.at(-1)?.body?.authToken, "pasted-secret");
  assert.equal(view.requests.at(-1)?.body?.baseUrl, "http://localhost:3080");
  grid.querySelector('[data-role="refreshModels"]')!.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(view.requests.at(-1)?.url, `/providers/${config.id}/test`);
  assert.equal(view.requests.at(-1)?.body?.authToken, "pasted-secret");
  assert.equal((service.getStored(config.id) as any).authToken, "stored-secret");
  grid.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle();
  assert.equal(grid.hidden, false);
  view.controller.focusProviderCard(config.id);
  assert.equal(grid.querySelector('[name="authToken"]')?.value, "");
  const saved = service.getStored(config.id);
  assert.equal(saved?.type === "deepseek-harness" && saved.authToken, "pasted-secret");
});

test("Provider 重置丢弃未保存内容并停留设置区", (t) => {
  const view = fixture(t, [provider()]);
  view.controller.focusProviderCard("one");
  view.elements.providerConfigGrid.querySelector('[name="displayName"]')!.value = "未保存名称";
  view.elements.providerConfigGrid.querySelector('[name="apiKey"]')!.value = "unsaved-secret";
  assert.equal(view.controller.closeProviderEditor(), true);
  assert.equal(view.elements.providerConfigGrid.hidden, false);
  assert.equal(view.elements.providerConfigGrid.querySelectorAll("form").length, 1);
  view.controller.focusProviderCard("one");
  assert.equal(view.elements.providerConfigGrid.querySelector('[name="displayName"]')!.value, "one");
  assert.equal(view.elements.providerConfigGrid.querySelector('[name="apiKey"]')!.value, "");
  assert.equal(view.requests.length, 0);
});

test("Provider 分栏保留同一份草稿且切换不请求，刷新后保持模型页", async (t) => {
  const view = fixture(t, [provider()], [], () => ({ config: { ...provider(), models: ["shared", "new"] } }), true);
  view.controller.focusProviderCard("one");
  const grid = view.elements.providerConfigGrid;
  const name = grid.querySelector('[name="displayName"]')!;
  const key = grid.querySelector('[name="apiKey"]')!;
  name.value = "草稿名称"; key.value = "draft-secret";
  const panels = grid.querySelectorAll('[role="tabpanel"]');
  assert.deepEqual(panels.map((panel) => panel.hidden), [false, false, false]);
  for (const tab of ["models", "advanced", "connection", "models"]) {
    grid.querySelector(`[data-provider-tab="${tab}"]`)!.dispatchEvent(new Event("click"));
    assert.equal(grid.querySelector('[name="displayName"]'), name);
    assert.equal(grid.querySelector('[name="apiKey"]'), key);
    assert.equal(grid.querySelector(`[data-provider-tab="${tab}"]`)!.getAttribute("aria-selected"), "true");
    assert.deepEqual(panels.map((panel) => panel.hidden), [false, false, false]);
  }
  assert.equal(view.requests.length, 0);
  grid.querySelector('[data-role="refreshModels"]')!.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(grid.querySelector('[data-provider-tab="models"]')!.getAttribute("aria-selected"), "true");
  assert.equal(grid.querySelector('[name="displayName"]')!.value, "草稿名称");
  assert.equal(grid.querySelector('[name="apiKey"]')!.value, "draft-secret");
  assert.equal(view.requests.length, 1);
});

test("Provider 保存期间阻止重置和重复请求，成功后继续显示设置", async (t) => {
  let resolve!: (value: unknown) => void;
  const response = new Promise((done) => { resolve = done; });
  const view = fixture(t, [provider()], [], () => response);
  view.controller.focusProviderCard("one");
  view.elements.providerConfigGrid.querySelector('[name="displayName"]')!.value = "已保存名称";
  const form = view.elements.providerConfigGrid.querySelector("form")!;
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.equal(view.controller.closeProviderEditor(), false);
  assert.equal(view.requests.length, 1);
  resolve({ config: { ...provider(), displayName: "已保存名称" } });
  await settle();
  assert.equal(view.elements.providerConfigGrid.hidden, false);
  assert.match(view.elements.providerStrip.textContent, /已保存名称/);
  view.controller.focusProviderCard("one");
  assert.equal(view.elements.providerConfigGrid.querySelector('[name="displayName"]')!.value, "已保存名称");
});

test("默认摘要在 24 项折叠外，刷新缺项与反序不换默认，删除保护不发请求", (t) => {
  fixture(t, []);
  const notices: string[] = [];
  const editor = createProviderModelEditor({ models: Array.from({ length: 256 }, (_, i) => `m${i}`),
    defaultModel: "m30", t: (value: string) => value, onNotice: (message: string) => notices.push(message),
    el: (tag: string, className = "", value = "") => {
      const element = new TestElement(tag); element.className = className; element.textContent = value; return element;
    } });
  assert.equal(editor.element.querySelectorAll('[data-role="modelRemove"]').length, 24);
  const summary = editor.element.querySelector('.provider-model-default-summary')!;
  assert.equal(summary.textContent, "m30");
  assert.equal((summary as unknown as { title?: string }).title, "默认模型: m30");
  editor.replaceModels(["other", "m30"]);
  editor.element.querySelector('[data-model-id="m30"] [data-role="modelRemove"]')!.dispatchEvent(new Event("click"));
  assert.deepEqual(notices, ["请先更改默认模型"]);
  assert.deepEqual(editor.getModels(), ["other", "m30"]);
  editor.replaceModels(["m30", "other"]);
  assert.equal(editor.getDefaultModel(), "m30");
  editor.replaceModels(["other"]);
  assert.equal(editor.getDefaultModel(), "m30");
  assert.equal(editor.element.querySelector('[name="defaultModel"]')!.value, "m30");
});

test("首次添加固定默认，后续添加与非默认删除不改默认", (t) => {
  fixture(t, []);
  const editor = createProviderModelEditor({ models: [], t: (value: string) => value,
    el: (tag: string, className = "", value = "") => {
      const element = new TestElement(tag); element.className = className; element.textContent = value; return element;
    } });
  const add = (model: string) => {
    editor.element.querySelector('[data-role="modelAddInput"]')!.value = model;
    editor.element.querySelector('[data-role="modelAddConfirm"]')!.dispatchEvent(new Event("click"));
  };
  add("first"); add("second");
  assert.equal(editor.getDefaultModel(), "first");
  editor.element.querySelector('[data-model-id="second"] [data-role="modelRemove"]')!.dispatchEvent(new Event("click"));
  assert.equal(editor.getDefaultModel(), "first");
  assert.deepEqual(editor.getModels(), ["first"]);
});

function tempService(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), "console-provider-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const persistence = new GatewayPersistence(dir);
  return { persistence, service: new UnifiedProviderConfigService(persistence) };
}

for (const type of ["codex", "openai-compatible", "claude-code", "pi-agent", "deepseek-harness"]) {
  test(`${type} 列表设默认只改草稿，保存与重新读取都保持`, async (t) => {
    const { service, persistence } = tempService(t);
    const config = service.create({ type, displayName: type, models: ["first", "chosen"], defaultModel: "first" });
    const view = fixture(t, [config], [], (request) => ({ config: service.save(config.id, request.body!) }));
    view.controller.focusProviderCard(config.id);
    const button = view.elements.providerConfigGrid.querySelector('[data-model-id="chosen"] [data-role="modelSetDefault"]');
    assert.ok(button);
    const before = view.requests.length;
    button.dispatchEvent(new Event("click"));
    assert.equal(view.requests.length, before);
    assert.equal(view.elements.providerConfigGrid.querySelector('select[name="defaultModel"]'), null);
    view.elements.providerConfigGrid.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle();
    assert.equal(view.requests.find((request) => request.method === "PUT")?.body?.defaultModel, "chosen");
    assert.equal(new UnifiedProviderConfigService(persistence).get(config.id)?.defaultModel, "chosen");
  });
  test(`${type} Provider 只维护一份模型列表，不渲染独立推理表单`, (t) => {
    const config = provider(type);
    const view = fixture(t, [config]);
    view.controller.focusProviderCard(config.id);
    const card = view.elements.providerConfigGrid;
    assert.equal(card.querySelector('[data-role="providerReasoning"]'), null);
    assert.equal(card.querySelectorAll('[data-role="providerModelEditor"]').length, 1);
    assert.equal(card.querySelectorAll('textarea[name="models"]').length, 0);
    assert.equal(card.querySelector('[data-role="reasoningModel"]'), null);
    assert.equal(card.querySelector('[data-role="saveReasoningPolicy"]'), null);
    assert.equal(Object.hasOwn(config, "reasoningPolicy"), false);
    assert.equal(view.requests.some((request) => request.url.endsWith("/reasoning-policy")), false);
  });
}

test("普通保存和重载只维护 Provider，不携带已移除的推理字段", async (t) => {
  const { service, persistence } = tempService(t);
  const config = service.create({ type: "openai-compatible", displayName: "one",
    baseUrl: "https://one.invalid/v1", models: ["shared"] });
  const view = fixture(t, [config], [], (request) => ({
    config: service.save(config.id, request.body!),
  }));
  view.controller.focusProviderCard(config.id);
  view.elements.providerConfigGrid.querySelector('[name="displayName"]')!.value = "renamed";
  view.elements.providerConfigGrid.querySelector('[data-role="modelAdd"]')!.dispatchEvent(new Event("click"));
  view.elements.providerConfigGrid.querySelector('[data-role="modelAddInput"]')!.value = "added";
  view.elements.providerConfigGrid.querySelector('[data-role="modelAddConfirm"]')!.dispatchEvent(new Event("click"));
  assert.equal(view.requests.length, 0);
  view.elements.providerConfigGrid.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle();
  const saved = view.requests.find((request) => request.method === "PUT")!;
  assert.equal(Object.hasOwn(saved.body!, "reasoningPolicy"), false);
  assert.equal(saved.body?.displayName, "renamed");
  assert.deepEqual(saved.body?.models, ["shared", "added"]);
  const reloaded = new UnifiedProviderConfigService(persistence).get(config.id)!;
  assert.equal(Object.hasOwn(reloaded, "reasoningPolicy"), false);
  assert.deepEqual(reloaded.models, ["shared", "added"]);
});

test("测试连接和刷新不提交推理草稿，模型名单不串到其他 Provider", async (t) => {
  const { service, persistence } = tempService(t);
  const one = service.create({ type: "openai-compatible", displayName: "one",
    baseUrl: "https://one.invalid/v1", models: ["shared"] });
  const two = service.create({ type: "openai-compatible", displayName: "two",
    baseUrl: "https://two.invalid/v1", models: ["shared"] });
  service.registerModelRefresher("openai-compatible", async () => ["refreshed"]);
  const view = fixture(t, [one, two], [], async (request) => {
    if (request.url.endsWith("/test")) return { ok: true, models: ["shared"] };
    if (request.url.endsWith("/refresh-models")) return { config: await service.refreshModels(one.id) };
    throw new Error("unexpected_request");
  });
  view.controller.focusProviderCard(one.id);
  view.elements.providerConfigGrid.querySelectorAll("button")
    .find((button) => button.textContent === "测试连接")!.dispatchEvent(new Event("click"));
  await settle();
  const tested = view.requests.find((request) => request.url.endsWith("/test"))!;
  assert.equal(Object.hasOwn(tested.body!, "reasoningPolicy"), false);
  view.elements.providerConfigGrid.querySelectorAll("button")
    .find((button) => button.textContent === "刷新模型")!.dispatchEvent(new Event("click"));
  await settle();
  assert.deepEqual(view.elements.providerConfigGrid.querySelectorAll(".provider-model-editor-row")
    .map((row) => row.dataset.modelId), ["refreshed"]);
  assert.equal(Object.hasOwn(service.get(one.id)!, "reasoningPolicy"), false);
  assert.deepEqual(service.get(two.id), two);
  assert.equal(Object.hasOwn(new UnifiedProviderConfigService(persistence).get(one.id)!, "reasoningPolicy"), false);
  view.controller.focusProviderCard(two.id);
  assert.deepEqual(view.elements.providerConfigGrid.querySelectorAll(".provider-model-editor-row")
    .map((row) => row.dataset.modelId), ["shared"]);
  assert.equal(view.requests.length, 2);
});

test("刷新缺项保留未保存默认草稿，不把它自动提交到 Provider", async (t) => {
  const { service } = tempService(t);
  const config = service.create({ type: "openai-compatible", displayName: "one",
    baseUrl: "https://one.invalid/v1", models: ["first", "chosen"], defaultModel: "first" });
  service.registerModelRefresher("openai-compatible", async () => ["remote"]);
  const view = fixture(t, [config], [], async (request) => {
    if (request.url.endsWith("/refresh-models")) return { config: await service.refreshModels(config.id) };
    if (request.method === "PUT") return { config: service.save(config.id, request.body!) };
    throw new Error("unexpected_request");
  }, true);
  view.controller.focusProviderCard(config.id);
  view.elements.providerConfigGrid.querySelector('[data-model-id="chosen"] [data-role="modelSetDefault"]')!.dispatchEvent(new Event("click"));
  view.elements.providerConfigGrid.querySelectorAll("button").find((button) => button.textContent === "刷新模型")!.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(service.get(config.id)?.defaultModel, "first");
  assert.equal(view.elements.providerConfigGrid.querySelector('[name="defaultModel"]')!.value, "chosen");
  assert.equal(view.requests.some((request) => request.method === "PUT"), false);
  view.elements.providerConfigGrid.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle();
  assert.equal(service.get(config.id)?.defaultModel, "chosen");
});

test("首次刷新固定默认后，已保存基线同步更新，无需再次确认未保存修改", async (t) => {
  const { service } = tempService(t);
  const config = service.create({ type: "openai-compatible", displayName: "new",
    baseUrl: "https://new.invalid/v1", models: [] });
  service.registerModelRefresher("openai-compatible", async () => ["discovered"]);
  const view = fixture(t, [config], [], async () => ({ config: await service.refreshModels(config.id) }));
  view.controller.focusProviderCard(config.id);
  const refresh = () => view.elements.providerConfigGrid.querySelectorAll("button")
    .find((button) => button.textContent === "刷新模型")!.dispatchEvent(new Event("click"));
  refresh(); await settle();
  assert.equal(service.get(config.id)?.defaultModel, "discovered");
  assert.equal(view.elements.providerConfigGrid.querySelector('[name="defaultModel"]')!.value, "discovered");
  // 默认确认返回 false：第二次仍发刷新，证明不被虚假的未保存草稿阻拦。
  refresh(); await settle();
  assert.equal(view.requests.length, 2);
});

test("保存失败不清空旧配置或禁用后续操作", async (t) => {
  const config = provider();
  const original = structuredClone(config);
  const view = fixture(t, [config], [], () => { throw new Error("save_failed"); });
  view.controller.focusProviderCard(config.id);
  view.elements.providerConfigGrid.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle();
  assert.deepEqual(view.state.providers[0], original);
  assert.equal(view.elements.providerConfigGrid.querySelector('[data-role="configMessage"]')!.textContent, "save_failed");
  assert.equal(view.elements.providerConfigGrid.querySelector('[type="submit"]')!.disabled, false);
});

test("65 份 Provider 只渲染一份详情与最多 256 行模型，不新增能力请求", (t) => {
  const providers = Array.from({ length: 65 }, (_, index) => ({ ...provider("openai-compatible", `p${index}`),
    models: Array.from({ length: 256 }, (_, modelIndex) => `m${modelIndex}`),
  }));
  const catalogs = providers.map((config) => ({ providerConfigId: config.id,
    models: Array.from({ length: 300 }, (_, index) => ({ id: `m${index}`, label: `${config.id}-m${index}` })),
  }));
  const view = fixture(t, providers, catalogs);
  const started = performance.now();
  for (let index = 0; index < 20; index++) view.controller.focusProviderCard(providers[index]!.id);
  view.controller.refreshSelectedProviderModelUsage();
  assert.equal(view.elements.providerStrip.children.length, 65);
  assert.equal(view.elements.providerConfigGrid.querySelectorAll("form").length, 1);
  assert.equal(view.elements.providerConfigGrid.querySelectorAll(".model-row").length, 256);
  assert.equal(view.elements.providerConfigGrid.querySelectorAll(".provider-model-editor-row").length, 24);
  assert.equal(view.elements.providerConfigGrid.querySelectorAll("datalist").length, 0);
  assert.equal(view.elements.providerConfigGrid.querySelectorAll('[data-role="providerReasoning"]').length, 0);
  assert.equal(view.requests.length, 0);
  assert.match(view.elements.providerConfigGrid.querySelector(".rank-name")!.textContent, /^p19-/);
  t.diagnostic(`65 Provider/256 模型，20 次切换和摘要刷新 ${(performance.now() - started).toFixed(2)}ms，新增请求 0`);
});

test("当前入口加载全局推理维护页，旧编辑器与兼容资源完全移除", () => {
  const source = readFileSync(new URL("./console-assets/console-api-provider.js", import.meta.url), "utf8");
  const entry = readConsoleCoreJs();
  const html = readFileSync(new URL("./console-assets/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(source, /createProviderReasoningEditor|reasoningEditors|reasoningDrafts|reasoningPolicy:/);
  assert.doesNotMatch(html, /console-provider-reasoning\.css/);
  assert.match(entry, /console-api-provider\.js\?v=console-provider-auto-reasoning-20261006/);
  assert.match(html, /console\.js\?v=[^"]*console-provider-auto-reasoning-20261006/);
  assert.match(html, /console\.js\?v=[^"]*console-model-capabilities-20261006/);
  assert.match(entry, /console-model-reasoning\.js\?v=console-model-capabilities-20261006/);
  for (const name of ["console-provider-reasoning.js", "console-provider-reasoning.css"]) {
    assert.equal(existsSync(new URL(`./console-assets/${name}`, import.meta.url)), false);
  }
});


test("右侧启停仅保存状态且保留草稿，失败恢复原开关，后续保存不覆盖状态", async (t) => {
  let failToggle = true;
  const view = fixture(t, [provider()], [], request => {
    if (Object.keys(request.body || {}).length === 1 && failToggle) throw new Error("暂时无法保存");
    return { config: { ...provider(), ...request.body } };
  });
  const grid = view.elements.providerConfigGrid;
  grid.querySelector('[name="displayName"]')!.value = "草稿";
  grid.querySelector('[name="apiKey"]')!.value = "draft-secret";
  let toggle = grid.querySelector('[data-role="providerSwitch"]')!;
  toggle.checked = false; toggle.dispatchEvent(new Event("change"));
  await settle();
  assert.equal(grid.querySelector('[data-role="providerSwitch"]')?.checked, true);
  assert.match(grid.textContent, /暂时无法保存/);
  failToggle = false;
  toggle = grid.querySelector('[data-role="providerSwitch"]')!;
  toggle.checked = false; toggle.dispatchEvent(new Event("change"));
  await settle();
  assert.equal(grid.querySelector('[name="displayName"]')?.value, "草稿");
  assert.equal(grid.querySelector('[name="apiKey"]')?.value, "draft-secret");
  assert.equal(grid.querySelector('[data-role="providerSwitch"]')?.checked, false);
  assert.deepEqual(view.requests[1].body, { enabled: false });
  grid.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle();
  assert.equal(view.requests[2].body?.enabled, false);
  assert.equal(grid.querySelector('[name="apiKey"]')?.value, "");
});

test("页内添加保留旧服务草稿，退出清理所有凭据草稿且不加载账号", async (t) => {
  const view = fixture(t, [provider()], [], () => ({ config: provider("openai-compatible", "new") }));
  const grid = view.elements.providerConfigGrid;
  grid.querySelector('[name="apiKey"]')!.value = "draft-secret";
  await view.controller.addProvider("openai-compatible");
  assert.equal(grid.querySelector('[name="displayName"]')?.value, "new");
  view.controller.focusProviderCard("one");
  assert.equal(grid.querySelector('[name="apiKey"]')?.value, "draft-secret");
  view.controller.closeProviderEditor({ force: true, restoreFocus: false });
  assert.equal(grid.querySelectorAll("form").length, 0);
  view.controller.renderProviderCards(view.state.providers);
  assert.equal(grid.querySelector('[name="apiKey"]')?.value, "");
  assert.equal(view.requests.length, 1);
});

test("独立启停不把已保存状态误判为表单草稿，刷新模型无需放弃修改确认", async (t) => {
  const config = provider();
  const view = fixture(t, [config], [], request => ({ config: { ...config, enabled: request.body?.enabled ?? false } }));
  const toggle = view.elements.providerConfigGrid.querySelector('[data-role="providerSwitch"]')!;
  toggle.checked = false;
  toggle.dispatchEvent(new Event("change"));
  await settle();
  view.elements.providerConfigGrid.querySelector('[data-role="refreshModels"]')!.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(view.requests.length, 2);
  assert.equal(view.requests[1].url, "/providers/one/refresh-models");
});

test("Console 官方账号面板在停用时禁用登录并透传后端错误原因", async () => {
  const el = (tag: string, className = "", text = "") => {
    const node = new TestElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const disabledPanel = createOfficialCodexAccountPanel({
    provider: { id: "official", enabled: false },
    requestJson: async () => { throw new Error("官方 Codex 未启用，请先启用并保存配置后再试。"); },
    el,
    t: (text: string) => text,
  });
  await settle();
  const disabledStatus = disabledPanel.querySelector("p")!;
  const disabledButtons = disabledPanel.querySelectorAll("button");
  assert.equal(disabledStatus.textContent, "官方 Codex 未启用，请先开启上方开关后再登录。");
  assert.equal(disabledButtons[0]?.disabled, true);

  const enabledPanel = createOfficialCodexAccountPanel({
    provider: { id: "official", enabled: true },
    requestJson: async (url: string) => {
      if (url.endsWith("/login")) throw new Error("官方 Codex 运行端口被占用，请检查端口冲突后重试。");
      return { loggedIn: false };
    },
    el,
    t: (text: string) => text,
  });
  await settle();
  const loginButton = enabledPanel.querySelectorAll("button")[0]!;
  loginButton.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(enabledPanel.querySelector("p")?.textContent, "官方 Codex 运行端口被占用，请检查端口冲突后重试。");
});

test("Console Antigravity 账号面板支持拉起授权、提交授权码与切换账号", async () => {
  const el = (tag: string, className = "", text = "") => {
    const node = new TestElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  let loggedIn = false;
  const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  const panel = createAntigravityAccountPanel({
    provider: { id: "agy-1", enabled: true },
    requestJson: async (url: string, options: { method?: string; body?: string } = {}) => {
      const body = options.body ? JSON.parse(options.body) : undefined;
      requests.push({ url, method: options.method ?? "GET", ...(body ? { body } : {}) });
      if (url.endsWith("/antigravity-account") || url.endsWith("/antigravity-account?refresh=1")) {
        return {
          installed: true,
          loggedIn,
          version: "1.5.20",
          ...(loggedIn ? { tierName: "Google AI Pro" } : {}),
        };
      }
      if (url.endsWith("/antigravity-account/label")) {
        return { ok: true, accountLabel: body?.accountLabel };
      }
      if (url.endsWith("/antigravity-account/login")) {
        return {
          loginId: "login-agy-1",
          verificationUrl: "https://accounts.google.com/o/oauth2/auth?state=ok",
          expiresAt: "2026-11-30T09:00:00.000Z",
        };
      }
      if (url.endsWith("/antigravity-account/submit")) {
        loggedIn = true;
        return { ok: true, loggedIn: true };
      }
      return { ok: true };
    },
    el,
    t: (text: string) => text,
  });
  await settle();

  const buttons = panel.querySelectorAll("button");
  const submitButton = buttons.find((button) => button.textContent === "提交授权码")!;
  const loginButton = buttons.find((button) => button.textContent === "登录 Google 账号")!;
  assert.equal(panel.querySelector("p")?.textContent, "尚未登录 Antigravity 账号");

  loginButton.dispatchEvent(new Event("click"));
  await settle();
  const link = panel.querySelector("a")!;
  assert.equal(link.hidden, false);
  assert.equal(link.href, "https://accounts.google.com/o/oauth2/auth?state=ok");

  const input = panel.querySelector("input")!;
  input.value = "auth-code-123";
  submitButton.dispatchEvent(new Event("click"));
  await settle();

  assert.equal(panel.querySelector("p")?.textContent, "Antigravity 账号已登录 · Google AI Pro · v1.5.20");
  assert.equal(loginButton.textContent, "切换账号");
  const saveLabelButton = buttons.find((button) => button.textContent === "保存备注")!;
  const labelInput = panel.querySelectorAll("input")[1]!;
  labelInput.value = "工作号";
  saveLabelButton.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(panel.querySelector("p")?.textContent, "Antigravity 账号已登录 · Google AI Pro · v1.5.20 · 账号备注已保存");
  assert.deepEqual(
    requests.map((item) => `${item.method} ${item.url}`),
    [
      "GET /providers/agy-1/antigravity-account",
      "POST /providers/agy-1/antigravity-account/login",
      "POST /providers/agy-1/antigravity-account/submit",
      "GET /providers/agy-1/antigravity-account?refresh=1",
      "POST /providers/agy-1/antigravity-account/label",
    ],
  );
});
