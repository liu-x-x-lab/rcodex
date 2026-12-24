import type { AntigravityQuotaSnapshot } from "./antigravity-runtime-installer.js";
import type {
  GatewayCodexRateLimit,
  GatewayCodexRateLimitWindow,
} from "./codex-account-service.js";
import type { SessionTimelineEntry } from "./session-history.js";

export type AccountFailoverRuntime = "codex" | "antigravity";

export const DEFAULT_QUOTA_COOLDOWN_MS = 5 * 60_000;
export const TRANSIENT_FAILOVER_COOLDOWN_MS = 60_000;
export const SHORT_TRANSIENT_LIMIT_MS = 15_000;
export const MAX_QUOTA_COOLDOWN_MS = 30 * 24 * 60 * 60_000;

export type CodexWindowType = "5h" | "weekly";

export type ParsedQuotaWaitResult =
  | {
      matched: true;
      runtime: AccountFailoverRuntime;
      windowType?: CodexWindowType;
      cooldownUntilMs: number;
      scopeKey: string;
      scopeLabel?: string;
      rawWaitText?: string;
      reason: string;
      source: "upstream_error" | "rate_limit_snapshot";
    }
  | { matched: false };

const NON_RETRIABLE_CONTEXT_RE = /context[_ -]?(?:length|window)[_ -]?exceeded|maximum context length|(?:prompt|input)(?: is)? too long|cancelled|canceled|gateway_restart|用户取消/i;
const PERMANENT_RE = /\b(?:401|403|unauthorized|unauthenticated)\b|authentication failed|invalid_api_key|invalid_grant|token expired|login required|re-?authenticate|请先登录|鉴权失败|授权失效|tool execution failed|command failed with exit code|permission denied/i;
const TRANSIENT_FAILOVER_RE = /\b5\d\d\b|internal server error|bad gateway|service unavailable|overloaded|stream (?:disconnected|closed|interrupted)|ECONNRESET|E(?:SOCKET)?TIMEDOUT|socket hang up|connection (?:closed|reset|lost)|timed out|timeout|请求超时|响应超时|连接已?中断|status\s*[=:]\s*failed|^failed$/i;

const HARD_QUOTA_EXHAUSTED_RE =
  /UsageLimitExceeded|usage_limit_reached|RESOURCE_EXHAUSTED|quota\s*exceeded|exceeded\s+your\s+current\s+quota|exhausted\s+your\s+capacity|out\s+of\s+(?:usage|quota|credits)|spend_control_reached|credit\s+balance|额度已达上限|额度耗尽|用量已达上限|配额已耗尽/i;

const CODEX_SIGNAL_RE =
  /UsageLimitExceeded|RateLimitExceeded|usage_limit_reached|usage\s+limit|rate\s+limit|rate_limit_exceeded|quota\s+exceeded|too\s+many\s+requests|spend_control_reached|\b429\b|额度已达上限|额度耗尽|用量已达上限/i;

const AGY_SIGNAL_RE =
  /RESOURCE_EXHAUSTED|quota|usage\s+limit|rate\s+limit|rate_limit|exhausted|capacity\s+on\s+this\s+model|reset\s+(?:in|after)|try\s+again\s+in|too\s+many\s+requests|\b429\b|额度已达上限|额度耗尽|配额/i;

const CODEX_INFO_QUOTA_RE = /^(?:usage_?limit|rate_?limit|spend_?control)/i;

export interface CodexSnapshotCooldownAssessment {
  windowType?: CodexWindowType;
  weeklyRecovered?: boolean;
  hasObservation: boolean;
  exhausted: boolean;
  resetMs?: number;
  reason?: string;
}

export interface AntigravityScopeCooldownAssessment {
  scopeKey: string;
  scopeLabel: string;
  exhausted: boolean;
  resetMs?: number;
}

