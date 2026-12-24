import test from "node:test";
import assert from "node:assert/strict";
import type { ServerMessage } from "./protocol.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type { SessionTokenUsageStoreSnapshot } from "./session-token-usage.js";
import { UsageLedgerStore, type UsageLedgerSnapshot } from "./usage-ledger.js";

function tokenEntry(sessionId: string, timestamp: string, totalTokens: number, lastTokens: number): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: "",
      format: "jsonl",
      eventType: "thread/tokenUsage/updated",
      jsonPayload: {
        tokenUsage: {
          total: {
            totalTokens,
          },
          last: {
            totalTokens: lastTokens,
          },
          modelContextWindow: 200000,
        },
      },
    },
  };
  return { message };
}

function detailedTokenEntry(
  sessionId: string,
  timestamp: string,
  total: { inputTokens: number; cachedInputTokens: number; outputTokens: number; totalTokens: number },
  last: { inputTokens: number; cachedInputTokens: number; outputTokens: number; totalTokens: number },
): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: "",
      format: "jsonl",
      eventType: "thread/tokenUsage/updated",
      jsonPayload: {
        tokenUsage: {
          total,
          last,
          modelContextWindow: 200000,
        },
      },
    },
  };
  return { message };
}

function deltaTokenEntry(
  sessionId: string,
  timestamp: string,
  last: { inputTokens: number; cachedInputTokens: number; outputTokens: number; totalTokens: number },
): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: "",
      format: "jsonl",
      eventType: "thread/tokenUsage/updated",
      jsonPayload: {
        tokenUsage: {
          mode: "delta",
          total: last,
          last,
          modelContextWindow: 200000,
        },
      },
    },
  };
  return { message };
}

test("UsageLedgerStore 会从历史事件重建累计和小时趋势", () => {
  const histories = new Map<string, SessionTimelineEntry[]>([
    [
      "session-a",
      [
        tokenEntry("session-a", "2026-05-22T01:10:00.000Z", 1200, 1200),
        tokenEntry("session-a", "2026-05-22T02:20:00.000Z", 4200, 3000),
      ],
    ],
    ["session-b", [tokenEntry("session-b", "2026-05-22T02:40:00.000Z", 800, 800)]],
  ]);

  const ledger = UsageLedgerStore.fromHistories(histories);
  const summary = ledger.summarize(new Date("2026-05-22T03:00:00.000Z"));

  assert.equal(summary.totalTokens, 5000);
  assert.equal(summary.sevenDayTokens, 5000);
  assert.equal(summary.todayTokens, 5000);
  assert.equal(summary.peakHourlyTokens, 3800);
  assert.equal(summary.points.at(-2)?.tokens, 3800);
});

test("UsageLedgerStore 小组件汇总使用原始 token，同时保留有效 token 账本", () => {
  const histories = new Map<string, SessionTimelineEntry[]>([
    [
      "session-a",
      [
        detailedTokenEntry(
          "session-a",
          "2026-05-22T02:20:00.000Z",
          { inputTokens: 10000, cachedInputTokens: 7000, outputTokens: 500, totalTokens: 10500 },
          { inputTokens: 9000, cachedInputTokens: 7000, outputTokens: 300, totalTokens: 9300 },
        ),
      ],
    ],
  ]);

  const ledger = UsageLedgerStore.fromHistories(histories);
  const summary = ledger.summarize(new Date("2026-05-22T03:00:00.000Z"));
  const snapshot = ledger.toSnapshot();
  const totalsOnly = ledger.toSnapshot(true);
  assert.deepEqual(totalsOnly.sessions, snapshot.sessions);
  assert.deepEqual(totalsOnly.hourlyBuckets, {});
  assert.deepEqual(totalsOnly.rawHourlyBuckets, {});
  assert.equal(totalsOnly.detailedHourlyBuckets, undefined);

  assert.equal(summary.totalTokens, 10500);
  assert.equal(summary.sevenDayTokens, 9300);
  assert.equal(summary.todayTokens, 9300);
  assert.equal(summary.points.at(-2)?.tokens, 9300);
  assert.equal(snapshot.sessions["session-a"]?.totalTokens, 3500);
  assert.equal(snapshot.sessions["session-a"]?.lastTokens, 2300);
  assert.equal(snapshot.sessions["session-a"]?.rawTotalTokens, 10500);
  assert.equal(snapshot.sessions["session-a"]?.rawLastTokens, 9300);
});

