import assert from "node:assert/strict";
import test from "node:test";
import { collectQuestionAnswers, questionIndex, latestInputRequest, createInputRequestController } from "./console-assets/console-input-request.js";
import { sessionMessageViews } from "./console-assets/console-utils.js";
import { sessionConversationEntries } from "./console-assets/console-session-stages.js";
import { readConsoleAsset } from "./test-support/console-asset-helpers.test.js";

const request = { id: "request", sessionId: "s", itemId: "native", turnId: "turn", transport: "async-message",
  status: "pending", createdAt: "2026-10-16T00:00:00Z", questions: [{ id: "q1", question: "平台", options: [{ label: "电脑" }], isOther: true }] };
// 最小 DOM 替身仅验证控件事件和投递，不模拟浏览器布局。
class QuestionNode extends EventTarget {
  children: QuestionNode[] = [];
  dataset = {};
  classList = { toggle() {} };
  checked = false;
  open = false;
  textContent = "";
  type = "";
  value = "";
  hidden = false;
  constructor(readonly tag: string) { super(); }
  append(...nodes: QuestionNode[]) { this.children.push(...nodes); }
  setAttribute() {}
  remove() {}
  all(): QuestionNode[] { return [this, ...this.children.flatMap((child) => child.all())]; }
}

test("Console Claude 多选复选框与取消投递，终态清除持久化草稿", async () => {
  let saved = "[]";
  const calls: unknown[] = [];
  const multiple = { ...request, transport: "claude-tool", questions: [{ ...request.questions[0], multiSelect: true,
    options: [{ label: "A,B" }, { label: "手机" }] }] };
  const controller = createInputRequestController({
    documentRef: { createElement: (tag: string) => new QuestionNode(tag) },
    storage: { getItem: () => saved, setItem: (_key: string, value: string) => { saved = value; } },
    getSession: () => ({ status: "running" }),
    submit: async (_request, data) => { calls.push(data); return { ...multiple, status: "cancelled", revision: 2 }; },
  });
  const card = controller.render(multiple) as QuestionNode;
  for (const label of ["A,B", "手机"]) {
    const checkbox = card.all().find((node) => node.tag === "input" && node.value === label)!;
    assert.equal(checkbox.type, "checkbox");
    checkbox.checked = true; checkbox.dispatchEvent(new Event("change"));
  }
  assert.equal(card.all().filter((node) => node.tag === "input" && node.checked).length, 2);
  assert.equal(calls.length, 0);
  card.all().find((node) => node.textContent === "取消提问")!.dispatchEvent(new Event("click"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((calls[0] as { cancel: boolean }).cancel, true);
  assert.deepEqual((calls[0] as { answers: unknown }).answers, {});
  assert.equal(saved, "[]");
  assert.equal(card.all().filter((node) => node.tag === "input" && node.checked).length, 0);
});

const output = (eventType, item) => ({ type: "session-output", sessionId: "s", payload: { eventType, jsonPayload: { item } } });

test("问题状态和原消息只投影一个独立卡片，不进过程折叠", () => {
  const events = [
    { type: "input-requested", payload: { request } },
    output("item/started", { type: "agentMessage", id: "native", text: "平台", inputRequest: request }),
    output("item/completed", { type: "agentMessage", id: "native", text: "平台" }),
    { type: "input-resolved", payload: { request: { ...request, status: "submitted" } } },
  ];
  const views = sessionMessageViews(events);
  assert.equal(views.length, 1);
  assert.equal(views[0].request.status, "submitted");
  const conversation = sessionConversationEntries(views, { sessionStatus: "running" });
  assert.equal(conversation.length, 1);
  assert.equal(conversation[0].kind, "input-request");
});

test("结构化状态优先于过时消息快照；普通问句保持普通消息", () => {
  const events = [{ type: "input-resolved", payload: { request: { ...request, status: "submitted" } } },
    output("item/completed", { inputRequest: request })];
  assert.equal(questionIndex(events).byId.get("request").status, "submitted");
  assert.equal(sessionMessageViews([output("item/completed", { type: "agentMessage", id: "plain", text: "选哪个好？" })])[0].kind, "assistant");
});

test("选择不等于提交，收集多题时明确跳过和自由填写", () => {
  const multiple = { ...request, questions: [...request.questions, { id: "q2", question: "备注" }] };
  assert.throws(() => collectQuestionAnswers(multiple, { fields: { q1: { mode: "option", option: "电脑" } } }));
  const data = collectQuestionAnswers(multiple, { submissionId: "a", fields: { q1: { mode: "text", text: "自定平台" }, q2: { mode: "skip" } } });
  assert.deepEqual(data, { submissionId: "a", answers: { q1: ["自定平台"] }, skippedQuestionIds: ["q2"] });
});

test("Claude 多选保留含逗号标签、其他输入和稳定顺序", () => {
  const multiple = { ...request, transport: "claude-tool", questions: [{ ...request.questions[0], multiSelect: true,
    options: [{ label: "A,B" }, { label: "手机" }] }] };
  const draft = { submissionId: "multi", fields: { q1: { mode: "option", options: ["手机", "A,B"], includeText: true, text: "其他设备" } } };
  assert.deepEqual(collectQuestionAnswers(multiple, draft).answers, { q1: ["A,B", "手机", "其他设备"] });
  draft.fields.q1.text = "";
  assert.throws(() => collectQuestionAnswers(multiple, draft), /填写/);
  draft.fields.q1.mode = "skip";
  assert.throws(() => collectQuestionAnswers(multiple, draft), /至少/);
});

test("新修订的发送状态不被迟到的 HTTP 快照回退", () => {
  const sending = { ...request, revision: 2, status: "sending" };
  const pending = { ...request, revision: 0 };
  assert.equal(latestInputRequest(sending, pending), sending);
  assert.equal(questionIndex([{ type: "input-resolved", payload: { request: sending } }], [pending]).byId.get(request.id), sending);
});

test("问答进入已关闭或已回答终态时自动折叠，且允许用户后续手动展开回看", async () => {
  const elicitation = { ...request, id: "elicit-1", transport: "acp-elicitation" };
  const controller = createInputRequestController({
    documentRef: { createElement: (tag: string) => new QuestionNode(tag) },
    storage: { getItem: () => "[]", setItem: () => {} },
    getSession: () => ({ status: "running" }),
    submit: async () => ({ ...elicitation, status: "cancelled", revision: 2 }),
  });

  const card = controller.render(elicitation) as QuestionNode;
  assert.equal(card.open, true);

  // 点击取消提问变为已关闭后应自动折叠，不再占据底部大面积空间。
  card.all().find((node) => node.textContent === "取消提问")!.dispatchEvent(new Event("click"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(card.open, false);

  // 用户手动点开回看后，后续 refresh 不应再次强制合上。
  card.open = true;
  controller.refresh();
  assert.equal(card.open, true);

  // 确认问答卡片样式铺满对话流列宽而非固定 640px 截断。
  const css = readConsoleAsset("console-session-drawer-markdown.css");
  assert.match(css, /\.session-message\.input-request\s*\{\s*justify-items:\s*stretch;\s*\}/);
  assert.match(css, /\.session-question-card\s*\{[^}]*width:\s*100%;/);
});
