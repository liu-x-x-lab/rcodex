import { createHash } from "node:crypto";
import { QUOTA_CACHE_FRESH_MS, QUOTA_CACHE_SWR_MS, type QuotaCacheState } from "./quota-cache-policy.js";

const UNSUPPORTED_CACHE_TTL_MS = 300_000;
const REQUEST_TIMEOUT_MS = 3_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const LEGACY_UNLIMITED_LIMIT = 100_000_000;

type ProviderUsageUnit = "USD" | "CNY" | "TOKENS" | "CUSTOM";

export interface GatewayProviderUsage extends QuotaCacheState {
  supported: boolean;
  source?: "newapi";
  scope?: "provider_key";
  providerName?: string;
  unit?: ProviderUsageUnit;
  unitSymbol?: string;
  unlimited?: boolean;
  limit?: number;
  used?: number;
  remaining?: number;
  expiresAt?: number;
  fetchedAt: string;
}

interface NewApiProviderUsageInput {
  providerName: string;
  fetchedAt: string;
  tokenUsage?: unknown;
  billingSubscription?: unknown;
  billingUsage?: unknown;
  status?: unknown;
}

export interface NewApiProviderUsageConfig {
  providerName: string;
  displayName: string;
  baseUrl: string;
  apiKey?: string;
  updatedAt: string;
}

export interface NewApiProviderUsageServiceOptions {
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

interface CacheEntry {
  configKey: string;
  expiresAt: number;
  value: GatewayProviderUsage;
}

interface RequestResult {
  status: number;
  payload?: unknown;
}

export class NewApiProviderUsageService {
  private cache?: CacheEntry;
  private refreshInFlight?: {
    configKey: string;
    promise: Promise<GatewayProviderUsage>;
  };

  constructor(
    private readonly getProviderConfig: () => NewApiProviderUsageConfig | undefined,
    private readonly options: NewApiProviderUsageServiceOptions = {},
  ) {}

  /** 仅供部分汇总显示仍在有效期内的旧余额，不启动网络请求。 */
  peekSnapshot(): GatewayProviderUsage | undefined {
    const cached = this.cache;
    if (!cached?.value.supported || cached.configKey !== providerConfigKey(this.getProviderConfig())
      || (this.options.now?.() ?? Date.now()) >= cached.expiresAt + QUOTA_CACHE_SWR_MS) return undefined;
    return { ...cached.value, stale: true, refreshing: true };
  }

  async getSnapshot(forceRefresh = false, waitForRefresh = false): Promise<GatewayProviderUsage> {
    const now = this.options.now?.() ?? Date.now();
    const config = this.getProviderConfig();
    const configKey = providerConfigKey(config);
    const cached = this.cache?.configKey === configKey ? this.cache : undefined;
    if (!forceRefresh && cached && cached.expiresAt > now
      && !(waitForRefresh && this.refreshInFlight?.configKey === configKey)) {
      return cached.value;
    }

    let refresh = this.refreshInFlight?.configKey === configKey ? this.refreshInFlight.promise : undefined;
    if (!refresh) {
      const promise = this.loadSnapshot(config, configKey, now).finally(() => {
        if (this.refreshInFlight?.promise === promise) this.refreshInFlight = undefined;
      });
      this.refreshInFlight = { configKey, promise };
      refresh = promise;
    }
    if (!waitForRefresh && !forceRefresh && cached?.value.supported && now < cached.expiresAt + QUOTA_CACHE_SWR_MS) {
      void refresh.catch(() => undefined);
      return { ...cached.value, stale: true, refreshing: true };
    }
    return refresh;
  }

