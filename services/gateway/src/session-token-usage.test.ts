import test from "node:test";
import assert from "node:assert/strict";
import type { ServerMessage } from "./protocol.js";
import type { SessionTimelineEntry } from "./session-history.js";
import {
  buildSessionTokenUsageSnapshot,
  SessionTokenUsageStore,
} from "./session-token-usage.js";

function entry(message: ServerMessage): SessionTimelineEntry {
  return { message };
}

function tokenMessage(input: {
  sessionId?: string;
  timestamp: string;
  turnId: string;
  total: Record<string, number | string>;
  last: Record<string, number | string>;
  mode?: string;
  turnUsage?: Record<string, number>;
  turnSpeed?: Record<string, number>;
}): ServerMessage {
  return {
    type: "session-output",
    sessionId: input.sessionId ?? "session-1",
    timestamp: input.timestamp,
    payload: {
      sessionId: input.sessionId ?? "session-1",
      stream: "event",
      chunk: "",
      format: "jsonl",
      eventType: "thread/tokenUsage/updated",
      jsonPayload: {
        threadId: "thread-1",
        turnId: input.turnId,
        tokenUsage: {
          ...(input.mode ? { mode: input.mode } : {}),
          total: input.total,
          last: input.last,
          ...(input.turnUsage ? { turnUsage: input.turnUsage } : {}),
          ...(input.turnSpeed ? { turnSpeed: input.turnSpeed } : {}),
          modelContextWindow: 200000,
        },
      },
    },
  };
}

test("buildSessionTokenUsageSnapshot 在 Gateway 侧计算 Codex 本轮 total 差值", () => {
  const snapshot = buildSessionTokenUsageSnapshot([
    entry(
      tokenMessage({
        timestamp: "2026-06-12T10:00:00.000Z",
        turnId: "turn-a",
        total: { totalTokens: 1000, inputTokens: 800, outputTokens: 200 },
        last: { totalTokens: 1000, inputTokens: 800, outputTokens: 200 },
      }),
    ),
    entry(
      tokenMessage({
        timestamp: "2026-06-12T10:10:00.000Z",
        turnId: "turn-b",
        total: { totalTokens: 1600, inputTokens: 1300, outputTokens: 300 },
        last: { totalTokens: 200, inputTokens: 150, outputTokens: 50 },
      }),
    ),
    entry(
      tokenMessage({
        timestamp: "2026-06-12T10:11:00.000Z",
        turnId: "turn-b",
        total: { totalTokens: 1900, inputTokens: 1550, outputTokens: 350 },
        last: { totalTokens: 300, inputTokens: 250, outputTokens: 50 },
      }),
    ),
  ]);

  assert.equal(snapshot?.turnId, "turn-b");
  assert.equal(snapshot?.totalTokens, 1900);
  assert.equal(snapshot?.lastTokens, 900);
  assert.equal(snapshot?.lastEventTokens, 300);
  assert.equal(snapshot?.lastInputTokens, 750);
  assert.equal(snapshot?.lastOutputTokens, 150);
});

test("Claude 整轮计账保留，当前上下文和压缩事件只替换占用", () => {
  const store = new SessionTokenUsageStore();
  store.recordTimelineEntry(entry(tokenMessage({ timestamp: "2026-10-29T02:27:32Z", turnId: "turn-1", mode: "delta",
    total: { totalTokens: 3_612_579 }, turnUsage: { totalTokens: 3_612_579 }, last: { totalTokens: 458_344 } })));
  assert.equal(store.getSession("session-1")?.lastTokens, 3_612_579);
  assert.equal(store.getSession("session-1")?.lastEventTokens, 458_344);
  const context: ServerMessage = { type: "session-output", sessionId: "session-1", timestamp: "2026-10-29T02:39:30Z",
    payload: { sessionId: "session-1", stream: "event", chunk: "", eventType: "thread/contextUsage/updated",
      jsonPayload: { turnId: "turn-2", contextUsage: { usedTokens: 18_219, modelContextWindow: 1_000_000 } } } };
  store.recordTimelineEntry(entry(context));
  const snapshot = store.getSession("session-1");
  assert.equal(snapshot?.lastEventTokens, 18_219);
  assert.equal(snapshot?.modelContextWindow, 1_000_000);
  assert.equal(snapshot?.totalTokens, 3_612_579);
  assert.equal(snapshot?.lastTokens, 3_612_579);
  assert.equal(snapshot?.turnId, "turn-1");
  assert.equal(snapshot?.isDeltaMode, true);
  const restored = new SessionTokenUsageStore(store.toSnapshot());
  assert.equal(restored.clearLegacyClaudeContext([{ id: "session-1", provider: "claude-code" }]), 0);
});

