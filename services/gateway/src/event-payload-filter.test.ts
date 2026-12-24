import test from "node:test";
import assert from "node:assert/strict";
import {
  filterApprovalForClient,
  filterServerMessageForClient,
  filterSessionTimelineEntriesForClient,
  parseIncludeRaw,
  shouldDropServerMessageForClient,
} from "./event-payload-filter.js";
import { AcpOutputProjector } from "./acp/acp-output-projector.js";
import { ANTIGRAVITY_ACP_PROFILE } from "./acp/profiles/antigravity-profile.js";
import type { ServerMessage, SessionOutputPayload } from "./protocol.js";

function antigravityProjection() {
  const messages: Array<Extract<ServerMessage, { type: "session-output" }>> = [];
  const output = new AcpOutputProjector(ANTIGRAVITY_ACP_PROFILE, "turn-1", ({ eventType, chunk, jsonPayload }) => {
    messages.push({ type: "session-output", sessionId: "session-1", timestamp: "2026-11-21T00:00:00Z",
      payload: { sessionId: "session-1", stream: "event", eventType, chunk, jsonPayload } });
  });
  return { messages, output };
}

test("Antigravity 工具开始、更新、完成均保留名称和状态，且不下发原始输入", () => {
  const { output, messages } = antigravityProjection();
  output.update({ sessionUpdate: "tool_call", toolCallId: "tool-1", title: "Read README", kind: "read", status: "pending", rawInput: { private: true } });
  output.update({ sessionUpdate: "tool_call_update", toolCallId: "tool-1", status: "in_progress",
    content: [{ type: "content", content: { type: "text", text: "fixture progress" } }] });
  output.update({ sessionUpdate: "tool_call_update", toolCallId: "tool-1", status: "completed" });
  const compact = messages.map((message) => filterServerMessageForClient(message, { includeRaw: false }));
  assert.deepEqual(compact.map((message) => {
    assert.equal(message.type, "session-output");
    const item = message.payload.jsonPayload?.item as Record<string, unknown>;
    assert.equal(item?.id, "turn-1:tool:tool-1");
    assert.equal(item.title, "Read README");
    assert.equal(item.rawInput, undefined);
    return [message.payload.eventType, item.status, item.output];
  }), [
    ["item/started", "pending", undefined],
    ["item/updated", "inProgress", "fixture progress"],
    ["item/completed", "completed", "fixture progress"],
  ]);
});

test("Antigravity 长回复的紧凑历史保留可完成的正文预览", () => {
  const { output, messages } = antigravityProjection();
  const text = "中文😀".repeat(16_000);
  output.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
  output.finish("completed");
  const entries = filterSessionTimelineEntriesForClient(messages.map((message) => ({ message })), { includeRaw: false });
  assert.equal(entries.length, 1);
  const item = entries[0]?.message.payload.jsonPayload?.item as Record<string, unknown>;
  assert.equal(item.textTruncated, true);
  assert.equal(typeof item.text, "string");
  assert.ok(String(item.text).length > 0 && text.startsWith(String(item.text)));
  assert.ok(Buffer.byteLength(String(item.text)) <= 12_000);
});

function claudeDetailMessage(eventType: string, item: Record<string, unknown>): ServerMessage {
  return {
    type: "session-subagent-output", sessionId: "session-1", timestamp: "2026-10-28T00:00:00.000Z",
    payload: { sessionId: "session-1", stream: "event", format: "jsonl", threadId: "child-1", agentId: "agent-1",
      eventType, jsonPayload: { sourceProvider: "claude-code", turnId: "turn-1", item } },
  };
}