  private async loadSnapshot(
    config: NewApiProviderUsageConfig | undefined,
    configKey: string,
    now: number,
  ): Promise<GatewayProviderUsage> {
    const fetchedAt = new Date(now).toISOString();
    if (!config?.baseUrl.trim() || !config.apiKey?.trim()) {
      return this.remember(configKey, {
        supported: false,
        providerName: config?.displayName || config?.providerName,
        fetchedAt,
      });
    }

    let origin: string;
    try {
      origin = new URL(config.baseUrl).origin;
    } catch {
      return this.remember(configKey, {
        supported: false,
        providerName: config.displayName || config.providerName,
        fetchedAt,
      });
    }

    const headers = {
      Accept: "application/json",
      Authorization: `Bearer ${config.apiKey.trim()}`,
    };
    const [tokenUsage, status] = await Promise.all([
      this.requestJson(`${origin}/api/usage/token/`, headers),
      this.requestJson(`${origin}/api/status`, { Accept: "application/json" }),
    ]);

    let billingSubscription: RequestResult | undefined;
    let billingUsage: RequestResult | undefined;
    const tokenPayload = tokenUsage.status >= 200 && tokenUsage.status < 300
      ? tokenUsage.payload
      : undefined;
    const tokenData = asRecord(asRecord(tokenPayload).data);
    const tokenRecognized = asRecord(tokenPayload).code === true
      && tokenData.object === "token_usage";
    if (tokenRecognized && tokenData.unlimited_quota === true) {
      billingUsage = await this.requestJson(
        `${origin}/v1/dashboard/billing/usage`,
        headers,
      );
    } else if (
      !tokenRecognized
      && tokenUsage.status !== 401
      && tokenUsage.status !== 403
    ) {
      [billingSubscription, billingUsage] = await Promise.all([
        this.requestJson(
          `${origin}/v1/dashboard/billing/subscription`,
          headers,
        ),
        this.requestJson(`${origin}/v1/dashboard/billing/usage`, headers),
      ]);
    }

    const value = normalizeNewApiProviderUsage({
      providerName: config.displayName || config.providerName,
      fetchedAt,
      tokenUsage: tokenPayload,
      billingSubscription: successfulPayload(billingSubscription),
      billingUsage: successfulPayload(billingUsage),
      status: successfulPayload(status),
    });
    // 超时、限流和服务端故障并不代表此源长期不支持余额查询。
    const transientFailure = [tokenUsage, billingSubscription, billingUsage].some((result) => (
      result !== undefined && (result.status === 0 || result.status === 408 || result.status === 429
        || (result.status >= 500 && result.status !== 501))
    ));
    return this.remember(configKey, value, transientFailure);
  }

  private remember(
    configKey: string,
    value: GatewayProviderUsage,
    transientFailure = false,
  ): GatewayProviderUsage {
    // Provider 变更期间完成的旧请求不能覆盖新 Provider 已写入的缓存。
    if (providerConfigKey(this.getProviderConfig()) === configKey) {
      this.cache = {
        configKey,
        expiresAt: (this.options.now?.() ?? Date.now())
          + (value.supported || transientFailure ? QUOTA_CACHE_FRESH_MS : UNSUPPORTED_CACHE_TTL_MS),
        value,
      };
    }
    return value;
  }

  private async requestJson(
    url: string,
    headers: Record<string, string>,
  ): Promise<RequestResult> {
    const fetchImpl = this.options.fetch ?? fetch;
    try {
      const response = await fetchImpl(url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(
          this.options.timeoutMs ?? REQUEST_TIMEOUT_MS,
        ),
      });
      return {
        status: response.status,
        payload: await readLimitedJson(
          response,
          this.options.maxResponseBytes ?? MAX_RESPONSE_BYTES,
        ),
      };
    } catch {
      return { status: 0 };
    }
  }
}

export function normalizeNewApiProviderUsage(
  input: NewApiProviderUsageInput,
): GatewayProviderUsage {
  const tokenEnvelope = asRecord(input.tokenUsage);
  const tokenData = asRecord(tokenEnvelope.data);
  const statusData = asRecord(asRecord(input.status).data);
  const tokenRecognized = tokenEnvelope.code === true
    && tokenData.object === "token_usage";
  const billingSubscription = asRecord(input.billingSubscription);
  const billingUsage = asRecord(input.billingUsage);
  const billingRecognized = billingSubscription.object === "billing_subscription"
    || billingUsage.object === "list";

  if (!tokenRecognized && !billingRecognized) {
    return {
      supported: false,
      providerName: input.providerName,
      fetchedAt: input.fetchedAt,
    };
  }

  const unit = normalizeUnit(statusData.quota_display_type);
  const unitSymbol = unitSymbolFor(unit, statusData.custom_currency_symbol);
  const unlimited = tokenRecognized
    ? tokenData.unlimited_quota === true
    : isLegacyUnlimited(billingSubscription);
  const billingUsed = normalizeBillingUsage(billingUsage.total_usage);
  const rawUsed = finiteNumber(tokenData.total_used);
  const rawLimit = finiteNumber(tokenData.total_granted);
  const rawRemaining = finiteNumber(tokenData.total_available);
  const used = billingUsed ?? (
    rawUsed === undefined
      ? undefined
      : convertRawQuota(rawUsed, unit, statusData)
  );
  const limit = unlimited
    ? undefined
    : tokenRecognized && rawLimit !== undefined
      ? convertRawQuota(rawLimit, unit, statusData)
      : legacyLimit(billingSubscription);
  const remaining = unlimited
    ? undefined
    : tokenRecognized && rawRemaining !== undefined
      ? Math.max(0, convertRawQuota(rawRemaining, unit, statusData))
      : limit !== undefined && used !== undefined
        ? Math.max(0, limit - used)
        : undefined;
  const expiresAt = positiveInteger(
    tokenRecognized ? tokenData.expires_at : billingSubscription.access_until,
  );

  return compactNumbers({
    supported: true,
    source: "newapi",
    scope: "provider_key",
    providerName: input.providerName,
    unit,
    unitSymbol,
    unlimited,
    limit,
    used,
    remaining,
    expiresAt,
    fetchedAt: input.fetchedAt,
  });
}