test("升级时只清除旧 Claude 百分比，保留累计与其他 Provider", () => {
  const store = new SessionTokenUsageStore();
  for (const sessionId of ["claude", "codex"]) store.recordTimelineEntry(entry(tokenMessage({ sessionId,
    timestamp: "2026-10-29T02:27:32Z", turnId: "turn-1", mode: "delta",
    total: { totalTokens: 3_612_579 }, last: { totalTokens: 3_612_579 } })));
  assert.equal(store.clearLegacyClaudeContext([{ id: "claude", provider: "claude-code" }, { id: "codex", provider: "codex" }]), 1);
  assert.equal(store.getSession("claude")?.lastEventTokens, 0);
  assert.equal(store.getSession("claude")?.totalTokens, 3_612_579);
  assert.equal(store.getSession("codex")?.lastEventTokens, 3_612_579);
});

test("buildSessionTokenUsageSnapshot 在 Gateway 侧累加 Claude Code delta 事件", () => {
  const snapshot = buildSessionTokenUsageSnapshot([
    entry(
      tokenMessage({
        timestamp: "2026-06-12T10:00:00.000Z",
        turnId: "turn-a",
        mode: "delta",
        total: {
          totalTokens: 26919,
          inputTokens: 26909,
          cachedInputTokens: 10000,
          outputTokens: 10,
        },
        last: {
          totalTokens: 26919,
          inputTokens: 26909,
          cachedInputTokens: 10000,
          outputTokens: 10,
        },
      }),
    ),
    entry(
      tokenMessage({
        timestamp: "2026-06-12T10:10:00.000Z",
        turnId: "turn-b",
        mode: "delta",
        total: {
          totalTokens: 37276,
          inputTokens: 37184,
          cachedInputTokens: 12000,
          outputTokens: 92,
        },
        last: {
          totalTokens: 37276,
          inputTokens: 37184,
          cachedInputTokens: 12000,
          outputTokens: 92,
        },
      }),
    ),
  ]);

  assert.equal(snapshot?.isDeltaMode, true);
  assert.equal(snapshot?.turnId, "turn-b");
  assert.equal(snapshot?.totalTokens, 64195);
  assert.equal(snapshot?.totalInputTokens, 64093);
  assert.equal(snapshot?.totalCachedInputTokens, 22000);
  assert.equal(snapshot?.lastTokens, 37276);
  assert.equal(snapshot?.lastEventTokens, 37276);
});

test("buildSessionTokenUsageSnapshot 累加 DeepSeek Harness 标准 delta 用量", () => {
  const snapshot = buildSessionTokenUsageSnapshot([
    entry(
      tokenMessage({
        sessionId: "session-dsh",
        timestamp: "2026-09-11T10:00:00.000Z",
        turnId: "turn-dsh",
        mode: "delta",
        total: {
          totalTokens: 18_607,
          inputTokens: 18_076,
          cachedInputTokens: 16_896,
          outputTokens: 531,
          reasoningOutputTokens: 0,
        },
        last: {
          totalTokens: 18_607,
          inputTokens: 18_076,
          cachedInputTokens: 16_896,
          outputTokens: 531,
          reasoningOutputTokens: 0,
        },
      }),
    ),
  ]);

  assert.equal(snapshot?.isDeltaMode, true);
  assert.equal(snapshot?.totalTokens, 18_607);
  assert.equal(snapshot?.totalInputTokens, 18_076);
  assert.equal(snapshot?.totalCachedInputTokens, 16_896);
  assert.equal(snapshot?.totalOutputTokens, 531);
  assert.equal(snapshot?.modelContextWindow, 200_000);
});

