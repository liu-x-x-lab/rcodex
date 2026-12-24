import {
  CONSOLE_WORKBENCH_CHANGED_FILE_LIMIT,
  selectPendingSessionActions,
} from "../console-workbench.js";
import { filterApprovalForClient } from "../event-payload-filter.js";
import {
  filterSessionActionList,
  parseSessionActionListLimit,
} from "../session-action-list.js";
import { matchSessionChildRoute } from "../session-child-route.js";
import { buildClientSessionEventPage } from "../session-event-page.js";
import { enrichSessionEventPageWithTurnFiles } from "../session-event-turn-file-metadata.js";
import { trimSessionTimelineEntriesToRecentTimestampBoundary } from "../session-history.js";
import { buildSessionSummary } from "../session-summary.js";
import { buildSessionTokenUsageSnapshot } from "../session-token-usage.js";
import {
  CONSOLE_WORKBENCH_RAW_EVENT_LIMIT,
  DEFAULT_SESSION_EVENT_LIMIT,
  matchApprovalListRoute,
  matchInputRequestListRoute,
  matchSessionChangesRoute,
  matchSessionFileDiffRoute,
  matchSessionSummaryRoute,
  parseSessionEventLimit,
  writeJson,
} from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";

/**
 * 处理 `GET /sessions/*` 中工作台洞察、Diff、审批列表、输入请求列表与单会话详情兜底路由。
 * 必须在 `handleSessionContentRoutes` 之后执行，因为末尾包含 `/sessions/:id` 兜底匹配。
 */
