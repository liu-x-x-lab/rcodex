import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import {
  createCaptchaChallenge,
  safeCredentialEqual,
  validateCaptchaAnswer,
  validateLoginCredentials,
} from "../auth.js";
import {
  AuthRateLimiter,
  resolveAuthRateLimitClientIp,
  writeRateLimitedJson,
} from "../auth-rate-limiter.js";
import { normalizeClientBaseUrl } from "../client-base-url.js";
import { servePrimaryConsoleAsset } from "../console-static.js";
import { buildGatewayHealthResponse } from "../gateway-health.js";
import { pipeFileToResponse } from "../http-file-stream.js";
import { readJsonBody } from "../http-json-body.js";
import { EXTENSION_CENTER_HTTP_ROUTES } from "../protocol.js";
import { enabledAgentProviders } from "../provider-protocol.js";
import {
  getPublishedAppFileCacheControl,
  getPublishedAppFileContentType,
  getPublishedAppFileNotFoundMessage,
  matchPublishedAppFileRoute,
  type PublishedAppFileRoute,
} from "../published-app-file.js";
import { consumeQrLoginTicket } from "../qr-login-ticket.js";
import { isInternalScheduleRoute } from "../schedule-route.js";
import { isInternalMemoryRoute } from "../memory-bridge/memory-route.js";
import { isInternalBrowserMcpRoute, parseInternalBrowserMcpAction } from "../computer-use/browser-mcp-route.js";
import { isBotGroupActionToolRoute } from "../botgroup/botgroup-action-tool-route.js";
import { handleTaskBotHookRoute } from "../taskbot-route.js";
import {
  hasString,
  isRecord,
  matchGatewayUpgradeDocRoute,
  matchReleaseNotesRoute,
  NO_STORE_HEADERS,
  writeJson,
} from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";

const defaultAuthRateLimiter = new AuthRateLimiter();

async function sendMarkdownDocument(
  res: http.ServerResponse,
  filePath: string,
  method: string,
): Promise<void> {
  const stats = await fs.stat(filePath).catch(() => undefined);
  if (!stats?.isFile()) {
    writeJson(res, 404, {
      error: "file_not_found",
      message: "当前找不到对应的版本文档，请先补齐发布说明文件。",
      // 只返回文件名，不暴露服务器绝对路径。
      fileName: path.basename(filePath),
    });
    return;
  }

  const rawContent = await fs.readFile(filePath, "utf-8");
  res.writeHead(200, {
    "Content-Type": "text/markdown; charset=utf-8",
    "Content-Length": Buffer.byteLength(rawContent, "utf-8"),
    "Cache-Control": "public, max-age=300",
  });

  if (method === "HEAD") {
    res.end();
    return;
  }

  res.end(rawContent);
}

async function resolveLatestReleaseNotesPath(deps: GatewayRouteDeps): Promise<string | undefined> {
  const manifest = await deps.updateManifestService.readLocalManifest();
  const latestVersion = manifest?.app?.latestVersion;
  if (!latestVersion) {
    return undefined;
  }

  return path.resolve(deps.versionDirectoryPath, "releases", `${latestVersion}.md`);
}

async function sendPublishedAppFile(
  res: http.ServerResponse,
  route: PublishedAppFileRoute,
  method: string,
  appReleaseDirectoryPath: string,
): Promise<void> {
  const { fileName, extension } = route;
  const appFilePath = path.resolve(appReleaseDirectoryPath, fileName);
  const stats = await fs.stat(appFilePath).catch(() => undefined);
  if (!stats?.isFile()) {
    writeJson(res, 404, {
      error: "file_not_found",
      message: getPublishedAppFileNotFoundMessage(extension),
      fileName,
    });
    return;
  }

  res.writeHead(200, {
    "Content-Type": getPublishedAppFileContentType(extension),
    "Content-Length": stats.size,
    "Content-Disposition": `attachment; filename="${fileName}"`,
    "Cache-Control": getPublishedAppFileCacheControl(fileName),
  });

  if (method === "HEAD") {
    res.end();
    return;
  }

  await pipeFileToResponse(appFilePath, res);
}

