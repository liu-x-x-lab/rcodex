import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { GatewayPersistence } from "./persistence.js";
import type { ServerMessage } from "./protocol.js";
import {
  SessionHistoryStore,
  type SessionTimelineEntry,
} from "./session-history.js";

function userInput(sessionId: string, index: number): ServerMessage {
  return {
    type: "session-user-input",
    sessionId,
    timestamp: `2026-06-01T00:${String(index).padStart(2, "0")}:00.000Z`,
    payload: {
      sessionId,
      prompt: `第 ${index} 轮`,
    },
  };
}

function output(sessionId: string, index: number): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp: `2026-06-01T00:${String(index).padStart(2, "0")}:30.000Z`,
    payload: {
      sessionId,
      stream: "event",
      chunk: `输出 ${index}`,
      format: "jsonl",
      eventType: "item/agentMessage/delta",
      jsonPayload: {
        delta: `输出 ${index}`,
      },
    },
  };
}

function outputAt(
  sessionId: string,
  timestamp: string,
  chunk: string,
): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk,
      format: "jsonl",
      eventType: "item/commandExecution/outputDelta",
      jsonPayload: {
        turnId: "turn-timestamp-boundary",
        itemId: "command-timestamp-boundary",
        delta: chunk,
      },
    },
  };
}

function entry(message: ServerMessage): SessionTimelineEntry {
  return { message };
}

test("SessionHistoryStore 只通过近期 loader 读取历史并合并运行期追加事件", () => {
  const calls: Array<{ sessionId: string; maxRounds: number }> = [];
  const store = new SessionHistoryStore({
    loadRecentSessionHistory: (sessionId, maxRounds) => {
      calls.push({ sessionId, maxRounds });
      return [entry(userInput(sessionId, 1)), entry(output(sessionId, 1))];
    },
  });

  store.append("s1", output("s1", 2));
  const events = store.listRecentConversationEntries("s1", 2);

  assert.deepEqual(calls, [{ sessionId: "s1", maxRounds: 2 }]);
  assert.deepEqual(
    events.map((item) => item.message.timestamp),
    [
      "2026-06-01T00:01:00.000Z",
      "2026-06-01T00:01:30.000Z",
      "2026-06-01T00:02:30.000Z",
    ],
  );
});
test("GatewayPersistence 只暴露近期历史读取，不保留全量历史加载入口", () => {
  assert.equal("loadSessionHistory" in GatewayPersistence.prototype, false);
  assert.equal(
    "loadAllSessionHistories" in GatewayPersistence.prototype,
    false,
  );
});
test("GatewayPersistence.loadRecentSessionHistory 只返回最近轮次并跳过损坏行", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-history-"));
  const persistence = new GatewayPersistence(dataDir);
  t.after(() => persistence.closeSessionHistories());
  const sessionId = "s1";

  persistence.appendSessionHistory(sessionId, entry(output(sessionId, 0)));
  persistence.appendSessionHistory(sessionId, entry(userInput(sessionId, 1)));
  persistence.appendSessionHistory(sessionId, entry(output(sessionId, 1)));
  await persistence.flushSessionHistory(sessionId);
  fs.appendFileSync(
    path.join(
      dataDir,
      "events",
      encodeURIComponent(sessionId),
      "000000000001.jsonl",
    ),
    "{bad json\n",
    "utf-8",
  );
  persistence.appendSessionHistory(sessionId, entry(userInput(sessionId, 2)));
  persistence.appendSessionHistory(sessionId, entry(output(sessionId, 2)));
  persistence.appendSessionHistory(sessionId, entry(userInput(sessionId, 3)));
  persistence.appendSessionHistory(sessionId, entry(output(sessionId, 3)));
  await persistence.flushSessionHistory(sessionId);

  const recent = persistence.loadRecentSessionHistory(sessionId, 2);

  assert.deepEqual(
    recent.map((item) => item.message.timestamp),
    [
      "2026-06-01T00:02:00.000Z",
      "2026-06-01T00:02:30.000Z",
      "2026-06-01T00:03:00.000Z",
      "2026-06-01T00:03:30.000Z",
    ],
  );
});
test("GatewayPersistence.loadRecentSessionHistoryEntries 按最近条数截断，不依赖用户轮次", async (t) => {
  const dataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "rcodex-history-entries-"),
  );
  const persistence = new GatewayPersistence(dataDir);
  t.after(() => persistence.closeSessionHistories());
  const sessionId = "s1";

  for (let index = 1; index <= 10; index += 1) {
    persistence.appendSessionHistory(
      sessionId,
      entry(output(sessionId, index)),
    );
  }
  await persistence.flushSessionHistory(sessionId);

  const recent = persistence.loadRecentSessionHistoryEntries(sessionId, 3);

  assert.deepEqual(
    recent.map((item) => item.message.timestamp),
    [
      "2026-06-01T00:08:30.000Z",
      "2026-06-01T00:09:30.000Z",
      "2026-06-01T00:10:30.000Z",
    ],
  );
});