for (const status of ["running", "completed", "failed", "cancelled"]) {
  test(`Claude 子工具 ${status} 经 WS JSON 序列化保留来源、关联和输入输出`, () => {
    const item = { id: "tool-1", type: "claudeTool", toolName: "Read", input: { file_path: "/tmp/a", offset: 0 },
      output: status === "running" ? "" : "文件内容", status };
    const message = claudeDetailMessage(status === "running" ? "item/started" : "item/completed", item);
    assert.equal(shouldDropServerMessageForClient(message, { includeRaw: false }), false);
    const filtered = JSON.parse(JSON.stringify(filterServerMessageForClient(message, { includeRaw: false })));
    assert.equal(filtered.payload.threadId, "child-1");
    assert.equal(filtered.payload.agentId, "agent-1");
    assert.deepEqual(filtered.payload.jsonPayload, { sourceProvider: "claude-code", turnId: "turn-1", item });
    assert.deepEqual(message.payload.jsonPayload?.item, item);
  });

  test(`Claude Bash ${status} 不丢真实状态或伪造退出码`, () => {
    const item = { id: "bash-1", type: "commandExecution", command: "false", aggregatedOutput: "命令输出", status,
      ...(status === "failed" ? { exitCode: 1 } : status === "completed" ? { exitCode: 0 } : {}) };
    const message = claudeDetailMessage(status === "running" ? "item/started" : "item/completed", item);
    const filtered = filterServerMessageForClient(message, { includeRaw: false });
    assert.equal(filtered.type, "session-subagent-output");
    assert.deepEqual(filtered.payload.jsonPayload?.item, item);
    assert.equal(filtered.payload.jsonPayload?.sourceProvider, "claude-code");
  });
}

test("Claude 子工具输入输出和 Bash 命令按 UTF-8 有界，原始归档内容不受修改", () => {
  const large = "中😀".repeat(10_000);
  const item = { id: "tool-1", type: "claudeTool", toolName: "Read", input: { file_path: large },
    output: { content: [large] }, status: "completed" };
  const message = claudeDetailMessage("item/completed", item);
  const original = JSON.stringify(message);
  const filtered = filterServerMessageForClient(message, { includeRaw: false });
  assert.equal(filtered.type, "session-subagent-output");
  const compact = filtered.payload.jsonPayload?.item as Record<string, string>;
  for (const value of [compact.input, compact.output]) {
    assert.equal(typeof value, "string");
    assert.ok(Buffer.byteLength(value, "utf8") <= 12_100);
    assert.match(value, /truncated by gateway compact mode/);
    assert.ok(!value.includes("�"));
  }
  const bash = filterServerMessageForClient(claudeDetailMessage("item/started", {
    id: "bash-1", type: "commandExecution", command: large, aggregatedOutput: large, status: "running",
  }), { includeRaw: false });
  assert.equal(bash.type, "session-subagent-output");
  const command = bash.payload.jsonPayload?.item as Record<string, string>;
  assert.ok(Buffer.byteLength(command.command, "utf8") <= 12_100);
  assert.ok(Buffer.byteLength(command.aggregatedOutput, "utf8") <= 12_100);
  assert.equal(JSON.stringify(message), original);
  assert.equal(filterServerMessageForClient(message, { includeRaw: true }), message);
});

test("Claude 父统计快照仅从客户端隐藏，不删除原始事件或 Pi 快照", () => {
  const message = createCompletedCommandMessage(1);
  assert.equal(message.type, "session-output");
  message.payload.eventType = "claude-code/toolSnapshot";
  message.payload.jsonPayload = { sourceProvider: "claude-code", turnId: "turn-1", itemId: "tool-1", toolName: "edit",
    path: "/tmp/a", status: "completed", fileChanged: true, diff: "真实补丁", insertions: 1, deletions: 0 };
  const entries = [{ message }];
  const original = JSON.stringify(entries);
  assert.equal(shouldDropServerMessageForClient(message, { includeRaw: false }), true);
  assert.equal(shouldDropServerMessageForClient(message, { includeRaw: true }), false);
  assert.deepEqual(filterSessionTimelineEntriesForClient(entries, { includeRaw: false }), []);
  assert.equal(filterSessionTimelineEntriesForClient(entries, { includeRaw: true }), entries);
  assert.equal(JSON.stringify(entries), original);
  const pi = { ...message, payload: { ...message.payload, eventType: "pi-agent/toolSnapshot" } };
  assert.equal(shouldDropServerMessageForClient(pi, { includeRaw: false }), false);
  assert.equal(filterSessionTimelineEntriesForClient([{ message: pi }], { includeRaw: false }).length, 1);
});

function createDeltaMessage(): ServerMessage {
  return {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-05-23T10:00:00.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      chunk: "你好",
      format: "jsonl",
      eventType: "item/agentMessage/delta",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        itemId: "item-1",
        delta: "你好",
        systemPrompt: "不要下发到客户端",
        internalContext: {
          developer: "hidden",
        },
      },
    },
  };
}

