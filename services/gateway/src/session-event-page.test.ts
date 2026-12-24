import test from "node:test";
import assert from "node:assert/strict";
import { buildClientSessionEventPage } from "./session-event-page.js";
import type { ServerMessage } from "./protocol.js";
import {
  trimSessionTimelineEntriesToRecentTimestampBoundary,
  type SessionTimelineEntry,
} from "./session-history.js";

function userInput(index: number): ServerMessage {
  return {
    type: "session-user-input",
    sessionId: "s1",
    timestamp: `2026-06-01T00:${String(index).padStart(2, "0")}:00.000Z`,
    payload: {
      sessionId: "s1",
      prompt: `第 ${index} 轮`,
    },
  };
}

function hiddenAgentTimeline(index: number): ServerMessage {
  return {
    type: "session-timeline",
    sessionId: "s1",
    timestamp: `2026-06-01T00:${String(index).padStart(2, "0")}:00.000Z`,
    payload: {
      sessionId: "s1",
      sequence: index,
      items: [],
    },
  };
}

function commandDelta(
  index: number,
  itemId = "command-1",
  chunk = "x",
): ServerMessage {
  return {
    type: "session-output",
    sessionId: "s1",
    timestamp: new Date(Date.UTC(2026, 5, 1, 0, 0, index)).toISOString(),
    payload: {
      sessionId: "s1",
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

function entry(message: ServerMessage): SessionTimelineEntry {
  return { message };
}

function loadBefore(
  entries: SessionTimelineEntry[],
): (maxEntries: number, cursor: string | undefined) => SessionTimelineEntry[] {
  return (maxEntries, cursor) => {
    const cursorMs = Date.parse(cursor ?? "9999-01-01T00:00:00.000Z");
    return trimSessionTimelineEntriesToRecentTimestampBoundary(
      entries.filter(
        (item) => Date.parse(item.message.timestamp) < cursorMs,
      ),
      maxEntries,
    );
  };
}

test("Claude 子详情在 latest/before/after 分页中保留完整轻量协议且父快照不占页", () => {
  const detail = (index: number, status: string): SessionTimelineEntry => ({ message: {
    type: "session-subagent-output", sessionId: "s1", timestamp: userInput(index).timestamp,
    payload: { sessionId: "s1", stream: "event", threadId: "child-1", agentId: "agent-1",
      eventType: status === "running" ? "item/started" : "item/completed",
      jsonPayload: { sourceProvider: "claude-code", turnId: "turn-1", item: {
        id: "read-1", type: "claudeTool", toolName: "Read", input: { file_path: "/tmp/a" },
        output: status === "running" ? "" : "权限不足", status,
      } } },
  } });
  const started = detail(1, "running");
  const completed = detail(2, "failed");
  const snapshot = commandDelta(3);
  assert.equal(snapshot.type, "session-output");
  snapshot.timestamp = userInput(3).timestamp;
  snapshot.payload.eventType = "claude-code/toolSnapshot";
  snapshot.payload.jsonPayload = { sourceProvider: "claude-code", turnId: "turn-1", itemId: "read-1", status: "failed" };
  const entries = [started, completed, entry(snapshot)];
  const original = JSON.stringify(entries);
  for (const direction of ["latest", "before", "after"] as const) {
    const page = buildClientSessionEventPage({ includeRaw: false, limit: 10, direction,
      cursor: direction === "before" ? userInput(4).timestamp : undefined,
      loadEntries: direction === "after" ? () => entries : loadBefore(entries) });
    assert.deepEqual(JSON.parse(JSON.stringify(page.events)), [started, completed]);
    assert.equal(page.hasMore, false);
    if (direction === "after") assert.equal(page.nextAfter, snapshot.timestamp);
  }
  const latest = buildClientSessionEventPage({ includeRaw: false, limit: 1, direction: "latest", loadEntries: loadBefore(entries) });
  assert.deepEqual(JSON.parse(JSON.stringify(latest.events)), [completed]);
  assert.equal(latest.hasMore, true);
  const before = buildClientSessionEventPage({ includeRaw: false, limit: 1, direction: "before",
    cursor: latest.nextBefore, loadEntries: loadBefore(entries) });
  assert.deepEqual(JSON.parse(JSON.stringify(before.events)), [started]);
  assert.equal(before.hasMore, false);
  assert.equal(JSON.stringify(entries), original);
});

test("客户端历史分页会跨过被隐藏的原始事件继续寻找可见历史", () => {
  const calls: Array<{ maxEntries: number; cursor: string | undefined }> = [];
  const entries = [
    entry(userInput(1)),
    entry(hiddenAgentTimeline(2)),
    entry(hiddenAgentTimeline(3)),
  ];

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 1,
    direction: "before",
    cursor: "2026-06-01T00:04:00.000Z",
    rawScanBatchSize: 2,
    maxRawEntriesToScan: 6,
    loadEntries: (maxEntries, cursor) => {
      calls.push({ maxEntries, cursor });
      return loadBefore(entries)(maxEntries, cursor);
    },
  });

  assert.equal(page.hasMore, false);
  assert.equal(page.nextBefore, "2026-06-01T00:01:00.000Z");
  assert.deepEqual(
    page.events.map((item) => item.message.timestamp),
    ["2026-06-01T00:01:00.000Z"],
  );
  assert.deepEqual(calls, [
    { maxEntries: 2, cursor: "2026-06-01T00:04:00.000Z" },
    { maxEntries: 2, cursor: "2026-06-01T00:02:00.000Z" },
  ]);
});

test("客户端历史分页按可见事件计算 hasMore", () => {
  const entries = [
    entry(userInput(1)),
    entry(userInput(2)),
    entry(hiddenAgentTimeline(3)),
    entry(userInput(4)),
  ];

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 2,
    direction: "before",
    cursor: "2026-06-01T00:05:00.000Z",
    rawScanBatchSize: 3,
    maxRawEntriesToScan: 8,
    loadEntries: loadBefore(entries),
  });

  assert.equal(page.hasMore, true);
  assert.equal(page.nextBefore, "2026-06-01T00:02:00.000Z");
  assert.deepEqual(
    page.events.map((item) => item.message.timestamp),
    ["2026-06-01T00:02:00.000Z", "2026-06-01T00:04:00.000Z"],
  );
});

