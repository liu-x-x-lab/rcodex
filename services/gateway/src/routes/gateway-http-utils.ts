import { isConsoleUsagePeriod } from "../console-usage-period.js";
import { createHash } from "node:crypto";
import http from "node:http";
import { gzipSync } from "node:zlib";
import { matchesIfNoneMatch } from "../console-asset-encoding.js";
import { acceptsGzip } from "../history-json-response.js";
import { CodexAppServerRequestError } from "../codex-app-server-client.js";
import {
  CodexExtensionBusyError,
  CodexExtensionValidationError,
} from "../codex-extension-service.js";
import { SessionActionUnavailableError } from "../codex-session-manager.js";
import type { ConsoleUsagePeriod } from "../console-usage-analytics.js";
import { providerRuntimeStateFailure } from "../provider-runtime-apply.js";
import {
  parseSessionPermissionMode,
  parseSessionReasoningEffort,
  parseSessionServiceTier,
} from "../session.js";
import { matchSessionChildRoute } from "../session-child-route.js";

// 响应体里带访问令牌时使用，禁止浏览器、代理等任何中间层缓存。
export const NO_STORE_HEADERS: http.OutgoingHttpHeaders = { "Cache-Control": "no-store" };

export const PROTECTED_PREFIXES = [
  "/app/push/",
  "/sessions",
  "/memory",
  "/filesystem",
  "/approval-rules",
  "/claude-code",
  "/codex",
  "/extensions",
  "/provider",
  "/diagnostics",
  "/p2p",
  "/models",
  "/model-reasoning-policy",
  "/model-capabilities",
  "/widget",
  "/console-api",
  "/nodes",
  "/boards",
  "/importable-threads",
  "/documents",
  "/files",
  "/api",
  "/schedules",
  // 选项目录包含已配置的 Provider 与通知渠道，必须与任务接口共用用户认证。
  "/schedule-options",
  "/schedule-runs",
  "/schedule-drafts",
  "/notification-channels",
  "/channel-plugins",
  "/user-plugins",
  "/plugins/market/relay",
  "/skill-center",
  "/skills/market/relay",
  "/templates",
  "/taskbots",
  "/account",
];

export const DEFAULT_SESSION_EVENT_LIMIT = 1200;
export const MAX_SESSION_EVENT_LIMIT = 3000;
export const DEFAULT_SUBAGENT_EVENT_LIMIT = 120;
export const MAX_SUBAGENT_EVENT_LIMIT = 300;
export const CONSOLE_WORKBENCH_RAW_EVENT_LIMIT = 2000;

export class ProviderRuntimeConfigApplyError extends Error {
  constructor(readonly savedConfig: unknown) {
    super("Provider 已保存，但独立运行配置应用失败。");
  }
}

const JSON_GZIP_MIN_BYTES = 1024;
const JSON_GZIP_MAX_BYTES = 8 * 1024 * 1024;
const responseRequestMap = new WeakMap<http.ServerResponse, http.IncomingMessage>();

/** 记录请求与响应的绑定关系，供下游统一 writeJson 自动协商 gzip 压缩。 */
export function bindHttpRequestContext(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): void {
  responseRequestMap.set(res, req);
}

function resolveRequestForResponse(
  res: http.ServerResponse,
  explicitReq?: http.IncomingMessage,
): http.IncomingMessage | undefined {
  if (explicitReq) return explicitReq;
  const mapped = responseRequestMap.get(res);
  if (mapped) return mapped;
  const attached = (res as { req?: http.IncomingMessage }).req;
  return attached;
}

function mergeVaryAcceptEncoding(
  res: http.ServerResponse,
  extraHeaders: http.OutgoingHttpHeaders,
): string {
  const existingExtra = extraHeaders.Vary ?? extraHeaders.vary;
  const existingHeader = typeof res.getHeader === "function" ? res.getHeader("Vary") : undefined;
  const raw = existingExtra ?? existingHeader;
  const values = (Array.isArray(raw) ? raw.join(",") : typeof raw === "string" ? raw : "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (!values.some((item) => item.toLowerCase() === "accept-encoding")) {
    values.push("Accept-Encoding");
  }
  return values.join(", ");
}

function hasContentEncodingHeader(
  res: http.ServerResponse,
  extraHeaders: http.OutgoingHttpHeaders,
): boolean {
  if (extraHeaders["Content-Encoding"] !== undefined || extraHeaders["content-encoding"] !== undefined) {
    return true;
  }
  return typeof res.getHeader === "function" && res.getHeader("Content-Encoding") !== undefined;
}

