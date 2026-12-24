import { createHash } from "node:crypto";
import { isProviderRuntimeEnabled, MAX_PROVIDER_CONFIGS, type ProviderType, type StoredProviderConfig } from "./provider-config.js";
import type { SessionProvider } from "./session.js";
import type { RuntimeModelOption } from "./runtime-models.js";
import { describeProviderDefaultModel } from "./provider-model-resolution.js";
import { resolveProviderModelOptions } from "./provider-model-options.js";
import { resolveExplicitModelCapability, resolveModelReasoning } from "./model-reasoning-policy.js";

export type ProviderModelDiscoverer = (
  provider: StoredProviderConfig,
  signal: AbortSignal,
) => Promise<RuntimeModelOption[]>;

export const NATIVE_CODEX_DISCOVERY_ID = "__native_codex__";

interface CacheEntry {
  key: string;
  models: RuntimeModelOption[];
  expiresAt: number;
  retryAt: number;
  failures: number;
}

export interface ProviderModelDiscoveryOptions {
  getProviders: () => StoredProviderConfig[];
  runtimeVersion: string;
  now?: () => number;
  ttlMs?: number;
  timeoutMs?: number;
  onRefresh?: (providerId: string, models: RuntimeModelOption[]) => void | Promise<void>;
}

function configurationKey(provider: StoredProviderConfig, version: string): string {
  // 配置与凭据参与不可逆指纹，缓存和日志不保存明文凭据。
  // 展示字段不影响上游名单，缓存只绑定运行配置与凭据；AGY 仅依赖宿主机 CLI，保存常用清单与默认模型不使发现缓存失效。
  const { updatedAt: _time, displayName: _name, order: _order,
    ...discoveryConfig } = provider;
  if (provider.type === "antigravity") {
    const { models: _models, defaultModel: _defaultModel, modelsSource: _modelsSource, ...agyConfig } = discoveryConfig;
    return createHash("sha256").update(JSON.stringify([version, agyConfig])).digest("hex");
  }
  return createHash("sha256").update(JSON.stringify([version, discoveryConfig])).digest("hex");
}

export class ProviderModelDiscoveryService {
  private readonly adapters = new Map<ProviderType, ProviderModelDiscoverer>();
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<RuntimeModelOption[]>>();
  private active = 0;
  private refreshOffset = 0;
  private readonly waiters = new Set<() => void>();

  constructor(private readonly options: ProviderModelDiscoveryOptions) {}

  register(type: ProviderType, discover: ProviderModelDiscoverer): void {
    this.adapters.set(type, discover);
  }

  cachedModelOptions(): Map<string, RuntimeModelOption[]> {
    const result = new Map<string, RuntimeModelOption[]>();
    for (const provider of this.options.getProviders().slice(0, MAX_PROVIDER_CONFIGS)) {
      if (!provider.enabled) continue;
      const entry = this.cache.get(provider.id);
      const raw = entry?.key === configurationKey(provider, this.options.runtimeVersion)
        ? entry.models : [];
      result.set(provider.id, resolveProviderModelOptions(provider, raw));
    }
    return result;
  }

  async modelOptions(force = false): Promise<Map<string, RuntimeModelOption[]>> {
    const providers = this.options.getProviders().slice(0, MAX_PROVIDER_CONFIGS);
    if (!providers.length) return new Map();
    // 总等待包含排队，轮转起点确保慢请求不会永久耗尽后续配置的时间窗口。
    const offset = this.refreshOffset % providers.length;
    this.refreshOffset = (offset + 3) % providers.length;
    const ordered = [...providers.slice(offset), ...providers.slice(0, offset)];
    return new Map(await Promise.all(ordered.map(async (provider) => [
      provider.id, await this.getModels(provider, force),
    ] as const)));
  }

  async supports(
    sessionProvider: SessionProvider | undefined,
    model: string | undefined,
    effort: string,
    providerConfigId?: string,
  ): Promise<boolean> {
    const provider = this.providerForSession(sessionProvider, providerConfigId);
    if (!provider) return false;
    const models = await this.getModels(provider);
    const description = describeProviderDefaultModel(provider);
    const selected = model || description.defaultModel;
    return models.find((item) => item.id === selected)
      ?.supportedReasoningEfforts?.includes(effort) === true;
  }

  getDefaultReasoningEffort(
    sessionProvider: SessionProvider | undefined,
    model: string | undefined,
    providerConfigId?: string,
  ): string | undefined {
    const provider = this.providerForSession(sessionProvider, providerConfigId);
    if (!provider?.enabled) return undefined;
    // DSH 的默认行为交给运行时，不注入人工目录中可能不受支持的默认档位。
    if (provider.type === "deepseek-harness") return undefined;
    // Pi 默认来自绑定配置；目录和执行路径分别校验支持性，不发额外模型请求。
    if (provider.type === "pi-agent") return provider.thinkingLevel || "medium";
    const description = describeProviderDefaultModel(provider);
    const selected = model || description.defaultModel;
    if (!selected) return undefined;
    // 显式规则优先；官方 Codex 对尚未收录的新模型复用已缓存的 CLI 原生默认档位（零阻塞不发起同步请求）。
    const explicit = resolveExplicitModelCapability(provider, selected);
    if (explicit) return explicit.entry.defaultEffort;
    if (provider.type === "codex") {
      const key = configurationKey(provider, this.options.runtimeVersion);
      const cached = this.cache.get(provider.id);
      if (cached?.key === key) {
        const found = cached.models.find((item) => item.id === selected);
        if (found?.reasoning?.source === "codex") {
          return found.reasoning.defaultEffort;
        }
      }
    }
    return resolveModelReasoning(provider, selected).defaultEffort;
  }

