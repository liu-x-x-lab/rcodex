import { handleNetworkProxy } from "./network-proxy-route.js";
import { parseUsageDateParam } from "../console-usage-period.js";
import { deduplicatePendingApprovalRequests } from "../approval-dedupe.js";
import { buildAppUsageSummary, parseAppUsagePeriod } from "../app-usage-summary.js";
import { latestSessionActivityAt } from "../bootstrap/gateway-console-dashboard.js";
import { buildConsoleActivityFeed } from "../console-activity-feed.js";
import { buildConsoleConnectionSnapshot } from "../console-connection.js";
import {
  CLIENT_ERROR_RECENT_LIMIT,
  getConsoleClientErrorStore,
  MAX_CLIENT_ERROR_BODY_BYTES,
  parseConsoleClientErrorPayload,
} from "../console-client-errors.js";
import { buildConsoleOverview } from "../console-overview.js";
import { buildConsoleQualityAnalytics } from "../console-quality-analytics.js";
import { buildConsoleApprovalDetails } from "../console-summary.js";
import { buildConsoleUsageAnalytics, type ConsoleUsagePeriod } from "../console-usage-analytics.js";
import { buildDiagnosticsInsights } from "../diagnostics-insights.js";
import { handleFilesystemRootsRoute } from "../filesystem-roots-route.js";
import { FILESYSTEM_ROOT_LIMITS } from "../filesystem-roots-store.js";
import { JsonBodyReadError, readJsonBody } from "../http-json-body.js";
import {
  defaultP2pProbeCoordinator,
  P2pProbeError,
  parseP2pProbeRequest,
} from "../p2p-probe.js";
import {
  defaultP2pTunnelManager,
  P2pTunnelError,
  parseP2pTunnelOfferRequest,
} from "../p2p-tunnel-manager.js";
import { buildProviderRuntimeDiagnostics } from "../provider-runtime-diagnostics.js";
import { buildRuntimeModelCatalogFromProviders } from "../runtime-models.js";
import { isVisibleUserSession } from "../session.js";
import { handleSessionListRoute } from "../session-list-route.js";
import { getWebSocketClientSnapshot } from "../websocket-client-registry.js";
import { buildWidgetSummary } from "../widget-summary.js";
import {
  buildRequestOrigin,
  matchDiagnosticsP2pProbeRoute,
  matchP2pTunnelOfferRoute,
  matchP2pTunnelSessionRoute,
  matchP2pTunnelStatusRoute,
  matchSessionImportJobRoute,
  NO_STORE_HEADERS,
  parseConsoleActivityLimit,
  parseConsoleUsagePeriod,
  writeConditionalJson,
  writeJson,
} from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";

// 用量页与看板共用同一份结果和进行中的请求，避免看板另设计价规则。
function getConsoleUsage(deps: GatewayRouteDeps, now: Date, period: ConsoleUsagePeriod, compact: boolean) {
  return deps.consoleDashboard.consoleUsageCacheFor(period, compact, now).get(now, async () =>
    buildConsoleUsageAnalytics({
      now,
      period,
      sessions: deps.sessionManager.listSessions(),
      providers: deps.unifiedProviderService.getAllProviders(),
      usageLedgerSnapshot: deps.usageLedgerStore.toSnapshot(),
      tokenUsageSnapshot: deps.sessionTokenUsageStore.toSnapshot(),
      usageHistorySupplement: deps.usageHistorySupplement,
      localHistory: deps.userPluginRouteService?.localTelemetry?.history?.snapshot,
      pricingCatalog: deps.modelPricingCatalog?.getSnapshot(),
    }, compact),
  );
}

async function getWidgetTodayCost(deps: GatewayRouteDeps, now: Date) {
  try {
    // 精简视图不含金额。缓存加载失败可能返回旧值，跨日不能沿用昨天的估值。
    const result = await getConsoleUsage(deps, now, "today", false);
    if (result.period !== "today" || new Date(result.generatedAt).toDateString() !== now.toDateString()) return;
    if (!("estimatedCost" in result)) return;
    const cost = result.estimatedCost;
    if (cost && typeof cost === "object" && "amount" in cost && typeof cost.amount === "number") {
      return cost.amount;
    }
    return undefined;
  } catch {
    // 金额不可用时仍返回任务与用量摘要。
    return undefined;
  }
}

/**
 * 处理会话列表、规则、可导入线程、模型目录、根目录配置、诊断、Console 统计 API 与看板摘要。
 */
