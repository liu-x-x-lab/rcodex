import type { ApprovalRequest } from "./approval.js";
import type { InputRequest } from "./input-request.js";
import type { ServerMessage, SessionOutputPayload } from "./protocol.js";
import {
  isVisibleUserSession,
  type RemoteSession,
  type SessionStatus,
} from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type { UsageLedgerSummary } from "./usage-ledger.js";

export interface WidgetSessionSummary {
  id: string;
  title: string;
  workspacePath: string;
  workspaceName: string;
  status: SessionStatus;
  statusLabel: string;
  provider?: string;
  modelLabel?: string;
  lastActivityAt: string;
  activitySummary: string;
  pendingApprovalCount: number;
  pendingInputCount: number;
  pendingSummary: string;
  tokenUsage?: WidgetTokenUsage;
}

export interface WidgetTokenUsage {
  totalTokens: number;
  lastTokens: number;
  modelContextWindow: number;
  updatedAt: string;
}

export interface WidgetTokenTrendPoint {
  hour: string;
  tokens: number;
}

export interface WidgetOverlaySessionSummary {
  id: string;
  title: string;
  status: SessionStatus;
  lastActivityAt: string;
  resultMarker?: string;
  kind?: WidgetFocusKind;
  summary?: string;
}

export type WidgetFocusKind = "session" | "botgroup" | "taskbot";

export type WidgetPrimaryFocusStatus =
  | "waiting_approval"
  | "ask_user"
  | "pending_input"
  | "running"
  | "failed"
  | "idle";

export interface WidgetPrimaryFocus {
  kind: WidgetFocusKind;
  id: string;
  title: string;
  status: WidgetPrimaryFocusStatus;
  statusLabel: string;
  summary: string;
  badgeText?: string;
  lastActivityAt: string;
}

export interface WidgetGroupHighlight {
  id: string;
  name: string;
  activeCount: number;
  waitingApprovalCount: number;
  pendingAsk: boolean;
  summary: string;
}

export interface WidgetGroupSummary {
  total: number;
  activeGroups: number;
  activeWorkers: number;
  pendingAskCount: number;
  waitingApprovalCount: number;
  highlights: WidgetGroupHighlight[];
}

export interface WidgetActiveBotItem {
  id: string;
  name: string;
  running: boolean;
  action: string;
  todayTasks: number;
  todayFailed: number;
}

export interface WidgetBotSummary {
  activeBots: WidgetActiveBotItem[];
  total: number;
  running: number;
  activeToday: number;
  todayTasks: number;
  todayFailed: number;
  topActiveId?: string;
  topActiveName?: string;
  topActiveAction?: string;
}

/** Gateway 注入给 widget-summary 的协作群轻量只读快照（仅内存态 + 最新消息元数据）。 */
export interface WidgetGroupSnapshot {
  id: string;
  name: string;
  enabled: boolean;
  activeWorkerCount: number;
  activeWorkerSummary?: string;
  waitingApprovalCount: number;
  waitingApprovalSummary?: string;
  pendingAsk: boolean;
  pendingAskQuestion?: string;
  lastMessagePreview?: string;
  lastMessageSenderName?: string;
  lastActivityAt?: string;
  activeBotIds?: string[];
}

/** Gateway 注入给 widget-summary 的智能体轻量只读快照。 */
export interface WidgetBotSnapshot {
  id: string;
  name: string;
  enabled: boolean;
  running: boolean;
  /** 仅参与群协作时保留看板统计，动态和焦点由群统一展示。 */
  groupOnly?: boolean;
  runningAction?: string;
  todayTasks: number;
  todayFailed: number;
  lastActivityAt?: string;
  lastAction?: string;
}

export interface WidgetSummary {
  gatewayName: string;
  gatewayVersion: string;
  timestamp: string;
  clock: WidgetClockSummary;
  auth: {
    authorized: true;
  };
  counts: {
    sessions: number;
    running: number;
    waitingApproval: number;
    pendingInput: number;
    completed: number;
    failed: number;
    cancelled: number;
    resumable: number;
  };
  primarySession: WidgetSessionSummary | null;
  overlaySessions: WidgetOverlaySessionSummary[];
  tokenTrend: {
    windowHours: number;
    totalTokens: number;
    sevenDayTokens: number;
    todayTokens: number;
    todayEstimatedCostUsd?: number;
    lastHourTokens: number;
    peakHourlyTokens: number;
    points: WidgetTokenTrendPoint[];
  };
  primaryFocus: WidgetPrimaryFocus | null;
  groupSummary: WidgetGroupSummary;
  botSummary: WidgetBotSummary;
}

export interface WidgetClockSummary {
  timestamp: string;
  timezone: string;
  localTime: string;
  dateLabel: string;
  weekdayLabel: string;
}

export interface BuildWidgetSummaryInput {
  gatewayName: string;
  gatewayVersion: string;
  now?: Date;
  sessions: RemoteSession[];
  listApprovals: (sessionId: string) => ApprovalRequest[];
  listInputRequests: (sessionId: string) => InputRequest[];
  listEvents: (sessionId: string) => SessionTimelineEntry[];
  usageLedger?: UsageLedgerSummary;
  todayEstimatedCostUsd?: number;
  clockTimezone?: string;
  botGroups?: WidgetGroupSnapshot[];
  taskBots?: WidgetBotSnapshot[];
}

