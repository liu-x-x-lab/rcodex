import http from "node:http";
import https from "node:https";
import { gatewayHealthUrl, isLoopbackUrl, relayGatewayId } from "./gateway-url.js";
import { normalizeConsoleVersion } from "./console-version.js";

const CERTIFICATE_ERROR_CODES = new Set([
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

const PROXY_ERROR_CODES = new Set([
  "ERR_PROXY_CONNECTION_FAILED",
  "ERR_TUNNEL_CONNECTION_FAILED",
  "ERR_NO_SUPPORTED_PROXIES",
]);

const MAX_HEALTH_RESPONSE_BYTES = 64 * 1024;

const ERROR_MESSAGES = {
  certificate_error: "Gateway 的 HTTPS 证书无效，请检查证书配置。",
  connection_refused: "无法连接 Gateway，请确认服务已经启动。",
  connection_reset: "连接被重置（可能受代理或防火墙拦截），请检查代理绕过设置。",
  dns_error: "无法解析 Gateway 地址，请检查域名或网络。",
  invalid_gateway: "目标地址不是可用的 rCodex Gateway。",
  network_error: "连接 Gateway 失败，请检查网络或代理设置后重试。",
  proxy_error: "系统代理拦截了本次连接，请将本机地址加入代理绕过列表。",
  timeout: "连接 Gateway 超时，请检查地址、服务状态或系统代理。",
};

export class GatewayConnectionError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = "GatewayConnectionError";
    this.code = code;
    this.status = options.status;
  }
}

function sourceErrorCode(error) {
  return String(error?.cause?.code || error?.code || "").trim();
}

function sourceErrorMessage(error) {
  return String(error?.cause?.message || error?.message || "").trim();
}

function mapNetworkError(error) {
  if (error?.name === "AbortError" || error?.name === "TimeoutError") {
    return "timeout";
  }
  const code = sourceErrorCode(error);
  const msg = sourceErrorMessage(error).toUpperCase();
  if (PROXY_ERROR_CODES.has(code) || msg.includes("ERR_PROXY_") || msg.includes("ERR_TUNNEL_")) {
    return "proxy_error";
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return "dns_error";
  }
  if (code === "ECONNREFUSED") {
    return "connection_refused";
  }
  if (code === "ECONNRESET" || code === "ERR_CONNECTION_RESET") {
    return "connection_reset";
  }
  if (code === "ERR_RESPONSE_TOO_LARGE") {
    return "invalid_gateway";
  }
  if (CERTIFICATE_ERROR_CODES.has(code)) {
    return "certificate_error";
  }
  return "network_error";
}

/**
 * 回环地址（127.0.0.1 / localhost / ::1）直连探测：
 * 直接走 Node http/https 模块而不挂载任何代理 Agent，彻底绕过系统代理与 HTTP_PROXY 环境变量。
 */
export function fetchLoopbackDirect(urlString, { headers = {}, signal, redirect = "follow" } = {}, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const finishReject = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const parsed = new URL(urlString);
    const transport = parsed.protocol === "https:" ? https : http;
    const req = transport.request(
      parsed,
      {
        method: "GET",
        headers: {
          ...headers,
          "cache-control": "no-store",
        },
        // 明确不传代理 agent，确保只走本机回环。
        agent: false,
      },
      (res) => {
        res.on("error", finishReject);
        const status = res.statusCode || 0;
        const location = res.headers.location;
        if (status >= 300 && status < 400 && location) {
          res.resume();
          if (redirect === "error" || redirectsLeft <= 0) {
            finishReject(Object.assign(new Error("Unexpected redirect"), { code: "ERR_UNEXPECTED_REDIRECT" }));
            return;
          }
          const nextUrl = new URL(location, parsed).toString();
          if (!isLoopbackUrl(nextUrl)) {
            finishReject(Object.assign(new Error("Redirect left loopback host"), { code: "ERR_UNEXPECTED_REDIRECT" }));
            return;
          }
          fetchLoopbackDirect(nextUrl, { headers, signal, redirect }, redirectsLeft - 1)
            .then(finishResolve, finishReject);
          return;
        }
        const chunks = [];
        let receivedBytes = 0;
        res.on("data", (chunk) => {
          receivedBytes += chunk.length;
          if (receivedBytes > MAX_HEALTH_RESPONSE_BYTES) {
            const overflowError = Object.assign(
              new Error("Health response exceeds limit"),
              { code: "ERR_RESPONSE_TOO_LARGE" },
            );
            res.destroy();
            req.destroy(overflowError);
            finishReject(overflowError);
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          finishResolve({
            ok: status >= 200 && status < 300,
            status,
            json: async () => JSON.parse(text),
          });
        });
      },
    );

    const onAbort = () => {
      const reason = signal.reason || Object.assign(new Error("Timeout"), { name: "AbortError" });
      req.destroy(reason);
      finishReject(reason);
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
      req.on("close", () => signal.removeEventListener("abort", onAbort));
    }

    req.on("error", finishReject);
    req.end();
  });
}

export async function probeGateway(origin, options = {}) {
  const {
    fetchImpl,
    timeoutMs = 5000,
    targetOrigin = origin,
    now = () => (typeof globalThis.performance?.now === "function"
      ? globalThis.performance.now()
      : Date.now()),
  } = options;

  const healthUrl = gatewayHealthUrl(targetOrigin);
  const useDirectLoopback = !fetchImpl && isLoopbackUrl(healthUrl);
  const startedAt = now();
  let response;
  try {
    const requestInit = {
      cache: "no-store",
      headers: { accept: "application/json" },
      redirect: options.lan ? "error" : "follow",
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(options.signal ? [options.signal] : [])]),
    };
    response = useDirectLoopback
      ? await fetchLoopbackDirect(healthUrl, requestInit)
      : await (fetchImpl || globalThis.fetch)(healthUrl, requestInit);
  } catch (error) {
    const code = mapNetworkError(error);
    throw new GatewayConnectionError(code, ERROR_MESSAGES[code], { cause: error });
  }

  if (!response.ok) {
    throw new GatewayConnectionError(
      "http_error",
      `Gateway 返回 HTTP ${response.status}。`,
      { status: response.status },
    );
  }

  const body = await response.json().catch(() => undefined);
  const gatewayName = String(body?.gatewayName || "").trim();
  const reportedId = body?.relayE2ee?.gatewayId;
  if (body?.ok !== true || !gatewayName
      || (options.expectedId && reportedId && options.expectedId !== reportedId)) {
    throw new GatewayConnectionError(
      "invalid_gateway",
      ERROR_MESSAGES.invalid_gateway,
    );
  }

  const latencyMs = Math.max(0, Math.round(now() - startedAt));
  const gatewayVersion = normalizeConsoleVersion(body?.gatewayVersion);
  return {
    origin,
    gatewayName,
    latencyMs,
    ...(gatewayVersion ? { gatewayVersion } : {}),
  };
}

export function lanProbeOptions(origin, signal) {
  return { timeoutMs: 1500, signal, lan: true, expectedId: relayGatewayId(origin) };
}

export async function probeProfile(profile, probe = probeGateway, signal) {
  const { origin, lanOrigin, connectionMode } = profile;
  if (lanOrigin && connectionMode !== "primary_only") {
    try {
      const result = await probe(lanOrigin, lanProbeOptions(origin, signal));
      signal?.throwIfAborted();
      return { ...result, origin, viaLan: true };
    } catch (error) {
      if (signal?.aborted || connectionMode === "lan_only") throw error;
    }
  }
  return probe(origin, { signal });
}
