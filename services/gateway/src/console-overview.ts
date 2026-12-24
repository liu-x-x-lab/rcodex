import {
  buildConsoleQualityAnalytics,
  type ConsoleQualityTone,
} from "./console-quality-analytics.js";
import { isVisibleUserSession, type RemoteSession } from "./session.js";
import type { SessionSummary } from "./session-summary.js";
import type { ServerHealthSnapshot, ServerHealthTone } from "./server-health.js";
import type { UsageLedgerSummary } from "./usage-ledger.js";

export type ConsoleOverviewTone = "ok" | "attention" | "risk";

export interface ConsoleOverview {
  generatedAt: string;
  counts: ConsoleOverviewCounts;
  health: {
    status: ConsoleOverviewTone;
    label: string;
    riskCount: number;
  };
  usageLite: ConsoleOverviewUsageLite;
  qualityLite: ConsoleOverviewQualityLite;
  serverLite: ConsoleOverviewServerLite;
  suggestions: ConsoleOverviewSuggestion[];
}

export interface ConsoleOverviewCounts {
  sessions: number;
  running: number;
  pending: number;
  completed: number;
  failed: number;
  cancelled: number;
  resumable: number;
}

export interface ConsoleOverviewUsageLite {
  totalTokens: number;
  sevenDayTokens: number;
  todayTokens: number;
  lastHourTokens: number;
  peakHourlyTokens: number;
}

export interface ConsoleOverviewQualityLite {
  successRate: number;
  failureRate: number;
  terminalCount: number;
  missingTestCount: number;
  changedSessionCount: number;
}

export interface ConsoleOverviewServerLite {
  status: ServerHealthTone;
  sampledAt: string;
  cpuLoadPerCorePercent: number;
  memoryUsedPercent: number;
  maxDiskUsedPercent: number;
  processRssBytes: number;
  riskCount: number;
  degraded: boolean;
}

export interface ConsoleOverviewSuggestion {
  id: string;
  title: string;
  detail: string;
  tone: ConsoleOverviewTone;
}

export interface BuildConsoleOverviewInput {
  now?: Date;
  sessions: RemoteSession[];
  summaries?: Record<string, SessionSummary | undefined>;
  tokenTotals?: Record<string, number | undefined>;
  usageLedgerSummary: UsageLedgerSummary;
  serverHealth: ServerHealthSnapshot;
}

export function buildConsoleOverview(
  input: BuildConsoleOverviewInput,
): ConsoleOverview {
  const now = input.now ?? new Date();
  const visibleSessions = input.sessions.filter((session) => isVisibleUserSession(session));
  const quality = buildConsoleQualityAnalytics({
    now,
    sessions: visibleSessions,
    summaries: input.summaries,
    tokenTotals: input.tokenTotals,
  });
  const counts = buildCounts(visibleSessions, input.summaries);
  const serverLite = buildServerLite(input.serverHealth);
  const suggestions = buildSuggestions({
    counts,
    qualityLite: {
      successRate: quality.rates.successRate,
      failureRate: quality.rates.failureRate,
      terminalCount: quality.rates.terminalCount,
      missingTestCount: quality.validationStats.missingTestCount,
      changedSessionCount: quality.validationStats.changedSessionCount,
    },
    serverHealth: input.serverHealth,
  });
  const status = overallTone([
    serverTone(input.serverHealth.status),
    counts.failed > 0 ? "risk" : "ok",
    counts.pending > 0 ? "attention" : "ok",
    quality.validationStats.missingTestCount > 0 ? "attention" : "ok",
  ]);

  return {
    generatedAt: now.toISOString(),
    counts,
    health: {
      status,
      label: status === "risk" ? "存在风险" : status === "attention" ? "需要关注" : "运行正常",
      riskCount: suggestions.filter((item) => item.tone === "risk").length,
    },
    usageLite: {
      totalTokens: input.usageLedgerSummary.totalTokens,
      sevenDayTokens: input.usageLedgerSummary.sevenDayTokens,
      todayTokens: input.usageLedgerSummary.todayTokens,
      lastHourTokens: input.usageLedgerSummary.lastHourTokens,
      peakHourlyTokens: input.usageLedgerSummary.peakHourlyTokens,
    },
    qualityLite: {
      successRate: quality.rates.successRate,
      failureRate: quality.rates.failureRate,
      terminalCount: quality.rates.terminalCount,
      missingTestCount: quality.validationStats.missingTestCount,
      changedSessionCount: quality.validationStats.changedSessionCount,
    },
    serverLite,
    suggestions,
  };
}