export async function handleConsoleApiRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, url, requestUrl, pathname, method, authorizedAsUser } = ctx;
  const { config, sessionManager, unifiedProviderService, consoleDashboard } = deps;

  if (pathname === "/console-api/system/proxy" || pathname === "/console-api/system/proxy/test") {
    await handleNetworkProxy(ctx, deps);
    return true;
  }
  const sessionListRoute = handleSessionListRoute({
    method,
    pathname,
    searchParams: requestUrl.searchParams,
    listSessions: () => sessionManager.listSessions(),
  });
  if (sessionListRoute) {
    if (method === "GET" && sessionListRoute.statusCode === 200) {
      writeConditionalJson(req, res, sessionListRoute.statusCode, sessionListRoute.body);
    } else {
      writeJson(res, sessionListRoute.statusCode, sessionListRoute.body);
    }
    return true;
  }

  if (method === "GET" && url === "/approval-rules") {
    writeJson(res, 200, {
      rules: sessionManager.listApprovalRules(),
    });
    return true;
  }

  if (method === "GET" && url === "/importable-threads") {
    writeJson(
      res,
      200,
      await sessionManager.listImportableThreadGroups(
        unifiedProviderService.getAllProviders(),
        req.headers["x-rcodex-import-view"] === "groups",
      ),
      { Vary: "X-Rcodex-Import-View", "Cache-Control": "private, no-store" },
    );
    return true;
  }

  if (method === "GET") {
    const importJobRoute = matchSessionImportJobRoute(url);
    if (importJobRoute) {
      const job = deps.sessionImportJobService.get(importJobRoute.jobId);
      if (!job) {
        writeJson(res, 404, {
          error: "session_import_job_not_found",
          message: "导入任务不存在或已过期",
        });
        return true;
      }
      res.setHeader("Cache-Control", "private, no-store");
      writeJson(res, 200, { job });
      return true;
    }
  }

  if (method === "GET" && url === "/models") {
    writeJson(
      res,
      200,
      buildRuntimeModelCatalogFromProviders(
        unifiedProviderService.getAllProviders(),
        config,
        await consoleDashboard.loadRuntimeModelOptions(),
      ),
    );
    return true;
  }

  const filesystemRootsRoute = await handleFilesystemRootsRoute(
    {
      method,
      pathname,
      authorized: authorizedAsUser,
      readBody: () => readJsonBody(req, FILESYSTEM_ROOT_LIMITS.bodyBytes),
    },
    deps.filesystemRootsStore,
    (canonicalRoot) => {
      deps.workspaceGitStatusService.addAllowedFilesystemRoot(canonicalRoot);
      deps.workspaceGitBrowserService.addAllowedFilesystemRoot(canonicalRoot);
      deps.workspaceGitHistoryService.addAllowedFilesystemRoot(canonicalRoot);
    },
  );
  if (filesystemRootsRoute) {
    writeJson(res, filesystemRootsRoute.statusCode, filesystemRootsRoute.body, NO_STORE_HEADERS);
    return true;
  }

  if (method === "POST" && pathname === "/console-api/client-errors") {
    if (!authorizedAsUser) {
      writeJson(res, 401, { error: "unauthorized" }, NO_STORE_HEADERS);
      return true;
    }
    const store = getConsoleClientErrorStore(config.dataDir);
    // 仅按主鉴权身份生成限流键，防止 Bearer 客户端变换无害 Cookie 绕过限流桶。
    const sourceKey =
      req.headers.authorization?.trim() ||
      req.headers.cookie?.trim() ||
      req.socket?.remoteAddress ||
      "anonymous";
    if (!store.allowRequest(sourceKey)) {
      writeJson(res, 429, { error: "rate_limited" }, NO_STORE_HEADERS);
      return true;
    }
    let body: unknown;
    try {
      body = await readJsonBody(req, MAX_CLIENT_ERROR_BODY_BYTES);
    } catch (error) {
      if (error instanceof JsonBodyReadError) {
        const statusCode = error.code === "request_body_too_large" ? 413 : 400;
        writeJson(res, statusCode, { error: error.code }, NO_STORE_HEADERS);
        return true;
      }
      writeJson(res, 400, { error: "invalid_json_body" }, NO_STORE_HEADERS);
      return true;
    }
    const parsed = parseConsoleClientErrorPayload(body);
    if (!parsed.ok) {
      writeJson(res, 400, { error: "invalid_client_error_payload", detail: parsed.error }, NO_STORE_HEADERS);
      return true;
    }
    store.record(parsed.value);
    res.writeHead(204, NO_STORE_HEADERS);
    res.end();
    return true;
  }

  if (method === "GET" && url === "/diagnostics") {
    const now = new Date();
    const insights = await buildDiagnosticsInsights({
      now,
      loadServerHealth: () => consoleDashboard.getConsoleServerHealth(now),
      getClients: getWebSocketClientSnapshot,
    });
    const sessions = sessionManager.listSessions().filter(s => s.internalOrigin !== "botgroup");
    const updateSnapshot = await deps.updateManifestService.getSnapshot();
    const diagnosticsUpdateSourceUrl =
      updateSnapshot.updateSourceUrl ||
      `${buildRequestOrigin(req, config.port)}/rcodex/version.json`;
    const runningCount = sessions.filter(
      (session) =>
        session.status === "running" || session.status === "starting",
    ).length;
    const pendingApprovalCount = sessions.filter(
      (session) => session.status === "waiting-approval",
    ).length;
    writeJson(res, 200, {
      gatewayName: config.gatewayName,
      gatewayVersion: config.gatewayVersion,
      timestamp: new Date().toISOString(),
      ...insights,
      updateSourceUrl: diagnosticsUpdateSourceUrl,
      gatewayUpdate: updateSnapshot.gatewayUpdate,
      appCompatibility: updateSnapshot.appCompatibility,
      allowedFilesystemRoots: config.allowedFilesystemRoots,
      sessionCount: sessions.length,
      runningCount,
      pendingApprovalCount,
      sessionRuntime: sessionManager.getSessionRuntimeDiagnostics(),
      schedules: {
        ...deps.scheduleEngine.getDiagnostics(),
        active: deps.scheduleStore.listSchedules({ status: "active" }).total,
        runs: deps.scheduleStore.listRuns().total,
        pendingNotifications: deps.scheduleStore.listOutbox({ status: "queued" }).total
          + deps.scheduleStore.listOutbox({ status: "failed" }).total,
        channels: deps.scheduleStore.listChannels().length,
      },
      agentProviders: {
        items: buildProviderRuntimeDiagnostics(
          unifiedProviderService.getAllProviders(),
        ),
      },
      recentConsoleErrors: getConsoleClientErrorStore(config.dataDir).getRecent(CLIENT_ERROR_RECENT_LIMIT),
    });
    return true;
  }

  if (method === "GET" && pathname === "/console-api/summary") {
    writeJson(
      res,
      200,
      await consoleDashboard.getConsoleSummary(
        buildRequestOrigin(req, config.port),
        sessionManager.listSessions(),
        requestUrl.searchParams.get("view") === "console",
      ),
    );
    return true;
  }

  if (method === "POST" && matchDiagnosticsP2pProbeRoute(pathname)) {
    try {
      const body = await readJsonBody(req, 16 * 1024);
      const parsed = parseP2pProbeRequest(body);
      const result = await defaultP2pProbeCoordinator.startProbe(parsed);
      writeJson(res, 200, result, NO_STORE_HEADERS);
    } catch (error) {
      if (error instanceof P2pProbeError) {
        writeJson(res, error.statusCode, { error: error.code, message: error.message }, NO_STORE_HEADERS);
      } else {
        writeJson(
          res,
          400,
          {
            error: "p2p_probe_invalid_request",
            message: error instanceof Error ? error.message : "P2P 探测请求无效。",
          },
          NO_STORE_HEADERS,
        );
      }
    }
    return true;
  }

  if (method === "POST" && matchP2pTunnelOfferRoute(pathname)) {
    if (!authorizedAsUser) {
      writeJson(res, 401, { error: "unauthorized", message: "缺少有效认证信息" }, NO_STORE_HEADERS);
      return true;
    }
    try {
      const body = await readJsonBody(req, 16 * 1024);
      const parsed = parseP2pTunnelOfferRequest(body);
      const result = await defaultP2pTunnelManager.createOffer(parsed, config.port);
      writeJson(res, 200, result, NO_STORE_HEADERS);
    } catch (error) {
      if (error instanceof P2pTunnelError) {
        writeJson(res, error.statusCode, { error: error.code, message: error.message }, NO_STORE_HEADERS);
      } else {
        writeJson(
          res,
          400,
          {
            error: "p2p_tunnel_invalid_request",
            message: error instanceof Error ? error.message : "P2P 隧道请求无效。",
          },
          NO_STORE_HEADERS,
        );
      }
    }
    return true;
  }

  if (method === "GET" && matchP2pTunnelStatusRoute(pathname)) {
    if (!authorizedAsUser) {
      writeJson(res, 401, { error: "unauthorized", message: "缺少有效认证信息" }, NO_STORE_HEADERS);
      return true;
    }
    writeJson(res, 200, defaultP2pTunnelManager.getStatus(), NO_STORE_HEADERS);
    return true;
  }

  if (method === "DELETE") {
    const tunnelSessionRoute = matchP2pTunnelSessionRoute(pathname);
    if (tunnelSessionRoute) {
      if (!authorizedAsUser) {
        writeJson(res, 401, { error: "unauthorized", message: "缺少有效认证信息" }, NO_STORE_HEADERS);
        return true;
      }
      if (!/^[0-9a-f]{16}$/.test(tunnelSessionRoute.sessionId)) {
        writeJson(
          res,
          400,
          { error: "p2p_tunnel_invalid_request", message: "sessionId 格式无效。" },
          NO_STORE_HEADERS,
        );
        return true;
      }
      defaultP2pTunnelManager.closeSession(tunnelSessionRoute.sessionId);
      writeJson(res, 200, { ok: true }, NO_STORE_HEADERS);
      return true;
    }
  }

  if (method === "GET" && pathname === "/console-api/approvals") {
    const sessions = sessionManager.listSessions().filter((session) => isVisibleUserSession(session))
      .map((session) => ({
        session,
        approvals: deduplicatePendingApprovalRequests(sessionManager.listApprovals(session.id)),
      }));
    writeJson(res, 200, buildConsoleApprovalDetails(sessions, sessionManager.listApprovalRules()), NO_STORE_HEADERS);
    return true;
  }

  if (method === "GET" && pathname === "/console-api/overview") {
    const now = new Date();
    const overview = await consoleDashboard.consoleOverviewCache.get(now, async () => {
      const sessions = sessionManager.listSessions();
      const summaries = await consoleDashboard.getConsoleSessionSummaries(
        sessions.filter((session) => isVisibleUserSession(session)),
        now,
      );
      return buildConsoleOverview({
        now,
        sessions,
        summaries,
        tokenTotals: consoleDashboard.buildConsoleTokenTotals(sessions),
        usageLedgerSummary: deps.usageLedgerStore.summarize(now),
        serverHealth: await consoleDashboard.getConsoleServerHealth(now),
      });
    });
    writeJson(res, 200, overview);
    return true;
  }

  if (method === "GET" && pathname === "/api/usage/summary") {
    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const period = parseAppUsagePeriod(parsedUrl.searchParams.get("period"));
    if (!period) {
      writeJson(res, 400, {
        error: "invalid_usage_period",
        message: "period 仅支持 today、yesterday、this_week、this_month、7d、30d、all 或 date。",
      });
      return true;
    }
    const now = new Date();
    const selectedDate = period === "date" ? parseUsageDateParam(parsedUrl.searchParams.get("date"), now) : undefined;
    if (period === "date" && !selectedDate) {
      writeJson(res, 400, {
        error: "invalid_usage_date",
        message: "date 须为不晚于今日的有效日期（YYYY-MM-DD）。",
      });
      return true;
    }
    deps.modelPricingCatalog?.ensureFreshInBackground();
    const summary = await consoleDashboard.appUsageCacheFor(selectedDate ? `date:${selectedDate}` : period, now).get(now, async () =>
      buildAppUsageSummary({
        now,
        selectedDate,
        localHistory: deps.userPluginRouteService?.localTelemetry?.history?.snapshot,
        usageHistorySupplement: deps.usageHistorySupplement,
        tokenUsageSnapshot: deps.userPluginRouteService?.localTelemetry?.history?.snapshot?.length
          ? deps.sessionTokenUsageStore.toSnapshot() : undefined,
        period,
        snapshot: deps.usageLedgerStore.toSnapshot(),
        sessions: sessionManager.listSessions(),
        providers: unifiedProviderService.getAllProviders(),
        pricingCatalog: deps.modelPricingCatalog?.getSnapshot(),
      }),
    );
    writeConditionalJson(req, res, 200, summary);
    return true;
  }

  if (
    method === "POST"
    && (pathname === "/console-api/usage-pricing/refresh" || pathname === "/api/usage/pricing/refresh")
  ) {
    if (!deps.modelPricingCatalog) {
      writeJson(res, 503, {
        ok: false,
        error: "pricing_catalog_unavailable",
        message: "模型定价服务未启用。",
      });
      return true;
    }
    try {
      const snapshot = await deps.modelPricingCatalog.refreshNow();
      consoleDashboard.clearConsoleUsageCaches();
      writeJson(res, 200, {
        ok: true,
        source: snapshot.source,
        fetchedAt: snapshot.fetchedAt,
        modelCount: snapshot.modelCount,
      });
    } catch (error) {
      writeJson(res, 502, {
        ok: false,
        error: "pricing_refresh_failed",
        message: error instanceof Error ? error.message : "刷新 models.dev 模型价格失败",
      });
    }
    return true;
  }

  if (method === "GET" && pathname === "/console-api/usage-analytics") {
    const now = new Date();
    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const period = parseConsoleUsagePeriod(parsedUrl.searchParams.get("period"));
    const compact = parsedUrl.searchParams.get("view") === "console";
    const refreshPricing = parsedUrl.searchParams.get("refreshPricing") === "1";
    if (refreshPricing && deps.modelPricingCatalog) {
      await deps.modelPricingCatalog.refreshNow().catch(() => undefined);
      consoleDashboard.clearConsoleUsageCaches();
    } else {
      deps.modelPricingCatalog?.ensureFreshInBackground();
    }
    const analytics = await getConsoleUsage(deps, now, period, compact);
    writeJson(res, 200, analytics);
    return true;
  }

  if (method === "GET" && pathname === "/console-api/quality-analytics") {
    const now = new Date();
    const analytics = await consoleDashboard.consoleQualityCache.get(now, async () => {
      const sessions = sessionManager.listSessions();
      return buildConsoleQualityAnalytics({
        now,
        sessions,
        summaries: await consoleDashboard.getConsoleSessionSummaries(
          sessions.filter((session) => isVisibleUserSession(session)),
          now,
        ),
        tokenTotals: consoleDashboard.buildConsoleTokenTotals(sessions),
      });
    });
    writeJson(res, 200, analytics);
    return true;
  }

  if (method === "GET" && pathname === "/console-api/activity-feed") {
    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const limit = parseConsoleActivityLimit(parsedUrl.searchParams.get("limit"));
    const sessions = sessionManager
      .listSessions()
      .filter((session) => isVisibleUserSession(session))
      .sort(
        (left, right) =>
          Date.parse(latestSessionActivityAt(right)) -
          Date.parse(latestSessionActivityAt(left)),
      )
      .slice(0, 80);
    const now = new Date();
    const eventsBySession = await consoleDashboard.getConsoleActivityEvents(sessions, now);
    writeJson(
      res,
      200,
      buildConsoleActivityFeed({
        now,
        sessions,
        eventsBySession,
        cursor: parsedUrl.searchParams.get("cursor") ?? undefined,
        limit,
      }),
    );
    return true;
  }

  if (method === "GET" && pathname === "/console-api/connection") {
    writeJson(
      res,
      200,
      await buildConsoleConnectionSnapshot({
        config,
        relayPublicBaseUrl: deps.relayController.getPublicBaseUrlForConnection(),
        relayE2ee: deps.relayController.getE2eePublicInfo(),
        currentOrigin: buildRequestOrigin(req, config.port),
        appReleaseDirectoryPath: deps.appReleaseDirectoryPath,
        versionDirectoryPath: deps.versionDirectoryPath,
        updateManifestService: deps.updateManifestService,
      }),
    );
    return true;
  }

  if (method === "GET" && pathname === "/console-api/server-health") {
    writeJson(res, 200, await consoleDashboard.getConsoleServerHealth(new Date()));
    return true;
  }

  if (method === "GET" && pathname === "/widget/summary") {
    const botGroups = await deps.botGroupService.getWidgetGroupSnapshots().catch(() => []);
    const activeGroupBotIds = new Set<string>();
    for (const group of botGroups) {
      for (const botId of group.activeBotIds ?? []) {
        activeGroupBotIds.add(botId);
      }
    }
    const taskBots = await deps.taskBotService.getWidgetBotSnapshots(activeGroupBotIds).catch(() => []);
    const now = new Date();
    const usageLedger = deps.usageLedgerStore.summarize(now);
    const summary = buildWidgetSummary({
      now,
      todayEstimatedCostUsd: await getWidgetTodayCost(deps, now),
      gatewayName: config.gatewayName,
      gatewayVersion: config.gatewayVersion,
      sessions: sessionManager.listSessions(),
      listApprovals: (sessionId) => sessionManager.listApprovals(sessionId),
      listInputRequests: (sessionId) => sessionManager.listInputRequests(sessionId),
      listEvents: (sessionId) => sessionManager.listRecentSessionEvents(sessionId, 30),
      usageLedger,
      botGroups,
      taskBots,
    });
    writeConditionalJson(req, res, 200, summary);
    return true;
  }

  return false;
}
