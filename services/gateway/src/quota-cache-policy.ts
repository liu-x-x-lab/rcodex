export const QUOTA_CACHE_FRESH_MS = 60_000;
export const QUOTA_CACHE_SWR_MS = 600_000;

export const QUOTA_FORCE_REFRESH_MIN_INTERVAL_MS = 20_000;
export const QUOTA_FAILURE_MANUAL_COOLDOWN_MS = 10_000;
export const QUOTA_FAILURE_AUTO_TRANSIENT_BACKOFF_MS = 30_000;
export const QUOTA_FAILURE_AUTO_STRICT_BACKOFF_MS = 60_000;
export const MAX_QUOTA_PROBE_GUARD_ENTRIES = 256;

export interface QuotaCacheState {
  stale?: boolean;
  refreshing?: boolean;
}

export type QuotaProbeTrigger = "manual" | "auto";
export type QuotaProbeErrorKind = "transient" | "auth_or_rate_limit";
export type QuotaProbeSuppressReason = "recent_success" | "failure_backoff";

export interface QuotaProbeGuardOptions {
  successCooldownMs?: number;
  failureManualCooldownMs?: number;
  failureAutoTransientBackoffMs?: number;
  failureAutoStrictBackoffMs?: number;
  maxEntries?: number;
}

export interface QuotaProbeSuppressResult {
  suppressed: boolean;
  reason?: QuotaProbeSuppressReason;
  retryAfterMs?: number;
  lastErrorKind?: QuotaProbeErrorKind;
  lastError?: unknown;
}

interface QuotaProbeGuardEntry {
  lastSuccessAt?: number;
  lastFailureAt?: number;
  lastFailureKind?: QuotaProbeErrorKind;
  lastError?: unknown;
}

const STRICT_QUOTA_ERROR_RE = /\b(?:401|403|429)\b|auth_required|unauthorized|unauthenticated|rate[_ -]?limit|too many requests|token[_ -]?expired|expired/i;

/** 将探测异常归类为严格限流/鉴权失败（60s 退避）或普通瞬时失败（30s 退避）。 */
export function classifyQuotaProbeError(error: unknown): QuotaProbeErrorKind {
  if (error && typeof error === "object") {
    const record = error as { kind?: unknown; status?: unknown; code?: unknown };
    if (record.kind === "auth_required" || record.status === "auth_required") {
      return "auth_or_rate_limit";
    }
    if (
      record.status === 401
      || record.status === 403
      || record.status === 429
      || record.code === 401
      || record.code === 403
      || record.code === 429
    ) {
      return "auth_or_rate_limit";
    }
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return STRICT_QUOTA_ERROR_RE.test(message) ? "auth_or_rate_limit" : "transient";
}

/**
 * 统一额度探测防重放与分级退避守卫（有界 Map 上限 256，防止长期运行内存泄漏）：
 * - 成功强刷冷却：20s 内幂等复用有效快照，防连点风暴；
 * - 失败分级退避：manual 10s，auto 临时错 30s / 鉴权与 429 限流 60s。
 */
export class QuotaProbeGuard {
  private readonly entries = new Map<string, QuotaProbeGuardEntry>();
  private readonly successCooldownMs: number;
  private readonly failureManualCooldownMs: number;
  private readonly failureAutoTransientBackoffMs: number;
  private readonly failureAutoStrictBackoffMs: number;
  private readonly maxEntries: number;

  constructor(options: QuotaProbeGuardOptions = {}) {
    this.successCooldownMs = options.successCooldownMs ?? QUOTA_FORCE_REFRESH_MIN_INTERVAL_MS;
    this.failureManualCooldownMs = options.failureManualCooldownMs ?? QUOTA_FAILURE_MANUAL_COOLDOWN_MS;
    this.failureAutoTransientBackoffMs = options.failureAutoTransientBackoffMs ?? QUOTA_FAILURE_AUTO_TRANSIENT_BACKOFF_MS;
    this.failureAutoStrictBackoffMs = options.failureAutoStrictBackoffMs ?? QUOTA_FAILURE_AUTO_STRICT_BACKOFF_MS;
    this.maxEntries = Math.max(1, options.maxEntries ?? MAX_QUOTA_PROBE_GUARD_ENTRIES);
  }

  shouldSuppress(key: string, trigger: QuotaProbeTrigger, now: number): QuotaProbeSuppressResult {
    const entry = this.entries.get(key);
    if (!entry) return { suppressed: false };

    if (entry.lastSuccessAt !== undefined) {
      const elapsed = now - entry.lastSuccessAt;
      if (elapsed >= 0 && elapsed < this.successCooldownMs) {
        return {
          suppressed: true,
          reason: "recent_success",
          retryAfterMs: this.successCooldownMs - elapsed,
        };
      }
    }

    if (entry.lastFailureAt !== undefined) {
      const kind = entry.lastFailureKind ?? "transient";
      const cooldownMs = trigger === "manual"
        ? this.failureManualCooldownMs
        : kind === "auth_or_rate_limit"
          ? this.failureAutoStrictBackoffMs
          : this.failureAutoTransientBackoffMs;
      const elapsed = now - entry.lastFailureAt;
      if (elapsed >= 0 && elapsed < cooldownMs) {
        return {
          suppressed: true,
          reason: "failure_backoff",
          retryAfterMs: cooldownMs - elapsed,
          lastErrorKind: kind,
          lastError: entry.lastError,
        };
      }
    }

    return { suppressed: false };
  }

  recordSuccess(key: string, now: number): void {
    this.setEntry(key, { lastSuccessAt: now });
  }

  recordFailure(key: string, kind: QuotaProbeErrorKind, now: number, lastError?: unknown): void {
    this.setEntry(key, {
      lastFailureAt: now,
      lastFailureKind: kind,
      ...(lastError !== undefined ? { lastError } : {}),
    });
  }

  clear(key?: string): void {
    if (key === undefined) {
      this.entries.clear();
      return;
    }
    this.entries.delete(key);
  }

  clearByPrefix(prefix: string): void {
    for (const key of [...this.entries.keys()]) {
      if (key === prefix || key.startsWith(prefix)) {
        this.entries.delete(key);
      }
    }
  }

  get size(): number {
    return this.entries.size;
  }

  private setEntry(key: string, entry: QuotaProbeGuardEntry): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }
}