export interface AntigravitySnapshotCooldownAssessment {
  hasObservation: boolean;
  scopes: AntigravityScopeCooldownAssessment[];
  allRecovered: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 规范化 `codexErrorInfo`（兼容字符串或带 `type` 字段的对象）。 */
export function normalizeCodexErrorInfo(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (isRecord(value) && typeof value.type === "string") {
    const trimmed = value.type.trim();
    return trimmed || undefined;
  }
  return undefined;
}

/** 从近期时间线事件中提取最近一次失败文本与 `codexErrorInfo`。 */
export function extractCodexFailureSignalFromEvents(
  entries: readonly SessionTimelineEntry[],
): { primaryErrorText: string; stderrText: string; errorText: string; codexErrorInfo?: string } {
  const parts: string[] = [];
  const stderr: string[] = [];
  let completed = false;
  let errorSeen = false;
  let codexErrorInfo: string | undefined;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const msg = entries[i]?.message;
    if (msg?.type !== "session-output") continue;
    const { eventType, chunk, jsonPayload, stream } = msg.payload;
    if (eventType === "turn/started") break;
    if (eventType === "turn/completed") {
      if (completed) break;
      completed = true;
      const turn = isRecord(jsonPayload?.turn) ? jsonPayload.turn : undefined;
      const turnErr = isRecord(turn?.error) ? turn.error : undefined;
      codexErrorInfo ??= normalizeCodexErrorInfo(turnErr?.codexErrorInfo);
      if (typeof turnErr?.message === "string" && turnErr.message.trim()) {
        parts.push(turnErr.message.trim());
      }
    } else if (eventType === "error" || eventType?.startsWith("error/")) {
      if (errorSeen) continue;
      errorSeen = true;
      const errObj = isRecord(jsonPayload?.error) ? jsonPayload.error : undefined;
      codexErrorInfo ??= normalizeCodexErrorInfo(errObj?.codexErrorInfo ?? jsonPayload?.codexErrorInfo);
      for (const candidate of [chunk, errObj?.message, jsonPayload?.message]) {
        if (typeof candidate === "string" && candidate.trim()) {
          parts.push(candidate.trim());
        }
      }
    } else if (stream === "stderr" && typeof chunk === "string" && chunk.trim()) {
      if (stderr.length < 4) stderr.push(chunk.trim().slice(-2048));
    }
    if (errorSeen && completed && stderr.length === 4) break;
  }
  const primaryErrorText = [...new Set(parts)].join("\n");
  const stderrText = stderr.join("\n");
  return {
    primaryErrorText, stderrText,
    errorText: primaryErrorText || (codexErrorInfo ? "" : stderrText),
    ...(codexErrorInfo ? { codexErrorInfo } : {}),
  };
}

/** 映射 AGY 请求模型到模型组 `scopeKey`（如 `gemini` / `claude`），无法映射或全局限流时返回 `"*"`。 */
export function resolveAntigravityScopeFromModel(
  model?: string | null,
  cachedQuota?: AntigravityQuotaSnapshot,
  errorText?: string,
): { scopeKey: string; scopeLabel?: string } {
  const modelLower = typeof model === "string" ? model.trim().toLowerCase() : "";
  const errLower = typeof errorText === "string" ? errorText.toLowerCase() : "";
  if (/\ball\s+models\b|account\s+quota|entire\s+account/i.test(errLower)) {
    return { scopeKey: "*", scopeLabel: "全部模型" };
  }
  if (modelLower.includes("claude")) {
    return { scopeKey: "claude", scopeLabel: "Claude" };
  }
  if (modelLower.includes("gemini")) {
    return { scopeKey: "gemini", scopeLabel: "Gemini" };
  }
  if (cachedQuota?.groups && modelLower) {
    for (const group of cachedQuota.groups) {
      const gLower = group.name.toLowerCase();
      if (gLower.includes("claude") && modelLower.includes("anthropic")) {
        return { scopeKey: "claude", scopeLabel: "Claude" };
      }
      if (gLower.includes("gemini") && modelLower.includes("google")) {
        return { scopeKey: "gemini", scopeLabel: "Gemini" };
      }
    }
  }
  if (!modelLower) {
    if (/\bclaude\b/i.test(errLower) && !/\bgemini\b/i.test(errLower)) {
      return { scopeKey: "claude", scopeLabel: "Claude" };
    }
    if (/\bgemini\b/i.test(errLower) && !/\bclaude\b/i.test(errLower)) {
      return { scopeKey: "gemini", scopeLabel: "Gemini" };
    }
  }
  return { scopeKey: "*", scopeLabel: "全部模型" };
}

