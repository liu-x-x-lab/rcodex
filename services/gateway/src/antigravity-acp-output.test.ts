import assert from "node:assert/strict";
import test from "node:test";
import { AcpOutputProjector } from "./acp/acp-output-projector.js";
import type { AcpOutputEvent } from "./acp/acp-profile.js";
import { ANTIGRAVITY_ACP_PROFILE } from "./acp/profiles/antigravity-profile.js";

function harness() {
  const events: AcpOutputEvent[] = [];
  return { events, output: new AcpOutputProjector(ANTIGRAVITY_ACP_PROFILE, "turn", (event) => events.push(event)) };
}

test("正文超过预览仍持续输出，单个 UTF-8 增量有界，终态能取全文", () => {
  const { output, events } = harness();
  const text = "中文😀".repeat(6000);
  output.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
  assert.equal(events.map((e) => e.chunk).join(""), text);
  assert.ok(events.every((e) => Buffer.byteLength(e.chunk) <= 12_000));
  output.finish("completed");
  assert.equal(events.at(-1)?.fullText, text);
});

test("工具保留安全输入、类型、Diff、退出码；长输出有全文与截断标记", () => {
  const { output, events } = harness();
  output.update({ sessionUpdate: "tool_call", toolCallId: "edit", title: "修改文件", kind: "edit", status: "completed",
    rawInput: { path: "/tmp/a.txt", apiKey: "NEVER_EXPOSE" },
    content: [{ type: "diff", path: "/tmp/a.txt", oldText: "before\n", newText: "after\n" }] });
  const edit = events.at(-1)?.jsonPayload.item as any;
  assert.equal(edit.toolType, "edit");
  assert.ok(edit.details.some((d: any) => d.body.includes("-before") && d.body.includes("+after")));
  const full = "x".repeat(5000) + "TAIL_MARKER";
  output.update({ sessionUpdate: "tool_call", toolCallId: "shell", title: "运行检查", kind: "execute", status: "completed",
    rawInput: { command: "npm test", token: "NEVER_EXPOSE" }, rawOutput: { stdout: full, exitCode: 7 } });
  const result = events.at(-1) as any;
  assert.equal(result.jsonPayload.item.command, "npm test");
  assert.equal(result.jsonPayload.item.exitCode, 7);
  assert.ok(result.jsonPayload.item.details.some((d: any) => d.truncated));
  assert.ok(Object.values(result.fullFields).includes(full));
  assert.ok(!JSON.stringify(events).includes("NEVER_EXPOSE"));
});

test("思考、计划与上下文占用产生标准事件，思考在正文前收尾", () => {
  const { output, events } = harness();
  output.update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "先分析" } });
  output.update({ sessionUpdate: "plan", entries: [{ content: "修复文件", priority: "high", status: "in_progress" }] });
  output.update({ sessionUpdate: "usage_update", used: 1234, size: 10000 });
  output.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "答案" } });
  output.finish("completed");
  assert.ok(events.some((e) => e.eventType === "item/reasoning/textDelta" && e.chunk === "先分析"));
  assert.ok(events.some((e) => e.eventType === "item/reasoning/completed"));
  assert.ok(events.some((e) => e.eventType === "turn/plan/updated"));
  assert.deepEqual(events.find((e) => e.eventType === "thread/contextUsage/updated")?.jsonPayload.contextUsage,
    { usedTokens: 1234, modelContextWindow: 10000 });
  assert.ok(!events.some((e) => e.eventType === "thread/tokenUsage/updated"));
});

test("压缩摘要按 patch 清空或追加，仅终态归档，停止不伪造成功", () => {
  const { output, events } = harness();
  output.update({ sessionUpdate: "compaction_summary_chunk", compactionId: "c", content: { type: "text", text: "中".repeat(5000) } });
  assert.equal(events.at(-1)?.fullFields, undefined);
  output.update({ sessionUpdate: "compaction_update", compactionId: "c", status: "in_progress", summary: null, error: null });
  assert.equal((events.at(-1)?.jsonPayload.item as any).summary, "");
  output.update({ sessionUpdate: "compaction_summary_chunk", compactionId: "c", content: { type: "text", text: "新".repeat(5000) } });
  output.update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "尚未完成" } });
  output.finish("cancelled");
  assert.equal(events.find((e) => e.eventType === "item/reasoning/completed")?.jsonPayload.status, "cancelled");
  const last = events.at(-1)!;
  assert.equal((last.jsonPayload.item as any).status, "cancelled");
  assert.ok(last.fullFields?.summary === "新".repeat(5000));
});

