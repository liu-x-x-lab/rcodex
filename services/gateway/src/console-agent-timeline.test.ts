import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  agentTimelineItemView,
  agentTimelineViews,
  hasAgentTimelineEntries,
} from "./console-assets/console-agent-timeline.js";
import { sessionMessageView, sessionMessageViews, upsertSessionView, mergeSessionEventEntries } from "./console-assets/console-utils.js";
import { interruptPiView, piEventView } from "./console-assets/console-pi-events.js";
import { claudeToolView } from "./console-assets/console-claude-tool-detail.js";
import { sessionConversationEntries } from "./console-assets/console-session-stages.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

test("发起完成帧更新原位置，统一与兼容事件经聚合分段后不落到流水末尾", () => {
  const later = protocolEvent("item/started", { turnId: "parent", item: { id: "read", type: "commandExecution", command: "pwd" } });
  for (const item of [
    { id: "spawn", type: "collabAgentToolCall", tool: "spawnAgent" },
    { id: "spawn", type: "claudeTool", toolName: "Agent" },
  ]) {
    const start = protocolEvent("item/started", { turnId: "parent", item });
    const end = protocolEvent("item/completed", { turnId: "parent", item: { ...item, status: "completed" } });
    const views = sessionMessageViews([start, later, end]);
    const entries = sessionConversationEntries(views);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].agentLaunch, true);
    assert.equal(entries[0].callId, "spawn");
    assert.equal(entries[0].turnId, "parent");
    assert.equal(entries[0].eventStatus, "completed");
    assert.equal(entries[1].kind, "stage");
    assert.equal(entries[1].events[0].callId, "read");
  }
  const item = { itemId: "hash", callId: "spawn", turnId: "parent", kind: "tool-call", name: "Agent", status: "running" };
  const frame = (items: unknown[], sequence: number) => ({ type: "session-timeline", payload: { items, sequence } });
  // 真实入口先按 sequence 合并统一时间线，再投影视图；完成帧替换内容而不追加位置。
  const entries = sessionConversationEntries(sessionMessageViews(mergeSessionEventEntries([
    frame([item], 1), frame([{ ...item, itemId: "after", callId: "read", name: "Read" }], 2),
    frame([{ ...item, status: "completed" }], 3),
  ])));
  assert.deepEqual(entries.map((entry) => entry.id), ["hash", "stage-after"]);
  assert.equal(entries[0].eventStatus, "completed");
});

function protocolEvent(eventType: string, jsonPayload: any, chunk = "") {
  return { type: "session-output", timestamp: "2026-10-30T00:00:00Z", payload: { eventType, jsonPayload, chunk } };
}

function assertMetadata(view: any, toolType: string, eventStatus: string, exitCode: number | null, eventLevel = "info") {
  assert.equal(view.toolType, toolType);
  assert.equal(view.eventStatus, eventStatus);
  assert.equal(view.exitCode, exitCode);
  assert.equal(view.eventLevel, eventLevel);
}

test("三种父工具 view 保留原生 callId、父 turnId 且只标记真正发起", () => {
  for (const name of ["Task", "Agent", "subagent", "spawnAgent", "wait", "closeAgent", "TaskOutput", "Read"]) {
    const launch = ["Task", "Agent", "subagent", "spawnAgent"].includes(name);
    const view = agentTimelineItemView({ itemId: "hashed-display-id", callId: "native-call", turnId: "parent-turn",
      kind: "tool-call", name, detail: { type: "subagent" } });
    assert.equal(view.callId, "native-call");
    assert.equal(view.turnId, "parent-turn");
    assert.equal(view.agentLaunch === true, launch);
    assert.equal(agentTimelineItemView({ itemId: "hash-not-call", kind: "tool-call", name }).callId, "");
    for (const eventType of ["item/started", "item/completed"]) {
      const legacy = protocolEvent(eventType, { sourceProvider: "claude-code", turnId: "parent-turn",
        item: { id: "native-call", type: "claudeTool", toolName: name } });
      const claude = claudeToolView(legacy, legacy.payload);
      assert.equal(claude.callId, "native-call");
      assert.equal(claude.turnId, "parent-turn");
      assert.equal(claude.agentLaunch === true, launch);
    }
  }
  for (const tool of ["spawnAgent", "wait", "closeAgent"]) {
    for (const eventType of ["item/started", "item/completed"]) {
      for (const identity of [{ id: "native-call" }, {}]) {
        const codex = sessionMessageView(protocolEvent(eventType, { itemId: "native-call", turnId: "parent-turn",
          item: { ...identity, type: "collabAgentToolCall", tool } }));
        assert.equal(codex.callId, "native-call");
        assert.equal(codex.turnId, "parent-turn");
        assert.equal(codex.agentLaunch === true, tool === "spawnAgent");
      }
    }
  }
});

