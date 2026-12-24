import { artifactHomeResolver } from "../taskbot-session-artifacts.js";
import { pushRoute } from "../push-route.js";
import { avatarRoute } from "../leaderboard-avatar.js";
import { leaderboardRoute } from "../leaderboard-route.js";
import { handleAgentResources } from "../agent-resource-route.js";
import { handleStorageRoute } from "../storage-governance-route.js";
import fs from "node:fs/promises";
import { createHttpDisconnectAbortController } from "../ai-draft-generator.js";
import { handleAccountRoutes } from "./account-routes.js";
import { handleAcpRuntimeSettingsRoute } from "../acp-runtime-settings-route.js";
import { handleLocalTelemetrySettingsRoute } from "../local-telemetry/local-telemetry-settings-route.js";
import { handleLocalAppOpenSettingsRoute } from "../local-app-open-settings-route.js";
import { handleManagedWorkspaceRootRoute } from "../managed-workspace-root-route.js";
import { handleChunkedAttachmentUploadRoute } from "../attachment-chunked-upload.js";
import { isAuthenticatedChannelPluginRoute } from "../channel-plugin-route.js";
import { isAuthenticatedSkillCenterRoute } from "../skill-center/route.js";
import { isAuthenticatedUserPluginRoute } from "../user-plugins/route.js";
import { matchCodexExtensionRoute } from "../codex-extension-route.js";
import { CodexExtensionValidationError } from "../codex-extension-service.js";
import { handleConsoleGatewayUpdateRoute } from "../console-gateway-update-route.js";
import { handleExtensionCenterRoute } from "../extension-center-route.js";
import { handleGatewayMemoryRoute } from "../gateway-memory-route.js";
import { handleMemoryGovernanceRoute } from "../memory-bridge/memory-governance-route.js";
import { JsonBodyReadError, readJsonBody } from "../http-json-body.js";
import { handleModelCapabilitiesModelsDevRoute } from "../model-capabilities-models-dev-route.js";
import { handleModelReasoningPolicyRoute } from "../model-reasoning-policy-route.js";
import { handleGatewayRelayConsoleRoute } from "../relay-console-route.js";
import { handleSystemComponentsRoute } from "../memory-bridge/system-components-route.js";
import { isAuthenticatedScheduleRoute } from "../schedule-route.js";
import { sessionTypeOf } from "../session.js";
import { handleSessionSubagentStopRoute } from "../session-subagent-stop-route.js";
import {
  handleBotGroupAttachmentRoute,
  handleBotGroupFileRoute,
  handleBotGroupRoute,
  handleBotGroupStreamRoute,
} from "../botgroup/botgroup-route.js";
import { handleTaskBotAttachmentRoute } from "../taskbot-attachment.js";
import { handleTaskBotAvatarMediaRoute } from "../taskbot-avatar-media.js";
import { resolveTaskBotPresetAvatarsDir } from "../taskbot-preset-avatars.js";
import { handleTaskBotFileRoute } from "../taskbot-files.js";
import { handleTaskBotAdminRoute } from "../taskbot-route.js";
import { handleTemplateLibraryRoute } from "../templates/template-route.js";
import { handleTurnFileUndoRoute } from "../turn-file-undo-route.js";
import { handleUsageReportRoute } from "../usage-report-route.js";
import { isPathWithinAllowedRoots } from "../workspace-path.js";
import {
  hasString,
  isRecord,
  NO_STORE_HEADERS,
  writeCodexExtensionError,
  writeConditionalJson,
  writeJson,
} from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";
import { getSessionAttachmentDirectory } from "./session-attachment-helpers.js";

/**
 * 处理认证后的平台能力路由：TaskBot 管理、记忆系统、用量上报、子 Agent 停止、
 * 文件回滚、分片上传、模型能力策略、Relay、渠道插件、定时任务、Gateway 自升级与扩展中心。
 */
