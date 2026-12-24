import { createHash, timingSafeEqual } from "node:crypto";
import type http from "node:http";
import { CaptchaStore } from "./captcha.js";
import type { GatewayConfig } from "./config.js";

const captchaStore = new CaptchaStore();

/**
 * 常量时间比较凭据，避免按字符提前返回泄漏前缀匹配长度。
 * 先做 SHA-256 统一长度，timingSafeEqual 要求两侧等长。
 */
export function safeCredentialEqual(actual: string | undefined, expected: string): boolean {
  if (typeof actual !== "string" || expected.length === 0) {
    return false;
  }
  const actualDigest = createHash("sha256").update(actual).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(actualDigest, expectedDigest);
}

function stripBearerPrefix(value: string): string {
  return value.startsWith("Bearer ") ? value.slice("Bearer ".length).trim() : value.trim();
}

export function validateLoginCredentials(
  config: GatewayConfig,
  username: string,
  password: string,
): boolean {
  // 两项都比较完再合并结果，避免用户名不匹配时跳过密码比较造成耗时差异。
  const usernameMatches = safeCredentialEqual(username, config.authUsername);
  const passwordMatches = safeCredentialEqual(password, config.authPassword);
  return usernameMatches && passwordMatches;
}

export function createCaptchaChallenge() {
  return captchaStore.createChallenge();
}

export function validateCaptchaAnswer(captchaId: string | undefined, answer: string | undefined): boolean {
  return captchaStore.verify(captchaId, answer);
}

export function extractTokenFromRequest(req: http.IncomingMessage): string | undefined {
  const authorization = req.headers.authorization;
  if (typeof authorization === "string" && authorization.trim().length > 0) {
    return stripBearerPrefix(authorization);
  }

  const host = req.headers.host ?? "127.0.0.1";
  const requestUrl = new URL(req.url ?? "/", `http://${host}`);
  const queryToken = requestUrl.searchParams.get("token");
  return queryToken?.trim() || undefined;
}

export const MIN_RECOMMENDED_AUTH_TOKEN_LENGTH = 16;

/**
 * 检测启动配置的访问令牌是否过短/弱口令：
 * 仅输出长度数值，严禁拼接任何明文 Token 或前后缀字符，防止日志泄漏。
 */
export function getWeakAuthTokenWarning(token: string): string | undefined {
  const length = token.trim().length;
  if (length >= MIN_RECOMMENDED_AUTH_TOKEN_LENGTH) {
    return undefined;
  }
  return `[security] 高危安全告警：当前 GATEWAY_AUTH_TOKEN 长度仅 ${length} 位（低于最低建议 ${MIN_RECOMMENDED_AUTH_TOKEN_LENGTH} 位），存在被暴力破解风险，请尽快更换为 ≥ 32 位高熵随机令牌。`;
}

export function isAuthorizedRequest(req: http.IncomingMessage, config: GatewayConfig): boolean {
  const token = extractTokenFromRequest(req);
  return safeCredentialEqual(token, config.authToken);
}