test("Console 统一时间线完整投影标准工具类型，不读取正文或工具显示名推断", () => {
  for (const type of ["shell", "read", "write", "edit", "search", "fetch", "file-change", "subagent", "hook", "plain-text", "unknown"]) {
    const view = agentTimelineItemView({ itemId: type, kind: "tool-call", name: "失败取消 Read Bash",
      detail: { type, text: "exit code 7", output: "failed", command: "echo error" } });
    assertMetadata(view, type, "unknown", null);
    assert.equal(view.command, "echo error");
  }
  assertMetadata(agentTimelineItemView({ itemId: "unknown", kind: "tool-call", name: "Read", detail: { output: "failed" } }), "unknown", "unknown", null);
  for (const exitCode of [0, 7, -1, null]) {
    const view = agentTimelineItemView({ itemId: "shell", kind: "tool-call", status: "completed", detail: { type: "shell", exitCode } });
    assertMetadata(view, "shell", "completed", exitCode);
  }
  for (const status of ["failed", "cancelled", "interrupted"]) {
    assertMetadata(agentTimelineItemView({ itemId: status, kind: "tool-call", status, detail: { type: "hook", exitCode: 7 } }),
      "hook", status, 7);
  }
  const reasoning = agentTimelineItemView({ itemId: "reasoning", kind: "reasoning", status: "streaming", text: "failed" });
  assert.equal(reasoning.eventType, "reasoning");
  assertMetadata(reasoning, "unknown", "running", null);
  assertMetadata(agentTimelineItemView({ itemId: "notice", kind: "notification", level: "warning", message: "成功" }), "unknown", "unknown", null, "warning");
});

test("Console 兼容协议类型映射与退出码只依赖结构字段", () => {
  for (const [type, toolType] of Object.entries({ commandExecution: "shell", fileChange: "file-change", webSearch: "search",
    collabAgentToolCall: "subagent", subAgentActivity: "subagent", mcpToolCall: "unknown", dynamicToolCall: "unknown" })) {
    const view = sessionMessageView(protocolEvent("item/started", { item: { id: type, type, toolName: "custom" } }));
    assertMetadata(view, toolType, "running", null);
  }
  for (const exitCode of [0, 2, null, undefined, "0", false]) {
    const view = sessionMessageView(protocolEvent("item/completed", { item: { id: "c", type: "commandExecution", command: "exit 7", exitCode,
      aggregatedOutput: "failed cancelled exit code 9" } }));
    assertMetadata(view, "shell", "completed", typeof exitCode === "number" ? exitCode : null);
    assert.equal(view.command, "exit 7");
  }
  for (const status of ["failed", "cancelled", "interrupted"]) {
    const view = sessionMessageView(protocolEvent("item/completed", { item: { id: "c", type: "commandExecution", status, exitCode: null } }));
    assertMetadata(view, "shell", status, null);
  }
  const unknown = sessionMessageView(protocolEvent("custom/event", {}, "失败 cancelled exit 1"));
  assertMetadata(unknown, "unknown", "unknown", null);
});

