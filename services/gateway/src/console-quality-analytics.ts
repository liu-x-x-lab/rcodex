import {
  isVisibleUserSession,
  type RemoteSession,
  type SessionProvider,
  type SessionStatus,
} from "./session.js";
import type { SessionSummary } from "./session-summary.js";

export type ConsoleQualityTone = "ok" | "attention" | "risk";

export interface ConsoleQualityAnalytics {
  generatedAt: string;
  rates: ConsoleQualityRates;
  durationStats: ConsoleDurationStats;
  validationStats: ConsoleValidationStats;
  riskySessions: ConsoleRiskySessionRow[];
  workspaces: ConsoleQualityGroupRow[];
  providers: ConsoleQualityGroupRow[];
  models: ConsoleQualityGroupRow[];
}

export interface ConsoleQualityRates {
  sessionCount: number;
  terminalCount: number;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  runningCount: number;
  pendingCount: number;
  resumableCount: number;
  successRate: number;
  failureRate: number;
  cancelRate: number;
}

export interface ConsoleDurationStats {
  sampleCount: number;
  averageSeconds: number;
  p50Seconds: number;
  p95Seconds: number;
  maxSeconds: number;
  maxSessionId: string;
}

export interface ConsoleValidationStats {
  changedSessionCount: number;
  verifiedSessionCount: number;
  missingTestCount: number;
  coverageRate: number;
}

export interface ConsoleRiskySessionRow {
  sessionId: string;
  title: string;
  workspacePath: string;
  status: SessionStatus;
  tone: ConsoleQualityTone;
  reasons: string[];
  tokenTotal: number;
  changedFilesCount: number;
  latestActivityAt: string;
}

export interface ConsoleQualityGroupRow {
  id: string;
  label: string;
  sublabel: string;
  sessionCount: number;
  terminalCount: number;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  runningCount: number;
  pendingCount: number;
  missingTestCount: number;
  successRate: number;
}

export interface BuildConsoleQualityAnalyticsInput {
  now?: Date;
  sessions: RemoteSession[];
  summaries?: Record<string, SessionSummary | undefined>;
  tokenTotals?: Record<string, number | undefined>;
  highTokenThreshold?: number;
}

interface DecoratedSession {
  session: RemoteSession;
  summary?: SessionSummary;
  tokenTotal: number;
  durationSeconds: number | undefined;
  terminal: boolean;
  pending: boolean;
  missingTest: boolean;
}

const DEFAULT_HIGH_TOKEN_THRESHOLD = 100_000;

export function buildConsoleQualityAnalytics(
  input: BuildConsoleQualityAnalyticsInput,
): ConsoleQualityAnalytics {
  const now = input.now ?? new Date();
  const highTokenThreshold = input.highTokenThreshold ?? DEFAULT_HIGH_TOKEN_THRESHOLD;
  const rows = input.sessions
    .filter((session) => isVisibleUserSession(session))
    .map((session): DecoratedSession => {
      const summary = input.summaries?.[session.id];
      const changedFilesCount = summary?.changedFilesCount ?? 0;
      return {
        session,
        summary,
        tokenTotal: Math.max(0, Math.trunc(input.tokenTotals?.[session.id] ?? 0)),
        durationSeconds: sessionDurationSeconds(session),
        terminal: isTerminal(session.status),
        pending: isPending(session, summary),
        missingTest: changedFilesCount > 0 && !summary?.latestTest,
      };
    });

  return {
    generatedAt: now.toISOString(),
    rates: buildRates(rows),
    durationStats: buildDurationStats(rows),
    validationStats: buildValidationStats(rows),
    riskySessions: buildRiskySessions(rows, highTokenThreshold),
    workspaces: buildGroupRows(rows, (row) => ({
      id: row.session.workspacePath,
      label: workspaceName(row.session.workspacePath),
      sublabel: row.session.workspacePath,
    })),
    providers: buildGroupRows(rows, (row) => ({
      id: row.session.provider ?? "unknown",
      label: providerLabel(row.session.provider),
      sublabel: "provider",
    })),
    models: buildGroupRows(rows, (row) => {
      const model = row.session.modelLabel || row.session.modelOverride || "未记录模型";
      return {
        id: model,
        label: model,
        sublabel: providerLabel(row.session.provider),
      };
    }),
  };
}