test("SessionTokenUsageStore 会持久化并按 sessionId 恢复快照", () => {
  const store = new SessionTokenUsageStore();
  assert.equal(
    store.recordTimelineEntry(
      entry(
        tokenMessage({
          sessionId: "session-a",
          timestamp: "2026-06-12T10:00:00.000Z",
          turnId: "turn-a",
          total: { totalTokens: 1000, inputTokens: 800, outputTokens: 200 },
          last: { totalTokens: 1000, inputTokens: 800, outputTokens: 200 },
        }),
      ),
    ),
    true,
  );

  const restored = new SessionTokenUsageStore(store.toSnapshot());

  assert.equal(restored.getSession("session-a")?.totalTokens, 1000);
  assert.equal(restored.getSession("session-a")?.lastTokens, 1000);
  assert.equal(restored.getSession("missing"), undefined);
});

test("旧版 ACP 历史事件把 3M 整轮累计复制给 last 时，回放与升级只清不可靠上下文并保留累计消耗", () => {
  const snapshot = buildSessionTokenUsageSnapshot([
    entry({
      type: "session-output",
      sessionId: "s-agy",
      timestamp: "2026-11-30T01:00:00.000Z",
      payload: {
        sessionId: "s-agy",
        stream: "stdout",
        chunk: "",
        eventType: "thread/contextUsage/updated",
        jsonPayload: {
          sourceProvider: "antigravity",
          turnId: "turn-1",
          contextUsage: { usedTokens: 180_000, modelContextWindow: 1_000_000 },
        },
      },
    }),
    entry({
      type: "session-output",
      sessionId: "s-agy",
      timestamp: "2026-11-30T01:01:00.000Z",
      payload: {
        sessionId: "s-agy",
        stream: "stdout",
        chunk: "",
        eventType: "thread/tokenUsage/updated",
        jsonPayload: {
          sourceProvider: "antigravity",
          turnId: "turn-1",
          tokenUsage: {
            mode: "delta",
            total: { totalTokens: 3_000_000, inputTokens: 2_950_000, cachedInputTokens: 2_500_000, outputTokens: 50_000 },
            turnUsage: { totalTokens: 3_000_000, inputTokens: 2_950_000, cachedInputTokens: 2_500_000, outputTokens: 50_000 },
            last: { totalTokens: 3_000_000, inputTokens: 2_950_000, cachedInputTokens: 2_500_000, outputTokens: 50_000 },
            modelContextWindow: 1_000_000,
          },
        },
      },
    }),
  ]);
  assert.equal(snapshot?.lastEventTokens, 180_000);
  assert.equal(snapshot?.modelContextWindow, 1_000_000);
  assert.equal(snapshot?.lastTokens, 3_000_000);
  assert.equal(snapshot?.totalTokens, 3_000_000);

  const legacyStore = new SessionTokenUsageStore({
    version: 1,
    sessions: {
      "s-agy": {
        totalTokens: 3_000_000,
        totalInputTokens: 2_950_000,
        totalCachedInputTokens: 2_500_000,
        totalOutputTokens: 50_000,
        totalReasoningOutputTokens: 0,
        lastTokens: 3_000_000,
        lastInputTokens: 2_950_000,
        lastCachedInputTokens: 2_500_000,
        lastOutputTokens: 50_000,
        lastReasoningOutputTokens: 0,
        lastEventTokens: 3_000_000,
        modelContextWindow: 1_000_000,
        updatedAt: "2026-11-30T01:01:00.000Z",
        isDeltaMode: true,
        contextUsageVersion: 1,
      },
    },
  });
  assert.equal(legacyStore.clearLegacyAcpContext([{ id: "s-agy", provider: "antigravity" }]), 1);
  assert.equal(legacyStore.clearLegacyAcpContext([{ id: "s-agy", provider: "antigravity" }]), 0);
  assert.equal(legacyStore.getSession("s-agy")?.lastEventTokens, 0);
  assert.equal(legacyStore.getSession("s-agy")?.totalTokens, 3_000_000);
});

