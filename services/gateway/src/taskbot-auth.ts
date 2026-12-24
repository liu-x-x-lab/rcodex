import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type http from "node:http";
import { TaskBotValidationError } from "./taskbot-types.js";

export interface GeneratedTaskBotToken {
  token: string;
  prefix: string;
  hash: string;
}

export function hashTaskBotToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** 生成与单个小助手绑定的受限 Hook Token，明文仅在生成瞬间返回。 */
export function generateTaskBotToken(): GeneratedTaskBotToken {
  const secret = randomBytes(24).toString("base64url");
  const token = `tbk_${secret}`;
  return {
    token,
    prefix: token.slice(0, 12),
    hash: hashTaskBotToken(token),
  };
}

export function verifyTaskBotToken(rawToken: string | undefined, expectedHash: string | undefined): boolean {
  if (!rawToken || !expectedHash) return false;
  const actual = Buffer.from(hashTaskBotToken(rawToken.trim()), "utf8");
  const expected = Buffer.from(expectedHash.trim(), "utf8");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function extractTaskBotToken(headers: http.IncomingHttpHeaders): string | undefined {
  const custom = headers["x-taskbot-token"];
  if (typeof custom === "string" && custom.trim()) {
    return custom.trim();
  }
  const auth = headers.authorization;
  if (typeof auth === "string" && auth.trim()) {
    const trimmed = auth.trim();
    if (trimmed.toLowerCase().startsWith("bearer ")) {
      const value = trimmed.slice(7).trim();
      return value || undefined;
    }
    return trimmed;
  }
  return undefined;
}

export function signTaskBotWebhook(secret: string, timestamp: string, rawBody: string): string {
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}\n${rawBody}`, "utf8")
    .digest("hex");
  return `sha256=${digest}`;
}

export function verifyTaskBotWebhookSignature(
  secret: string,
  timestamp: string,
  rawBody: string,
  signature: string | undefined,
): boolean {
  if (!secret || !signature) return false;
  const expected = Buffer.from(signTaskBotWebhook(secret, timestamp, rawBody), "utf8");
  const actual = Buffer.from(signature.trim(), "utf8");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(actual, expected);
}

export function validateWebhookUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new TaskBotValidationError("Webhook 地址不能为空且不超过 2048 字符", "taskbot_invalid_webhook_url", 400);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new TaskBotValidationError("Webhook 地址格式不正确", "taskbot_invalid_webhook_url", 400);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TaskBotValidationError("Webhook 地址仅支持 http 或 https 协议", "taskbot_invalid_webhook_url", 400);
  }
  if (!parsed.hostname) {
    throw new TaskBotValidationError("Webhook 地址缺少有效主机名", "taskbot_invalid_webhook_url", 400);
  }
  return parsed.toString();
}

/** 轻量滑动窗口限流器，保护开放 Hook 端点免受外部异常循环刷爆。 */
export class TaskBotRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly maxRequests = 30,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  allow(key: string): boolean {
    const current = this.now();
    const cutoff = current - this.windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);
    if (timestamps.length >= this.maxRequests) {
      this.buckets.set(key, timestamps);
      return false;
    }
    timestamps.push(current);
    this.buckets.set(key, timestamps);
    if (this.buckets.size > 512) {
      for (const [bucketKey, values] of this.buckets) {
        if (!values.some((ts) => ts > cutoff)) {
          this.buckets.delete(bucketKey);
        }
      }
    }
    return true;
  }
}