function buildCounts(
  sessions: RemoteSession[],
  summaries: Record<string, SessionSummary | undefined> | undefined,
): ConsoleOverviewCounts {
  return {
    sessions: sessions.length,
    running: sessions.filter((session) => session.status === "running" || session.status === "starting").length,
    pending: sessions.filter((session) => {
      const summary = summaries?.[session.id];
      return session.status === "waiting-approval"
        || (summary?.pendingApprovalCount ?? 0) > 0
        || (summary?.pendingInputCount ?? 0) > 0;
    }).length,
    completed: sessions.filter((session) => session.status === "completed").length,
    failed: sessions.filter((session) => session.status === "failed").length,
    cancelled: sessions.filter((session) => session.status === "cancelled").length,
    resumable: sessions.filter((session) => session.canResume && session.resumeStatus === "resumable").length,
  };
}

function buildServerLite(serverHealth: ServerHealthSnapshot): ConsoleOverviewServerLite {
  return {
    status: serverHealth.status,
    sampledAt: serverHealth.sampledAt,
    cpuLoadPerCorePercent: serverHealth.cpu.loadPerCorePercent,
    memoryUsedPercent: serverHealth.memory.usedPercent,
    maxDiskUsedPercent: serverHealth.disks.reduce((max, disk) => Math.max(max, disk.usedPercent), 0),
    processRssBytes: serverHealth.memory.process.rssBytes,
    riskCount: serverHealth.risks.length,
    degraded: serverHealth.degraded,
  };
}

function buildSuggestions(input: {
  counts: ConsoleOverviewCounts;
  qualityLite: ConsoleOverviewQualityLite;
  serverHealth: ServerHealthSnapshot;
}): ConsoleOverviewSuggestion[] {
  const suggestions: ConsoleOverviewSuggestion[] = [];
  if (input.serverHealth.status === "risk") {
    suggestions.push({
      id: "server-risk",
      title: "服务器存在风险",
      detail: input.serverHealth.risks[0]?.detail || "服务器探针发现风险项。",
      tone: "risk",
    });
  } else if (input.serverHealth.status === "attention" || input.serverHealth.degraded) {
    suggestions.push({
      id: "server-attention",
      title: "服务器需要关注",
      detail: input.serverHealth.risks[0]?.detail || "部分服务器探针处于降级状态。",
      tone: "attention",
    });
  }
  if (input.counts.pending > 0) {
    suggestions.push({
      id: "pending",
      title: "处理待办",
      detail: `${input.counts.pending} 个任务正在等待授权或输入。`,
      tone: "attention",
    });
  }
  if (input.counts.failed > 0) {
    suggestions.push({
      id: "failed",
      title: "复盘失败任务",
      detail: `${input.counts.failed} 个任务处于失败状态。`,
      tone: "risk",
    });
  }
  if (input.qualityLite.missingTestCount > 0) {
    suggestions.push({
      id: "missing-tests",
      title: "补齐验证",
      detail: `${input.qualityLite.missingTestCount} 个有改动任务未发现测试命令。`,
      tone: "attention",
    });
  }
  if (suggestions.length === 0) {
    suggestions.push({
      id: "stable",
      title: "状态稳定",
      detail: "当前没有明显阻塞、失败或服务器风险。",
      tone: "ok",
    });
  }
  return suggestions.slice(0, 5);
}

function serverTone(tone: ServerHealthTone): ConsoleQualityTone {
  return tone;
}

function overallTone(tones: ConsoleOverviewTone[]): ConsoleOverviewTone {
  if (tones.includes("risk")) {
    return "risk";
  }
  if (tones.includes("attention")) {
    return "attention";
  }
  return "ok";
}