/**
 * 从错误文本提取相对等待毫秒数或绝对恢复时间戳：
 * 支持 `try again in Xh Ym Zs`、`resets in ...`、`retry after Xs`、`1小时20分`、`HH:mm` 与 ISO-8601。
 */
export function parseWaitDurationOrResetFromText(
  text: string,
  nowMs: number,
): { cooldownUntilMs: number; waitMs: number; rawWaitText: string } | undefined {
  if (!text || !text.trim()) return undefined;

  // 1. 显式 ISO-8601 时间戳（如 `resets at 2026-12-14T14:20:00Z`）
  const isoMatch = text.match(
    /(?:reset(?:s)?\s*(?:at|on)?|available\s*(?:at|after)|retry\s*(?:at|after)|恢复时间|重置时间)[：:\s]*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))/i,
  ) ?? text.match(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))/);
  if (isoMatch?.[1]) {
    const parsedMs = Date.parse(isoMatch[1]);
    if (Number.isFinite(parsedMs) && parsedMs > nowMs) {
      const waitMs = Math.min(MAX_QUOTA_COOLDOWN_MS, parsedMs - nowMs);
      return { cooldownUntilMs: nowMs + waitMs, waitMs, rawWaitText: isoMatch[0].trim() };
    }
  }

  // 2. 复合英文相对时长（例如 `try again in 1h 20m 30s`, `retry in 25m`, `retry after 42m`, `reset in 2d 3h`）
  const enContextRe =
    /(?:try\s+again\s+in|reset(?:s)?\s+(?:in|after)|retry[\s_-]+(?:in|after)|wait(?:\s+for)?|available\s+in)[：:\s]*((?:\d+(?:\.\d+)?\s*(?:days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)\s*)+)/i;
  const enContextMatch = text.match(enContextRe);
  const enCandidate = enContextMatch?.[1];
  if (enCandidate) {
    const waitMs = sumEnglishDurationTokens(enCandidate);
    if (waitMs > 0) {
      const clamped = Math.min(MAX_QUOTA_COOLDOWN_MS, waitMs);
      return { cooldownUntilMs: nowMs + clamped, waitMs: clamped, rawWaitText: enContextMatch[0].trim() };
    }
  }

  // 3. `Retry-After: <seconds>` 纯数字秒数
  const retryAfterSecMatch = text.match(/retry[\s_-]+after[：:\s]+(\d{1,7})(?=\s*(?:[,;.\s]|$))/i);
  if (retryAfterSecMatch?.[1]) {
    const secs = Number(retryAfterSecMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      const clamped = Math.min(MAX_QUOTA_COOLDOWN_MS, Math.round(secs * 1000));
      return {
        cooldownUntilMs: nowMs + clamped,
        waitMs: clamped,
        rawWaitText: retryAfterSecMatch[0].trim(),
      };
    }
  }

  // 4. 中文相对时长（如 `1小时20分后重置`、`42 分钟后重试`、`30秒后`）
  const zhRe =
    /((?:\d+(?:\.\d+)?\s*(?:天|小时|时|分钟|分|秒钟|秒)\s*)+)(?:后(?:重置|恢复|重试|再试|可用)?)?/u;
  const zhMatch = text.match(zhRe);
  if (zhMatch?.[1] && /[天小时分秒]/u.test(zhMatch[1])) {
    const waitMs = sumChineseDurationTokens(zhMatch[1]);
    if (waitMs > 0) {
      const clamped = Math.min(MAX_QUOTA_COOLDOWN_MS, waitMs);
      return { cooldownUntilMs: nowMs + clamped, waitMs: clamped, rawWaitText: zhMatch[0].trim() };
    }
  }

  // 5. 纯复合英文时长兜底（如直接出现 `1h 20m`）
  const bareDurationMatch = text.match(
    /\b((?:\d+\s*(?:d|h|hr|hrs|m|min|mins)\s*){1,3}(?:\d+\s*(?:s|sec|secs))?)\b/i,
  );
  if (bareDurationMatch?.[1]) {
    const waitMs = sumEnglishDurationTokens(bareDurationMatch[1]);
    if (waitMs >= 60_000) {
      const clamped = Math.min(MAX_QUOTA_COOLDOWN_MS, waitMs);
      return {
        cooldownUntilMs: nowMs + clamped,
        waitMs: clamped,
        rawWaitText: bareDurationMatch[1].trim(),
      };
    }
  }

  // 6. `resets at HH:mm` / `reset at 2:30 PM` / `预计 14:30 恢复`
  const clockMatch = text.match(
    /(?:reset(?:s)?\s*at|available\s*at|预计)[：:\s]*(\d{1,2}):(\d{2})(?:\s*(AM|PM))?(?:\s*(UTC|GMT))?/i,
  );
  if (clockMatch?.[1] && clockMatch?.[2]) {
    let hour = Number(clockMatch[1]);
    const minute = Number(clockMatch[2]);
    const ampm = clockMatch[3]?.toUpperCase();
    const isUtc = Boolean(clockMatch[4]);
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      const target = new Date(nowMs);
      if (isUtc) {
        target.setUTCHours(hour, minute, 0, 0);
        if (target.getTime() <= nowMs) target.setUTCDate(target.getUTCDate() + 1);
      } else {
        target.setHours(hour, minute, 0, 0);
        if (target.getTime() <= nowMs) target.setDate(target.getDate() + 1);
      }
      const waitMs = Math.min(MAX_QUOTA_COOLDOWN_MS, target.getTime() - nowMs);
      if (waitMs > 0) {
        return {
          cooldownUntilMs: nowMs + waitMs,
          waitMs,
          rawWaitText: clockMatch[0].trim(),
        };
      }
    }
  }

  return undefined;
}