test("UsageLedgerStore 会保留事件文件已删除的历史会话用量", () => {
  const existing: UsageLedgerSnapshot = {
    version: 1,
    sessions: {
      deleted: {
        sessionId: "deleted",
        totalTokens: 9000,
        lastTokens: 500,
        updatedAt: "2026-05-21T22:30:00.000Z",
      },
    },
    hourlyBuckets: {
      "2026-05-21T22:00:00.000Z": 500,
    },
    updatedAt: "2026-05-21T22:30:00.000Z",
  };

  const ledger = UsageLedgerStore.fromHistories(new Map(), existing);
  const summary = ledger.summarize(new Date("2026-05-23T03:00:00.000Z"));

  assert.equal(summary.totalTokens, 0);
  assert.equal(summary.sevenDayTokens, 0);
  assert.equal(summary.todayTokens, 0);
});

test("UsageLedgerStore 可直接从持久化快照启动", () => {
  const snapshot: UsageLedgerSnapshot = {
    version: 2,
    sessions: {
      "session-a": {
        sessionId: "session-a",
        totalTokens: 1200,
        lastTokens: 300,
        rawTotalTokens: 5000,
        rawLastTokens: 700,
        updatedAt: "2026-06-09T08:30:00.000Z",
      },
    },
    hourlyBuckets: {
      "2026-06-09T08:00:00.000Z": 300,
    },
    rawHourlyBuckets: {
      "2026-06-09T08:00:00.000Z": 700,
    },
    updatedAt: "2026-06-09T08:30:00.000Z",
  };

  const ledger = new UsageLedgerStore(snapshot);
  const summary = ledger.summarize(new Date("2026-06-09T09:00:00.000Z"));

  assert.equal(summary.totalTokens, 5000);
  assert.equal(summary.todayTokens, 700);
  assert.equal(summary.sevenDayTokens, 700);
  assert.equal(summary.points.at(-2)?.tokens, 700);
});

test("UsageLedgerStore 会把 Claude Code 增量用量累加到既有快照", () => {
  const ledger = new UsageLedgerStore({
    version: 2,
    sessions: {
      "claude-session": {
        sessionId: "claude-session",
        totalTokens: 1000,
        lastTokens: 1000,
        rawTotalTokens: 1200,
        rawLastTokens: 1200,
        updatedAt: "2026-06-11T13:08:24.834Z",
      },
    },
    hourlyBuckets: {
      "2026-06-11T13:00:00.000Z": 1000,
    },
    rawHourlyBuckets: {
      "2026-06-11T13:00:00.000Z": 1200,
    },
    updatedAt: "2026-06-11T13:08:24.834Z",
  });

  assert.equal(
    ledger.recordTimelineEntry(
      deltaTokenEntry(
        "claude-session",
        "2026-06-12T15:24:34.674Z",
        { inputTokens: 37184, cachedInputTokens: 12000, outputTokens: 92, totalTokens: 37276 },
      ),
    ),
    true,
  );

  const snapshot = ledger.toSnapshot();
  const summary = ledger.summarize(new Date("2026-06-12T15:30:00.000Z"));

  assert.equal(snapshot.sessions["claude-session"]?.totalTokens, 26276);
  assert.equal(snapshot.sessions["claude-session"]?.lastTokens, 25276);
  assert.equal(snapshot.sessions["claude-session"]?.rawTotalTokens, 38476);
  assert.equal(snapshot.sessions["claude-session"]?.rawLastTokens, 37276);
  assert.equal(summary.totalTokens, 38476);
  assert.equal(summary.todayTokens, 37276);
  assert.equal(summary.points.at(-1)?.tokens, 37276);
});