function createCommandDeltaMessage(
  index: number,
  chunk: string,
  itemId = "command-1",
): ServerMessage {
  return {
    type: "session-output",
    sessionId: "session-1",
    timestamp: new Date(Date.UTC(2026, 8, 28, 0, 0, index)).toISOString(),
    payload: {
      sessionId: "session-1",
      stream: "stdout",
      chunk,
      format: "jsonl",
      eventType: "item/commandExecution/outputDelta",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        itemId,
        delta: chunk,
      },
    },
  };
}

function createCompletedCommandMessage(
  index: number,
  itemId = "command-1",
): ServerMessage {
  return {
    type: "session-output",
    sessionId: "session-1",
    timestamp: new Date(Date.UTC(2026, 8, 28, 0, 0, index)).toISOString(),
    payload: {
      sessionId: "session-1",
      stream: "event",
      format: "jsonl",
      eventType: "item/completed",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        item: {
          type: "commandExecution",
          id: itemId,
          command: "printf ABC",
          aggregatedOutput: "ABC",
          exitCode: 0,
        },
      },
    },
  };
}

test("includeRaw=false 时只保留 App 渲染所需的轻量 jsonPayload", () => {
  const filtered = filterServerMessageForClient(createDeltaMessage(), {
    includeRaw: false,
  });

  assert.equal(filtered.type, "session-output");
  const payload = filtered.payload;
  assert.deepEqual(payload.jsonPayload, {
    threadId: "thread-1",
    turnId: "turn-1",
    itemId: "item-1",
    delta: "你好",
  });
  assert.equal(payload.chunk, "你好");
});

test("includeRaw=false 时上下文注入只下发安全摘要", () => {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-dsh-context",
    timestamp: "2026-09-11T08:00:00.000Z",
    payload: {
      sessionId: "session-dsh-context",
      stream: "event",
      chunk: "SECRET_CONTEXT_BODY",
      format: "jsonl",
      eventType: "provider/contextInjected",
      jsonPayload: {
        sourceProvider: "deepseek-harness",
        contextType: "agent-instructions",
        label: "AGENTS.md",
        path: "AGENTS.md",
        itemId: "dsh-context-1",
        turnId: "turn-dsh",
        content: "SECRET_CONTEXT_BODY",
        systemPrompt: "SECRET_SYSTEM_PROMPT",
        entries: [{ name: "SECRET_SKILL" }],
      },
    },
  };

  const filtered = filterServerMessageForClient(message, { includeRaw: false });

  assert.equal(filtered.type, "session-output");
  assert.equal(filtered.payload.chunk, undefined);
  assert.deepEqual(filtered.payload.jsonPayload, {
    sourceProvider: "deepseek-harness",
    contextType: "agent-instructions",
    label: "AGENTS.md",
    path: "AGENTS.md",
    itemId: "dsh-context-1",
    turnId: "turn-dsh",
  });
  assert.doesNotMatch(JSON.stringify(filtered), /SECRET_/);
});

test("includeRaw=false 时 DSH Skill 注入只下发名称", () => {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-dsh-skill",
    timestamp: "2026-09-11T08:00:00.000Z",
    payload: {
      sessionId: "session-dsh-skill",
      stream: "event",
      chunk: "SECRET_SKILL_BODY",
      format: "jsonl",
      eventType: "provider/contextInjected",
      jsonPayload: {
        sourceProvider: "deepseek-harness",
        contextType: "skill-invocation",
        label: "systematic-debugging",
        itemId: "dsh-context-13",
        turnId: "turn-dsh",
        path: "/secret/SKILL.md",
        content: "SECRET_SKILL_BODY",
      },
    },
  };

  const filtered = filterServerMessageForClient(message, { includeRaw: false });

  assert.equal(filtered.type, "session-output");
  assert.equal(filtered.payload.chunk, undefined);
  assert.deepEqual(filtered.payload.jsonPayload, {
    sourceProvider: "deepseek-harness",
    contextType: "skill-invocation",
    label: "systematic-debugging",
    itemId: "dsh-context-13",
    turnId: "turn-dsh",
  });
  assert.doesNotMatch(JSON.stringify(filtered), /SECRET_SKILL_BODY|\/secret\/SKILL\.md/);
});

