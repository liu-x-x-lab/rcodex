import { operationLabels } from "./llm-location.js";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeJsonFileAtomic } from "./atomic-json-file.js";
import { randomUUID } from "node:crypto";
import { calculateTokenCost, createModelPricingLookup, type ModelPricingCatalogSnapshot } from "./model-pricing-catalog.js";

export const MAX_RECENT_LLM_REQUESTS = 2000;
export interface LlmTelemetryJumpTarget {
  kind: "session" | "taskbot" | "botgroup";
  id: string;
  seq?: number;
}
export function requestTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export interface LlmRequestInput {
  timestamp?: string;
  status: "ok" | "error" | "cancelled";
  errorCode?: string;
  sourceType: "session" | "taskbot" | "botgroup" | "schedule" | "local" | "router" | "memory" | "draft";
  operation: string;
  sourceLabel: string;
  actorName?: string;
  workspaceName?: string; locationDetail?: string; operationLabel?: string;
  jumpTarget?: LlmTelemetryJumpTarget;
  runtimeEngine: "codex" | "claude" | "antigravity" | "pi-agent" | "acp" | "lightweight";
  provider: string;
  providerName: string;
  model: string;
  accountLabel?: string;
  failoverCount?: number;
  failoverChain?: string[];
  streaming: boolean;
  reasoningEffort?: string;
  tokensPerSecond?: number;
  ttftMs?: number;
  generationMs?: number;
  nonLlmMs?: number;
  totalDurationMs: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  pricingMode: "api" | "subscription" | "unknown";
  toolCallCount?: number;
  contextUsedTokens?: number;
  contextWindowTokens?: number;
}

type Row = ReturnType<LlmRequestTelemetryStore["record"]>;
const num = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER ? n : undefined;
const int = (n: unknown) => Math.round(num(n) ?? 0);
const round = (n: number) => Math.round(n * 10) / 10;
const rate = (cached: number, total: number) => total ? round(cached * 100 / total) : 0;
const unsafe = /[\\/@\r\n]|(?:api[_ -]?key|authorization|bearer|password|secret|token)\s*[:= ]|(?:sk|ghp|gho|xoxb)[_-][\w-]+|[a-z0-9_-]{48,}/i;
export function safeSlot(value: unknown) {
  if (typeof value !== "string") return undefined;
  if (value.includes("@")) return "匿名账号";
  return unsafe.test(value) ? undefined : value.trim().slice(0, 48) || undefined;
}
function safeJump(value?: LlmTelemetryJumpTarget) {
  if (!value || !["session","taskbot","botgroup"].includes(value.kind) || !/^[\w-][\w.:-]{0,95}$/.test(value.id)
    || unsafe.test(value.id)) return undefined;
  return { kind: value.kind, id: value.id, ...(num(value.seq) !== undefined ? { seq: int(value.seq) } : {}) };
}

export class LlmRequestTelemetryStore {
  private readonly ring: Row[] = [];
  private cursor = 0;
  private catalog?: ModelPricingCatalogSnapshot;
  private pricing?: ReturnType<typeof createModelPricingLookup>;
  constructor(private readonly sanitize: (value: unknown, limit: number) => string = (v,limit) => typeof v === "string" ? v.slice(0,limit) : "",
    private readonly getCatalog?: () => ModelPricingCatalogSnapshot | undefined) {}

  private snapshot?: string;
  private pending?: NodeJS.Timeout;

  enablePersistence(dataDir: string) {
    const file = join(dataDir, "llm-recent.json");
    try {
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (stat) {
        if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error("invalid_snapshot");
        const rows = JSON.parse(readFileSync(file, "utf8"));
        if (!Array.isArray(rows)) throw new Error("invalid_rows");
        // 恢复时重新走字段白名单，不信任磁盘上的附加属性。
        for (const r of rows.slice(-MAX_RECENT_LLM_REQUESTS)) {
          if (!r || !["ok","error","cancelled"].includes(r.status)
            || !["session","taskbot","botgroup","schedule","local","router","memory","draft"].includes(r.sourceType)
            || !["codex","claude","antigravity","pi-agent","acp","lightweight"].includes(r.runtimeEngine)
            || !["api","subscription","unknown"].includes(r.pricingMode)
            || typeof r.id !== "string" || !/^[a-f0-9-]{36}$/.test(r.id)
            || !requestTimestamp(r.timestamp)) continue;
          const row = this.record(r);
          row.id = r.id;
        }
      }
    } catch { console.warn("[telemetry] 最近请求快照恢复异常"); }
    this.snapshot = file;
  }