function sumEnglishDurationTokens(raw: string): number {
  let totalMs = 0;
  const re = /(\d+(?:\.\d+)?)\s*(days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)\b/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const val = Number(match[1]);
    if (!Number.isFinite(val) || val <= 0) continue;
    const unit = match[2]!.toLowerCase();
    if (unit.startsWith("d")) totalMs += val * 86_400_000;
    else if (unit.startsWith("h")) totalMs += val * 3_600_000;
    else if (unit.startsWith("m")) totalMs += val * 60_000;
    else totalMs += val * 1000;
  }
  return Math.round(totalMs);
}

function sumChineseDurationTokens(raw: string): number {
  let totalMs = 0;
  const re = /(\d+(?:\.\d+)?)\s*(天|小时|时|分钟|分|秒钟|秒)/gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const val = Number(match[1]);
    if (!Number.isFinite(val) || val <= 0) continue;
    const unit = match[2]!;
    if (unit === "天") totalMs += val * 86_400_000;
    else if (unit === "小时" || unit === "时") totalMs += val * 3_600_000;
    else if (unit === "分钟" || unit === "分") totalMs += val * 60_000;
    else totalMs += val * 1000;
  }
  return Math.round(totalMs);
}

/** 将 Antigravity 额度组名规范化为统一的冷却 `scopeKey` 与展示标签。 */
export function resolveAntigravityGroupScope(
  groupName: string,
): { scopeKey: string; scopeLabel: string } {
  const trimmed = groupName.trim();
  const lower = trimmed.toLowerCase();
  if (lower.includes("claude")) {
    return { scopeKey: "claude", scopeLabel: "Claude" };
  }
  if (lower.includes("gemini")) {
    return { scopeKey: "gemini", scopeLabel: "Gemini" };
  }
  return {
    scopeKey: lower || "*",
    scopeLabel: trimmed || "全部模型",
  };
}

const NON_REACHED_TYPES = new Set([
  "none",
  "notreached",
  "unreached",
  "ok",
  "available",
  "false",
  "null",
  "undefined",
  "normal",
  "healthy",
  "nolimit",
  "notlimited",
  "0",
]);

const WEEKLY_REACHED_TYPE_RE = /(?:secondary|weekly|week|7\s*d|seven[_\s-]?days?|long)/i;

/** 规范化 Codex `reachedType`：过滤 `none`、`not_reached`、`ok`、`available`、`false` 等非限流枚举值。 */
export function normalizeCodexReachedType(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const compact = trimmed.toLowerCase().replace(/[\s_-]+/g, "");
  if (NON_REACHED_TYPES.has(compact)) {
    return undefined;
  }
  return trimmed;
}

