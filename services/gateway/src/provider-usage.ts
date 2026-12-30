import type {
  GatewayCodexAccountUsage,
} from "./codex-account-service.js";
import type { CodexOfficialAccountSlotMeta } from "./codex-official-account-service.js";
import {
  NewApiProviderUsageService,
  type GatewayProviderUsage,
  type NewApiProviderUsageServiceOptions,
} from "./newapi-provider-usage.js";
import type { StoredProviderConfig } from "./provider-config.js";
import {
  classifyQuotaProbeError,
  QUOTA_CACHE_FRESH_MS,
  QUOTA_CACHE_SWR_MS,
  QuotaProbeGuard,
  type QuotaCacheState,
  type QuotaProbeGuardOptions,
  type QuotaProbeTrigger,
} from "./quota-cache-policy.js";

const CODEX_SLOT_PROBE_CONCURRENCY = 2;
const CODEX_SLOT_PROBE_TIMEOUT_MS = 25_000;
const CODEX_QUOTA_ERROR = "读取额度失败，请确认授权或网络后重试。";

export type ProviderUsageUnsupportedReason =
  | "disabled"
  | "not_configured"
  | "not_available"
  | "query_unsupported";

export interface ProviderUsageRateLimitWindow {
  id: string;
  name?: string;
  period: "primary" | "secondary";
  usedPercent: number;
  windowDurationMins?: number;
  resetsAt?: number;
}

export interface ProviderUsageRateLimitsSnapshot extends QuotaCacheState {
  kind: "rate-limits";
  providerId: string;
  providerName: string;
  source: "codex-account" | "claude-account";
  accountId?: string;
  accountLabel?: string;
  isActive?: boolean;
  accountType?: string;
  email?: string;
  planType?: string;
  /** 仅来自 Codex 受管槽位 auth.json 的只读订阅到期时间（ISO-8601 UTC，与 windows[].resetsAt 严格分离）。 */
  subscriptionActiveUntil?: string;
  windows: ProviderUsageRateLimitWindow[];
  error?: string;
  resetCreditsAvailable?: number;
  fetchedAt: string;
}

export interface ProviderUsageBalanceSnapshot extends QuotaCacheState {
  kind: "balance";
  providerId: string;
  providerName: string;
  source: "newapi";
  scope: "provider_key";
  unit?: "USD" | "CNY" | "TOKENS" | "CUSTOM";
  unitSymbol?: string;
  unlimited?: boolean;
  limit?: number;
  used?: number;
  remaining?: number;
  expiresAt?: number;
  fetchedAt: string;
}

export interface ProviderUsageUnsupportedSnapshot {
  kind: "unsupported";
  providerId: string;
  providerName: string;
  reason: ProviderUsageUnsupportedReason;
  fetchedAt: string;
}

export type ProviderUsageSnapshot =
  | ProviderUsageRateLimitsSnapshot
  | ProviderUsageBalanceSnapshot
  | ProviderUsageUnsupportedSnapshot;

interface ProviderStore {
  getStoredSnapshot(id: string): StoredProviderConfig | undefined;
}

interface CodexAccountUsageReader {
  getSnapshot(forceRefresh?: boolean, trigger?: QuotaProbeTrigger): Promise<GatewayCodexAccountUsage>;
  getSnapshotForAccount?(
    providerId: string,
    accountId?: string,
    forceRefresh?: boolean,
    trigger?: QuotaProbeTrigger,
  ): Promise<GatewayCodexAccountUsage>;
  matchesCachedAccount?(providerId: string, accountId: string, email?: string): boolean;
  getCachedEmail?(providerId?: string, accountId?: string): string | undefined;
}

export interface CodexOfficialAccountUsageSource {
  getActiveAccountId(): string;
  listSlotsActiveFirst(): CodexOfficialAccountSlotMeta[];
  getSlotSubscriptionActiveUntil?(
    providerId: string,
    accountId?: string,
    accountType?: string,
  ): string | undefined;
  recordSlotAccountInfo?(
    accountId: string,
    info: { loggedIn: boolean; email?: string; planType?: string; accountType?: string },
  ): void;
}