test("includeRaw=false 时 DSH 工具开始事件保留有界展示字段", () => {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-dsh-tool",
    timestamp: "2026-09-11T08:00:01.000Z",
    payload: {
      sessionId: "session-dsh-tool",
      stream: "event",
      chunk: "[tool: Bash]",
      format: "jsonl",
      eventType: "item/started",
      jsonPayload: {
        sourceProvider: "deepseek-harness",
        turnId: "turn-dsh",
        itemId: "call-bash",
        itemType: "commandExecution",
        toolName: "Bash",
        summary: "确认当前工作目录",
        command: `pwd ${"x".repeat(20_000)}`,
        path: "/workspace/project",
        data: { secret: "SECRET_TOOL_DATA" },
      },
    },
  };

  const filtered = filterServerMessageForClient(message, { includeRaw: false });

  assert.equal(filtered.type, "session-output");
  assert.equal(filtered.payload.chunk, undefined);
  assert.equal(filtered.payload.jsonPayload?.toolName, "Bash");
  assert.equal(filtered.payload.jsonPayload?.summary, "确认当前工作目录");
  assert.equal(filtered.payload.jsonPayload?.path, "/workspace/project");
  assert.match(String(filtered.payload.jsonPayload?.command), /truncated by gateway compact mode/);
  assert.equal(filtered.payload.jsonPayload?.data, undefined);
  assert.doesNotMatch(JSON.stringify(filtered), /SECRET_TOOL_DATA/);
});

test("includeRaw=false 时 DSH 工具结果保留关联摘要并限制输出", () => {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-dsh-result",
    timestamp: "2026-09-11T08:00:02.000Z",
    payload: {
      sessionId: "session-dsh-result",
      stream: "stdout",
      chunk: "结果".repeat(20_000),
      format: "jsonl",
      eventType: "item/commandExecution/outputDelta",
      jsonPayload: {
        sourceProvider: "deepseek-harness",
        turnId: "turn-dsh",
        itemId: "call-bash",
        itemType: "commandExecution",
        toolName: "Bash",
        summary: "执行检查",
        command: "npm test",
        path: "/workspace/project",
        data: { secret: "SECRET_RESULT_DATA" },
      },
    },
  };

  const filtered = filterServerMessageForClient(message, { includeRaw: false });

  assert.equal(filtered.type, "session-output");
  assert.match(filtered.payload.chunk ?? "", /truncated by gateway compact mode/);
  assert.deepEqual(filtered.payload.jsonPayload, {
    sourceProvider: "deepseek-harness",
    turnId: "turn-dsh",
    itemId: "call-bash",
    itemType: "commandExecution",
    toolName: "Bash",
    summary: "执行检查",
    command: "npm test",
    path: "/workspace/project",
    delta: filtered.payload.chunk,
  });
  assert.doesNotMatch(JSON.stringify(filtered), /SECRET_RESULT_DATA/);
});

test("includeRaw=false 时非增量事件不再携带大 chunk", () => {
  const bigDiff = "diff --git a/file b/file\n" + "x".repeat(100_000);
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-05-23T10:00:00.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      chunk: JSON.stringify({
        threadId: "thread-1",
        turnId: "turn-1",
        diff: bigDiff,
      }),
      format: "jsonl",
      eventType: "turn/diff/updated",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        diff: bigDiff,
      },
    },
  };

  const filtered = filterServerMessageForClient(message, {
    includeRaw: false,
  });

  assert.equal(filtered.type, "session-output");
  assert.equal(filtered.payload.chunk, undefined);
  assert.ok((filtered.payload.jsonPayload?.diff as string).length < 20_000);
  assert.match(filtered.payload.jsonPayload?.diff as string, /truncated/);
});

test("includeRaw=false 时命令完成事件截断聚合输出", () => {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-05-23T10:00:00.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      chunk: JSON.stringify({
        threadId: "thread-1",
        turnId: "turn-1",
        item: {
          type: "commandExecution",
          id: "command-1",
          command: "npm test",
          aggregatedOutput: "line\n".repeat(20_000),
          exitCode: 0,
        },
      }),
      format: "jsonl",
      eventType: "item/completed",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        item: {
          type: "commandExecution",
          id: "command-1",
          command: "npm test",
          aggregatedOutput: "line\n".repeat(20_000),
          exitCode: 0,
        },
      },
    },
  };

  const filtered = filterServerMessageForClient(message, {
    includeRaw: false,
  });

  assert.equal(filtered.type, "session-output");
  assert.equal(filtered.payload.chunk, undefined);
  const item = filtered.payload.jsonPayload?.item as Record<string, unknown>;
  assert.ok((item.aggregatedOutput as string).length < 20_000);
  assert.match(item.aggregatedOutput as string, /truncated/);
});

