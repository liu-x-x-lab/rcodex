import {
  CodexAppServerRequestError,
  type CodexAccountRateLimitsResponse,
  type CodexAccountReadResponse,
  type CodexAccountUsageResponse,
} from "./codex-app-server-client.js";
import {
  classifyQuotaProbeError,
  QUOTA_CACHE_FRESH_MS,
  QUOTA_CACHE_SWR_MS,
  QuotaProbeGuard,
  type QuotaCacheState,
  type QuotaProbeGuardOptions,
  type QuotaProbeTrigger,
} from "./quota-cache-policy.js";

interface CodexAccountClient {
  onNotification(listener: (message: { method: string; params?: Record<string, unknown> }) => void): () => void;
  readAccount(options?: { providerConfigId?: string; codexAccountId?: string; refreshToken?: boolean }): Promise<CodexAccountReadResponse>;
  readAccountRateLimits(options?: { providerConfigId?: string; codexAccountId?: string }): Promise<CodexAccountRateLimitsResponse>;
  readAccountUsage(options?: { providerConfigId?: string; codexAccountId?: string }): Promise<CodexAccountUsageResponse>;
}

export interface GatewayCodexRateLimitWindow {
  usedPercent: number;
  windowDurationMins?: number;
  resetsAt?: number;
}

export interface GatewayCodexRateLimit {
  id: string;
  name?: string;
  planType?: string;
  primary?: GatewayCodexRateLimitWindow;
  secondary?: GatewayCodexRateLimitWindow;
  reachedType?: string;
  spendControlReached?: boolean;
}

export interface GatewayCodexAccountUsage extends QuotaCacheState {
  supported: boolean;
  accountType?: string;
  planType?: string;
  requiresOpenaiAuth: boolean;
  rateLimits: GatewayCodexRateLimit[];
  resetCreditsAvailable?: number;
  summary: {
    lifetimeTokens?: number;
    peakDailyTokens?: number;
    longestRunningTurnSec?: number;
    currentStreakDays?: number;
    longestStreakDays?: number;
  };
  dailyUsage: Array<{ startDate: string; tokens: number }>;
  fetchedAt: string;
}

interface CacheEntry {
  expiresAt: number;
  value: GatewayCodexAccountUsage;
}

export class CodexAccountService {
  private readonly caches = new Map<string, CacheEntry>();
  private readonly cachedEmails = new Map<string, string | undefined>();
  private readonly refreshInFlight = new Map<string, Promise<GatewayCodexAccountUsage>>();
  private readonly probeGuard: QuotaProbeGuard;
  private readonly unsubscribeNotification: () => void;

  constructor(
    private readonly client: CodexAccountClient,
    private readonly options: {
      now?: () => number;
      probeGuardOptions?: QuotaProbeGuardOptions;
      onSnapshotUpdated?: (event: {
        providerConfigId?: string;
        accountId: string;
        usage: GatewayCodexAccountUsage;
        nowMs: number;
      }) => void;
    } = {},
  ) {
    this.probeGuard = new QuotaProbeGuard(options.probeGuardOptions);
    this.unsubscribeNotification = client.onNotification((message) => {
      if (
        message.method === "account/rateLimits/updated"
        || message.method === "account/updated"
      ) {
        const providerId = typeof message.params?.providerConfigId === "string"
          ? message.params.providerConfigId
          : undefined;
        const accountId = typeof message.params?.codexAccountId === "string"
          ? message.params.codexAccountId
          : undefined;
        if (message.method === "account/updated") {
          // 冷启动加载/刷新凭据也会触发 account/updated；仅清理已完成缓存，
          // 严禁删除在途 refreshInFlight 与正在探测槽位的身份映射（由 loadSnapshot 核对真实邮箱变化）。
          if (!providerId) {
            this.caches.clear();
            for (const key of [...this.cachedEmails.keys()]) {
              if (!this.refreshInFlight.has(key)) {
                this.cachedEmails.delete(key);
              }
            }
            return;
          }
          const slotKey = slotCacheKey(providerId, accountId ?? "default");
          this.caches.delete(slotKey);
          this.caches.delete("");
          if (!this.refreshInFlight.has(slotKey)) {
            this.cachedEmails.delete(slotKey);
            this.probeGuard.clear(slotKey);
          }
          if (!this.refreshInFlight.has("")) {
            this.cachedEmails.delete("");
            this.probeGuard.clear("");
          }
          return;
        }
        if (!providerId) {
          this.caches.clear();
          return;
        }
        this.caches.delete(slotCacheKey(providerId, accountId ?? "default"));
        // 同时清理缺省路由键（未显式指定槽位时的旧调用方缓存）。
        this.caches.delete("");
      }
    });
  }