export interface ProviderUsageServiceOptions
  extends NewApiProviderUsageServiceOptions {
  codexOfficialAccount?: CodexOfficialAccountUsageSource;
  disposeCodexAccountRuntime?: (providerId: string, accountId: string) => Promise<void>;
  codexSlotProbeTimeoutMs?: number;
  quotaProbeGuardOptions?: QuotaProbeGuardOptions;
}

interface SlotResult {
  generation: number;
  value: ProviderUsageSnapshot | null;
}

interface CacheEntry {
  generation: number;
  configKey: string;
  expiresAt: number;
  value: ProviderUsageSnapshot;
}

export class ProviderUsageNotFoundError extends Error {
  readonly code = "provider_not_found";

  constructor(readonly providerId: string) {
    super("provider_not_found");
    this.name = "ProviderUsageNotFoundError";
  }
}

export class ProviderUsageService {
  private readonly cache = new Map<string, CacheEntry>();
  // 只有通过单飞、配置和身份复核的真实写入才递增。采集时间可能相同或来自不同的时钟。
  private cacheGeneration = 0;
  private readonly codexCommitListeners = new Set<(key: string) => void>();
  private readonly refreshInFlight = new Map<
    string,
    { configKey: string; promise: Promise<ProviderUsageSnapshot> }
  >();
  private readonly probeGuard: QuotaProbeGuard;
  private readonly codexSlotProbeWaiters: Array<() => void> = [];
  private activeCodexSlotProbes = 0;
  private readonly newApiServices = new Map<
    string,
    NewApiProviderUsageService
  >();

  constructor(
    private readonly providers: ProviderStore,
    private readonly codexAccountUsage: CodexAccountUsageReader,
    private readonly options: ProviderUsageServiceOptions = {},
  ) {
    this.probeGuard = new QuotaProbeGuard(options.quotaProbeGuardOptions);
  }

  async getSnapshot(
    providerId: string,
    forceRefresh = false,
    trigger: QuotaProbeTrigger = forceRefresh ? "manual" : "auto",
    waitForRefresh = false,
  ): Promise<ProviderUsageSnapshot> {
    const provider = this.providers.getStoredSnapshot(providerId);
    if (!provider) {
      throw new ProviderUsageNotFoundError(providerId);
    }

    const activeAccountId = provider.type === "codex" && this.options.codexOfficialAccount
      ? this.options.codexOfficialAccount.getActiveAccountId()
      : undefined;
    return this.getSnapshotInternal(provider, forceRefresh, activeAccountId, undefined, undefined, trigger, waitForRefresh);
  }

  /**
   * 展开官方 Codex 全部已登录账号槽位并并发（上限 2，激活槽位优先）采集实时额度：
   * 闲置非激活槽位在查询完成后立即回收运行时进程与端口。
   */
  async getCodexAccountSnapshots(
    providerId: string,
    forceRefresh = false,
    trigger: QuotaProbeTrigger = forceRefresh ? "manual" : "auto",
  ): Promise<ProviderUsageSnapshot[]> {
    const batch = this.startCodexAccountSnapshots(providerId, forceRefresh, { trigger, waitForRefresh: false });
    await batch.done;
    return batch.read();
  }

  canRefreshCodexAccount(providerId: string, accountId: string): boolean {
    const provider = this.providers.getStoredSnapshot(providerId);
    return provider?.type === "codex" && provider.enabled
      && typeof this.codexAccountUsage.getSnapshotForAccount === "function"
      && this.options.codexOfficialAccount?.listSlotsActiveFirst()
        .some(slot => slot.id === accountId && slot.hasCredentials) === true;
  }

  codexRetryAfterMs(providerId: string, accountId: string): number | undefined {
    return this.probeGuard.shouldSuppress(
      codexSlotKey(providerId, accountId), "manual", this.options.now?.() ?? Date.now(),
    ).retryAfterMs;
  }