test("Console 命令原文及显式事件级别无损保留", () => {
  for (const command of ["rg missing", "  bash -lc 'rg missing && printf x'  ", "printf 'a\\nb'\nrg missing"]) {
    for (const eventType of ["item/started", "item/completed"]) {
      const view = sessionMessageView(protocolEvent(eventType, { item: { id: "raw", type: "commandExecution", command, exitCode: 1 } }));
      assert.equal(view.command, command);
      assert.equal(view.toolType, "shell");
      assert.equal(view.eventLevel, "info");
    }
  }
  for (const level of ["info", "warning", "error"]) {
    assert.equal(agentTimelineItemView({ itemId: "level", kind: "notification", level, message: "正文不影响级别" }).eventLevel, level);
    const view = sessionMessageView(protocolEvent("item/completed", { item: { id: "level", type: "commandExecution", level, exitCode: 1 } }));
    assert.equal(view.eventLevel, level);
  }
});

test("Console 一万条工具字段投影保持线性且不遍历输出正文", () => {
  const output = "x".repeat(100_000);
  const started = performance.now();
  const views = agentTimelineViews({ type: "session-timeline", payload: { items: Array.from({ length: 10_000 }, (_, i) => ({
    itemId: `tool-${i}`, kind: "tool-call", status: "completed", detail: { type: "shell", command: "pwd", exitCode: 0, output },
  })) } });
  assert.equal(views.length, 10_000);
  assertMetadata(views[9999], "shell", "completed", 0);
  assert.equal(views[9999].details.find((detail: any) => detail.title === "输出").body, output);
  assert.ok(performance.now() - started < 5000, "一万条字段投影应在宽松5秒预算内完成");
});

test("Console Claude/Pi 专用映射归一状态并兼容原有状态字段", () => {
  for (const [toolName, toolType] of Object.entries({ Read: "read", Write: "write", Edit: "edit", Grep: "search", Glob: "search", WebFetch: "fetch", Agent: "subagent", custom: "unknown" })) {
    const message = protocolEvent("item/completed", { item: { id: toolName, type: "claudeTool", toolName, status: "cancelled" } });
    const view = claudeToolView(message, message.payload);
    assertMetadata(view, toolType, "cancelled", null);
    assert.equal(view.claudeToolStatus, "cancelled");
  }
  for (const status of ["inProgress", "failed", "cancelled", "interrupted", "unrecognized"]) {
    const message = protocolEvent("pi-agent/toolSnapshot", { itemId: "p", turnId: "t", toolName: "bash", status, output: "failed exit 7", command: "pwd", exitCode: null });
    const view = piEventView(message, message.payload);
    assertMetadata(view, "shell", status === "inProgress" ? "running" : status === "unrecognized" ? "unknown" : status,
      null);
    assert.equal(view.piStatus, status);
    assert.equal(view.command, "pwd");
  }
  for (const exitCode of [0, 7, null]) {
    const claude = protocolEvent("item/completed", { sourceProvider: "claude-code", item: { id: "c", type: "commandExecution", exitCode, command: "pwd" } });
    const pi = protocolEvent("pi-agent/toolSnapshot", { itemId: "p", toolName: "bash", status: "completed", exitCode });
    for (const view of [claudeToolView(claude, claude.payload), piEventView(pi, pi.payload)]) {
      assertMetadata(view, "shell", "completed", exitCode);
    }
  }
});