  flush() {
    if (!this.snapshot || !this.pending) return;
    clearTimeout(this.pending);
    this.pending = undefined;
    try {
      writeJsonFileAtomic(this.snapshot, this.ring.slice(this.cursor).concat(this.ring.slice(0,this.cursor)), {
        compact: true,
        writeFileSync: (file, data) => writeFileSync(file, data, { mode: 0o600, flag: "wx" }),
      });
    } catch { console.warn("[telemetry] 最近请求快照写入失败"); }
  }

  private makeRow(input: LlmRequestInput) {
    const text = (v: unknown, limit = 64) => {
      if (typeof v !== "string" || unsafe.test(v)) return undefined;
      const cleaned = this.sanitize(v, limit).trim().slice(0,limit);
      return cleaned && !unsafe.test(cleaned) ? cleaned : undefined;
    };
    const model = text(input.model) ?? (typeof input.model === "string" && input.model.length <= 64
      && /^[a-z0-9][\w.-]*\/[a-z0-9][\w.:-]*$/i.test(input.model)
      && input.model.split("/").every(part => text(part) === part) ? input.model : "unknown");
    const catalog = this.getCatalog?.();
    if (catalog && this.catalog !== catalog) {
      this.catalog = catalog;
      this.pricing = createModelPricingLookup(catalog);
    }
    const price = this.pricing?.(model);
    const inputTokens = int(input.inputTokens), outputTokens = int(input.outputTokens);
    const cachedInputTokens = Math.min(inputTokens, int(input.cachedInputTokens));
    const totalTokens = int(input.totalTokens) || inputTokens + outputTokens;
    const cost = price && calculateTokenCost({ inputTokens, outputTokens, cachedInputTokens, rawTokens: totalTokens,
      effectiveTokens: inputTokens - cachedInputTokens + outputTokens }, price, 0);
    const totalDurationMs = int(input.totalDurationMs);
    const ttftMs = num(input.ttftMs);
    const inverted = ttftMs !== undefined && ttftMs > totalDurationMs;
    // 逐字段构造，绝不展开调用方对象或把错误正文、SDK 响应保留在内存中。
    const row = {
      id: randomUUID(), timestamp: requestTimestamp(input.timestamp) ?? new Date().toISOString(), status: input.status,
      errorCode: input.errorCode && /^[\w.-]{1,64}$/.test(input.errorCode) ? text(input.errorCode) : undefined,
      sourceType: input.sourceType, operation: text(input.operation) ?? "turn", sourceLabel: text(input.sourceLabel) ?? input.sourceType,
      workspaceName: text(input.workspaceName,48), locationDetail: text(input.locationDetail,96),
      operationLabel: text(input.operationLabel,32) ?? operationLabels.get(input.operation),
      actorName: text(input.actorName), jumpTarget: safeJump(input.jumpTarget), runtimeEngine: input.runtimeEngine,
      provider: text(input.provider) ?? "unknown", providerName: text(input.providerName) ?? "unknown", model,
      accountLabel: text(safeSlot(input.accountLabel)), failoverCount: int(input.failoverCount),
      failoverChain: (Array.isArray(input.failoverChain) ? input.failoverChain : undefined)?.slice(-4).map(v => text(safeSlot(v)) ?? "匿名账号"),
      streaming: input.streaming === true, reasoningEffort: text(input.reasoningEffort),
      tokensPerSecond: inverted || num(input.tokensPerSecond) === undefined ? undefined : round(input.tokensPerSecond!),
      ttftMs: inverted ? undefined : ttftMs, generationMs: inverted ? undefined : num(input.generationMs), nonLlmMs: num(input.nonLlmMs),
      totalDurationMs, inputTokens, outputTokens, cachedInputTokens,
      cacheHitRate: inputTokens ? rate(cachedInputTokens,inputTokens) : undefined,
      reasoningTokens: num(input.reasoningTokens), totalTokens, pricingMode: input.pricingMode,
      estimatedCostUsd: num(cost?.costUsd), cacheSavedUsd: num(cost?.cacheSavedUsd),
      toolCallCount: num(input.toolCallCount), contextUsedTokens: num(input.contextUsedTokens),
      contextWindowTokens: num(input.contextWindowTokens) || num(price?.contextWindow),
    };
    return row;
  }