interface DecoratedSession {
  session: RemoteSession;
  pendingApprovals: ApprovalRequest[];
  pendingInputs: InputRequest[];
  events: SessionTimelineEntry[];
  tokenUsage?: WidgetTokenUsage;
}

// 只维护固定大小的优先队列，避免轮询时对所有群、会话和智能体全量排序。
function topItems<T>(items: T[], limit: number, compare: (a:T, b:T) => number): T[] {
  const best: T[] = [];
  for (const item of items) {
    let i = best.length;
    while (i > 0 && compare(item,best[i-1]) < 0) i--;
    if (i >= limit) continue;
    best.splice(i,0,item);
    if (best.length > limit) best.pop();
  }
  return best;
}

const MAX_WIDGET_BYTES = 6144;
function fitWidgetPayload(summary: WidgetSummary): WidgetSummary {
  // 与 writeConditionalJson 保持一致，按转义后的 UTF-8 字节计量，先压缩重复显示的文字。
  const fits = () => Buffer.byteLength(JSON.stringify(summary), "utf8") <= MAX_WIDGET_BYTES;
  if (fits()) return summary;
  const { overlaySessions, groupSummary, botSummary, primarySession, primaryFocus } = summary;
  for (const size of [20, 10, 4]) {
    for (const row of overlaySessions) {
      if (row.summary) row.summary = truncate(row.summary,size);
      row.title = truncate(row.title,size);
    }
    for (const row of groupSummary.highlights) {
      row.summary = truncate(row.summary,size);
      row.name = truncate(row.name,size);
    }
    for (const row of botSummary.activeBots) {
      row.action = truncate(row.action,size);
      row.name = truncate(row.name,size);
    }
    if (fits()) return summary;
    if (primarySession) {
      primarySession.activitySummary = truncate(primarySession.activitySummary,size);
      primarySession.pendingSummary = truncate(primarySession.pendingSummary,size);
      primarySession.title = truncate(primarySession.title,size);
      primarySession.workspaceName = truncate(primarySession.workspaceName,size);
      if (primarySession.modelLabel) primarySession.modelLabel = truncate(primarySession.modelLabel,size);
    }
    if (primaryFocus) primaryFocus.summary = truncate(primaryFocus.summary,size);
    summary.gatewayName = truncate(summary.gatewayName,Math.max(16,size));
    if (fits()) return summary;
  }
  // 异常长路径或标识符不能截断后用于跳转。优先舍弃路径和低优先级条目。
  if (primarySession) primarySession.workspacePath = "";
  for (const rows of [overlaySessions, groupSummary.highlights, botSummary.activeBots]) {
    while (rows.length && !fits()) rows.pop();
  }
  if (!fits()) summary.primarySession = null;
  if (!fits()) summary.primaryFocus = null;
  if (!fits()) {
    delete botSummary.topActiveId;
    delete botSummary.topActiveName;
    delete botSummary.topActiveAction;
  }
  // 防御非标准输入（超长版本号或异常时间桶），不修改账本原始数组。
  if (!fits()) {
    summary.gatewayVersion = truncate(summary.gatewayVersion,64);
    summary.tokenTrend.points = summary.tokenTrend.points.slice(-12)
      .filter(point => point.hour.length <= 32);
    summary.tokenTrend.windowHours = summary.tokenTrend.points.length;
  }
  return summary;
}

const OVERLAY_SESSION_LIMIT = 8;
const OVERLAY_RECENT_WINDOW_MS = 2 * 60 * 60 * 1000;
const OVERLAY_SUMMARY_MAX_CHARS = 36;

export function buildWidgetSummary(input: BuildWidgetSummaryInput): WidgetSummary {
  const now = input.now ?? new Date();
  // 桌面小组件面向“当前可处理任务”，内部托管与用户归档会话均不参与展示，避免干扰桌面视图。
  const visibleSessions = input.sessions.filter((session) => isVisibleUserSession(session));
  const lightweightSessions = visibleSessions.map((session) => decorateSession(input, session, []));
  const selectedPrimarySession = selectPrimarySession(lightweightSessions, now);
  const decoratedSessions = lightweightSessions.map((item) => {
    if (item.session.id !== selectedPrimarySession?.session.id) {
      return item;
    }
    // 小组件只展示主会话最新动态，避免总览轮询扫描所有会话历史。
    return decorateSession(input, item.session, input.listEvents(item.session.id));
  });
  const primarySession = decoratedSessions.find((item) => item.session.id === selectedPrimarySession?.session.id);
  const trend = input.usageLedger
    ? tokenTrendFromLedger(input.usageLedger)
    : buildTokenTrend(decoratedSessions, now);
  const cost = input.todayEstimatedCostUsd;
  if (cost !== undefined && Number.isFinite(cost) && cost >= 0) {
    trend.todayEstimatedCostUsd = Number(cost.toFixed(4));
  }
  const botGroups = input.botGroups ?? [];
  const taskBots = input.taskBots ?? [];
  const overlaySessions = buildOverlaySessions({
    sessions: decoratedSessions,
    botGroups,
    taskBots,
    now,
  });

  const primarySessionSummary = primarySession ? toWidgetSessionSummary(primarySession) : null;
  const groupSummary = buildGroupSummary(botGroups);
  const botSummary = buildBotSummary(taskBots);
  const primaryFocus = selectPrimaryFocus({
    now,
    primarySession: primarySessionSummary,
    botGroups,
    taskBots,
    botSummary,
  });

  return fitWidgetPayload({
    gatewayName: input.gatewayName,
    gatewayVersion: input.gatewayVersion,
    timestamp: now.toISOString(),
    clock: buildClockSummary(now, input.clockTimezone),
    auth: {
      authorized: true,
    },
    counts: {
      sessions: visibleSessions.length,
      running: visibleSessions.filter((session) => session.status === "running" || session.status === "starting").length,
      waitingApproval: decoratedSessions.reduce((total, item) => total + item.pendingApprovals.length, 0),
      pendingInput: decoratedSessions.reduce((total, item) => total + item.pendingInputs.length, 0),
      completed: visibleSessions.filter((session) => session.status === "completed").length,
      failed: visibleSessions.filter((session) => session.status === "failed").length,
      cancelled: visibleSessions.filter((session) => session.status === "cancelled").length,
      resumable: visibleSessions.filter((session) => session.canResume && session.resumeStatus === "resumable").length,
    },
    primarySession: primarySessionSummary,
    overlaySessions,
    tokenTrend: trend,
    primaryFocus,
    groupSummary,
    botSummary,
  });
}