  /** 单号筛选先于排队，补拉只调用 read，不触发新的额度探测。 */
  startCodexAccountSnapshots(
    providerId: string,
    forceRefresh = false,
    options: {
      accountId?: string;
      changed?: () => void;
      trigger?: QuotaProbeTrigger;
      waitForRefresh?: boolean;
    } = {},
  ): { done: Promise<void>; read: () => ProviderUsageSnapshot[]; dispose?: () => void } {
    const { accountId, changed, trigger = forceRefresh ? "manual" : "auto", waitForRefresh = true } = options;
    if (accountId !== undefined && !this.canRefreshCodexAccount(providerId, accountId)) {
      throw new Error("quota_account_not_found");
    }
    const provider = this.providers.getStoredSnapshot(providerId);
    if (!provider) throw new ProviderUsageNotFoundError(providerId);
    const single = (slotId?: string) => {
      let snapshots: ProviderUsageSnapshot[] = [];
      const done = this.getSnapshotInternal(
        provider, forceRefresh, slotId, undefined, undefined, trigger, waitForRefresh,
      ).then(value => { snapshots = [value]; });
      return { done, read: () => snapshots };
    };
    const officialSource = this.options.codexOfficialAccount;
    if (!provider.enabled || provider.type !== "codex"
      || !officialSource || typeof this.codexAccountUsage.getSnapshotForAccount !== "function") {
      return single();
    }

    const activeAccountId = officialSource.getActiveAccountId();
    const allSlots = officialSource.listSlotsActiveFirst();
    const targetSlots = allSlots.filter(
      (slot) => accountId !== undefined
        ? slot.id === accountId && slot.hasCredentials
        : slot.id === activeAccountId || slot.hasCredentials === true,
    );
    if (targetSlots.length === 0) {
      if (accountId !== undefined) throw new Error("quota_account_not_found");
      return single(activeAccountId);
    }

    const results = new Map<string, SlotResult>();
    // 其他面板单独重试本批已完成的账号时，立即唤醒仍在等待慢账号的订阅者。
    const onCommit = (key: string) => {
      if (targetSlots.some(slot => results.has(slot.id) && key === codexSlotKey(provider.id, slot.id))) changed?.();
    };
    if (changed) this.codexCommitListeners.add(onCommit);
    const done = Promise.all(targetSlots.map(async (slot) => {
      const key = codexSlotKey(provider.id, slot.id);
      const cached = this.cache.get(key)?.value;
      if (!slot.hasCredentials
        || (slot.email && cached?.kind === "rate-limits" && cached.email && cached.email !== slot.email)) {
        this.cache.delete(key);
      }
      try {
        const value = await this.getSnapshotInternal(
          provider, forceRefresh, slot.id, slot.label, slot.id === activeAccountId, trigger, waitForRefresh,
        );
        results.set(slot.id, { generation: this.cacheGeneration, value });
      } catch (reason) {
        results.set(slot.id, { generation: this.cacheGeneration, value: null });
        console.warn(
          `[codex-quota] slot=${slot.id} active=${slot.id === officialSource.getActiveAccountId()} error=${summarizeQuotaProbeError(reason)}`,
        );
      }
      // 最后一个槽位由批次完成事件统一通知，避免额外的空补拉。
      if (results.size < targetSlots.length) changed?.();
    })).then(() => undefined);

    return {
      done,
      read: () => this.readCodexSlots(provider, officialSource, targetSlots, results),
      dispose: () => { this.codexCommitListeners.delete(onCommit); },
    };
  }