test("客户端可见事件页不会按 limit 拆开同一毫秒边界", () => {
  const boundaryTimestamp = "2026-06-01T00:01:00.000Z";
  const entries = [
    entry({
      ...userInput(0),
      timestamp: "2026-06-01T00:00:00.000Z",
    }),
    ...Array.from({ length: 3 }, (_, index) =>
      entry({
        ...userInput(index + 1),
        timestamp: boundaryTimestamp,
      }),
    ),
    entry({
      ...userInput(4),
      timestamp: "2026-06-01T00:02:00.000Z",
    }),
  ];

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 2,
    direction: "latest",
    loadEntries: loadBefore(entries),
  });

  assert.equal(page.events.length, 4);
  assert.equal(
    page.events.filter(
      (item) => item.message.timestamp === boundaryTimestamp,
    ).length,
    3,
  );
  assert.equal(page.hasMore, true);
  assert.equal(page.nextBefore, boundaryTimestamp);
});

test("客户端历史分页默认限制单次原始事件扫描量并保留继续游标", () => {
  const hiddenEntries = Array.from({ length: 2_500 }, (_, index) => {
    const message = hiddenAgentTimeline(1);
    return entry({
      ...message,
      timestamp: new Date(
        Date.UTC(2026, 5, 1, 0, 0, index + 1),
      ).toISOString(),
    });
  });
  const calls: number[] = [];

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 400,
    direction: "before",
    cursor: "2026-06-01T01:00:00.000Z",
    loadEntries: (maxEntries, cursor) => {
      calls.push(maxEntries);
      return loadBefore(hiddenEntries)(maxEntries, cursor);
    },
  });

  assert.equal(page.events.length, 0);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextBefore, "2026-06-01T00:08:21.000Z");
  assert.equal(
    calls.reduce((total, value) => total + value, 0),
    2_000,
  );
});

test("客户端历史分页扫描到上限且可见事件不足一页时仍允许继续下拉", () => {
  const entries = [
    ...Array.from({ length: 2_100 }, (_, index) => {
      const message = hiddenAgentTimeline(1);
      return entry({
        ...message,
        timestamp: new Date(
          Date.UTC(2026, 5, 1, 0, 0, index + 1),
        ).toISOString(),
      });
    }),
    entry(userInput(36)),
  ];

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 200,
    direction: "latest",
    rawScanBatchSize: 500,
    maxRawEntriesToScan: 2_000,
    loadEntries: loadBefore(entries),
  });

  assert.equal(page.events.length, 1);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextBefore, "2026-06-01T00:01:42.000Z");
});