  /** 返回最近一次账号读取中缓存的邮箱（仅用于额度汇总展示，不写入 account-usage 快照）。 */
  getCachedEmail(providerId?: string, accountId?: string): string | undefined {
    const key = providerId ? slotCacheKey(providerId, accountId ?? "default") : "";
    return this.cachedEmails.get(key);
  }

  /** 无邮箱的有效账号也保留键，区别于账号变更通知已清理的槽位。 */
  matchesCachedAccount(providerId: string, accountId: string, email?: string): boolean {
    const key = slotCacheKey(providerId, accountId);
    return this.cachedEmails.has(key) && this.cachedEmails.get(key) === email;
  }

  /** 清理指定槽位缓存，登出或删号后确保不返回陈旧账号快照并立即解除冷却。 */
  clearCache(providerId?: string, accountId?: string): void {
    if (!providerId) {
      this.caches.clear();
      this.cachedEmails.clear();
      this.refreshInFlight.clear();
      this.probeGuard.clear();
      return;
    }
    this.clearCacheKey(slotCacheKey(providerId, accountId ?? "default"));
  }

  /** 切号时仅清理未绑定槽位的缺省路由缓存，保留各槽位按账号隔离的既有额度缓存与防重放冷却。 */
  clearDefaultRouteCache(): void {
    this.clearCacheKey("");
  }

  private clearCacheKey(cacheKey: string): void {
    this.caches.delete(cacheKey);
    this.cachedEmails.delete(cacheKey);
    this.refreshInFlight.delete(cacheKey);
    this.probeGuard.clear(cacheKey);
  }

  dispose(): void {
    this.unsubscribeNotification();
  }

  async getSnapshot(
    forceRefresh = false,
    trigger: QuotaProbeTrigger = forceRefresh ? "manual" : "auto",
  ): Promise<GatewayCodexAccountUsage> {
    return this.getSnapshotByKey("", undefined, undefined, forceRefresh, trigger);
  }

  async getSnapshotForAccount(
    providerId: string,
    accountId = "default",
    forceRefresh = false,
    trigger: QuotaProbeTrigger = forceRefresh ? "manual" : "auto",
  ): Promise<GatewayCodexAccountUsage> {
    const normalizedAccountId = accountId.trim() || "default";
    return this.getSnapshotByKey(
      slotCacheKey(providerId, normalizedAccountId),
      providerId,
      normalizedAccountId,
      forceRefresh,
      trigger,
    );
  }

  /** 零阻塞读取指定槽位内存缓存快照（不触发远端 RPC），供自动切号与冷却解析复用。 */
  getCachedSnapshotForAccount(
    providerId: string,
    accountId = "default",
  ): GatewayCodexAccountUsage | undefined {
    const normalizedAccountId = accountId.trim() || "default";
    return this.caches.get(slotCacheKey(providerId, normalizedAccountId))?.value;
  }

  private async getSnapshotByKey(
    cacheKey: string,
    providerConfigId: string | undefined,
    codexAccountId: string | undefined,
    forceRefresh: boolean,
    trigger: QuotaProbeTrigger,
  ): Promise<GatewayCodexAccountUsage> {
    const now = this.options.now?.() ?? Date.now();
    const cached = this.caches.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > now) {
      return cached.value;
    }
    const inFlight = this.refreshInFlight.get(cacheKey);
    if (inFlight) {
      if (!forceRefresh && cached?.value.supported && now < cached.expiresAt + QUOTA_CACHE_SWR_MS) {
        void inFlight.catch(() => undefined);
        return { ...cached.value, stale: true, refreshing: true };
      }
      return inFlight;
    }

    const suppression = this.probeGuard.shouldSuppress(cacheKey, trigger, now);
    if (suppression.suppressed) {
      if (suppression.reason === "recent_success" && cached) {
        return cached.value;
      }
      if (suppression.reason === "failure_backoff") {
        if (cached?.value.supported && now < cached.expiresAt + QUOTA_CACHE_SWR_MS) {
          return { ...cached.value, stale: true };
        }
        throw suppression.lastError instanceof Error
          ? suppression.lastError
          : new Error("codex_quota_probe_backoff");
      }
    }

