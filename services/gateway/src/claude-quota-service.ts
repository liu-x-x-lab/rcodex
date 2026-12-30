import type { SDKControlGetUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeCodeRuntimeConfig } from "./claude-code-config.js";
import type { ClaudeCodeProviderConfig } from "./provider-config.js";
import type { QuotaSourceRead } from "./provider-quota-batch.js";
import type { QuotaSummaryEntry } from "./provider-quota-summary-route.js";
import type { ProviderUsageRateLimitWindow } from "./provider-usage.js";
import { classifyQuotaProbeError, MAX_QUOTA_PROBE_GUARD_ENTRIES, QUOTA_CACHE_FRESH_MS, QuotaProbeGuard } from "./quota-cache-policy.js";

type Usage = Pick<SDKControlGetUsageResponse, "subscription_type" | "rate_limits_available" | "rate_limits">;
type Limits = NonNullable<Usage["rate_limits"]>;
interface Reader {
  readPlanUsage(config: ClaudeCodeRuntimeConfig): Promise<{ usage: Usage; email?: string }>;
}
interface Reading {
  at: number;
  data?: { limits: Limits; planType: string; email?: string };
  error?: string;
}

export function supportsClaudeQuota(provider: ClaudeCodeProviderConfig) {
  return provider.enabled && !provider.apiKey?.trim() && !provider.baseUrl?.trim();
}

function windows(limits: Limits): ProviderUsageRateLimitWindow[] {
  const result: ProviderUsageRateLimitWindow[] = [];
  const names = new Set<string>();
  function add(id: string, value: Limits["five_hour"], name?: string) {
    const used = value?.utilization;
    if (typeof used !== "number" || !Number.isFinite(used)) return;
    if (name) {
      const key = name.toLowerCase();
      if (names.has(key)) return;
      names.add(key);
    }
    const reset = Date.parse(value?.resets_at ?? "");
    const primary = id === "five_hour";
    result.push({
      id, name, period: primary ? "primary" : "secondary", windowDurationMins: primary ? 300 : 10080,
      usedPercent: Math.min(100, Math.max(0, used)),
      ...(Number.isFinite(reset) ? { resetsAt: Math.floor(reset / 1000) } : {}),
    });
  }
  add("five_hour", limits.five_hour);
  add("seven_day", limits.seven_day);
  add("seven_day_opus", limits.seven_day_opus, "Opus");
  add("seven_day_sonnet", limits.seven_day_sonnet, "Sonnet");
  for (const model of Array.isArray(limits.model_scoped) ? limits.model_scoped : []) {
    if (typeof model?.display_name !== "string") continue;
    const name = model.display_name.trim();
    if (name) add("model_scoped:" + name, model, name);
  }
  return result;
}

function entries(provider: ClaudeCodeProviderConfig, reading: Reading | undefined, refreshing: boolean): QuotaSummaryEntry[] {
  if (!reading || (!reading.data && !reading.error)) return [];
  const { data, error } = reading;
  const checkedAt = new Date(reading.at).toISOString();
  const base = {
    kind: "rate-limits" as const, providerId: provider.id, providerName: provider.displayName,
    accountId: "default", isActive: true, stale: !!data && (refreshing || !!error), refreshing,
  };
  return [{
    ...base, providerType: provider.type, loggedIn: true, checkedAt,
    ...(!data && error ? { error } : {}),
    snapshot: {
      ...base, source: "claude-account", fetchedAt: checkedAt, email: data?.email, planType: data?.planType,
      windows: data ? windows(data.limits) : [], ...(data && error ? { error } : {}),
    },
  }];
}

export class ClaudeQuotaService {
  private readonly cache = new Map<string, Reading>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly guard = new QuotaProbeGuard();
  generation = 0;

  constructor(private readonly client: Reader, private readonly now = Date.now) {}

  reset() {
    this.generation++;
    this.cache.clear();
    this.pending.clear();
    this.guard.clear();
  }

  start(provider: ClaudeCodeProviderConfig, force: boolean): QuotaSourceRead {
    if (!supportsClaudeQuota(provider)) return { read: () => [], done: Promise.resolve() };
    const key = JSON.stringify([provider.command, provider.homePath.trim()]);
    const generation = this.generation;
    const cached = this.cache.get(key);
    const now = this.now();
    const fresh = cached && !cached.error && now - cached.at < QUOTA_CACHE_FRESH_MS;
    let task = this.pending.get(key);
    if (!task && (force || !fresh) && !this.guard.shouldSuppress(key, force ? "manual" : "auto", now).suppressed) {
      task = this.probe(provider, key, generation).finally(() => {
        if (generation === this.generation) this.pending.delete(key);
      });
      this.pending.set(key, task);
    }
    // 固定本次读取的结果，后续刷新的进行中状态不应回流到已经结束的批次。
    let reading = cached;
    let refreshing = !!task;
    const done = task ? task.then(() => {
      refreshing = false;
      reading = this.cache.get(key);
    }) : Promise.resolve();
    return {
      done,
      read: () => generation === this.generation ? entries(provider, reading, refreshing) : [],
    };
  }

  private async probe(provider: ClaudeCodeProviderConfig, key: string, generation: number) {
    let reading: Reading;
    try {
      const { usage, email } = await this.client.readPlanUsage(provider);
      if (generation !== this.generation) return;
      const at = this.now();
      if (!usage.subscription_type || !usage.rate_limits_available) {
        // 只缓存未登录时间，不保留旧身份和额度。
        reading = { at };
      } else {
        if (!usage.rate_limits) throw new Error("claude_usage_unavailable");
        reading = { at, data: { limits: usage.rate_limits, planType: usage.subscription_type, email } };
      }
      this.guard.recordSuccess(key, at);
    } catch (error) {
      if (generation !== this.generation) return;
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      const at = this.now();
      if (code === "ENOENT" || code === "claude_runtime_not_installed" || code === "claude_usage_unsupported") {
        reading = { at };
        this.guard.recordSuccess(key, at);
      } else {
        this.guard.recordFailure(key, classifyQuotaProbeError(error), at);
        // SDK 原始消息可能含账号或路径，只允许短错误码和已知内部名称。
        const message = error instanceof Error ? error.message : undefined;
        const reason = code == null
          ? (message === "claude_usage_timeout" || message === "claude_usage_unavailable" ? message : "unknown")
          : ((typeof code === "string" || typeof code === "number") && /^[a-z0-9_-]{1,64}$/i.test(String(code)) ? code : "unknown");
        console.warn(`[claude-quota] ${reason}`);
        const old = this.cache.get(key);
        reading = { at: old?.data ? old.at : at, data: old?.data, error: "读取 Claude 额度失败，请稍后重试。" };
      }
    }
    this.cache.delete(key);
    this.cache.set(key, reading);
    if (this.cache.size > MAX_QUOTA_PROBE_GUARD_ENTRIES) this.cache.delete(this.cache.keys().next().value!);
  }
}
