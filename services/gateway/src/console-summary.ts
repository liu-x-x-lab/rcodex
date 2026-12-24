import type { ApprovalRequest, ApprovalRule } from "./approval.js";
import {
  deduplicateApprovalRules,
  deduplicatePendingApprovalRequests,
} from "./approval-dedupe.js";
import type { GatewayConfig } from "./config.js";
import type { InputRequest } from "./input-request.js";
import type { ProviderCapabilities } from "./provider-capabilities.js";
import type { RuntimeModelCatalog } from "./runtime-models.js";
import type { ModelReasoningCapabilities } from "./model-reasoning-capabilities.js";
import {
  buildConsoleSessionAggregation,
  resolveConsoleModelUsage,
} from "./console-session-aggregation.js";
import {
  isInternalManagedSession,
  isUserArchivedSession,
  isVisibleUserSession,
  type RemoteSession,
  type SessionProvider,
  type SessionStatus,
} from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { buildSessionSummary, type SessionSummary } from "./session-summary.js";
import type { AppCompatibilityStatus, GatewayUpdateStatus } from "./update-manifest.js";
import type { UsageLedgerSnapshot, UsageLedgerSummary } from "./usage-ledger.js";

export type ConsolePromptType =
  | "feature"
  | "fix"
  | "analysis"
  | "release"
  | "ui"
  | "ops"
  | "docs"
  | "other";

export type ConsoleHealthTone = "ok" | "attention" | "risk";

export interface ConsoleSessionRow {
  id: string;
  title: string;
  workspacePath: string;
  workspaceName: string;
  status: SessionStatus;
  statusLabel: string;
  provider: SessionProvider | "unknown";
  modelLabel: string;
  reasoningEffort: string;
  lastActivityAt: string;
  createdAt: string;
  canResume: boolean;
  pendingApprovalCount: number;
  pendingInputCount: number;
  tokenTotal: number;
  tokenLast: number;
  changedFilesCount: number;
  insertions: number;
  deletions: number;
  latestCommand: string;
  latestTest: string;
  nextAction: string;
  promptType: ConsolePromptType;
  promptTypeLabel: string;
  healthLabels: string[];
}

export interface ConsoleSummary {
  gateway: {
    name: string;
    version: string;
    timestamp: string;
    updateSourceUrl: string;
    gatewayUpdate: GatewayUpdateStatus | null;
    appCompatibility: AppCompatibilityStatus | null;
  };
  counts: {
    sessions: number;
    visibleSessions: number;
    running: number;
    waitingApproval: number;
    pendingInput: number;
    completed: number;
    failed: number;
    cancelled: number;
    resumable: number;
    hidden: number;
  };
  usage: UsageLedgerSummary;
  usagePeriods: ConsoleUsagePeriods;
  sessions?: ConsoleSessionRow[];
  usageRankings: {
    sessions: ConsoleRankingRow[];
    workspaces: ConsoleRankingRow[];
    providers: ConsoleRankingRow[];
    models: ConsoleRankingRow[];
  };
  workspaces: ConsoleWorkspaceRow[];
  models: {
    providers: Array<{
      provider: string;
      providerConfigId?: string;
      providerType?: string;
      label: string;
      enabled: boolean;
      defaultModel?: string;
      defaultModelSource: string;
      configuredCount: number;
      usedCount: number;
      capabilities?: ProviderCapabilities;
      models: Array<{
        id: string;
        label: string;
        source: string;
        supportedReasoningEfforts: string[];
        reasoning?: ModelReasoningCapabilities;
        supportedServiceTiers: string[];
        sessionCount: number;
        tokenTotal: number;
      }>;
    }>;
  };
  approvals: {
    pending: ConsoleApprovalRow[];
    rules: ConsoleApprovalRuleRow[];
    riskCount: number;
  };
  diagnostics: ConsoleDiagnosticItem[];
  suggestions: ConsoleSuggestion[];
}

export type ConsoleUsagePeriodKey = "today" | "7d" | "14d" | "30d" | "all";

export interface ConsoleUsagePeriodPoint {
  label: string;
  tokens: number;
}

export interface ConsoleUsagePeriodSummary {
  key: ConsoleUsagePeriodKey;
  label: string;
  totalTokens: number;
  sessionCount: number;
  averageTokens: number;
  peakTokens: number;
  peakLabel: string;
  points: ConsoleUsagePeriodPoint[];
}