test("客户端历史分页跨过已物化 delta 继续寻找可展示消息", () => {
  const entries = [
    entry({
      ...userInput(1),
      timestamp: "2026-06-01T00:00:01.000Z",
    }),
    ...Array.from({ length: 1_600 }, (_, index) =>
      entry(commandDelta(index + 2))),
  ];
  const probes: string[] = [];

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 10,
    direction: "latest",
    rawScanBatchSize: 500,
    maxRawEntriesToScan: 2_000,
    hasMaterializedTimelineItem: (itemId) => {
      probes.push(itemId);
      return itemId === "command-1";
    },
    loadEntries: loadBefore(entries),
  });

  assert.equal(page.events.length, 1);
  assert.equal(page.events[0]?.message.type, "session-user-input");
  assert.equal(page.hasMore, false);
  assert.deepEqual(new Set(probes), new Set(["command-1"]));
});

test("客户端历史分页把未物化的运行中 delta 聚合为一个逻辑事件", () => {
  const entries = Array.from({ length: 1_200 }, (_, index) =>
    entry(commandDelta(index + 1, "command-running", "x")),
  );

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 10,
    direction: "latest",
    rawScanBatchSize: 500,
    maxRawEntriesToScan: 2_000,
    hasMaterializedTimelineItem: () => false,
    loadEntries: loadBefore(entries),
  });

  assert.equal(page.events.length, 1);
  const message = page.events[0]?.message;
  assert.equal(message?.type, "session-output");
  if (message?.type !== "session-output") {
    assert.fail("期望返回聚合后的运行中输出");
  }
  assert.equal(message.payload.eventType, "item/commandExecution/outputDelta");
  assert.equal(message.payload.chunk?.length, 1_200);
  assert.equal(page.hasMore, false);
});

test("客户端历史分页扫描预算耗尽时按原始边界推进已物化 delta 游标", () => {
  const entries = Array.from({ length: 2_500 }, (_, index) =>
    entry(commandDelta(index + 1)),
  );

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 400,
    direction: "latest",
    rawScanBatchSize: 500,
    maxRawEntriesToScan: 2_000,
    hasMaterializedTimelineItem: () => true,
    loadEntries: loadBefore(entries),
  });

  assert.equal(page.events.length, 0);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextBefore, "2026-06-01T00:08:21.000Z");
});

test("客户端历史分页受总响应字节软上限保护并保留继续游标", () => {
  const entries = [
    entry(userInput(1)),
    entry(userInput(2)),
    entry(userInput(3)),
  ];

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 3,
    direction: "latest",
    maxClientPageBytes: 1,
    loadEntries: loadBefore(entries),
  });

  assert.equal(page.events.length, 1);
  assert.equal(page.events[0]?.message.timestamp, "2026-06-01T00:03:00.000Z");
  assert.equal(page.hasMore, true);
  assert.equal(page.nextBefore, "2026-06-01T00:03:00.000Z");
});

test("最新活动页不足一页但归档仍有历史时继续报告可下拉", () => {
  let archiveProbeCalls = 0;
  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 200,
    direction: "latest",
    loadEntries: loadBefore([entry(userInput(36))]),
    hasEarlierEntries: () => {
      archiveProbeCalls += 1;
      return true;
    },
  });

  assert.equal(page.events.length, 1);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextBefore, "2026-06-01T00:36:00.000Z");
  assert.equal(archiveProbeCalls, 1);
});

test("最新活动页自身已有更多时不探测归档", () => {
  let archiveProbeCalls = 0;
  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 1,
    direction: "latest",
    loadEntries: loadBefore([entry(userInput(1)), entry(userInput(2))]),
    hasEarlierEntries: () => {
      archiveProbeCalls += 1;
      return true;
    },
  });

  assert.equal(page.hasMore, true);
  assert.equal(archiveProbeCalls, 0);
});

