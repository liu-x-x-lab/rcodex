import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildMemoryConfigInput, buildMemoryEntryInput, buildMemoryQuery, createConsoleMemoryController, memoryJobErrorLabel, memoryTokenLabel } from "./console-assets/console-memory.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";
const settings = { revision: 3, mode: "manual", providerId: "api-1", model: "model-1", maxContextTokens: 1200, maxSessionTokens: 4000, monthlyTokenBudget: 300000, maxInputTokens: 6000, maxOutputTokens: 1200 };
const options = { providers: [{ id: "api-1", displayName: "Organizer", models: ["model-1"], defaultModel: "model-1" }], recallProviders: [{ id: "codex-1", displayName: "Codex" }], projects: [{ id: "p-1", name: "Project", workspacePaths: [] }] };
const entry = { id: "entry-1", version: 2, subject: "<img src=x onerror=alert(1)>", text: "记忆正文\n第二行", kind: "preference", scope: "personal", aliases: [], projectId: null, useCount: 7, source: { role: "manual", excerpt: "原始依据" } };
test("记忆查询固定20条，搜索与范围在服务端筛选", () => {
  const query = new URL(`http://test${buildMemoryQuery({ offset: -2, limit: 999, query: " 构建机 ", scope: "project", projectId: "p-1" })}`).searchParams;
  assert.equal(query.get("limit"), "20"); assert.equal(query.get("offset"), "0"); assert.equal(query.get("query"), "构建机"); assert.equal(query.get("projectId"), "p-1");
  assert.equal(buildMemoryQuery({ offset: 20, state: "failed" }, true), "/memory/jobs?offset=20&limit=20&state=failed");
});
test("缺失计量不能当作实测零值", () => {
  assert.equal(memoryTokenLabel(null), "未知"); assert.equal(memoryTokenLabel(undefined), "未知"); assert.equal(memoryTokenLabel(0), "0"); assert.equal(memoryTokenLabel(-1), "未知");
});
test("记忆编辑保留版本、资源范围与凭据引用", () => {
  const result = buildMemoryEntryInput({ kind: "resource", scope: "project", projectId: "p-1", subject: " 构建机 ", text: " 原文 ", aliases: "104，Mac,104", version: 2, credentialRef: "AGENTS.local.env / TEST_PASSWORD" });
  assert.equal(result.version, 2); assert.equal(result.projectId, "p-1"); assert.deepEqual(result.aliases, ["104", "Mac"]); assert.equal(result.resource.credentialRef, "AGENTS.local.env / TEST_PASSWORD");
  assert.equal(buildMemoryEntryInput({ kind: "preference", scope: "personal", projectId: "p-1", subject: "中文", text: "中文交流" }).projectId, null);
  assert.throws(() => buildMemoryEntryInput({ kind: "preference", scope: "project", subject: "x", text: "y" }), /请选择项目/);
});
test("配置沿用整理模型且无需选择记忆Provider范围", () => {
  assert.equal(Object.hasOwn(buildMemoryConfigInput(settings, settings, options), "allowedProviderIds"), false);
  assert.throws(() => buildMemoryConfigInput(settings, { ...settings, model: "sdk-fallback" }, options), /可用/);
  assert.throws(() => buildMemoryConfigInput(settings, { ...settings, maxContextTokens: 3000, maxSessionTokens: 1200 }, options), /会话预算/);
  assert.throws(() => buildMemoryConfigInput(settings, { ...settings, maxOutputTokens: -1 }, options), /允许范围/);
  assert.equal(buildMemoryConfigInput(settings, { ...settings, mode: "automatic", providerId: "" }, options).providerId, null);
  assert.equal(buildMemoryConfigInput(settings, { ...settings, providerId: "" }, options).model, null);
});
test("每月预算允许0不限，空白和非法额度不能意外关闭限制", () => {
  for (const value of [0, "0"]) {
    const result = buildMemoryConfigInput(settings, { ...settings, monthlyTokenBudget: value }, options);
    assert.equal(result.monthlyTokenBudget, 0);
    assert.equal(result.maxInputTokens, settings.maxInputTokens);
    assert.equal(result.maxContextTokens, settings.maxContextTokens);
  }
  for (const value of ["", " ", null, false, -1, 500, 1000.5, 100000001]) {
    assert.throws(() => buildMemoryConfigInput(settings, { ...settings, monthlyTokenBudget: value }, options), /允许范围/);
  }
  assert.equal(buildMemoryConfigInput(settings, { ...settings, monthlyTokenBudget: 1000 }, options).monthlyTokenBudget, 1000);
});
class FakeElement extends EventTarget {
  tagName: string; children: FakeElement[] = []; parent: FakeElement | null = null; textContent = ""; value = ""; id = ""; disabled = false; checked = false; hidden = false; open = false; type = ""; className = ""; dataset: Record<string, string> = {}; attributes: Record<string, string> = {}; owner: FakeDocument;
  classList = { toggle() {}, add() {}, remove() {} };
  constructor(tag: string, owner: FakeDocument) { super(); this.tagName = tag.toUpperCase(); this.owner = owner; }
  get isConnected(): boolean { return this === this.owner.root || Boolean(this.parent?.isConnected); }
  get parentElement(): FakeElement | null { return this.parent; }
  setAttribute(key: string, value: string) { this.attributes[key] = value; } removeAttribute(key: string) { delete this.attributes[key]; }
  append(...children: FakeElement[]) { for (const child of children) { child.parent = this; this.children.push(child); } }
  replaceChildren(...children: FakeElement[]) { for (const child of this.children) child.parent = null; this.children = []; this.textContent = ""; this.append(...children); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  focus() { this.owner.activeElement = this; } click() { this.dispatchEvent(new Event("click")); }
  all(): FakeElement[] { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(selector: string) { return this.all().filter((e) => selector === "input:checked" ? e.tagName === "INPUT" && e.checked : false); }
}
class FakeDocument {
  root = new FakeElement("div", this); activeElement: FakeElement | null = null;
  createElement(tag: string) { return new FakeElement(tag, this); }
  getElementById(id: string) { return id === "memoryContent" ? this.root : this.root.all().find((e) => e.id === id); }
}
function deferred() { let resolve!: (value: any) => void; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; }
const flush = () => new Promise<void>((done) => setImmediate(done));
function fixture(custom?: (path: string, input: any) => any) {
  const doc = new FakeDocument(); const calls: Array<{ path: string; input: any }> = []; const timers = new Map<number, () => void>(); let timerId = 0;
  const requestJson = async (path: string, input?: any) => {
    calls.push({ path, input }); const special = custom?.(path, input); if (special !== undefined) return special;
    if (path === "/memory/config") return { config: settings, available: true };
    if (path === "/memory/options") return options;
    if (path === "/memory/stats") return { activeEntries: 1, totalUses: 7, usedEntries: 1, usage: { inputTokens: null, outputTokens: 0, cachedInputTokens: null, unknownJobs: 1 }, month: "2026-11", jobs: {} };
    if (path.startsWith("/memory/graph?")) return { items: [{ ...entry, importance: "core" }], total: 1, activeTotal: 1, counts: { preference: 1 } };
    if (path.startsWith("/memory/entries?")) return { items: [entry], total: 1 };
    if (path === "/memory/entries/entry-1") return { entry };
    if (path.startsWith("/memory/jobs?")) return { items: [], total: 0 };
    return {};
  };
  const controller = createConsoleMemoryController({ requestJson, documentRef: doc, windowRef: { setTimeout(fn: () => void) { timers.set(++timerId, fn); return timerId; }, clearTimeout(id: number) { timers.delete(id); } } });
  const find = (text: string, tag = "BUTTON") => doc.root.all().find((el) => el.tagName === tag && (el.textContent === text || el.attributes['aria-label'] === text))!;
  return { doc, controller, calls, timers, find };
}
test("首页只读取星系，列表和整理统计按展开加载且正文使用文本呈现", async () => {
  const f = fixture(); await f.controller.load();
  assert.equal(f.calls.some(c => /\/memory\/(?:stats|jobs|entries)/.test(c.path)), false);
  f.find("查看记忆").click(); await flush(); assert.ok(f.find(entry.subject)); assert.equal(f.find(entry.subject).children.length, 0); assert.ok(f.doc.root.all().some((e) => e.textContent.includes("提供给模型次数 7")));
  assert.equal(f.calls.filter((c) => c.path.startsWith("/memory/entries?")).length, 1);
  const activity = f.find("整理记录与用量", "SUMMARY").parentElement!; activity.open = true; activity.dispatchEvent(new Event('toggle')); await flush(); assert.ok(f.doc.root.all().some((e) => e.textContent === "未知"));
});
test("搜索防抖且离开停止，登出忽略迟到的配置响应", async () => {
  const f = fixture(); await f.controller.load(); f.find("查看记忆").click(); await flush(); const search = f.doc.getElementById('memoryPanel-entries')!.all().find((e) => e.type === "search")!;
  search.value = "构建机"; search.dispatchEvent(new Event("input")); search.value = "NAS"; search.dispatchEvent(new Event("input")); assert.equal(f.timers.size, 1); f.controller.deactivate(); assert.equal(f.timers.size, 0);
  const pending = deferred(); const other = fixture((path) => path === "/memory/config" ? pending.promise : undefined); const loading = other.controller.load(); other.controller.reset(); pending.resolve({ config: settings, available: true }); await loading; assert.equal(other.doc.root.children.length, 0); assert.equal(other.calls.length, 1);
});
test("编辑冲突保留草稿并在提交中携带旧版本", async () => {
  const f = fixture((path, input) => path === "/memory/entries/entry-1" && input?.method === "PUT" ? Promise.reject(Object.assign(new Error("conflict"), { status: 409 })) : undefined);
  await f.controller.load(); f.find("查看记忆").click(); await flush(); f.find(entry.subject).click(); await flush(); f.find("修改").click();
  const form = f.doc.root.all().find((e) => e.tagName === "FORM" && e.all().some((x) => x.tagName === "TEXTAREA"))!; const text = form.all().find((e) => e.tagName === "TEXTAREA")!; text.value = "用户尚未保存的修正";
  form.dispatchEvent(new Event("submit", { cancelable: true })); await flush(); assert.ok(text.isConnected); assert.equal(text.value, "用户尚未保存的修正"); assert.ok(form.all().some((e) => e.textContent.includes("当前输入已保留"))); assert.equal(JSON.parse(f.calls.find((c) => c.input?.method === "PUT")!.input.body).version, 2);
});
test("记忆导航使用惰性加载、生命周期清理和窄屏样式", () => {
  const html = readFileSync(new URL("./console-assets/index.html", import.meta.url), "utf8"); const source = readConsoleCoreJs(); const css = readFileSync(new URL("./console-assets/console-memory.css", import.meta.url), "utf8");
  assert.match(html, /data-view="memory"/); assert.match(html, /id="view-memory"/); assert.match(source, /exportName: "createConsoleMemoryController"/); assert.match(source, /memoryFeatureLoader\.reset\(\)/); assert.match(css, /@media \(max-width: 760px\)/);
});

test("不提供手工新增入口，存储不可用时隐藏管理区域并保留刷新入口", async () => {
  const f = fixture((path) => path === "/memory/config" ? { config: null, available: false, error: "存储不可用" } : undefined);
  await f.controller.load(); assert.equal(f.find("新建记忆"), undefined); assert.equal(f.find("整理资料"), undefined); assert.equal(f.find("补充资料", "SUMMARY"), undefined); assert.equal(f.find("刷新").disabled, false);
  assert.equal(f.doc.getElementById("memoryPanel-settings")?.hidden, true); assert.ok(f.doc.root.all().some((e) => e.textContent === "存储不可用")); assert.equal(f.calls.length, 1);
});

test("打开模型配置刷新策略版本，未编辑设置使用最新版本保存", async () => {
  let revision = 3;
  const f = fixture((path, input) => {
    if (path === "/memory/config" && !input?.method) return { config: { ...settings, revision }, available: true };
  });
  await f.controller.load(); revision += 1; f.find("模型配置").click(); await flush();
  const configForm = f.doc.root.all().find((e) => e.tagName === "FORM" && e.all().some((x) => x.textContent === "保存设置"))!;
  configForm.dispatchEvent(new Event("submit", { cancelable: true })); await flush();
  const call = f.calls.find((c) => c.path === "/memory/config" && c.input?.method === "PUT")!;
  assert.equal(JSON.parse(call.input.body).revision, 4);
});

test("不限开关保存为0，重新启用时恢复同一表单的额度草稿", async () => {
  const f = fixture((path, input) => path === "/memory/config" && input?.method === "PUT"
    ? { config: { ...JSON.parse(input.body), revision: 4 }, available: true } : undefined);
  await f.controller.load();
  const budget = f.find("每月整理 Token 预算", "INPUT");
  const unlimited = f.find("每月整理预算不限", "INPUT");
  const form = f.find("保存设置").parentElement!;
  budget.value = "420000";
  unlimited.checked = true; unlimited.dispatchEvent(new Event("change"));
  assert.equal(budget.disabled, true); assert.equal(budget.value, "420000");
  f.controller.render();
  assert.equal(budget.value, "420000");
  form.dispatchEvent(new Event("submit", { cancelable: true })); await flush();
  const first = JSON.parse(f.calls.find(c => c.input?.method === "PUT")!.input.body);
  assert.equal(first.monthlyTokenBudget, 0); assert.equal(first.maxInputTokens, 6000);
  assert.equal(unlimited.checked, true); assert.equal(budget.disabled, true); assert.equal(budget.value, "420000");
  unlimited.checked = false; unlimited.dispatchEvent(new Event("change"));
  assert.equal(budget.disabled, false); assert.equal(budget.value, "420000");
  form.dispatchEvent(new Event("submit", { cancelable: true })); await flush();
  assert.equal(JSON.parse(f.calls.filter(c => c.input?.method === "PUT").at(-1)!.input.body).monthlyTokenBudget, 420000);
});

test("读取不限设置和统计时明确显示不限，实际零消耗仍显示0", async () => {
  const f = fixture(path => {
    if (path === "/memory/config") return { config: { ...settings, monthlyTokenBudget: 0 }, available: true };
    if (path === "/memory/stats") return { activeEntries: 0, totalUses: 0, usedEntries: 0,
      usage: { inputTokens: 0, outputTokens: null, budgetUsedTokens: 120 }, monthlyTokenBudget: 0, jobs: {}, month: "2026-11" };
  });
  await f.controller.load();
  assert.equal(f.find("每月整理预算不限", "INPUT").checked, true);
  const budget = f.find("每月整理 Token 预算", "INPUT");
  assert.equal(budget.disabled, true); assert.equal(budget.value, "300000");
  f.find("查看记忆").click(); await flush();
  const activity = f.find("整理记录与用量", "SUMMARY").parentElement!;
  activity.open = true; activity.dispatchEvent(new Event("toggle")); await flush();
  const valueOf = (label: string) => activity.all().find(e => e.tagName === "SPAN" && e.textContent === label)!.parentElement!.children.find(e => e.tagName === "STRONG")!.textContent;
  assert.equal(valueOf("每月整理 Token 预算"), "不限");
  assert.equal(valueOf("输入 Token"), "0"); assert.equal(valueOf("输出 Token"), "未知");
});

test("月预算保存冲突保留不限开关和额度草稿", async () => {
  const f = fixture((path, input) => path === "/memory/config" && input?.method === "PUT"
    ? Promise.reject(Object.assign(new Error("conflict"), { status: 409 })) : undefined);
  await f.controller.load();
  const budget = f.find("每月整理 Token 预算", "INPUT");
  const unlimited = f.find("每月整理预算不限", "INPUT");
  budget.value = "580000"; unlimited.checked = true; unlimited.dispatchEvent(new Event("change"));
  f.find("保存设置").parentElement!.dispatchEvent(new Event("submit", { cancelable: true })); await flush();
  f.controller.render();
  assert.equal(unlimited.checked, true); assert.equal(budget.disabled, true); assert.equal(budget.value, "580000");
});

test("移除手工项目入口后编辑仍保留原项目归属", async () => {
  const projectEntry = { ...entry, scope: 'project', projectId: 'p-1' };
  const f = fixture((path) => path === '/memory/entries/entry-1' ? { entry: projectEntry } : undefined);
  await f.controller.load(); f.find('查看记忆').click(); await flush(); f.find(entry.subject).click(); await flush(); f.find('修改').click();
  for (const label of ['登记项目', '绑定项目', '调整项目归属']) assert.equal(f.doc.root.all().some(e => e.textContent === label), false);
  const form = f.doc.getElementById('memoryEntryForm')!;
  assert.equal(form.all().some(e => e.textContent === '范围' || e.textContent === '项目'), false);
  form.dispatchEvent(new Event('submit', { cancelable: true })); await flush();
  const body = JSON.parse(f.calls.find(c => c.path === '/memory/entries/entry-1' && c.input?.method === 'PUT')!.input.body);
  assert.equal(body.scope, 'project'); assert.equal(body.projectId, 'p-1'); assert.equal(body.version, 2);
  assert.equal(f.calls.some(c => /\/memory\/(?:sessions|projects)/.test(c.path)), false);
});

test("收起整理记录后停止轮询，并忽略迟到响应", async () => {
  const pending = deferred(); let first = true;
  const f = fixture(path => {
    if (path === '/memory/stats') {
      if (first) { first = false; return { activeEntries: 1, jobs: { running: 1 } }; }
      return pending.promise;
    }
  });
  await f.controller.load(); f.find('查看记忆').click(); await flush();
  const activity = f.find('整理记录与用量', 'SUMMARY').parentElement!;
  activity.open = true; activity.dispatchEvent(new Event('toggle')); await flush(); assert.equal(f.timers.size, 1);
  [...f.timers.values()][0]!();
  activity.open = false; activity.dispatchEvent(new Event('toggle')); assert.equal(f.timers.size, 0);
  pending.resolve({ activeEntries: 999, jobs: { running: 1 } }); await flush();
  assert.equal(f.timers.size, 0); assert.equal(f.doc.root.all().some(e => e.textContent === '999'), false);
});

test("整理失败提供操作含义，未知错误不泄漏内部错误码", () => {
  assert.equal(memoryJobErrorLabel("memory_model_request_failed"), "整理模型请求失败");
  assert.equal(memoryJobErrorLabel("memory_new_internal_code"), "整理未完成，请检查设置后重试");
});