test("includeRaw=false 时助手完成正文保持完整", () => {
  const longText = `报告开始\n${"正文🙂".repeat(5000)}\n真实结尾`;
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-08-19T01:00:00.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      chunk: JSON.stringify({
        threadId: "thread-long",
        turnId: "turn-long",
        item: {
          type: "agentMessage",
          id: "agent-long",
          text: longText,
        },
      }),
      format: "jsonl",
      eventType: "item/completed",
      jsonPayload: {
        threadId: "thread-long",
        turnId: "turn-long",
        item: {
          type: "agentMessage",
          id: "agent-long",
          text: longText,
        },
      },
    },
  };

  const filtered = filterServerMessageForClient(message, {
    includeRaw: false,
  });

  assert.equal(filtered.type, "session-output");
  assert.equal(filtered.payload.chunk, undefined);
  const item = filtered.payload.jsonPayload?.item as Record<string, unknown>;
  assert.equal(item.text, longText);
});

test("includeRaw=false 时保留 subAgentActivity 的 Agent 关联字段", () => {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-07-21T06:00:00.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      format: "jsonl",
      eventType: "item/completed",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        item: {
          type: "subAgentActivity",
          id: "call-agent-started",
          kind: "started",
          agentThreadId: "child-thread-1",
          agentPath: "/root/repo_modules",
          internalContext: "hidden",
        },
      },
    },
  };

  const filtered = filterServerMessageForClient(message, {
    includeRaw: false,
  });

  assert.equal(filtered.type, "session-output");
  assert.deepEqual(filtered.payload.jsonPayload, {
    threadId: "thread-1",
    turnId: "turn-1",
    item: {
      type: "subAgentActivity",
      id: "call-agent-started",
      kind: "started",
      agentThreadId: "child-thread-1",
      agentPath: "/root/repo_modules",
    },
  });
});

test("includeRaw=false 时保留有界命令实时输出流", () => {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-05-23T10:00:00.000Z",
    payload: {
      sessionId: "session-1",
      stream: "stdout",
      chunk: "账目明细".repeat(20_000),
      format: "jsonl",
      eventType: "item/commandExecution/outputDelta",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        itemId: "command-1",
        delta: "账目明细".repeat(20_000),
      },
    },
  };

  assert.equal(
    shouldDropServerMessageForClient(message, { includeRaw: false }),
    false,
  );
  assert.equal(
    shouldDropServerMessageForClient(message, { includeRaw: true }),
    false,
  );

  const entries = filterSessionTimelineEntriesForClient(
    [{ message }],
    { includeRaw: false },
  );
  assert.equal(entries.length, 1);
  assert.match(
    entries[0]?.message.type === "session-output"
      ? entries[0].message.payload.chunk ?? ""
      : "",
    /truncated by gateway compact mode/,
  );
});

test("compact 历史按 itemId 聚合同类 delta 并保留文本顺序", () => {
  const entries = filterSessionTimelineEntriesForClient(
    [
      { message: createCommandDeltaMessage(1, "A") },
      { message: createCommandDeltaMessage(2, "B") },
      { message: createCommandDeltaMessage(3, "C") },
    ],
    { includeRaw: false },
  );

  assert.equal(entries.length, 1);
  const message = entries[0]?.message;
  assert.equal(message?.timestamp, "2026-09-28T00:00:03.000Z");
  assert.equal(message?.type, "session-output");
  if (message?.type !== "session-output") {
    assert.fail("期望返回聚合后的 session-output");
  }
  assert.equal(message.payload.chunk, "ABC");
  assert.equal(message.payload.jsonPayload?.delta, "ABC");
});

test("compact 历史已有完成事件时不再下发同 item 的 delta", () => {
  const entries = filterSessionTimelineEntriesForClient(
    [
      { message: createCommandDeltaMessage(1, "A") },
      { message: createCommandDeltaMessage(2, "B") },
      { message: createCompletedCommandMessage(3) },
    ],
    { includeRaw: false },
  );

  assert.equal(entries.length, 1);
  assert.equal(
    entries[0]?.message.type === "session-output"
      ? entries[0].message.payload.eventType
      : "",
    "item/completed",
  );
});

