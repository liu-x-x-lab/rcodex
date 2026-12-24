import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createAgentIcon, labelAgentIcon } from "./console-assets/console-agent-icons.js";
import { createAgentRelationships, agentRelationshipText, groupAgentRelationships, sortAgentRelationships } from "./console-assets/console-agent-relationships.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

// 只模拟面板使用的 DOM 行为，验证真实 sync 路径而非另写一套归属算法。
class Node {
  children: Node[] = [];
  parentElement: Node | null = null;
  className = "";
  textContent = "";
  hidden = false;
  rcodexMessageView?: { kind: string; turnId?: string; callId?: string; agentLaunch?: boolean };
  attributes = new Map<string, string>();
  setAttribute(key: string, value: string) { this.attributes.set(key, value); }
  title = "";
  disabled = false;
  events = new Map<string, () => void>();
  addEventListener(type: string, action: () => void) { this.events.set(type, action); }
  replaceChildren(...nodes: Node[]) { for (const child of [...this.children]) child.remove(); this.append(...nodes); }
  focus() {}
  scrollIntoView() {}
  get firstElementChild() { return this.children[0] || null; }
  get nextElementSibling(): Node | null {
    const siblings = this.parentElement?.children || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  remove() {
    if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
  append(...nodes: Node[]) { for (const node of nodes) this.insertBefore(node, null); }
  insertBefore(node: Node, next: Node | null) {
    node.remove();
    const index = next ? this.children.indexOf(next) : this.children.length;
    if (index < 0) throw new Error("插入锚点不属于目标节点");
    this.children.splice(index, 0, node);
    node.parentElement = this;
  }
  querySelector(selector: string): Node | null {
    for (const child of this.children) {
      if (child.className === selector.slice(1)) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
}

function harness() {
  const list = new Node();
  const opened: unknown[] = [];
  const stopped: unknown[] = [];
  let stopStatus: string | null = null;
  const statusKinds: string[] = [];
  const controller = createAgentRelationships({ document: { createElement: () => new Node(), createElementNS: () => new Node() }, list,
    t: (value: string) => value, avatar: () => new Node(), statusLabel: (value: string) => value,
    formatDateTime: (value: string) => `formatted:${value}`,
    statusIcon: (status: string) => { statusKinds.push(status); return new Node(); },
    stopController: () => ({ status: () => stopStatus, stop: (ids: unknown) => stopped.push(ids) }), openDetail: (agent: unknown) => opened.push(agent) });
  const row = (kind: string, turnId: string, callId = "spawn") => {
    const node = new Node(); node.rcodexMessageView = { kind, turnId, ...(kind === "launch" ? { callId, agentLaunch: true } : {}) }; list.append(node); return node;
  };
  return { list, opened, stopped, statusKinds, controller, row, setStopStatus: (value: string) => { stopStatus = value; } };
}

test("关系列表排序保留状态分组，组内按真实更新时间倒序且不修改输入", () => {
  const agent = (id: string, status: string, updatedAt: string) => Object.freeze({ id, status, updatedAt });
  const agents = Object.freeze([
    agent("done-new", "completed", "2026-11-03T00:00:00Z"),
    agent("running-old", "running", "2026-11-01T10:00:00Z"),
    agent("failed-new", "failed", "2026-11-02T10:00:00Z"),
    agent("waiting-new", "waitingApproval", "2026-11-02T10:00:00Z"),
    agent("pending-middle", "pending", "2026-11-02T09:00:00Z"),
    agent("interrupted-old", "interrupted", "2026-11-01T10:00:00Z"),
    agent("done-old", "completed", "2026-11-01T10:00:00Z"),
  ]);
  const sorted = sortAgentRelationships(agents);
  assert.deepEqual(sorted.map((item: any) => item.id), ["waiting-new", "pending-middle", "running-old", "failed-new", "interrupted-old", "done-new", "done-old"]);
  assert.equal(sorted[0], agents[3]);
  assert.equal(agents[0]!.id, "done-new");
  assert.deepEqual(sortAgentRelationships([]), []);
});

test("同一时刻按输入倒序，不按ISO字符串或其他活动时间排序", () => {
  const agents = [
    { id: "first", status: "running", updatedAt: "2026-11-02T10:00:00Z", lastToolActivityAt: "2099-01-01T00:00:00Z" },
    { id: "second", status: "running", updatedAt: "2026-11-02T18:00:00+08:00" },
    { id: "third", status: "running", updatedAt: "2026-11-02T10:00:00.000Z" },
  ];
  assert.deepEqual(sortAgentRelationships(agents).map((item: any) => item.id), ["third", "second", "first"]);
  const invalid = [undefined, "", "invalid", null, 123, Infinity, NaN].map((updatedAt, index) => ({
    id: String(index), status: "running", updatedAt, createdAt: "2099-01-01T00:00:00Z", lastActivityAt: "2099-01-01T00:00:00Z",
  }));
  assert.deepEqual(sortAgentRelationships(invalid).map((item: any) => item.id), ["6", "5", "4", "3", "2", "1", "0"]);
});

test("有效新时间、非法时间和有效旧时间混排保持传递性，非法项统一排组尾", () => {
  const newest = { id: "new", status: "running", updatedAt: "2026-11-02T10:00:00Z" };
  const oldest = { id: "old", status: "running", updatedAt: "2026-11-01T10:00:00Z" };
  const invalid = { id: "invalid", status: "running", updatedAt: "invalid" };
  // 三项全部排列覆盖逐对缺值回退造成的比较环。
  for (const agents of [[newest, invalid, oldest], [newest, oldest, invalid], [invalid, newest, oldest], [invalid, oldest, newest], [oldest, newest, invalid], [oldest, invalid, newest]]) {
    assert.deepEqual(sortAgentRelationships(agents).map((item: any) => item.id), ["new", "old", "invalid"]);
  }
  for (const status of ["running", "failed", "completed"]) {
    const agents = [newest, invalid, oldest, { id: "missing" }, { id: "blank", updatedAt: "" }, { ...newest, id: "same-time" }]
      .map((agent) => ({ ...agent, status }));
    assert.deepEqual(sortAgentRelationships(agents).map((item: any) => item.id), ["same-time", "new", "old", "blank", "missing", "invalid"]);
  }
});

test("关系卡和输入栏目录一致排序，更新后复用节点、父锚及原折叠状态", () => {
  const h = harness(), menu = new Node();
  const launch = h.row("launch", "turn");
  const agent = (id: string, status: string, day: number) => ({ id, task: id, threadId: id,
    parentTurnId: "turn", originToolCallId: "spawn", status, updatedAt: `2026-11-0${day}T10:00:00Z` });
  const agents = [agent("running-old", "running", 1), agent("done-old", "completed", 1),
    agent("failed-new", "failed", 3), agent("pending-new", "pending", 2), agent("done-new", "completed", 2), agent("interrupted-old", "interrupted", 1)];
  h.setStopStatus("ready");
  h.controller.sync("s", agents); h.controller.navigation(menu);
  const panel = launch.children[0]!;
  const active = panel.querySelector(".agent-relationship-active")!;
  const done = panel.querySelector(".agent-relationship-done")!;
  const doneBody = panel.querySelector(".agent-relationship-done-body")!;
  const titles = (container: Node, selector: string) => container.children.map((row) => row.querySelector(selector)!.textContent);
  assert.deepEqual(titles(active, ".agent-relationship-title"), ["pending-new", "running-old", "failed-new", "interrupted-old"]);
  assert.deepEqual(titles(doneBody, ".agent-relationship-title"), ["done-new", "done-old"]);
  assert.deepEqual(menu.children.map(row => row.title.split(" · ")[0]), ["pending-new", "running-old", "failed-new", "interrupted-old", "done-new", "done-old"]);
  assert.ok(!(done as any).open);
  assert.equal(active.children[0]!.querySelector(".agent-relationship-actions")!.children[1]!.hidden, true);
  assert.equal(active.children[1]!.querySelector(".agent-relationship-actions")!.children[1]!.hidden, false);
  const running = active.children[1], pending = active.children[0], navigation = menu.children[1];
  (done as any).open = true;
  h.row("stage", "turn");
  h.controller.sync("s", [{ ...agents[0], updatedAt: "2026-11-04T10:00:00Z" }, ...agents.slice(1)]);
  h.controller.navigation(menu);
  assert.equal(launch.children[0], panel);
  assert.equal(active.children[0], running);
  assert.equal(active.children[1], pending);
  assert.equal(menu.children[0], navigation);
  assert.equal((done as any).open, true);
  h.controller.sync("s", [{ ...agents[0], updatedAt: "2026-11-04T10:00:00Z" }, ...agents.slice(1)]);
  h.controller.navigation(menu);
  assert.equal(active.children[0], running);
  assert.equal(menu.children[0], navigation);
});

test("展示排序在既有截断后执行，不改变20或200项集合", () => {
  const agents = Array.from({ length: 250 }, (_, index) => ({ id: String(index), task: String(index), threadId: String(index),
    parentTurnId: "turn", originToolCallId: "spawn", status: "running", updatedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString() }));
  for (const history of [false, true]) {
    const h = harness(), menu = new Node();
    h.row("launch", "turn");
    h.controller.sync("s", agents, { history }); h.controller.navigation(menu);
    const expected = agents.slice(0, history ? 200 : 20).reverse().map((agent) => agent.id);
    assert.deepEqual(h.list.querySelector(".agent-relationship-active")!.children.map((row) => row.querySelector(".agent-relationship-title")!.textContent), expected);
    assert.deepEqual(menu.children.map((row) => row.title.split(" · ")[0]), expected);
  }
});

test("卡片显示可靠工具指标，合法零保留且历史缺值不伪造", () => {
  const h = harness();
  h.row("launch", "turn");
  const agent = { id: "a", turnId: "turn", parentTurnId: "turn", originToolCallId: "spawn", status: "running" };
  h.controller.sync("s", [agent]);
  const metrics = h.list.querySelector(".agent-relationship-metrics")!;
  const calls = h.list.querySelector(".agent-relationship-tool-count")!;
  const executed = h.list.querySelector(".agent-relationship-executed")!;
  assert.equal(metrics.hidden, true);
  const time = "2026-11-02T10:20:30.000Z";
  h.controller.sync("s", [{ ...agent, toolCallCount: 0, lastToolActivityAt: time }]);
  assert.equal(metrics.hidden, false);
  assert.equal(calls.textContent, "工具调用 0");
  assert.equal(calls.title, "本次运行的工具调用次数");
  assert.equal(executed.textContent, `最近工具调用 formatted:${time}`);
  assert.equal(executed.attributes.get("datetime"), time);
  h.controller.sync("s", [{ ...agent, toolCallCount: 12, lastToolActivityAt: time, updatedAt: "2026-11-02T11:00:00Z" }]);
  assert.equal(calls.textContent, "工具调用 12");
  assert.equal(executed.attributes.get("datetime"), time);
  assert.equal(h.list.querySelector(".agent-relationship-metrics"), metrics);
  for (const value of [undefined, null, -1, 1.5, "3", Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    h.controller.sync("s", [{ ...agent, toolCallCount: value, lastToolActivityAt: "invalid", lastActivityAt: time }]);
    assert.equal(metrics.hidden, true);
    assert.equal(calls.textContent, "");
    assert.equal(executed.attributes.get("datetime"), "");
  }
  h.controller.sync("s", [{ ...agent, lastToolActivityAt: time }]);
  assert.equal(metrics.hidden, false);
  assert.equal(calls.hidden, true);
  assert.equal(executed.hidden, false);
});

test("图标操作保留名称和最新任务回调，停止中不破坏图标", () => {
  const h = harness();
  h.row("launch", "turn");
  h.setStopStatus("ready");
  const agent = { id: "a", threadId: "thread", turnId: "turn", parentTurnId: "turn", originToolCallId: "spawn", status: "running" };
  h.controller.sync("s", [agent]);
  const actions = h.list.querySelector(".agent-relationship-actions")!;
  const [view, stop] = actions.children;
  assert.equal(view!.textContent, "");
  assert.equal(view!.attributes.get("aria-label"), "查看流水");
  assert.equal(view!.title, "查看流水");
  assert.equal(stop!.attributes.get("data-agent-stop"), "true");
  assert.equal(view!.attributes.has("data-agent-stop"), false);
  assert.equal(h.list.querySelector(".agent-relationship-header")!.children[1]!.attributes.get("data-agent-stop"), "true");
  const icon = stop!.firstElementChild;
  view!.events.get("click")!();
  stop!.events.get("click")!();
  assert.deepEqual(h.opened, [agent]);
  assert.deepEqual(h.stopped, [["thread"]]);
  h.setStopStatus("pending");
  h.controller.sync("s", [agent]);
  assert.equal(stop!.disabled, true);
  assert.equal(stop!.attributes.get("aria-busy"), "true");
  assert.equal(stop!.title, "正在停止");
  assert.equal(stop!.firstElementChild, icon);
});

test("抽屉停止按钮使用图标并保留停止中与回调语义", () => {
  const source = readConsoleCoreJs();
  const body = source.slice(source.indexOf("function sessionAgentStopButton("), source.indexOf("let sessionAgentRelationships;"));
  const stopped: unknown[] = [];
  let status = "ready";
  const create = new Function("el", "document", "createAgentIcon", "labelAgentIcon", "t", "subagentStopController", `${body}; return sessionAgentStopButton;`)(
    (_tag: string, className: string) => { const node = new Node(); node.className = className; return node; },
    { createElementNS: () => new Node() }, createAgentIcon, labelAgentIcon, (text: string) => text,
    () => ({ status: () => status, stop: (ids: unknown) => stopped.push(ids) }),
  );
  const button = create({ threadId: "thread", status: "running" });
  assert.equal(button.textContent, "");
  assert.ok(button.firstElementChild);
  assert.equal(button.attributes.get("aria-label"), "停止");
  button.events.get("click")();
  assert.deepEqual(stopped, [["thread"]]);
  status = "pending";
  const pending = create({ threadId: "thread", status: "running" });
  assert.equal(pending.disabled, true);
  assert.equal(pending.title, "正在停止");
  assert.equal(pending.attributes.get("aria-busy"), "true");
  assert.ok(pending.firstElementChild);
  assert.equal(create({ status: "completed" }), null);
});

test("状态图标复用像素标记且仅在状态变化时替换", () => {
  const h = harness();
  const row = h.row("launch", "turn");
  const agent = { id: "a", turnId: "turn", parentTurnId: "turn", originToolCallId: "spawn", status: "waitingApproval" };
  h.controller.sync("s", [agent]);
  const status = row.children[0]!.querySelector(".agent-relationship-card-heading")!.children[2]!;
  const icon = status.firstElementChild;
  assert.equal(status.attributes.get("aria-label"), "waitingApproval");
  assert.equal(status.textContent, "");
  assert.deepEqual(h.statusKinds, ["waiting-approval"]);
  h.controller.sync("s", [agent]);
  assert.equal(status.firstElementChild, icon);
  assert.equal(h.statusKinds.length, 1);
  for (const value of ["running", "failed", "interrupted", "pending", "completed"]) {
    h.controller.sync("s", [{ ...agent, status: value }]);
    assert.equal(status.attributes.get("aria-label"), value);
    assert.ok(status.firstElementChild);
  }
  assert.deepEqual(h.statusKinds, ["waiting-approval", "running", "failed", "interrupted", "pending"]);
});

test("已完成任务重新运行时跨组迁移不使用失效锚点", () => {
  const h = harness();
  h.row("launch", "turn");
  const a = { id: "a", turnId: "turn", parentTurnId: "turn", originToolCallId: "spawn", status: "completed" };
  const b = { id: "b", turnId: "turn", parentTurnId: "turn", originToolCallId: "spawn", status: "completed" };
  h.controller.sync("s", [a, b]);
  const done = h.list.querySelector(".agent-relationship-done-body")!;
  const [second, first] = done.children;
  h.controller.sync("s", [{ ...a, status: "running" }, b]);
  assert.deepEqual(done.children, [second]);
  assert.deepEqual(h.list.querySelector(".agent-relationship-active")!.children, [first]);
  h.controller.sync("s", [a, b]);
  assert.deepEqual(done.children, [second, first]);
});

test("轻量历史入口保留全部未定位任务且重复同步不替换按钮", () => {
  const h = harness();
  const menu = new Node();
  const agents = [{ id: "a", threadId: "a", task: "任务一" }, { id: "b", threadId: "b", task: "任务二" }];
  h.controller.sync("s", agents);
  assert.equal(h.controller.navigation(menu), 2);
  const second = menu.children[1]!;
  second.events.get("click")!();
  assert.deepEqual(h.opened, [agents[0]]);
  h.controller.navigation(menu);
  assert.equal(menu.children[1], second);
  h.controller.sync("other", []);
  assert.equal(h.controller.navigation(menu), 0);
  assert.equal(menu.children.length, 0);
});

test("任务目录列出已定位任务，点击定位并展开完成组而非复制详情", () => {
  const h = harness();
  h.row("launch", "turn");
  const menu = new Node();
  h.controller.sync("s", [{ id: "a", turnId: "turn", parentTurnId: "turn", originToolCallId: "spawn", status: "completed", task: "检查登录" }]);
  assert.equal(h.controller.navigation(menu), 0);
  assert.equal(menu.children.length, 1);
  assert.equal(menu.children[0]!.attributes.get("aria-label"), "检查登录 · completed");
  assert.equal(menu.querySelector(".agent-relationship-navigation-status")!.textContent, "✓");
  menu.children[0]!.events.get("click")!();
  assert.deepEqual(h.opened, []);
  assert.equal((h.list.querySelector(".agent-relationship-done") as any).open, true);
});

test("目录恢复头像与真实工具指标，实时更新复用入口和头像", () => {
  const h = harness(), menu = new Node();
  const time = "2026-11-02T10:20:30.000Z";
  const agent = { id: "a", threadId: "child", name: "explorer", task: "检查登录", status: "running", activitySummary: "读取文件", toolCallCount: 0, lastToolActivityAt: time };
  h.controller.sync("s", [agent]); h.controller.navigation(menu);
  const entry = menu.children[0];
  const picture = menu.querySelector(".agent-relationship-navigation-avatar")!.firstElementChild;
  assert.ok(picture);
  assert.equal(entry!.title, "检查登录 · running");
  h.controller.sync("s", [{ ...agent, toolCallCount: 12, activitySummary: "验证完成" }]); h.controller.navigation(menu);
  assert.equal(menu.children[0], entry);
  assert.equal(menu.querySelector(".agent-relationship-navigation-avatar")!.firstElementChild, picture);
  assert.equal(entry!.children.length, 2);
  h.controller.sync("s", [{ ...agent, toolCallCount: undefined, lastToolActivityAt: "invalid", updatedAt: time }]); h.controller.navigation(menu);
  assert.equal(menu.querySelector(".agent-relationship-navigation-metrics"), null);
});

test("任务目录就地展开且高度有界，不再浮出或失焦自动收起", () => {
  const css = readFileSync(new URL("./console-assets/console-agent-relationships.css", import.meta.url), "utf8");
  const body = css.match(/\.session-agent-panel\.is-compact \.session-agent-body\s*\{([^}]+)\}/)![1]!;
  assert.match(body, /position: static/);
  assert.match(body, /width: fit-content/);
  assert.match(body, /max-width: min\(100%, 290px\)/);
  assert.match(body, /overflow-x: auto/);
  assert.doesNotMatch(body, /z-index|bottom:|box-shadow/);
  const source = readConsoleCoreJs();
  assert.doesNotMatch(source, /sessionAgentPanel\.addEventListener\("focusout"/);
  assert.match(source, /sessionAgentToggle\.addEventListener\("click"/);
});

test("面板铺满会话行，不使用固定720px上限或底部兜底容器", () => {
  const css = readFileSync(new URL("./console-assets/console-agent-relationships.css", import.meta.url), "utf8");
  const rule = css.match(/\.agent-relationship\s*\{([^}]+)\}/)![1]!;
  assert.match(rule, /width: 100%/);
  assert.match(rule, /box-sizing: border-box/);
  assert.match(rule, /max-width: 100%/);
  assert.doesNotMatch(css, /agent-relationship-fallback|has-agent-fallback/);
});

test("窄屏显式定位标题和状态，隔离旧列表的网格行规则", () => {
  const css = readFileSync(new URL("./console-assets/console-agent-relationships.css", import.meta.url), "utf8");
  const narrow = css.slice(css.indexOf("@container (max-width: 520px)"));
  assert.match(narrow, /\.agent-relationship-card-heading > :first-child\s*\{[^}]*grid-column: 1;[^}]*grid-row: 1;/);
  assert.match(narrow, /\.agent-relationship-card-heading > \.agent-relationship-identity\s*\{[^}]*grid-column: 2;[^}]*grid-row: 1;/);
  assert.match(narrow, /\.agent-relationship-card-heading > \.agent-relationship-status\s*\{[^}]*grid-column: 3;[^}]*grid-row: 1;/);
});

test("同轮多次发起各自定位，后续流水和子轮次变化不移动面板", () => {
  const h = harness();
  const first = h.row("stage", "parent");
  const launch = h.row("launch", "parent", "spawn-a");
  const agents = [{ id: "a", turnId: "child", parentTurnId: "parent", originToolCallId: "spawn-a", status: "running" }];
  h.controller.sync("s", agents);
  const panel = launch.querySelector(".agent-relationship");
  assert.ok(panel);
  const later = h.row("stage", "parent");
  const secondLaunch = h.row("launch", "parent", "spawn-b");
  const second = { id: "b", turnId: "child-b", parentTurnId: "parent", originToolCallId: "spawn-b", status: "running" };
  h.row("assistant", "parent");
  h.row("user", "new");
  h.controller.sync("s", [{ ...agents[0], turnId: "next-child-turn" }, second]);
  assert.equal(first.children.length, 0);
  assert.equal(later.children.length, 0);
  assert.equal(launch.children.length, 1);
  assert.equal(launch.children[0], panel);
  assert.equal(secondLaunch.children.length, 0);
  assert.equal(panel.querySelector(".agent-relationship-active")!.children.length, 2);
  h.controller.sync("s", [{ ...agents[0], status: "completed" }, second]);
  assert.equal(launch.children[0], panel);
});

test("发起行退出历史窗口后只保留详情入口，重新加载后恢复原面板", () => {
  const h = harness();
  const answer = h.row("launch", "old");
  h.row("stage", "old");
  h.row("assistant", "old");
  h.row("assistant", "new");
  const agent = { id: "a", turnId: "child", parentTurnId: "old", originToolCallId: "spawn", status: "running" };
  h.controller.sync("s", [agent]);
  const panel = answer.querySelector(".agent-relationship");
  assert.ok(panel);
  answer.remove();
  h.controller.sync("s", [agent]);
  assert.equal(panel.parentElement, null);
  assert.equal(h.list.querySelector(".agent-relationship"), null);
  assert.equal(h.controller.locate(), true);
  assert.deepEqual(h.opened, [agent]);
  h.list.insertBefore(answer, h.list.firstElementChild);
  h.controller.sync("s", [agent]);
  assert.equal(answer.children[0], panel);
  h.controller.sync("other", []);
  assert.equal(answer.children.length, 0);
  assert.equal(h.controller.locate(), false);
});

test("缺少轮次的任务不堆到列表末尾，底部入口保留详情访问", () => {
  const h = harness();
  h.row("stage", "new");
  const legacy = { id: "legacy", status: "completed" };
  h.controller.sync("s", [legacy]);
  assert.equal(h.list.querySelector(".agent-relationship"), null);
  assert.equal(h.controller.locate(), true);
  assert.deepEqual(h.opened, [legacy]);
});

test("只用完整父轮次与原生调用分组，不用子轮次或部分锚点猜测", () => {
  const groups = groupAgentRelationships([
    { id: "a", turnId: "child-a", parentTurnId: "parent", originToolCallId: "one" },
    { id: "b", turnId: "child-b", parentTurnId: "parent", originToolCallId: "two" },
    { id: "c", turnId: "child-c", parentTurnId: "parent", originToolCallId: "one" },
    { id: "legacy", turnId: "parent" }, { id: "partial", parentTurnId: "parent" },
  ]);
  assert.deepEqual([...groups.keys()], ["parent", ""]);
  assert.deepEqual(groups.get("parent").map((agent: any) => agent.id), ["a", "b", "c", "partial"]);
  assert.deepEqual(groups.get("").map((agent: any) => agent.id), ["legacy"]);
  const h = harness();
  h.row("launch", "parent", "one");
  h.row("stage", "parent");
  h.row("assistant", "parent");
  h.controller.sync("s", groups.get(""));
  assert.equal(h.list.querySelector(".agent-relationship"), null);
});

test("旧任务仅恢复所属轮次，后续流水不移动且离窗后移除", () => {
  const h = harness();
  const old = h.row("stage", "old");
  h.row("launch", "old", "unproven-tool");
  const agent = { id: "old-task", threadId: "child", parentTurnId: "old", status: "completed" };
  h.controller.sync("s", [agent], { history: true });
  const panel = old.querySelector(".agent-relationship");
  assert.ok(panel);
  assert.equal(panel.querySelector(".agent-relationship-heading")!.textContent, "本轮 Agent 任务 · 1");
  h.row("stage", "new");
  h.controller.sync("s", [agent], { history: true });
  assert.equal(old.children[0], panel);
  old.remove();
  h.list.children[0]!.remove();
  h.controller.sync("s", [agent], { history: true });
  assert.equal(panel.parentElement, null);
  assert.equal(h.controller.locate(agent.id), true);
  assert.deepEqual(h.opened, [agent]);
});

test("历史展示独立于最近20项，保留25项并在200项封顶", () => {
  const h = harness();
  h.row("launch", "turn");
  const agents = Array.from({ length: 250 }, (_, index) => ({ id: String(index), parentTurnId: "turn", originToolCallId: "spawn", status: "running" }));
  h.controller.sync("s", agents.slice(0, 25), { history: true });
  assert.equal(h.list.querySelector(".agent-relationship-active")!.children.length, 25);
  h.controller.sync("s", agents, { history: true });
  assert.equal(h.list.querySelector(".agent-relationship-active")!.children.length, 200);
});

test("关系面板默认最多20个子任务，保持有界渲染", () => {
  const agents = Array.from({ length: 10000 }, (_, index) => ({ id: String(index), parentTurnId: "turn", originToolCallId: "spawn" }));
  assert.equal(groupAgentRelationships(agents).get("turn").length, 20);
});

test("任务描述作为标题，活动、结果和错误去重且不补造指标", () => {
  assert.deepEqual(agentRelationshipText({ task: "检查登录", name: "explorer", status: "running", activitySummary: "读取 auth.ts" }),
    { title: "检查登录", detail: "读取 auth.ts" });
  assert.deepEqual(agentRelationshipText({ task: "检查登录", status: "failed", error: "连接失败", activitySummary: "读取文件" }),
    { title: "检查登录", detail: "连接失败" });
  assert.deepEqual(agentRelationshipText({ task: "检查登录", status: "completed", result: "验证通过" }),
    { title: "检查登录", detail: "验证通过" });
  assert.deepEqual(agentRelationshipText({ task: "检查登录", summary: "检查登录" }), { title: "检查登录", detail: "" });
});