export type ConsoleUsagePeriods = Record<ConsoleUsagePeriodKey, ConsoleUsagePeriodSummary>;

export interface ConsoleRankingRow {
  id: string;
  label: string;
  sublabel: string;
  count: number;
  tokenTotal: number;
}

export interface ConsoleWorkspaceRow extends ConsoleRankingRow {
  running: number;
  pending: number;
  failed: number;
  completed: number;
  latestActivityAt: string;
  promptTypes: Array<{ type: ConsolePromptType; label: string; count: number }>;
  topModel: string;
  latestSessionId?: string;
  latestSessionTitle?: string;
  latestSessionCanResume?: boolean;
}

export interface ConsoleApprovalRow {
  id: string;
  sessionId: string;
  title: string;
  workspacePath: string;
  requestMethod: string;
  summary: string;
  command: string;
  createdAt: string;
  riskLevel: ConsoleHealthTone;
  riskLabel: string;
}

export interface ConsoleApprovalRuleRow {
  id: string;
  workspacePath: string;
  workspaceName: string;
  requestMethod: string;
  commandPreview: string;
  createdAt: string;
  riskLevel: ConsoleHealthTone;
  riskLabel: string;
}

export interface ConsoleDiagnosticItem {
  id: string;
  label: string;
  value: string;
  tone: ConsoleHealthTone;
  detail: string;
}

export interface ConsoleSuggestion {
  id: string;
  title: string;
  detail: string;
  tone: ConsoleHealthTone;
}

export interface ConsoleProviderDiagnostics {
  codex?: {
    enabled?: boolean;
    command?: string;
    appServerPort?: number;
  };
  claudeCode?: {
    enabled?: boolean;
    command?: string;
    available?: boolean;
    version?: string;
    homePath?: string;
    permissionMode?: string;
    autoApprove?: boolean;
    error?: string;
  };
}

export interface BuildConsoleSummaryInput {
  config: GatewayConfig;
  now?: Date;
  sessions: RemoteSession[];
  listApprovals: (sessionId: string) => ApprovalRequest[];
  listInputRequests: (sessionId: string) => InputRequest[];
  listEvents?: (sessionId: string) => SessionTimelineEntry[];
  approvalRules: ApprovalRule[];
  usageLedgerSummary: UsageLedgerSummary;
  usageLedgerSnapshot: UsageLedgerSnapshot;
  modelCatalog: RuntimeModelCatalog;
  providerDiagnostics: ConsoleProviderDiagnostics;
  updateSourceUrl: string;
  gatewayUpdate: GatewayUpdateStatus | null;
  appCompatibility: AppCompatibilityStatus | null;
  includeSessionRows?: boolean;
}

interface DecoratedSession {
  session: RemoteSession;
  approvals: ApprovalRequest[];
  inputRequests: InputRequest[];
  summary: SessionSummary;
  tokenTotal: number;
  tokenLast: number;
  promptType: ConsolePromptType;
  healthLabels: string[];
}

const DEFAULT_AUTH_USERNAME = "admin";

const PROMPT_TYPE_LABELS: Record<ConsolePromptType, string> = {
  feature: "新功能",
  fix: "修复",
  analysis: "分析",
  release: "发布",
  ui: "UI",
  ops: "运维",
  docs: "文档",
  other: "其他",
};

export function classifyPromptType(prompt: string): ConsolePromptType {
  const normalized = prompt.toLowerCase();
  if (/(发版|构建|打包|发布|push|docker|镜像|release|build)/i.test(normalized)) {
    return "release";
  }
  if (/(界面|布局|颜色|按钮|样式|首页|设计|ui|ux|css)/i.test(normalized)) {
    return "ui";
  }
  if (/(修复|报错|bug|不生效|异常|失败|crash|error)/i.test(normalized)) {
    return "fix";
  }
  if (/(gateway|部署|服务器|ssh|隧道|docker|nginx|端口|运维)/i.test(normalized)) {
    return "ops";
  }
  if (/(文档|readme|说明|日志|设计文档|docs?)/i.test(normalized)) {
    return "docs";
  }
  if (/(分析|看看|梳理|解释|评估|review|检查)/i.test(normalized)) {
    return "analysis";
  }
  if (/(新增|实现|支持|做一个|加一个|完善|开发|功能)/i.test(normalized)) {
    return "feature";
  }
  return "other";
}

