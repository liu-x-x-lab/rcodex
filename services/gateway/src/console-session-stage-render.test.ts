import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

class Row {
  dataset: Record<string, string> = {};
  rcodexMessageView: any;
  parent: List | null = null;
  expanded = false;
  get nextElementSibling() {
    const rows = this.parent?.children || [];
    return rows[rows.indexOf(this) + 1] || null;
  }
  remove() {
    if (!this.parent) return;
    this.parent.removed++;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  replaceWith(next: Row) {
    const parent = this.parent!;
    const index = parent.children.indexOf(this);
    this.remove();
    parent.children.splice(index, 0, next);
    next.parent = parent;
  }
}
class List {
  children: Row[] = [];
  removed = 0;
  get firstElementChild() { return this.children[0] || null; }
  append(row: Row) { this.insertBefore(row, null); }
  insertBefore(row: Row, before: Row | null) {
    if (row.parent) row.remove();
    const index = before ? this.children.indexOf(before) : this.children.length;
    this.children.splice(index, 0, row);
    row.parent = this;
  }
}

function renderer() {
  const source = readConsoleCoreJs();
  const stage = source.slice(source.indexOf("function renderSessionStageEvents("), source.indexOf("function sessionStageStatusLabel("));
  const reconcile = source.slice(source.indexOf("function sessionMessagePredecessorKey("), source.indexOf("function reconcileSessionMessageViews("));
  // 执行真实协调逻辑；只替换 DOM 和单行渲染，验证节点身份与移除次数。
  const sandbox: Record<string, unknown> = {
    adoptUnchangedMarkdownBlocks() {},
    clearNode(list: List) { for (const row of [...list.children]) row.remove(); },
    sessionMessageDomKey(view: any, index: number) { return view.id || String(index); },
    sessionMessageViewsEqual(a: any, b: any) { return JSON.stringify(a) === JSON.stringify(b); },
    createSessionMessageRow(view: any, key: string) {
      const row = new Row(); row.dataset.messageId = key; row.rcodexMessageView = view; return row;
    },
  };
  sandbox.ctx = sandbox;
  return runInNewContext(`${stage}\n${reconcile}\nrenderSessionStageEvents`, sandbox);
}

test("Console 处理过程的耗时更新保留全部记录及展开状态", () => {
  const render = renderer(); const list = new List();
  const events = Array.from({ length: 80 }, (_, index) => ({ id: `event-${index}`, kind: "event", text: `输出 ${index}` }));
  render({ id: "stage-a", events, elapsedMs: 0 }, list);
  const first = list.children[0]; first.expanded = true;
  for (let elapsedMs = 1; elapsedMs <= 20; elapsedMs++) render({ id: "stage-a", events, elapsedMs }, list);
  assert.equal(list.children[0], first);
  assert.equal(first.expanded, true);
  assert.equal(list.removed, 0);
  assert.equal(first.dataset.messageId, "stage-a-event-0");
});

test("Console 处理过程仅替换变化记录，追加和淘汰保持顺序", () => {
  const render = renderer(); const list = new List();
  const events = [{ id: "a", kind: "event", text: "原输出" }, { id: "b", kind: "event", text: "稳定输出" }];
  render({ id: "stage", events }, list); const stable = list.children[1];
  render({ id: "stage", events: [{ ...events[0], text: "新输出" }, events[1], { id: "c", kind: "event" }] }, list);
  assert.equal(list.children[1], stable); assert.equal(list.removed, 1);
  render({ id: "stage", events: [events[1], { id: "c", kind: "event" }] }, list);
  assert.equal(list.children[0], stable);
  assert.deepEqual(list.children.map(row => row.dataset.messageId), ["stage-b", "stage-c"]);
});