test("SessionHistoryStore.listRecentEntries 合并运行期事件后按条数返回", () => {
  const store = new SessionHistoryStore({
    loadRecentSessionHistoryEntries: (sessionId, maxEntries) => {
      assert.equal(maxEntries, 2);
      return [entry(output(sessionId, 1)), entry(output(sessionId, 2))];
    },
  });

  store.append("s1", output("s1", 3));
  const events = store.listRecentEntries("s1", 2);

  assert.deepEqual(
    events.map((item) => item.message.timestamp),
    ["2026-06-01T00:02:30.000Z", "2026-06-01T00:03:30.000Z"],
  );
});

test("SessionHistoryStore.listRecentEntries 合并历史时不会 stringify 完整 payload", () => {
  const sessionId = "s1";
  const largePayloadMessage: ServerMessage = {
    type: "session-output",
    sessionId,
    timestamp: "2026-06-01T00:01:30.000Z",
    payload: {
      sessionId,
      stream: "event",
      chunk: "x".repeat(1_000_000),
      format: "jsonl",
      eventType: "turn/diff/updated",
      jsonPayload: {
        threadId: "thread-1",
        turnId: "turn-1",
        diff: "x".repeat(1_000_000),
      },
      toJSON() {
        throw new Error("不应 stringify 完整 payload");
      },
    },
  };
  const store = new SessionHistoryStore({
    loadRecentSessionHistoryEntries: () => [entry(largePayloadMessage)],
  });

  store.append(sessionId, largePayloadMessage);
  const events = store.listRecentEntries(sessionId, 2);

  assert.equal(events.length, 1);
  assert.equal(events[0]?.message.timestamp, largePayloadMessage.timestamp);
});

test("GatewayPersistence.loadRecentSessionHistoryEntriesBefore 返回游标之前的最近事件", async (t) => {
  const dataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "rcodex-history-before-"),
  );
  const persistence = new GatewayPersistence(dataDir);
  t.after(() => persistence.closeSessionHistories());
  const sessionId = "s1";

  for (let index = 1; index <= 10; index += 1) {
    persistence.appendSessionHistory(
      sessionId,
      entry(output(sessionId, index)),
    );
  }
  await persistence.flushSessionHistory(sessionId);

  const recent = persistence.loadRecentSessionHistoryEntriesBefore(
    sessionId,
    3,
    "2026-06-01T00:08:30.000Z",
  );

  assert.deepEqual(
    recent.map((item) => item.message.timestamp),
    [
      "2026-06-01T00:05:30.000Z",
      "2026-06-01T00:06:30.000Z",
      "2026-06-01T00:07:30.000Z",
    ],
  );
});

test("GatewayPersistence 旧单文件分页保留最老入选时间戳的完整事件组", (t) => {
  const dataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "rcodex-history-legacy-boundary-"),
  );
  const persistence = new GatewayPersistence(dataDir);
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const sessionId = "legacy-boundary";
  const olderTimestamp = "2026-06-01T00:00:00.000Z";
  const boundaryTimestamp = "2026-06-01T00:00:01.000Z";
  const newerTimestamp = "2026-06-01T00:00:02.000Z";
  const messages = [
    outputAt(sessionId, olderTimestamp, "older"),
    ...Array.from({ length: 10 }, (_, index) =>
      outputAt(sessionId, boundaryTimestamp, `boundary-${index}`),
    ),
    ...Array.from({ length: 4 }, (_, index) =>
      outputAt(sessionId, newerTimestamp, `newer-${index}`),
    ),
  ];
  fs.writeFileSync(
    path.join(dataDir, "events", `${encodeURIComponent(sessionId)}.jsonl`),
    `${messages.map((message) => JSON.stringify(entry(message))).join("\n")}\n`,
    "utf8",
  );

  const recent = persistence.loadRecentSessionHistoryEntriesBefore(
    sessionId,
    5,
    "2026-06-01T00:00:03.000Z",
  );
  const latest = persistence.loadRecentSessionHistoryEntries(sessionId, 5);
  const after = persistence.loadRecentSessionHistoryEntriesAfter(
    sessionId,
    5,
    olderTimestamp,
  );

  assert.equal(recent.length, 14);
  assert.equal(latest.length, 14);
  assert.equal(after.length, 14);
  assert.equal(
    recent.filter((item) => item.message.timestamp === boundaryTimestamp)
      .length,
    10,
  );
  assert.equal(
    recent.some((item) => item.message.timestamp === olderTimestamp),
    false,
  );
  assert.deepEqual(
    latest.map((item) => item.message.timestamp),
    recent.map((item) => item.message.timestamp),
  );
  assert.deepEqual(
    after.map((item) => item.message.timestamp),
    recent.map((item) => item.message.timestamp),
  );
});