function workspaceName(workspacePath: string): string {
  const parts = workspacePath.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? workspacePath;
}

function displayTitle(session: RemoteSession): string {
  return session.displayName?.trim() || session.latestPrompt?.trim() || session.title || session.prompt || "未命名任务";
}

function lastActivityAt(session: RemoteSession): string {
  return session.lastTurnFinishedAt
    || session.lastTurnStartedAt
    || session.finishedAt
    || session.startedAt
    || session.lastUpdatedAt
    || session.createdAt;
}

function tokenForSession(snapshot: UsageLedgerSnapshot, sessionId: string): { total: number; last: number } {
  const usage = snapshot.sessions?.[sessionId];
  return {
    total: Math.max(0, Math.trunc(usage?.rawTotalTokens || usage?.totalTokens || 0)),
    last: Math.max(0, Math.trunc(usage?.rawLastTokens || usage?.lastTokens || 0)),
  };
}

function statusPriority(session: DecoratedSession): number {
  if (session.summary.pendingApprovalCount > 0 || session.summary.pendingInputCount > 0) {
    return 60;
  }
  if (session.session.status === "running" || session.session.status === "starting") {
    return 50;
  }
  if (session.session.status === "failed") {
    return 40;
  }
  if (session.session.canResume && session.session.resumeStatus === "resumable") {
    return 30;
  }
  if (session.session.status === "completed") {
    return 20;
  }
  return 10;
}

function isDangerousCommand(command: string): boolean {
  return /\brm\s+-rf\b|\bsudo\b|curl\b[^|]*\|\s*sh|wget\b[^|]*\|\s*sh|\bchmod\s+777\b|\/etc\/|\/usr\/|\/bin\/|\/var\/lib\//i
    .test(command);
}

function approvalRisk(command: string): { tone: ConsoleHealthTone; label: string } {
  if (!command.trim()) {
    return { tone: "attention", label: "缺少命令摘要" };
  }
  if (isDangerousCommand(command)) {
    return { tone: "risk", label: "高风险命令" };
  }
  return { tone: "ok", label: "常规授权" };
}

function buildHealthLabels(session: RemoteSession, summary: SessionSummary, tokenTotal: number, highUsageThreshold: number): string[] {
  const labels: string[] = [];
  if (summary.pendingApprovalCount > 0 || summary.pendingInputCount > 0) {
    labels.push("待处理");
  }
  if (session.status === "running" || session.status === "starting") {
    labels.push("执行中");
  }
  if (session.status === "failed") {
    labels.push("失败");
  }
  if (session.canResume && session.resumeStatus === "resumable") {
    labels.push("可继续");
  }
  if (summary.changedFilesCount > 0 && !summary.latestTest) {
    labels.push("缺少验证");
  }
  if (summary.hasLargeDiff || summary.changedFilesCount >= 8 || summary.insertions + summary.deletions >= 800) {
    labels.push("改动较大");
  }
  if (tokenTotal > 0 && tokenTotal >= highUsageThreshold) {
    labels.push("高消耗");
  }
  return labels.length > 0 ? labels : ["正常"];
}

function addRanking(map: Map<string, ConsoleRankingRow>, key: string, label: string, sublabel: string, tokenTotal: number): void {
  const existing = map.get(key);
  if (existing) {
    existing.count += 1;
    existing.tokenTotal += tokenTotal;
    return;
  }
  map.set(key, {
    id: key,
    label,
    sublabel,
    count: 1,
    tokenTotal,
  });
}

function sortedRankings(map: Map<string, ConsoleRankingRow>, limit = 10): ConsoleRankingRow[] {
  return [...map.values()]
    .sort((left, right) => right.tokenTotal - left.tokenTotal || right.count - left.count || left.label.localeCompare(right.label))
    .slice(0, limit);
}

