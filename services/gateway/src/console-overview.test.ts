import assert from "node:assert/strict";
import test from "node:test";
import { buildConsoleOverview } from "./console-overview.js";
import type { RemoteSession } from "./session.js";
import type { SessionSummary } from "./session-summary.js";
import { buildServerHealthSnapshot, type ServerHealthSnapshot } from "./server-health.js";
import type { UsageLedgerSummary } from "./usage-ledger.js";

function session(input: Partial<RemoteSession> & Pick<RemoteSession, "id" | "title" | "workspacePath" | "status">): RemoteSession {
  return {
    id: input.id,
    title: input.title,
    workspacePath: input.workspacePath,
    status: input.status,
    command: "codex",
    args: [],
    prompt: input.title,
    createdAt: "2026-06-30T00:00:00.000Z",
    lastUpdatedAt: "2026-06-30T00:00:00.000Z",
    provider: input.provider ?? "codex",
    ...input,
  };
}

function summary(input: Partial<SessionSummary> & Pick<SessionSummary, "sessionId" | "status">): SessionSummary {
  return {
    sessionId: input.sessionId,
    status: input.status,
    statusLabel: input.status,
    nextAction: "",
    progressItems: [],
    changedFilesCount: input.changedFilesCount ?? 0,
    insertions: input.insertions ?? 0,
    deletions: input.deletions ?? 0,
    hasLargeDiff: input.hasLargeDiff ?? false,
    latestTest: input.latestTest,
    pendingApprovalCount: input.pendingApprovalCount ?? 0,
    pendingInputCount: input.pendingInputCount ?? 0,
    updatedAt: "2026-06-30T00:00:00.000Z",
  };
}

const usageLedgerSummary: UsageLedgerSummary = {
  totalTokens: 100_000,
  sevenDayTokens: 80_000,
  todayTokens: 12_000,
  lastHourTokens: 1_500,
  peakHourlyTokens: 3_000,
  points: [],
};

const serverHealth: ServerHealthSnapshot = {
  sampledAt: "2026-06-30T00:00:00.000Z",
  status: "risk",
  degraded: false,
  cpu: {
    model: "Test CPU",
    coreCount: 4,
    usagePercent: 42,
    loadAverage: { oneMinute: 2, fiveMinutes: 1, fifteenMinutes: 0.5 },
    loadPerCorePercent: 50,
  },
  memory: {
    totalBytes: 1_000,
    freeBytes: 100,
    usedBytes: 900,
    usedPercent: 90,
    process: {
      rssBytes: 300,
      heapTotalBytes: 200,
      heapUsedBytes: 150,
      externalBytes: 0,
      arrayBuffersBytes: 0,
    },
  },
  disks: [{
    path: "/data",
    label: "data",
    available: true,
    totalBytes: 1_000,
    freeBytes: 40,
    usedBytes: 960,
    usedPercent: 96,
    filesTotal: 1_000,
    filesFree: 100,
    filesUsedPercent: 90,
  }],
  runtime: {
    pid: 123,
    nodeVersion: "v22.0.0",
    platform: "linux",
    arch: "x64",
    processUptimeSeconds: 120,
    systemUptimeSeconds: 3_600,
  },
  network: { host: "0.0.0.0", port: 8787, addresses: [] },
  risks: [{
    id: "disk-critical",
    label: "磁盘空间不足",
    tone: "risk",
    detail: "/data 剩余约 4%。",
  }],
};

test("buildConsoleOverview 返回轻量首屏数据", () => {
  const overview = buildConsoleOverview({
    now: new Date("2026-06-30T00:10:00.000Z"),
    sessions: [
      session({ id: "s1", title: "完成任务", workspacePath: "/data/app", status: "completed" }),
      session({ id: "s2", title: "失败任务", workspacePath: "/data/app", status: "failed" }),
      session({ id: "s3", title: "运行任务", workspacePath: "/data/app", status: "running" }),
      session({ id: "s4", title: "待授权", workspacePath: "/data/app", status: "waiting-approval" }),
    ],
    summaries: {
      s1: summary({ sessionId: "s1", status: "completed", changedFilesCount: 1, latestTest: "npm test" }),
      s2: summary({ sessionId: "s2", status: "failed", changedFilesCount: 2 }),
      s4: summary({ sessionId: "s4", status: "waiting-approval", pendingApprovalCount: 1 }),
    },
    usageLedgerSummary,
    serverHealth,
  });

  assert.equal(overview.counts.sessions, 4);
  assert.equal(overview.counts.running, 1);
  assert.equal(overview.counts.pending, 1);
  assert.equal(overview.counts.failed, 1);
  assert.equal(overview.health.status, "risk");
  assert.equal(overview.usageLite.todayTokens, 12_000);
  assert.equal(overview.qualityLite.successRate, 50);
  assert.equal(overview.qualityLite.missingTestCount, 1);
  assert.equal(overview.serverLite.status, "risk");
  assert.equal(overview.serverLite.maxDiskUsedPercent, 96);
  assert.equal(overview.suggestions.length <= 5, true);
  assert.equal(overview.suggestions.some((item) => item.id === "server-risk"), true);
});

test("buildConsoleOverview 不将 macOS 高内存占用标为系统风险", async () => {
  const now = new Date("2026-06-30T00:10:00.000Z");
  const sampledHealth = await buildServerHealthSnapshot({
    now,
    gateway: {
      host: "0.0.0.0",
      port: 8787,
      dataDir: "/data",
      appReleaseDirectory: "/data",
      allowedFilesystemRoots: [],
    },
    processInfo: { platform: "darwin" },
    system: {
      cpus: () => [],
      loadavg: () => [0, 0, 0],
      totalmem: () => 1_000,
      freemem: () => 12,
      networkInterfaces: () => ({}),
    },
    statfs: async () => ({ type: 0, bsize: 1, blocks: 100, bfree: 50, bavail: 50 }),
    readDarwinVmStat: async () => undefined,
  });
  const overview = buildConsoleOverview({ now, sessions: [], summaries: {}, usageLedgerSummary, serverHealth: sampledHealth });

  assert.equal(overview.serverLite.memoryUsedPercent, 98.8);
  assert.equal(overview.health.status, "ok");
  assert.equal(overview.health.riskCount, 0);
  assert.equal(overview.suggestions.some((item) => item.id === "server-risk"), false);
});