test("Console 命令增量、终态替换及 reasoning 保留元数据", () => {
  const start = protocolEvent("item/started", { item: { id: "c", type: "commandExecution", command: "pwd", status: "inProgress" } });
  const delta = protocolEvent("item/commandExecution/outputDelta", { itemId: "c", delta: "failed" });
  const done = protocolEvent("item/completed", { item: { id: "c", type: "commandExecution", status: "cancelled", exitCode: null } });
  const running = sessionMessageViews([start, delta]);
  assert.equal(running.length, 1);
  assertMetadata(running[0], "shell", "running", null);
  assert.equal(running[0].command, "pwd");
  const finished = sessionMessageViews([start, delta, done, delta]);
  assert.equal(finished.length, 1);
  assertMetadata(finished[0], "shell", "cancelled", null);
  assert.equal(finished[0].command, "pwd");
  const deepseek = sessionMessageViews([
    protocolEvent("item/started", { sourceProvider: "deepseek-harness", item: { id: "d", type: "dynamicToolCall", toolName: "Read" } }),
    protocolEvent("item/commandExecution/outputDelta", { sourceProvider: "deepseek-harness", itemId: "d", delta: "A" }),
  ]);
  assertMetadata(deepseek[0], "read", "running", null);
  const views: any[] = []; const byId = new Map();
  upsertSessionView(views, byId, { id: "partial", toolType: "shell", eventStatus: "failed", exitCode: 7, eventLevel: "error", command: "pwd" });
  upsertSessionView(views, byId, { id: "partial", text: "更新正文" });
  assertMetadata(views[0], "shell", "failed", 7, "error");
  const thoughts = sessionMessageViews([
    protocolEvent("item/reasoning/textDelta", { itemId: "r", delta: "失败" }),
    protocolEvent("item/reasoning/completed", { itemId: "r", status: "interrupted" }),
  ]);
  assert.equal(thoughts[0].eventType, "reasoning");
  assertMetadata(thoughts[0], "unknown", "interrupted", null);
  const interrupted = interruptPiView({ piEventType: "pi-agent/toolSnapshot", piStatus: "inProgress", text: "执行中", toolType: "read", exitCode: null }, "cancelled");
  assertMetadata(interrupted, "read", "cancelled", null);
});

test("Console 识别统一时间线并完整保留 thinking 正文", () => {
  const entry = {
    message: {
      type: "session-timeline",
      timestamp: "2026-09-07T00:00:00.000Z",
      payload: {
        items: [{
          itemId: "reasoning-1",
          sessionId: "session-1",
          turnId: "turn-1",
          kind: "reasoning",
          text: "第一步\n第二步\n第三步",
          status: "completed",
          createdAt: "2026-09-07T00:00:00.000Z",
          updatedAt: "2026-09-07T00:00:01.000Z",
          firstSequence: 1,
          lastSequence: 3,
        }],
      },
    },
  };

  assert.equal(hasAgentTimelineEntries([entry]), true);
  const view = agentTimelineViews(entry.message)[0];
  assert.equal(view.label, "思考过程");
  assert.equal(view.details[0].body, "第一步\n第二步\n第三步");
});

test("Console 把工具详情投影为通用可展开卡片", () => {
  const view = agentTimelineItemView({
    itemId: "tool-1",
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "tool-call",
    callId: "call-1",
    name: "Bash",
    status: "completed",
    detail: {
      type: "shell",
      command: "npm test",
      cwd: "/workspace",
      output: "12 tests passed",
      exitCode: 0,
    },
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:01.000Z",
    firstSequence: 1,
    lastSequence: 3,
  });

  assert.equal(view.kind, "event");
  assert.equal(view.label, "Bash");
  assert.match(view.text, /已完成.*npm test/);
  assert.deepEqual(view.details.map((detail: { title: string }) => detail.title), [
    "命令",
    "工作目录",
    "输出",
    "退出码",
  ]);
});

test("Console 为回答、thinking 和工具输出保留完整内容引用", () => {
  const content = {
    contentRef: "agent-content:v1:session:item",
    totalBytes: 90_000,
    retainedBytes: 90_000,
    omittedBytes: 0,
  };
  const assistant = agentTimelineItemView({
    itemId: "assistant-content",
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "assistant-message",
    text: "回答预览",
    status: "completed",
    contentRefs: { text: content },
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:01.000Z",
    firstSequence: 1,
    lastSequence: 2,
  });
  const reasoning = agentTimelineItemView({
    itemId: "reasoning-content",
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "reasoning",
    text: "思考预览",
    status: "completed",
    content: content,
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:01.000Z",
    firstSequence: 3,
    lastSequence: 4,
  });
  const tool = agentTimelineItemView({
    itemId: "tool-content",
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "tool-call",
    callId: "call-content",
    name: "Bash",
    status: "completed",
    detail: { type: "shell", output: "输出预览", outputContent: content },
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:01.000Z",
    firstSequence: 5,
    lastSequence: 6,
  });

  assert.equal(assistant?.agentContent?.contentRef, content.contentRef);
  assert.equal(reasoning?.details[0]?.agentContent?.contentRef, content.contentRef);
  assert.equal(
    tool?.details.find((detail: { title: string }) => detail.title === "输出")?.agentContent?.contentRef,
    content.contentRef,
  );

  const plainText = agentTimelineItemView({
    itemId: "plain-text-content",
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "tool-call",
    callId: "plain-text-call",
    name: "LocalCommand",
    status: "completed",
    detail: { type: "plain-text", text: "输出预览", content },
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:01.000Z",
    firstSequence: 7,
    lastSequence: 8,
  });
  assert.equal(
    plainText?.details.find((detail: { title: string }) => detail.title === "输出")?.agentContent?.contentRef,
    content.contentRef,
  );
});