export async function handleSessionInspectionRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, url, pathname, method } = ctx;
  if (method !== "GET" || !url.startsWith("/sessions/")) {
    return false;
  }

  const {
    sessionManager,
    sessionInsightService,
    sessionTokenUsageStore,
    timelineReadBudget,
  } = deps;

  const sessionWorkbenchRoute = matchSessionChildRoute(url, "/workbench");
  if (sessionWorkbenchRoute) {
    const session = sessionManager.getSessionById(sessionWorkbenchRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionWorkbenchRoute.sessionId,
      });
      return true;
    }

    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const limit = parseSessionEventLimit(parsedUrl.searchParams.get("limit"));
    const rawEvents = sessionManager.listRecentSessionEvents(
      sessionWorkbenchRoute.sessionId,
      CONSOLE_WORKBENCH_RAW_EVENT_LIMIT,
    );
    const eventPage = buildClientSessionEventPage({
      includeRaw: false,
      includeAgentTimeline: true,
      hasMaterializedTimelineItem: (itemId) =>
        sessionManager.hasMaterializedAgentTimelineItem(
          sessionWorkbenchRoute.sessionId,
          itemId,
        ),
      limit,
      direction: "latest",
      hasEarlierEntries: (beforeTimestamp) =>
        sessionManager.listRecentSessionEventsBefore(
          sessionWorkbenchRoute.sessionId,
          1,
          beforeTimestamp,
        ).length > 0,
      loadEntries: (maxEntries, cursor) => {
        const cursorMs = Date.parse(cursor ?? "9999-01-01T00:00:00.000Z");
        return trimSessionTimelineEntriesToRecentTimestampBoundary(
          rawEvents.filter((entry) => {
            const timestamp = Date.parse(entry.message.timestamp);
            return Number.isFinite(timestamp) && timestamp < cursorMs;
          }),
          maxEntries,
        );
      },
    });
    if (!eventPage.nextAfter && rawEvents.length > 0) {
      eventPage.nextAfter = rawEvents.at(-1)?.message.timestamp ?? "";
    }
    const enrichedEventPage = await enrichSessionEventPageWithTurnFiles(
      eventPage,
      {
        getTurnFileCounts: (turnIds) =>
          sessionInsightService.getTurnFileCounts(session, turnIds),
        getTurnFileChanges: (turnIds) =>
          sessionInsightService.getTurnFileChanges(session, turnIds),
      },
    );
    const summaryEvents = rawEvents.slice(-DEFAULT_SESSION_EVENT_LIMIT);
    const pendingApprovals = selectPendingSessionActions(
      sessionManager.listApprovals(sessionWorkbenchRoute.sessionId),
    );
    const pendingInputRequests = selectPendingSessionActions(
      sessionManager.listInputRequests(sessionWorkbenchRoute.sessionId),
    );
    let tokenUsage = sessionTokenUsageStore.getSession(sessionWorkbenchRoute.sessionId);
    if (!tokenUsage) {
      tokenUsage = buildSessionTokenUsageSnapshot(
        sessionManager.listSessionEvents(sessionWorkbenchRoute.sessionId, 2),
      );
    }
    const [overview, changes] = await Promise.all([
      sessionInsightService.getOverview(session),
      sessionInsightService.getChangesSummary(session, CONSOLE_WORKBENCH_CHANGED_FILE_LIMIT),
    ]);
    overview.counts.pendingApprovals = pendingApprovals.length;
    overview.counts.pendingInputs = pendingInputRequests.length;

    writeJson(res, 200, {
      session,
      events: enrichedEventPage,
      summary: buildSessionSummary({
        session,
        approvals: pendingApprovals,
        inputRequests: pendingInputRequests,
        events: summaryEvents,
      }),
      overview,
      changes,
      approvals: pendingApprovals.map(filterApprovalForClient),
      inputRequests: pendingInputRequests,
      tokenUsage,
    });
    return true;
  }

  const sessionOverviewRoute = matchSessionChildRoute(url, "/overview");
  if (sessionOverviewRoute) {
    if (!timelineReadBudget.acquire(res)) {
      res.setHeader("Retry-After", "1");
      writeJson(res, 429, {
        error: "session_overview_busy",
        message: "会话概览读取繁忙，请稍后重试。",
      });
      return true;
    }
    const session = sessionManager.getSessionById(sessionOverviewRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionOverviewRoute.sessionId,
      });
      return true;
    }
    const overview = await sessionInsightService.getOverview(session);
    overview.counts.pendingApprovals = selectPendingSessionActions(
      sessionManager.listApprovals(session.id),
    ).length;
    overview.counts.pendingInputs = selectPendingSessionActions(
      sessionManager.listInputRequests(session.id),
    ).length;
    const overviewTurnIds = new Set([
      session.activeTurnId || "",
      sessionManager.listAgentTimelineItems(session.id, 1)[0]?.turnId || "",
    ].filter(Boolean));
    const [turnFileCounts, turnFileChanges] = await Promise.all([
      sessionInsightService.getTurnFileCounts(session, overviewTurnIds),
      sessionInsightService.getTurnFileChanges(session, overviewTurnIds),
    ]);
    writeJson(res, 200, {
      overview,
      changes: await sessionInsightService.getChangesSummary(session, 5),
      turnFileCounts,
      turnFileChanges,
      tokenUsage: sessionTokenUsageStore.getSession(session.id),
    });
    return true;
  }

  const sessionSummaryRoute = matchSessionSummaryRoute(url);
  if (sessionSummaryRoute) {
    const session = sessionManager.getSessionById(sessionSummaryRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionSummaryRoute.sessionId,
      });
      return true;
    }

    writeJson(res, 200, {
      summary: buildSessionSummary({
        session,
        approvals: sessionManager.listApprovals(sessionSummaryRoute.sessionId),
        inputRequests: sessionManager.listInputRequests(sessionSummaryRoute.sessionId),
        events: sessionManager.listRecentSessionEvents(
          sessionSummaryRoute.sessionId,
          DEFAULT_SESSION_EVENT_LIMIT,
        ),
      }),
    });
    return true;
  }

  const sessionFileDiffRoute = matchSessionFileDiffRoute(url);
  if (sessionFileDiffRoute) {
    const session = sessionManager.getSessionById(sessionFileDiffRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionFileDiffRoute.sessionId,
      });
      return true;
    }

    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const filePath = parsedUrl.searchParams.get("path") ?? "";
    const cursor = Number.parseInt(parsedUrl.searchParams.get("cursor") ?? "0", 10);
    const limit = Number.parseInt(parsedUrl.searchParams.get("limit") ?? "300", 10);
    const ignoreWhitespace = parsedUrl.searchParams.get("ignoreWhitespace") === "true";
    const chunk = await sessionInsightService.getDiffChunk(
      session,
      filePath,
      Number.isFinite(cursor) ? cursor : 0,
      Number.isFinite(limit) ? limit : 300,
      ignoreWhitespace,
    );
    if (!chunk) {
      writeJson(res, 404, {
        error: "diff_not_found",
        message: "未找到该文件的 diff，可能历史事件已被压缩或当前文件没有变更。",
      });
      return true;
    }

    writeJson(res, 200, { diff: chunk });
    return true;
  }

  const sessionChangesRoute = matchSessionChangesRoute(url);
  if (sessionChangesRoute) {
    const session = sessionManager.getSessionById(sessionChangesRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionChangesRoute.sessionId,
      });
      return true;
    }

    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const limit = Number.parseInt(parsedUrl.searchParams.get("limit") ?? "50", 10);
    const rawStatus = parsedUrl.searchParams.get("status") ?? "";
    const status = ["added", "modified", "deleted", "renamed", "unknown"].includes(rawStatus)
      ? rawStatus as "added" | "modified" | "deleted" | "renamed" | "unknown"
      : undefined;
    writeJson(res, 200, {
      changes: await sessionInsightService.listChanges(session, {
        cursor: parsedUrl.searchParams.get("cursor") ?? undefined,
        limit: Number.isFinite(limit) ? limit : 50,
        query: parsedUrl.searchParams.get("query") ?? undefined,
        status,
      }),
    });
    return true;
  }

  const approvalListRoute = matchApprovalListRoute(url);
  if (approvalListRoute) {
    const session = sessionManager.getSessionById(approvalListRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: approvalListRoute.sessionId,
      });
      return true;
    }

    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const status = parsedUrl.searchParams.get("status")?.trim().toLowerCase();
    const limit = parseSessionActionListLimit(parsedUrl.searchParams.get("limit"));
    const approvals = filterSessionActionList(
      sessionManager.listApprovals(approvalListRoute.sessionId),
      { status, limit },
    ).map(filterApprovalForClient);

    writeJson(res, 200, { approvals });
    return true;
  }

  const inputRequestListRoute = matchInputRequestListRoute(url);
  if (inputRequestListRoute) {
    const session = sessionManager.getSessionById(inputRequestListRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: inputRequestListRoute.sessionId,
      });
      return true;
    }

    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const status = parsedUrl.searchParams.get("status")?.trim().toLowerCase();
    const limit = parseSessionActionListLimit(parsedUrl.searchParams.get("limit"));
    writeJson(res, 200, {
      requests: filterSessionActionList(
        sessionManager.listInputRequests(inputRequestListRoute.sessionId),
        { status, limit },
      ),
    });
    return true;
  }

  const sessionId = decodeURIComponent(pathname.slice("/sessions/".length));
  const session = sessionManager.getSessionById(sessionId);
  if (!session) {
    writeJson(res, 404, {
      error: "session_not_found",
      sessionId,
    });
    return true;
  }

  writeJson(res, 200, { session });
  return true;
}
