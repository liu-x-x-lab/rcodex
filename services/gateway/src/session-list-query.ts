import {
  isInternalManagedSession,
  isUserArchivedSession,
  isVisibleUserSession,
  type RemoteSession,
} from "./session.js";

export const DEFAULT_SESSION_LIST_LIMIT = 50;
export const MAX_SESSION_LIST_LIMIT = 200;
export const MAX_SESSION_LIST_SEARCH_LENGTH = 120;

export type SessionListVisibility = "active" | "hidden" | "all";

export interface SessionListQuery {
  limit: number;
  visibility: SessionListVisibility;
  cursor?: string;
  search?: string;
}

export interface SessionListPage {
  items: RemoteSession[];
  nextCursor: string | null;
  hasMore: boolean;
  summary: SessionListSummary;
}

export interface SessionListSummary {
  totalCount: number;
  waitingApprovalCount: number;
  runningCount: number;
  resumableCount: number;
  historyOnlyCount: number;
  assistantCount: number;
  developmentCount: number;
}

interface SessionListSortKey {
  pinned: 0 | 1;
  pinnedAtMs: number;
  priority: number;
  activityAtMs: number;
  id: string;
}

interface SessionListCursorPayload {
  v: 1;
  p: 0 | 1;
  pt: number;
  r: number;
  at: number;
  id: string;
}

export class SessionListQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionListQueryError";
  }
}

export function parseSessionListRequest(
  searchParams: URLSearchParams,
): SessionListQuery {
  const limit = parseLimit(searchParams.get("limit"));
  const visibility = parseVisibility(searchParams.get("visibility"));
  const cursor = normalizeCursor(searchParams.get("cursor"));
  const search = normalizeSearch(searchParams.get("search"));
  if (cursor) {
    decodeSessionListCursor(cursor);
  }

  return {
    limit,
    visibility,
    ...(cursor ? { cursor } : {}),
    ...(search ? { search } : {}),
  };
}

export function buildSessionListPage(
  sessions: readonly RemoteSession[],
  query: SessionListQuery,
): SessionListPage {
  const cursorKey = query.cursor
    ? cursorPayloadToSortKey(decodeSessionListCursor(query.cursor))
    : undefined;
  const search = query.search?.toLocaleLowerCase();
  const matchingSessions = sessions.filter((session) =>
    matchesVisibility(session, query.visibility)
      && matchesSearch(session, search),
  );
  const sorted = matchingSessions
    .map((session) => ({ session, key: sessionSortKey(session) }))
    .sort((left, right) => compareSessionListSortKeys(left.key, right.key));
  const remaining = cursorKey
    ? sorted.filter(
        (entry) => compareSessionListSortKeys(entry.key, cursorKey) > 0,
      )
    : sorted;
  const selected = remaining.slice(0, query.limit + 1);
  const hasMore = selected.length > query.limit;
  const items = selected.slice(0, query.limit).map((entry) => entry.session);
  const lastItem = items.at(-1);

  return {
    items,
    hasMore,
    summary: summarizeSessions(matchingSessions),
    nextCursor: hasMore && lastItem
      ? encodeSessionListCursor(sessionSortKey(lastItem))
      : null,
  };
}

function summarizeSessions(
  sessions: readonly RemoteSession[],
): SessionListSummary {
  let waitingApprovalCount = 0;
  let runningCount = 0;
  let resumableCount = 0;
  let historyOnlyCount = 0;
  let assistantCount = 0;
  let developmentCount = 0;
  for (const session of sessions) {
    if (session.sessionType === "assistant") {
      assistantCount += 1;
    } else {
      developmentCount += 1;
    }
    if (session.status === "waiting-approval") {
      waitingApprovalCount += 1;
    } else if (session.status === "running" || session.status === "starting") {
      runningCount += 1;
    } else if (session.canResume) {
      resumableCount += 1;
    } else {
      historyOnlyCount += 1;
    }
  }
  return {
    totalCount: sessions.length,
    waitingApprovalCount,
    runningCount,
    resumableCount,
    historyOnlyCount,
    assistantCount,
    developmentCount,
  };
}

export function compareSessionsForList(
  left: RemoteSession,
  right: RemoteSession,
): number {
  return compareSessionListSortKeys(sessionSortKey(left), sessionSortKey(right));
}

function parseLimit(raw: string | null): number {
  if (raw === null) {
    return DEFAULT_SESSION_LIST_LIMIT;
  }
  if (!/^\d+$/.test(raw)) {
    throw new SessionListQueryError("limit 必须是正整数");
  }

  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new SessionListQueryError("limit 必须是正整数");
  }
  return Math.min(value, MAX_SESSION_LIST_LIMIT);
}

function parseVisibility(raw: string | null): SessionListVisibility {
  if (raw === null || raw === "active") {
    return "active";
  }
  if (raw === "hidden" || raw === "all") {
    return raw;
  }
  throw new SessionListQueryError(
    "visibility 仅支持 active、hidden、all",
  );
}