function dayKey(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dayLabel(date: Date): string {
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function hourLabel(date: Date): string {
  return `${date.getHours()}:00`;
}

function periodStart(todayStart: Date, key: ConsoleUsagePeriodKey): number {
  if (key === "all") {
    return Number.NEGATIVE_INFINITY;
  }
  if (key === "today") {
    return todayStart.getTime();
  }
  const days = key === "7d" ? 7 : key === "14d" ? 14 : 30;
  const start = new Date(todayStart);
  start.setDate(start.getDate() - (days - 1));
  return start.getTime();
}

function buildEmptyPeriodPoints(now: Date, key: ConsoleUsagePeriodKey, firstHourMs: number | undefined): ConsoleUsagePeriodPoint[] {
  if (key === "today") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const points: ConsoleUsagePeriodPoint[] = [];
    for (let hour = 0; hour <= now.getHours(); hour += 1) {
      const date = new Date(start);
      date.setHours(hour, 0, 0, 0);
      points.push({ label: hourLabel(date), tokens: 0 });
    }
    return points;
  }

  const days = key === "7d" ? 7 : key === "14d" ? 14 : key === "30d" ? 30 : 0;
  if (days > 0) {
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const points: ConsoleUsagePeriodPoint[] = [];
    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const date = new Date(today);
      date.setDate(date.getDate() - offset);
      points.push({ label: dayLabel(date), tokens: 0 });
    }
    return points;
  }

  if (firstHourMs === undefined) {
    return [];
  }
  const first = new Date(firstHourMs);
  first.setHours(0, 0, 0, 0);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const points: ConsoleUsagePeriodPoint[] = [];
  for (let time = first.getTime(); time <= today.getTime(); time += 24 * 60 * 60 * 1000) {
    points.push({ label: dayLabel(new Date(time)), tokens: 0 });
  }
  return points;
}

function buildUsagePeriods(snapshot: UsageLedgerSnapshot, now: Date): ConsoleUsagePeriods {
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const rawBuckets = Object.entries(snapshot.rawHourlyBuckets ?? snapshot.hourlyBuckets ?? {})
    .map(([hour, tokens]) => ({ hour, time: Date.parse(hour), tokens: Math.max(0, Math.trunc(tokens || 0)) }))
    .filter((entry) => Number.isFinite(entry.time))
    .sort((left, right) => left.time - right.time);
  const firstHourMs = rawBuckets[0]?.time;
  const sessionEntries = Object.values(snapshot.sessions ?? {})
    .map((session) => ({
      updatedAt: Date.parse(session.updatedAt),
      tokens: Math.max(0, Math.trunc(session.rawTotalTokens || session.totalTokens || 0)),
    }))
    .filter((session) => session.tokens > 0 && Number.isFinite(session.updatedAt));

  const buildPeriod = (key: ConsoleUsagePeriodKey, label: string): ConsoleUsagePeriodSummary => {
    const startMs = periodStart(todayStart, key);
    const buckets = rawBuckets.filter((entry) => entry.time >= startMs);
    const pointMap = new Map<string, ConsoleUsagePeriodPoint>();
    for (const point of buildEmptyPeriodPoints(now, key, firstHourMs)) {
      pointMap.set(point.label, point);
    }

    for (const bucket of buckets) {
      const date = new Date(bucket.time);
      const labelText = key === "today" ? hourLabel(date) : dayLabel(date);
      const point = pointMap.get(labelText) ?? { label: labelText, tokens: 0 };
      point.tokens += bucket.tokens;
      pointMap.set(labelText, point);
    }

    const points = [...pointMap.values()];
    const totalTokens = buckets.reduce((total, bucket) => total + bucket.tokens, 0);
    const sessionCount = sessionEntries.filter((session) => session.updatedAt >= startMs).length;
    const peakPoint = points.reduce<ConsoleUsagePeriodPoint | undefined>((peak, point) => (
      !peak || point.tokens > peak.tokens ? point : peak
    ), undefined);
    return {
      key,
      label,
      totalTokens,
      sessionCount,
      averageTokens: sessionCount > 0 ? Math.round(totalTokens / sessionCount) : 0,
      peakTokens: peakPoint?.tokens ?? 0,
      peakLabel: peakPoint?.label ?? "--",
      points,
    };
  };

  return {
    today: buildPeriod("today", "Today"),
    "7d": buildPeriod("7d", "7 天"),
    "14d": buildPeriod("14d", "14 天"),
    "30d": buildPeriod("30d", "30 天"),
    all: buildPeriod("all", "All"),
  };
}

