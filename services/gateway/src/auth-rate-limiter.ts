import type http from "node:http";
import { isIP } from "node:net";
import type { Duplex } from "node:stream";
import { extractTokenFromRequest } from "./auth.js";
import { NO_STORE_HEADERS, writeJson } from "./routes/gateway-http-utils.js";

export const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60_000;
export const AUTH_RATE_LIMIT_MAX_FAILURES = 10;
export const AUTH_RATE_LIMIT_BLOCK_MS = 5 * 60_000;
export const AUTH_RATE_LIMIT_MAX_ENTRIES = 2_000;

export const AUTH_GLOBAL_RATE_LIMIT_WINDOW_MS = 5 * 60_000;
export const AUTH_GLOBAL_RATE_LIMIT_MAX_FAILURES = 60;
export const AUTH_GLOBAL_RATE_LIMIT_BLOCK_MS = 3 * 60_000;

export interface AuthRateLimiterOptions {
  windowMs?: number;
  maxFailures?: number;
  blockMs?: number;
  maxEntries?: number;
  globalWindowMs?: number;
  globalMaxFailures?: number;
  globalBlockMs?: number;
  now?: () => number;
}

interface AuthRateLimitRecord {
  failureCount: number;
  windowStartedAt: number;
  blockedUntil?: number;
}

export type AuthRateLimitBlockScope = "ip" | "global";

export type AuthRateLimitCheckResult =
  | { allowed: true }
  | { allowed: false; scope: AuthRateLimitBlockScope; retryAfterSec: number };

export type AuthRateLimitFailureResult =
  | { blocked: false; remainingAttempts: number }
  | { blocked: true; scope: AuthRateLimitBlockScope; retryAfterSec: number };

function stripIpv4MappedPrefix(address: string): string {
  const lower = address.toLowerCase();
  if (lower.startsWith("::ffff:")) {
    const candidate = address.slice("::ffff:".length);
    if (isIP(candidate) === 4) {
      return candidate;
    }
  }
  return address;
}

function normalizeValidIpCandidate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return undefined;
  // 兼容 `[::1]:8443` 或 `1.2.3.4:5678` 代理头格式，仅在去除端口后仍是合法 IP 时采信。
  if (trimmed.startsWith("[")) {
    const closeIdx = trimmed.indexOf("]");
    if (closeIdx > 1) {
      trimmed = trimmed.slice(1, closeIdx);
    }
  } else {
    const colonCount = trimmed.split(":").length - 1;
    if (colonCount === 1) {
      const [hostPart, portPart] = trimmed.split(":");
      if (hostPart && /^\d{1,5}$/.test(portPart ?? "") && isIP(hostPart) === 4) {
        trimmed = hostPart;
      }
    }
  }
  if (isIP(trimmed) === 0) {
    return undefined;
  }
  return stripIpv4MappedPrefix(trimmed);
}

function isLoopbackRemoteAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  const trimmed = remoteAddress.trim().toLowerCase();
  return (
    trimmed === "::1"
    || trimmed === "127.0.0.1"
    || trimmed === "::ffff:127.0.0.1"
    || trimmed.startsWith("127.")
    || trimmed.startsWith("::ffff:127.")
  );
}

function firstHeaderString(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.length > 0) return value[0];
  return undefined;
}

/**
 * 解析登录与接口鉴权限流用的客户端真实 IP：
 * - 非回环直连来源严格忽略一切代理头，只认 `socket.remoteAddress`；
 * - 本机回环且携带 Relay / 反代头时，优先取非回环 `x-real-ip`，其次从 `x-forwarded-for`
 *   由右向左取首个合法非回环 IP（堵死伪造前缀绕过），全为回环时回退最右合法 IP。
 */
export function resolveAuthRateLimitClientIp(req: http.IncomingMessage): string {
  const remote = req.socket?.remoteAddress?.trim() ?? "";
  const normalizedRemote = normalizeValidIpCandidate(remote) ?? (remote || "unknown");

  if (!isLoopbackRemoteAddress(remote)) {
    return normalizedRemote;
  }

  const hasProxyHeader =
    req.headers["x-rcodex-relay-proxy"] !== undefined
    || req.headers["x-rcodex-relay"] !== undefined
    || req.headers["x-real-ip"] !== undefined
    || req.headers["x-forwarded-for"] !== undefined;
  if (!hasProxyHeader) {
    return normalizedRemote;
  }

  const realIp = normalizeValidIpCandidate(firstHeaderString(req.headers["x-real-ip"]));
  if (realIp && !isLoopbackRemoteAddress(realIp)) {
    return realIp;
  }

  const xff = firstHeaderString(req.headers["x-forwarded-for"]);
  if (xff) {
    const segments = xff.split(",");
    let rightmostValid: string | undefined;
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      const ip = normalizeValidIpCandidate(segments[i]);
      if (!ip) continue;
      rightmostValid ??= ip;
      if (!isLoopbackRemoteAddress(ip)) {
        return ip;
      }
    }
    if (rightmostValid) {
      return rightmostValid;
    }
  }

  if (realIp) {
    return realIp;
  }
  return normalizedRemote;
}