function parseCodexWindowResetMs(
  win: GatewayCodexRateLimitWindow | undefined,
  nowMs: number,
): number | undefined {
  if (!win || typeof win.resetsAt !== "number" || !Number.isFinite(win.resetsAt)) {
    return undefined;
  }
  const resetMs = win.resetsAt > 1e12 ? win.resetsAt : win.resetsAt * 1000;
  if (resetMs <= nowMs || resetMs - nowMs > MAX_QUOTA_COOLDOWN_MS) {
    return undefined;
  }
  return resetMs;
}

function isLongCodexRateLimitWindow(
  win: GatewayCodexRateLimitWindow,
  slot: "primary" | "secondary",
): boolean {
  if (typeof win.windowDurationMins === "number" && Number.isFinite(win.windowDurationMins) && win.windowDurationMins > 0) {
    return win.windowDurationMins > 1_440;
  }
  return slot === "secondary";
}

/**
 * 评估 Codex `rateLimits` 快照是否已耗尽或全部恢复余量：
 * - 严格逐窗口以自身 `usedPercent >= 100` 判定耗尽，取所有已耗尽窗口中最晚重置时间；
 * - 严禁因 limit 级 `reachedType`/`spendControlReached` 把未耗尽的周额（长时窗口）混入 5H 重置时间；
 * - 仅在存在有效限流标记且没有任何窗口 `>= 100%` 时做兜底：明确指向 weekly/secondary 取长时窗口，否则取短时窗口或最短有效未来重置时间。
 */
export function assessCodexRateLimitsSnapshot(
  rateLimits: readonly GatewayCodexRateLimit[] | undefined,
  nowMs: number,
): CodexSnapshotCooldownAssessment {
  if (!rateLimits || rateLimits.length === 0) {
    return { hasObservation: false, exhausted: false };
  }
  let hasWindow = false;
  let hasReachedSignal = false;
  let hasExhaustedWindow = false;
  let exhausted = false;
  let windowType: CodexWindowType | undefined;
  let weeklyObserved = false;
  let weeklyExhausted = false;
  let bestExhaustedResetMs: number | undefined;
  let reachedReason: string | undefined;

  const fallbackLimits: Array<{
    reachedType?: string;
    windows: Array<{ isLong: boolean; resetMs: number; type?: CodexWindowType }>;
  }> = [];

  for (const limit of rateLimits) {
    const reachedType = normalizeCodexReachedType(limit.reachedType);
    weeklyExhausted ||= Boolean(reachedType && WEEKLY_REACHED_TYPE_RE.test(reachedType));
    const limitReached = limit.spendControlReached === true || reachedType !== undefined;
    if (limitReached) {
      exhausted = true;
      hasReachedSignal = true;
      reachedReason ??= reachedType || "spend_control_reached";
    }

    const validFutureWindows: Array<{ isLong: boolean; resetMs: number; type?: CodexWindowType }> = [];
    for (const [slot, win] of [
      ["primary", limit.primary] as const,
      ["secondary", limit.secondary] as const,
    ]) {
      if (!win || typeof win.usedPercent !== "number" || !Number.isFinite(win.usedPercent)) continue;
      hasWindow = true;
      const isLong = isLongCodexRateLimitWindow(win, slot);
      // 旧快照缺周期时沿用主副窗口约定，其他显式周期不冒充 5h 或周额度。
      const minutes = win.windowDurationMins ?? (slot === "secondary" ? 10080 : 300);
      const type = minutes === 10080 ? "weekly" : minutes === 300 ? "5h" : undefined;
      if (type === "weekly") {
        weeklyObserved = true;
        weeklyExhausted ||= win.usedPercent >= 100;
      }
      const resetMs = parseCodexWindowResetMs(win, nowMs);
      if (resetMs !== undefined) {
        validFutureWindows.push({
          isLong, type,
          resetMs,
        });
      }
      if (win.usedPercent >= 100 && (!win.resetsAt || (win.resetsAt > 1e12 ? win.resetsAt : win.resetsAt * 1000) > nowMs)) {
        hasExhaustedWindow = true;
        exhausted = true;
        if (resetMs !== undefined && (bestExhaustedResetMs === undefined || resetMs > bestExhaustedResetMs || (resetMs === bestExhaustedResetMs && type === "weekly"))) {
          bestExhaustedResetMs = resetMs;
          windowType = type;
        }
      }
    }

    if (limitReached && validFutureWindows.length > 0) {
      fallbackLimits.push({ reachedType, windows: validFutureWindows });
    }
  }

  let resetMs = bestExhaustedResetMs;
  if (!hasExhaustedWindow && hasReachedSignal) {
    for (const item of fallbackLimits) {
      const preferLong = Boolean(item.reachedType && WEEKLY_REACHED_TYPE_RE.test(item.reachedType));
      const matched = item.windows.filter((w) => w.isLong === preferLong);
      let candidateMs: number | undefined;
      if (matched.length > 0) {
        for (const w of matched) {
          if (
            candidateMs === undefined
            || (preferLong ? w.resetMs > candidateMs : w.resetMs < candidateMs)
          ) {
            candidateMs = w.resetMs;
          }
        }
      } else {
        // 未匹配目标长短窗口时取最短有效未来时间，防止未超限周额锁死账号
        for (const w of item.windows) {
          if (candidateMs === undefined || w.resetMs < candidateMs) {
            candidateMs = w.resetMs;
          }
        }
      }
      if (candidateMs !== undefined && (resetMs === undefined || candidateMs > resetMs)) {
        resetMs = candidateMs;
        windowType = matched.find(w => w.resetMs === candidateMs)?.type;
      }
    }
  }

  const hasObservation = hasWindow || hasReachedSignal;
  return {
    hasObservation,
    ...(windowType ? { windowType } : {}),
    ...(weeklyObserved && !weeklyExhausted ? { weeklyRecovered: true } : {}),
    exhausted,
    ...(resetMs !== undefined ? { resetMs } : {}),
    ...(exhausted ? { reason: reachedReason ?? "usage_limit_reached" } : {}),
  };
}