test("Console 有统一时间线时不重复渲染兼容 session-output", () => {
  const views = sessionMessageViews([
    {
      message: {
        type: "session-timeline",
        timestamp: "2026-09-07T00:00:00.000Z",
        payload: {
          items: [{
            itemId: "assistant-1",
            sessionId: "session-1",
            turnId: "turn-1",
            kind: "assistant-message",
            text: "统一正文",
            status: "completed",
            createdAt: "2026-09-07T00:00:00.000Z",
            updatedAt: "2026-09-07T00:00:01.000Z",
            firstSequence: 1,
            lastSequence: 2,
          }],
        },
      },
    },
    {
      message: {
        type: "session-output",
        timestamp: "2026-09-07T00:00:01.000Z",
        payload: {
          eventType: "item/completed",
          jsonPayload: {
            turnId: "turn-1",
            item: { type: "agentMessage", id: "legacy", text: "旧正文" },
          },
        },
      },
    },
  ]);

  assert.equal(views.length, 1);
  assert.equal(views[0]?.text, "统一正文");
});

test("Console 统一时间线只替换覆盖到的轮次", () => {
  const views = sessionMessageViews([
    {
      message: {
        type: "session-output",
        timestamp: "2026-09-06T00:00:00.000Z",
        payload: {
          eventType: "item/completed",
          jsonPayload: {
            turnId: "legacy-turn",
            item: { type: "agentMessage", id: "legacy", text: "旧轮次仍保留" },
          },
        },
      },
    },
    {
      message: {
        type: "session-timeline",
        timestamp: "2026-09-07T00:00:00.000Z",
        payload: {
          items: [{
            itemId: "assistant-1",
            sessionId: "session-1",
            turnId: "turn-1",
            kind: "assistant-message",
            text: "新轮次",
            status: "completed",
            createdAt: "2026-09-07T00:00:00.000Z",
            updatedAt: "2026-09-07T00:00:01.000Z",
            firstSequence: 1,
            lastSequence: 2,
          }],
        },
      },
    },
  ]);

  assert.deepEqual(views.map((view) => view.text), ["旧轮次仍保留", "新轮次"]);
});

test("Console 实时统一时间线仅在新增或裁剪条目时重排有限窗口", () => {
  const source = readConsoleCoreJs();
  const block = source.match(
    /function applySessionSocketMessage\(tab, message\) \{[\s\S]*?(?=\r?\n\s*function openSessionSocket)/,
  )?.[0] ?? "";

  assert.match(block, /applyAgentTimelineMessage\(tab\.agentTimeline, message, \{ keepOlder: tab\.historyMode \}\)/);
  assert.match(block, /if \(timelineUpdate\.created > 0 \|\| trimRevision !== tab\.agentTimeline\.trimRevision\)/);
  assert.match(block, /mergeAgentTimelineEntries\(/);
  assert.match(block, /scheduleSessionRealtimeRender\(tab\.id, \{ refreshMessages: true \}\)/);
  assert.doesNotMatch(
    block.match(/if \(message\.type === "session-timeline"\)[\s\S]*?\n    \}/)?.[0] ?? "",
    /mergeSessionEventEntries/,
  );
});
