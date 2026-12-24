import { createGatewayConsoleDashboard } from "./bootstrap/gateway-console-dashboard.js";
import { parseConsoleUsagePeriod } from "./routes/gateway-http-utils.js";
import assert from "node:assert/strict";
import test from "node:test";
import { buildConsoleUsageAnalytics } from "./console-usage-analytics.js";
import { buildAppUsageSummary } from "./app-usage-summary.js";
import { parseModelsDevApiPayload } from "./model-pricing-catalog.js";
import type { RemoteSession } from "./session.js";
import type { SessionTokenUsageStoreSnapshot } from "./session-token-usage.js";
import type { UsageLedgerSnapshot } from "./usage-ledger.js";
import type { UsageHistorySupplementSnapshot } from "./usage-history-supplement.js";

function session(input: Partial<RemoteSession> & Pick<RemoteSession, "id" | "title" | "workspacePath">): RemoteSession {
  return {
    id: input.id,
    title: input.title,
    workspacePath: input.workspacePath,
    status: input.status ?? "completed",
    command: "codex",
    args: [],
    prompt: input.title,
    provider: input.provider ?? "codex",
    modelLabel: input.modelLabel,
    createdAt: "2026-06-29T00:00:00.000Z",
    lastUpdatedAt: "2026-06-30T09:00:00.000Z",
    ...input,
  };
}

const sessions = [
  session({
    id: "s1",
    title: "新增 Console 用量页",
    workspacePath: "/data/remote_vibecoding_app",
    provider: "codex",
    modelLabel: "gpt-5.5",
  }),
  session({
    id: "s2",
    title: "修复 Gateway 部署",
    workspacePath: "/data/gateway_ops",
    provider: "claude-code",
    modelLabel: "claude-sonnet",
  }),
];

const usageLedgerSnapshot: UsageLedgerSnapshot = {
  version: 2,
  sessions: {
    s1: {
      sessionId: "s1",
      totalTokens: 7_000,
      lastTokens: 700,
      rawTotalTokens: 10_000,
      rawLastTokens: 1_000,
      updatedAt: "2026-06-30T09:00:00.000Z",
    },
    s2: {
      sessionId: "s2",
      totalTokens: 6_500,
      lastTokens: 650,
      rawTotalTokens: 7_500,
      rawLastTokens: 750,
      updatedAt: "2026-06-29T09:00:00.000Z",
    },
  },
  hourlyBuckets: {
    "2026-06-20T08:00:00.000Z": 500,
    "2026-06-29T08:00:00.000Z": 800,
    "2026-06-30T08:00:00.000Z": 1_600,
  },
  rawHourlyBuckets: {
    "2026-06-20T08:00:00.000Z": 900,
    "2026-06-29T08:00:00.000Z": 1_000,
    "2026-06-30T08:00:00.000Z": 2_000,
  },
  updatedAt: "2026-06-30T09:00:00.000Z",
};

const tokenUsageSnapshot: SessionTokenUsageStoreSnapshot = {
  version: 1,
  sessions: {
    s1: {
      totalTokens: 10_000,
      totalInputTokens: 8_000,
      totalCachedInputTokens: 3_000,
      totalOutputTokens: 2_000,
      totalReasoningOutputTokens: 500,
      lastTokens: 1_000,
      lastInputTokens: 700,
      lastCachedInputTokens: 200,
      lastOutputTokens: 300,
      lastReasoningOutputTokens: 50,
      lastEventTokens: 1_000,
      modelContextWindow: 20_000,
      updatedAt: "2026-06-30T09:00:00.000Z",
      isDeltaMode: false,
    },
    s2: {
      totalTokens: 7_500,
      totalInputTokens: 6_000,
      totalCachedInputTokens: 1_000,
      totalOutputTokens: 1_500,
      totalReasoningOutputTokens: 200,
      lastTokens: 750,
      lastInputTokens: 500,
      lastCachedInputTokens: 100,
      lastOutputTokens: 250,
      lastReasoningOutputTokens: 20,
      lastEventTokens: 750,
      modelContextWindow: 10_000,
      updatedAt: "2026-06-29T09:00:00.000Z",
      isDeltaMode: true,
    },
  },
  updatedAt: "2026-06-30T09:00:00.000Z",
};

test("buildConsoleUsageAnalytics 聚合 token 明细和缓存命中率", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot,
    tokenUsageSnapshot,
  });

  assert.equal(analytics.period, "7d");
  assert.equal(analytics.tokenBreakdown.rawTotalTokens, 17_500);
  assert.equal(analytics.tokenBreakdown.effectiveTotalTokens, 13_500);
  assert.equal(analytics.tokenBreakdown.inputTokens, 14_000);
  assert.equal(analytics.tokenBreakdown.cachedInputTokens, 4_000);
  assert.equal(analytics.tokenBreakdown.outputTokens, 3_500);
  assert.equal(analytics.tokenBreakdown.reasoningOutputTokens, 700);
  assert.equal(analytics.tokenBreakdown.cacheHitRate, 28.6);
  assert.equal(analytics.estimatedCost.estimated, true);
  assert.equal(analytics.estimatedCost.amount, 0);
});

test("精简用量保留所有图表和缓存命中率，不含费用、压力或排行", () => {
  const input = { now: new Date("2026-06-30T10:00:00Z"), sessions, usageLedgerSnapshot, tokenUsageSnapshot };
  const { rankings, contextPressure, estimatedCost, ...view } = buildConsoleUsageAnalytics(input);
  assert.ok(rankings.sessions.length && contextPressure.length && estimatedCost.estimated);
  assert.deepEqual(buildConsoleUsageAnalytics(input, true), view);
});

test("buildConsoleUsageAnalytics 区分生命周期累计与当前会话累计（含隐藏会话）", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions: [
      sessions[0]!,
      { ...sessions[1]!, hiddenAt: "2026-06-30T09:30:00.000Z" },
    ],
    usageLedgerSnapshot: {
      ...usageLedgerSnapshot,
      sessions: {
        ...usageLedgerSnapshot.sessions,
        archived: {
          sessionId: "archived",
          totalTokens: 4_000,
          lastTokens: 400,
          rawTotalTokens: 5_000,
          rawLastTokens: 500,
          updatedAt: "2026-06-28T09:00:00.000Z",
        },
      },
    },
    tokenUsageSnapshot,
  });

  assert.equal(analytics.lifetimeRawTotalTokens, 22_500);
  // 隐藏会话（如小助手/群协作/归档会话）不再被排除，统计口径包含全部现有会话。
  assert.equal(analytics.tokenBreakdown.rawTotalTokens, 17_500);
});

test("buildConsoleUsageAnalytics 生成时间窗口趋势和排行", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot,
    tokenUsageSnapshot,
  });

  assert.equal(analytics.trend.length, 7);
  assert.equal(analytics.trend.at(-1)?.label, "6/30");
  assert.equal(analytics.trend.at(-1)?.rawTokens, 2_000);
  assert.equal(analytics.trend.at(-2)?.rawTokens, 1_000);
  assert.equal(analytics.rankings.sessions[0]?.id, "s1");
  assert.equal(analytics.rankings.sessions[0]?.rawTokens, 10_000);
  assert.equal(analytics.rankings.workspaces[0]?.label, "remote_vibecoding_app");
  assert.equal(analytics.rankings.providers[0]?.label, "Codex");
  assert.equal(analytics.rankings.models[0]?.label, "gpt-5.5");
});