function sendJsonBuffer(
  res: http.ServerResponse,
  statusCode: number,
  bodyBuffer: Buffer,
  extraHeaders: http.OutgoingHttpHeaders = {},
  req?: http.IncomingMessage,
): void {
  const boundReq = resolveRequestForResponse(res, req);
  let output = bodyBuffer;
  let compressed = false;
  if (
    statusCode !== 204
    && statusCode !== 304
    && boundReq?.method !== "HEAD"
    && bodyBuffer.length > JSON_GZIP_MIN_BYTES
    && bodyBuffer.length <= JSON_GZIP_MAX_BYTES
    && !hasContentEncodingHeader(res, extraHeaders)
    && acceptsGzip(boundReq?.headers?.["accept-encoding"])
  ) {
    try {
      const candidate = gzipSync(bodyBuffer, { level: 1 });
      if (candidate.length < bodyBuffer.length) {
        output = candidate;
        compressed = true;
      }
    } catch {
      // 压缩失败时保留原始 JSON，避免影响主接口可用性。
    }
  }

  const varyHeader = bodyBuffer.length > JSON_GZIP_MIN_BYTES || compressed
    ? mergeVaryAcceptEncoding(res, extraHeaders)
    : undefined;
  const headers: http.OutgoingHttpHeaders = {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
    ...(compressed ? { "Content-Encoding": "gzip" } : {}),
    "Content-Length": output.length,
  };
  if (varyHeader) {
    delete headers.vary;
    headers.Vary = varyHeader;
  }
  res.writeHead(statusCode, headers);
  res.end(boundReq?.method === "HEAD" ? undefined : output);
}

export function writeJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders: http.OutgoingHttpHeaders = {},
): void {
  const bodyBuffer = Buffer.from(JSON.stringify(payload), "utf8");
  sendJsonBuffer(res, statusCode, bodyBuffer, extraHeaders);
}

/**
 * 为高频只读 JSON 接口附加弱 ETag（`W/"<sha256-16>"`），命中 `If-None-Match` 返回 304，
 * 未命中时复用统一 gzip 压缩输出。仅对 200 GET/HEAD 生效。
 */
export function writeConditionalJson(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders: http.OutgoingHttpHeaders = {},
): void {
  const bodyBuffer = Buffer.from(JSON.stringify(payload), "utf8");
  if (statusCode !== 200 || (req.method !== "GET" && req.method !== "HEAD")) {
    sendJsonBuffer(res, statusCode, bodyBuffer, extraHeaders, req);
    return;
  }

  const hash16 = createHash("sha256").update(bodyBuffer).digest("hex").slice(0, 16);
  const etag = `W/"${hash16}"`;
  const varyHeader = mergeVaryAcceptEncoding(res, extraHeaders);
  const conditionalHeaders: http.OutgoingHttpHeaders = {
    ...extraHeaders,
    "Cache-Control": "private, no-cache",
    ETag: etag,
    Vary: varyHeader,
  };
  delete conditionalHeaders.vary;

  if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
    res.writeHead(304, conditionalHeaders);
    res.end();
    return;
  }

  sendJsonBuffer(res, statusCode, bodyBuffer, conditionalHeaders, req);
}

export function writeSessionActionUnavailable(
  res: http.ServerResponse,
  error: SessionActionUnavailableError,
): void {
  writeJson(res, 409, {
    error: error.code,
    message: error.message,
    sessionId: error.sessionId,
  });
}