  async getReasoningCapabilities(sessionProvider: SessionProvider | undefined, model: string | undefined,
    providerConfigId?: string) {
    const provider = this.providerForSession(sessionProvider, providerConfigId);
    if (!provider) return undefined;
    const models = await this.getModels(provider);
    const selected = model || describeProviderDefaultModel(provider).defaultModel;
    return models.find((item) => item.id === selected)?.reasoning;
  }

  async supportsServiceTier(sessionProvider: SessionProvider | undefined, model: string | undefined,
    serviceTier: string, providerConfigId?: string): Promise<boolean> {
    const provider = this.providerForSession(sessionProvider, providerConfigId);
    if (!provider) return false;
    const options = await this.getModels(provider);
    const selected = model || describeProviderDefaultModel(provider).defaultModel;
    return options.find((item) => item.id === selected)?.supportedServiceTiers?.some((tier) => tier === serviceTier) === true;
  }

  private providerForSession(
    sessionProvider: SessionProvider | undefined,
    providerConfigId?: string,
  ): StoredProviderConfig | undefined {
    const providers = this.options.getProviders();
    return providerConfigId
      ? providers.find((item) => item.id === providerConfigId)
      : providers.find((item) => (
          isProviderRuntimeEnabled(item)
          || (item.id === NATIVE_CODEX_DISCOVERY_ID && item.enabled)
        ) && (
          sessionProvider === "codex"
            ? item.type === "codex" || item.type === "openai-compatible"
            : item.type === sessionProvider
        ));
  }

  async getModels(provider: StoredProviderConfig, force = false): Promise<RuntimeModelOption[]> {
    if (!isProviderRuntimeEnabled(provider)) return [];
    const key = configurationKey(provider, this.options.runtimeVersion);
    let cached = this.cache.get(provider.id);
    if (cached?.key !== key) {
      this.cache.delete(provider.id);
      cached = undefined;
    }
    const now = this.now();
    if (!force && cached && (cached.expiresAt > now || cached.retryAt > now)) {
      return resolveProviderModelOptions(provider, cached.models);
    }
    let query = this.inFlight.get(key);
    if (!query) {
      if (this.inFlight.size >= MAX_PROVIDER_CONFIGS) return resolveProviderModelOptions(provider, cached?.models ?? []);
      query = this.discover(provider, key, cached);
      this.inFlight.set(key, query);
      void query.finally(() => {
        if (this.inFlight.get(key) === query) this.inFlight.delete(key);
      }).catch(() => undefined);
    }
    // 过期有效快照立即返回，刷新在后台进行，不阻塞后续聊天。
    if (cached && !force) return resolveProviderModelOptions(provider, cached.models);
    const raw = await query;
    const current = this.options.getProviders().find((item) => item.id === provider.id);
    if (!current || configurationKey(current, this.options.runtimeVersion) !== key) return [];
    return resolveProviderModelOptions(current, raw);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private async acquire(signal: AbortSignal): Promise<void> {
    while (this.active >= 3) {
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const wake = () => {
          this.waiters.delete(wake);
          signal.removeEventListener("abort", abort);
          resolve();
        };
        const abort = () => {
          this.waiters.delete(wake);
          reject(signal.reason);
        };
        this.waiters.add(wake);
        signal.addEventListener("abort", abort, { once: true });
      });
    }
    signal.throwIfAborted();
    this.active++;
  }

  private async discover(
    provider: StoredProviderConfig,
    key: string,
    previous: CacheEntry | undefined,
  ): Promise<RuntimeModelOption[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("models_discovery_timeout")),
      this.options.timeoutMs ?? 5000);
    let acquired = false;
    let models = previous?.models ?? [];
    let failed = false;
    try {
      await this.acquire(controller.signal);
      acquired = true;
      const adapter = this.adapters.get(provider.type);
      if (!adapter) throw new Error("models_discovery_unavailable");
      const abort = new Promise<never>((_, reject) => {
        controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
      });
      models = await Promise.race([adapter(structuredClone(provider), controller.signal), abort]);
      models = models.slice(0, 256);
    } catch {
      failed = true;
    } finally {
      clearTimeout(timer);
      if (acquired) {
        this.active--;
        this.waiters.values().next().value?.();
      }
    }
    const current = this.options.getProviders().find((item) => item.id === provider.id);
    if (!current || configurationKey(current, this.options.runtimeVersion) !== key) return [];
    const failures = failed ? (previous?.failures ?? 0) + 1 : 0;
    this.cache.set(provider.id, {
      key, models: structuredClone(models), failures,
      expiresAt: failed ? 0 : this.now() + (this.options.ttlMs ?? 30 * 60 * 1000),
      retryAt: failed ? this.now() + Math.min(30 * 1000 * 2 ** Math.min(failures - 1, 6), 30 * 60 * 1000) : 0,
    });
    while (this.cache.size > MAX_PROVIDER_CONFIGS) this.cache.delete(this.cache.keys().next().value!);
    if (!failed && this.options.onRefresh) {
      // 目录落盘等副作用失败不能使成功的发现请求拒绝，更不能泄漏异常到后台。
      try {
        void Promise.resolve(this.options.onRefresh(provider.id, resolveProviderModelOptions(current, models)))
          .catch(() => console.warn("[model-discovery] 模型目录同步失败"));
      } catch {
        console.warn("[model-discovery] 模型目录同步失败");
      }
    }
    return models;
  }
}