test("buildConsoleUsageAnalytics 按最新单轮上下文计算上下文压力，不被多轮累计撑爆", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot,
    tokenUsageSnapshot: {
      version: 1,
      sessions: {
        s1: {
          ...tokenUsageSnapshot.sessions.s1!,
          totalTokens: 500_000,
          lastEventTokens: 10_000,
          modelContextWindow: 20_000,
        },
        s2: {
          ...tokenUsageSnapshot.sessions.s2!,
          totalTokens: 300_000,
          lastEventTokens: 7_500,
          modelContextWindow: 10_000,
        },
      },
      updatedAt: "2026-06-30T09:00:00.000Z",
    },
  });

  assert.equal(analytics.contextPressure[0]?.sessionId, "s2");
  assert.equal(analytics.contextPressure[0]?.totalTokens, 7_500);
  assert.equal(analytics.contextPressure[0]?.usedPercent, 75);
  assert.equal(analytics.contextPressure[0]?.tone, "attention");
  assert.equal(analytics.contextPressure[1]?.sessionId, "s1");
  assert.equal(analytics.contextPressure[1]?.totalTokens, 10_000);
  assert.equal(analytics.contextPressure[1]?.usedPercent, 50);
});

test("buildConsoleUsageAnalytics 生成最多 366 天的本地活跃日历", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot: {
      ...usageLedgerSnapshot,
      version: 3,
      detailedHourlyBuckets: {
        "2026-06-29T08:00:00.000Z": {
          s2: {
            totalTokens: 1_000,
            inputTokens: 800,
            cachedInputTokens: 200,
            outputTokens: 200,
            reasoningOutputTokens: 0,
          },
        },
        "2026-06-30T08:00:00.000Z": {
          s1: {
            totalTokens: 2_000,
            inputTokens: 1_600,
            cachedInputTokens: 400,
            outputTokens: 400,
            reasoningOutputTokens: 0,
          },
        },
      },
    },
    tokenUsageSnapshot,
  });

  assert.equal(analytics.dailyActivity.length, 366);
  assert.equal(analytics.dailyActivity.at(-1)?.date, "2026-06-30");
  assert.deepEqual(analytics.dailyActivity.slice(-2), [
    {
      date: "2026-06-29",
      rawTokens: 1_000,
      effectiveTokens: 800,
      sessionCount: 1,
    },
    {
      date: "2026-06-30",
      rawTokens: 2_000,
      effectiveTokens: 1_600,
      sessionCount: 1,
    },
  ]);
});

test("buildConsoleUsageAnalytics Provider 构成按原始 Token 计算占比和排序", () => {
  const configuredSessions = [
    { ...sessions[0]!, providerConfigId: "codex-official", providerDisplayName: "Official Codex" },
    { ...sessions[1]!, providerConfigId: "claude-main", providerDisplayName: "Claude Code Main" },
  ];
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions: configuredSessions,
    usageLedgerSnapshot: {
      ...usageLedgerSnapshot,
      version: 3,
      detailedHourlyBuckets: {
        "2026-06-29T08:00:00.000Z": {
          s2: {
            totalTokens: 1_000,
            inputTokens: 900,
            cachedInputTokens: 0,
            outputTokens: 100,
            reasoningOutputTokens: 0,
          },
        },
        "2026-06-30T08:00:00.000Z": {
          s1: {
            totalTokens: 3_000,
            inputTokens: 2_800,
            cachedInputTokens: 2_700,
            outputTokens: 200,
            reasoningOutputTokens: 0,
          },
        },
      },
    },
    tokenUsageSnapshot,
  });

  assert.deepEqual(analytics.providerBreakdown, [
    {
      id: "codex-official",
      label: "Official Codex",
      sessionCount: 1,
      rawTokens: 3_000,
      effectiveTokens: 300,
      sharePercent: 75,
    },
    {
      id: "claude-main",
      label: "Claude Code Main",
      sessionCount: 1,
      rawTokens: 1_000,
      effectiveTokens: 1_000,
      sharePercent: 25,
    },
  ]);
});

test("buildConsoleUsageAnalytics 每日用量保留隐藏和历史会话", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-01-02T12:00:00.000Z"),
    period: "7d",
    sessions: [
      { ...sessions[0]!, lastUpdatedAt: "2026-01-01T12:00:00.000Z" },
      { ...sessions[1]!, hiddenAt: "2026-01-02T12:00:00.000Z" },
    ],
    usageLedgerSnapshot: {
      version: 3,
      sessions: {},
      hourlyBuckets: {},
      rawHourlyBuckets: {},
      detailedHourlyBuckets: {
        "2026-01-01T12:00:00.000Z": {
          s1: {
            totalTokens: 900,
            inputTokens: 700,
            cachedInputTokens: 200,
            outputTokens: 200,
            reasoningOutputTokens: 0,
          },
          s2: {
            totalTokens: 8_000,
            inputTokens: 7_000,
            cachedInputTokens: 1_000,
            outputTokens: 1_000,
            reasoningOutputTokens: 0,
          },
          historical: {
            totalTokens: 600,
            inputTokens: 500,
            cachedInputTokens: 100,
            outputTokens: 100,
            reasoningOutputTokens: 0,
          },
        },
      },
    },
  });

  const newYearDay = analytics.dailyActivity.find((item) => item.date === "2026-01-01");
  assert.deepEqual(newYearDay, {
    date: "2026-01-01",
    rawTokens: 9_500,
    effectiveTokens: 8_200,
    sessionCount: 3,
  });
  // Provider 构成与来源分布统一保留隐藏会话与已删除历史会话，和日历/趋势口径一致。
  assert.equal(analytics.providerBreakdown.length, 3);
  assert.equal(
    analytics.providerBreakdown.reduce((sum, item) => sum + item.rawTokens, 0),
    9_500,
  );
  assert.equal(analytics.sourceBreakdown.reduce((sum, item) => sum + item.rawTokens, 0), 9_500);
});

test("buildConsoleUsageAnalytics 空数据保持固定日历且不伪造 Provider", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-09-21T12:00:00+08:00"),
    period: "30d",
    sessions: [],
    usageLedgerSnapshot: {
      version: 3,
      sessions: {},
      hourlyBuckets: {},
      rawHourlyBuckets: {},
      detailedHourlyBuckets: {},
    },
  });

  assert.equal(analytics.dailyActivity.length, 366);
  assert.equal(analytics.dailyActivity.every((item) => (
    item.rawTokens === 0
    && item.effectiveTokens === 0
    && item.sessionCount === 0
  )), true);
  assert.equal(analytics.lifetimeRawTotalTokens, 0);
  assert.deepEqual(analytics.providerBreakdown, []);
});