interface OverlayEntryCandidate {
  tier: 100 | 70 | 30;
  activityAtMs: number;
  item: WidgetOverlaySessionSummary;
}

function buildOverlaySessions(input: {
  sessions: DecoratedSession[];
  botGroups: WidgetGroupSnapshot[];
  taskBots: WidgetBotSnapshot[];
  now: Date;
}): WidgetOverlaySessionSummary[] {
  const nowMs = input.now.getTime();
  const nowIso = input.now.toISOString();
  const candidates: OverlayEntryCandidate[] = [];

  // 1. 协作群条目（待处理/待拍板 100 > 协作中 70 > 2h 内最新消息 30）
  for (const group of input.botGroups) {
    if (!group.enabled) continue;
    const activityAtMs = parseTimestampMs(group.lastActivityAt);
    const isUrgent = group.waitingApprovalCount > 0 || group.pendingAsk;
    const isRunning = !isUrgent && group.activeWorkerCount > 0;
    const isRecent =
      !isUrgent
      && !isRunning
      && isWithinRecentWindow(activityAtMs, nowMs)
      && Boolean(group.lastMessagePreview?.trim());
    if (!isUrgent && !isRunning && !isRecent) continue;

    const status: SessionStatus = isUrgent
      ? "waiting-approval"
      : isRunning
        ? "running"
        : "completed";
    const lastAt = group.lastActivityAt || nowIso;
    const summary = truncate(formatGroupBriefSummary(group, OVERLAY_SUMMARY_MAX_CHARS), OVERLAY_SUMMARY_MAX_CHARS);
    candidates.push({
      tier: isUrgent ? 100 : isRunning ? 70 : 30,
      activityAtMs,
      item: {
        id: group.id,
        title: truncate(group.name, 18),
        status,
        lastActivityAt: lastAt,
        ...(!isUrgent && !isRunning ? { resultMarker: `botgroup:${lastAt}` } : {}),
        kind: "botgroup",
        ...(summary ? { summary } : {}),
      },
    });
  }

  // 2. 智能体条目（运行中 70 > 2h 内有产出或失败 30）
  for (const bot of input.taskBots) {
    if (!bot.enabled || bot.groupOnly) continue;
    const activityAtMs = parseTimestampMs(bot.lastActivityAt);
    const isRunning = bot.running;
    const isRecent =
      !isRunning
      && isWithinRecentWindow(activityAtMs, nowMs)
      && (bot.todayTasks > 0 || bot.todayFailed > 0);
    if (!isRunning && !isRecent) continue;

    const status: SessionStatus = isRunning
      ? "running"
      : bot.todayFailed > 0
        ? "failed"
        : "completed";
    const lastAt = bot.lastActivityAt || nowIso;
    const rawSummary = isRunning
      ? (bot.runningAction?.trim() || "正在执行任务")
      : (bot.lastAction?.trim() || `今日已完成 ${bot.todayTasks} 项工作`);
    const summary = truncate(rawSummary, OVERLAY_SUMMARY_MAX_CHARS);
    candidates.push({
      tier: isRunning ? 70 : 30,
      activityAtMs,
      item: {
        id: bot.id,
        title: truncate(bot.name, 18),
        status,
        lastActivityAt: lastAt,
        ...(!isRunning ? { resultMarker: `taskbot:${lastAt}` } : {}),
        kind: "taskbot",
        ...(summary ? { summary } : {}),
      },
    });
  }

  // 3. 普通会话条目（待处理 100 > 运行中 70 > 2h 内收口 30）
  for (const item of input.sessions) {
    const isUrgent =
      item.pendingApprovals.length > 0
      || item.pendingInputs.length > 0
      || item.session.status === "waiting-approval";
    const isRunning =
      !isUrgent
      && (item.session.status === "starting" || item.session.status === "running");
    const lastAt = lastActivityAt(item.session);
    const activityAtMs = Date.parse(lastAt);
    const isRecent = !isUrgent && !isRunning && isWithinRecentWindow(activityAtMs, nowMs);
    if (!isUrgent && !isRunning && !isRecent) continue;

    const marker = sessionResultMarker(item.session);
    const rawSummary = pendingSummary(item) || activitySummary(item);
    const summary = rawSummary ? truncate(rawSummary, OVERLAY_SUMMARY_MAX_CHARS) : undefined;
    candidates.push({
      tier: isUrgent ? 100 : isRunning ? 70 : 30,
      activityAtMs: Number.isFinite(activityAtMs) ? activityAtMs : 0,
      item: {
        id: item.session.id,
        title: truncate(displayTitle(item.session), 18),
        status: item.session.status,
        lastActivityAt: lastAt,
        ...(marker ? { resultMarker: marker } : {}),
        kind: "session",
        ...(summary ? { summary } : {}),
      },
    });
  }

  return topItems(candidates, OVERLAY_SESSION_LIMIT, (left, right) => (
      right.tier - left.tier
      || right.activityAtMs - left.activityAtMs
      || left.item.id.localeCompare(right.item.id)
    ))
    .map((entry) => entry.item);
}