function normalizeCursor(raw: string | null): string | undefined {
  if (raw === null) {
    return undefined;
  }
  const value = raw.trim();
  if (!value) {
    throw new SessionListQueryError("cursor 不能为空");
  }
  return value;
}

function normalizeSearch(raw: string | null): string | undefined {
  const value = String(raw || "").trim();
  if (!value) {
    return undefined;
  }
  if (value.length > MAX_SESSION_LIST_SEARCH_LENGTH) {
    throw new SessionListQueryError(
      `search 最多支持 ${MAX_SESSION_LIST_SEARCH_LENGTH} 个字符`,
    );
  }
  return value;
}

function matchesSearch(
  session: RemoteSession,
  normalizedSearch: string | undefined,
): boolean {
  if (!normalizedSearch) {
    return true;
  }
  return [
    session.displayName,
    session.title,
    session.latestPrompt,
    session.prompt,
    session.workspacePath,
    session.modelLabel,
    session.provider,
  ]
    .join(" ")
    .toLocaleLowerCase()
    .includes(normalizedSearch);
}

function matchesVisibility(
  session: RemoteSession,
  visibility: SessionListVisibility,
): boolean {
  // 系统内部托管会话（BOT 群 / 小助手 / 主动巡检 / 定时任务）永不进入侧栏，包括“已归档”与“全部”。
  if (isInternalManagedSession(session)) {
    return false;
  }
  if (visibility === "all") {
    return true;
  }
  return visibility === "hidden"
    ? isUserArchivedSession(session)
    : isVisibleUserSession(session);
}

function sessionSortKey(session: RemoteSession): SessionListSortKey {
  const pinned = typeof session.pinnedAt === "string"
    && session.pinnedAt.trim().length > 0;
  return {
    pinned: pinned ? 1 : 0,
    pinnedAtMs: pinned ? parseTimestamp(session.pinnedAt) : 0,
    priority: sessionPriority(session),
    activityAtMs: parseTimestamp(effectiveActivityAt(session)),
    id: session.id,
  };
}

function effectiveActivityAt(session: RemoteSession): string {
  return session.lastTurnFinishedAt
    ?? session.lastTurnStartedAt
    ?? session.finishedAt
    ?? session.startedAt
    ?? session.lastUpdatedAt;
}

function sessionPriority(session: RemoteSession): number {
  if (session.status === "waiting-approval") {
    return 4;
  }
  if (session.status === "running" || session.status === "starting") {
    return 3;
  }
  if (session.canResume) {
    return 2;
  }
  return 1;
}

function parseTimestamp(value: string | undefined): number {
  const timestamp = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(timestamp) && timestamp >= 0 ? timestamp : 0;
}

function compareSessionListSortKeys(
  left: SessionListSortKey,
  right: SessionListSortKey,
): number {
  const pinnedCompare = right.pinned - left.pinned;
  if (pinnedCompare !== 0) {
    return pinnedCompare;
  }

  const pinnedAtCompare = right.pinnedAtMs - left.pinnedAtMs;
  if (pinnedAtCompare !== 0) {
    return pinnedAtCompare;
  }

  const priorityCompare = right.priority - left.priority;
  if (priorityCompare !== 0) {
    return priorityCompare;
  }

  const activityCompare = right.activityAtMs - left.activityAtMs;
  if (activityCompare !== 0) {
    return activityCompare;
  }

  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function encodeSessionListCursor(key: SessionListSortKey): string {
  const payload: SessionListCursorPayload = {
    v: 1,
    p: key.pinned,
    pt: key.pinnedAtMs,
    r: key.priority,
    at: key.activityAtMs,
    id: key.id,
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeSessionListCursor(value: string): SessionListCursorPayload {
  if (value.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new SessionListQueryError("cursor 格式无效");
  }

  let parsed: unknown;
  try {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    if (Buffer.from(decoded, "utf8").toString("base64url") !== value) {
      throw new Error("non-canonical cursor");
    }
    parsed = JSON.parse(decoded);
  } catch {
    throw new SessionListQueryError("cursor 格式无效");
  }

  if (!isCursorPayload(parsed)) {
    throw new SessionListQueryError("cursor 内容无效");
  }
  return parsed;
}

function isCursorPayload(value: unknown): value is SessionListCursorPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const payload = value as Record<string, unknown>;
  const keys = Object.keys(payload).sort().join(",");
  return keys === "at,id,p,pt,r,v"
    && payload.v === 1
    && (payload.p === 0 || payload.p === 1)
    && isSafeTimestamp(payload.pt)
    && Number.isInteger(payload.r)
    && Number(payload.r) >= 1
    && Number(payload.r) <= 4
    && isSafeTimestamp(payload.at)
    && typeof payload.id === "string"
    && payload.id.length > 0
    && payload.id.length <= 512;
}

function isSafeTimestamp(value: unknown): boolean {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value >= 0;
}

function cursorPayloadToSortKey(
  payload: SessionListCursorPayload,
): SessionListSortKey {
  return {
    pinned: payload.p,
    pinnedAtMs: payload.pt,
    priority: payload.r,
    activityAtMs: payload.at,
    id: payload.id,
  };
}