function buildRates(rows: DecoratedSession[]): ConsoleQualityRates {
  const terminalRows = rows.filter((row) => row.terminal);
  const completedCount = terminalRows.filter((row) => row.session.status === "completed").length;
  const failedCount = terminalRows.filter((row) => row.session.status === "failed").length;
  const cancelledCount = terminalRows.filter((row) => row.session.status === "cancelled").length;
  const terminalCount = terminalRows.length;

  return {
    sessionCount: rows.length,
    terminalCount,
    completedCount,
    failedCount,
    cancelledCount,
    runningCount: rows.filter((row) => row.session.status === "running" || row.session.status === "starting").length,
    pendingCount: rows.filter((row) => row.pending).length,
    resumableCount: rows.filter((row) => row.session.canResume && row.session.resumeStatus === "resumable").length,
    successRate: percent(completedCount, terminalCount),
    failureRate: percent(failedCount, terminalCount),
    cancelRate: percent(cancelledCount, terminalCount),
  };
}

function buildDurationStats(rows: DecoratedSession[]): ConsoleDurationStats {
  const samples = rows
    .map((row) => ({
      sessionId: row.session.id,
      durationSeconds: row.durationSeconds,
    }))
    .filter((item): item is { sessionId: string; durationSeconds: number } => (
      typeof item.durationSeconds === "number"
      && Number.isFinite(item.durationSeconds)
      && item.durationSeconds >= 0
    ))
    .sort((left, right) => left.durationSeconds - right.durationSeconds);

  const max = samples.at(-1);
  return {
    sampleCount: samples.length,
    averageSeconds: samples.length > 0
      ? Math.round(samples.reduce((total, item) => total + item.durationSeconds, 0) / samples.length)
      : 0,
    p50Seconds: percentile(samples.map((item) => item.durationSeconds), 0.5),
    p95Seconds: percentile(samples.map((item) => item.durationSeconds), 0.95),
    maxSeconds: max?.durationSeconds ?? 0,
    maxSessionId: max?.sessionId ?? "",
  };
}

function buildValidationStats(rows: DecoratedSession[]): ConsoleValidationStats {
  const changedRows = rows.filter((row) => (row.summary?.changedFilesCount ?? 0) > 0);
  const verifiedSessionCount = changedRows.filter((row) => Boolean(row.summary?.latestTest)).length;
  const missingTestCount = changedRows.length - verifiedSessionCount;
  return {
    changedSessionCount: changedRows.length,
    verifiedSessionCount,
    missingTestCount,
    coverageRate: percent(verifiedSessionCount, changedRows.length),
  };
}

function buildRiskySessions(
  rows: DecoratedSession[],
  highTokenThreshold: number,
): ConsoleRiskySessionRow[] {
  return rows
    .map((row): ConsoleRiskySessionRow | undefined => {
      const reasons: string[] = [];
      const changedFilesCount = row.summary?.changedFilesCount ?? 0;
      if (row.session.status === "failed") {
        reasons.push("失败");
      }
      if (row.session.canResume && row.session.resumeStatus === "resumable") {
        reasons.push("可继续");
      }
      if (row.pending) {
        reasons.push("待处理");
      }
      if (row.missingTest) {
        reasons.push("缺少验证");
      }
      if (row.summary?.hasLargeDiff || changedFilesCount >= 8 || (row.summary?.insertions ?? 0) + (row.summary?.deletions ?? 0) >= 800) {
        reasons.push("改动较大");
      }
      if (row.tokenTotal >= highTokenThreshold && row.tokenTotal > 0) {
        reasons.push("高消耗");
      }
      if (reasons.length === 0) {
        return undefined;
      }
      return {
        sessionId: row.session.id,
        title: displayTitle(row.session),
        workspacePath: row.session.workspacePath,
        status: row.session.status,
        tone: reasons.includes("失败") || reasons.includes("改动较大") ? "risk" : "attention",
        reasons,
        tokenTotal: row.tokenTotal,
        changedFilesCount,
        latestActivityAt: latestActivityAt(row.session),
      };
    })
    .filter((row): row is ConsoleRiskySessionRow => Boolean(row))
    .sort((left, right) => riskPriority(right) - riskPriority(left) || Date.parse(right.latestActivityAt) - Date.parse(left.latestActivityAt));
}