/** 评估 Antigravity 额度快照各模型组耗尽状态（组内取最晚有效 `resetTime`）与全组恢复状态。 */
export function assessAntigravityQuotaSnapshot(
  cachedQuota: AntigravityQuotaSnapshot | undefined,
  nowMs: number,
): AntigravitySnapshotCooldownAssessment {
  if (!cachedQuota?.groups?.length) {
    return { hasObservation: false, scopes: [], allRecovered: false };
  }
  const byScope = new Map<
    string,
    { scopeLabel: string; observedBuckets: number; exhausted: boolean; bestResetMs?: number }
  >();
  for (const group of cachedQuota.groups) {
    const { scopeKey, scopeLabel } = resolveAntigravityGroupScope(group.name);
    let acc = byScope.get(scopeKey);
    if (!acc) {
      acc = { scopeLabel, observedBuckets: 0, exhausted: false };
      byScope.set(scopeKey, acc);
    }
    for (const bucket of group.buckets) {
      if (typeof bucket.remainingPercent !== "number" || !Number.isFinite(bucket.remainingPercent)) continue;
      acc.observedBuckets += 1;
      if (bucket.remainingPercent > 0 || (bucket.resetTime && Date.parse(bucket.resetTime) <= nowMs)) continue;
      acc.exhausted = true;
      if (!bucket.resetTime) continue;
      const resetMs = Date.parse(bucket.resetTime);
      if (Number.isFinite(resetMs) && resetMs > nowMs && resetMs - nowMs <= MAX_QUOTA_COOLDOWN_MS) {
        if (acc.bestResetMs === undefined || resetMs > acc.bestResetMs) {
          acc.bestResetMs = resetMs;
        }
      }
    }
  }

  const scopes: AntigravityScopeCooldownAssessment[] = [];
  for (const [scopeKey, acc] of byScope.entries()) {
    if (acc.observedBuckets === 0) continue;
    scopes.push({
      scopeKey,
      scopeLabel: acc.scopeLabel,
      exhausted: acc.exhausted,
      ...(acc.bestResetMs !== undefined ? { resetMs: acc.bestResetMs } : {}),
    });
  }
  const hasObservation = scopes.length > 0;
  return {
    hasObservation,
    scopes,
    allRecovered: hasObservation && scopes.every((s) => !s.exhausted),
  };
}

function pickAntigravityCachedResetMs(
  cachedQuota: AntigravityQuotaSnapshot | undefined,
  scopeKey: string,
  nowMs: number,
): number | undefined {
  const assessment = assessAntigravityQuotaSnapshot(cachedQuota, nowMs);
  if (!assessment.hasObservation) return undefined;
  const target = scopeKey.trim().toLowerCase() || "*";
  let bestMs: number | undefined;
  for (const scope of assessment.scopes) {
    if (target !== "*" && scope.scopeKey !== target && !scope.scopeKey.includes(target)) {
      continue;
    }
    if (scope.resetMs !== undefined && (bestMs === undefined || scope.resetMs > bestMs)) {
      bestMs = scope.resetMs;
    }
  }
  return bestMs;
}