function buildDiagnostics(input: BuildConsoleSummaryInput): ConsoleDiagnosticItem[] {
  const diagnostics: ConsoleDiagnosticItem[] = [];
  const claude = input.providerDiagnostics.claudeCode;
  const codex = input.providerDiagnostics.codex;

  diagnostics.push({
    id: "codex",
    label: "Codex Provider",
    value: codex?.enabled === false ? "未启用" : "已启用",
    tone: codex?.enabled === false ? "risk" : "ok",
    detail: `命令：${codex?.command || input.config.codexCommandDisplay}，App Server 端口：${codex?.appServerPort ?? input.config.codexAppServerPort}`,
  });

  diagnostics.push({
    id: "claude-code",
    label: "Claude Code Provider",
    value: claude?.enabled ? (claude.available ? "可用" : "不可用") : "未启用",
    tone: claude?.enabled && !claude.available ? "risk" : "ok",
    detail: claude?.enabled
      ? `命令：${claude.command || input.config.claudeCommand}，权限：${claude.permissionMode || input.config.claudePermissionMode}${claude.error ? `，错误：${claude.error}` : ""}`
      : "当前未启用 Claude Code。",
  });

  diagnostics.push({
    id: "allowed-roots",
    label: "文件根目录",
    value: input.config.allowedFilesystemRoots.length > 0 ? `${input.config.allowedFilesystemRoots.length} 个根目录` : "未配置",
    tone: input.config.allowedFilesystemRoots.length === 0 || input.config.allowedFilesystemRoots.includes("/") ? "risk" : "ok",
    detail: input.config.allowedFilesystemRoots.join(" / ") || "没有允许访问的工作区根目录。",
  });

  diagnostics.push({
    id: "gateway-update",
    label: "Gateway 升级",
    value: input.gatewayUpdate?.hasUpdate ? `有新版本 ${input.gatewayUpdate.latestVersion}` : "当前版本正常",
    tone: input.gatewayUpdate?.hasUpdate ? "attention" : "ok",
    detail: input.gatewayUpdate?.upgradeDocUrl || input.updateSourceUrl || "使用本地版本清单。",
  });

  const credentialWarnings = [
    input.config.authUsername === DEFAULT_AUTH_USERNAME ? "用户名" : "",
    input.config.authPasswordGenerated ? "临时密码" : "",
    input.config.authTokenGenerated ? "临时 Token" : "",
  ].filter(Boolean);
  diagnostics.push({
    id: "auth-defaults",
    label: "登录凭证",
    value: credentialWarnings.length > 0 ? "需要检查" : "已自定义",
    tone: credentialWarnings.length > 0 ? "risk" : "ok",
    detail: credentialWarnings.length > 0
      ? `${credentialWarnings.join("、")}尚未持久配置，公网部署前必须执行 setup 并确认登录凭据。`
      : "用户名、密码和 token 已覆盖默认值。",
  });

  return diagnostics;
}

function buildSuggestions(input: {
  sessions: DecoratedSession[];
  diagnostics: ConsoleDiagnosticItem[];
  approvals: ConsoleApprovalRuleRow[];
  usage: UsageLedgerSummary;
}): ConsoleSuggestion[] {
  const suggestions: ConsoleSuggestion[] = [];
  const pending = input.sessions.filter((item) => item.summary.pendingApprovalCount > 0 || item.summary.pendingInputCount > 0).length;
  const failed = input.sessions.filter((item) => item.session.status === "failed").length;
  const missingTests = input.sessions.filter((item) => item.healthLabels.includes("缺少验证")).length;
  const riskDiagnostics = input.diagnostics.filter((item) => item.tone === "risk");
  const riskRules = input.approvals.filter((item) => item.riskLevel === "risk").length;

  if (pending > 0) {
    suggestions.push({
      id: "pending",
      title: "先处理阻塞任务",
      detail: `当前有 ${pending} 个任务存在授权或输入阻塞，优先处理可以恢复队列吞吐。`,
      tone: "attention",
    });
  }
  if (failed > 0) {
    suggestions.push({
      id: "failed",
      title: "复盘失败任务",
      detail: `当前有 ${failed} 个失败任务，建议先看最新命令和诊断事件，再决定继续还是拆分。`,
      tone: "risk",
    });
  }
  if (missingTests > 0) {
    suggestions.push({
      id: "tests",
      title: "补齐验证闭环",
      detail: `${missingTests} 个任务产生了文件改动但没有观察到测试命令，建议补充验收命令。`,
      tone: "attention",
    });
  }
  if (riskDiagnostics.length > 0) {
    suggestions.push({
      id: "diagnostics",
      title: "处理配置风险",
      detail: `体检发现 ${riskDiagnostics.length} 个风险项，优先处理默认凭证、provider 不可用或文件根目录过宽。`,
      tone: "risk",
    });
  }
  if (riskRules > 0) {
    suggestions.push({
      id: "approval-risk",
      title: "收敛高风险授权规则",
      detail: `自动授权规则中有 ${riskRules} 条包含高风险命令信号，建议人工复核。`,
      tone: "risk",
    });
  }
  if (input.usage.lastHourTokens > 0 && input.usage.lastHourTokens >= input.usage.peakHourlyTokens * 0.7) {
    suggestions.push({
      id: "usage",
      title: "关注最近 token 峰值",
      detail: "最近 1 小时用量接近当前窗口峰值，长任务建议拆分为更小的验证闭环。",
      tone: "attention",
    });
  }
  if (suggestions.length === 0) {
    suggestions.push({
      id: "stable",
      title: "当前状态稳定",
      detail: "没有明显阻塞、配置风险或异常用量，可以继续按当前节奏推进任务。",
      tone: "ok",
    });
  }
  return suggestions;
}