test("UsageLedgerStore 会用会话快照补回损坏账本缺失的累计", () => {
  const ledger = new UsageLedgerStore({
    version: 3,
    sessions: {
      current: {
        sessionId: "current",
        totalTokens: 600,
        lastTokens: 100,
        rawTotalTokens: 1200,
        rawLastTokens: 200,
        updatedAt: "2026-08-30T15:00:00.000Z",
      },
      stale: {
        sessionId: "stale",
        totalTokens: 50,
        lastTokens: 10,
        rawTotalTokens: 100,
        rawLastTokens: 20,
        updatedAt: "2026-08-28T08:00:00.000Z",
      },
    },
    hourlyBuckets: { "2026-08-30T15:00:00.000Z": 100 },
    rawHourlyBuckets: { "2026-08-30T15:00:00.000Z": 200 },
  });
  const sessionUsage: SessionTokenUsageStoreSnapshot = {
    version: 1,
    sessions: {
      current: {
        totalTokens: 1000,
        totalInputTokens: 900,
        totalCachedInputTokens: 400,
        totalOutputTokens: 100,
        totalReasoningOutputTokens: 20,
        lastTokens: 300,
        lastInputTokens: 250,
        lastCachedInputTokens: 100,
        lastOutputTokens: 50,
        lastReasoningOutputTokens: 10,
        lastEventTokens: 300,
        modelContextWindow: 200000,
        updatedAt: "2026-08-30T14:00:00.000Z",
        isDeltaMode: false,
      },
      recovered: {
        totalTokens: 5000,
        totalInputTokens: 4500,
        totalCachedInputTokens: 3000,
        totalOutputTokens: 500,
        totalReasoningOutputTokens: 100,
        lastTokens: 800,
        lastInputTokens: 700,
        lastCachedInputTokens: 400,
        lastOutputTokens: 100,
        lastReasoningOutputTokens: 20,
        lastEventTokens: 800,
        modelContextWindow: 200000,
        updatedAt: "2026-08-29T09:00:00.000Z",
        isDeltaMode: false,
      },
      stale: {
        totalTokens: 900,
        totalInputTokens: 800,
        totalCachedInputTokens: 500,
        totalOutputTokens: 100,
        totalReasoningOutputTokens: 20,
        lastTokens: 200,
        lastInputTokens: 180,
        lastCachedInputTokens: 100,
        lastOutputTokens: 20,
        lastReasoningOutputTokens: 5,
        lastEventTokens: 200,
        modelContextWindow: 200000,
        updatedAt: "2026-08-29T10:00:00.000Z",
        isDeltaMode: false,
      },
    },
  };

  assert.equal(ledger.recoverFromSessionTokenUsage(sessionUsage), 2);

  const snapshot = ledger.toSnapshot();
  assert.equal(snapshot.sessions.current?.rawTotalTokens, 1200);
  assert.equal(snapshot.sessions.recovered?.rawTotalTokens, 5000);
  assert.equal(snapshot.sessions.recovered?.totalTokens, 2000);
  assert.equal(snapshot.sessions.recovered?.rawLastTokens, 800);
  assert.equal(snapshot.sessions.recovered?.lastTokens, 400);
  assert.equal(snapshot.sessions.stale?.rawTotalTokens, 900);
  assert.equal(snapshot.sessions.stale?.totalTokens, 400);
  assert.deepEqual(snapshot.rawHourlyBuckets, {
    "2026-08-30T15:00:00.000Z": 200,
  });
  assert.equal(
    ledger.summarize(new Date("2026-08-30T16:00:00.000Z")).totalTokens,
    7100,
  );
});