function sessionResultMarker(session: RemoteSession): string | undefined {
  if (session.status !== "completed" && session.status !== "failed") {
    return undefined;
  }
  const timestamp = session.lastTurnFinishedAt || session.finishedAt || session.lastUpdatedAt;
  return timestamp ? `${session.status}:${timestamp}` : undefined;
}

function buildClockSummary(now: Date, timezone: string | undefined): WidgetClockSummary {
  const safeTimeZone = normalizeTimeZone(timezone);
  return {
    timestamp: now.toISOString(),
    timezone: safeTimeZone,
    localTime: formatInTimeZone(now, safeTimeZone, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }),
    dateLabel: formatInTimeZone(now, safeTimeZone, {
      month: "long",
      day: "numeric",
    }),
    weekdayLabel: formatInTimeZone(now, safeTimeZone, {
      weekday: "long",
    }),
  };
}

function normalizeTimeZone(timezone: string | undefined): string {
  const candidate = timezone?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  try {
    Intl.DateTimeFormat("zh-CN", { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return "UTC";
  }
}

function formatInTimeZone(now: Date, timezone: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: timezone,
    ...options,
  }).format(now);
}

function tokenTrendFromLedger(ledger: UsageLedgerSummary): WidgetSummary["tokenTrend"] {
  return {
    windowHours: ledger.points.length,
    totalTokens: ledger.totalTokens,
    sevenDayTokens: ledger.sevenDayTokens,
    todayTokens: ledger.todayTokens,
    lastHourTokens: ledger.lastHourTokens,
    peakHourlyTokens: ledger.peakHourlyTokens,
    points: ledger.points,
  };
}

function decorateSession(
  input: BuildWidgetSummaryInput,
  session: RemoteSession,
  events: SessionTimelineEntry[],
): DecoratedSession {
  return {
    session,
    pendingApprovals: input.listApprovals(session.id).filter((approval) => approval.status === "pending"),
    pendingInputs: input.listInputRequests(session.id).filter((request) => request.status === "pending"),
    events,
    tokenUsage: extractLatestTokenUsage(events),
  };
}

function isWithinRecentWindow(activityMs: number, nowMs: number): boolean {
  const elapsed = nowMs - activityMs;
  return Number.isFinite(activityMs) && elapsed >= 0 && elapsed <= OVERLAY_RECENT_WINDOW_MS;
}

function selectPrimarySession(sessions: DecoratedSession[], now: Date): DecoratedSession | undefined {
  const nowMs = now.getTime();
  const eligible = sessions.filter((item) => {
    const priority = sessionPriority(item);
    // 待处理(50)与运行中(40)永不过期；其余非活跃态严格受 2 小时活跃窗口约束。
    if (priority >= 40) return true;
    return isWithinRecentWindow(Date.parse(lastActivityAt(item.session)), nowMs);
  });
  return topItems(eligible, 1, (left, right) => (
    sessionPriority(right) - sessionPriority(left)
    || Date.parse(lastActivityAt(right.session)) - Date.parse(lastActivityAt(left.session))
  ))[0];
}

function sessionPriority(item: DecoratedSession): number {
  // 优先级保持产品语义：待处理 > 执行中 > 2 小时内非活跃态（统一按 lastActivityAt 倒序，不再让陈旧 resumable 抢占）。
  if (item.pendingApprovals.length > 0 || item.pendingInputs.length > 0 || item.session.status === "waiting-approval") {
    return 50;
  }
  if (item.session.status === "running" || item.session.status === "starting") {
    return 40;
  }
  if (
    (item.session.canResume && item.session.resumeStatus === "resumable")
    || item.session.status === "completed"
    || item.session.status === "failed"
    || item.session.status === "cancelled"
  ) {
    return 20;
  }
  return 0;
}