test("buildSessionTokenUsageSnapshot 在 absolute 模式 thread 重置后单调累加并更新上下文占用", () => {
  const snapshot = buildSessionTokenUsageSnapshot([
    entry(
      tokenMessage({
        timestamp: "2026-11-23T02:14:00.000Z",
        turnId: "turn-1",
        total: { totalTokens: 1_000_000, inputTokens: 900_000, cachedInputTokens: 700_000, outputTokens: 100_000 },
        last: { totalTokens: 150_000, inputTokens: 140_000, cachedInputTokens: 100_000, outputTokens: 10_000 },
      }),
    ),
    entry(
      tokenMessage({
        timestamp: "2026-11-23T03:00:00.000Z",
        turnId: "turn-2",
        total: { totalTokens: 40_000, inputTokens: 35_000, cachedInputTokens: 10_000, outputTokens: 5_000 },
        last: { totalTokens: 40_000, inputTokens: 35_000, cachedInputTokens: 10_000, outputTokens: 5_000 },
      }),
    ),
  ]);

  assert.equal(snapshot?.totalTokens, 1_040_000);
  assert.equal(snapshot?.totalInputTokens, 935_000);
  assert.equal(snapshot?.totalCachedInputTokens, 710_000);
  assert.equal(snapshot?.totalOutputTokens, 105_000);
  assert.equal(snapshot?.lastTokens, 40_000);
  assert.equal(snapshot?.lastEventTokens, 40_000);
});

test("SessionTokenUsageStore 持久化并在重启恢复后保留最近一轮 lastTurnSpeedTps", () => {
  const store = new SessionTokenUsageStore();
  store.recordTimelineEntry(
    entry(
      tokenMessage({
        sessionId: "s-tps",
        timestamp: "2026-12-09T05:00:00.000Z",
        turnId: "turn-1",
        total: { totalTokens: 500, inputTokens: 300, outputTokens: 200 },
        last: { totalTokens: 500, inputTokens: 300, outputTokens: 200 },
        turnSpeed: { tokensPerSecond: 42.36 },
      }),
    ),
  );
  assert.equal(store.getSession("s-tps")?.lastTurnSpeedTps, 42.4);

  // 后续 contextOnly 更新或未带 turnSpeed 的中间事件不丢失已记录的 lastTurnSpeedTps
  store.recordTimelineEntry(
    entry({
      type: "session-output",
      sessionId: "s-tps",
      timestamp: "2026-12-09T05:00:05.000Z",
      payload: {
        sessionId: "s-tps",
        stream: "event",
        chunk: "",
        format: "jsonl",
        eventType: "thread/contextUsage/updated",
        jsonPayload: { contextUsage: { usedTokens: 480, modelContextWindow: 200000 } },
      },
    }),
  );
  assert.equal(store.getSession("s-tps")?.lastTurnSpeedTps, 42.4);

  // 新一轮产生更新速率时覆盖旧值
  store.recordTimelineEntry(
    entry(
      tokenMessage({
        sessionId: "s-tps",
        timestamp: "2026-12-09T05:01:00.000Z",
        turnId: "turn-2",
        total: { totalTokens: 900, inputTokens: 500, outputTokens: 400 },
        last: { totalTokens: 400, inputTokens: 200, outputTokens: 200 },
        turnSpeed: { tokensPerSecond: 61.82 },
      }),
    ),
  );
  assert.equal(store.getSession("s-tps")?.lastTurnSpeedTps, 61.8);

  // 从磁盘快照重启恢复，正确保留正值并过滤非法值
  const persisted = store.toSnapshot();
  persisted.sessions["s-invalid"] = {
    ...persisted.sessions["s-tps"]!,
    lastTurnSpeedTps: -5,
  };
  const restored = new SessionTokenUsageStore(persisted);
  assert.equal(restored.getSession("s-tps")?.lastTurnSpeedTps, 61.8);
  assert.equal(restored.getSession("s-invalid")?.lastTurnSpeedTps, undefined);
});