test("compact 历史已有 Timeline 物化条目时按 distinct item 查询并丢弃 delta", () => {
  const probedItemIds: string[] = [];
  const entries = filterSessionTimelineEntriesForClient(
    [
      { message: createCommandDeltaMessage(1, "A") },
      { message: createCommandDeltaMessage(2, "B") },
      { message: createCommandDeltaMessage(3, "C") },
    ],
    {
      includeRaw: false,
      hasMaterializedTimelineItem: (itemId) => {
        probedItemIds.push(itemId);
        return itemId === "command-1";
      },
    },
  );

  assert.deepEqual(entries, []);
  assert.deepEqual(probedItemIds, ["command-1"]);
});

test("compact 历史不同 item 的运行中 delta 分别聚合", () => {
  const entries = filterSessionTimelineEntriesForClient(
    [
      { message: createCommandDeltaMessage(1, "A", "command-1") },
      { message: createCommandDeltaMessage(2, "B", "command-2") },
      { message: createCommandDeltaMessage(3, "C", "command-1") },
    ],
    { includeRaw: false },
  );

  assert.equal(entries.length, 2);
  const chunks = entries.map((entry) => (
    entry.message.type === "session-output"
      ? entry.message.payload.chunk
      : undefined
  ));
  assert.deepEqual(chunks, ["B", "AC"]);
});

test("includeRaw=true 时历史 delta 保持逐条原始返回", () => {
  const rawEntries = [
    { message: createCommandDeltaMessage(1, "A") },
    { message: createCommandDeltaMessage(2, "B") },
  ];
  const entries = filterSessionTimelineEntriesForClient(rawEntries, {
    includeRaw: true,
    hasMaterializedTimelineItem: () => true,
  });

  assert.equal(entries, rawEntries);
  assert.equal(entries.length, 2);
});

test("历史事件分页默认分离统一时间线且可显式合并", () => {
  const message: ServerMessage = {
    type: "session-timeline",
    sessionId: "session-1",
    timestamp: "2026-09-07T00:00:00.000Z",
    payload: {
      sessionId: "session-1",
      sequence: 1,
      items: [],
    },
  };

  assert.equal(
    shouldDropServerMessageForClient(message, { includeRaw: false }),
    true,
  );
  assert.equal(
    shouldDropServerMessageForClient(message, {
      includeRaw: false,
      includeAgentTimeline: true,
    }),
    false,
  );
});

test("includeRaw=false 时 token 用量事件保留 turnId 供 App 计算整轮消耗", () => {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-05-23T10:00:00.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      chunk: JSON.stringify({
        threadId: "thread-1",
        turnId: "turn-1",
        tokenUsage: {
          total: { totalTokens: 225835 },
          last: { totalTokens: 114989 },
        },
      }),
      format: "jsonl",
      eventType: "thread/tokenUsage/updated",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        tokenUsage: {
          total: { totalTokens: 225835 },
          last: { totalTokens: 114989 },
        },
      },
    },
  };

  const filtered = filterServerMessageForClient(message, {
    includeRaw: false,
  });

  assert.equal(filtered.type, "session-output");
  const payload = filtered.payload as SessionOutputPayload;
  assert.deepEqual(payload.jsonPayload, {
    threadId: "thread-1",
    turnId: "turn-1",
    tokenUsage: {
      total: { totalTokens: 225835 },
      last: { totalTokens: 114989 },
    },
  });
  assert.equal(payload.chunk, undefined);
});

test("includeRaw=true 时保持旧客户端完整原始事件行为", () => {
  const message = createDeltaMessage();
  const filtered = filterServerMessageForClient(message, {
    includeRaw: true,
  });

  assert.equal(filtered, message);
});