test("GatewayPersistence.loadRecentSessionHistoryEntriesAfter 返回游标之后的新增事件", async (t) => {
  const dataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "rcodex-history-after-"),
  );
  const persistence = new GatewayPersistence(dataDir);
  t.after(() => persistence.closeSessionHistories());
  const sessionId = "s1";

  for (let index = 1; index <= 10; index += 1) {
    persistence.appendSessionHistory(
      sessionId,
      entry(output(sessionId, index)),
    );
  }
  await persistence.flushSessionHistory(sessionId);

  const recent = persistence.loadRecentSessionHistoryEntriesAfter(
    sessionId,
    3,
    "2026-06-01T00:07:30.000Z",
  );

  assert.deepEqual(
    recent.map((item) => item.message.timestamp),
    [
      "2026-06-01T00:08:30.000Z",
      "2026-06-01T00:09:30.000Z",
      "2026-06-01T00:10:30.000Z",
    ],
  );
});

test("GatewayPersistence.loadRecentSessionHistoryEntriesAfter 在游标晚于最新事件时直接返回空", async (t) => {
  const dataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "rcodex-history-after-empty-"),
  );
  const persistence = new GatewayPersistence(dataDir);
  t.after(() => persistence.closeSessionHistories());
  const sessionId = "s1";

  for (let index = 1; index <= 10; index += 1) {
    persistence.appendSessionHistory(
      sessionId,
      entry(output(sessionId, index)),
    );
  }
  await persistence.flushSessionHistory(sessionId);

  const recent = persistence.loadRecentSessionHistoryEntriesAfter(
    sessionId,
    3,
    "2026-06-01T00:11:30.000Z",
  );

  assert.deepEqual(recent, []);
});

test("SessionHistoryStore.listRecentEntriesBefore 合并缓存并只保留游标之前事件", () => {
  const store = new SessionHistoryStore({
    loadRecentSessionHistoryEntriesBefore: (
      sessionId,
      maxEntries,
      beforeTimestamp,
    ) => {
      assert.equal(maxEntries, 3);
      assert.equal(beforeTimestamp, "2026-06-01T00:05:30.000Z");
      return [entry(output(sessionId, 1)), entry(output(sessionId, 2))];
    },
  });

  store.append("s1", output("s1", 3));
  store.append("s1", output("s1", 6));
  const events = store.listRecentEntriesBefore(
    "s1",
    3,
    "2026-06-01T00:05:30.000Z",
  );

  assert.deepEqual(
    events.map((item) => item.message.timestamp),
    [
      "2026-06-01T00:01:30.000Z",
      "2026-06-01T00:02:30.000Z",
      "2026-06-01T00:03:30.000Z",
    ],
  );
});

test("SessionHistoryStore.listRecentEntriesBefore 保留同毫秒重复流片段的数量", () => {
  const sessionId = "s1";
  const timestamp = "2026-06-01T00:05:00.000Z";
  const repeatedMessage = (): ServerMessage => ({
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: "x",
      format: "jsonl",
      eventType: "item/commandExecution/outputDelta",
      jsonPayload: {
        turnId: "turn-repeated-output",
        itemId: "command-repeated-output",
        delta: "x",
      },
    },
  });
  const persistedEntries = Array.from(
    { length: 500 },
    () => entry(repeatedMessage()),
  );
  const store = new SessionHistoryStore({
    maxCachedEntries: 1_000,
    loadRecentSessionHistoryEntriesBefore: () => persistedEntries,
  });
  for (let index = 0; index < persistedEntries.length; index += 1) {
    store.append(sessionId, repeatedMessage());
  }

  const events = store.listRecentEntriesBefore(
    sessionId,
    500,
    "2026-06-01T00:06:00.000Z",
  );

  // Codex 命令输出可能在同一毫秒逐字符到达；相同字符不是重复快照。
  assert.equal(events.length, 500);
  assert.equal(
    events.map((item) => item.message.payload.chunk || "").join("").length,
    500,
  );
});