export function writeCodexExtensionError(
  res: http.ServerResponse,
  error: unknown,
): void {
  if (error instanceof CodexExtensionValidationError) {
    writeJson(res, 400, { error: "invalid_extension_request", message: error.message });
    return;
  }
  if (error instanceof CodexExtensionBusyError) {
    writeJson(res, 409, { error: "extension_operation_busy", message: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : "Codex 扩展请求失败";
  const unsupported =
    (error instanceof CodexAppServerRequestError && error.code === -32601) ||
    /method not found|unknown method|not supported/i.test(message);
  writeJson(res, unsupported ? 501 : 502, {
    error: unsupported ? "codex_extension_unsupported" : "codex_extension_failed",
    message: unsupported ? "当前 Codex 版本不支持这项扩展能力" : message,
  });
}

export function writeProviderRuntimeStateFailure(
  res: http.ServerResponse,
  error: unknown,
): boolean {
  const failure = providerRuntimeStateFailure(error);
  if (!failure) return false;
  writeJson(res, failure.statusCode, failure.body);
  return true;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function hasString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isApprovalDecision(value: unknown): value is "approved" | "rejected" {
  return value === "approved" || value === "rejected";
}

export function isApprovalResolveMode(
  value: unknown,
): value is "approved" | "rejected" | "always" {
  return value === "approved" || value === "rejected" || value === "always";
}

/** 归一化审批决策，向后兼容旧版 Console 缓存提交的 approved_for_session。 */
export function parseApprovalResolveDecision(
  value: unknown,
): "approved" | "rejected" | "always" | undefined {
  if (value === "approved_for_session") return "always";
  return isApprovalResolveMode(value) ? value : undefined;
}

export function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

export function parseRuntimeConfig(body: Record<string, unknown>) {
  return {
    model: hasString(body.model) ? body.model.trim() : undefined,
    reasoningEffort: body.reasoningEffort === null || body.reasoningEffort === ""
      ? null : parseSessionReasoningEffort(body.reasoningEffort),
    serviceTier:
      body.serviceTier === null
        ? null
        : parseSessionServiceTier(body.serviceTier),
    permissionMode: parseSessionPermissionMode(body.permissionMode),
  };
}

export function parseSessionProvider(
  value: unknown,
): "codex" | "claude-code" | "pi-agent" | "deepseek-harness" | "antigravity" | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  if (
    value === "codex" ||
    value === "claude-code" ||
    value === "pi-agent" ||
    value === "deepseek-harness" ||
    value === "antigravity"
  ) {
    return value;
  }

  throw new Error("unsupported_provider");
}

export function parseSessionEventLimit(value: string | null): number {
  if (!value) {
    return DEFAULT_SESSION_EVENT_LIMIT;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SESSION_EVENT_LIMIT;
  }
  return Math.min(parsed, MAX_SESSION_EVENT_LIMIT);
}

export function parseSubagentEventLimit(value: string | null): number {
  if (!value) {
    return DEFAULT_SUBAGENT_EVENT_LIMIT;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SUBAGENT_EVENT_LIMIT;
  }
  return Math.min(parsed, MAX_SUBAGENT_EVENT_LIMIT);
}

export function parseConsoleUsagePeriod(value: string | null): ConsoleUsagePeriod {
  return isConsoleUsagePeriod(value) ? value : "7d";
}

export function parseConsoleActivityLimit(value: string | null): number {
  if (!value) {
    return 50;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 50;
  }
  return Math.min(parsed, 100);
}

/** 经 Relay 转发的请求带 /gw-xxx 前缀；只信任本机回环上由 Relay 客户端转来的请求。 */
export function trustedRelayPrefix(req: http.IncomingMessage): string {
  const remote = req.socket.remoteAddress ?? "";
  const fromLoopback = remote === "::1" || remote.startsWith("127.") || remote.startsWith("::ffff:127.");
  const prefix = req.headers["x-forwarded-prefix"];
  if (!fromLoopback || req.headers["x-rcodex-relay"] !== "1" || typeof prefix !== "string") {
    return "";
  }
  return /^\/gw-[a-f0-9]{16}$/.test(prefix) ? prefix : "";
}

export function buildRequestOrigin(req: http.IncomingMessage, defaultPort: number): string {
  const forwardedProto = req.headers["x-forwarded-proto"];
  const forwardedHost = req.headers["x-forwarded-host"];
  const hostHeader =
    forwardedHost ?? req.headers.host ?? `127.0.0.1:${defaultPort}`;
  const protocol =
    typeof forwardedProto === "string" && forwardedProto.trim().length > 0
      ? forwardedProto.split(",")[0].trim()
      : "http";
  return `${protocol}://${hostHeader}${trustedRelayPrefix(req)}`;
}

// ── 路由路径匹配器 ──────────────────────────────────────────────────────────

export function matchApprovalResolveRoute(
  url: string,
): { sessionId: string; approvalId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/approvals\/([^/]+)\/resolve$/);
  if (!matched) return undefined;
  return {
    sessionId: decodeURIComponent(matched[1]),
    approvalId: decodeURIComponent(matched[2]),
  };
}

export function matchApprovalListRoute(url: string): { sessionId: string } | undefined {
  return matchSessionChildRoute(url, "/approvals");
}

export function matchSessionEventsRoute(url: string): { sessionId: string } | undefined {
  const matched = url.split("?")[0].match(/^\/sessions\/([^/]+)\/events$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionTimelineRoute(url: string): { sessionId: string } | undefined {
  return matchSessionChildRoute(url, "/timeline");
}

export function matchSessionContentRoute(
  url: string,
): { sessionId: string; contentRef: string; download: boolean } | undefined {
  const matched = url
    .split("?")[0]
    .match(/^\/sessions\/([^/]+)\/content\/([^/]+)(\/download)?$/);
  if (!matched) return undefined;
  return {
    sessionId: decodeURIComponent(matched[1]),
    contentRef: decodeURIComponent(matched[2]),
    download: matched[3] === "/download",
  };
}

export function matchSessionSubagentEventsRoute(
  url: string,
): { sessionId: string; threadId: string } | undefined {
  const matched = url
    .split("?")[0]
    .match(/^\/sessions\/([^/]+)\/subagents\/([^/]+)\/events$/);
  if (!matched) return undefined;
  return {
    sessionId: decodeURIComponent(matched[1]),
    threadId: decodeURIComponent(matched[2]),
  };
}

export function matchSessionSummaryRoute(url: string): { sessionId: string } | undefined {
  const matched = url.split("?")[0].match(/^\/sessions\/([^/]+)\/summary$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionChangesRoute(url: string): { sessionId: string } | undefined {
  const matched = url.split("?")[0].match(/^\/sessions\/([^/]+)\/changes$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionFileDiffRoute(url: string): { sessionId: string } | undefined {
  const matched = url.split("?")[0].match(/^\/sessions\/([^/]+)\/changes\/diff$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchInputRequestListRoute(url: string): { sessionId: string } | undefined {
  return matchSessionChildRoute(url, "/input-requests");
}

export function matchInputRequestResolveRoute(
  url: string,
): { sessionId: string; requestId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/input-requests\/([^/]+)\/resolve$/);
  if (!matched) return undefined;
  return {
    sessionId: decodeURIComponent(matched[1]),
    requestId: decodeURIComponent(matched[2]),
  };
}

export function matchSessionImageRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/images$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionTurnCreateRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/turns$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionAttachmentCreateRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/attachments$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionInterruptRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/interrupt$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionSteerRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/steer$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionForkRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/fork$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionRuntimeConfigRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/runtime-config$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionMemoryModeRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/memory-mode$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionHideRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/hide$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionUnhideRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/unhide$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionPinRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/pin$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionUnpinRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/unpin$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchSessionDisplayNameRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/display-name$/);
  if (!matched) return undefined;
  return { sessionId: decodeURIComponent(matched[1]) };
}

export function matchDocumentRenderRoute(url: string): boolean {
  return url === "/documents/render";
}

export function matchApprovalRuleDeleteRoute(url: string): { ruleId: string } | undefined {
  const matched = url.match(/^\/approval-rules\/([^/]+)$/);
  if (!matched) return undefined;
  return { ruleId: decodeURIComponent(matched[1]) };
}

export function matchSessionImportRoute(url: string): boolean {
  return url === "/sessions/import";
}

export function matchSessionImportJobRoute(url: string): { jobId: string } | undefined {
  const matched = /^\/sessions\/import\/jobs\/([^/?]+)$/.exec(url);
  if (!matched) return undefined;
  return { jobId: decodeURIComponent(matched[1]) };
}

export function matchReleaseNotesRoute(url: string): { version: string } | undefined {
  const matched = url.match(/^\/rcodex\/releases\/([A-Za-z0-9._-]+)\.html$/);
  if (!matched) return undefined;
  return { version: matched[1] };
}

export function matchGatewayUpgradeDocRoute(url: string): boolean {
  return url === "/rcodex/deploy.html";
}

export function matchDiagnosticsP2pProbeRoute(pathname: string): boolean {
  return pathname === "/diagnostics/p2p-probe";
}

export function matchP2pTunnelOfferRoute(pathname: string): boolean {
  return pathname === "/p2p/tunnel/offer";
}

export function matchP2pTunnelStatusRoute(pathname: string): boolean {
  return pathname === "/p2p/tunnel/status";
}

export function matchP2pTunnelSessionRoute(pathname: string): { sessionId: string } | undefined {
  const matched = /^\/p2p\/tunnel\/([^/]+)$/.exec(pathname);
  if (!matched) return undefined;
  const rawId = decodeURIComponent(matched[1]!);
  if (rawId === "offer" || rawId === "status") {
    return undefined;
  }
  return { sessionId: rawId };
}