export async function handlePlatformRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, url, requestUrl, pathname, method, authorizedAsUser } = ctx;
  const { allowedFilesystemRoots, sessionManager } = deps;
  if (await pushRoute(ctx,deps.pushService)) return true;
  if (await handleLocalTelemetrySettingsRoute({
    req, res, method, pathname, authorized: authorizedAsUser, local: deps.userPluginRouteService?.localTelemetry,
    readBody: () => readJsonBody(req, 1024),
  })) return true;
  if (await handleLocalAppOpenSettingsRoute({
    req, res, method, pathname, authorized: authorizedAsUser, config: deps.config,
    readBody: () => readJsonBody(req, 16 * 1024),
  })) return true;

  if (deps.agentResources && await handleAgentResources(ctx, deps.agentResources)) return true;
  if (deps.storageGovernance && await handleStorageRoute(ctx, deps.storageGovernance)) return true;
  if (deps.accountProfileStore) {
    const accountHandled = await handleAccountRoutes(ctx, {
      config: deps.config,
      accountProfileStore: deps.accountProfileStore,
    });
    if (accountHandled) {
      if (res.statusCode === 200 && ["POST","PUT","PATCH","DELETE"].includes(method) &&
          (pathname === "/account/profile" || pathname === "/account/avatar")) {
        deps.tokenTelemetry?.accountChanged();
      }
      return true;
    }
  }

  const taskBotAvatarMediaHandled = await handleTaskBotAvatarMediaRoute({
    method,
    pathname,
    authorized: authorizedAsUser,
    req,
    res,
    avatarsDir: deps.taskBotService.store.avatarsDir,
    presetAvatarsDir: resolveTaskBotPresetAvatarsDir(),
  });
  if (taskBotAvatarMediaHandled) {
    return true;
  }

  const taskBotFileHandled = await handleTaskBotFileRoute({
    resolveAntigravityHomeDir: artifactHomeResolver(deps.config),
    method,
    pathname,
    searchParams: requestUrl.searchParams,
    authorized: authorizedAsUser,
    req,
    res,
    service: deps.taskBotService,
    allowedFilesystemRoots,
  });
  if (taskBotFileHandled) {
    return true;
  }

  const taskBotAttachmentHandled = await handleTaskBotAttachmentRoute({
    method,
    pathname,
    authorized: authorizedAsUser,
    req,
    res,
    service: deps.taskBotService,
  });
  if (taskBotAttachmentHandled) {
    return true;
  }

  const taskBotDisconnect =
    method === "POST" && pathname === "/taskbots/ai-draft"
      ? createHttpDisconnectAbortController(req, res)
      : undefined;
  let taskBotAdminRoute: Awaited<ReturnType<typeof handleTaskBotAdminRoute>>;
  try {
    taskBotAdminRoute = await handleTaskBotAdminRoute(
      {
        method,
        pathname,
        searchParams: requestUrl.searchParams,
        authorized: authorizedAsUser,
        readBody: (maxBytes) => readJsonBody(req, maxBytes ?? 320 * 1024),
        ...(taskBotDisconnect ? { signal: taskBotDisconnect.controller.signal } : {}),
      },
      {
        service: deps.taskBotService,
        modelGroupService: deps.modelGroupService,
        templateApplyService: deps.templateApplyService,
        validateWorkspacePath: (workspacePath) => {
          if (!isPathWithinAllowedRoots(workspacePath, allowedFilesystemRoots)) {
            throw new Error("workspace_not_allowed");
          }
        },
      },
    );
  } finally {
    taskBotDisconnect?.dispose();
  }
  if (taskBotAdminRoute) {
    if (res.writableEnded || res.destroyed) {
      return true;
    }
    const isConditionalTaskBotGet =
      method === "GET"
      && taskBotAdminRoute.status === 200
      && (pathname === "/taskbots" || /^\/taskbots\/[^/]+\/chat$/.test(pathname));
    if (isConditionalTaskBotGet) {
      writeConditionalJson(req, res, taskBotAdminRoute.status, taskBotAdminRoute.body);
      return true;
    }
    res.setHeader("Cache-Control", "no-store");
    writeJson(res, taskBotAdminRoute.status, taskBotAdminRoute.body);
    return true;
  }

  const botGroupStreamHandled = await handleBotGroupStreamRoute({
    method,
    pathname,
    searchParams: requestUrl.searchParams,
    authorized: authorizedAsUser,
    req,
    res,
    service: deps.botGroupService,
  });
  if (botGroupStreamHandled) {
    return true;
  }

  const botGroupAttachmentHandled = await handleBotGroupAttachmentRoute({
    method,
    pathname,
    authorized: authorizedAsUser,
    req,
    res,
    service: deps.botGroupService,
  });
  if (botGroupAttachmentHandled) {
    return true;
  }

  const botGroupFileHandled = await handleBotGroupFileRoute({
    method,
    pathname,
    searchParams: requestUrl.searchParams,
    authorized: authorizedAsUser,
    req,
    res,
    service: deps.botGroupService,
    allowedFilesystemRoots,
  });
  if (botGroupFileHandled) {
    return true;
  }

  const botGroupDisconnect =
    method === "POST" && (pathname === "/botgroups/ai-draft" || pathname === "/api/botgroups/ai-draft")
      ? createHttpDisconnectAbortController(req, res)
      : undefined;
  let botGroupRoute: Awaited<ReturnType<typeof handleBotGroupRoute>>;
  try {
    botGroupRoute = await handleBotGroupRoute(
      {
        method,
        pathname,
        searchParams: requestUrl.searchParams,
        authorized: authorizedAsUser,
        readBody: (maxBytes) => readJsonBody(req, maxBytes ?? 320 * 1024),
        ...(botGroupDisconnect ? { signal: botGroupDisconnect.controller.signal } : {}),
      },
      deps.botGroupService,
      { allowedFilesystemRoots },
    );
  } finally {
    botGroupDisconnect?.dispose();
  }
  if (botGroupRoute) {
    if (res.writableEnded || res.destroyed) {
      return true;
    }
    const normalizedGroupPath = pathname.startsWith("/api/botgroups")
      ? pathname.slice("/api".length)
      : pathname;
    if (method === "GET" && botGroupRoute.status === 200 && normalizedGroupPath === "/botgroups") {
      writeConditionalJson(req, res, botGroupRoute.status, botGroupRoute.body);
      return true;
    }
    res.setHeader("Cache-Control", "no-store");
    writeJson(res, botGroupRoute.status, botGroupRoute.body);
    return true;
  }

  if (deps.templateStore && deps.templateApplyService) {
    const templateRoute = await handleTemplateLibraryRoute(
      {
        method,
        pathname,
        searchParams: requestUrl.searchParams,
        authorized: authorizedAsUser,
        readBody: (maxBytes) => readJsonBody(req, maxBytes ?? 512 * 1024),
      },
      {
        store: deps.templateStore,
        applyService: deps.templateApplyService,
        marketService: deps.marketService,
      },
    );
    if (templateRoute) {
      if (res.writableEnded || res.destroyed) {
        return true;
      }
      const normalizedTemplatePath = pathname.startsWith("/api/templates")
        ? pathname.slice("/api".length)
        : pathname;
      if (
        method === "GET"
        && templateRoute.status === 200
        && (normalizedTemplatePath === "/templates/roles" || normalizedTemplatePath === "/templates/blueprints")
      ) {
        writeConditionalJson(req, res, templateRoute.status, templateRoute.body);
        return true;
      }
      res.setHeader("Cache-Control", "no-store");
      writeJson(res, templateRoute.status, templateRoute.body);
      return true;
    }
  }

  const memoryGovernanceRoute = await handleMemoryGovernanceRoute(
    {
      method,
      pathname,
      searchParams: requestUrl.searchParams,
      authorized: authorizedAsUser,
      readBody: (maxBytes) => readJsonBody(req, maxBytes ?? 64 * 1024),
    },
    deps.memoryGovernanceService,
    deps.memoryBridge,
  );
  if (memoryGovernanceRoute) {
    writeJson(res, memoryGovernanceRoute.statusCode, memoryGovernanceRoute.body, NO_STORE_HEADERS);
    return true;
  }

  const memoryRoute = await handleGatewayMemoryRoute(
    {
      method,
      pathname,
      searchParams: requestUrl.searchParams,
      authorized: authorizedAsUser,
      readBody: () => readJsonBody(req, 64 * 1024),
    },
    deps.gatewayMemory,
    {
      sessionExists: (id) => { const session = sessionManager.getSessionById(id); return !!session && session.internalOrigin !== "botgroup"; },
      workspaceAllowed: (value) => isPathWithinAllowedRoots(value, allowedFilesystemRoots),
      legacyMode: deps.config.legacyMemoryMode,
    },
  );
  if (memoryRoute) {
    res.setHeader("Cache-Control", "no-store");
    if (deps.config.legacyMemoryMode === "readonly" && method === "GET" && memoryRoute.status < 400) {
      res.setHeader("X-Rcodex-Memory-Deprecated", "step2-readonly");
    }
    writeJson(res, memoryRoute.status, memoryRoute.body);
    return true;
  }

  const subagentStopRoute = await handleSessionSubagentStopRoute(
    {
      method,
      pathname,
      authorized: authorizedAsUser,
      readBody: () => readJsonBody(req, 48 * 1024),
    },
    sessionManager,
  );
  if (pathname === "/app/usage-report" || pathname === "/console-api/usage-report") {
    if (!authorizedAsUser) {
      writeJson(res, 401, { error: "unauthorized", message: "缺少有效认证信息" });
      return true;
    }
    try {
      const result = await handleUsageReportRoute({
        method,
        pathname,
        readBody: () => readJsonBody(req, 8 * 1024),
        deps: {
          recordApp: (value) => deps.appUsageRegistry.record(value),
          isEnabled: () => deps.usageReportScheduler.getStatus().enabled,
          getStatus: () => deps.usageReportScheduler.getStatus(),
          setEnabled: (enabled, interval) => deps.usageReportScheduler.configure(enabled, interval),
        },
      });
      if (result) {
        res.setHeader("Cache-Control", "no-store");
        writeJson(res, result.statusCode, result.body);
        return true;
      }
    } catch {
      writeJson(res, 400, { error: "invalid_request" });
      return true;
    }
  }
  if (subagentStopRoute) {
    res.setHeader("Cache-Control", "no-store");
    writeJson(res, subagentStopRoute.statusCode, subagentStopRoute.body);
    return true;
  }

  const undoRoute = await handleTurnFileUndoRoute(
    {
      method,
      pathname,
      authorized: authorizedAsUser,
      readBody: () => readJsonBody(req, 4096),
    },
    deps.turnFileUndo,
  );
  if (undoRoute) {
    res.setHeader("Cache-Control", "no-store");
    writeJson(res, undoRoute.statusCode, undoRoute.body);
    return true;
  }

  if (await handleChunkedAttachmentUploadRoute(
    req,
    res,
    { method, pathname, authorized: authorizedAsUser },
    {
      store: deps.chunkedAttachmentUploadStore,
      getSessionById: (id) => { const session = sessionManager.getSessionById(id); return session?.internalOrigin === "botgroup" ? undefined : session; },
      isSessionWorkspaceAllowed: (session) => (
        sessionTypeOf(session) === "assistant"
        || isPathWithinAllowedRoots(session.workspacePath, allowedFilesystemRoots)
      ),
      prepareAttachmentDirectory: async (session) => {
        const attachmentDirectory = getSessionAttachmentDirectory(
          session,
          deps.assistantSessionRuntime,
        );
        if (sessionTypeOf(session) === "assistant") {
          await deps.assistantSessionRuntime.ensureAttachmentDirectory(
            session.id,
            { existingSession: true, persistedWorkspacePath: session.assistantWorkspacePath },
          );
        } else {
          await fs.mkdir(attachmentDirectory, { recursive: true });
        }
        return attachmentDirectory;
      },
      readJsonBody,
    },
  )) {
    return true;
  }

  if (pathname === "/model-reasoning-policy") {
    if (!deps.reasoningPolicyReadBudget.acquire(res)) {
      writeJson(res, 429, { error: "model_reasoning_policy_overloaded", message: "请求过于频繁，请稍后重试。" });
      return true;
    }
    const result = await handleModelReasoningPolicyRoute(
      {
        method,
        pathname,
        authorized: authorizedAsUser,
        readBody: () => readJsonBody(req, 1024 * 1024 + 1024),
      },
      deps.modelReasoningPolicyStore,
    );
    writeJson(res, result!.statusCode, result!.body);
    if (method === "PUT" && result!.statusCode === 200) {
      console.info("[model-reasoning-policy]", JSON.stringify({
        revision: deps.modelReasoningPolicyStore.revision(),
        modelCount: deps.modelReasoningPolicyStore.document().models.length,
      }));
    }
    return true;
  }

  if (pathname === "/model-capabilities/models-dev" || pathname === "/model-capabilities/models-dev/match") {
    if (!deps.reasoningPolicyReadBudget.acquire(res)) {
      writeJson(res, 429, { error: "model_capabilities_overloaded", message: "请求过于频繁，请稍后重试。" });
      return true;
    }
    const result = await handleModelCapabilitiesModelsDevRoute(
      {
        method,
        pathname,
        searchParams: requestUrl.searchParams,
        authorized: authorizedAsUser,
        readBody: () => readJsonBody(req, 64 * 1024),
      },
      deps.piModelCatalogService,
      deps.modelReasoningPolicyStore,
    );
    if (result) {
      res.setHeader("Cache-Control", "no-store");
      writeJson(res, result.statusCode, result.body);
      return true;
    }
  }

  if (pathname === "/console-api/relay") {
    try {
      const result = await handleGatewayRelayConsoleRoute({
        method,
        pathname,
        body: method === "POST" || method === "PUT"
          ? await readJsonBody(req, 4 * 1024)
          : undefined,
        controller: deps.relayController,
      });
      if (result) {
        writeJson(res, result.statusCode, result.body, NO_STORE_HEADERS);
        return true;
      }
    } catch (error) {
      if (error instanceof JsonBodyReadError) {
        writeJson(
          res,
          error.code === "request_body_too_large" ? 413 : 400,
          { error: error.code, message: "请求体格式无效或超出大小限制。" },
          NO_STORE_HEADERS,
        );
        return true;
      }
      writeJson(res, 500, {
        error: "gateway_relay_update_failed",
        message: "远程访问设置保存失败，请稍后重试。",
      }, NO_STORE_HEADERS);
      return true;
    }
  }

  if (await avatarRoute(ctx,deps.tokenTelemetry)) return true;
  const leaderboard = await leaderboardRoute({
    method, pathname, authorizedAsUser, searchParams: requestUrl.searchParams,
    readBody: () => readJsonBody(req, 4096),
  }, deps.tokenTelemetry);
  if (leaderboard) {
    writeJson(res, leaderboard.status, leaderboard.body, NO_STORE_HEADERS);
    return true;
  }

  const systemComponentsRoute = await handleSystemComponentsRoute(
    {
      method,
      pathname,
      searchParams: requestUrl.searchParams,
      authorizedAsUser,
      readBody: (maxBytes) => readJsonBody(req, maxBytes ?? 32 * 1024),
    },
    deps.memoryBridge,
    () => deps.unifiedProviderService.getAllProviders(),
  );
  if (systemComponentsRoute) {
    writeJson(res, systemComponentsRoute.statusCode, systemComponentsRoute.body, NO_STORE_HEADERS);
    return true;
  }

  const acpRuntimeSettingsRoute = await handleAcpRuntimeSettingsRoute(
    {
      method,
      pathname,
      authorized: authorizedAsUser,
      readBody: () => readJsonBody(req, 8 * 1024),
    },
    deps.acpRuntimeSettingsStore,
  );
  if (acpRuntimeSettingsRoute) {
    writeJson(res, acpRuntimeSettingsRoute.statusCode, acpRuntimeSettingsRoute.body, NO_STORE_HEADERS);
    return true;
  }

  if (deps.managedWorkspaceRootStore) {
    const managedWorkspaceRootRoute = await handleManagedWorkspaceRootRoute(
      {
        method,
        pathname,
        authorized: authorizedAsUser,
        readBody: () => readJsonBody(req, 8 * 1024),
      },
      deps.managedWorkspaceRootStore,
    );
    if (managedWorkspaceRootRoute) {
      writeJson(res, managedWorkspaceRootRoute.statusCode, managedWorkspaceRootRoute.body, NO_STORE_HEADERS);
      return true;
    }
  }

  if (isAuthenticatedChannelPluginRoute(pathname)) {
    try {
      const result = await deps.channelPluginRouteService.handle({
        method,
        pathname,
        body: method === "POST" || method === "PUT"
          ? await readJsonBody(req)
          : undefined,
      });
      if (result) {
        writeJson(res, result.statusCode, result.body);
        return true;
      }
    } catch {
      writeJson(res, 400, { ok: false, error: "invalid_request" });
      return true;
    }
  }

  if (!authorizedAsUser && /^\/(?:user-)?plugins\/market\/relay\//.test(pathname)) {
    writeJson(res, 401, { error: "unauthorized" });
    return true;
  }
  if (deps.userPluginRouteService && isAuthenticatedUserPluginRoute(pathname)) {
    try {
      const ifNoneMatchHeader = typeof req.headers["if-none-match"] === "string"
        ? req.headers["if-none-match"]
        : undefined;
      const rpcLimitBytes = /^\/user-plugins\/[^/]+\/rpc$/.test(pathname) ? 5 * 1024 * 1024 : 64 * 1024;
      const result = await deps.userPluginRouteService.handle({
        method,
        pathname,
        searchParams: requestUrl.searchParams,
        ifNoneMatch: ifNoneMatchHeader,
        body: method === "POST" || method === "PUT"
          ? await readJsonBody(req, rpcLimitBytes)
          : undefined,
      });
      if (result) {
        if (result.rawBody) {
          const payload = typeof result.rawBody.data === "string"
            ? Buffer.from(result.rawBody.data, "utf8")
            : result.rawBody.data;
          res.writeHead(result.statusCode, {
            ...(result.rawBody.headers ?? {}),
            ...(result.statusCode === 304 ? {} : {
              "Content-Type": result.rawBody.contentType,
              "Content-Length": payload.byteLength,
            }),
          });
          res.end(result.statusCode === 304 ? undefined : payload);
          return true;
        }
        writeJson(res, result.statusCode, result.body, NO_STORE_HEADERS);
        return true;
      }
    } catch {
      writeJson(res, 400, { ok: false, error: "invalid_request" });
      return true;
    }
  }

  if (!authorizedAsUser && /^\/(?:skill-center\/)?skills\/market\/relay\//.test(pathname)) {
    writeJson(res,401,{error:"unauthorized"})
    return true
  }
  if (deps.skillCenterRouteService && isAuthenticatedSkillCenterRoute(pathname)) {
    try {
      const result = await deps.skillCenterRouteService.handle({
        method,
        pathname,
        searchParams: requestUrl.searchParams,
        body: method === "POST" || method === "PUT" || method === "PATCH"
          ? await readJsonBody(req, 3 * 1024 * 1024)
          : undefined,
      });
      if (result) {
        writeJson(res, result.statusCode, result.body, NO_STORE_HEADERS);
        return true;
      }
    } catch {
      writeJson(res, 400, { ok: false, error: "invalid_request" });
      return true;
    }
  }

  if (isAuthenticatedScheduleRoute(pathname)) {
    if (method === "GET" && /^\/schedule-runs\/[^/]+\/details$/.test(pathname)) {
      // 执行详情与会话时间线共用读取并发预算，避免多个详情窗口同时压满磁盘。
      if (!deps.timelineReadBudget.acquire(res)) {
        res.setHeader("Retry-After", "1");
        writeJson(res, 429, { error: "timeline_read_busy" });
        return true;
      }
      res.setHeader("Cache-Control", "private, no-store");
    }
    try {
      const result = await deps.scheduleRouteService.handleAuthenticated({
        method,
        pathname,
        searchParams: requestUrl.searchParams,
        body: method === "GET" ? undefined : await readJsonBody(req),
      });
      if (result) {
        writeJson(res, result.statusCode, result.body);
        return true;
      }
    } catch {
      writeJson(res, 400, { ok: false, error: "invalid_request" });
      return true;
    }
  }

  const gatewayUpdateRoute = await handleConsoleGatewayUpdateRoute({
    method,
    pathname,
    coordinator: deps.gatewayUpdateCoordinator,
  });
  if (gatewayUpdateRoute) {
    writeJson(res, gatewayUpdateRoute.statusCode, gatewayUpdateRoute.body, NO_STORE_HEADERS);
    return true;
  }

  const extensionCenterRoute = await handleExtensionCenterRoute({
    method,
    pathname,
    searchParams: requestUrl.searchParams,
    service: deps.extensionCenterService,
    isWorkspaceAllowed: (cwd) => isPathWithinAllowedRoots(cwd, allowedFilesystemRoots),
    log: (entry) => {
      console.info(
        `[gateway] extension-center source=${entry.sourceId} category=${entry.category} durationMs=${entry.durationMs} itemCount=${entry.itemCount} truncated=${String(entry.truncated)} mode=${entry.mode}`,
      );
    },
  });
  if (extensionCenterRoute) {
    writeJson(res, extensionCenterRoute.statusCode, extensionCenterRoute.body);
    return true;
  }

  const selectedCodexProviderId = requestUrl.searchParams.get("providerId")?.trim()
    || (typeof req.headers["x-rcodex-provider-id"] === "string"
      ? req.headers["x-rcodex-provider-id"].trim()
      : undefined);
  const codexExtensionRoute = matchCodexExtensionRoute(method, pathname);
  if (codexExtensionRoute) {
    await handleCodexExtensionSubroute(ctx, deps, codexExtensionRoute, selectedCodexProviderId);
    return true;
  }

  return false;
}