test("SessionHistoryStore 合并持久化与缓存后不会再次拆开时间戳边界", () => {
  const sessionId = "s1";
  const boundaryTimestamp = "2026-06-01T00:05:00.000Z";
  const persistedEntries = [
    ...Array.from({ length: 4 }, (_, index) =>
      entry(outputAt(sessionId, boundaryTimestamp, `boundary-${index}`)),
    ),
    entry(outputAt(sessionId, "2026-06-01T00:05:01.000Z", "persisted-newer")),
  ];
  const store = new SessionHistoryStore({
    loadRecentSessionHistoryEntriesBefore: () => persistedEntries,
  });
  store.append(
    sessionId,
    outputAt(sessionId, "2026-06-01T00:05:02.000Z", "cached-newer"),
  );

  const recent = store.listRecentEntriesBefore(
    sessionId,
    3,
    "2026-06-01T00:06:00.000Z",
  );

  assert.equal(recent.length, 6);
  assert.equal(
    recent.filter((item) => item.message.timestamp === boundaryTimestamp)
      .length,
    4,
  );
});

test("SessionHistoryStore.listRecentEntriesAfter 合并缓存并只保留游标之后事件", () => {
  const store = new SessionHistoryStore({
    loadRecentSessionHistoryEntriesAfter: (
      sessionId,
      maxEntries,
      afterTimestamp,
    ) => {
      assert.equal(maxEntries, 3);
      assert.equal(afterTimestamp, "2026-06-01T00:05:30.000Z");
      return [entry(output(sessionId, 6)), entry(output(sessionId, 7))];
    },
  });

  store.append("s1", output("s1", 4));
  store.append("s1", output("s1", 8));
  const events = store.listRecentEntriesAfter(
    "s1",
    3,
    "2026-06-01T00:05:30.000Z",
  );

  assert.deepEqual(
    events.map((item) => item.message.timestamp),
    [
      "2026-06-01T00:06:30.000Z",
      "2026-06-01T00:07:30.000Z",
      "2026-06-01T00:08:30.000Z",
    ],
  );
});

test("SessionHistoryStore 增量游标位于运行期缓存窗口时不再读取磁盘", () => {
  let persistedLoads = 0;
  const store = new SessionHistoryStore({
    loadRecentSessionHistoryEntriesAfter: () => {
      persistedLoads += 1;
      return [];
    },
  });
  store.append("s1", output("s1", 5));
  store.append("s1", output("s1", 6));
  store.append("s1", output("s1", 7));

  const events = store.listRecentEntriesAfter(
    "s1",
    10,
    "2026-06-01T00:05:30.000Z",
  );

  assert.equal(persistedLoads, 0);
  assert.deepEqual(
    events.map((item) => item.message.timestamp),
    ["2026-06-01T00:06:30.000Z", "2026-06-01T00:07:30.000Z"],
  );
});

test("SessionHistoryStore 限制每个会话的运行期缓存条数", () => {
  const store = new SessionHistoryStore({ maxCachedEntries: 2 });

  for (let index = 1; index <= 5; index += 1) {
    store.append("s1", output("s1", index));
  }

  assert.deepEqual(
    store
      .listRecentEntries("s1", 10)
      .map((item) => item.message.timestamp),
    ["2026-06-01T00:04:30.000Z", "2026-06-01T00:05:30.000Z"],
  );
});

test("SessionHistoryStore 按估算字节淘汰旧缓存并保留最新超大事件", () => {
  const store = new SessionHistoryStore({
    maxCachedEntries: 100,
    maxCachedBytes: 1_000,
  });
  store.append("s1", output("s1", 1));
  store.append("s1", {
    ...output("s1", 2),
    payload: {
      sessionId: "s1",
      stream: "stdout",
      chunk: "x".repeat(2_000),
      format: "text",
    },
  });

  const events = store.listRecentEntries("s1", 10);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.message.timestamp, "2026-06-01T00:02:30.000Z");
});

test("SessionHistoryStore.listRecentEntriesAfter 复合游标在缓存截断同毫秒组时仍会合并磁盘避免漏读", () => {
  const sameMs = "2026-06-01T00:05:00.500Z";
  const e1 = outputAt("s1", sameMs, "chunk-1");
  const e2 = outputAt("s1", sameMs, "chunk-2");
  const e3 = outputAt("s1", sameMs, "chunk-3");
  let persistedReads = 0;

  const store = new SessionHistoryStore({
    maxCachedEntries: 2,
    loadRecentSessionHistoryEntriesAfter: (_sessionId, _maxEntries, afterCursor) => {
      persistedReads += 1;
      assert.equal(afterCursor, `${sameMs}|1`);
      return [entry(e1), entry(e2)];
    },
  });
  // e1 已被内存淘汰，仅剩 e2、e3 在运行期缓存中
  store.append("s1", e1);
  store.append("s1", e2);
  store.append("s1", e3);

  const events = store.listRecentEntriesAfter("s1", 10, `${sameMs}|1`);
  assert.equal(persistedReads, 1);
  assert.deepEqual(
    events.map((item) => (item.message.payload as { chunk?: string }).chunk),
    ["chunk-2", "chunk-3"],
  );
});
