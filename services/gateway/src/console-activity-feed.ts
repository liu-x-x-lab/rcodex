import type { RemoteSession, SessionStatus } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type { ServerMessage } from "./protocol.js";

export type ConsoleActivityType =
  | "session-status"
  | "approval"
  | "input"
  | "error";

export type ConsoleActivityTone = "ok" | "attention" | "risk" | "muted";

export interface ConsoleActivityFeed {
  generatedAt: string;
  items: ConsoleActivityItem[];
  nextCursor?: string;
  hasMore: boolean;
}

export interface ConsoleActivityItem {
  id: string;
  cursor: string;
  type: ConsoleActivityType;
  tone: ConsoleActivityTone;
  sessionId: string;
  title: string;
  workspacePath: string;
  timestamp: string;
  label: string;
  detail: string;
}

export interface BuildConsoleActivityFeedInput {
  now?: Date;
  sessions: RemoteSession[];
  eventsBySession: Record<string, SessionTimelineEntry[] | undefined>;
  cursor?: string;
  limit?: number;
}

interface ActivityDraft {
  idParts: string[];
  type: ConsoleActivityType;
  tone: ConsoleActivityTone;
  sessionId: string;
  title: string;
  workspacePath: string;
  timestamp: string;
  label: string;
  detail: string;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export function buildConsoleActivityFeed(
  input: BuildConsoleActivityFeedInput,
): ConsoleActivityFeed {
  const now = input.now ?? new Date();
  const sessionMap = new Map(input.sessions.map((session) => [session.id, session]));
  const sessionItems = input.sessions
    .flatMap(sessionActivityDrafts)
    .map(activityFromDraft);
  const eventItems = Object.entries(input.eventsBySession)
    .flatMap(([sessionId, entries]) => {
      const session = sessionMap.get(sessionId);
      if (!session) {
        return [];
      }
      return (entries ?? [])
        .map((entry, index) => activityFromMessage(session, entry.message, index))
        .filter((item): item is ConsoleActivityItem => Boolean(item));
    });
  const allItems = dedupeActivityItems([...sessionItems, ...eventItems])
    .sort((left, right) => (
      Date.parse(right.timestamp) - Date.parse(left.timestamp)
      || right.id.localeCompare(left.id)
    ));

  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(input.limit ?? DEFAULT_LIMIT)));
  const startIndex = input.cursor
    ? allItems.findIndex((item) => item.cursor === input.cursor) + 1
    : 0;
  const safeStart = startIndex > 0 ? startIndex : 0;
  const page = allItems.slice(safeStart, safeStart + limit);
  const hasMore = safeStart + limit < allItems.length;

  return {
    generatedAt: now.toISOString(),
    items: page,
    nextCursor: hasMore ? page.at(-1)?.cursor : undefined,
    hasMore,
  };
}

function activityFromMessage(
  session: RemoteSession,
  message: ServerMessage,
  index: number,
): ConsoleActivityItem | undefined {
  const draft = draftFromMessage(session, message, index);
  if (!draft) {
    return undefined;
  }
  return activityFromDraft(draft);
}

function activityFromDraft(draft: ActivityDraft): ConsoleActivityItem {
  const id = [
    draft.type,
    draft.sessionId,
    draft.timestamp,
    ...draft.idParts,
  ].join(":");
  return {
    id,
    cursor: `${draft.timestamp}\u0000${id}`,
    type: draft.type,
    tone: draft.tone,
    sessionId: draft.sessionId,
    title: draft.title,
    workspacePath: draft.workspacePath,
    timestamp: draft.timestamp,
    label: draft.label,
    detail: compactText(draft.detail),
  };
}

function sessionActivityDrafts(session: RemoteSession): ActivityDraft[] {
  const base = {
    sessionId: session.id,
    title: displayTitle(session),
    workspacePath: session.workspacePath,
  };
  const drafts: ActivityDraft[] = [];

  const startedAt = session.lastTurnStartedAt || session.startedAt;
  if (startedAt) {
    drafts.push({
      ...base,
      idParts: ["metadata", "started"],
      type: "session-status",
      tone: session.status === "failed" ? "risk" : "attention",
      timestamp: startedAt,
      label: "任务开始",
      detail: "任务开始执行",
    });
  }

  const finishedAt = session.lastTurnFinishedAt || session.finishedAt;
  if (finishedAt && ["completed", "failed", "cancelled"].includes(session.status)) {
    drafts.push({
      ...base,
      idParts: ["metadata", "finished", session.status],
      type: "session-status",
      tone: toneFromStatus(session.status),
      timestamp: finishedAt,
      label: "任务结束",
      detail: activityStatusDetail(session.status) || statusLabel(session.status),
    });
  }

  if (session.status === "starting" || session.status === "running" || session.status === "waiting-approval") {
    drafts.push({
      ...base,
      idParts: ["metadata", "current", session.status],
      type: "session-status",
      tone: toneFromStatus(session.status),
      timestamp: latestSessionActivityAt(session),
      label: "任务状态",
      detail: activityStatusDetail(session.status) || statusLabel(session.status),
    });
  }

  if (drafts.length === 0) {
    drafts.push({
      ...base,
      idParts: ["metadata", "created"],
      type: "session-status",
      tone: "muted",
      timestamp: session.createdAt,
      label: "任务创建",
      detail: "任务已创建",
    });
  }

  return drafts;
}