type SharedSummary = Pick<ConsoleSummary, "gateway" | "workspaces" | "models" | "diagnostics">;
type CompactSummary = SharedSummary & { approvals: { pendingCount: number } };

export function buildConsoleSummary(input: BuildConsoleSummaryInput): ConsoleSummary;
export function buildConsoleSummary(input: BuildConsoleSummaryInput, compact: boolean): CompactSummary | ConsoleSummary;
export function buildConsoleSummary(input: BuildConsoleSummaryInput, compact = false): CompactSummary | ConsoleSummary {
  const now = input.now ?? new Date();
  const visibleSessions = input.sessions.filter((session) => isVisibleUserSession(session));
  const tokenTotals = compact ? [] : visibleSessions.map((session) => tokenForSession(input.usageLedgerSnapshot, session.id).total).filter((value) => value > 0);
  const highUsageThreshold = Math.max(100000, Math.round(tokenTotals.sort((left, right) => left - right)[Math.floor(tokenTotals.length * 0.8)] ?? 0));

  const decoratedSessions: DecoratedSession[] = visibleSessions.map((session) => {
    // 汇总层保留防御性去重，避免异常导入或旧进程数据污染页面统计。
    const approvals = deduplicatePendingApprovalRequests(input.listApprovals(session.id));
    const inputRequests = input.listInputRequests(session.id);
    // /console 总览只展示轻量状态；历史事件由单会话接口按需读取，避免页面打开时扫描所有 JSONL。
    const events = input.listEvents?.(session.id) ?? [];
    const summary = buildSessionSummary({ session, approvals, inputRequests, events });
    const tokens = tokenForSession(input.usageLedgerSnapshot, session.id);
    const promptType = classifyPromptType(displayTitle(session));
    return {
      session,
      approvals,
      inputRequests,
      summary,
      tokenTotal: tokens.total,
      tokenLast: tokens.last,
      promptType,
      healthLabels: compact ? [] : buildHealthLabels(session, summary, tokens.total, highUsageThreshold),
    };
  });

  const sessionRows = decoratedSessions
    .sort((left, right) => statusPriority(right) - statusPriority(left) || Date.parse(lastActivityAt(right.session)) - Date.parse(lastActivityAt(left.session)))
    .map((item): ConsoleSessionRow => ({
      id: item.session.id,
      title: displayTitle(item.session),
      workspacePath: item.session.workspacePath,
      workspaceName: workspaceName(item.session.workspacePath),
      status: item.session.status,
      statusLabel: item.summary.statusLabel,
      provider: item.session.provider ?? "unknown",
      modelLabel: item.session.modelLabel || item.session.modelOverride || "",
      reasoningEffort: item.session.reasoningEffort || "",
      lastActivityAt: lastActivityAt(item.session),
      createdAt: item.session.createdAt,
      canResume: Boolean(item.session.canResume && item.session.resumeStatus === "resumable"),
      pendingApprovalCount: item.summary.pendingApprovalCount,
      pendingInputCount: item.summary.pendingInputCount,
      tokenTotal: item.tokenTotal,
      tokenLast: item.tokenLast,
      changedFilesCount: item.summary.changedFilesCount,
      insertions: item.summary.insertions,
      deletions: item.summary.deletions,
      latestCommand: item.summary.latestCommand ?? "",
      latestTest: item.summary.latestTest ?? "",
      nextAction: item.summary.nextAction,
      promptType: item.promptType,
      promptTypeLabel: PROMPT_TYPE_LABELS[item.promptType],
      healthLabels: item.healthLabels,
    }));

  const sessionRanking = new Map<string, ConsoleRankingRow>();
  const workspaceRanking = new Map<string, ConsoleRankingRow>();
  const providerRanking = new Map<string, ConsoleRankingRow>();
  const modelRanking = new Map<string, ConsoleRankingRow>();
  const workspaceRows = new Map<string, ConsoleWorkspaceRow>();
  const sessionAggregation = buildConsoleSessionAggregation(sessionRows);

  for (const item of sessionRows) {
    if (!compact) {
      addRanking(sessionRanking, item.id, item.title, item.workspaceName, item.tokenTotal);
      addRanking(workspaceRanking, item.workspacePath, item.workspaceName, item.workspacePath, item.tokenTotal);
      addRanking(providerRanking, item.provider, item.provider, "provider", item.tokenTotal);
      const modelKey = item.modelLabel || "未记录模型";
      addRanking(modelRanking, modelKey, modelKey, item.provider, item.tokenTotal);
    }

    const workspace = workspaceRows.get(item.workspacePath) ?? {
      id: item.workspacePath,
      label: item.workspaceName,
      sublabel: item.workspacePath,
      count: 0,
      tokenTotal: 0,
      running: 0,
      pending: 0,
      failed: 0,
      completed: 0,
      latestActivityAt: item.lastActivityAt,
      promptTypes: [],
      topModel: "",
      latestSessionId: item.id,
      latestSessionTitle: item.title,
      latestSessionCanResume: item.canResume,
    };
    workspace.count += 1;
    workspace.tokenTotal += item.tokenTotal;
    workspace.running += item.status === "running" || item.status === "starting" ? 1 : 0;
    workspace.pending += item.pendingApprovalCount > 0 || item.pendingInputCount > 0 ? 1 : 0;
    workspace.failed += item.status === "failed" ? 1 : 0;
    workspace.completed += item.status === "completed" ? 1 : 0;
    if (Date.parse(item.lastActivityAt) > Date.parse(workspace.latestActivityAt)) {
      workspace.latestActivityAt = item.lastActivityAt;
      workspace.latestSessionId = item.id;
      workspace.latestSessionTitle = item.title;
      workspace.latestSessionCanResume = item.canResume;
    }
    const existingType = workspace.promptTypes.find((entry) => entry.type === item.promptType);
    if (existingType) {
      existingType.count += 1;
    } else {
      workspace.promptTypes.push({ type: item.promptType, label: item.promptTypeLabel, count: 1 });
    }
    workspaceRows.set(item.workspacePath, workspace);
  }

  for (const workspace of workspaceRows.values()) {
    workspace.promptTypes.sort((left, right) => right.count - left.count);
    workspace.topModel =
      sessionAggregation.workspaceTopModels.get(workspace.id) ?? "";
  }

  const modelProviders = input.modelCatalog.providers.map((provider) => {
    const rows = provider.models.map((model) => {
      const usage = resolveConsoleModelUsage(
        sessionAggregation,
        provider.provider,
        model.id,
        model.label,
      );
      return {
        id: model.id,
        label: model.label,
        source: model.source,
        supportedReasoningEfforts: [
          ...(model.supportedReasoningEfforts ?? []),
        ],
        ...(model.reasoning ? { reasoning: structuredClone(model.reasoning) } : {}),
        supportedServiceTiers: [
          ...(model.supportedServiceTiers ?? []),
        ],
        sessionCount: usage.sessionCount,
        tokenTotal: usage.tokenTotal,
      };
    });
    return {
      provider: provider.provider,
      providerConfigId: provider.providerConfigId,
      providerType: provider.providerType,
      label: provider.label,
      enabled: provider.enabled !== false,
      defaultModel: provider.defaultModel,
      defaultModelSource: provider.defaultModelSource,
      configuredCount: provider.models.length,
      usedCount: rows.filter((row) => row.sessionCount > 0).length,
      // 透传 Gateway 的 Provider 能力，Console 不再依赖本地兜底矩阵判断能否切换推理强度等配置。
      ...(provider.capabilities ? { capabilities: structuredClone(provider.capabilities) } : {}),
      models: rows.sort((left, right) => right.sessionCount - left.sessionCount || left.label.localeCompare(right.label)),
    };
  });

  const diagnostics = buildDiagnostics(input);
  const shared: SharedSummary = {
    gateway: {
      name: input.config.gatewayName,
      version: input.config.gatewayVersion,
      timestamp: now.toISOString(),
      updateSourceUrl: input.updateSourceUrl,
      gatewayUpdate: input.gatewayUpdate,
      appCompatibility: input.appCompatibility,
    },
    workspaces: [...workspaceRows.values()]
      .sort((left, right) => right.tokenTotal - left.tokenTotal || right.count - left.count || left.label.localeCompare(right.label)),
    models: { providers: modelProviders },
    diagnostics,
  };
  if (compact) {
    return { ...shared, approvals: { pendingCount: decoratedSessions.reduce((n, item) => n + item.summary.pendingApprovalCount, 0) } };
  }
  const approvals = buildConsoleApprovalDetails(decoratedSessions, input.approvalRules);
  const usage = input.usageLedgerSummary;
  return {
    ...shared,
    counts: {
      sessions: input.sessions.filter((session) => !isInternalManagedSession(session)).length,
      visibleSessions: visibleSessions.length,
      running: visibleSessions.filter((session) => session.status === "running" || session.status === "starting").length,
      waitingApproval: decoratedSessions.reduce((total, item) => total + item.summary.pendingApprovalCount, 0),
      pendingInput: decoratedSessions.reduce((total, item) => total + item.summary.pendingInputCount, 0),
      completed: visibleSessions.filter((session) => session.status === "completed").length,
      failed: visibleSessions.filter((session) => session.status === "failed").length,
      cancelled: visibleSessions.filter((session) => session.status === "cancelled").length,
      resumable: visibleSessions.filter((session) => session.canResume && session.resumeStatus === "resumable").length,
      hidden: input.sessions.filter((session) => isUserArchivedSession(session)).length,
    },
    usage,
    usagePeriods: buildUsagePeriods(input.usageLedgerSnapshot, now),
    ...(input.includeSessionRows === false ? {} : { sessions: sessionRows }),
    usageRankings: {
      sessions: sortedRankings(sessionRanking),
      workspaces: sortedRankings(workspaceRanking),
      providers: sortedRankings(providerRanking),
      models: sortedRankings(modelRanking),
    },
    approvals,
    suggestions: buildSuggestions({
      sessions: decoratedSessions,
      diagnostics,
      approvals: approvals.rules,
      usage,
    }),
  };
}