/**
 * 双层防爆破限流器：
 * 1. 单 IP 失败窗口（15 分钟内失败 10 次锁定 5 分钟，有界 `MAX_ENTRIES = 2000`）；
 * 2. O(1) 全局分布式失败熔断（5 分钟跨任意 IP 累计失败 60 次触发 3 分钟令牌熔断，期间不扩张内存）。
 */
export class AuthRateLimiter {
  private readonly records = new Map<string, AuthRateLimitRecord>();
  private readonly windowMs: number;
  private readonly maxFailures: number;
  private readonly blockMs: number;
  private readonly maxEntries: number;
  private readonly globalWindowMs: number;
  private readonly globalMaxFailures: number;
  private readonly globalBlockMs: number;
  private readonly now: () => number;

  private globalFailureCount = 0;
  private globalWindowStartedAt = 0;
  private globalBlockedUntil: number | undefined;

  constructor(options: AuthRateLimiterOptions = {}) {
    this.windowMs = Math.max(1_000, options.windowMs ?? AUTH_RATE_LIMIT_WINDOW_MS);
    this.maxFailures = Math.max(1, Math.trunc(options.maxFailures ?? AUTH_RATE_LIMIT_MAX_FAILURES));
    this.blockMs = Math.max(1_000, options.blockMs ?? AUTH_RATE_LIMIT_BLOCK_MS);
    this.maxEntries = Math.max(1, Math.trunc(options.maxEntries ?? AUTH_RATE_LIMIT_MAX_ENTRIES));
    this.globalWindowMs = Math.max(1_000, options.globalWindowMs ?? AUTH_GLOBAL_RATE_LIMIT_WINDOW_MS);
    this.globalMaxFailures = Math.max(
      1,
      Math.trunc(options.globalMaxFailures ?? AUTH_GLOBAL_RATE_LIMIT_MAX_FAILURES),
    );
    this.globalBlockMs = Math.max(1_000, options.globalBlockMs ?? AUTH_GLOBAL_RATE_LIMIT_BLOCK_MS);
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.records.size;
  }

  private normalizeKey(ip: string): string {
    const trimmed = ip.trim();
    return (trimmed ? stripIpv4MappedPrefix(trimmed) : "unknown").slice(0, 128);
  }

  private isExpired(record: AuthRateLimitRecord, currentMs: number): boolean {
    if (record.blockedUntil !== undefined) {
      return record.blockedUntil <= currentMs;
    }
    return currentMs - record.windowStartedAt >= this.windowMs;
  }

  private pruneExpired(currentMs: number): void {
    for (const [key, record] of this.records.entries()) {
      if (this.isExpired(record, currentMs)) {
        this.records.delete(key);
      }
    }
  }

  private refreshGlobalState(currentMs: number): void {
    if (this.globalBlockedUntil !== undefined && this.globalBlockedUntil <= currentMs) {
      this.globalBlockedUntil = undefined;
      this.globalFailureCount = 0;
      this.globalWindowStartedAt = 0;
    } else if (
      this.globalBlockedUntil === undefined
      && this.globalFailureCount > 0
      && currentMs - this.globalWindowStartedAt >= this.globalWindowMs
    ) {
      this.globalFailureCount = 0;
      this.globalWindowStartedAt = 0;
    }
  }