function toWidgetSessionSummary(item: DecoratedSession): WidgetSessionSummary {
  return {
    id: item.session.id,
    title: truncate(displayTitle(item.session), 48),
    workspacePath: item.session.workspacePath,
    workspaceName: workspaceName(item.session.workspacePath),
    status: item.session.status,
    statusLabel: statusLabel(item),
    provider: item.session.provider,
    modelLabel: item.session.modelLabel,
    lastActivityAt: lastActivityAt(item.session),
    activitySummary: activitySummary(item),
    pendingApprovalCount: item.pendingApprovals.length,
    pendingInputCount: item.pendingInputs.length,
    pendingSummary: pendingSummary(item),
    tokenUsage: item.tokenUsage,
  };
}

function displayTitle(session: RemoteSession): string {
  return session.displayName?.trim() || session.latestPrompt?.trim() || session.title;
}

function workspaceName(workspacePath: string): string {
  const parts = workspacePath.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? workspacePath;
}

function statusLabel(item: DecoratedSession): string {
  if (item.pendingApprovals.length > 0 || item.pendingInputs.length > 0 || item.session.status === "waiting-approval") {
    return "待处理";
  }

  switch (item.session.status) {
    case "idle": return "待发送";
    case "starting":
      return "准备执行";
    case "running":
      return "执行中";
    case "completed":
      return "已完成";
    case "failed":
      return "执行失败";
    case "cancelled":
      return "已取消";
  }
}

function pendingSummary(item: DecoratedSession): string {
  const approval = item.pendingApprovals[0];
  if (approval) {
    return `需要授权：${truncate(approval.summary || approval.command || "待处理操作", 48)}`;
  }

  const input = item.pendingInputs[0];
  if (input) {
    return `需要输入：${truncate(input.summary || input.questions[0]?.question || "待补充信息", 48)}`;
  }

  return "";
}

function activitySummary(item: DecoratedSession): string {
  const pending = pendingSummary(item);
  if (pending.length > 0) {
    return pending;
  }

  const latestActivity = extractLatestActivitySummary(item);
  if (latestActivity.length > 0) {
    return latestActivity;
  }

  return workspaceName(item.session.workspacePath);
}

function extractLatestActivitySummary(item: DecoratedSession): string {
  for (const entry of [...item.events].reverse()) {
    const message = entry.message;
    if (message.type !== "session-output") {
      continue;
    }
    const payload = message.payload as SessionOutputPayload;
    const jsonPayload = payload.jsonPayload ?? {};

    if (payload.eventType === "item/agentMessage/delta") {
      const text = readText(jsonPayload.delta) || readText(payload.chunk);
      if (text.length > 0) {
        return `最新回复：${truncate(text, 56)}`;
      }
    }

    if (payload.eventType === "item/commandExecution/outputDelta") {
      const text = readText(jsonPayload.delta) || readText(payload.chunk);
      if (text.length > 0) {
        return `命令输出：${truncate(text, 56)}`;
      }
    }

    if (payload.eventType === "turn/diff/updated") {
      return "代码变更已更新";
    }

    if (payload.eventType === "thread/status/changed") {
      const status = readText(jsonPayload.status);
      if (status.length > 0) {
        return `状态：${truncate(status, 56)}`;
      }
    }

    if (payload.eventType !== "item/completed") {
      continue;
    }
    const completedItem = jsonPayload.item;
    if (!isRecord(completedItem) || completedItem.type !== "agentMessage") {
      if (isRecord(completedItem) && completedItem.type === "commandExecution") {
        const command = readText(completedItem.command);
        if (command.length > 0) {
          return `命令完成：${truncate(command, 56)}`;
        }
      }
      continue;
    }
    const text = readText(completedItem.text);
    if (text.length > 0) {
      return `最新回复：${truncate(text, 56)}`;
    }
  }
  return "";
}

function readText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function lastActivityAt(session: RemoteSession): string {
  return session.lastUpdatedAt || session.lastTurnFinishedAt || session.lastTurnStartedAt || session.createdAt;
}