    const refresh = this.refreshSnapshot(cacheKey, providerConfigId, codexAccountId, now);
    if (!forceRefresh && cached?.value.supported && now < cached.expiresAt + QUOTA_CACHE_SWR_MS) {
      void refresh.catch(() => undefined);
      return { ...cached.value, stale: true, refreshing: true };
    }
    return refresh;
  }

  private refreshSnapshot(
    cacheKey: string,
    providerConfigId: string | undefined,
    codexAccountId: string | undefined,
    now: number,
  ): Promise<GatewayCodexAccountUsage> {
    const refresh = this.loadSnapshot(providerConfigId, codexAccountId, now, (email, signedOut) => {
      // 先核对 account/read 身份。后续额度 RPC 即使超时，也不能回退到前一个登录账号。
      if (this.refreshInFlight.get(cacheKey) !== refresh) throw new Error("codex_account_changed");
      if (signedOut || this.cachedEmails.get(cacheKey) !== email) {
        this.caches.delete(cacheKey);
        this.cachedEmails.delete(cacheKey);
      }
    }).then(({ value, email }) => {
      if (this.refreshInFlight.get(cacheKey) !== refresh) throw new Error("codex_account_changed");
      const settledAt = this.options.now?.() ?? Date.now();
      this.probeGuard.recordSuccess(cacheKey, settledAt);
      this.caches.set(cacheKey, {
        expiresAt: settledAt + QUOTA_CACHE_FRESH_MS,
        value,
      });
      this.cachedEmails.set(cacheKey, email);
      this.options.onSnapshotUpdated?.({
        ...(providerConfigId ? { providerConfigId } : {}),
        accountId: codexAccountId ?? "default",
        usage: value,
        nowMs: settledAt,
      });
      return value;
    }, (error: unknown) => {
      if (this.refreshInFlight.get(cacheKey) === refresh) {
        const settledAt = this.options.now?.() ?? Date.now();
        this.probeGuard.recordFailure(cacheKey, classifyQuotaProbeError(error), settledAt, error);
      }
      throw error;
    }).finally(() => {
      if (this.refreshInFlight.get(cacheKey) === refresh) this.refreshInFlight.delete(cacheKey);
    });
    this.refreshInFlight.set(cacheKey, refresh);
    return refresh;
  }

  private async loadSnapshot(
    providerConfigId: string | undefined,
    codexAccountId: string | undefined,
    now: number,
    checkIdentity: (email: string | undefined, signedOut: boolean) => void,
  ): Promise<{ value: GatewayCodexAccountUsage; email?: string }> {
    const rpcOptions = providerConfigId
      ? { providerConfigId, ...(codexAccountId ? { codexAccountId } : {}) }
      : undefined;
    let account = rpcOptions
      ? await this.client.readAccount({ ...rpcOptions, refreshToken: false })
      : await this.client.readAccount();
    let refreshedToken = false;
    if (providerConfigId && account.account === null) {
      // 备用槽位长期未选中时 access_token 可能过期，首次读到 null 时尝试静默续期一次。
      refreshedToken = true;
      account = await this.client.readAccount({ ...rpcOptions, refreshToken: true });
    }
    const accountType = text(account.account?.type);
    const email = text(account.account?.email)?.slice(0, 256);
    const planType = text(account.account?.planType);
    checkIdentity(email, account.account === null);
    if (providerConfigId && account.account === null) {
      return {
        value: {
          supported: true, requiresOpenaiAuth: account.requiresOpenaiAuth === true,
          rateLimits: [], summary: {}, dailyUsage: [], fetchedAt: new Date(now).toISOString(),
        },
      };
    }
    let rateLimits: CodexAccountRateLimitsResponse = {};
    let usage: CodexAccountUsageResponse = {};
    let supported = true;

    try {
      rateLimits = await this.readRateLimitsWithTokenRefresh(rpcOptions, refreshedToken);
    } catch (error) {
      if (!isUnsupported(error)) throw error;
      supported = false;
    }

    if (supported) {
      try {
        usage = rpcOptions
          ? await this.client.readAccountUsage(rpcOptions)
          : await this.client.readAccountUsage();
      } catch {
        // account/usage/read 仅作为可选补充统计，超时或失败时降级为空以免连坐炸掉 rateLimits。
        usage = {};
      }
    }

    const value: GatewayCodexAccountUsage = {
      supported,
      accountType,
      planType,
      requiresOpenaiAuth: account.requiresOpenaiAuth === true,
      rateLimits: supported ? normalizeRateLimits(rateLimits) : [],
      resetCreditsAvailable: supported
        ? integer(asRecord(rateLimits.rateLimitResetCredits).availableCount)
        : undefined,
      summary: supported ? normalizeUsageSummary(usage.summary) : {},
      dailyUsage: supported ? normalizeDailyUsage(usage.dailyUsageBuckets) : [],
      fetchedAt: new Date(now).toISOString(),
    };
    return { value, email };
  }

  private async readRateLimitsWithTokenRefresh(
    rpcOptions: { providerConfigId: string; codexAccountId?: string } | undefined,
    alreadyRefreshed: boolean,
  ): Promise<CodexAccountRateLimitsResponse> {
    try {
      return rpcOptions
        ? await this.client.readAccountRateLimits(rpcOptions)
        : await this.client.readAccountRateLimits();
    } catch (error) {
      if (alreadyRefreshed || !isAuthOrTokenError(error)) {
        throw error;
      }
      // 最多自动触发一次 refreshToken=true 静默续期并重试 rateLimits，二次仍失败则原样上抛。
      await (rpcOptions
        ? this.client.readAccount({ ...rpcOptions, refreshToken: true })
        : this.client.readAccount({ refreshToken: true }));
      return rpcOptions
        ? await this.client.readAccountRateLimits(rpcOptions)
        : await this.client.readAccountRateLimits();
    }
  }
}