test("超过保留期的小时桶合并到本地自然日，近期小时桶保持不变", () => {
  const now = new Date();
  const oldDay = new Date(now);
  oldDay.setHours(0, 0, 0, 0);
  oldDay.setDate(oldDay.getDate() - 60);
  const oldHourA = new Date(oldDay);
  oldHourA.setHours(3);
  const oldHourB = new Date(oldDay);
  oldHourB.setHours(15);
  const recentHour = new Date(now);
  recentHour.setMinutes(0, 0, 0);
  const breakdown = (totalTokens: number) => ({
    totalTokens,
    inputTokens: totalTokens,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
  });
  const store = new UsageLedgerStore({
    version: 3,
    sessions: {},
    hourlyBuckets: {
      [oldHourA.toISOString()]: 10,
      [oldHourB.toISOString()]: 5,
      [recentHour.toISOString()]: 7,
    },
    rawHourlyBuckets: {
      [oldHourA.toISOString()]: 20,
      [oldHourB.toISOString()]: 8,
      [recentHour.toISOString()]: 9,
    },
    detailedHourlyBuckets: {
      [oldHourA.toISOString()]: { s1: breakdown(10) },
      [oldHourB.toISOString()]: { s1: breakdown(5), s2: breakdown(1) },
      [recentHour.toISOString()]: { s1: breakdown(7) },
    },
  });

  const snapshot = store.toSnapshot();
  const dayKey = oldDay.toISOString();
  assert.deepEqual(snapshot.hourlyBuckets, {
    [dayKey]: 15,
    [recentHour.toISOString()]: 7,
  });
  assert.deepEqual(snapshot.rawHourlyBuckets, {
    [dayKey]: 28,
    [recentHour.toISOString()]: 9,
  });
  assert.equal(snapshot.detailedHourlyBuckets?.[dayKey]?.s1?.totalTokens, 15);
  assert.equal(snapshot.detailedHourlyBuckets?.[dayKey]?.s2?.totalTokens, 1);
  assert.equal(snapshot.detailedHourlyBuckets?.[recentHour.toISOString()]?.s1?.totalTokens, 7);
});

test("UsageLedgerStore 在 delta 模式下优先使用 turnUsage 记账，不受 last 上下文快照影响", () => {
  const ledger = new UsageLedgerStore();
  ledger.recordTimelineEntry({
    message: {
      type: "session-output",
      sessionId: "s-agy-ledger",
      timestamp: "2026-11-30T01:00:00.000Z",
      payload: {
        sessionId: "s-agy-ledger",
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
            last: { totalTokens: 180_000, inputTokens: 180_000, cachedInputTokens: 0, outputTokens: 0 },
            modelContextWindow: 1_000_000,
          },
        },
      },
    },
  });
  const snap = ledger.toSnapshot();
  assert.equal(snap.sessions["s-agy-ledger"]?.rawTotalTokens, 3_000_000);
  assert.equal(snap.sessions["s-agy-ledger"]?.totalTokens, 500_000);
});

test("UsageLedgerStore 在 absolute 模式下发生 thread 重置时不覆盖历史累计", () => {
  const ledger = new UsageLedgerStore();
  ledger.recordTimelineEntry(tokenEntry("codex-reset", "2026-11-23T02:14:00.000Z", 10_000_000, 200_000));
  // 续聊重开 thread 后，上游上报的新 total 从 36_274 重新计数
  ledger.recordTimelineEntry(tokenEntry("codex-reset", "2026-11-23T03:10:00.000Z", 36_274, 36_274));
  ledger.recordTimelineEntry(tokenEntry("codex-reset", "2026-11-23T03:12:00.000Z", 80_000, 43_726));

  const snap = ledger.toSnapshot();
  assert.equal(snap.sessions["codex-reset"]?.rawTotalTokens, 10_080_000);
  assert.equal(snap.sessions["codex-reset"]?.totalTokens, 10_080_000);
  assert.equal(snap.sessions["codex-reset"]?.rawLastTokens, 43_726);
});