function truncate(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return `${trimmed.slice(0, Math.max(0, maxLength - 1)).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

function buildTokenTrend(sessions: DecoratedSession[], now: Date): WidgetSummary["tokenTrend"] {
  const windowHours = 12;
  const startMs = floorToHour(now).getTime() - (windowHours - 1) * 60 * 60 * 1000;
  const buckets = new Map<number, number>();
  for (let index = 0; index < windowHours; index += 1) {
    buckets.set(startMs + index * 60 * 60 * 1000, 0);
  }

  let totalTokens = 0;

  for (const session of sessions) {
    const usages = extractTokenUsageSeries(session.events);
    if (usages.length > 0) {
      totalTokens += usages.at(-1)?.totalTokens ?? 0;
    }

    for (const current of usages) {
      // 桌面小组件展示“最近处理强度”，优先使用 app-server 暴露的 last.totalTokens。
      // totalTokens 是长会话累计值，直接差分会在压缩/恢复后放大成不适合桌面的异常峰值。
      const increment = Math.max(0, current.lastTokens);
      const bucket = floorToHour(new Date(current.updatedAt)).getTime();
      if (buckets.has(bucket)) {
        buckets.set(bucket, (buckets.get(bucket) ?? 0) + increment);
      }
    }
  }

  const points = [...buckets.entries()].map(([hour, tokens]) => ({
    hour: new Date(hour).toISOString(),
    tokens,
  }));
  const lastHourTokens = points.at(-1)?.tokens ?? 0;
  const peakHourlyTokens = points.reduce((max, point) => Math.max(max, point.tokens), 0);
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const todayTokens = points
    .filter((point) => Date.parse(point.hour) >= todayStart.getTime())
    .reduce((total, point) => total + point.tokens, 0);

  return {
    windowHours,
    totalTokens,
    sevenDayTokens: totalTokens,
    todayTokens,
    lastHourTokens,
    peakHourlyTokens,
    points,
  };
}

function extractLatestTokenUsage(entries: SessionTimelineEntry[]): WidgetTokenUsage | undefined {
  return extractTokenUsageSeries(entries).at(-1);
}

function extractTokenUsageSeries(entries: SessionTimelineEntry[]): WidgetTokenUsage[] {
  return entries
    .map((entry) => tokenUsageFromMessage(entry.message))
    .filter((usage): usage is WidgetTokenUsage => usage !== undefined)
    .sort((left, right) => Date.parse(left.updatedAt) - Date.parse(right.updatedAt));
}

function tokenUsageFromMessage(message: ServerMessage): WidgetTokenUsage | undefined {
  if (message.type !== "session-output") {
    return undefined;
  }

  const payload = message.payload as SessionOutputPayload;
  if (payload.eventType !== "thread/tokenUsage/updated") {
    return undefined;
  }

  const tokenUsage = payload.jsonPayload?.tokenUsage;
  if (!isRecord(tokenUsage)) {
    return undefined;
  }

  const total = isRecord(tokenUsage.total) ? tokenUsage.total : {};
  const last = isRecord(tokenUsage.turnUsage)
    ? tokenUsage.turnUsage
    : isRecord(tokenUsage.last)
      ? tokenUsage.last
      : {};
  return {
    // 小组件文案里的“当前 / 本轮”应该贴近 app-server 原始用量。
    // cachedInputTokens 只能说明缓存命中，不应该把长会话的本轮消耗压成几百 token。
    totalTokens: rawTokens(total),
    lastTokens: rawTokens(last),
    modelContextWindow: readInt(tokenUsage.modelContextWindow),
    updatedAt: message.timestamp,
  };
}

function floorToHour(date: Date): Date {
  const copy = new Date(date);
  copy.setMinutes(0, 0, 0);
  return copy;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  return Number.parseInt(value?.toString() ?? "", 10) || 0;
}

function rawTokens(usage: Record<string, unknown>): number {
  const explicitTotal = readInt(usage.totalTokens);
  if (explicitTotal > 0) {
    return explicitTotal;
  }

  const inputTokens = readInt(usage.inputTokens);
  const outputTokens = readInt(usage.outputTokens);
  return Math.max(0, inputTokens) + Math.max(0, outputTokens);
}

const GROUP_HIGHLIGHT_LIMIT = 4;

function parseTimestampMs(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function groupHighlightUrgency(group: WidgetGroupSnapshot): number {
  if (group.waitingApprovalCount > 0) return 40;
  if (group.pendingAsk) return 30;
  if (group.activeWorkerCount > 0) return 20 + Math.min(group.activeWorkerCount, 9);
  return 0;
}

function formatGroupBriefSummary(group: WidgetGroupSnapshot, maxLength: number): string {
  if (group.waitingApprovalCount > 0) {
    return truncate(group.waitingApprovalSummary || `待审批 ${group.waitingApprovalCount} 项敏感操作`, maxLength);
  }
  if (group.pendingAsk) {
    const question = group.pendingAskQuestion?.trim() || group.lastMessagePreview?.trim() || "等待管理员拍板";
    return truncate(question.startsWith("待拍板") ? question : `待拍板：${question}`, maxLength);
  }
  if (group.activeWorkerCount > 0) {
    return truncate(group.activeWorkerSummary || `${group.activeWorkerCount} 位成员协作中`, maxLength);
  }
  if (group.lastMessagePreview?.trim()) {
    const prefix = group.lastMessageSenderName?.trim() ? `${group.lastMessageSenderName.trim()}：` : "";
    return truncate(`${prefix}${group.lastMessagePreview.trim()}`, maxLength);
  }
  return "暂无动态";
}

function buildGroupSummary(groups: WidgetGroupSnapshot[]): WidgetGroupSummary {
  const enabledGroups = groups.filter((g) => g.enabled);
  const activeGroups = enabledGroups.filter((g) => g.activeWorkerCount > 0).length;
  const activeWorkers = enabledGroups.reduce((sum, g) => sum + Math.max(0, g.activeWorkerCount), 0);
  const pendingAskCount = enabledGroups.filter((g) => g.pendingAsk).length;
  const waitingApprovalCount = enabledGroups.reduce((sum, g) => sum + Math.max(0, g.waitingApprovalCount), 0);

  const eligible = enabledGroups.filter((g) => g.waitingApprovalCount > 0 || g.pendingAsk || g.activeWorkerCount > 0 || Boolean(g.lastMessagePreview?.trim()));
  const highlights = topItems(eligible, GROUP_HIGHLIGHT_LIMIT, (left, right) => (
      groupHighlightUrgency(right) - groupHighlightUrgency(left)
      || parseTimestampMs(right.lastActivityAt) - parseTimestampMs(left.lastActivityAt)
      || left.id.localeCompare(right.id)
    ))
    .map((group) => ({
      id: group.id,
      name: truncate(group.name, 24),
      activeCount: Math.max(0, group.activeWorkerCount),
      waitingApprovalCount: Math.max(0, group.waitingApprovalCount),
      pendingAsk: Boolean(group.pendingAsk),
      summary: formatGroupBriefSummary(group, 48),
    }));

  return {
    total: enabledGroups.length,
    activeGroups,
    activeWorkers,
    pendingAskCount,
    waitingApprovalCount,
    highlights,
  };
}

function buildBotSummary(bots: WidgetBotSnapshot[]): WidgetBotSummary {
  const enabledBots = bots.filter((b) => b.enabled);
  const runningBots = enabledBots.filter((b) => b.running);
  const activeToday = enabledBots.filter((b) => b.running || b.todayTasks > 0).length;
  const todayTasks = enabledBots.reduce((sum, b) => sum + Math.max(0, b.todayTasks), 0);
  const todayFailed = enabledBots.reduce((sum, b) => sum + Math.max(0, b.todayFailed), 0);

  const compare = (left: WidgetBotSnapshot, right: WidgetBotSnapshot) => (
      Number(right.running) - Number(left.running)
      || right.todayTasks - left.todayTasks
      || parseTimestampMs(right.lastActivityAt) - parseTimestampMs(left.lastActivityAt)
      || left.id.localeCompare(right.id)
    );
  // 旧固件只认有活动记录的首位智能体，新列表也允许待命成员。
  const topCandidate = topItems(enabledBots.filter(b => b.running || b.todayTasks > 0 || b.lastActivityAt),1,compare)[0];
  const activeBots = topItems(enabledBots,4,compare).map(bot => ({
    id: bot.id,
    name: truncate(bot.name,20),
    running: bot.running,
    action: truncate(bot.running ? bot.runningAction?.trim() || "执行中"
      : bot.lastAction?.trim() || (bot.todayTasks > 0 ? `今日已完成 ${bot.todayTasks} 项` : "待命中"),36),
    todayTasks: bot.todayTasks,
    todayFailed: bot.todayFailed,
  }));

  const topAction = topCandidate
    ? (topCandidate.running
      ? (topCandidate.runningAction?.trim() || "执行中")
      : (topCandidate.lastAction?.trim() || (topCandidate.todayTasks > 0 ? `今日已完成 ${topCandidate.todayTasks} 项` : undefined)))
    : undefined;

  return {
    activeBots,
    total: enabledBots.length,
    running: runningBots.length,
    activeToday,
    todayTasks,
    todayFailed,
    ...(topCandidate ? { topActiveId: topCandidate.id, topActiveName: truncate(topCandidate.name, 20) } : {}),
    ...(topAction ? { topActiveAction: truncate(topAction, 36) } : {}),
  };
}

interface FocusCandidate {
  priority: number;
  tieBreaker: number;
  activityMs: number;
  focus: WidgetPrimaryFocus;
}

function selectPrimaryFocus(input: {
  now: Date;
  primarySession: WidgetSessionSummary | null;
  botGroups: WidgetGroupSnapshot[];
  taskBots: WidgetBotSnapshot[];
  botSummary: WidgetBotSummary;
}): WidgetPrimaryFocus | null {
  const nowMs = input.now.getTime();
  const candidates: FocusCandidate[] = [];

  // 1. 协作群候选（P0 待审批/待拍板、P1 协作中、P2 最近 2 小时活跃）
  for (const group of input.botGroups) {
    if (!group.enabled) continue;
    const activityAt = group.lastActivityAt || input.now.toISOString();
    const activityMs = parseTimestampMs(group.lastActivityAt);
    if (group.waitingApprovalCount > 0) {
      candidates.push({
        priority: 100,
        tieBreaker: group.waitingApprovalCount,
        activityMs,
        focus: {
          kind: "botgroup",
          id: group.id,
          title: truncate(group.name, 32),
          status: "waiting_approval",
          statusLabel: "待审批",
          summary: formatGroupBriefSummary(group, 64),
          badgeText: "协作群",
          lastActivityAt: activityAt,
        },
      });
    } else if (group.pendingAsk) {
      candidates.push({
        priority: 100,
        tieBreaker: 0,
        activityMs,
        focus: {
          kind: "botgroup",
          id: group.id,
          title: truncate(group.name, 32),
          status: "ask_user",
          statusLabel: "待拍板",
          summary: formatGroupBriefSummary(group, 64),
          badgeText: "协作群",
          lastActivityAt: activityAt,
        },
      });
    } else if (group.activeWorkerCount > 0) {
      candidates.push({
        priority: 70,
        tieBreaker: group.activeWorkerCount,
        activityMs,
        focus: {
          kind: "botgroup",
          id: group.id,
          title: truncate(group.name, 32),
          status: "running",
          statusLabel: "协作中",
          summary: formatGroupBriefSummary(group, 64),
          badgeText: "协作群",
          lastActivityAt: activityAt,
        },
      });
    } else if (activityMs > 0 && nowMs - activityMs <= OVERLAY_RECENT_WINDOW_MS && group.lastMessagePreview?.trim()) {
      candidates.push({
        priority: 40,
        tieBreaker: 0,
        activityMs,
        focus: {
          kind: "botgroup",
          id: group.id,
          title: truncate(group.name, 32),
          status: "idle",
          statusLabel: "最近协作",
          summary: formatGroupBriefSummary(group, 64),
          badgeText: "协作群",
          lastActivityAt: activityAt,
        },
      });
    }
  }

  // 2. 智能体候选（P1 运行中、P2 最近 2 小时有产出/失败）
  let fallbackGroupOnly = false;
  for (const bot of input.taskBots) {
    if (!bot.enabled) continue;
    if (bot.groupOnly) {
      // 看板仍统计群成员，空闲兜底不能再从看板把同一成员带回焦点。
      if (bot.id === input.botSummary.topActiveId) fallbackGroupOnly = true;
      continue;
    }
    const activityAt = bot.lastActivityAt || input.now.toISOString();
    const activityMs = parseTimestampMs(bot.lastActivityAt);
    if (bot.running) {
      candidates.push({
        priority: 65,
        tieBreaker: bot.todayTasks,
        activityMs,
        focus: {
          kind: "taskbot",
          id: bot.id,
          title: truncate(bot.name, 40),
          status: "running",
          statusLabel: "执行中",
          summary: truncate(bot.runningAction?.trim() || "正在执行任务", 80),
          badgeText: "智能体",
          lastActivityAt: activityAt,
        },
      });
    } else if (activityMs > 0 && nowMs - activityMs <= OVERLAY_RECENT_WINDOW_MS && (bot.todayTasks > 0 || bot.todayFailed > 0)) {
      const failed = bot.todayFailed > 0;
      candidates.push({
        priority: 35,
        tieBreaker: bot.todayTasks,
        activityMs,
        focus: {
          kind: "taskbot",
          id: bot.id,
          title: truncate(bot.name, 40),
          status: failed ? "failed" : "idle",
          statusLabel: failed ? "有失败" : "已完成",
          summary: truncate(bot.lastAction?.trim() || `今日已完成 ${bot.todayTasks} 项工作`, 80),
          badgeText: "智能体",
          lastActivityAt: activityAt,
        },
      });
    }
  }

  // 3. 普通会话候选（P0 待审批/待输入、P1 运行中、P2 最近 2 小时收口、P3 兜底）
  const session = input.primarySession;
  if (session) {
    const activityMs = parseTimestampMs(session.lastActivityAt);
    if (session.pendingApprovalCount > 0 || session.status === "waiting-approval") {
      candidates.push({
        priority: 100,
        tieBreaker: session.pendingApprovalCount,
        activityMs,
        focus: {
          kind: "session",
          id: session.id,
          title: truncate(session.title, 40),
          status: "waiting_approval",
          statusLabel: "待审批",
          summary: truncate(session.pendingSummary || session.activitySummary, 80),
          badgeText: "会话",
          lastActivityAt: session.lastActivityAt,
        },
      });
    } else if (session.pendingInputCount > 0) {
      candidates.push({
        priority: 100,
        tieBreaker: 0,
        activityMs,
        focus: {
          kind: "session",
          id: session.id,
          title: truncate(session.title, 40),
          status: "pending_input",
          statusLabel: "待输入",
          summary: truncate(session.pendingSummary || session.activitySummary, 80),
          badgeText: "会话",
          lastActivityAt: session.lastActivityAt,
        },
      });
    } else if (session.status === "running" || session.status === "starting") {
      candidates.push({
        priority: 60,
        tieBreaker: 0,
        activityMs,
        focus: {
          kind: "session",
          id: session.id,
          title: truncate(session.title, 40),
          status: "running",
          statusLabel: "执行中",
          summary: truncate(session.activitySummary, 80),
          badgeText: "会话",
          lastActivityAt: session.lastActivityAt,
        },
      });
    } else if (isWithinRecentWindow(activityMs, nowMs)) {
      const isFailed = session.status === "failed";
      candidates.push({
        priority: 30,
        tieBreaker: isFailed ? 1 : 0,
        activityMs,
        focus: {
          kind: "session",
          id: session.id,
          title: truncate(session.title, 40),
          status: isFailed ? "failed" : "idle",
          statusLabel: session.statusLabel,
          summary: truncate(session.activitySummary, 80),
          badgeText: "会话",
          lastActivityAt: session.lastActivityAt,
        },
      });
    }
  }

  if (candidates.length > 0) {
    return topItems(candidates, 1, (left, right) => (
      right.priority - left.priority
      || (right.priority === 100 ? right.activityMs - left.activityMs : 0)
      || right.tieBreaker - left.tieBreaker
      || right.activityMs - left.activityMs
    ))[0]!.focus;
  }

  // P3 空闲兜底：有今日 Bot 产出时展示今日团队概览
  if (!fallbackGroupOnly && input.botSummary.todayTasks > 0 && input.botSummary.topActiveId && input.botSummary.topActiveName) {
    return {
      kind: "taskbot",
      id: input.botSummary.topActiveId,
      title: truncate(input.botSummary.topActiveName, 40),
      status: "idle",
      statusLabel: "空闲",
      summary: `今日已完成 ${input.botSummary.todayTasks} 项工作`,
      badgeText: "智能体",
      lastActivityAt: input.now.toISOString(),
    };
  }

  return null;
}