test("buildConsoleUsageAnalytics 保守合并历史会话累计和年度日历", () => {
  const detailedSnapshot: UsageLedgerSnapshot = {
    ...usageLedgerSnapshot,
    version: 3,
    detailedHourlyBuckets: {
      "2026-06-29T08:00:00.000Z": {
        s2: {
          totalTokens: 1_000,
          inputTokens: 800,
          cachedInputTokens: 200,
          outputTokens: 200,
          reasoningOutputTokens: 0,
        },
      },
      "2026-06-30T08:00:00.000Z": {
        s1: {
          totalTokens: 2_000,
          inputTokens: 1_600,
          cachedInputTokens: 400,
          outputTokens: 400,
          reasoningOutputTokens: 0,
        },
      },
    },
  };
  const supplement: UsageHistorySupplementSnapshot = {
    version: 1,
    generatedAt: "2026-06-30T10:00:00.000Z",
    sourceDatabaseSha256: "a".repeat(64),
    sessions: {
      s1: { rawTokens: 9_000 },
      s2: { rawTokens: 9_000 },
      recovered: { rawTokens: 5_000 },
    },
    daily: {
      "2026-06-29": {
        rawTokens: 1_200,
        effectiveTokens: 900,
        sessionCount: 2,
      },
      "2026-06-30": {
        rawTokens: 1_500,
        effectiveTokens: 1_700,
        sessionCount: 3,
      },
    },
  };

  const baseline = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot: detailedSnapshot,
    tokenUsageSnapshot,
  });
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot: detailedSnapshot,
    tokenUsageSnapshot,
    usageHistorySupplement: supplement,
  });

  assert.equal(analytics.lifetimeRawTotalTokens, 24_000);
  assert.deepEqual(analytics.dailyActivity.slice(-2), [
    {
      date: "2026-06-29",
      rawTokens: 1_200,
      effectiveTokens: 900,
      sessionCount: 2,
    },
    {
      date: "2026-06-30",
      rawTokens: 2_000,
      effectiveTokens: 1_700,
      sessionCount: 3,
    },
  ]);
  assert.deepEqual(analytics.trend, baseline.trend);
  assert.deepEqual(analytics.providerBreakdown, baseline.providerBreakdown);
  assert.deepEqual(analytics.rankings, baseline.rankings);
  assert.deepEqual(analytics.tokenBreakdown, baseline.tokenBreakdown);
});

test("buildConsoleUsageAnalytics 纳入群协作与新旧智能体标题，并按周期对齐构成、来源与榜单", () => {
  const mixedSessions: RemoteSession[] = [
    session({
      id: "normal-1",
      title: "主会话",
      workspacePath: "/data/app",
      provider: "codex",
      providerConfigId: "codex-main",
      providerDisplayName: "Codex",
      modelLabel: "gpt-5.5",
    }),
    session({
      id: "group-1",
      title: "[群协作] 研发群 · 主程",
      latestPrompt: "一段很长的群上下文提示词",
      workspacePath: "/data/app",
      provider: "antigravity",
      providerConfigId: "agy-main",
      providerDisplayName: "Antigravity",
      modelLabel: "gemini-3",
      hiddenAt: "2026-06-30T08:00:00.000Z",
    }),
    session({
      id: "bot-1",
      title: "[小助手] 研发助手",
      latestPrompt: "查下状态",
      workspacePath: "/data/app",
      provider: "claude-code",
      providerConfigId: "claude-main",
      providerDisplayName: "Claude",
      modelLabel: "claude-sonnet",
      hiddenAt: "2026-06-30T08:30:00.000Z",
    }),
  ];

  const ledger: UsageLedgerSnapshot = {
    version: 3,
    sessions: {
      // 模拟 normal-1 曾经在 Codex reset 时被覆盖变小
      "normal-1": { sessionId: "normal-1", totalTokens: 100, lastTokens: 100, rawTotalTokens: 100, rawLastTokens: 100, updatedAt: "2026-06-30T09:00:00.000Z" },
      "group-1": { sessionId: "group-1", totalTokens: 2_000, lastTokens: 2_000, rawTotalTokens: 5_000, rawLastTokens: 5_000, updatedAt: "2026-06-30T09:00:00.000Z" },
      "bot-1": { sessionId: "bot-1", totalTokens: 500, lastTokens: 500, rawTotalTokens: 1_000, rawLastTokens: 1_000, updatedAt: "2026-06-30T09:00:00.000Z" },
    },
    hourlyBuckets: {
      "2026-06-20T08:00:00.000Z": 3_000,
      "2026-06-30T08:00:00.000Z": 3_500,
    },
    rawHourlyBuckets: {
      "2026-06-20T08:00:00.000Z": 10_000,
      "2026-06-30T08:00:00.000Z": 10_000,
    },
    detailedHourlyBuckets: {
      "2026-06-20T08:00:00.000Z": {
        "normal-1": { totalTokens: 10_000, inputTokens: 9_000, cachedInputTokens: 7_000, outputTokens: 1_000, reasoningOutputTokens: 0 },
      },
      "2026-06-30T08:00:00.000Z": {
        "normal-1": { totalTokens: 4_000, inputTokens: 3_500, cachedInputTokens: 3_000, outputTokens: 500, reasoningOutputTokens: 100 },
        "group-1": { totalTokens: 5_000, inputTokens: 4_000, cachedInputTokens: 3_000, outputTokens: 1_000, reasoningOutputTokens: 0 },
        "bot-1": { totalTokens: 1_000, inputTokens: 800, cachedInputTokens: 500, outputTokens: 200, reasoningOutputTokens: 0 },
      },
    },
  };

  const today = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "today",
    sessions: mixedSessions,
    usageLedgerSnapshot: ledger,
  });

  // 今天只聚合 6/30 桶（10_000），不混入 6/20 的 10_000
  assert.equal(today.tokenBreakdown.rawTotalTokens, 10_000);
  assert.equal(today.tokenBreakdown.inputTokens, 8_300);
  assert.equal(today.tokenBreakdown.cachedInputTokens, 6_500);
  assert.equal(today.providerBreakdown.reduce((s, r) => s + r.rawTokens, 0), 10_000);
  assert.deepEqual(
    today.sourceBreakdown.map((r) => [r.id, r.rawTokens, r.sharePercent]),
    [
      ["botgroup", 5_000, 50],
      ["session", 4_000, 40],
      ["taskbot", 1_000, 10],
    ],
  );
  // 排行榜中群协作会话排第一，且保留 [群协作] 标题前缀不被 latestPrompt 覆盖
  assert.equal(today.rankings.sessions[0]?.id, "group-1");
  assert.equal(today.rankings.sessions[0]?.label, "[群协作] 研发群 · 主程");
  assert.equal(today.rankings.sessions[0]?.rawTokens, 5_000);
  // 历史累计通过小时桶兜底恢复 normal-1 的 14_000，总计 14_000 + 5_000 + 1_000 = 20_000
  assert.equal(today.lifetimeRawTotalTokens, 20_000);

  const renamed = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "today",
    sessions: mixedSessions.map((entry) => entry.id === "bot-1" ? { ...entry, title: "[智能体] 研发助手" } : entry),
    usageLedgerSnapshot: ledger,
  });
  assert.deepEqual(renamed.sourceBreakdown, today.sourceBreakdown);
  assert.equal(renamed.sourceBreakdown.find((entry) => entry.id === "taskbot")?.label, "智能体");
  assert.equal(renamed.rankings.sessions.find((entry) => entry.id === "bot-1")?.label, "[智能体] 研发助手");
});