  private readCodexSlots(
    provider: StoredProviderConfig,
    officialSource: CodexOfficialAccountUsageSource,
    targetSlots: CodexOfficialAccountSlotMeta[],
    results: Map<string, SlotResult>,
  ): ProviderUsageSnapshot[] {
    // 汇总可能被慢槽位阻塞。返回前一次性复核槽位，避免先完成的账号在等待期间已被登出或删除。
    const currentSlots = new Map(officialSource.listSlotsActiveFirst().map((slot) => [slot.id, slot]));
    const activeId = officialSource.getActiveAccountId();
    const snapshots: ProviderUsageSnapshot[] = [];
    const now = this.options.now?.() ?? Date.now();
    for (const target of targetSlots) {
      const result = results.get(target.id);
      const slot = currentSlots.get(target.id);
      if (!slot?.hasCredentials || slot.createdAt !== target.createdAt) continue;
      const entry = this.cache.get(codexSlotKey(provider.id, slot.id));
      // 在途可显示历史缓存。已结束的槽位只接受结算后同一配置的新写入，
      // 禁止用失败前的旧缓存替换失败，也不能让旧批次覆盖单号重试结果。
      const sameConfig = entry && entry.configKey === providerConfigKey(provider, slot.id);
      const newer = result && sameConfig && entry.generation > result.generation;
      const snap = !result || newer ? entry?.value : result.value;
      if (result && sameConfig && snap && snap.kind !== "rate-limits") {
        snapshots.push(snap);
        continue;
      }
      const account = { accountId: slot.id, accountLabel: slot.label, isActive: slot.id === activeId };
      if (snap?.kind !== "rate-limits" || !sameConfig
        || now >= entry.expiresAt + QUOTA_CACHE_SWR_MS
        || !this.matchesAccount(snap, provider.id, slot.id) || (slot.email && snap.email && slot.email !== snap.email)) {
        // 不缓存失败占位，也不透传包含私有地址或凭据的 RPC 异常。
        snapshots.push({
          kind: "rate-limits",
          providerId: provider.id,
          providerName: provider.displayName,
          source: "codex-account",
          ...account,
          windows: [],
          ...(result === undefined ? { refreshing: true } : { error: CODEX_QUOTA_ERROR }),
          fetchedAt: new Date(now).toISOString(),
        });
      } else if (snap.accountType || snap.email || snap.planType || snap.windows.length) {
        snapshots.push(this.overlaySubscription(provider.id, slot.id, {
          ...snap,
          ...account,
          ...(result === undefined ? { stale: true, refreshing: true } : {}),
        }));
      }
    }
    return snapshots;
  }

  private async getSnapshotInternal(
    provider: StoredProviderConfig,
    forceRefresh: boolean,
    codexAccountId?: string,
    codexAccountLabel?: string,
    codexIsActive?: boolean,
    trigger: QuotaProbeTrigger = forceRefresh ? "manual" : "auto",
    waitForRefresh = false,
  ): Promise<ProviderUsageSnapshot> {
    const now = this.options.now?.() ?? Date.now();
    if (!provider.enabled) {
      return unsupportedSnapshot(provider, "disabled", new Date(now).toISOString());
    }
    if (provider.type === "openai-compatible") {
      if (!provider.baseUrl.trim() || !provider.apiKey?.trim()) {
        return unsupportedSnapshot(provider, "not_configured", new Date(now).toISOString());
      }
      return this.loadNewApiSnapshot(provider, forceRefresh, waitForRefresh);
    }
    if (provider.type !== "codex") {
      return unsupportedSnapshot(provider, "not_available", new Date(now).toISOString());
    }

    const cacheKey = codexAccountId ? codexSlotKey(provider.id, codexAccountId) : provider.id;
    const configKey = providerConfigKey(provider, codexAccountId);
    const entry = this.cache.get(cacheKey);
    const cached = entry?.configKey === configKey
      && this.matchesAccount(entry.value, provider.id, codexAccountId) ? entry : undefined;
    const cachedValue = cached?.value.kind === "rate-limits" && codexAccountId
      ? this.overlaySubscription(provider.id, codexAccountId, {
          ...cached.value,
          accountId: codexAccountId,
          ...(codexAccountLabel ? { accountLabel: codexAccountLabel } : {}),
          ...(codexIsActive !== undefined ? { isActive: codexIsActive } : {}),
        })
      : (cached?.value.kind === "rate-limits"
        ? this.overlaySubscription(provider.id, undefined, cached.value)
        : cached?.value);
    const inFlight = this.refreshInFlight.get(cacheKey);
    // 部分汇总独立控制首包期限，不能把新鲜旧值误作手动刷新已完成。
    if (waitForRefresh && inFlight?.configKey === configKey) return inFlight.promise;
    if (!forceRefresh && cached && cachedValue && cached.expiresAt > now) {
      return cachedValue;
    }

    if (inFlight?.configKey === configKey) {
      if (!waitForRefresh && !forceRefresh && cached && cachedValue?.kind === "rate-limits" && now < cached.expiresAt + QUOTA_CACHE_SWR_MS) {
        void inFlight.promise.catch(() => undefined);
        return { ...cachedValue, stale: true, refreshing: true };
      }
      return inFlight.promise;
    }

    const suppression = this.probeGuard.shouldSuppress(cacheKey, trigger, now);
    if (suppression.suppressed) {
      if (suppression.reason === "recent_success" && cached && cachedValue) {
        return cachedValue;
      }
      if (suppression.reason === "failure_backoff") {
        if (cached && cachedValue?.kind === "rate-limits"
          && cachedValue.windows.length > 0 && now < cached.expiresAt + QUOTA_CACHE_SWR_MS) {
          return { ...cachedValue, stale: true, error: CODEX_QUOTA_ERROR };
        }
        throw suppression.lastError instanceof Error
          ? suppression.lastError
          : new Error("codex_quota_probe_backoff");
      }
    }

    const refresh = this.refreshCodexSnapshot(
      provider,
      cacheKey,
      configKey,
      codexAccountId,
      codexAccountLabel,
      codexIsActive,
      trigger,
    );
    if (!waitForRefresh && !forceRefresh && cached && cachedValue?.kind === "rate-limits" && now < cached.expiresAt + QUOTA_CACHE_SWR_MS) {
      void refresh.catch(() => undefined);
      return { ...cachedValue, stale: true, refreshing: true };
    }
    return refresh;
  }