function buildGroupRows(
  rows: DecoratedSession[],
  groupFor: (row: DecoratedSession) => Pick<ConsoleQualityGroupRow, "id" | "label" | "sublabel">,
): ConsoleQualityGroupRow[] {
  const groups = new Map<string, ConsoleQualityGroupRow>();
  for (const row of rows) {
    const group = groupFor(row);
    const existing = groups.get(group.id) ?? {
      id: group.id,
      label: group.label,
      sublabel: group.sublabel,
      sessionCount: 0,
      terminalCount: 0,
      completedCount: 0,
      failedCount: 0,
      cancelledCount: 0,
      runningCount: 0,
      pendingCount: 0,
      missingTestCount: 0,
      successRate: 0,
    };
    existing.sessionCount += 1;
    existing.terminalCount += row.terminal ? 1 : 0;
    existing.completedCount += row.session.status === "completed" ? 1 : 0;
    existing.failedCount += row.session.status === "failed" ? 1 : 0;
    existing.cancelledCount += row.session.status === "cancelled" ? 1 : 0;
    existing.runningCount += row.session.status === "running" || row.session.status === "starting" ? 1 : 0;
    existing.pendingCount += row.pending ? 1 : 0;
    existing.missingTestCount += row.missingTest ? 1 : 0;
    groups.set(group.id, existing);
  }

  for (const group of groups.values()) {
    group.successRate = percent(group.completedCount, group.terminalCount);
  }

  return [...groups.values()].sort((left, right) => (
    right.sessionCount - left.sessionCount
    || right.failedCount - left.failedCount
    || left.label.localeCompare(right.label)
  ));
}

function sessionDurationSeconds(session: RemoteSession): number | undefined {
  const direct = durationBetween(session.startedAt, session.finishedAt);
  if (direct !== undefined) {
    return direct;
  }
  return durationBetween(session.lastTurnStartedAt, session.lastTurnFinishedAt);
}

function durationBetween(start: string | undefined, end: string | undefined): number | undefined {
  const startMs = Date.parse(start ?? "");
  const endMs = Date.parse(end ?? "");
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return undefined;
  }
  return Math.round((endMs - startMs) / 1000);
}

function isTerminal(status: SessionStatus): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function isPending(
  session: RemoteSession,
  summary: SessionSummary | undefined,
): boolean {
  return session.status === "waiting-approval"
    || (summary?.pendingApprovalCount ?? 0) > 0
    || (summary?.pendingInputCount ?? 0) > 0;
}

function percentile(values: number[], ratio: number): number {
  if (values.length === 0) {
    return 0;
  }
  const index = Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * ratio) - 1));
  return values[index] ?? 0;
}

function percent(value: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return Math.round((value / total) * 1000) / 10;
}

function riskPriority(row: ConsoleRiskySessionRow): number {
  if (row.reasons.includes("失败")) {
    return 50;
  }
  if (row.reasons.includes("待处理")) {
    return 40;
  }
  if (row.reasons.includes("缺少验证")) {
    return 30;
  }
  if (row.reasons.includes("高消耗")) {
    return 20;
  }
  return 10;
}

function displayTitle(session: RemoteSession): string {
  return session.displayName?.trim()
    || session.latestPrompt?.trim()
    || session.title
    || session.prompt
    || session.id;
}

function latestActivityAt(session: RemoteSession): string {
  return session.lastTurnFinishedAt
    || session.lastTurnStartedAt
    || session.finishedAt
    || session.startedAt
    || session.lastUpdatedAt
    || session.createdAt;
}

function workspaceName(workspacePath: string): string {
  const parts = workspacePath.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? workspacePath;
}

function providerLabel(provider: SessionProvider | undefined): string {
  return provider ?? "unknown";
}