test("buildConsoleUsageAnalytics 在无普通会话占位的情况下准确汇总轻量调度与记忆蒸馏 DeepSeek 用量", async () => {
  const { UsageLedgerStore } = await import("./usage-ledger.js");
  const ledger = new UsageLedgerStore();
  ledger.recordLightweightUsage({
    channel: "botgroup-router",
    providerId: "prov-ds",
    providerName: "DeepSeek",
    providerType: "openai-compatible",
    model: "deepseek-v4-1-flash-1017",
    usage: { inputTokens: 1_200, cachedInputTokens: 200, outputTokens: 100, totalTokens: 1_300 },
    timestamp: "2026-12-04T06:10:00.000Z",
  });
  ledger.recordLightweightUsage({
    channel: "memory-distill",
    providerId: "prov-ds",
    providerName: "DeepSeek",
    providerType: "openai-compatible",
    model: "deepseek-v4-1-flash-1017",
    usage: { inputTokens: 700, cachedInputTokens: 0, outputTokens: 100, totalTokens: 800 },
    timestamp: "2026-12-04T06:15:00.000Z",
  });

  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-12-04T06:30:00.000Z"),
    period: "7d",
    sessions: [],
    usageLedgerSnapshot: ledger.toSnapshot(),
  });

  assert.equal(analytics.lifetimeRawTotalTokens, 2_100);
  assert.equal(analytics.tokenBreakdown.rawTotalTokens, 2_100);
  assert.deepEqual(
    analytics.providerBreakdown.map((p) => [p.id, p.label, p.rawTokens]),
    [["prov-ds", "DeepSeek", 2_100]],
  );
  assert.deepEqual(
    analytics.rankings.models.map((m) => [m.id, m.sublabel, m.rawTokens]),
    [["deepseek-v4-1-flash-1017", "DeepSeek", 2_100]],
  );
  assert.deepEqual(
    analytics.sourceBreakdown.map((s) => [s.id, s.rawTokens]),
    [
      ["botgroup", 1_300],
      ["memory", 800],
    ],
  );
});

test("buildConsoleUsageAnalytics 对历史已落盘 UUID 的轻量记录自动回退显示为 兼容 OpenAI", async () => {
  const { UsageLedgerStore } = await import("./usage-ledger.js");
  const ledger = new UsageLedgerStore();
  ledger.recordLightweightUsage({
    channel: "memory-distill",
    providerId: "21926bb0-3f61-444c-a087-ab8a53626853",
    providerName: "21926bb0-3f61-444c-a087-ab8a53626853",
    providerType: "openai-compatible",
    model: "deepseek-v4-1-flash-1017",
    usage: { inputTokens: 500, cachedInputTokens: 0, outputTokens: 100, totalTokens: 600 },
    timestamp: "2026-12-07T06:00:00.000Z",
  });

  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-12-07T06:30:00.000Z"),
    period: "7d",
    sessions: [],
    usageLedgerSnapshot: ledger.toSnapshot(),
  });

  assert.deepEqual(
    analytics.providerBreakdown.map((p) => [p.id, p.label, p.rawTokens]),
    [["21926bb0-3f61-444c-a087-ab8a53626853", "兼容 OpenAI", 600]],
  );
  assert.deepEqual(
    analytics.rankings.models.map((m) => [m.id, m.sublabel, m.rawTokens]),
    [["deepseek-v4-1-flash-1017", "兼容 OpenAI", 600]],
  );
  assert.deepEqual(
    analytics.rankings.providers.map((p) => [p.id, p.label, p.sublabel]),
    [["21926bb0-3f61-444c-a087-ab8a53626853", "兼容 OpenAI", "兼容 OpenAI"]],
  );
});

test("Console 与 App 按现有模型源归并历史用量，缺模型不降低定价匹配率", async () => {
  const { UsageLedgerStore } = await import("./usage-ledger.js");
  const ledger = new UsageLedgerStore();
  const providerId = "21926bb0-3f61-444c-a087-ab8a53626853";
  const removedProviderId = "11926bb0-3f61-444c-a087-ab8a53626853";
  const hour = "2026-12-07T06:00:00.000Z";
  const model = "model-a";
  const tokens = { inputTokens: 500, cachedInputTokens: 0, outputTokens: 100, totalTokens: 600, reasoningOutputTokens: 0 };
  ledger.recordLightweightUsage({ channel: "memory-distill", providerId, providerName: providerId,
    providerType: "openai-compatible", model, usage: tokens, timestamp: hour });
  const snapshot = ledger.toSnapshot();
  const bucket = snapshot.detailedHourlyBuckets![hour]!;
  bucket.regular = tokens;
  bucket.historical = tokens;
  snapshot.rawHourlyBuckets![hour] = 1_800;
  const input = {
    now: new Date("2026-12-07T06:30:00.000Z"), period: "all" as const,
    sessions: [
      session({ id: "regular", title: "普通会话", workspacePath: "/repo", providerConfigId: providerId,
        providerDisplayName: "改名前", modelOverride: model, modelLabel: "模型 A" }),
      session({ id: "historical", title: "旧会话", workspacePath: "/repo", providerConfigId: removedProviderId,
        providerDisplayName: "Codex 官方" }),
    ],
    providers: [{ id: providerId, displayName: "当前模型源", type: "openai-compatible" }],
    pricingCatalog: parseModelsDevApiPayload({ openai: { models: { [model]: { id: model, cost: { input: 1, output: 2 } } } } }),
  };
  const consoleUsage = buildConsoleUsageAnalytics({ ...input, usageLedgerSnapshot: snapshot });
  assert.deepEqual(consoleUsage.providerBreakdown.map((row) => [row.label, row.rawTokens]), [["当前模型源", 1_200], ["Codex 官方", 600]]);
  assert.deepEqual(consoleUsage.rankings.providers.map((row) => [row.label, row.sublabel]), [["当前模型源", "兼容 OpenAI"], ["Codex 官方", "Codex"]]);
  assert.deepEqual(consoleUsage.rankings.models.map((row) => [row.label, row.sublabel, row.rawTokens]),
    [["模型 A", "当前模型源", 1_200], ["未记录模型", "Codex 官方", 600]]);
  assert.equal(consoleUsage.estimatedCost.unmatchedModelCount, 0);
  assert.equal(consoleUsage.estimatedCost.matchedTokenPercent, 100);
  const appUsage = buildAppUsageSummary({ ...input, snapshot });
  assert.deepEqual(appUsage.rankings.models.map((row) => [row.label, row.sublabel, row.tokens]),
    [["模型 A", "当前模型源", 1_200], ["未记录模型", "Codex 官方", 600]]);
  assert.equal(appUsage.estimatedCost?.matchedTokenPercent, 100);

  const historical = buildConsoleUsageAnalytics({ ...input, providers: [], usageLedgerSnapshot: snapshot });
  assert.equal(historical.providerBreakdown[0]?.label, "改名前");
  assert.equal(historical.rankings.providers[0]?.label, "改名前");
  const fallback = buildConsoleUsageAnalytics({ ...input, usageLedgerSnapshot: {
    ...snapshot, detailedHourlyBuckets: undefined,
  } });
  assert.ok(fallback.rankings.providers.some((row) => row.id === providerId && row.label === "当前模型源"));
});