export function buildConsoleApprovalDetails(
  sessions: Pick<DecoratedSession, "session" | "approvals">[],
  approvalRules: ApprovalRule[],
): ConsoleSummary["approvals"] {
  const pending = sessions.flatMap(({ session, approvals }) =>
    approvals.filter((approval) => approval.status === "pending").map((approval) => {
      const risk = approvalRisk(approval.command || approval.summary || "");
      return {
        id: approval.id, sessionId: session.id, title: displayTitle(session), workspacePath: session.workspacePath,
        requestMethod: approval.requestMethod || "", summary: approval.summary, command: approval.command || "",
        createdAt: approval.createdAt, riskLevel: risk.tone, riskLabel: risk.label,
      };
    }));
  const rules = deduplicateApprovalRules(approvalRules).rules.map((rule) => {
    const risk = approvalRisk(rule.commandPreview || rule.requestMethod || "");
    return {
      id: rule.id, workspacePath: rule.workspacePath, workspaceName: workspaceName(rule.workspacePath),
      requestMethod: rule.requestMethod, commandPreview: rule.commandPreview || "", createdAt: rule.createdAt,
      riskLevel: risk.tone, riskLabel: risk.label,
    };
  }).sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
  return {
    pending, rules,
    riskCount: pending.filter((item) => item.riskLevel === "risk").length + rules.filter((item) => item.riskLevel === "risk").length,
  };
}