  checkGlobal(): { blocked: false } | { blocked: true; retryAfterSec: number } {
    const currentMs = this.now();
    this.refreshGlobalState(currentMs);
    if (this.globalBlockedUntil !== undefined && this.globalBlockedUntil > currentMs) {
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((this.globalBlockedUntil - currentMs) / 1000)),
      };
    }
    return { blocked: false };
  }

  /** 仅检查单 IP 是否被锁定（供 `/auth/login` 逃生通道及已带有效令牌的正常流量判断）。 */
  checkIpOnly(ip: string): AuthRateLimitCheckResult {
    const key = this.normalizeKey(ip);
    const currentMs = this.now();
    const record = this.records.get(key);
    if (!record) {
      return { allowed: true };
    }
    if (record.blockedUntil !== undefined && record.blockedUntil > currentMs) {
      return {
        allowed: false,
        scope: "ip",
        retryAfterSec: Math.max(1, Math.ceil((record.blockedUntil - currentMs) / 1000)),
      };
    }
    if (this.isExpired(record, currentMs)) {
      this.records.delete(key);
    }
    return { allowed: true };
  }

  /** 同时检查单 IP 与全局分布式熔断（供 `POST /auth/token-login` 使用）。 */
  checkTokenLogin(ip: string): AuthRateLimitCheckResult {
    const ipCheck = this.checkIpOnly(ip);
    if (!ipCheck.allowed) {
      return ipCheck;
    }
    const globalCheck = this.checkGlobal();
    if (globalCheck.blocked) {
      return {
        allowed: false,
        scope: "global",
        retryAfterSec: globalCheck.retryAfterSec,
      };
    }
    return { allowed: true };
  }

  check(ip: string): AuthRateLimitCheckResult {
    return this.checkIpOnly(ip);
  }

  private bumpIpFailure(key: string, currentMs: number): AuthRateLimitFailureResult {
    let record = this.records.get(key);
    if (record) {
      if (record.blockedUntil !== undefined && record.blockedUntil > currentMs) {
        return {
          blocked: true,
          scope: "ip",
          retryAfterSec: Math.max(1, Math.ceil((record.blockedUntil - currentMs) / 1000)),
        };
      }
      if (this.isExpired(record, currentMs)) {
        this.records.delete(key);
        record = undefined;
      }
    }

    if (!record && this.records.size >= this.maxEntries) {
      this.pruneExpired(currentMs);
      while (this.records.size >= this.maxEntries) {
        const oldestKey = this.records.keys().next().value;
        if (oldestKey === undefined) break;
        this.records.delete(oldestKey);
      }
    }

    const nextFailureCount = (record?.failureCount ?? 0) + 1;
    const windowStartedAt = record ? record.windowStartedAt : currentMs;
    const blocked = nextFailureCount >= this.maxFailures;
    const nextRecord: AuthRateLimitRecord = {
      failureCount: nextFailureCount,
      windowStartedAt,
      ...(blocked ? { blockedUntil: currentMs + this.blockMs } : {}),
    };

    // 删后重插维护最近活跃顺序，避免高并发淘汰时误删刚活跃的锁定记录。
    this.records.delete(key);
    this.records.set(key, nextRecord);

    if (blocked) {
      return {
        blocked: true,
        scope: "ip",
        retryAfterSec: Math.max(1, Math.ceil(this.blockMs / 1000)),
      };
    }
    return {
      blocked: false,
      remainingAttempts: Math.max(0, this.maxFailures - nextFailureCount),
    };
  }

  /** 仅记录单 IP 失败（用于账号密码+验证码登录失败，不触发或加剧全局令牌熔断）。 */
  recordIpFailureOnly(ip: string): AuthRateLimitFailureResult {
    return this.bumpIpFailure(this.normalizeKey(ip), this.now());
  }

  /** 同时累加单 IP 与全局分布式令牌失败计数。 */
  recordFailure(ip: string): AuthRateLimitFailureResult {
    const key = this.normalizeKey(ip);
    const currentMs = this.now();
    this.refreshGlobalState(currentMs);

    // 全局已处于熔断期且非本机已锁 IP 时，直接按全局熔断返回，不继续向 Map 注入新 IP 键。
    if (this.globalBlockedUntil !== undefined && this.globalBlockedUntil > currentMs) {
      const existing = this.checkIpOnly(key);
      if (!existing.allowed) {
        return { blocked: true, scope: "ip", retryAfterSec: existing.retryAfterSec };
      }
      return {
        blocked: true,
        scope: "global",
        retryAfterSec: Math.max(1, Math.ceil((this.globalBlockedUntil - currentMs) / 1000)),
      };
    }

    const ipResult = this.bumpIpFailure(key, currentMs);

    if (this.globalFailureCount === 0) {
      this.globalWindowStartedAt = currentMs;
    }
    this.globalFailureCount += 1;
    if (this.globalFailureCount >= this.globalMaxFailures) {
      this.globalBlockedUntil = currentMs + this.globalBlockMs;
      if (!ipResult.blocked) {
        return {
          blocked: true,
          scope: "global",
          retryAfterSec: Math.max(1, Math.ceil(this.globalBlockMs / 1000)),
        };
      }
    }

    return ipResult;
  }

  clearIp(ip: string): void {
    this.records.delete(this.normalizeKey(ip));
  }

  recordSuccess(ip: string): void {
    this.clearIp(ip);
  }
}