test("before 短页仍会探测更早数据并保持分页游标", () => {
  const entries = Array.from({ length: 177 }, (_, index) => entry({
    ...userInput(1),
    timestamp: new Date(Date.UTC(2026, 5, 1, 0, 0, index + 1)).toISOString(),
  }));
  const expectedCursor = entries[0]!.message.timestamp;
  const probes: string[] = [];

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 400,
    direction: "before",
    cursor: "2026-06-01T00:10:00.000Z",
    rawScanBatchSize: 500,
    loadEntries: loadBefore(entries),
    hasEarlierEntries: (beforeTimestamp) => {
      probes.push(beforeTimestamp);
      return true;
    },
  });

  assert.equal(page.events.length, 177);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextBefore, expectedCursor);
  assert.deepEqual(probes, [expectedCursor]);
});

test("after 原始候选超过限制时即使过滤后较少也报告 hasMore", () => {
  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 2,
    direction: "after",
    cursor: "2026-06-01T00:00:00.000Z",
    loadEntries: () => [
      entry(hiddenAgentTimeline(1)),
      entry(hiddenAgentTimeline(2)),
      entry(userInput(3)),
    ],
  });

  assert.equal(page.hasMore, true);
  assert.equal(page.nextAfter, "2026-06-01T00:03:00.000Z");
  assert.deepEqual(
    page.events.map((item) => item.message.timestamp),
    ["2026-06-01T00:03:00.000Z"],
  );
});

test("客户端历史分页聚合思考 textDelta 为单条且不被空 item/completed 误删", () => {
  const reasoningDelta = (index: number, chunk: string): SessionTimelineEntry => entry({
    type: "session-output",
    sessionId: "s1",
    timestamp: new Date(Date.UTC(2026, 5, 1, 0, 0, index)).toISOString(),
    payload: {
      sessionId: "s1",
      stream: "event",
      chunk,
      format: "jsonl",
      eventType: "item/reasoning/textDelta",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        itemId: "rs-1",
        delta: chunk,
      },
    },
  });
  const emptyCompleted: SessionTimelineEntry = entry({
    type: "session-output",
    sessionId: "s1",
    timestamp: new Date(Date.UTC(2026, 5, 1, 0, 15, 0)).toISOString(),
    payload: {
      sessionId: "s1",
      stream: "event",
      format: "jsonl",
      eventType: "item/completed",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        item: { type: "reasoning", id: "rs-1" },
      },
    },
  });
  const entries = [
    entry({ ...userInput(1), timestamp: "2026-06-01T00:00:00.500Z" }),
    ...Array.from({ length: 600 }, (_, i) => reasoningDelta(i + 1, "思")),
    emptyCompleted,
  ];

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 10,
    direction: "latest",
    rawScanBatchSize: 500,
    maxRawEntriesToScan: 2_000,
    loadEntries: loadBefore(entries),
  });

  // 600 条思考碎片合并成 1 条，单页就能穿透回更早的用户提问且完整保留思考正文。
  assert.equal(page.events.length, 3);
  assert.equal(page.events[0]?.message.type, "session-user-input");
  const merged = page.events[1]?.message;
  assert.equal(merged?.type, "session-output");
  if (merged?.type === "session-output") {
    assert.equal(merged.payload.eventType, "item/reasoning/textDelta");
    assert.equal(merged.payload.chunk, "思".repeat(600));
  }
  assert.equal(page.hasMore, false);
});

test("已有携带正文的 item/reasoning/completed 时丢弃对应思考 delta", () => {
  const entries: SessionTimelineEntry[] = [
    entry({
      type: "session-output",
      sessionId: "s1",
      timestamp: "2026-06-01T00:00:01.000Z",
      payload: {
        sessionId: "s1",
        stream: "event",
        chunk: "part1",
        format: "jsonl",
        eventType: "item/reasoning/textDelta",
        jsonPayload: { itemId: "rs-2", delta: "part1" },
      },
    }),
    entry({
      type: "session-output",
      sessionId: "s1",
      timestamp: "2026-06-01T00:00:02.000Z",
      payload: {
        sessionId: "s1",
        stream: "event",
        format: "jsonl",
        eventType: "item/reasoning/completed",
        jsonPayload: { itemId: "rs-2", text: "完整思考总结" },
      },
    }),
  ];

  const page = buildClientSessionEventPage({
    includeRaw: false,
    limit: 10,
    direction: "latest",
    loadEntries: loadBefore(entries),
  });

  assert.equal(page.events.length, 1);
  assert.equal(page.events[0]?.message.type, "session-output");
  if (page.events[0]?.message.type === "session-output") {
    assert.equal(page.events[0].message.payload.eventType, "item/reasoning/completed");
  }
});