test("UsageLedgerStore.recordLightweightUsage 按通道与模型聚合记账并持久保留元数据", () => {
  const ledger = new UsageLedgerStore();
  assert.equal(
    ledger.recordLightweightUsage({
      channel: "botgroup-router",
      providerId: "prov-ds",
      providerName: "DeepSeek",
      providerType: "openai-compatible",
      model: "deepseek-v4-1-flash-1017",
      usage: { inputTokens: 800, cachedInputTokens: 300, outputTokens: 50, totalTokens: 850 },
      timestamp: "2026-12-04T06:15:00.000Z",
    }),
    true,
  );
  assert.equal(
    ledger.recordLightweightUsage({
      channel: "botgroup-router",
      providerId: "prov-ds",
      providerName: "DeepSeek",
      providerType: "openai-compatible",
      model: "deepseek-v4-1-flash-1017",
      usage: { inputTokens: 400, cachedInputTokens: 100, outputTokens: 30, totalTokens: 430 },
      timestamp: "2026-12-04T06:20:00.000Z",
    }),
    true,
  );
  assert.equal(
    ledger.recordLightweightUsage({
      channel: "memory-distill",
      providerId: "prov-ds",
      providerName: "DeepSeek",
      providerType: "openai-compatible",
      model: "deepseek-v4-1-flash-1017",
      usage: { inputTokens: 1_000, cachedInputTokens: 0, outputTokens: 150, totalTokens: 1_150 },
      timestamp: "2026-12-04T06:25:00.000Z",
    }),
    true,
  );

  const reloaded = new UsageLedgerStore(ledger.toSnapshot());
  const summary = reloaded.summarize(new Date("2026-12-04T06:30:00.000Z"));
  assert.equal(summary.todayTokens, 2_430);
  assert.equal(summary.sevenDayTokens, 2_430);
  assert.equal(summary.totalTokens, 2_430);

  const routerEntry = reloaded.toSnapshot().sessions["lw:botgroup-router:prov-ds:deepseek-v4-1-flash-1017"];
  assert.equal(routerEntry?.rawTotalTokens, 1_280);
  // effective = (800 - 300 + 50) + (400 - 100 + 30) = 550 + 330 = 880
  assert.equal(routerEntry?.totalTokens, 880);
  assert.equal(routerEntry?.meta?.kind, "lightweight");
  assert.equal(routerEntry?.meta?.model, "deepseek-v4-1-flash-1017");
  assert.equal(routerEntry?.meta?.providerDisplayName, "DeepSeek");

  // 无状态 HTTP 轻量调用不应写入 hourlyCacheBuckets，以免污染缓存命中率统计
  assert.equal(reloaded.toSnapshot().hourlyCacheBuckets, undefined);

  // 常规会话写入才累计 hourlyCacheBuckets，并校验持久化、sessionsOnly 过滤与过期压缩
  const regularLedger = new UsageLedgerStore(reloaded.toSnapshot());
  regularLedger.recordTimelineEntry(
    detailedTokenEntry(
      "session-cache-1",
      "2026-12-04T06:15:00.000Z",
      { inputTokens: 1_200, cachedInputTokens: 900, outputTokens: 100, totalTokens: 1_300 },
      { inputTokens: 1_200, cachedInputTokens: 900, outputTokens: 100, totalTokens: 1_300 },
    ),
  );
  regularLedger.recordTimelineEntry(
    detailedTokenEntry(
      "session-cache-1",
      "2026-12-04T06:28:00.000Z",
      { inputTokens: 2_200, cachedInputTokens: 1_800, outputTokens: 200, totalTokens: 2_400 },
      { inputTokens: 1_000, cachedInputTokens: 900, outputTokens: 100, totalTokens: 1_100 },
    ),
  );
  const reloadedRegular = new UsageLedgerStore(regularLedger.toSnapshot());
  const cacheSnapshot = reloadedRegular.toSnapshot();
  assert.deepEqual(cacheSnapshot.hourlyCacheBuckets?.["2026-12-04T06:00:00.000Z"], {
    inputTokens: 2_200,
    cachedInputTokens: 1_800,
  });
  assert.equal(reloadedRegular.toSnapshot(true).hourlyCacheBuckets, undefined);

  // 追加一条超过 40 天后的最新常规记录触发 compactOldBuckets，过期 hourlyCacheBuckets 合并至自然日零点
  const laterLedger = new UsageLedgerStore(cacheSnapshot);
  laterLedger.recordTimelineEntry(
    detailedTokenEntry(
      "session-cache-2",
      "2027-02-01T10:15:00.000Z",
      { inputTokens: 500, cachedInputTokens: 450, outputTokens: 20, totalTokens: 520 },
      { inputTokens: 500, cachedInputTokens: 450, outputTokens: 20, totalTokens: 520 },
    ),
  );
  const compactedSnap = laterLedger.toSnapshot();
  assert.equal(compactedSnap.hourlyCacheBuckets?.["2026-12-04T06:00:00.000Z"], undefined);
  const expectedDayKey = new Date(new Date("2026-12-04T06:00:00.000Z").setHours(0, 0, 0, 0)).toISOString();
  assert.deepEqual(compactedSnap.hourlyCacheBuckets?.[expectedDayKey], {
    inputTokens: 2_200,
    cachedInputTokens: 1_800,
  });
  assert.deepEqual(compactedSnap.hourlyCacheBuckets?.["2027-02-01T10:00:00.000Z"], {
    inputTokens: 500,
    cachedInputTokens: 450,
  });
});