test("buildConsoleUsageAnalytics 输出近 24h 命中率与趋势点命中率，旧账本无分桶时不伪造 0%", () => {
  const now = new Date("2026-12-06T10:30:00.000Z");

  // 1. 纯旧版账本（既无 hourlyCacheBuckets 也无 detailedHourlyBuckets）：保持 undefined，不伪造 0%
  const legacyAnalytics = buildConsoleUsageAnalytics({
    now,
    period: "7d",
    sessions,
    usageLedgerSnapshot: {
      version: 2,
      sessions: usageLedgerSnapshot.sessions,
      hourlyBuckets: { "2026-12-06T09:00:00.000Z": 1000 },
      rawHourlyBuckets: { "2026-12-06T09:00:00.000Z": 1500 },
    },
    tokenUsageSnapshot,
  });
  assert.equal(legacyAnalytics.tokenBreakdown.recent24hCacheHitRate, undefined);
  assert.equal(legacyAnalytics.tokenBreakdown.recent24hInputTokens, undefined);
  assert.equal(legacyAnalytics.tokenBreakdown.recent24hCachedInputTokens, undefined);
  for (const pt of legacyAnalytics.trend) {
    assert.equal(pt.cacheHitRate, undefined);
    assert.equal(pt.inputTokens, undefined);
    assert.equal(pt.cachedInputTokens, undefined);
  }

  // 2. 新版 hourlyCacheBuckets：精确区分近 24h（2026-12-05T10:30Z ~ 2026-12-06T10:30Z）与更早分桶
  const withCacheBuckets = buildConsoleUsageAnalytics({
    now,
    period: "7d",
    sessions,
    usageLedgerSnapshot: {
      version: 3,
      sessions: usageLedgerSnapshot.sessions,
      hourlyBuckets: {
        "2026-12-04T12:00:00.000Z": 500,
        "2026-12-05T12:00:00.000Z": 600,
        "2026-12-06T09:00:00.000Z": 400,
      },
      rawHourlyBuckets: {
        "2026-12-04T12:00:00.000Z": 2000,
        "2026-12-05T12:00:00.000Z": 3000,
        "2026-12-06T09:00:00.000Z": 2000,
      },
      hourlyCacheBuckets: {
        // 超过 24h：不计入 recent24h，但计入 12/4 趋势点（80%）
        "2026-12-04T12:00:00.000Z": { inputTokens: 1000, cachedInputTokens: 800 },
        // 近 24h 内：12/5 12:00 (2000/1800) + 12/6 09:00 (2000/1900) => 4000 / 3700 => 92.5%
        "2026-12-05T12:00:00.000Z": { inputTokens: 2000, cachedInputTokens: 1800 },
        "2026-12-06T09:00:00.000Z": { inputTokens: 2000, cachedInputTokens: 1900 },
      },
    },
    tokenUsageSnapshot,
  });
  assert.equal(withCacheBuckets.tokenBreakdown.recent24hInputTokens, 4000);
  assert.equal(withCacheBuckets.tokenBreakdown.recent24hCachedInputTokens, 3700);
  assert.equal(withCacheBuckets.tokenBreakdown.recent24hCacheHitRate, 92.5);

  const dec04Pt = withCacheBuckets.trend.find((p) => p.label === "12/4");
  const dec05Pt = withCacheBuckets.trend.find((p) => p.label === "12/5");
  const dec06Pt = withCacheBuckets.trend.find((p) => p.label === "12/6");
  const dec03Pt = withCacheBuckets.trend.find((p) => p.label === "12/3");
  assert.equal(dec04Pt?.cacheHitRate, 80);
  assert.equal(dec05Pt?.cacheHitRate, 90);
  assert.equal(dec06Pt?.cacheHitRate, 95);
  assert.equal(dec06Pt?.inputTokens, 2000);
  assert.equal(dec06Pt?.cachedInputTokens, 1900);
  // 无数据的日子不伪造 0%
  assert.equal(dec03Pt?.cacheHitRate, undefined);
});

