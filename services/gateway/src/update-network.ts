import { Agent, getGlobalDispatcher } from "undici";
import { GatewayProxyDispatcher } from "./network-proxy-dispatcher.js";

export function publicManifestUrl(raw: string) {
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return url.origin + url.pathname;
  } catch { return ""; }
}

export class UpdateCheckError extends Error {
  constructor(readonly errorCode: string, message: string, readonly sourceUrl: string, readonly hint: string) {
    super(message);
  }
}

function collectErrorText(error: unknown): string {
  const seen = new Set<unknown>();
  const visit = (value: unknown): string => {
    if (!value || typeof value !== "object" || seen.has(value) || seen.size >= 16) return "";
    seen.add(value);
    const e = value as NodeJS.ErrnoException & { errors?: unknown[] };
    return [e.name, e.code, e.message, visit(e.cause), ...(Array.isArray(e.errors) ? e.errors.slice(0, 8).map(visit) : [])].join(" ");
  };
  return visit(error);
}

/**
 * 判定直连更新请求是否因 IPv6 连接/TLS RESET 类故障可降级 IPv4 重试；
 * 严格排除代理错误、证书校验错误与 HTTP 状态码错误，防止绕过安全校验。
 */
export function isRetryableDirectIpv6Failure(error: unknown): boolean {
  if (error instanceof UpdateCheckError) return false;
  const text = collectErrorText(error);
  if (/proxy|tunnel|407|CERT_|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS_CERT/i.test(text)) {
    return false;
  }
  return /ECONNRESET|ENETUNREACH|EHOSTUNREACH|EADDRNOTAVAIL|UND_ERR_SOCKET/i.test(text);
}

function isDirectRouteForUrl(dispatcher: unknown, url: string): boolean {
  if (dispatcher instanceof GatewayProxyDispatcher) {
    try {
      return !dispatcher.select(new URL(url));
    } catch {
      return false;
    }
  }
  return true;
}

export function diagnoseUpdateFailure(error: unknown, url: string) {
  if (error instanceof UpdateCheckError) return error;
  // 只匹配故障特征，原始代理地址、请求参数以及凭据均不进入响应。
  const text = collectErrorText(error);
  const failure = (code: string, message: string, hint: string) =>
    new UpdateCheckError(code, message, publicManifestUrl(url), hint);
  if (/proxy|tunnel|407/i.test(text)) return failure("update_proxy", "更新代理连接失败", "请检查系统代理地址和认证配置。");
  if (/CERT_|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(text)) return failure("update_tls", "更新源安全连接验证失败", "请核对系统时间与受信任证书。");
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(text)) return failure("update_dns", "无法解析更新源域名", "请检查网络和 DNS 设置。");
  if (/timed?[_ ]?out|abort/i.test(text)) return failure("update_timeout", "连接更新源超时", "请检查网络或代理后重试。");
  if (/ECONNREFUSED/i.test(text)) return failure("update_refused", "更新源拒绝连接", "请检查更新服务和防火墙设置。");
  return failure("update_network", "暂时无法连接更新源", "请检查网络和代理设置后重试。");
}

export async function requestManifest(url: string, fetchFn: typeof fetch) {
  const dispatcher = getGlobalDispatcher();
  const performRequest = async (activeDispatcher: unknown) => {
    const options = { dispatcher: activeDispatcher, signal: AbortSignal.timeout(10_000), headers: { Accept: "application/json" } };
    const response = await fetchFn(url, options as RequestInit);
    if (!response.ok) {
      if (response.status === 407) throw new Error("proxy");
      throw new UpdateCheckError("update_http", "版本清单请求失败: HTTP " + response.status, publicManifestUrl(url), "请检查更新源地址及服务状态。");
    }
    return await response.json();
  };

  try {
    try {
      return await performRequest(dispatcher);
    } catch (firstError) {
      // 无代理直连遇到 IPv6 连接/TLS ECONNRESET 时，显式创建纯 IPv4 直连 Agent 降级重试一次。
      if (!isDirectRouteForUrl(dispatcher, url) || !isRetryableDirectIpv6Failure(firstError)) {
        throw firstError;
      }
      const ipv4Agent = new Agent({ connect: { family: 4, autoSelectFamily: false } });
      try {
        return await performRequest(ipv4Agent);
      } finally {
        void ipv4Agent.close().catch(() => undefined);
      }
    }
  } catch (error) {
    if (error instanceof SyntaxError) throw new UpdateCheckError("update_invalid", "版本清单格式不合法", publicManifestUrl(url), "请核对更新源地址。");
    throw diagnoseUpdateFailure(error, url);
  }
}