test("includeRaw=false 时审批事件不下发 rawEvent", () => {
  const message: ServerMessage = {
    type: "approval-requested",
    sessionId: "session-1",
    timestamp: "2026-05-23T10:00:00.000Z",
    payload: {
      sessionId: "session-1",
      approval: {
        id: "approval-1",
        sessionId: "session-1",
        status: "pending",
        summary: "需要授权",
        reason: "执行命令",
        source: "event",
        rawEvent: '{"system":"hidden","allowedDecisions":["approved","rejected"],"permissionMode":"default"}',
        createdAt: "2026-05-23T10:00:00.000Z",
      },
    },
  };

  const filtered = filterServerMessageForClient(message, {
    includeRaw: false,
  });

  assert.equal(filtered.type, "approval-requested");
  assert.equal(filtered.payload.approval.rawEvent, undefined);
  assert.deepEqual(filtered.payload.approval.permissionMetadata, {
    allowedDecisions: ["approved", "rejected"],
    permissionMode: "default",
  });
  assert.equal(filtered.payload.approval.summary, "需要授权");
});

test("审批列表下发到客户端时不携带 rawEvent", () => {
  const approval = filterApprovalForClient({
    id: "approval-1",
    sessionId: "session-1",
    status: "pending",
    summary: "需要授权",
    reason: "执行命令",
    source: "event",
    rawEvent: '{"system":"hidden","allowedDecisions":["approved","rejected"],"permissionMode":"default"}',
    createdAt: "2026-05-23T10:00:00.000Z",
  });

  assert.equal(approval.rawEvent, undefined);
  assert.deepEqual(approval.permissionMetadata, {
    allowedDecisions: ["approved", "rejected"],
    permissionMode: "default",
  });
  assert.equal(approval.summary, "需要授权");
});

test("历史事件过滤保持 entry 包装结构", () => {
  const [entry] = filterSessionTimelineEntriesForClient(
    [{ message: createDeltaMessage() }],
    { includeRaw: false },
  );

  assert.equal(entry?.message.type, "session-output");
  assert.equal(entry?.message.payload.jsonPayload?.systemPrompt, undefined);
});

test("历史事件 compact 模式会丢弃已有 completed 兜底的流式 delta", () => {
  const delta = createDeltaMessage();
  const completed: ServerMessage = {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-05-23T10:00:01.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      chunk: JSON.stringify({
        threadId: "thread-1",
        turnId: "turn-1",
        item: {
          type: "agentMessage",
          id: "item-1",
          text: "你好",
        },
      }),
      format: "jsonl",
      eventType: "item/completed",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        item: {
          type: "agentMessage",
          id: "item-1",
          text: "你好",
        },
      },
    },
  };

  const entries = filterSessionTimelineEntriesForClient(
    [{ message: delta }, { message: completed }],
    { includeRaw: false },
  );

  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.message.type, "session-output");
  assert.equal(entries[0]?.message.payload.eventType, "item/completed");
});

test("历史事件 compact 模式只保留重复状态快照的最后一条", () => {
  const firstDiff: ServerMessage = {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-05-23T10:00:00.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      chunk: "first",
      format: "jsonl",
      eventType: "turn/diff/updated",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        diff: "first",
      },
    },
  };
  const latestDiff: ServerMessage = {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-05-23T10:00:01.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      chunk: "latest",
      format: "jsonl",
      eventType: "turn/diff/updated",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        diff: "latest",
      },
    },
  };

  const entries = filterSessionTimelineEntriesForClient(
    [{ message: firstDiff }, { message: latestDiff }],
    { includeRaw: false },
  );

  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.message.payload.jsonPayload?.diff, "latest");
});

test("includeRaw 参数缺省时使用调用方传入的默认值", () => {
  assert.equal(parseIncludeRaw(null, false), false);
  assert.equal(parseIncludeRaw(undefined, false), false);
  assert.equal(parseIncludeRaw("false", true), false);
  assert.equal(parseIncludeRaw("true", false), true);
});