test("[P1] buildConsoleUsageAnalytics 返回主会话与系统任务缓存归因拆分及各榜单可选 cacheHitRate", () => {
  const now = new Date("2026-12-06T10:30:00.000Z");
  const mixedSessions: RemoteSession[] = [
    session({
      id: "main-1",
      title: "核心需求开发",
      workspacePath: "/data/app-a",
      provider: "codex",
      providerConfigId: "codex-main",
      providerDisplayName: "Codex",
      modelLabel: "gpt-5.5",
    }),
    session({
      id: "group-1",
      title: "[群协作] 设计群 · 架构师",
      workspacePath: "/data/app-b",
      provider: "codex",
      providerConfigId: "codex-main",
      providerDisplayName: "Codex",
      modelLabel: "gpt-5.5",
      hiddenAt: "2026-12-06T08:00:00.000Z",
    }),
    session({
      id: "bot-1",
      title: "[小助手] 巡检专员",
      workspacePath: "/data/app-b",
      provider: "claude-code",
      providerConfigId: "claude-main",
      providerDisplayName: "Claude",
      modelLabel: "claude-sonnet",
      hiddenAt: "2026-12-06T08:10:00.000Z",
    }),
  ];

  const pricingCatalog = parseModelsDevApiPayload(
    {
      openai: {
        id: "openai",
        models: {
          "gpt-5.5": {
            id: "gpt-5.5",
            cost: { input: 2.5, cache_read: 0.25, output: 10 },
          },
        },
      },
      anthropic: {
        id: "anthropic",
        models: {
          "claude-sonnet": {
            id: "claude-sonnet",
            cost: { input: 3, cache_read: 0.3, output: 15 },
          },
        },
      },
    },
    now.toISOString(),
  );

  // 1. 周期路径（detailedHourlyBuckets）+ 存在 archived 会话 + memory 轻量记录 + pricingCatalog 成本排序
  const periodLedger: UsageLedgerSnapshot = {
    version: 3,
    sessions: {
      "main-1": { sessionId: "main-1", totalTokens: 200, lastTokens: 200, rawTotalTokens: 1_000, rawLastTokens: 1_000, updatedAt: "2026-12-06T09:00:00.000Z" },
      "group-1": { sessionId: "group-1", totalTokens: 300, lastTokens: 300, rawTotalTokens: 1_000, rawLastTokens: 1_000, updatedAt: "2026-12-06T09:00:00.000Z" },
      "bot-1": { sessionId: "bot-1", totalTokens: 200, lastTokens: 200, rawTotalTokens: 500, rawLastTokens: 500, updatedAt: "2026-12-06T09:00:00.000Z" },
      "mem-1": {
        sessionId: "mem-1",
        totalTokens: 200,
        lastTokens: 200,
        rawTotalTokens: 500,
        rawLastTokens: 500,
        updatedAt: "2026-12-06T09:00:00.000Z",
        meta: {
          kind: "lightweight",
          usageSource: "memory",
          title: "记忆批处理蒸馏",
          provider: "claude-code",
          providerConfigId: "claude-main",
          providerDisplayName: "Claude",
          model: "claude-sonnet",
        },
      },
      "archived-1": {
        sessionId: "archived-1",
        totalTokens: 500,
        lastTokens: 500,
        rawTotalTokens: 1_000,
        rawLastTokens: 1_000,
        updatedAt: "2026-12-06T09:00:00.000Z",
        meta: {
          title: "已归档旧会话",
          workspacePath: "/data/app-legacy",
          provider: "codex",
          modelLabel: "gpt-5.5",
        },
      },
    },
    hourlyBuckets: {
      "2026-12-06T09:00:00.000Z": 1_400,
    },
    rawHourlyBuckets: {
      "2026-12-06T09:00:00.000Z": 4_000,
    },
    detailedHourlyBuckets: {
      "2026-12-06T09:00:00.000Z": {
        // main: input=800, cached=720 => 90%
        "main-1": { totalTokens: 1_000, inputTokens: 800, cachedInputTokens: 720, outputTokens: 200, reasoningOutputTokens: 0 },
        // system (group+bot+mem): input=1600, cached=960 => 60%
        "group-1": { totalTokens: 1_000, inputTokens: 800, cachedInputTokens: 600, outputTokens: 200, reasoningOutputTokens: 0 },
        "bot-1": { totalTokens: 500, inputTokens: 400, cachedInputTokens: 200, outputTokens: 100, reasoningOutputTokens: 0 },
        "mem-1": { totalTokens: 500, inputTokens: 400, cachedInputTokens: 160, outputTokens: 100, reasoningOutputTokens: 0 },
        // archived: input=800, cached=200 => 25%
        "archived-1": { totalTokens: 1_000, inputTokens: 800, cachedInputTokens: 200, outputTokens: 200, reasoningOutputTokens: 0 },
      },
    },
  };

  const withPricing = buildConsoleUsageAnalytics({
    now,
    period: "7d",
    sessions: mixedSessions,
    usageLedgerSnapshot: periodLedger,
    pricingCatalog,
  });

  assert.ok(withPricing.cacheAttribution);
  assert.deepEqual(withPricing.cacheAttribution.mainSessions, {
    sessionCount: 2,
    rawTokens: 2_000,
    effectiveTokens: 680,
    inputTokens: 1_600,
    cachedInputTokens: 1_320,
    cacheHitRate: 82.5,
    sharePercent: 50,
  });
  assert.deepEqual(withPricing.cacheAttribution.systemTasks, {
    sessionCount: 2,
    rawTokens: 1_000,
    effectiveTokens: 640,
    inputTokens: 400,
    cachedInputTokens: 200,
    cacheHitRate: 50,
    sharePercent: 25,
  });
  assert.deepEqual(withPricing.cacheAttribution.archived, {
    sessionCount: 1,
    rawTokens: 1_000,
    effectiveTokens: 800,
    inputTokens: 800,
    cachedInputTokens: 200,
    cacheHitRate: 25,
    sharePercent: 25,
  });
  assert.equal(withPricing.tokenBreakdown.primaryInputTokens, 1_600);
  assert.equal(withPricing.tokenBreakdown.primaryCachedInputTokens, 1_320);
  assert.equal(withPricing.tokenBreakdown.primaryCacheHitRate, 82.5);
  assert.equal(withPricing.tokenBreakdown.systemInputTokens, 400);
  assert.equal(withPricing.tokenBreakdown.systemCachedInputTokens, 200);
  assert.equal(withPricing.tokenBreakdown.systemCacheHitRate, 50);

  const srcSession = withPricing.sourceBreakdown.find((row) => row.id === "session");
  const srcGroup = withPricing.sourceBreakdown.find((row) => row.id === "botgroup");
  const srcBot = withPricing.sourceBreakdown.find((row) => row.id === "taskbot");
  const srcMem = withPricing.sourceBreakdown.find((row) => row.id === "memory");
  assert.equal(srcSession?.cacheHitRate, 90);
  assert.equal(srcGroup?.cacheHitRate, 75);
  assert.equal(srcBot?.cacheHitRate, 50);
  // 轻量记忆蒸馏保留用量与占比，但不参与缓存命中率统计
  assert.equal(srcMem?.rawTokens, 500);
  assert.equal(srcMem?.cacheHitRate, undefined);

  // 各排行榜均输出聚合 cacheHitRate（带 pricingCatalog 路径），且轻量调用不参与缓存率分母/分子
  assert.equal(withPricing.rankings.sessions.find((r) => r.id === "main-1")?.cacheHitRate, 90);
  assert.equal(withPricing.rankings.sessions.find((r) => r.id === "bot-1")?.cacheHitRate, 50);
  assert.equal(withPricing.rankings.sessions.find((r) => r.id === "mem-1")?.cacheHitRate, undefined);
  assert.equal(withPricing.rankings.workspaces.find((r) => r.id === "/data/app-a")?.cacheHitRate, 90);
  assert.equal(withPricing.rankings.workspaces.find((r) => r.id === "/data/app-b")?.cacheHitRate, 66.7);
  assert.equal(withPricing.rankings.workspaces.find((r) => r.id === "__system_lightweight__")?.cacheHitRate, undefined);
  assert.equal(withPricing.rankings.providers.find((r) => r.label === "Codex")?.cacheHitRate, 82.5);
  assert.equal(withPricing.rankings.providers.find((r) => r.label === "Claude")?.cacheHitRate, 50);
  assert.equal(withPricing.rankings.models.find((r) => r.label === "gpt-5.5")?.cacheHitRate, 82.5);
  assert.equal(withPricing.rankings.models.find((r) => r.label === "claude-sonnet")?.cacheHitRate, 50);

  // 2. 无 detailedHourlyBuckets 回退路径（period="all"）+ 无 pricingCatalog + 零 inputTokens 不伪造 0%
  const fallbackSessions: RemoteSession[] = [
    session({
      id: "legacy-zero",
      title: "旧账本零输入会话",
      workspacePath: "/data/legacy",
      provider: "codex",
      modelLabel: "gpt-5.5",
    }),
    session({
      id: "fallback-sys",
      title: "[群协作] 回退测试",
      workspacePath: "/data/sys",
      provider: "claude-code",
      modelLabel: "claude-sonnet",
      hiddenAt: "2026-12-06T07:00:00.000Z",
    }),
  ];
  const fallbackAnalytics = buildConsoleUsageAnalytics({
    now,
    period: "all",
    sessions: fallbackSessions,
    usageLedgerSnapshot: {
      version: 3,
      sessions: {
        "legacy-zero": {
          sessionId: "legacy-zero",
          totalTokens: 1_000,
          lastTokens: 1_000,
          rawTotalTokens: 1_000,
          rawLastTokens: 1_000,
          updatedAt: "2026-12-06T08:00:00.000Z",
        },
        "fallback-sys": {
          sessionId: "fallback-sys",
          totalTokens: 400,
          lastTokens: 400,
          rawTotalTokens: 1_000,
          rawLastTokens: 1_000,
          updatedAt: "2026-12-06T08:00:00.000Z",
        },
      },
      hourlyBuckets: {},
    },
    tokenUsageSnapshot: {
      version: 1,
      sessions: {
        "fallback-sys": {
          totalTokens: 1_000,
          totalInputTokens: 1_000,
          totalCachedInputTokens: 600,
          totalOutputTokens: 0,
          totalReasoningOutputTokens: 0,
          lastTokens: 1_000,
          lastInputTokens: 1_000,
          lastCachedInputTokens: 600,
          lastOutputTokens: 0,
          lastReasoningOutputTokens: 0,
          lastEventTokens: 1_000,
          modelContextWindow: 20_000,
          updatedAt: "2026-12-06T08:00:00.000Z",
          isDeltaMode: false,
        },
      },
    },
  });

  assert.equal(fallbackAnalytics.cacheAttribution?.archived, undefined);
  assert.equal(fallbackAnalytics.cacheAttribution?.mainSessions.inputTokens, 1_000);
  assert.equal(fallbackAnalytics.cacheAttribution?.mainSessions.cacheHitRate, 60);
  assert.equal(fallbackAnalytics.cacheAttribution?.systemTasks.cacheHitRate, undefined);
  assert.equal(fallbackAnalytics.rankings.sessions.find((r) => r.id === "legacy-zero")?.cacheHitRate, undefined);
  assert.equal(fallbackAnalytics.rankings.sessions.find((r) => r.id === "fallback-sys")?.cacheHitRate, 60);
  assert.equal(fallbackAnalytics.rankings.workspaces.find((r) => r.id === "/data/legacy")?.cacheHitRate, undefined);
  assert.equal(fallbackAnalytics.rankings.workspaces.find((r) => r.id === "/data/sys")?.cacheHitRate, 60);
  assert.equal(fallbackAnalytics.rankings.models.find((r) => r.label === "gpt-5.5")?.cacheHitRate, undefined);
  assert.equal(fallbackAnalytics.rankings.models.find((r) => r.label === "claude-sonnet")?.cacheHitRate, 60);
});