async function readLimitedJson(
  response: Response,
  maxBytes: number,
): Promise<unknown> {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("json")) {
    return undefined;
  }
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel();
    return undefined;
  }
  if (!response.body) {
    return undefined;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(value);
    }
  } catch {
    return undefined;
  }

  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(buffer));
  } catch {
    return undefined;
  }
}

function providerConfigKey(
  config: NewApiProviderUsageConfig | undefined,
): string {
  if (!config) return "none";
  const apiKey = config.apiKey?.trim();
  return JSON.stringify({
    providerName: config.providerName,
    displayName: config.displayName,
    baseUrl: config.baseUrl,
    updatedAt: config.updatedAt,
    apiKeyFingerprint: apiKey ? createHash("sha256").update(apiKey).digest("hex") : undefined,
  });
}

function successfulPayload(
  result: RequestResult | undefined,
): unknown {
  return result && result.status >= 200 && result.status < 300
    ? result.payload
    : undefined;
}

function normalizeUnit(value: unknown): ProviderUsageUnit {
  switch (typeof value === "string" ? value.trim().toUpperCase() : "") {
    case "CNY":
      return "CNY";
    case "TOKENS":
      return "TOKENS";
    case "CUSTOM":
      return "CUSTOM";
    default:
      return "USD";
  }
}

function unitSymbolFor(
  unit: ProviderUsageUnit,
  customSymbol: unknown,
): string {
  if (unit === "CNY") return "¥";
  if (unit === "TOKENS") return "Token";
  if (unit === "CUSTOM") {
    return typeof customSymbol === "string" && customSymbol.trim()
      ? customSymbol.trim().slice(0, 8)
      : "额度";
  }
  return "$";
}

function convertRawQuota(
  value: number,
  unit: ProviderUsageUnit,
  status: Record<string, unknown>,
): number {
  if (unit === "TOKENS") return value;
  const quotaPerUnit = positiveNumber(status.quota_per_unit) ?? 500_000;
  const base = value / quotaPerUnit;
  if (unit === "CNY") {
    return base * (positiveNumber(status.usd_exchange_rate) ?? 1);
  }
  if (unit === "CUSTOM") {
    return base * (positiveNumber(status.custom_currency_exchange_rate) ?? 1);
  }
  return base;
}

function normalizeBillingUsage(value: unknown): number | undefined {
  const totalUsage = finiteNumber(value);
  return totalUsage === undefined ? undefined : totalUsage / 100;
}

function legacyLimit(subscription: Record<string, unknown>): number | undefined {
  for (const key of ["hard_limit_usd", "system_hard_limit_usd", "soft_limit_usd"]) {
    const value = finiteNumber(subscription[key]);
    if (value !== undefined) return value;
  }
  return undefined;
}

function isLegacyUnlimited(subscription: Record<string, unknown>): boolean {
  const limit = legacyLimit(subscription);
  return limit !== undefined && limit >= LEGACY_UNLIMITED_LIMIT;
}

function compactNumbers(value: GatewayProviderUsage): GatewayProviderUsage {
  return {
    ...value,
    limit: roundNumber(value.limit),
    used: roundNumber(value.used),
    remaining: roundNumber(value.remaining),
  };
}

function roundNumber(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Number(value.toFixed(8));
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function positiveNumber(value: unknown): number | undefined {
  const parsed = finiteNumber(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

function positiveInteger(value: unknown): number | undefined {
  const parsed = finiteNumber(value);
  return parsed !== undefined && parsed > 0 ? Math.trunc(parsed) : undefined;
}