async function handleCodexExtensionSubroute(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
  codexExtensionRoute: NonNullable<ReturnType<typeof matchCodexExtensionRoute>>,
  selectedCodexProviderId: string | undefined,
): Promise<void> {
  const { req, res, url } = ctx;
  const { allowedFilesystemRoots } = deps;

  try {
    const codexExtensionService = selectedCodexProviderId
      ? deps.codexProviderServices.get(selectedCodexProviderId).extensions
      : deps.legacyCodexExtensionService;
    if (codexExtensionRoute.kind === "skills-list") {
      const cwd = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`).searchParams.get("cwd");
      if (!cwd || !isPathWithinAllowedRoots(cwd, allowedFilesystemRoots)) {
        writeJson(res, 400, {
          error: "invalid_workspace_path",
          message: "需要提供允许访问的工作目录",
        });
        return;
      }
      const forceReload = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`).searchParams.get("refresh") === "true";
      writeJson(res, 200, await codexExtensionService.listSkills(cwd, forceReload));
      return;
    }
    if (codexExtensionRoute.kind === "skill-update") {
      const body = await readJsonBody(req);
      if (
        !isRecord(body) ||
        !hasString(body.cwd) ||
        typeof body.enabled !== "boolean" ||
        !isPathWithinAllowedRoots(body.cwd, allowedFilesystemRoots)
      ) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供允许访问的 cwd 和 enabled",
        });
        return;
      }
      const skill = await codexExtensionService.setSkillEnabled(
        codexExtensionRoute.id,
        body.cwd,
        body.enabled,
      );
      writeJson(res, 200, { skill });
      return;
    }
    if (codexExtensionRoute.kind === "plugins-list") {
      const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
      const cwd = parsedUrl.searchParams.get("cwd")?.trim() || undefined;
      if (cwd && !isPathWithinAllowedRoots(cwd, allowedFilesystemRoots)) {
        writeJson(res, 400, {
          error: "invalid_workspace_path",
          message: "工作目录不在允许访问范围内",
        });
        return;
      }
      writeJson(
        res,
        200,
        await codexExtensionService.listPlugins(
          cwd ? [cwd] : undefined,
          parsedUrl.searchParams.get("refresh") === "true",
        ),
      );
      return;
    }
    if (codexExtensionRoute.kind === "plugin-detail") {
      writeJson(res, 200, {
        plugin: await codexExtensionService.readPlugin(codexExtensionRoute.id),
      });
      return;
    }
    if (codexExtensionRoute.kind === "plugin-install") {
      const body = await readJsonBody(req);
      if (!isRecord(body) || !hasString(body.pluginId)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供 pluginId",
        });
        return;
      }
      const installResult = await codexExtensionService.installPlugin(body.pluginId);
      writeJson(res, 200, { ok: true, ...installResult });
      return;
    }
    if (codexExtensionRoute.kind === "plugin-uninstall") {
      const body = await readJsonBody(req);
      if (!isRecord(body) || !hasString(body.confirmation)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供插件名称确认值",
        });
        return;
      }
      await codexExtensionService.uninstallPlugin(
        codexExtensionRoute.id,
        body.confirmation,
      );
      writeJson(res, 200, { ok: true });
      return;
    }
    if (codexExtensionRoute.kind === "mcp-list") {
      writeJson(res, 200, await codexExtensionService.listMcpServers());
      return;
    }
    if (codexExtensionRoute.kind === "mcp-refresh") {
      writeJson(res, 200, await codexExtensionService.refreshMcpServers());
      return;
    }
    if (codexExtensionRoute.kind === "apps-list") {
      const forceRefetch = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`).searchParams.get("refresh") === "true";
      writeJson(res, 200, await codexExtensionService.listApps(forceRefetch));
      return;
    }
    if (codexExtensionRoute.kind === "hooks-list") {
      const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
      const cwd = parsedUrl.searchParams.get("cwd");
      if (!cwd || !isPathWithinAllowedRoots(cwd, allowedFilesystemRoots)) {
        writeJson(res, 400, {
          error: "invalid_workspace_path",
          message: "需要提供允许访问的工作目录",
        });
        return;
      }
      writeJson(
        res,
        200,
        await codexExtensionService.listHooks(
          cwd,
          parsedUrl.searchParams.get("refresh") === "true",
        ),
      );
      return;
    }
    if (codexExtensionRoute.kind === "mcp-oauth-callback-submit") {
      const body = await readJsonBody(req);
      if (
        !isRecord(body)
        || !hasString(body.callbackSessionId)
        || !hasString(body.callbackUrl)
      ) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供 callbackSessionId 和 callbackUrl",
        });
        return;
      }
      try {
        await deps.mcpOauthCallbackProxy.submitCallback(
          body.callbackSessionId,
          body.callbackUrl,
          {
            scope: selectedCodexProviderId ?? "",
            complete: (name, forward) => codexExtensionService.completeMcpOauthCallback(name, forward),
          },
        );
        codexExtensionService.invalidateMcpServerCache();
      } catch (error) {
        throw new CodexExtensionValidationError(
          error instanceof Error ? error.message : "MCP OAuth 回调提交失败",
        );
      }
      writeJson(res, 200, { ok: true });
      return;
    }
    const authorizationUrl = await codexExtensionService.startMcpOauth(
      codexExtensionRoute.id,
    );
    const callbackRegistration = deps.mcpOauthCallbackProxy.registerAuthorizationUrl(
      codexExtensionRoute.id,
      authorizationUrl,
      selectedCodexProviderId ?? "",
    );
    writeJson(res, 200, {
      authorizationUrl,
      ...callbackRegistration,
    });
  } catch (error) {
    writeCodexExtensionError(res, error);
  }
}