test("无状态 HTTP 轻量调用剔除出全部缓存命中率统计并自动清洗历史脏 hourlyCacheBuckets", () => {
  const now = new Date("2026-12-06T10:30:00.000Z");
  const lwSessionId = "lw:botgroup-router:prov-ds:deepseek-v4-1-flash-1017";
  const sessions: RemoteSession[] = [
    session({
      id: "main-chat",
      title: "主开发会话",
      workspacePath: "/data/app",
      provider: "codex",
      providerConfigId: "prov-ds",
      providerDisplayName: "DeepSeek",
      modelLabel: "deepseek-chat",
    }),
  ];

  // 模拟历史脏账本：hourlyCacheBuckets 曾把轻量 HTTP 调用（input=9000, cached=0）混入缓存分桶
  const dirtyLedger: UsageLedgerSnapshot = {
    version: 3,
    sessions: {
      "main-chat": {
        sessionId: "main-chat",
        totalTokens: 200,
        lastTokens: 200,
        rawTotalTokens: 1_100,
        rawLastTokens: 1_100,
        updatedAt: "2026-12-06T09:00:00.000Z",
      },
      [lwSessionId]: {
        sessionId: lwSessionId,
        totalTokens: 9_500,
        lastTokens: 9_500,
        rawTotalTokens: 9_500,
        rawLastTokens: 9_500,
        updatedAt: "2026-12-06T09:00:00.000Z",
        meta: {
          kind: "lightweight",
          usageSource: "botgroup",
          channel: "botgroup-router",
          provider: "openai-compatible",
          providerConfigId: "prov-ds",
          providerDisplayName: "DeepSeek",
          model: "deepseek-v4-1-flash-1017",
          title: "群聊智能调度 · deepseek-v4-1-flash-1017",
        },
      },
    },
    hourlyBuckets: {
      "2026-12-06T09:00:00.000Z": 9_700,
      "2026-12-06T08:00:00.000Z": 2_000,
    },
    rawHourlyBuckets: {
      "2026-12-06T09:00:00.000Z": 10_600,
      "2026-12-06T08:00:00.000Z": 2_000,
    },
    // 历史被污染的 hourlyCacheBuckets（09:00 混入 9000 轻量输入；08:00 纯轻量输入 2000）
    hourlyCacheBuckets: {
      "2026-12-06T09:00:00.000Z": { inputTokens: 10_000, cachedInputTokens: 900 },
      "2026-12-06T08:00:00.000Z": { inputTokens: 2_000, cachedInputTokens: 0 },
    },
    detailedHourlyBuckets: {
      "2026-12-06T09:00:00.000Z": {
        "main-chat": { totalTokens: 1_100, inputTokens: 1_000, cachedInputTokens: 900, outputTokens: 100, reasoningOutputTokens: 0 },
        [lwSessionId]: { totalTokens: 9_500, inputTokens: 9_000, cachedInputTokens: 0, outputTokens: 500, reasoningOutputTokens: 0 },
      },
      // 08:00 只有无 meta 的 lw: 轻量调用，清洗后该小时不应再产生缓存分母
      "2026-12-06T08:00:00.000Z": {
        "lw:ai-draft:prov-ds:deepseek-v4-1-flash-1017": { totalTokens: 2_000, inputTokens: 1_800, cachedInputTokens: 0, outputTokens: 200, reasoningOutputTokens: 0 },
      },
    },
  };

  const analytics = buildConsoleUsageAnalytics({
    now,
    period: "7d",
    sessions,
    usageLedgerSnapshot: dirtyLedger,
  });

  // 1. 原始/有效 Token 总量、来源占比与模型榜单完整保留轻量调用
  assert.equal(analytics.tokenBreakdown.rawTotalTokens, 12_600);
  assert.equal(analytics.tokenBreakdown.effectiveTotalTokens, 11_700);
  assert.equal(analytics.rankings.models.find((m) => m.label === "deepseek-v4-1-flash-1017")?.rawTokens, 9_500);
  assert.equal(analytics.sourceBreakdown.find((s) => s.id === "botgroup")?.rawTokens, 9_500);

  // 2. 全部缓存命中率统计均剔除轻量调用并清洗历史脏分桶，维持主会话真实的 90%
  assert.equal(analytics.tokenBreakdown.cacheHitRate, 90);
  assert.equal(analytics.tokenBreakdown.recent24hInputTokens, 1_000);
  assert.equal(analytics.tokenBreakdown.recent24hCachedInputTokens, 900);
  assert.equal(analytics.tokenBreakdown.recent24hCacheHitRate, 90);

  const dec06Pt = analytics.trend.find((p) => p.key === "2026-12-06");
  assert.equal(dec06Pt?.inputTokens, 1_000);
  assert.equal(dec06Pt?.cachedInputTokens, 900);
  assert.equal(dec06Pt?.cacheHitRate, 90);

  // 3. 来源/归因/各排行榜中轻量调用不参与缓存率，同 Provider 下的常规会话保持 90%
  assert.equal(analytics.sourceBreakdown.find((s) => s.id === "botgroup")?.cacheHitRate, undefined);
  assert.equal(analytics.cacheAttribution?.mainSessions.cacheHitRate, 90);
  assert.equal(analytics.cacheAttribution?.systemTasks.cacheHitRate, undefined);
  assert.equal(analytics.rankings.sessions.find((r) => r.id === lwSessionId)?.cacheHitRate, undefined);
  assert.equal(analytics.rankings.models.find((m) => m.label === "deepseek-v4-1-flash-1017")?.cacheHitRate, undefined);
  assert.equal(analytics.rankings.providers.find((p) => p.label === "DeepSeek")?.cacheHitRate, 90);
});