  private matchesAccount(value: ProviderUsageSnapshot, providerId: string, accountId?: string): boolean {
    return !accountId || value.kind !== "rate-limits"
      || this.codexAccountUsage.matchesCachedAccount?.(providerId, accountId, value.email) !== false;
  }

  private refreshCodexSnapshot(
    provider: Extract<StoredProviderConfig, { type: "codex" }>,
    cacheKey: string,
    configKey: string,
    codexAccountId?: string,
    codexAccountLabel?: string,
    codexIsActive?: boolean,
    trigger: QuotaProbeTrigger = "auto",
  ): Promise<ProviderUsageSnapshot> {
    const slotAtStart = codexAccountId
      ? this.options.codexOfficialAccount?.listSlotsActiveFirst().find(slot => slot.id === codexAccountId)
      : undefined;
    const hadCredentials = slotAtStart?.hasCredentials;
    const initialEmail = slotAtStart?.email;
    // 排队、探测或回收期间可能删号、登出或换号，在启动和写入前分别检查。
    const sameSlot = () => {
      if (!slotAtStart) return true;
      const current = this.options.codexOfficialAccount?.listSlotsActiveFirst().find(slot => slot.id === codexAccountId);
      return current && current.createdAt === slotAtStart.createdAt
        && (!hadCredentials || current.hasCredentials) && (!initialEmail || current.email === initialEmail);
    };
    const probe = async () => {
      if (!sameSlot()) throw new Error("codex_account_changed");
      try {
        return await this.loadCodexSnapshotWithTimeout(provider, codexAccountId, codexAccountLabel, codexIsActive, trigger);
      } finally {
        if (codexAccountId && codexAccountId !== this.options.codexOfficialAccount?.getActiveAccountId()) {
          await this.options.disposeCodexAccountRuntime?.(provider.id, codexAccountId).catch(() => undefined);
        }
      }
    };
    const refresh = (codexAccountId ? this.runCodexSlotProbe(probe) : probe()).then((value) => {
      if (this.refreshInFlight.get(cacheKey)?.promise !== refresh || !sameSlot()
        || !this.matchesAccount(value, provider.id, codexAccountId)) {
        throw new Error("codex_account_changed");
      }
      this.probeGuard.recordSuccess(cacheKey, this.options.now?.() ?? Date.now());
      this.remember(cacheKey, provider.id, configKey, value, codexAccountId);
      return value;
    }, (error: unknown) => {
      if (!sameSlot()) throw error;
      if (this.refreshInFlight.get(cacheKey)?.promise === refresh) {
        this.probeGuard.recordFailure(cacheKey, classifyQuotaProbeError(error), this.options.now?.() ?? Date.now(), error);
      }
      // 失败时重新读取缓存，避免复用请求发出后已登出、换号、过期或被替换的快照。
      const entry = this.cache.get(cacheKey);
      const current = this.providers.getStoredSnapshot(provider.id);
      if (!codexAccountId || this.refreshInFlight.get(cacheKey)?.promise !== refresh
        || !current || providerConfigKey(current, codexAccountId) !== configKey
        || entry?.configKey !== configKey || entry.value.kind !== "rate-limits"
        || entry.value.windows.length === 0 || !this.matchesAccount(entry.value, provider.id, codexAccountId)
        || (this.options.now?.() ?? Date.now()) >= entry.expiresAt + QUOTA_CACHE_SWR_MS) {
        throw error;
      }
      // 仅标记失败，不更新采集时间和过期时间，也不触发账号元数据写入。
      const activeId = this.options.codexOfficialAccount?.getActiveAccountId();
      console.warn(
        `[codex-quota] slot=${codexAccountId} active=${codexAccountId === activeId} error=${summarizeQuotaProbeError(error)}`,
      );
      entry.value = { ...entry.value, stale: true, error: CODEX_QUOTA_ERROR };
      entry.generation = ++this.cacheGeneration;
      for (const notify of this.codexCommitListeners) notify(cacheKey);
      return entry.value;
    }).finally(() => {
      if (this.refreshInFlight.get(cacheKey)?.promise === refresh) {
        this.refreshInFlight.delete(cacheKey);
      }
    });
    this.refreshInFlight.set(cacheKey, { configKey, promise: refresh });
    return refresh;
  }