/**
 * 处理公开入口、静态资源、发布包/文档、认证登录与免全局登录的内部/Hook 路由。
 * 返回 true 表示响应已处理完成。
 */
export async function handlePublicAndAuthRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, pathname, method } = ctx;
  const { config } = deps;

  if (isBotGroupActionToolRoute(pathname)) {
    if (method !== "POST") { writeJson(res, 405, { ok: false, error: "method_not_allowed" }); return true; }
    if (!deps.botGroupActionToolRouteService) { writeJson(res, 503, { ok: false, error: "botgroup_action_tools_unavailable" }); return true; }
    try {
      const result = deps.botGroupActionToolRouteService.handle(req, await readJsonBody(req, 128 * 1024));
      writeJson(res, result.statusCode, result.body);
    } catch { writeJson(res, 400, { ok: false, error: "invalid_request" }); }
    return true;
  }

  if (method === "GET" && pathname === "/healthz") {
    writeJson(res, 200, buildGatewayHealthResponse({
      gatewayName: config.gatewayName,
      gatewayVersion: config.gatewayVersion,
      ...(deps.runtimeBuildCommit ? { runningCommit: deps.runtimeBuildCommit } : {}),
      ...(deps.processStartedAt ? { startedAt: deps.processStartedAt } : {}),
      relayE2ee: deps.relayController.getE2eePublicInfo(),
    }));
    return true;
  }

  if (method === "GET" || method === "HEAD") {
    if (await servePrimaryConsoleAsset(req, res, pathname)) {
      return true;
    }
  }

  if (
    method === "GET" &&
    (pathname === "/version-manifest" || pathname === "/rcodex/version.json")
  ) {
    const localManifest = await deps.updateManifestService.readLocalManifest();
    if (!localManifest) {
      writeJson(res, 404, {
        error: "manifest_not_found",
        message: "当前网关没有可用的本地版本清单。",
      });
      return true;
    }

    writeJson(res, 200, localManifest);
    return true;
  }

  if (method === "GET" || method === "HEAD") {
    const appFileRoute = matchPublishedAppFileRoute(pathname);
    if (appFileRoute) {
      await sendPublishedAppFile(res, appFileRoute, method, deps.appReleaseDirectoryPath);
      return true;
    }

    const releaseNotesRoute = matchReleaseNotesRoute(pathname);
    if (releaseNotesRoute) {
      const documentPath =
        releaseNotesRoute.version === "latest"
          ? await resolveLatestReleaseNotesPath(deps)
          : path.resolve(
              deps.versionDirectoryPath,
              "releases",
              `${releaseNotesRoute.version}.md`,
            );
      if (!documentPath) {
        writeJson(res, 404, {
          error: "release_notes_not_found",
          message:
            "当前版本清单没有可用的 App 最新版本。请先补齐 version.json。",
        });
        return true;
      }
      await sendMarkdownDocument(res, documentPath, method);
      return true;
    }

    if (matchGatewayUpgradeDocRoute(pathname)) {
      const documentPath = path.resolve(
        deps.versionDirectoryPath,
        "gateway-upgrade.md",
      );
      await sendMarkdownDocument(res, documentPath, method);
      return true;
    }
  }

  if (method === "POST" && pathname === "/auth/login") {
    const rateLimiter = deps.authRateLimiter ?? defaultAuthRateLimiter;
    const clientIp = resolveAuthRateLimitClientIp(req);
    const ipCheck = rateLimiter.checkIpOnly(clientIp);
    if (!ipCheck.allowed) {
      writeRateLimitedJson(res, ipCheck.retryAfterSec);
      return true;
    }

    try {
      const body = await readJsonBody(req);

      if (
        !isRecord(body) ||
        !hasString(body.username) ||
        !hasString(body.password)
      ) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供 username、password、captchaId 和 captchaAnswer",
        }, NO_STORE_HEADERS);
        return true;
      }

      if (!hasString(body.captchaId) || !hasString(body.captchaAnswer)) {
        writeJson(res, 400, {
          error: "captcha_required",
          message: "请先输入验证码后再登录",
        }, NO_STORE_HEADERS);
        return true;
      }

      // 公网入口先消耗一次性验证码，再校验账号密码，降低自动化撞库请求的命中效率。
      if (!validateCaptchaAnswer(body.captchaId, body.captchaAnswer)) {
        writeJson(res, 401, {
          error: "captcha_invalid",
          message: "验证码错误或已过期，请重新刷新验证码",
        }, NO_STORE_HEADERS);
        return true;
      }

      if (!validateLoginCredentials(config, body.username, body.password)) {
        // 仅记录单 IP 失败，不累增或受全局令牌熔断影响，保留管理员账号密码+验证码逃生通道。
        const failure = rateLimiter.recordIpFailureOnly(clientIp);
        if (failure.blocked) {
          writeRateLimitedJson(res, failure.retryAfterSec);
          return true;
        }
        writeJson(res, 401, {
          error: "unauthorized",
          message: "账号或密码错误",
        }, NO_STORE_HEADERS);
        return true;
      }

      rateLimiter.clearIp(clientIp);
      writeJson(res, 200, {
        token: config.authToken,
        username: config.authUsername,
        gatewayName: config.gatewayName,
        ...(deps.accountProfileStore
          ? { profile: deps.accountProfileStore.getProfile(config.authUsername) }
          : {}),
      }, NO_STORE_HEADERS);
    } catch {
      writeJson(res, 400, {
        error: "invalid_request",
        message: "请求体不是合法 JSON",
      }, NO_STORE_HEADERS);
    }
    return true;
  }

  if (method === "POST" && pathname === "/auth/token-login") {
    const rateLimiter = deps.authRateLimiter ?? defaultAuthRateLimiter;
    const clientIp = resolveAuthRateLimitClientIp(req);
    const rateCheck = rateLimiter.checkTokenLogin(clientIp);
    if (!rateCheck.allowed) {
      writeRateLimitedJson(
        res,
        rateCheck.retryAfterSec,
        rateCheck.scope === "global"
          ? "安全防护已触发，请稍后重试，或切换账号密码与验证码登录"
          : "尝试次数过多，请稍后再试",
      );
      return true;
    }

    try {
      const body = await readJsonBody(req);
      const rawToken = isRecord(body) && typeof body.token === "string"
        ? body.token.trim()
        : "";
      if (!rawToken || rawToken.length > 512) {
        writeJson(
          res,
          400,
          {
            error: "invalid_request",
            message: "请输入访问令牌",
          },
          NO_STORE_HEADERS,
        );
        return true;
      }

      if (!safeCredentialEqual(rawToken, config.authToken)) {
        const failure = rateLimiter.recordFailure(clientIp);
        if (failure.blocked) {
          writeRateLimitedJson(
            res,
            failure.retryAfterSec,
            failure.scope === "global"
              ? "安全防护已触发，请稍后重试，或切换账号密码与验证码登录"
              : "尝试次数过多，请稍后再试",
          );
          return true;
        }
        writeJson(
          res,
          401,
          {
            error: "invalid_token",
            message: "访问令牌无效，请确认后重试",
          },
          NO_STORE_HEADERS,
        );
        return true;
      }

      rateLimiter.clearIp(clientIp);
      writeJson(
        res,
        200,
        {
          token: config.authToken,
          username: config.authUsername,
          gatewayName: config.gatewayName,
          ...(deps.accountProfileStore
            ? { profile: deps.accountProfileStore.getProfile(config.authUsername) }
            : {}),
        },
        NO_STORE_HEADERS,
      );
    } catch {
      writeJson(
        res,
        400,
        {
          error: "invalid_request",
          message: "请输入访问令牌",
        },
        NO_STORE_HEADERS,
      );
    }
    return true;
  }

  if (method === "POST" && pathname === "/auth/qr-login") {
    try {
      const body = await readJsonBody(req);

      if (!isRecord(body) || !hasString(body.pairingToken) || !hasString(body.baseUrl)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供 pairingToken 和 baseUrl",
        });
        return true;
      }

      const baseUrl = normalizeClientBaseUrl(body.baseUrl);
      const lanBaseUrl = hasString(body.lanBaseUrl)
        ? normalizeClientBaseUrl(body.lanBaseUrl)
        : undefined;
      if (!baseUrl || (hasString(body.lanBaseUrl) && !lanBaseUrl)) {
        writeJson(res, 400, {
          error: "invalid_base_url",
          message: "Gateway 地址格式不正确",
        });
        return true;
      }

      const ticketConnection = consumeQrLoginTicket(body.pairingToken);
      if (!ticketConnection) {
        writeJson(res, 401, {
          error: "qr_login_ticket_invalid",
          message: "二维码已失效，请在 Console 重新打开连接二维码后再扫。",
        });
        return true;
      }
      const ticketLanBaseUrl = hasString(ticketConnection.lanBaseUrl)
        ? normalizeClientBaseUrl(ticketConnection.lanBaseUrl)
        : undefined;

      writeJson(res, 200, {
        token: config.authToken,
        username: config.authUsername,
        gatewayName: config.gatewayName,
        baseUrl,
        lanBaseUrl: ticketLanBaseUrl ?? lanBaseUrl,
        ...(deps.accountProfileStore
          ? { profile: deps.accountProfileStore.getProfile(config.authUsername) }
          : {}),
      }, NO_STORE_HEADERS);
    } catch {
      writeJson(res, 400, {
        error: "invalid_request",
        message: "请求体不是合法 JSON",
      });
    }
    return true;
  }

  if (method === "GET" && pathname === "/auth/captcha") {
    writeJson(res, 200, createCaptchaChallenge());
    return true;
  }

  if (isInternalScheduleRoute(pathname)) {
    if (method !== "POST") {
      writeJson(res, 405, { ok: false, error: "method_not_allowed" });
      return true;
    }
    try {
      const result = await deps.scheduleRouteService.handleInternal({
        remoteAddress: req.socket.remoteAddress,
        authorization: req.headers.authorization,
        body: await readJsonBody(req),
      });
      writeJson(res, result.statusCode, result.body);
    } catch {
      writeJson(res, 400, { ok: false, error: "invalid_request" });
    }
    return true;
  }

  if (isInternalMemoryRoute(pathname)) {
    if (method !== "POST") {
      writeJson(res, 405, { ok: false, error: "method_not_allowed" });
      return true;
    }
    if (!deps.memoryRouteService) {
      writeJson(res, 503, { ok: false, error: "memory_tools_unavailable" });
      return true;
    }
    try {
      const result = await deps.memoryRouteService.handleInternal({
        remoteAddress: req.socket.remoteAddress,
        authorization: req.headers.authorization,
        body: await readJsonBody(req),
      });
      writeJson(res, result.statusCode, result.body);
    } catch {
      writeJson(res, 400, { ok: false, error: "invalid_request" });
    }
    return true;
  }

  if (isInternalBrowserMcpRoute(pathname)) {
    if (method !== "POST") {
      writeJson(res, 405, { ok: false, error: "method_not_allowed" });
      return true;
    }
    if (!deps.browserMcpRouteService) {
      writeJson(res, 503, { ok: false, error: "COMPUTER_USE_UNAVAILABLE" });
      return true;
    }
    const action = parseInternalBrowserMcpAction(pathname);
    if (!action) {
      writeJson(res, 404, { ok: false, error: "browser_tool_operation_unsupported" });
      return true;
    }
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch {
      writeJson(res, 400, { ok: false, error: "invalid_request" });
      return true;
    }

    const accept = typeof req.headers.accept === "string" ? req.headers.accept.toLowerCase() : "";
    const wantsStream = action === "browser_request_human" && accept.includes("application/x-ndjson");
    const abortController = new AbortController();
    const onResponseClose = () => {
      if (!res.writableFinished) {
        abortController.abort();
      }
    };
    res.on("close", onResponseClose);

    try {
      let headersSent = false;
      const result = await deps.browserMcpRouteService.handleInternal({
        action,
        remoteAddress: req.socket.remoteAddress,
        authorization: req.headers.authorization,
        body,
        signal: abortController.signal,
        ...(wantsStream ? {
          onProgress: (event) => {
            if (abortController.signal.aborted || res.writableEnded) return;
            if (!headersSent) {
              headersSent = true;
              res.writeHead(200, {
                "Content-Type": "application/x-ndjson; charset=utf-8",
                "Cache-Control": "no-store",
              });
            }
            res.write(`${JSON.stringify({ type: "progress", ...event })}\n`);
          },
        } : {}),
      });
      if (headersSent) {
        if (!res.writableEnded) {
          res.end(`${JSON.stringify({ type: "result", ...result.body })}\n`);
        }
      } else {
        writeJson(res, result.statusCode, result.body);
      }
    } catch {
      if (!res.headersSent) {
        writeJson(res, 400, { ok: false, error: "invalid_request" });
      } else if (!res.writableEnded) {
        res.end(`${JSON.stringify({ type: "result", ok: false, error: "browser_tool_failed" })}\n`);
      }
    } finally {
      res.off("close", onResponseClose);
    }
    return true;
  }

  if (pathname.startsWith("/hooks/taskbots/")) {
    const taskBotHookRoute = await handleTaskBotHookRoute(
      {
        rawReq: req,
        method,
        pathname,
        headers: req.headers,
        readBody: (maxBytes) => readJsonBody(req, maxBytes ?? 320 * 1024),
      },
      {
        service: deps.taskBotService,
        rateLimiter: deps.taskBotRateLimiter,
      },
    );
    if (taskBotHookRoute) {
      res.setHeader("Cache-Control", "no-store");
      writeJson(res, taskBotHookRoute.status, taskBotHookRoute.body);
      return true;
    }
  }

  return false;
}