function latestSessionActivityAt(session: RemoteSession): string {
  return (
    session.lastTurnFinishedAt ||
    session.lastTurnStartedAt ||
    session.finishedAt ||
    session.startedAt ||
    session.lastUpdatedAt ||
    session.createdAt
  );
}

function dedupeActivityItems(items: ConsoleActivityItem[]): ConsoleActivityItem[] {
  const seen = new Set<string>();
  const result: ConsoleActivityItem[] = [];
  for (const item of items) {
    const key = [
      item.type,
      item.sessionId,
      item.timestamp,
      item.label,
      item.detail,
    ].join(":");
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(item);
  }
  return result;
}

function draftFromMessage(
  session: RemoteSession,
  message: ServerMessage,
  index: number,
): ActivityDraft | undefined {
  const base = {
    sessionId: session.id,
    title: displayTitle(session),
    workspacePath: session.workspacePath,
    timestamp: message.timestamp,
  };

  if (message.type === "session-status") {
    const detail = activityStatusDetail(message.payload.status);
    if (!detail) {
      return undefined;
    }
    return {
      ...base,
      idParts: [`${index}`],
      type: "session-status",
      tone: toneFromStatus(message.payload.status),
      label: "任务状态",
      detail,
    };
  }

  if (message.type === "session-finished") {
    return {
      ...base,
      idParts: [`${index}`],
      type: "session-status",
      tone: toneFromStatus(message.payload.status),
      label: "任务结束",
      detail: activityStatusDetail(message.payload.status) || statusLabel(message.payload.status),
    };
  }

  if (message.type === "approval-requested") {
    const summary = safeEventDetail(message.payload.approval.summary);
    return {
      ...base,
      idParts: [message.payload.approval.id],
      type: "approval",
      tone: "attention",
      label: "授权申请",
      detail: summary ? `等待处理授权：${summary}` : "等待处理授权",
    };
  }

  if (message.type === "approval-resolved") {
    const summary = safeEventDetail(message.payload.approval.summary);
    const decisionDetail = message.payload.decision === "approved" ? "已允许授权" : "已拒绝授权";
    return {
      ...base,
      idParts: [message.payload.approval.id, message.payload.decision],
      type: "approval",
      tone: message.payload.decision === "approved" ? "ok" : "risk",
      label: "授权处理",
      detail: summary ? `${decisionDetail}：${summary}` : decisionDetail,
    };
  }

  if (message.type === "input-requested") {
    const summary = safeEventDetail(message.payload.request.summary);
    return {
      ...base,
      idParts: [message.payload.request.id],
      type: "input",
      tone: "attention",
      label: "输入请求",
      detail: summary ? `等待补充输入：${summary}` : "等待补充输入",
    };
  }

  if (message.type === "input-resolved") {
    const summary = safeEventDetail(message.payload.request.summary);
    return {
      ...base,
      idParts: [message.payload.request.id, "resolved"],
      type: "input",
      tone: "ok",
      label: "输入已提交",
      detail: summary ? `输入已处理：${summary}` : "输入已处理",
    };
  }

  if (message.type === "error") {
    const detail = safeEventDetail(message.payload.message, 96);
    return {
      ...base,
      idParts: [message.payload.code, `${index}`],
      type: "error",
      tone: "risk",
      label: "运行错误",
      detail: detail ? `${message.payload.code}：${detail}` : `任务运行异常：${message.payload.code}`,
    };
  }

  return undefined;
}

function toneFromStatus(status: SessionStatus): ConsoleActivityTone {
  if (status === "failed") {
    return "risk";
  }
  if (status === "running" || status === "starting" || status === "waiting-approval") {
    return "attention";
  }
  if (status === "completed") {
    return "ok";
  }
  return "muted";
}

function activityStatusDetail(status: SessionStatus): string | undefined {
  switch (status) {
    case "idle": return "待发送";
    case "starting":
      return "任务启动";
    case "running":
      return "任务开始执行";
    case "waiting-approval":
      return "等待授权处理";
    case "completed":
      return "任务完成";
    case "failed":
      return "任务失败";
    case "cancelled":
      return "任务已取消";
  }
}

function statusLabel(status: SessionStatus): string {
  switch (status) {
    case "idle": return "待发送";
    case "starting":
      return "启动中";
    case "running":
      return "执行中";
    case "waiting-approval":
      return "待授权";
    case "completed":
      return "已完成";
    case "failed":
      return "失败";
    case "cancelled":
      return "已取消";
  }
}

function displayTitle(session: RemoteSession): string {
  return session.displayName?.trim()
    || session.latestPrompt?.trim()
    || session.title
    || session.prompt
    || session.id;
}

function compactText(value: string, maxLength = 180): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 3)}...`;
}

function safeEventDetail(value: unknown, maxLength = 72): string {
  if (typeof value !== "string") {
    return "";
  }
  return compactText(value, maxLength);
}