// 先识别不可重试的终态，再按快照、明确额度和短暂故障分级。短冷是否生效由协调器锁内决定。
function classifyFailure(runtime: AccountFailoverRuntime, text: string, info: string | undefined,
  now: number, scope: { scopeKey: string; scopeLabel?: string; windowType?: CodexWindowType }, exhausted: boolean, reset?: number): ParsedQuotaWaitResult {
  const signal = [info, text].filter(Boolean).join("\n");
  if (NON_RETRIABLE_CONTEXT_RE.test(signal) || PERMANENT_RE.test(signal)) return { matched: false };
  const hard = HARD_QUOTA_EXHAUSTED_RE.test(signal) || !!info?.match(/^usage_?limit/i);
  const quota = hard || (runtime === "codex"
    ? CODEX_SIGNAL_RE.test(text) || CODEX_INFO_QUOTA_RE.test(info ?? "")
    : AGY_SIGNAL_RE.test(text));
  const wait = quota ? parseWaitDurationOrResetFromText(text, now) : undefined;
  const short = !hard && (wait ? wait.waitMs <= SHORT_TRANSIENT_LIMIT_MS
    : /\b429\b[^\n]{0,48}\b(?:[0-9]|1[0-5])\s*(?:s|sec|seconds?)\b/i.test(text));
  if (!exhausted && (!quota || short)) {
    if (!short && !TRANSIENT_FAILOVER_RE.test(signal)) return { matched: false };
    return { matched: true, runtime, ...scope, cooldownUntilMs: now + TRANSIENT_FAILOVER_COOLDOWN_MS,
      reason: "transient_failover", source: "upstream_error" };
  }
  return { matched: true, runtime, ...scope,
    cooldownUntilMs: reset ?? (short ? undefined : wait?.cooldownUntilMs) ?? now + DEFAULT_QUOTA_COOLDOWN_MS,
    ...(wait ? { rawWaitText: wait.rawWaitText } : {}),
    reason: exhausted ? "usage_limit_reached" : info ?? (hard ? runtime === "codex" ? "usage_limit_reached" : "RESOURCE_EXHAUSTED" : "rate_limit_exceeded"),
    source: reset || (exhausted && !quota) ? "rate_limit_snapshot" : "upstream_error" };
}

export function parseCodexQuotaWait(input: {
  errorText?: string | null;
  codexErrorInfo?: unknown;
  rateLimits?: readonly GatewayCodexRateLimit[];
  nowMs?: number;
}): ParsedQuotaWaitResult {
  const now = input.nowMs ?? Date.now();
  const snapshot = assessCodexRateLimitsSnapshot(input.rateLimits, now);
  return classifyFailure("codex", input.errorText?.trim() ?? "", normalizeCodexErrorInfo(input.codexErrorInfo),
    now, { scopeKey: "*", scopeLabel: "全部模型", ...(snapshot.windowType ? { windowType: snapshot.windowType } : {}) }, snapshot.exhausted, snapshot.resetMs);
}

export function parseAntigravityQuotaWait(input: {
  errorText?: string | null;
  model?: string | null;
  cachedQuota?: AntigravityQuotaSnapshot;
  nowMs?: number;
}): ParsedQuotaWaitResult {
  const now = input.nowMs ?? Date.now();
  const text = input.errorText?.trim() ?? "";
  const scope = resolveAntigravityScopeFromModel(input.model, input.cachedQuota, text);
  const scopes = assessAntigravityQuotaSnapshot(input.cachedQuota, now).scopes;
  const exhausted = scope.scopeKey === "*" ? scopes.length > 0 && scopes.every(s => s.exhausted)
    : scopes.some(s => s.scopeKey === scope.scopeKey && s.exhausted);
  return classifyFailure("antigravity", text, undefined, now, scope, exhausted,
    exhausted ? pickAntigravityCachedResetMs(input.cachedQuota, scope.scopeKey, now) : undefined);
}