function slotCacheKey(providerId: string, accountId: string): string {
  return `${providerId}\u0000${accountId}`;
}

function normalizeRateLimits(
  response: CodexAccountRateLimitsResponse,
): GatewayCodexRateLimit[] {
  const byId = response.rateLimitsByLimitId;
  const entries: Array<[string, Record<string, unknown>]> =
    byId && Object.keys(byId).length > 0
      ? Object.entries(byId)
      : [[
          text(asRecord(response.rateLimits).limitId) ?? "codex",
          response.rateLimits ?? {},
        ]];
  return entries.map(([fallbackId, raw]) => {
    const record = asRecord(raw);
    return {
      id: text(record.limitId) ?? fallbackId,
      name: text(record.limitName),
      planType: text(record.planType),
      primary: normalizeWindow(record.primary),
      secondary: normalizeWindow(record.secondary),
      reachedType: text(record.rateLimitReachedType),
      spendControlReached:
        typeof record.spendControlReached === "boolean"
          ? record.spendControlReached
          : undefined,
    };
  });
}

function normalizeWindow(value: unknown): GatewayCodexRateLimitWindow | undefined {
  const record = asRecord(value);
  const usedPercent = integer(record.usedPercent);
  if (usedPercent === undefined) return undefined;
  return {
    usedPercent: Math.max(0, Math.min(100, usedPercent)),
    windowDurationMins: integer(record.windowDurationMins),
    resetsAt: integer(record.resetsAt),
  };
}

function normalizeUsageSummary(value: unknown): GatewayCodexAccountUsage["summary"] {
  const record = asRecord(value);
  return {
    lifetimeTokens: integer(record.lifetimeTokens),
    peakDailyTokens: integer(record.peakDailyTokens),
    longestRunningTurnSec: integer(record.longestRunningTurnSec),
    currentStreakDays: integer(record.currentStreakDays),
    longestStreakDays: integer(record.longestStreakDays),
  };
}

function normalizeDailyUsage(
  value: Array<Record<string, unknown>> | null | undefined,
): Array<{ startDate: string; tokens: number }> {
  return (value ?? []).slice(-366).flatMap((item) => {
    const startDate = text(item.startDate);
    const tokens = integer(item.tokens);
    return startDate && tokens !== undefined ? [{ startDate, tokens }] : [];
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function integer(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.trunc(value)
    : undefined;
}

function isUnsupported(error: unknown): boolean {
  if (error instanceof CodexAppServerRequestError && error.code === -32601) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /method not found|unknown method|not supported/i.test(message);
}

function isAuthOrTokenError(error: unknown): boolean {
  if (isUnsupported(error)) return false;
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /\b401\b|unauthorized|unauthenticated|expired|token/i.test(message);
}