test("compact 模式保留可读 reasoning 摘要、turn/plan/updated 与 antigravity focus，且过滤加密推理负载", () => {
  const reasoningCompleted: ServerMessage = {
    type: "session-output",
    sessionId: "s-1",
    timestamp: "2026-11-27T07:00:00.000Z",
    payload: {
      sessionId: "s-1",
      stream: "event",
      eventType: "item/completed",
      jsonPayload: {
        turnId: "turn-1",
        item: {
          id: "rs-1",
          type: "reasoning",
          summary: ["先检查路由层，再核对前端展示"],
          content: [{ type: "text", text: "补充细节" }],
          encrypted_content: "SECRET_CIPHERTEXT",
        },
      },
    },
  };
  const filteredReasoning = filterServerMessageForClient(reasoningCompleted, { includeRaw: false });
  assert.equal(filteredReasoning.type, "session-output");
  const reasoningItem = filteredReasoning.payload.jsonPayload?.item as Record<string, unknown>;
  assert.deepEqual(reasoningItem.summary, ["先检查路由层，再核对前端展示"]);
  assert.deepEqual(reasoningItem.content, ["补充细节"]);
  assert.equal(reasoningItem.encrypted_content, undefined);

  const summaryDelta: ServerMessage = {
    type: "session-output",
    sessionId: "s-1",
    timestamp: "2026-11-27T07:00:01.000Z",
    payload: {
      sessionId: "s-1",
      stream: "event",
      eventType: "item/reasoning/summaryTextDelta",
      chunk: "正在分析",
      jsonPayload: { turnId: "turn-1", itemId: "rs-1", delta: "正在分析", rawSecret: "nope" },
    },
  };
  const filteredDelta = filterServerMessageForClient(summaryDelta, { includeRaw: false });
  assert.equal(filteredDelta.type, "session-output");
  assert.equal(filteredDelta.payload.chunk, "正在分析");
  assert.equal(filteredDelta.payload.jsonPayload?.delta, "正在分析");
  assert.equal(filteredDelta.payload.jsonPayload?.rawSecret, undefined);

  const planUpdated: ServerMessage = {
    type: "session-output",
    sessionId: "s-1",
    timestamp: "2026-11-27T07:00:02.000Z",
    payload: {
      sessionId: "s-1",
      stream: "event",
      eventType: "turn/plan/updated",
      jsonPayload: {
        turnId: "turn-1",
        explanation: "按三步完成",
        plan: [{ step: "步骤一", status: "completed" }, { step: "步骤二", status: "inProgress" }],
        secret: "hidden",
      },
    },
  };
  const filteredPlan = filterServerMessageForClient(planUpdated, { includeRaw: false });
  assert.equal(filteredPlan.type, "session-output");
  assert.equal(filteredPlan.payload.jsonPayload?.explanation, "按三步完成");
  assert.deepEqual(filteredPlan.payload.jsonPayload?.plan, [
    { step: "步骤一", status: "completed" },
    { step: "步骤二", status: "inProgress" },
  ]);
  assert.equal(filteredPlan.payload.jsonPayload?.secret, undefined);

  const focusNotice: ServerMessage = {
    type: "session-output",
    sessionId: "s-1",
    timestamp: "2026-11-27T07:00:03.000Z",
    payload: {
      sessionId: "s-1",
      stream: "event",
      eventType: "antigravity/notice",
      jsonPayload: {
        sourceProvider: "antigravity",
        turnId: "turn-1",
        noticeKind: "focus",
        message: "正在检查计划卡片",
      },
    },
  };
  const filteredFocus = filterServerMessageForClient(focusNotice, { includeRaw: false });
  assert.equal(filteredFocus.type, "session-output");
  assert.equal(filteredFocus.payload.jsonPayload?.noticeKind, "focus");
  assert.equal(filteredFocus.payload.jsonPayload?.message, "正在检查计划卡片");
  assert.equal(filteredFocus.payload.jsonPayload?.sourceProvider, "antigravity");

  const devecoNotice: ServerMessage = {
    type: "session-output",
    sessionId: "s-1",
    timestamp: "2026-11-27T07:00:04.000Z",
    payload: {
      sessionId: "s-1",
      stream: "event",
      eventType: "deveco-code/notice",
      jsonPayload: {
        sourceProvider: "deveco-code",
        turnId: "turn-1",
        noticeKind: "focus",
        message: "正在检查工程依赖",
        secret: "hidden",
      },
    },
  };
  const filteredDevecoNotice = filterServerMessageForClient(devecoNotice, { includeRaw: false });
  assert.equal(filteredDevecoNotice.type, "session-output");
  assert.equal(filteredDevecoNotice.payload.jsonPayload?.noticeKind, "focus");
  assert.equal(filteredDevecoNotice.payload.jsonPayload?.message, "正在检查工程依赖");
  assert.equal(filteredDevecoNotice.payload.jsonPayload?.sourceProvider, "deveco-code");
  assert.equal(filteredDevecoNotice.payload.jsonPayload?.secret, undefined);
});