  private async runCodexSlotProbe<T>(probe: () => Promise<T>): Promise<T> {
    // SWR 可立即返回，实际探测与回收仍共用受限并发名额（上限 2），避免同时冷启多路重型 CLI。
    if (this.activeCodexSlotProbes >= CODEX_SLOT_PROBE_CONCURRENCY) {
      await new Promise<void>((resolve) => this.codexSlotProbeWaiters.push(resolve));
    } else {
      this.activeCodexSlotProbes += 1;
    }
    try {
      return await probe();
    } finally {
      const next = this.codexSlotProbeWaiters.shift();
      if (next) next();
      else this.activeCodexSlotProbes -= 1;
    }
  }

  private async loadCodexSnapshotWithTimeout(
    provider: Extract<StoredProviderConfig, { type: "codex" }>,
    codexAccountId?: string,
    codexAccountLabel?: string,
    codexIsActive?: boolean,
    trigger: QuotaProbeTrigger = "auto",
  ): Promise<ProviderUsageSnapshot> {
    const timeoutMs = this.options.codexSlotProbeTimeoutMs ?? CODEX_SLOT_PROBE_TIMEOUT_MS;
    if (!codexAccountId || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return this.loadCodexSnapshot(provider, codexAccountId, codexAccountLabel, codexIsActive, trigger);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("codex_slot_probe_timeout")), timeoutMs);
    });
    try {
      return await Promise.race([
        this.loadCodexSnapshot(provider, codexAccountId, codexAccountLabel, codexIsActive, trigger),
        timeout,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async loadCodexSnapshot(
    provider: Extract<StoredProviderConfig, { type: "codex" }>,
    codexAccountId?: string,
    codexAccountLabel?: string,
    codexIsActive?: boolean,
    trigger: QuotaProbeTrigger = "auto",
  ): Promise<ProviderUsageSnapshot> {
    const useSlotReader = Boolean(codexAccountId)
      && typeof this.codexAccountUsage.getSnapshotForAccount === "function";
    // 外层缓存决定何时探测，避免把内层返回的陈旧快照续成新的 fresh 缓存。
    const usage = useSlotReader
      ? await this.codexAccountUsage.getSnapshotForAccount!(provider.id, codexAccountId, true, trigger)
      : await this.codexAccountUsage.getSnapshot(true, trigger);
    if (!usage.supported) {
      return unsupportedSnapshot(
        provider,
        "query_unsupported",
        usage.fetchedAt,
      );
    }

    const windows: ProviderUsageRateLimitWindow[] = [];
    for (const limit of usage.rateLimits) {
      if (limit.primary) {
        windows.push({
          id: limit.id,
          name: limit.name,
          period: "primary",
          ...limit.primary,
        });
      }
      if (limit.secondary) {
        windows.push({
          id: limit.id,
          name: limit.name,
          period: "secondary",
          ...limit.secondary,
        });
      }
    }

    const email = useSlotReader
      ? this.codexAccountUsage.getCachedEmail?.(provider.id, codexAccountId)
      : this.codexAccountUsage.getCachedEmail?.();
    const activeSlotLabel = codexAccountLabel
      ?? (codexAccountId
        ? this.options.codexOfficialAccount?.listSlotsActiveFirst().find((s) => s.id === codexAccountId)?.label
        : undefined);
    const activeFlag = codexIsActive
      ?? (codexAccountId && this.options.codexOfficialAccount
        ? codexAccountId === this.options.codexOfficialAccount.getActiveAccountId()
        : undefined);
    return this.overlaySubscription(provider.id, codexAccountId, {
      kind: "rate-limits",
      providerId: provider.id,
      providerName: provider.displayName,
      source: "codex-account",
      ...(codexAccountId ? { accountId: codexAccountId } : {}),
      ...(activeSlotLabel ? { accountLabel: activeSlotLabel } : {}),
      ...(activeFlag !== undefined ? { isActive: activeFlag } : {}),
      accountType: usage.accountType,
      ...(email ? { email } : {}),
      planType: usage.planType,
      windows,
      resetCreditsAvailable: usage.resetCreditsAvailable,
      fetchedAt: usage.fetchedAt,
    });
  }

  private overlaySubscription(
    providerId: string,
    codexAccountId: string | undefined,
    snapshot: ProviderUsageRateLimitsSnapshot,
  ): ProviderUsageRateLimitsSnapshot {
    if (!this.options.codexOfficialAccount?.getSlotSubscriptionActiveUntil) {
      return snapshot;
    }
    const targetAccountId = codexAccountId ?? this.options.codexOfficialAccount.getActiveAccountId();
    const until = snapshot.accountType && snapshot.accountType !== "chatgpt"
      ? undefined
      : this.options.codexOfficialAccount.getSlotSubscriptionActiveUntil(providerId, targetAccountId, snapshot.accountType);
    if (until) {
      return { ...snapshot, subscriptionActiveUntil: until };
    }
    if ("subscriptionActiveUntil" in snapshot) {
      const rest = { ...snapshot };
      delete rest.subscriptionActiveUntil;
      return rest;
    }
    return snapshot;
  }

  peekBalance(providerId: string): ProviderUsageSnapshot | undefined {
    const provider = this.providers.getStoredSnapshot(providerId);
    const usage = this.newApiServices.get(providerId)?.peekSnapshot();
    if (provider?.type === "openai-compatible" && usage) return normalizeBalanceSnapshot(provider, usage);
    return undefined;
  }

  private async loadNewApiSnapshot(
    provider: Extract<StoredProviderConfig, { type: "openai-compatible" }>,
    forceRefresh: boolean,
    waitForRefresh: boolean,
  ): Promise<ProviderUsageSnapshot> {
    let service = this.newApiServices.get(provider.id);
    if (!service) {
      service = new NewApiProviderUsageService(() => {
        const current = this.providers.getStoredSnapshot(provider.id);
        return current?.type === "openai-compatible" && current.enabled ? current : undefined;
      }, this.options);
      this.newApiServices.set(provider.id, service);
    }
    const usage = await service.getSnapshot(forceRefresh, waitForRefresh);
    return normalizeBalanceSnapshot(provider, usage);
  }

  clearCodexCache(providerId?: string, accountId?: string): void {
    if (!providerId) {
      this.cache.clear();
      this.refreshInFlight.clear();
      this.probeGuard.clear();
      return;
    }
    if (accountId) {
      const key = codexSlotKey(providerId, accountId);
      this.cache.delete(key);
      this.refreshInFlight.delete(key);
      this.probeGuard.clear(key);
      return;
    }
    for (const key of new Set([...this.cache.keys(), ...this.refreshInFlight.keys()])) {
      if (key === providerId || key.startsWith(`${providerId}\u0000`)) {
        this.cache.delete(key);
        this.refreshInFlight.delete(key);
      }
    }
    this.probeGuard.clear(providerId);
    this.probeGuard.clearByPrefix(`${providerId}\u0000`);
  }

  /** 仅清理未绑定槽位的缺省路由缓存，保留多账号各槽位隔离缓存（切号时避免重复冷启动）。 */
  clearDefaultCodexRouteCache(providerId?: string): void {
    if (!providerId) {
      for (const key of new Set([...this.cache.keys(), ...this.refreshInFlight.keys()])) {
        if (!key.includes("\u0000")) {
          this.cache.delete(key);
          this.refreshInFlight.delete(key);
          this.probeGuard.clear(key);
        }
      }
      return;
    }
    this.cache.delete(providerId);
    this.refreshInFlight.delete(providerId);
    this.probeGuard.clear(providerId);
  }

  private remember(
    cacheKey: string,
    providerId: string,
    configKey: string,
    value: ProviderUsageSnapshot,
    codexAccountId?: string,
  ): void {
    // 配置切换期间完成的旧请求只返回给原调用方，不能覆盖新配置缓存。
    const current = this.providers.getStoredSnapshot(providerId);
    if (!current || providerConfigKey(current, codexAccountId) !== configKey) {
      return;
    }
    if (codexAccountId && value.kind === "rate-limits") {
      this.options.codexOfficialAccount?.recordSlotAccountInfo?.(codexAccountId, {
        loggedIn: Boolean(value.email || value.accountType || value.planType || value.windows.length > 0),
        email: value.email,
        planType: value.planType,
        accountType: value.accountType,
      });
    }
    this.cache.set(cacheKey, {
      generation: ++this.cacheGeneration,
      configKey,
      expiresAt: (this.options.now?.() ?? Date.now()) + QUOTA_CACHE_FRESH_MS,
      value,
    });
    for (const notify of this.codexCommitListeners) notify(cacheKey);
  }
}

function codexSlotKey(providerId: string, accountId: string): string {
  return `${providerId}\u0000${accountId}`;
}

function normalizeBalanceSnapshot(
  provider: Extract<StoredProviderConfig, { type: "openai-compatible" }>,
  usage: GatewayProviderUsage,
): ProviderUsageSnapshot {
  if (!usage.supported) {
    return unsupportedSnapshot(
      provider,
      "query_unsupported",
      usage.fetchedAt,
    );
  }
  return {
    kind: "balance",
    providerId: provider.id,
    providerName: provider.displayName,
    source: "newapi",
    scope: "provider_key",
    unit: usage.unit,
    unitSymbol: usage.unitSymbol,
    unlimited: usage.unlimited,
    limit: usage.limit,
    used: usage.used,
    remaining: usage.remaining,
    expiresAt: usage.expiresAt,
    fetchedAt: usage.fetchedAt,
    ...(usage.stale ? { stale: true } : {}),
    ...(usage.refreshing ? { refreshing: true } : {}),
  };
}

function unsupportedSnapshot(
  provider: StoredProviderConfig,
  reason: ProviderUsageUnsupportedReason,
  fetchedAt: string,
): ProviderUsageUnsupportedSnapshot {
  return {
    kind: "unsupported",
    providerId: provider.id,
    providerName: provider.displayName,
    reason,
    fetchedAt,
  };
}

function providerConfigKey(provider: StoredProviderConfig, codexAccountId?: string): string {
  return JSON.stringify({
    id: provider.id,
    type: provider.type,
    enabled: provider.enabled,
    updatedAt: provider.updatedAt,
    baseUrl: provider.baseUrl,
    providerName: "providerName" in provider
      ? provider.providerName
      : undefined,
    hasApiKey: Boolean(provider.apiKey?.trim()),
    ...(codexAccountId ? { codexAccountId } : {}),
  });
}

function summarizeQuotaProbeError(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "number" && Number.isFinite(code)) {
      return `rpc_${code}`;
    }
    if (typeof code === "string" && /^[a-z0-9_:-]{1,48}$/i.test(code.trim())) {
      return code.trim();
    }
  }
  const message = error instanceof Error ? error.message.trim() : "";
  if (/^[a-z0-9_:-]{1,64}$/i.test(message)) {
    return message;
  }
  if (/\b401\b|unauthorized|unauthenticated/i.test(message)) return "auth_401";
  if (/expired|refresh[_ -]?token|token/i.test(message)) return "token_expired";
  if (/timeout|timed out|ETIMEDOUT/i.test(message)) return "timeout";
  if (/overloaded|capacity/i.test(message)) return "runtime_capacity";
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|network/i.test(message)) return "network_error";
  if (/rate.?limit|429/i.test(message)) return "rate_limited";
  if (error instanceof Error && /^[a-z0-9_]{1,48}$/i.test(error.name) && error.name !== "Error") {
    return error.name;
  }
  return "probe_failed";
}