test("定时任务/巡检会话归入系统调度且不误伤手动归档普通会话，群协作纳入主会话缓存命中率", () => {
  const now = new Date("2026-12-09T10:00:00.000Z");
  const testSessions: RemoteSession[] = [
    session({
      id: "user-archived",
      title: "手动归档的普通会话",
      workspacePath: "/data/app",
      provider: "codex",
      modelLabel: "gpt-5.5",
      hiddenAt: "2026-12-09T08:00:00.000Z",
    }),
    session({
      id: "group-main",
      title: "主开发群协作",
      internalOrigin: "botgroup",
      workspacePath: "/data/app",
      provider: "codex",
      modelLabel: "gpt-5.5",
    }),
    session({
      id: "sched-origin",
      title: "每日构建检查",
      internalOrigin: "schedule",
      scheduleId: "sched-1",
      scheduleRunId: "run-1",
      workspacePath: "/data/app",
      provider: "codex",
      modelLabel: "gpt-5.5",
    }),
    session({
      id: "sched-legacy",
      title: "历史定时任务",
      scheduleId: "sched-legacy",
      hiddenAt: "2026-12-09T08:10:00.000Z",
      workspacePath: "/data/app",
      provider: "codex",
      modelLabel: "gpt-5.5",
    }),
    session({
      id: "patrol-title",
      title: "[主动巡检] 线上健康检查",
      workspacePath: "/data/app",
      provider: "codex",
      modelLabel: "gpt-5.5",
    }),
  ];

  const analytics = buildConsoleUsageAnalytics({
    now,
    period: "today",
    sessions: testSessions,
    usageLedgerSnapshot: {
      version: 3,
      sessions: {
        "user-archived": { sessionId: "user-archived", totalTokens: 200, lastTokens: 200, rawTotalTokens: 1_000, rawLastTokens: 1_000, updatedAt: "2026-12-09T09:00:00.000Z" },
        "group-main": { sessionId: "group-main", totalTokens: 1_000, lastTokens: 1_000, rawTotalTokens: 10_000, rawLastTokens: 10_000, updatedAt: "2026-12-09T09:00:00.000Z" },
        "sched-origin": { sessionId: "sched-origin", totalTokens: 900, lastTokens: 900, rawTotalTokens: 1_000, rawLastTokens: 1_000, updatedAt: "2026-12-09T09:00:00.000Z" },
        "sched-legacy": { sessionId: "sched-legacy", totalTokens: 900, lastTokens: 900, rawTotalTokens: 1_000, rawLastTokens: 1_000, updatedAt: "2026-12-09T09:00:00.000Z" },
        "patrol-title": { sessionId: "patrol-title", totalTokens: 800, lastTokens: 800, rawTotalTokens: 1_000, rawLastTokens: 1_000, updatedAt: "2026-12-09T09:00:00.000Z" },
      },
      hourlyBuckets: { "2026-12-09T09:00:00.000Z": 3_800 },
      rawHourlyBuckets: { "2026-12-09T09:00:00.000Z": 14_000 },
      detailedHourlyBuckets: {
        "2026-12-09T09:00:00.000Z": {
          // user-archived (session): 900 / 1000 = 90%
          "user-archived": { totalTokens: 1_000, inputTokens: 1_000, cachedInputTokens: 900, outputTokens: 0, reasoningOutputTokens: 0 },
          // group-main (botgroup): 9500 / 10000 = 95% -> 合并主会话 10400 / 11000 = 94.5%
          "group-main": { totalTokens: 10_000, inputTokens: 10_000, cachedInputTokens: 9_500, outputTokens: 0, reasoningOutputTokens: 0 },
          // 系统调度（schedule/legacy/主动巡检）: 600 / 3000 = 20%
          "sched-origin": { totalTokens: 1_000, inputTokens: 1_000, cachedInputTokens: 100, outputTokens: 0, reasoningOutputTokens: 0 },
          "sched-legacy": { totalTokens: 1_000, inputTokens: 1_000, cachedInputTokens: 200, outputTokens: 0, reasoningOutputTokens: 0 },
          "patrol-title": { totalTokens: 1_000, inputTokens: 1_000, cachedInputTokens: 300, outputTokens: 0, reasoningOutputTokens: 0 },
        },
      },
    },
  });

  assert.equal(analytics.sourceBreakdown.find((s) => s.id === "session")?.sessionCount, 1);
  assert.equal(analytics.sourceBreakdown.find((s) => s.id === "botgroup")?.sessionCount, 1);
  assert.equal(analytics.sourceBreakdown.find((s) => s.id === "taskbot")?.sessionCount, 3);
  assert.equal(analytics.tokenBreakdown.primaryInputTokens, 11_000);
  assert.equal(analytics.tokenBreakdown.primaryCachedInputTokens, 10_400);
  assert.equal(analytics.tokenBreakdown.primaryCacheHitRate, 94.5);
  assert.equal(analytics.tokenBreakdown.systemInputTokens, 3_000);
  assert.equal(analytics.tokenBreakdown.systemCachedInputTokens, 600);
  assert.equal(analytics.tokenBreakdown.systemCacheHitRate, 20);
  assert.equal(analytics.tokenBreakdown.cacheHitRate, 78.6);
});

test("昨天排除今日零点的托管和本机用量，保留热力图和最近 24 小时", () => {
  const now = new Date(2026, 11, 1, 12);
  const hours = [new Date(2026, 10, 30), new Date(2026, 10, 30, 23), new Date(2026, 11, 1)]
    .map(date => date.toISOString());
  const tokens = { totalTokens: 10, inputTokens: 10, cachedInputTokens: 2, outputTokens: 0, reasoningOutputTokens: 0 };
  const input = {
    sessions: [], now,
    usageLedgerSnapshot: {
      version: 3 as const, sessions: {},
      hourlyBuckets: Object.fromEntries(hours.map(hour => [hour, 8])),
      rawHourlyBuckets: Object.fromEntries(hours.map(hour => [hour, 10])),
      detailedHourlyBuckets: Object.fromEntries(hours.map(hour => [hour, { managed: tokens }])),
    },
    localHistory: hours.map(hour => ({ hour, session: "local:codex:one", model: "test", ...tokens })),
  };
  const yesterday = buildConsoleUsageAnalytics({ ...input, period: "yesterday" });
  const today = buildConsoleUsageAnalytics({ ...input, period: "today" });
  assert.equal(yesterday.trend.length, 24);
  assert.equal(yesterday.trend[0]?.rawTokens, 20);
  assert.equal(yesterday.trend.at(-1)?.rawTokens, 20);
  assert.equal(yesterday.trend.reduce((sum, row) => sum + row.rawTokens, 0), yesterday.tokenBreakdown.rawTotalTokens);
  assert.equal(yesterday.tokenBreakdown.rawTotalTokens, 40);
  assert.equal(today.tokenBreakdown.rawTotalTokens, 20);
  assert.equal(yesterday.tokenBreakdown.recent24hInputTokens, 40);
  assert.equal(yesterday.dailyActivity.at(-1)?.rawTokens, 20);
  assert.equal(yesterday.lifetimeRawTotalTokens, today.lifetimeRawTotalTokens);
  for (const [period, day, length, total] of [
    ["this_week", 0, 1, 40], ["this_week", 6, 7, 60], ["this_month", 1, 1, 20], ["this_month", 31, 31, 20],
  ] as const) {
    const result = buildConsoleUsageAnalytics({ ...input, period, now: new Date(2026, 11, day, 23) });
    assert.equal(result.trend.length, length);
    assert.equal(result.trend[0]?.key, period === "this_week" ? "2026-11-30" : "2026-12-01");
    assert.equal(result.tokenBreakdown.rawTotalTokens, total);
  }
});

test("用量路由解析自然周期，跨午夜同时淘汰精简与完整缓存", () => {
  const { consoleUsageCacheFor } = createGatewayConsoleDashboard({} as never);
  const before = new Date(2026, 10, 30, 23, 59, 59);
  const after = new Date(2026, 11, 1);
  for (const period of ["yesterday", "this_week", "this_month"]) {
    assert.equal(parseConsoleUsagePeriod(period), period);
  }
  for (const value of [null, "", "week"]) assert.equal(parseConsoleUsagePeriod(value), "7d");
  const full = consoleUsageCacheFor("yesterday", false, before);
  const compact = consoleUsageCacheFor("this_week", true, before);
  assert.equal(consoleUsageCacheFor("yesterday", false, before), full);
  assert.notEqual(consoleUsageCacheFor("yesterday", false, after), full);
  assert.notEqual(consoleUsageCacheFor("this_week", true, after), compact);
});