  // 尾包原位更新，保持 ID、时间、环形顺序与计价口径一致。
  revise(row: ReturnType<LlmRequestTelemetryStore["makeRow"]>, input: LlmRequestInput) {
    Object.assign(row, this.makeRow(input), { id: row.id, timestamp: row.timestamp });
    if (this.snapshot && !this.pending) this.pending = setTimeout(() => this.flush(), 2000).unref();
  }

  record(input: LlmRequestInput) {
    const row = this.makeRow(input);
    this.ring[this.cursor] = row;
    this.cursor = (this.cursor + 1) % MAX_RECENT_LLM_REQUESTS;
    if (this.snapshot && !this.pending) this.pending = setTimeout(() => this.flush(), 2000).unref();
    return row;
  }

  getRecentRequests(query: Record<string, unknown> = {}) {
    const limit = Math.min(200, Math.max(1, Math.trunc(num(query.limit) ?? 100)));
    const items: Row[] = [];
    const keys = ["provider","runtimeEngine","model","sourceType","status"] as const;
    // 筛选候选来自整个时间窗口，列表与统计仍只取命中的当前页。
    const since = num(query.sinceMs) ?? 0;
    const groups = new Map<string, { name: string; models: Set<string> }>();
    for (let i = 1; i <= this.ring.length; i++) {
      const row = this.ring[(this.cursor - i + this.ring.length) % this.ring.length];
      if (since && Date.parse(row.timestamp) < since) continue;
      let group = groups.get(row.provider);
      if (!group) {
        group = { name: row.providerName, models: new Set() };
        groups.set(row.provider, group);
      }
      group.models.add(row.model);
      if (keys.some(k => query[k] && row[k] !== query[k])
        || (query.onlyFailover === true && !row.failoverCount)) continue;
      items.push(row);
    }
    // 异步补写的步骤可能早于上一轮，先稳定排序再截断，等时保留逆写入序。
    items.sort((a,b) => a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0);
    if (items.length > limit) items.length = limit;
    const providers = Array.from(groups, ([id, group]) => ({ id, name: group.name }))
      .sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const modelsByProvider: Record<string,string[]> = Object.fromEntries(
      Array.from(groups, ([id, group]) => [id, [...group.models].sort((a,b) => a.localeCompare(b))]));
    const sum = (f: (r: Row) => number) => items.reduce((n,row) => n+f(row),0);
    const avg = (values: number[]) => values.length ? round(values.reduce((n,v) => n+v,0)/values.length) : null;
    const ttfts = items.flatMap(r => r.ttftMs ?? []).sort((a,b) => a-b);
    const inputTokens = sum(r => r.inputTokens), cachedInputTokens = sum(r => r.cachedInputTokens);
    return { generatedAt: new Date().toISOString(), totalBuffered: this.ring.length, items, facets: { providers, modelsByProvider },
      summary: { count: items.length, errorCount: sum(r => Number(r.status === "error")), failoverTotalCount: sum(r => r.failoverCount),
        totalTokens: sum(r => r.totalTokens), inputTokens, cachedInputTokens, cacheHitRate: rate(cachedInputTokens,inputTokens),
        totalEstimatedCostUsd: sum(r => r.estimatedCostUsd ?? 0), totalCacheSavedUsd: sum(r => r.cacheSavedUsd ?? 0),
        avgTtftMs: avg(ttfts), p95TtftMs: ttfts[Math.ceil(ttfts.length * 0.95)-1] ?? null,
        avgTps: avg(items.flatMap(r => r.tokensPerSecond ?? [])) } };
  }
}