/** 处理 `GET /protocol` 能力清单声明。 */
export function handleProtocolRoute(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): boolean {
  if (ctx.method !== "GET" || ctx.url !== "/protocol") {
    return false;
  }
  writeJson(ctx.res, 200, {
    gatewayName: deps.config.gatewayName,
    capabilities: deps.gatewayProtocolCapabilities,
    agentProviders: enabledAgentProviders(
      deps.unifiedProviderService.getAllProviders(),
    ),
    httpRoutes: [
      "/healthz",
      "/auth/captcha",
      "/auth/login",
      "/auth/token-login",
      "/auth/qr-login",
      "/sessions",
      "/sessions/import",
      "/sessions/import/jobs/:jobId",
      "/boards",
      "/boards/pairings",
      "/boards/preferences",
      "/boards/:id",
      "/approval-rules",
      "/approval-rules/:ruleId",
      "/diagnostics",
      "/diagnostics/p2p-probe",
      "/p2p/tunnel/offer",
      "/p2p/tunnel/status",
      "/p2p/tunnel/:sessionId",
      "/console-api/summary",
      "/console-api/approvals",
      "/console-api/overview",
      "/console-api/usage-analytics",
      "/console-api/quality-analytics",
      "/console-api/activity-feed",
      "/console-api/connection",
      "/console-api/server-health",
      "/models",
      "/model-reasoning-policy",
      "/model-capabilities/models-dev",
      "/model-capabilities/models-dev/match",
      "/providers",
      "/memory/config",
      "/memory/options",
      "/memory/entries",
      "/memory/entries/:id",
      "/memory/stats",
      "/memory/jobs",
      "/memory/projects",
      "/memory/sessions/:id/project",
      "/memory/import",
      "/providers/pi-agent/model-metadata",
      "/providers/:id",
      "/providers/:id/test",
      "/providers/:id/refresh-models",
      "/providers/:id/agent-presets",
      "/providers/:id/usage",
      "/codex/memory",
      "/codex/memory/reset",
      "/codex/account-usage",
      "/provider/usage",
      ...EXTENSION_CENTER_HTTP_ROUTES,
      "/codex/extensions/skills",
      "/codex/extensions/plugins",
      "/codex/extensions/apps",
      "/codex/extensions/mcp-servers",
      "/codex/extensions/hooks",
      "/documents/render",
      "/schedules",
      "/schedules/:id",
      "/schedules/:id/pause",
      "/schedules/:id/resume",
      "/schedules/:id/run-once",
      "/schedule-runs",
      "/schedule-runs/:id",
      "/schedule-drafts/:id/confirm",
      "/schedule-drafts/:id/cancel",
      "/notification-channels",
      "/notification-channels/ilink/qr",
      "/notification-channels/ilink/qr/:bindingId",
      "/notification-channels/:id/test",
      "/notification-channels/:id/disable",
      "/notification-channels/:id/enable",
      "/notification-channels/feishu",
      "/notification-channels/:id/feishu",
      "/notification-channels/:id/feishu/binding-code",
      "/notification-channels/:id/feishu/allowlist",
      "/notification-channels/:id/feishu/allowlist/:kind/:key",
      "/notification-channels/:id/feishu/admins/:key",
      "/channel-plugins",
      "/channel-plugins/feishu/install",
      "/channel-plugins/feishu/update",
      "/channel-plugins/feishu/enable",
      "/channel-plugins/feishu/disable",
      "/channel-plugins/feishu",
      "/rcodex/:file.apk",
      "/rcodex/:file.ipa",
      "/rcodex/deploy.html",
      "/rcodex/releases/:version.html",
      "/rcodex/releases/latest.html",
      "/importable-threads",
      "/sessions/:id",
      "/sessions/:id/overview",
      "/sessions/:id/summary",
      "/sessions/:id/changes",
      "/sessions/:id/changes/diff",
      "/sessions/:id/turns/:turnId/file-undo",
      "/sessions/:id/events",
      "/sessions/:id/timeline",
      "/sessions/:id/content/:contentRef",
      "/sessions/:id/content/:contentRef/download",
      "/sessions/:id/subagents/:threadId/events",
      "/sessions/:id/workbench",
      "/sessions/:id/images",
      "/sessions/:id/attachments",
      "/sessions/:id/turns",
      "/sessions/:id/fork",
      "/sessions/:id/branch",
      "/sessions/:id/runtime-config",
      "/sessions/:id/memory-mode",
      "/sessions/:id/hide",
      "/sessions/:id/unhide",
      "/sessions/:id/approvals",
      "/sessions/:id/approvals/:approvalId/resolve",
      "/sessions/:id/input-requests",
      "/sessions/:id/input-requests/:requestId/resolve",
      "/filesystem/roots",
      "/filesystem/list",
      "/filesystem/workspace/list",
      "/filesystem/workspace/search",
      "/filesystem/workspace/git-status",
      "/filesystem/workspace/git-history",
      "/filesystem/read",
      "/account/profile",
      "/account/avatar",
      "/account/avatar/:username",
      "/protocol",
    ],
    websocketPath: "/ws",
    consoleWebsocketPath: "/console-ws",
    supportedEvents: [
      "gateway-ready",
      "session-started",
      "session-user-input",
      "session-status",
      "session-output",
      "session-subagent-output",
      "session-generated-image",
      "session-memory-citation",
      "session-memory-captured",
      "schedule-draft",
      "schedule-draft-updated",
      "schedule-run-result",
      "approval-requested",
      "approval-resolved",
      "input-requested",
      "input-resolved",
      "session-finished",
      "error",
    ],
  });
  return true;
}