export function writeRateLimitedJson(
  res: http.ServerResponse,
  retryAfterSec: number,
  message = "尝试次数过多，请稍后再试",
): void {
  writeJson(
    res,
    429,
    {
      error: "rate_limited",
      message,
      retryAfterSec,
    },
    {
      ...NO_STORE_HEADERS,
      "Retry-After": String(retryAfterSec),
    },
  );
}

/**
 * 受保护 HTTP 接口统一鉴权与防爆破守卫：
 * - 单 IP 已封锁：校验前直接 429；
 * - 携带有效令牌且本 IP 未封锁：即便全局熔断激活也直接放行并清零本 IP 失败（零自伤）；
 * - 未带令牌：返回 401 且不计失败（不误伤正常探活）；
 * - 携带错误令牌：记入单 IP + 全局失败计数，达阈值返回 429，否则 401。
 */
export function checkProtectedHttpAuth(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  authRateLimiter: AuthRateLimiter | undefined,
  isAuthorized: boolean,
): boolean {
  const clientIp = authRateLimiter ? resolveAuthRateLimitClientIp(req) : "";
  if (authRateLimiter) {
    const ipCheck = authRateLimiter.checkIpOnly(clientIp);
    if (!ipCheck.allowed) {
      writeRateLimitedJson(res, ipCheck.retryAfterSec);
      return false;
    }
  }

  if (isAuthorized) {
    authRateLimiter?.clearIp(clientIp);
    return true;
  }

  const presentedToken = extractTokenFromRequest(req);
  if (!presentedToken || !authRateLimiter) {
    writeJson(
      res,
      401,
      {
        error: "unauthorized",
        message: "缺少有效认证信息",
      },
      NO_STORE_HEADERS,
    );
    return false;
  }

  const globalCheck = authRateLimiter.checkGlobal();
  if (globalCheck.blocked) {
    writeRateLimitedJson(res, globalCheck.retryAfterSec);
    return false;
  }

  const failure = authRateLimiter.recordFailure(clientIp);
  if (failure.blocked) {
    writeRateLimitedJson(res, failure.retryAfterSec);
    return false;
  }

  writeJson(
    res,
    401,
    {
      error: "unauthorized",
      message: "缺少有效认证信息",
    },
    NO_STORE_HEADERS,
  );
  return false;
}

/**
 * WebSocket `upgrade` 握手阶段统一鉴权与防爆破守卫（覆盖 `/ws`、`/console-ws`、`/nodes/*`）：
 * 拒连或限流均写出明确 HTTP 状态行后立即 `socket.destroy()` 防止句柄泄漏。
 */
export function checkProtectedWebSocketUpgrade(
  request: http.IncomingMessage,
  socket: Duplex,
  authRateLimiter: AuthRateLimiter | undefined,
  isAuthorized: boolean,
): boolean {
  const clientIp = authRateLimiter ? resolveAuthRateLimitClientIp(request) : "";
  if (authRateLimiter) {
    const ipCheck = authRateLimiter.checkIpOnly(clientIp);
    if (!ipCheck.allowed) {
      socket.end(
        `HTTP/1.1 429 Too Many Requests\r\nCache-Control: no-store\r\nRetry-After: ${ipCheck.retryAfterSec}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
      socket.destroy();
      return false;
    }
  }

  if (isAuthorized) {
    authRateLimiter?.clearIp(clientIp);
    return true;
  }

  const presentedToken = extractTokenFromRequest(request);
  if (presentedToken && authRateLimiter) {
    const globalCheck = authRateLimiter.checkGlobal();
    if (globalCheck.blocked) {
      socket.end(
        `HTTP/1.1 429 Too Many Requests\r\nCache-Control: no-store\r\nRetry-After: ${globalCheck.retryAfterSec}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
      socket.destroy();
      return false;
    }
    const failure = authRateLimiter.recordFailure(clientIp);
    if (failure.blocked) {
      socket.end(
        `HTTP/1.1 429 Too Many Requests\r\nCache-Control: no-store\r\nRetry-After: ${failure.retryAfterSec}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
      socket.destroy();
      return false;
    }
  }

  socket.end("HTTP/1.1 401 Unauthorized\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
  socket.destroy();
  return false;
}
