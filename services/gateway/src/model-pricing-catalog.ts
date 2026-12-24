import { randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

export const MODELS_DEV_API_URL = "https://models.dev/api.json";
const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FAILURE_RETRY_COOLDOWN_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_LOOKUP_CACHE_SIZE = 512;

/**
 * 优先采用一手官方 Provider 的模型定价，避免被第三方转售渠道的溢价覆盖。
 */
const PREFERRED_PROVIDERS = [
  "openai",
  "anthropic",
  "google",
  "deepseek",
  "xai",
  "alibaba",
  "zhipu",
  "moonshotai",
  "minimax",
  "mistral",
  "cohere",
  "openrouter",
] as const;

export interface ModelPricingEntry {
  canonicalId: string;
  providerId: string;
  modelId: string;
  name?: string;
  /** 美元 / 1M 未命中输入 Token */
  input: number;
  /** 美元 / 1M 输出 Token */
  output: number;
  /** 美元 / 1M 缓存命中读取 Token */
  cacheRead?: number;
  /** 美元 / 1M 缓存写入 Token */
  cacheWrite?: number;
  /** 美元 / 1M 思考输出 Token（若单独计价） */
  reasoning?: number;
  contextWindow?: number;
}

export interface ModelPricingCatalogSnapshot {
  version: 1;
  source: "models.dev" | "fallback";
  fetchedAt?: string;
  modelCount: number;
  entries: Record<string, ModelPricingEntry>;
}

export interface TokenCostInput {
  rawTokens: number;
  effectiveTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

export interface TokenCostResult {
  costUsd: number;
  cacheSavedUsd: number;
  matched: boolean;
  pricing?: ModelPricingEntry;
}

/** 断网或首次尚未拉取成功时的轻量静态保底价格（美元 / 1M Token）。 */
const STATIC_FALLBACK_ENTRIES: Record<string, ModelPricingEntry> = {
  "gpt-5": { canonicalId: "openai:gpt-5", providerId: "openai", modelId: "gpt-5", input: 1.25, output: 10, cacheRead: 0.125 },
  "gpt-5.4": { canonicalId: "openai:gpt-5.4", providerId: "openai", modelId: "gpt-5.4", input: 2.5, output: 15, cacheRead: 0.25 },
  "gpt-5.5": { canonicalId: "openai:gpt-5.5", providerId: "openai", modelId: "gpt-5.5", input: 5, output: 30, cacheRead: 0.5 },
  "gpt-5.6": { canonicalId: "openai:gpt-5.6", providerId: "openai", modelId: "gpt-5.6", input: 5, output: 30, cacheRead: 0.5 },
  "gpt-5.6-sol": { canonicalId: "openai:gpt-5.6-sol", providerId: "openai", modelId: "gpt-5.6-sol", input: 5, output: 30, cacheRead: 0.5 },
  "gpt-6-astra": { canonicalId: "openai:gpt-6-astra", providerId: "openai", modelId: "gpt-6-astra", input: 10, output: 50, cacheRead: 1 },
  "gpt-6.1-sol": { canonicalId: "openai:gpt-6.1-sol", providerId: "openai", modelId: "gpt-6.1-sol", input: 2, output: 10, cacheRead: 0.1 },
  "gpt-6.2-sol": { canonicalId: "openai:gpt-6.2-sol", providerId: "openai", modelId: "gpt-6.2-sol", input: 2, output: 10, cacheRead: 0.1 },
  "gpt-6.2-astra": { canonicalId: "openai:gpt-6.2-astra", providerId: "openai", modelId: "gpt-6.2-astra", input: 8, output: 40, cacheRead: 0.4 },
  "gpt-6.3-astra": { canonicalId: "openai:gpt-6.3-astra", providerId: "openai", modelId: "gpt-6.3-astra", input: 8, output: 40, cacheRead: 0.4 },
  "claude-sonnet-4-6": { canonicalId: "anthropic:claude-sonnet-4-6", providerId: "anthropic", modelId: "claude-sonnet-4-6", input: 3, output: 15, cacheRead: 0.3 },
  "claude-opus-4-6": { canonicalId: "anthropic:claude-opus-4-6", providerId: "anthropic", modelId: "claude-opus-4-6", input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-7": { canonicalId: "anthropic:claude-opus-4-7", providerId: "anthropic", modelId: "claude-opus-4-7", input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5-5": { canonicalId: "anthropic:claude-sonnet-5-5", providerId: "anthropic", modelId: "claude-sonnet-5-5", input: 2, output: 10, cacheRead: 0.1 },
  "claude-opus-5-5": { canonicalId: "anthropic:claude-opus-5-5", providerId: "anthropic", modelId: "claude-opus-5-5", input: 4, output: 20, cacheRead: 0.2 },
  "gemini-4-hydrogen": { canonicalId: "google:gemini-4-hydrogen", providerId: "google", modelId: "gemini-4-hydrogen", input: 1.5, output: 7.5, cacheRead: 0.075 },
  "gemini-4-neon": { canonicalId: "google:gemini-4-neon", providerId: "google", modelId: "gemini-4-neon", input: 3, output: 15, cacheRead: 0.15 },
  "deepseek-v4-flash": { canonicalId: "deepseek:deepseek-v4-flash", providerId: "deepseek", modelId: "deepseek-v4-flash", input: 0.15, output: 0.6, cacheRead: 0.003 },
  "deepseek-v4-pro": { canonicalId: "deepseek:deepseek-v4-pro", providerId: "deepseek", modelId: "deepseek-v4-pro", input: 0.66, output: 1.98, cacheRead: 0.022 },
};

function finiteNonNegative(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function normalizeModelLookupKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-");
}

function stripReasoningOrTierSuffix(key: string): string {
  const suffixes = [
    "-tiered-high",
    "-tiered-medium",
    "-tiered-low",
    "-xhigh",
    "-high",
    "-medium",
    "-low",
    "-minimal",
    "-thinking",
    "-max",
  ];
  let current = key;
  for (const suffix of suffixes) {
    if (current.endsWith(suffix) && current.length > suffix.length + 2) {
      current = current.slice(0, -suffix.length);
    }
  }
  return current;
}

/**
 * 裁剪并解析 https://models.dev/api.json，仅保留计费与上下文窗口必需字段，
 * 将 6MB+ 原始目录压缩为约 150~250KB 的本地持久化缓存。
 */
export function parseModelsDevApiPayload(
  rawPayload: unknown,
  fetchedAt = new Date().toISOString(),
): ModelPricingCatalogSnapshot {
  if (!rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload)) {
    throw new Error("models.dev 返回格式异常");
  }

  const root = rawPayload as Record<string, unknown>;
  const providerOrder: string[] = [];
  const seenProviders = new Set<string>();
  for (const pid of PREFERRED_PROVIDERS) {
    if (Object.prototype.hasOwnProperty.call(root, pid)) {
      providerOrder.push(pid);
      seenProviders.add(pid);
    }
  }
  for (const pid of Object.keys(root)) {
    if (!seenProviders.has(pid)) {
      providerOrder.push(pid);
    }
  }

  const entries: Record<string, ModelPricingEntry> = {};
  const uniqueCanonicals = new Set<string>();

  for (const providerId of providerOrder) {
    const providerObj = root[providerId];
    if (!providerObj || typeof providerObj !== "object" || Array.isArray(providerObj)) continue;
    const modelsObj = (providerObj as { models?: unknown }).models;
    if (!modelsObj || typeof modelsObj !== "object" || Array.isArray(modelsObj)) continue;

    for (const [modelId, modelRaw] of Object.entries(modelsObj as Record<string, unknown>)) {
      if (!modelRaw || typeof modelRaw !== "object" || Array.isArray(modelRaw)) continue;
      const model = modelRaw as {
        name?: unknown;
        cost?: Record<string, unknown>;
        limit?: Record<string, unknown>;
      };
      const cost = model.cost;
      if (!cost || typeof cost !== "object") continue;
      const input = finiteNonNegative(cost.input);
      const output = finiteNonNegative(cost.output);
      if (input === undefined || output === undefined) continue;

      const cacheRead = finiteNonNegative(cost.cache_read);
      const cacheWrite = finiteNonNegative(cost.cache_write);
      const reasoning = finiteNonNegative(cost.reasoning);
      const contextWindow = finiteNonNegative(model.limit?.context);
      const name = typeof model.name === "string" && model.name.trim() ? model.name.trim() : undefined;

      const entry: ModelPricingEntry = {
        canonicalId: `${providerId}:${modelId}`,
        providerId,
        modelId,
        ...(name ? { name } : {}),
        input,
        output,
        ...(cacheRead !== undefined ? { cacheRead } : {}),
        ...(cacheWrite !== undefined ? { cacheWrite } : {}),
        ...(reasoning !== undefined ? { reasoning } : {}),
        ...(contextWindow !== undefined ? { contextWindow } : {}),
      };

      const candidateKeys = new Set<string>();
      const normId = normalizeModelLookupKey(modelId);
      if (normId) candidateKeys.add(normId);
      if (normId.includes("/")) {
        const shortId = normId.slice(normId.indexOf("/") + 1);
        if (shortId) candidateKeys.add(shortId);
      }
      if (name) {
        const normName = normalizeModelLookupKey(name);
        if (normName && normName.length >= 3) candidateKeys.add(normName);
      }

      let storedAny = false;
      for (const key of candidateKeys) {
        if (!entries[key]) {
          entries[key] = entry;
          storedAny = true;
        }
      }
      if (storedAny) {
        uniqueCanonicals.add(entry.canonicalId);
      }
    }
  }

  if (uniqueCanonicals.size === 0) {
    throw new Error("models.dev 未解析出有效模型价格");
  }

  return {
    version: 1,
    source: "models.dev",
    fetchedAt,
    modelCount: uniqueCanonicals.size,
    entries,
  };
}

export function createFallbackPricingCatalog(): ModelPricingCatalogSnapshot {
  return {
    version: 1,
    source: "fallback",
    modelCount: Object.keys(STATIC_FALLBACK_ENTRIES).length,
    entries: { ...STATIC_FALLBACK_ENTRIES },
  };
}

/**
 * 构建带查找缓存的轻量价格查询器，兼容空格名（Gemini 4 Neon）、
 * 点/连字符版本号（deepseek-v4-1-flash-1017 ↔ deepseek-v4.1-flash-1017）与后缀档位。
 */
export function createModelPricingLookup(
  catalog: ModelPricingCatalogSnapshot,
): (modelName: string | undefined) => ModelPricingEntry | undefined {
  const cache = new Map<string, ModelPricingEntry | undefined>();
  const entries = catalog.entries;
  const allKeys = Object.keys(entries);

  return (modelName: string | undefined): ModelPricingEntry | undefined => {
    if (!modelName) return undefined;
    const rawTrimmed = modelName.trim();
    if (!rawTrimmed || rawTrimmed === "unknown" || rawTrimmed === "未记录模型") {
      return undefined;
    }
    if (cache.has(rawTrimmed)) {
      return cache.get(rawTrimmed);
    }

    const resolve = (): ModelPricingEntry | undefined => {
      const normalized = normalizeModelLookupKey(rawTrimmed);
      if (!normalized) return undefined;

      const baseCandidates = new Set<string>([normalized]);
      if (normalized.includes("/")) {
        baseCandidates.add(normalized.slice(normalized.indexOf("/") + 1));
      }
      for (const c of [...baseCandidates]) {
        const stripped = stripReasoningOrTierSuffix(c);
        baseCandidates.add(stripped);
        // 兼容版本号中连字符与小数点互换（例如 v4-1 <-> v4.1、4-6 <-> 4.6）
        baseCandidates.add(stripped.replace(/(\d)-(\d)/g, "$1.$2"));
        baseCandidates.add(stripped.replace(/(\d)\.(\d)/g, "$1-$2"));
        // 去除日期或快照尾号（例如 -20250514、-2026-04-01、-1017）
        const noDate = stripped
          .replace(/-\d{4}-\d{2}-\d{2}$/, "")
          .replace(/-\d{8}$/, "")
          .replace(/-\d{4}$/, "");
        if (noDate !== stripped && noDate.length >= 4) {
          baseCandidates.add(noDate);
          baseCandidates.add(noDate.replace(/(\d)-(\d)/g, "$1.$2"));
          baseCandidates.add(noDate.replace(/(\d)\.(\d)/g, "$1-$2"));
        }
      }

      for (const cand of baseCandidates) {
        if (entries[cand]) return entries[cand];
      }

      // 受控前缀回退：优先匹配最长键，避免短前缀误命中
      let bestKey = "";
      for (const cand of baseCandidates) {
        if (cand.length < 5) continue;
        for (const key of allKeys) {
          if (key.length < 5) continue;
          if (
            (cand.startsWith(`${key}-`) || key.startsWith(`${cand}-`))
            && key.length > bestKey.length
          ) {
            bestKey = key;
          }
        }
      }
      return bestKey ? entries[bestKey] : undefined;
    };

    const hit = resolve();
    if (cache.size < MAX_LOOKUP_CACHE_SIZE) {
      cache.set(rawTrimmed, hit);
    }
    return hit;
  };
}

/**
 * 按三段式模型官方单价精算成本（未命中输入 + 缓存读取 + 输出）与缓存节省金额；
 * 未匹配到模型定价时回退到统一有效 Token 均价。
 */
export function calculateTokenCost(
  tokens: TokenCostInput,
  pricing: ModelPricingEntry | undefined,
  fallbackPerMillionTokens: number,
): TokenCostResult {
  const rawTokens = Math.max(0, tokens.rawTokens || 0);
  const effectiveTokens = Math.max(0, tokens.effectiveTokens || 0);
  if (rawTokens === 0 && effectiveTokens === 0) {
    return { costUsd: 0, cacheSavedUsd: 0, matched: Boolean(pricing), ...(pricing ? { pricing } : {}) };
  }

  if (!pricing) {
    return {
      costUsd: (effectiveTokens / 1_000_000) * fallbackPerMillionTokens,
      cacheSavedUsd: 0,
      matched: false,
    };
  }

  let inputTokens = Math.max(0, tokens.inputTokens || 0);
  let cachedInput = Math.min(inputTokens, Math.max(0, tokens.cachedInputTokens || 0));
  let outputTokens = Math.max(0, tokens.outputTokens || 0);

  // 老账本缺少输入/输出拆分时，按有效与原始差值保守估算缓存与输入输出占比
  if (inputTokens === 0 && outputTokens === 0) {
    cachedInput = Math.max(0, rawTokens - effectiveTokens);
    const estUncachedInput = Math.round(effectiveTokens * 0.75);
    outputTokens = Math.max(0, effectiveTokens - estUncachedInput);
    inputTokens = estUncachedInput + cachedInput;
  }

  const uncachedInput = Math.max(0, inputTokens - cachedInput);
  const cacheRate = pricing.cacheRead !== undefined ? pricing.cacheRead : pricing.input * 0.1;
  const costUsd =
    (uncachedInput * pricing.input + cachedInput * cacheRate + outputTokens * pricing.output) / 1_000_000;
  const cacheSavedUsd =
    (cachedInput * Math.max(0, pricing.input - cacheRate)) / 1_000_000;

  return {
    costUsd: Math.max(0, costUsd),
    cacheSavedUsd: Math.max(0, cacheSavedUsd),
    matched: true,
    pricing,
  };
}

export interface ModelPricingCatalogServiceOptions {
  cacheFilePath: string;
  apiUrl?: string;
  userAgent?: string;
  cacheTtlMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

/**
 * Gateway 级模型定价目录管理器：
 * - 启动即同步读取本地磁盘缓存（0ms 阻塞）；
 * - 超过 24h 自动后台静默刷新 models.dev/api.json 并原子落盘；
 * - 断网或上游超时自动降级保留上次缓存或内置保底价，绝不拖慢用量接口。
 */
export class ModelPricingCatalogService {
  private readonly cacheFilePath: string;
  private readonly apiUrl: string;
  private readonly userAgent: string;
  private readonly cacheTtlMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private snapshot: ModelPricingCatalogSnapshot;
  private inflightRefresh: Promise<ModelPricingCatalogSnapshot> | null = null;
  private lastFailureAt = 0;

  constructor(options: ModelPricingCatalogServiceOptions) {
    this.cacheFilePath = options.cacheFilePath;
    this.apiUrl = options.apiUrl ?? MODELS_DEV_API_URL;
    this.userAgent = options.userAgent ?? "rcodex-gateway/1.5";
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.snapshot = this.loadFromDiskSync() ?? createFallbackPricingCatalog();
  }

  getSnapshot(): ModelPricingCatalogSnapshot {
    return this.snapshot;
  }

  isStale(now = this.now()): boolean {
    if (this.snapshot.source !== "models.dev" || !this.snapshot.fetchedAt) return true;
    const fetchedMs = Date.parse(this.snapshot.fetchedAt);
    if (!Number.isFinite(fetchedMs)) return true;
    return now.getTime() - fetchedMs >= this.cacheTtlMs;
  }

  /** 若缓存过期且不在失败冷却期内，异步触发后台刷新（不阻塞当前请求）。 */
  ensureFreshInBackground(): void {
    const now = this.now();
    if (!this.isStale(now) || this.inflightRefresh) return;
    if (this.lastFailureAt > 0 && now.getTime() - this.lastFailureAt < FAILURE_RETRY_COOLDOWN_MS) {
      return;
    }
    void this.refreshNow().catch(() => undefined);
  }

  /** 主动刷新并持久化最新 models.dev 价格表（并发请求自动去重）。 */
  async refreshNow(): Promise<ModelPricingCatalogSnapshot> {
    if (this.inflightRefresh) {
      return await this.inflightRefresh;
    }
    const task = this.fetchAndPersist()
      .then((next) => {
        this.snapshot = next;
        this.lastFailureAt = 0;
        return next;
      })
      .catch((error) => {
        this.lastFailureAt = this.now().getTime();
        throw error;
      })
      .finally(() => {
        if (this.inflightRefresh === task) {
          this.inflightRefresh = null;
        }
      });
    this.inflightRefresh = task;
    return await task;
  }

  private loadFromDiskSync(): ModelPricingCatalogSnapshot | undefined {
    try {
      const raw = fs.readFileSync(this.cacheFilePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<ModelPricingCatalogSnapshot>;
      if (
        parsed
        && parsed.version === 1
        && parsed.source === "models.dev"
        && parsed.entries
        && typeof parsed.entries === "object"
        && Object.keys(parsed.entries).length > 0
      ) {
        return {
          version: 1,
          source: "models.dev",
          fetchedAt: typeof parsed.fetchedAt === "string" ? parsed.fetchedAt : undefined,
          modelCount:
            typeof parsed.modelCount === "number" && parsed.modelCount > 0
              ? parsed.modelCount
              : Object.keys(parsed.entries).length,
          entries: parsed.entries,
        };
      }
    } catch {
      // 首次无缓存或文件损坏时静默降级
    }
    return undefined;
  }

  private async fetchAndPersist(): Promise<ModelPricingCatalogSnapshot> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(this.apiUrl, {
        headers: {
          Accept: "application/json",
          "User-Agent": this.userAgent,
        },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`拉取 models.dev 模型价格失败（HTTP ${response.status}）`);
      }
      const payload = await response.json();
      const parsed = parseModelsDevApiPayload(payload, this.now().toISOString());
      await this.writeToDiskAtomic(parsed);
      return parsed;
    } finally {
      clearTimeout(timer);
    }
  }

  private async writeToDiskAtomic(snapshot: ModelPricingCatalogSnapshot): Promise<void> {
    await fsp.mkdir(path.dirname(this.cacheFilePath), { recursive: true });
    const tmpPath = `${this.cacheFilePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    await fsp.writeFile(tmpPath, JSON.stringify(snapshot), "utf8");
    await fsp.rename(tmpPath, this.cacheFilePath);
  }
}