test("工具状态更新不重复计费或丢失全文，计划和详情数量有明确边界", () => {
  const { output, events } = harness();
  output.update({ sessionUpdate: "tool_call", toolCallId: "large", title: "读取", kind: "read", rawOutput: "x".repeat(2 * 1024 * 1024) });
  const fields = events.at(-1)?.fullFields;
  for (let n = 0; n < 10; n++) output.update({ sessionUpdate: "tool_call_update", toolCallId: "large", status: "in_progress" });
  assert.equal(events.at(-1)?.fullFields, fields);
  assert.throws(() => output.update({ sessionUpdate: "plan", entries: Array.from({ length: 257 }, () => ({
    content: "step", priority: "high", status: "pending",
  })) }), { code: "limit" });
  assert.throws(() => output.update({ sessionUpdate: "tool_call", toolCallId: "many", title: "多块", content:
    Array.from({ length: 129 }, () => ({ type: "content", content: { type: "text", text: "x" } })) }), { code: "limit" });
});

test("迟到状态不导致已经完成的工具在轮次结束时变为失败", () => {
  const { output, events } = harness();
  output.update({ sessionUpdate: "tool_call", toolCallId: "done", title: "读取", status: "completed" });
  output.update({ sessionUpdate: "tool_call_update", toolCallId: "done", status: "in_progress" });
  output.finish("completed");
  assert.ok(events.every((event) => (event.jsonPayload.item as any).status === "completed"));
});

test("update_steps 和 update_focus 转为结构化计划与焦点提示，不产生空白工具行", () => {
  const { output, events } = harness();
  output.update({
    sessionUpdate: "tool_call",
    toolCallId: "steps-1",
    title: "Run update_steps",
    status: "pending",
    rawInput: {
      explanation: "排查 Console 过程与计划展示",
      steps: [
        { title: "检查后端事件映射", status: "done" },
        { title: "渲染内联执行计划", status: "in_progress" },
        { title: "补充单测验证", status: "pending" },
      ],
    },
  });
  output.update({ sessionUpdate: "tool_call_update", toolCallId: "steps-1", status: "completed" });
  output.update({
    sessionUpdate: "tool_call",
    toolCallId: "focus-1",
    title: "Run update_focus",
    status: "pending",
    rawInput: { focus: "正在检查 Console 会话阶段组件" },
  });
  output.update({ sessionUpdate: "tool_call_update", toolCallId: "focus-1", status: "completed" });
  output.update({
    sessionUpdate: "tool_call",
    toolCallId: "focus-dup",
    title: "Run update_focus",
    status: "completed",
    rawInput: { focus: "正在检查 Console 会话阶段组件" },
  });
  output.finish("completed");

  assert.equal(events.some((e) => e.eventType === "item/started" || e.eventType === "item/completed"), false);
  const plan = events.find((e) => e.eventType === "turn/plan/updated");
  assert.ok(plan);
  assert.equal(plan.jsonPayload.explanation, "排查 Console 过程与计划展示");
  assert.deepEqual(plan.jsonPayload.plan, [
    { step: "检查后端事件映射", status: "completed" },
    { step: "渲染内联执行计划", status: "inProgress" },
    { step: "补充单测验证", status: "pending" },
  ]);
  const notices = events.filter((e) => e.eventType === "antigravity/notice");
  assert.equal(notices.length, 1);
  assert.equal(notices[0]?.jsonPayload.message, "正在检查 Console 会话阶段组件");
  assert.equal(notices[0]?.jsonPayload.noticeKind, "focus");
});

test("超大文件编辑 Diff 超过行数上限时降级略过逐行预览，不抛 limit 中断整轮对话", () => {
  const { output, events } = harness();
  const oldText = "fn a() {}\n".repeat(20_500);
  const newText = `${oldText}fn b() {}\n`;
  output.update({
    sessionUpdate: "tool_call",
    toolCallId: "huge-diff",
    title: "File src/lib.rs",
    kind: "edit",
    status: "completed",
    content: [
      { type: "diff", path: "src/lib.rs", oldText, newText },
      { type: "diff", path: "next.txt", oldText: "a", newText: "b" },
    ],
  });
  const completed = events.find((e) => e.eventType === "item/completed");
  assert.ok(completed);
  const item = completed.jsonPayload.item as {
    status: string;
    details: Array<{ key: string; body: string; truncated?: boolean; path?: string }>;
    changes?: Array<{ path: string; diffTruncated?: boolean }>;
  };
  assert.equal(item.status, "completed");
  assert.equal(item.details.some((d) => d.key === "content:diff:0" && d.truncated === true && d.body.includes("略过逐行 Diff 预览")), true);
  assert.equal(item.changes?.[0]?.path, "src/lib.rs");
  assert.equal(item.changes?.[0]?.diffTruncated, true);
  assert.equal(item.changes?.[1]?.path, "next.txt");
  assert.ok(item.details.some((d) => d.key === "content:diff:1" && d.body.includes("+b")));
  output.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "继续执行" } });
  output.finish("completed");
  assert.equal((events.at(-1)?.jsonPayload.item as { text: string }).text, "继续执行");
});
