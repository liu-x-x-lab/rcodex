import { randomUUID } from "node:crypto";
import {
  callLightweightProvider,
  type LightweightLlmUsage,
  type LightweightLlmUsageMeta,
} from "../lightweight-llm-client.js";
import type { TaskBotCuratorProviderAccess } from "../taskbot-memory-curator.js";
import type { LightweightLlmUsageRecord } from "../usage-ledger.js";
import {
  resolveDistillModelTarget,
  type DistillAutoRouteSettings,
  type LightweightDistillModelTarget,
} from "./memory-batch-distiller.js";
import {
  buildMemoryTags,
  redactWithSecretCount,
  type MemoryProposalInput,
  type MemoryScope,
  type MemoryScopeContext,
} from "./memory-bridge-types.js";
import {
  buildScopeBucketKey,
  computeMemorySemanticSimilarity,
  extractTopTokens,
  tokenizeForFingerprint,
} from "./memory-fingerprint.js";
import {
  detectVersionOrThresholdDivergence,
  hasMemoryPolarityOpposition,
  hasMemoryReversalDirective,
} from "./memory-conflict-detector.js";
import {
  isShallowDirectoryPath,
  MemoryGovernanceStore,
  toFrontmatterMeta,
  TRASH_RETENTION_MS,
} from "./memory-governance-store.js";
import {
  MemoryGovernanceError,
  type MemoryEntryIndexRecord,
} from "./memory-governance-types.js";
import type { OpenVikingClient } from "./openviking-client.js";
import {
  computeNextShanghaiScheduleIso,
  formatShanghaiDayKey,
  getShanghaiHourMinute,
  MemoryDreamStore,
} from "./memory-dream-store.js";
import {
  DREAM_CLUSTER_MAX_SIZE,
  DREAM_CLUSTER_MIN_SIZE,
  DREAM_MAX_CLUSTERS_HARD_CAP,
  DREAM_MAX_SCAN_ENTRIES,
  DREAM_RUN_TIMEOUT_MS,
  DREAM_SCHEDULER_CHECK_INTERVAL_MS,
  DREAM_WRITE_LLM_TIMEOUT_MS,
  type DreamConfig,
  type DreamMergeEntrySnapshot,
  type DreamMergeRecord,
  type DreamOverviewResponse,
  type DreamRollbackResponse,
  type DreamRunRecord,
  type DreamRunsListResponse,
  type DreamRunTrigger,
  type DreamRuntimeState,
} from "./memory-dream-types.js";

const DAY_MS = 24 * 60 * 60 * 1_000;
const WRITE_TIME_TOP_CANDIDATES = 3;
const MAX_CLUSTER_SIMILARITY_PAIRS = 4_000;

export interface MemoryDreamConsolidatorOptions {
  dreamStore: MemoryDreamStore;
  governanceStore: MemoryGovernanceStore;
  client: OpenVikingClient;
  providers?: TaskBotCuratorProviderAccess;
  getDistillSettings?: () => Promise<DistillAutoRouteSettings | undefined>;
  fetchImpl?: typeof fetch;
  onLlmUsage?: (record: LightweightLlmUsageRecord) => void;
  onLog?: (message: string) => void;
  canAccessRemoteUri?: (uri: string) => boolean;
  invalidateSearchCache: () => void;
  writeCrystalEntry: (
    ctx: MemoryScopeContext,
    input: MemoryProposalInput & { scope: MemoryScope; sourceRef?: string },
  ) => Promise<MemoryEntryIndexRecord>;
  isSystemBusy?: () => boolean;
  now?: () => number;
  runTimeoutMs?: number;
  writeLlmTimeoutMs?: number;
}

export interface WriteTimeDedupEvaluationInput {
  ctx: MemoryScopeContext;
  scope: MemoryScope;
  kind: MemoryProposalInput["kind"];
  title: string;
  content: string;
  relatedPaths?: string[];
  sourceCommit?: string;
  sourceRef?: string;
}

export type WriteTimeDedupEvaluationResult =
  | { decision: "insert_new" }
  | { decision: "skip"; reason: string; existingEntryId: string }
  | { decision: "merge_into"; entry: MemoryEntryIndexRecord; score: number };

interface CandidateCluster {
  scope: MemoryScope;
  kind: MemoryProposalInput["kind"];
  entries: MemoryEntryIndexRecord[];
  avgSimilarity: number;
  maxSimilarity: number;
  sourceSimMap: Map<string, number>;
}

/** 置顶条目与宪法级规则受铁律保护，严禁被梦境萃取吞并、覆盖或软归档。 */
export function isDreamExemptEntry(entry: Pick<MemoryEntryIndexRecord, "pinned" | "tier" | "kind">): boolean {
  return entry.pinned === true || entry.tier === "L3_CONSTITUTION" || entry.kind === "rule";
}

function estimateTokens(text: string): number {
  const bytes = Buffer.byteLength(text, "utf8");
  return Math.max(1, Math.ceil(bytes / 3));
}

function normalizeCorePaths(paths?: string[]): Set<string> {
  const result = new Set<string>();
  for (const raw of paths ?? []) {
    const rel = raw.replace(/\\/g, "/").trim().replace(/^\.\//, "").replace(/\/+$/, "");
    if (!rel || isShallowDirectoryPath(rel)) continue;
    result.add(rel);
  }
  return result;
}

function countSharedCorePaths(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const p of a) {
    if (b.has(p)) shared += 1;
  }
  return shared;
}

function parseJsonObject(raw: string): Record<string, unknown> | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function isSameBucketEntry(
  entry: MemoryEntryIndexRecord,
  scope: MemoryScope,
  ctx: MemoryScopeContext,
): boolean {
  if (entry.scope !== scope) return false;
  if (scope === "project") return entry.projectId === ctx.projectId;
  if (scope === "group") return entry.groupId === ctx.groupId;
  if (scope === "bot_project") {
    return entry.botId === ctx.botId && entry.projectId === ctx.projectId;
  }
  if (scope === "bot_global") return entry.botId === ctx.botId;
  return true;
}

function summarizeAbstract(text: string, maxChars = 180): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const chars = [...clean];
  return chars.length <= maxChars ? clean : `${chars.slice(0, maxChars - 1).join("")}…`;
}

function synthesizeDeterministicCrystal(
  entries: MemoryEntryIndexRecord[],
  bodies: Map<string, string>,
): { title: string; content: string; relatedPaths: string[] } {
  const sorted = [...entries].sort(
    (a, b) => (bodies.get(b.id)?.length ?? 0) - (bodies.get(a.id)?.length ?? 0)
      || b.updatedAt.localeCompare(a.updatedAt),
  );
  const primary = sorted[0]!;
  const pathSet = new Set<string>();
  const lineSet = new Set<string>();
  const bullets: string[] = [];

  for (const item of sorted) {
    for (const p of item.relatedPaths) {
      if (p.trim()) pathSet.add(p.trim());
    }
    const rawBody = (bodies.get(item.id) ?? item.overview ?? item.abstract).trim();
    for (const line of rawBody.split(/\r?\n/)) {
      const cleaned = line.trim();
      if (!cleaned) continue;
      const key = cleaned.replace(/^[-*•\d.)\s]+/, "").toLowerCase();
      if (!key || lineSet.has(key)) continue;
      lineSet.add(key);
      bullets.push(cleaned);
    }
  }

  return {
    title: primary.title.slice(0, 120),
    content: bullets.join("\n").slice(0, 6_000) || bodies.get(primary.id) || primary.abstract,
    relatedPaths: [...pathSet].slice(0, 12),
  };
}

/**
 * 零 LLM 倒排索引粗聚类（每簇严格限定 2~8 条）：
 * - 按 `scope + bucketKey + kind` 严密隔离，绝不跨作用域或跨类型混并；
 * - 仅扫描核心 relatedPaths 与 Top-16 词元倒排命中对，避免 O(N^2) 全表爆炸。
 */
export function clusterDreamCandidates(input: {
  entries: MemoryEntryIndexRecord[];
  grayZoneMin: number;
  maxClusters: number;
}): CandidateCluster[] {
  const partitions = new Map<string, MemoryEntryIndexRecord[]>();
  for (const entry of input.entries) {
    if (entry.status !== "active" || isDreamExemptEntry(entry)) continue;
    const partKey = `${buildScopeBucketKey(entry.scope, entry)}::${entry.kind}`;
    const list = partitions.get(partKey) ?? [];
    list.push(entry);
    partitions.set(partKey, list);
  }

  const allClusters: CandidateCluster[] = [];

  for (const part of partitions.values()) {
    if (part.length < DREAM_CLUSTER_MIN_SIZE) continue;
    const sorted = [...part].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const n = sorted.length;

    const pathIndex = new Map<string, number[]>();
    const tokenIndex = new Map<string, number[]>();
    const textList: string[] = [];

    for (let i = 0; i < n; i += 1) {
      const e = sorted[i]!;
      const previewText = `${e.title}\n${e.overview ?? e.abstract}`;
      textList.push(previewText);
      const corePaths = normalizeCorePaths(e.relatedPaths);
      for (const p of corePaths) {
        const arr = pathIndex.get(p) ?? [];
        arr.push(i);
        pathIndex.set(p, arr);
      }
      const topTokens = extractTopTokens(tokenizeForFingerprint(previewText), 16);
      for (const tok of topTokens) {
        const arr = tokenIndex.get(tok) ?? [];
        arr.push(i);
        tokenIndex.set(tok, arr);
      }
    }

    const ubiquitousLimit = Math.max(5, Math.ceil(n * 0.55));
    const candidatePairs = new Map<string, { i: number; j: number; sharedTokens: number; sharedPaths: number }>();

    for (const indices of pathIndex.values()) {
      if (indices.length < 2) continue;
      for (let a = 0; a < indices.length; a += 1) {
        for (let b = a + 1; b < indices.length && candidatePairs.size < MAX_CLUSTER_SIMILARITY_PAIRS; b += 1) {
          const i = indices[a]!;
          const j = indices[b]!;
          const key = `${i}:${j}`;
          const prev = candidatePairs.get(key) ?? { i, j, sharedTokens: 0, sharedPaths: 0 };
          prev.sharedPaths += 1;
          candidatePairs.set(key, prev);
        }
      }
    }

    for (const indices of tokenIndex.values()) {
      if (indices.length < 2 || indices.length > ubiquitousLimit) continue;
      for (let a = 0; a < indices.length; a += 1) {
        for (let b = a + 1; b < indices.length && candidatePairs.size < MAX_CLUSTER_SIMILARITY_PAIRS; b += 1) {
          const i = indices[a]!;
          const j = indices[b]!;
          const key = `${i}:${j}`;
          const prev = candidatePairs.get(key) ?? { i, j, sharedTokens: 0, sharedPaths: 0 };
          prev.sharedTokens += 1;
          candidatePairs.set(key, prev);
        }
      }
    }

    const adj = new Map<number, Array<{ peer: number; score: number }>>();
    for (const pair of candidatePairs.values()) {
      if (pair.sharedPaths === 0 && pair.sharedTokens < 2) continue;
      const textScore = computeMemorySemanticSimilarity(textList[pair.i]!, textList[pair.j]!);
      // 共享非浅层核心路径的同域同类型记忆天然属于同一模块主题，归入灰区交轻量模型核验（绝不虚高到直并阈值）。
      const qualifies = textScore >= input.grayZoneMin || pair.sharedPaths >= 1;
      if (!qualifies) continue;
      const effectiveScore = pair.sharedPaths >= 1
        ? Math.max(textScore, Math.min(0.74, input.grayZoneMin + 0.05 + (pair.sharedPaths - 1) * 0.08 + textScore * 0.25))
        : textScore;
      const listI = adj.get(pair.i) ?? [];
      listI.push({ peer: pair.j, score: effectiveScore });
      adj.set(pair.i, listI);
      const listJ = adj.get(pair.j) ?? [];
      listJ.push({ peer: pair.i, score: effectiveScore });
      adj.set(pair.j, listJ);
    }

    const used = new Set<number>();
    const seeds = [...adj.keys()].sort(
      (a, b) => (adj.get(b)?.length ?? 0) - (adj.get(a)?.length ?? 0) || a - b,
    );

    for (const seed of seeds) {
      if (used.has(seed)) continue;
      const neighbors = (adj.get(seed) ?? [])
        .filter((edge) => !used.has(edge.peer))
        .sort((a, b) => b.score - a.score)
        .slice(0, DREAM_CLUSTER_MAX_SIZE - 1);
      if (neighbors.length === 0) continue;

      used.add(seed);
      const memberEntries: MemoryEntryIndexRecord[] = [sorted[seed]!];
      const sourceSimMap = new Map<string, number>();
      let simSum = 0;
      let maxSim = 0;

      for (const nb of neighbors) {
        used.add(nb.peer);
        const peerEntry = sorted[nb.peer]!;
        memberEntries.push(peerEntry);
        sourceSimMap.set(peerEntry.id, Number(nb.score.toFixed(4)));
        simSum += nb.score;
        if (nb.score > maxSim) maxSim = nb.score;
      }

      const avgSim = simSum / neighbors.length;
      sourceSimMap.set(sorted[seed]!.id, Number(avgSim.toFixed(4)));

      allClusters.push({
        scope: sorted[seed]!.scope,
        kind: sorted[seed]!.kind,
        entries: memberEntries,
        avgSimilarity: Number(avgSim.toFixed(4)),
        maxSimilarity: Number(maxSim.toFixed(4)),
        sourceSimMap,
      });
    }
  }

  return allClusters
    .sort((a, b) => b.avgSimilarity - a.avgSimilarity || b.entries.length - a.entries.length)
    .slice(0, Math.max(1, Math.min(DREAM_MAX_CLUSTERS_HARD_CAP, input.maxClusters)));
}

/**
 * 梦境记忆萃取核心引擎：
 * 1. 写时防重（接入写入主链路，同 scope+kind 取 Top-3 非置顶非宪法候选，高相似直并 / 灰区调轻量 LLM）；
 * 2. 离线梦境萃取（全库 <=500 活跃非置顶条目粗聚类，单飞锁 + 90s 超时 + 日预算保护）；
 * 3. 无损软归档 superseded + 一键幂等回滚恢复。
 */
export class MemoryDreamConsolidator {
  private readonly dreamStore: MemoryDreamStore;
  private readonly governanceStore: MemoryGovernanceStore;
  private readonly client: OpenVikingClient;
  private readonly providers?: TaskBotCuratorProviderAccess;
  private readonly getDistillSettings?: () => Promise<DistillAutoRouteSettings | undefined>;
  private readonly fetchImpl?: typeof fetch;
  private readonly onLlmUsage?: (record: LightweightLlmUsageRecord) => void;
  private readonly onLog?: (message: string) => void;
  private readonly invalidateSearchCache: () => void;
  private readonly writeCrystalEntry: MemoryDreamConsolidatorOptions["writeCrystalEntry"];
  private readonly isSystemBusy?: () => boolean;
  private readonly canAccessRemoteUri: (uri: string) => boolean;
  private readonly now: () => number;
  private readonly runTimeoutMs: number;
  private readonly writeLlmTimeoutMs: number;

  private schedulerTimer?: ReturnType<typeof setInterval>;
  private activeRun?: Promise<DreamRunRecord>;
  private runningStage?: string;
  private lastError?: string;
  private disposed = false;
  private readonly abortController = new AbortController();

  constructor(options: MemoryDreamConsolidatorOptions) {
    this.dreamStore = options.dreamStore;
    this.governanceStore = options.governanceStore;
    this.client = options.client;
    this.providers = options.providers;
    this.getDistillSettings = options.getDistillSettings;
    this.fetchImpl = options.fetchImpl;
    this.onLlmUsage = options.onLlmUsage;
    this.onLog = options.onLog;
    this.canAccessRemoteUri = options.canAccessRemoteUri ?? (() => this.client.isAvailable());
    this.invalidateSearchCache = options.invalidateSearchCache;
    this.writeCrystalEntry = options.writeCrystalEntry;
    this.isSystemBusy = options.isSystemBusy;
    this.now = options.now ?? (() => Date.now());
    this.runTimeoutMs = Math.max(1_000, options.runTimeoutMs ?? DREAM_RUN_TIMEOUT_MS);
    this.writeLlmTimeoutMs = Math.max(1_000, options.writeLlmTimeoutMs ?? DREAM_WRITE_LLM_TIMEOUT_MS);
  }

  startScheduler(intervalMs = DREAM_SCHEDULER_CHECK_INTERVAL_MS): void {
    if (this.disposed || this.schedulerTimer) return;
    const timer = setInterval(() => {
      void this.checkScheduledTrigger().catch((err) => {
        this.onLog?.(
          `[memory-dream] 定时检查异常（已忽略）: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }, Math.max(60_000, intervalMs));
    timer.unref?.();
    this.schedulerTimer = timer;
  }

  dispose(): void {
    this.disposed = true;
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = undefined;
    }
    this.abortController.abort();
  }

  /** 检查是否达到每日自然窗口或增量累积阈值并自动入梦。 */
  async checkScheduledTrigger(): Promise<DreamRunRecord | undefined> {
    if (this.disposed || this.activeRun) return undefined;
    const config = await this.dreamStore.getConfig();
    if (!config.autoEnabled) return undefined;

    const nowMs = this.now();
    const pointers = await this.dreamStore.getRuntimePointers(nowMs);
    if (pointers.todayUsedTokens >= config.dailyTokenBudget) return undefined;
    if (config.idleOnly && this.isSystemBusy?.()) return undefined;

    const todayKey = formatShanghaiDayKey(nowMs);
    const { hour } = getShanghaiHourMinute(nowMs);
    const dueBySchedule = hour >= config.scheduleHour && pointers.lastScheduledDayKey !== todayKey;
    const dueByThreshold = pointers.incrementalWritesSinceLastDream >= config.minIncrementalTrigger;
    if (!dueBySchedule && !dueByThreshold) return undefined;

    const trigger: DreamRunTrigger = dueBySchedule ? "scheduled" : "threshold";
    const res = await this.triggerRun({ trigger });
    return res.run;
  }

  private async resolveModelTarget(preferredModel?: string): Promise<LightweightDistillModelTarget | undefined> {
    if (!this.providers) return undefined;
    const settings = await this.getDistillSettings?.().catch(() => undefined);
    const desired = preferredModel?.trim();
    if (desired && desired !== "auto") {
      const enabled = this.providers.list().filter((p) => p.enabled && Boolean(p.baseUrl?.trim()));
      const matched = enabled.find(
        (p) => p.defaultModel?.trim() === desired || p.models.some((m) => m.trim() === desired),
      );
      if (matched) {
        return { provider: matched, model: desired };
      }
    }
    return resolveDistillModelTarget(this.providers, settings);
  }

  private async listAvailableModels(): Promise<string[]> {
    if (!this.providers) return [];
    const settings = await this.getDistillSettings?.().catch(() => undefined);
    const models = new Set<string>();
    if (settings?.autoRouteModel?.trim()) {
      models.add(settings.autoRouteModel.trim());
    }
    for (const p of this.providers.list()) {
      if (!p.enabled || !p.baseUrl?.trim()) continue;
      if (p.defaultModel?.trim()) models.add(p.defaultModel.trim());
      for (const m of p.models) {
        if (m.trim()) models.add(m.trim());
      }
    }
    return [...models];
  }

  private emitUsage(usage: LightweightLlmUsage, meta: LightweightLlmUsageMeta): void {
    this.onLlmUsage?.({
      channel: "memory-distill",
      providerId: meta.providerId,
      providerName: meta.providerName,
      providerType: meta.providerType,
      model: meta.model,
      usage,
    });
  }

  private async callJsonLlm(input: {
    stage: string;
    target: LightweightDistillModelTarget;
    instructions: string;
    userPrompt: string;
    timeoutMs: number;
    parentSignal?: AbortSignal;
    maxTokens?: number;
  }): Promise<{ json?: Record<string, unknown>; tokensUsed: number }> {
    if (this.disposed || this.abortController.signal.aborted || input.parentSignal?.aborted) {
      return { tokensUsed: 0 };
    }
    const controller = new AbortController();
    const abortChild = () => controller.abort();
    this.abortController.signal.addEventListener("abort", abortChild, { once: true });
    input.parentSignal?.addEventListener("abort", abortChild, { once: true });
    const timer = setTimeout(() => controller.abort(), input.timeoutMs);
    timer.unref?.();

    let tokensUsed = 0;
    try {
      const result = await callLightweightProvider({
        telemetry: { sourceType: "memory", operation: "memory_dream", sourceLabel: "记忆整理", locationDetail: "记忆系统 · " + input.stage },
        provider: input.target.provider,
        model: input.target.model,
        reasoningEffort: input.target.reasoningEffort,
        instructions: input.instructions,
        userPrompt: input.userPrompt,
        signal: controller.signal,
        fetchImpl: this.fetchImpl,
        maxTokens: input.maxTokens ?? 320,
        temperature: 0.1,
        onUsage: (usage, meta) => {
          tokensUsed += Math.max(0, usage.totalTokens || 0);
          this.emitUsage(usage, meta);
        },
      });
      return { json: parseJsonObject(result.text), tokensUsed };
    } catch {
      return { tokensUsed };
    } finally {
      clearTimeout(timer);
      this.abortController.signal.removeEventListener("abort", abortChild);
      input.parentSignal?.removeEventListener("abort", abortChild);
    }
  }

  private async mergeIntoExistingEntry(input: {
    existing: MemoryEntryIndexRecord;
    existingBody: string;
    nextTitle: string;
    nextContent: string;
    incomingPaths?: string[];
    sourceCommit?: string;
    sourceRef?: string;
  }): Promise<MemoryEntryIndexRecord> {
    const nowIso = new Date(this.now()).toISOString();
    const mergedPaths = [...new Set([...input.existing.relatedPaths, ...(input.incomingPaths ?? [])])].slice(0, 12);
    const nextRecord: MemoryEntryIndexRecord = {
      ...input.existing,
      version: input.existing.version + 1,
      title: input.nextTitle.slice(0, 120),
      status: "active",
      relatedPaths: mergedPaths,
      ...(input.sourceCommit ? { sourceCommit: input.sourceCommit } : {}),
      ...(input.sourceRef ? { sourceRef: input.sourceRef } : {}),
      updatedAt: nowIso,
    };
    delete nextRecord.staleReason;
    delete nextRecord.staleChangedFiles;

    let stored = await this.governanceStore.writeEntry(nextRecord, input.nextContent);
    this.invalidateSearchCache();
    if (this.canAccessRemoteUri(stored.uri)) {
      const disk = await this.governanceStore.readEntryBody(stored.uri);
      await this.client
        .writeContent({
          uri: stored.uri,
          content: disk?.raw ?? input.nextContent,
          mode: "replace",
          wait: false,
          tags: buildMemoryTags(toFrontmatterMeta(stored)),
          tagMode: "replace",
        })
        .catch(async () => {
          stored = await this.governanceStore.writeEntry({ ...stored, syncPending: true }, input.nextContent);
        });
    }
    return stored;
  }

  /**
   * 写时近邻防重（接入记忆写入主链路）：
   * - 同 scope + kind 取 Top-3 非置顶非宪法候选；
   * - >= autoMergeMin 确定性直并（0 LLM）；
   * - 灰区 [grayZoneMin, autoMergeMin) 或共享核心 relatedPaths 调 1 次轻量模型判定 skip | merge_into | insert_new。
   */
  async evaluateWriteTimeDedup(
    input: WriteTimeDedupEvaluationInput,
    existingEntries: MemoryEntryIndexRecord[],
  ): Promise<WriteTimeDedupEvaluationResult> {
    if (input.kind === "rule") {
      return { decision: "insert_new" };
    }

    const config = await this.dreamStore.getConfig();
    const incomingPaths = normalizeCorePaths(input.relatedPaths);
    const incomingCombined = `${input.title}\n${input.content}`;

    const scoped = existingEntries.filter(
      (entry) =>
        (entry.status === "active" || entry.status === "stale")
        && entry.kind === input.kind
        && !isDreamExemptEntry(entry)
        && isSameBucketEntry(entry, input.scope, input.ctx),
    );
    if (scoped.length === 0) {
      return { decision: "insert_new" };
    }

    const preRanked = scoped
      .map((entry) => {
        const quickSim = computeMemorySemanticSimilarity(
          `${entry.title}\n${entry.overview ?? entry.abstract}`,
          incomingCombined,
        );
        const sharedPaths = countSharedCorePaths(incomingPaths, normalizeCorePaths(entry.relatedPaths));
        return { entry, quickSim, sharedPaths };
      })
      .sort((a, b) => (b.quickSim + b.sharedPaths * 0.08) - (a.quickSim + a.sharedPaths * 0.08))
      .slice(0, WRITE_TIME_TOP_CANDIDATES);

    let best: { entry: MemoryEntryIndexRecord; body: string; score: number; sharedPaths: number } | undefined;
    for (const candidate of preRanked) {
      const disk = await this.governanceStore.readEntryBody(candidate.entry.uri);
      const fullBody = disk?.body ?? candidate.entry.overview ?? candidate.entry.abstract;
      const exactScore = computeMemorySemanticSimilarity(`${candidate.entry.title}\n${fullBody}`, incomingCombined);
      if (!best || exactScore > best.score || (exactScore === best.score && candidate.sharedPaths > best.sharedPaths)) {
        best = {
          entry: candidate.entry,
          body: fullBody,
          score: exactScore,
          sharedPaths: candidate.sharedPaths,
        };
      }
    }

    if (!best) {
      return { decision: "insert_new" };
    }

    const nowMs = this.now();
    const existingText = `${best.entry.title}\n${best.body}`;
    const divergence = detectVersionOrThresholdDivergence(existingText, incomingCombined);
    const hasCriticalChange =
      hasMemoryPolarityOpposition(existingText, incomingCombined)
      || hasMemoryReversalDirective(incomingCombined)
      || divergence.versionChanged
      || divergence.thresholdChanged;

    // 1. 高相似且无极性/版本/阈值变化时确定性直并（0 LLM 开销）
    if (best.score >= config.autoMergeMin && !hasCriticalChange) {
      const nextTitle = input.title.length >= best.entry.title.length ? input.title : best.entry.title;
      const nextBody = input.content.length >= best.body.length ? input.content : best.body;
      const stored = await this.mergeIntoExistingEntry({
        existing: best.entry,
        existingBody: best.body,
        nextTitle,
        nextContent: nextBody,
        incomingPaths: input.relatedPaths,
        sourceCommit: input.sourceCommit,
        sourceRef: input.sourceRef,
      });
      await this.dreamStore.recordWriteTimeEvent({
        similarity: best.score,
        merged: true,
        tokensSaved: estimateTokens(`${input.title}\n${input.content}`),
        tokensUsed: 0,
        nowMs,
      });
      return { decision: "merge_into", entry: stored, score: best.score };
    }

    // 2. 灰区或共享核心代码路径叠加基础词元重合（>=0.18，避免同大文件互补规则误耗 LLM）：触发 1 次轻量 LLM 裁决
    const inGrayZone = best.score >= config.grayZoneMin || (best.sharedPaths > 0 && best.score >= 0.18);
    if (!inGrayZone) {
      return { decision: "insert_new" };
    }
    const histogramScore = best.sharedPaths > 0
      ? Math.max(best.score, Math.min(0.74, config.grayZoneMin + 0.05))
      : best.score;

    const pointers = await this.dreamStore.getRuntimePointers(nowMs);
    const target = pointers.todayUsedTokens < config.dailyTokenBudget
      ? await this.resolveModelTarget(config.model)
      : undefined;

    if (!target) {
      await this.dreamStore.recordWriteTimeEvent({
        similarity: histogramScore,
        merged: false,
        tokensUsed: 0,
        nowMs,
      });
      return { decision: "insert_new" };
    }

    const llmRes = await this.callJsonLlm({
      target,
      timeoutMs: this.writeLlmTimeoutMs,
      stage: "写入去重", maxTokens: 260,
      instructions: [
        "你是长期记忆写时去重裁判。判断新写入草稿与已有记忆的关系并仅返回 JSON：",
        '{"decision":"skip|merge_into|insert_new","mergedTitle":"可选融合标题","mergedContent":"可选融合正文","reason":"一句话依据"}',
        "- skip：新草稿信息已完全被已有记忆覆盖，无需重复入库；",
        "- merge_into：两者属同一议题的增量补充/细节完善，合并为 1 条高密度记忆（保留核心事实与路径，<=600字）；",
        "- insert_new：二者陈述独立事实或不同约束，应保留为新条目。",
      ].join("\n"),
      userPrompt: [
        `相似度=${best.score.toFixed(2)}，共享核心路径数=${best.sharedPaths}`,
        `【已有记忆】(${best.entry.id})\n标题：${best.entry.title}\n内容：${best.body.slice(0, 700)}`,
        "",
        `【待写入草稿】\n标题：${input.title}\n内容：${input.content.slice(0, 700)}`,
      ].join("\n"),
    });

    const decisionRaw = typeof llmRes.json?.decision === "string" ? llmRes.json.decision.trim() : "";
    if (decisionRaw === "skip") {
      await this.dreamStore.recordWriteTimeEvent({
        similarity: histogramScore,
        merged: true,
        tokensSaved: estimateTokens(`${input.title}\n${input.content}`),
        tokensUsed: llmRes.tokensUsed,
        nowMs,
      });
      return {
        decision: "skip",
        reason: typeof llmRes.json?.reason === "string" ? llmRes.json.reason : "信息已被已有记忆覆盖",
        existingEntryId: best.entry.id,
      };
    }

    if (decisionRaw === "merge_into") {
      const candidateTitleRaw = typeof llmRes.json?.mergedTitle === "string" ? llmRes.json.mergedTitle.trim() : "";
      const candidateBodyRaw = typeof llmRes.json?.mergedContent === "string" ? llmRes.json.mergedContent.trim() : "";
      const cleanBodyCheck = candidateBodyRaw ? redactWithSecretCount(candidateBodyRaw) : undefined;
      const mergedBody = cleanBodyCheck && cleanBodyCheck.meaningfulChars >= 4
        ? cleanBodyCheck.text.trim().slice(0, 6_000)
        : (input.content.length >= best.body.length ? input.content : best.body);
      const mergedTitle = candidateTitleRaw
        ? redactWithSecretCount(candidateTitleRaw).text.trim().slice(0, 120)
        : (input.title.length >= best.entry.title.length ? input.title : best.entry.title);

      const stored = await this.mergeIntoExistingEntry({
        existing: best.entry,
        existingBody: best.body,
        nextTitle: mergedTitle || best.entry.title,
        nextContent: mergedBody,
        incomingPaths: input.relatedPaths,
        sourceCommit: input.sourceCommit,
        sourceRef: input.sourceRef,
      });
      await this.dreamStore.recordWriteTimeEvent({
        similarity: histogramScore,
        merged: true,
        tokensSaved: estimateTokens(`${input.title}\n${input.content}`),
        tokensUsed: llmRes.tokensUsed,
        nowMs,
      });
      return { decision: "merge_into", entry: stored, score: best.score };
    }

    await this.dreamStore.recordWriteTimeEvent({
      similarity: histogramScore,
      merged: false,
      tokensUsed: llmRes.tokensUsed,
      nowMs,
    });
    return { decision: "insert_new" };
  }

  async getOverview(days = 14): Promise<DreamOverviewResponse> {
    const safeDays = Math.max(1, Math.min(90, Math.trunc(days)));
    const nowMs = this.now();
    const [snapshot, pointers, availableModels] = await Promise.all([
      this.dreamStore.getOverviewSnapshot(safeDays, nowMs),
      this.dreamStore.getRuntimePointers(nowMs),
      this.listAvailableModels(),
    ]);
    const targetModel = await this.resolveModelTarget(snapshot.config.model);

    const runtime: DreamRuntimeState = {
      running: Boolean(this.activeRun),
      ...(this.runningStage ? { runningStage: this.runningStage } : {}),
      ...(targetModel?.model ? { resolvedModel: targetModel.model } : {}),
      lastRunAt: pointers.lastRunAt,
      lastRunDurationMs: pointers.lastRunDurationMs,
      nextScheduledAt: snapshot.config.autoEnabled
        ? computeNextShanghaiScheduleIso(snapshot.config.scheduleTime, nowMs)
        : null,
      lastStatus: this.activeRun ? "running" : pointers.lastStatus,
      ...(this.lastError ? { lastError: this.lastError } : {}),
      todayUsedTokens: snapshot.todayUsedTokens,
      dailyBudgetTokens: snapshot.config.dailyTokenBudget,
    };

    return {
      config: snapshot.config,
      runtime,
      availableModels,
      kpi: snapshot.kpi,
      dailyTrend: snapshot.dailyTrend,
      similarityHistogram: snapshot.similarityHistogram,
      recentRuns: snapshot.recentRuns,
    };
  }

  async listRuns(limit = 20, offset = 0): Promise<DreamRunsListResponse> {
    return await this.dreamStore.listRuns(limit, offset);
  }

  private async enrichRunSyncState(run: DreamRunRecord): Promise<DreamRunRecord> {
    if (!Array.isArray(run.merges) || run.merges.length === 0) return run;
    await this.governanceStore.ensureLoaded();
    const enrichedMerges: DreamMergeRecord[] = [];
    for (const merge of run.merges) {
      const targetRec = merge.targetEntry?.id
        ? await this.governanceStore.getEntryById(merge.targetEntry.id)
        : undefined;
      const targetPending = Boolean(targetRec?.syncPending);
      let anySourcePending = false;
      const nextSources: DreamMergeEntrySnapshot[] = [];
      for (const src of merge.sourceEntries) {
        const srcRec = await this.governanceStore.getEntryById(src.id);
        const srcPending = Boolean(srcRec?.syncPending);
        if (srcPending) anySourcePending = true;
        nextSources.push({
          ...src,
          syncPending: srcPending,
        });
      }
      enrichedMerges.push({
        ...merge,
        syncPending: targetPending || anySourcePending,
        sourceEntries: nextSources,
        targetEntry: {
          ...merge.targetEntry,
          syncPending: targetPending,
        },
      });
    }
    return {
      ...run,
      merges: enrichedMerges,
    };
  }

  async getRun(runId: string): Promise<DreamRunRecord> {
    const found = await this.dreamStore.getRun(runId);
    if (!found) {
      throw new MemoryGovernanceError("找不到指定的梦境萃取批次", "dream_run_not_found", 404);
    }
    return await this.enrichRunSyncState(found);
  }

  async updateConfig(patch: Partial<DreamConfig>): Promise<DreamConfig> {
    return await this.dreamStore.updateConfig(patch);
  }

  async triggerRun(input?: {
    dryRun?: boolean;
    maxClusters?: number;
    scope?: MemoryScope;
    trigger?: DreamRunTrigger;
  }): Promise<{ run: DreamRunRecord }> {
    if (this.activeRun) {
      throw new MemoryGovernanceError("梦境萃取正在运行中，请勿重复触发", "dream_already_running", 409);
    }

    const promise = this.executeRun(input ?? {})
      .finally(() => {
        if (this.activeRun === promise) {
          this.activeRun = undefined;
          this.runningStage = undefined;
        }
      });
    this.activeRun = promise;
    const run = await promise;
    return { run: await this.enrichRunSyncState(run) };
  }

  private async discoverSemanticClustersForZeroPath(input: {
    eligible: MemoryEntryIndexRecord[];
    alreadyClusteredIds: Set<string>;
    grayZoneMin: number;
    maxNewClusters: number;
    modelTarget?: LightweightDistillModelTarget;
    budgetRemainingTokens: number;
    signal: AbortSignal;
    deadlineMs: number;
  }): Promise<{ clusters: CandidateCluster[]; tokensUsed: number }> {
    if (
      input.maxNewClusters <= 0
      || !input.modelTarget
      || input.budgetRemainingTokens <= 0
      || input.signal.aborted
    ) {
      return { clusters: [], tokensUsed: 0 };
    }

    // 针对无代码路径的同域同类型碎片按每批 10 条交轻量模型做主题语义分簇，避免被字面相似度漏拦
    const partitions = new Map<string, MemoryEntryIndexRecord[]>();
    for (const entry of input.eligible) {
      if (input.alreadyClusteredIds.has(entry.id) || isDreamExemptEntry(entry)) continue;
      if (normalizeCorePaths(entry.relatedPaths).size > 0) continue;
      const partKey = `${buildScopeBucketKey(entry.scope, entry)}::${entry.kind}`;
      const list = partitions.get(partKey) ?? [];
      list.push(entry);
      partitions.set(partKey, list);
    }

    const clusters: CandidateCluster[] = [];
    const claimedIds = new Set<string>(input.alreadyClusteredIds);
    let tokensUsed = 0;
    let batchCalls = 0;
    const MAX_BATCH_CALLS = 4;
    const BATCH_SIZE = 10;

    for (const part of partitions.values()) {
      if (part.length < DREAM_CLUSTER_MIN_SIZE) continue;
      for (let offset = 0; offset < part.length; offset += BATCH_SIZE) {
        if (
          clusters.length >= input.maxNewClusters
          || batchCalls >= MAX_BATCH_CALLS
          || input.budgetRemainingTokens - tokensUsed <= 0
          || input.signal.aborted
        ) {
          break;
        }
        const batch = part.slice(offset, offset + BATCH_SIZE).filter((e) => !claimedIds.has(e.id));
        if (batch.length < DREAM_CLUSTER_MIN_SIZE) continue;

        batchCalls += 1;
        const batchById = new Map(batch.map((e) => [e.id, e]));
        const itemsText = batch
          .map((e, i) => `[${i + 1}] id=${e.id} 标题：${e.title}｜摘要：${summarizeAbstract(e.overview ?? e.abstract, 200)}`)
          .join("\n");

        const llmRes = await this.callJsonLlm({
          target: input.modelTarget,
          timeoutMs: Math.min(15_000, Math.max(2_000, input.deadlineMs - this.now())),
          parentSignal: input.signal,
          stage: "语义分组", maxTokens: 360,
          instructions: [
            "你是长期记忆语义分簇助手。从同一作用域记忆列表中挑出围绕相同主题、互为补充或可精炼合并的记忆 ID 组（每组 2~8 条），仅输出 JSON：",
            '{"groups":[{"sourceIds":["id1","id2"],"reason":"主题依据"}]}',
            "- 严格禁止把不相关条目硬凑进同一组；没有明确可合并主题时输出 {\"groups\":[]}。",
            "- 每个 ID 最多只能出现在 1 个组中。",
          ].join("\n"),
          userPrompt: itemsText,
        });
        tokensUsed += llmRes.tokensUsed;

        const rawGroups = Array.isArray(llmRes.json?.groups) ? llmRes.json.groups : [];
        for (const rawGroup of rawGroups) {
          if (clusters.length >= input.maxNewClusters) break;
          if (!rawGroup || typeof rawGroup !== "object" || Array.isArray(rawGroup)) continue;
          const rawIds = (rawGroup as { sourceIds?: unknown }).sourceIds;
          if (!Array.isArray(rawIds)) continue;
          const selected: MemoryEntryIndexRecord[] = [];
          for (const rawId of rawIds) {
            if (typeof rawId !== "string") continue;
            const candidate = batchById.get(rawId.trim());
            if (!candidate || claimedIds.has(candidate.id) || isDreamExemptEntry(candidate)) continue;
            selected.push(candidate);
            claimedIds.add(candidate.id);
            if (selected.length >= DREAM_CLUSTER_MAX_SIZE) break;
          }
          if (selected.length < DREAM_CLUSTER_MIN_SIZE) {
            for (const s of selected) claimedIds.delete(s.id);
            continue;
          }

          const seed = selected[0]!;
          const sourceSimMap = new Map<string, number>();
          let simSum = 0;
          let maxSim = 0;
          for (const item of selected) {
            const rawSim = item.id === seed.id
              ? input.grayZoneMin
              : computeMemorySemanticSimilarity(
                  `${seed.title}\n${seed.overview ?? seed.abstract}`,
                  `${item.title}\n${item.overview ?? item.abstract}`,
                );
            const effectiveSim = Number(Math.max(input.grayZoneMin, rawSim).toFixed(4));
            sourceSimMap.set(item.id, effectiveSim);
            simSum += effectiveSim;
            if (effectiveSim > maxSim) maxSim = effectiveSim;
          }
          const avgSim = Number((simSum / selected.length).toFixed(4));
          clusters.push({
            scope: seed.scope,
            kind: seed.kind,
            entries: selected,
            avgSimilarity: avgSim,
            maxSimilarity: maxSim,
            sourceSimMap,
          });
        }
      }
    }

    return { clusters, tokensUsed };
  }

  private async synthesizeCluster(input: {
    cluster: CandidateCluster;
    bodies: Map<string, string>;
    config: DreamConfig;
    dryRun: boolean;
    modelTarget?: LightweightDistillModelTarget;
    budgetRemainingTokens: number;
    signal: AbortSignal;
    timeoutMsRemaining: number;
  }): Promise<{
    accepted: boolean;
    selectedEntries: MemoryEntryIndexRecord[];
    title: string;
    content: string;
    relatedPaths: string[];
    reason: string;
    tokensUsed: number;
  }> {
    const fallback = synthesizeDeterministicCrystal(input.cluster.entries, input.bodies);
    const isHighSimilarity = input.cluster.avgSimilarity >= input.config.autoMergeMin;

    if (input.dryRun || !input.modelTarget || input.budgetRemainingTokens <= 0) {
      if (!isHighSimilarity && !input.dryRun) {
        return {
          accepted: false,
          selectedEntries: [],
          ...fallback,
          reason: input.budgetRemainingTokens <= 0 ? "今日预算耗尽，保守跳过灰区簇" : "无可用轻量模型，保守跳过灰区簇",
          tokensUsed: 0,
        };
      }
      return {
        accepted: true,
        selectedEntries: input.cluster.entries,
        ...fallback,
        reason: input.dryRun
          ? `预演聚类（均相似 ${input.cluster.avgSimilarity.toFixed(2)}，含 ${input.cluster.entries.length} 条碎片）`
          : `高相似确定性直并（avg=${input.cluster.avgSimilarity.toFixed(2)} ≥ ${input.config.autoMergeMin.toFixed(2)}）`,
        tokensUsed: 0,
      };
    }

    const sourceSnippets = input.cluster.entries.map((e, idx) => {
      const body = (input.bodies.get(e.id) ?? e.overview ?? e.abstract).slice(0, 600);
      return `[${idx + 1}] id=${e.id} 标题：${e.title}\n路径：${e.relatedPaths.join(", ") || "无"}\n正文：${body}`;
    });

    const llmRes = await this.callJsonLlm({
      target: input.modelTarget,
      timeoutMs: Math.min(15_000, Math.max(2_000, input.timeoutMsRemaining)),
      parentSignal: input.signal,
      stage: "夜间整理 · " + input.cluster.scope, maxTokens: 460,
      instructions: [
        "你是长期记忆「梦境萃取器」。将同一作用域下的多条碎片蒸馏为 1 条高密度、无冗余的黄金记忆，仅返回 JSON：",
        '{"action":"merge|skip","selectedSourceIds":["id1","id2"],"title":"10~30字精炼标题","content":"高密度独立结论（保留全部关键约束、数字、路径，<=800字）","reason":"一句话合并或跳过依据"}',
        "- 若簇内全部条目或部分子集（>=2 条）主题相通、互为补充或渐进演化，请输出 action=merge，并在 selectedSourceIds 中精确列出入选合并的来源 ID（未入选的独立条将原样保留）；",
        "- 仅当任意两条都互不相干且合并会损失细节时才输出 action=skip。",
      ].join("\n"),
      userPrompt: [
        `作用域=${input.cluster.scope}，类型=${input.cluster.kind}，均相似=${input.cluster.avgSimilarity.toFixed(2)}`,
        ...sourceSnippets,
      ].join("\n\n"),
    });

    const actionRaw = typeof llmRes.json?.action === "string" ? llmRes.json.action.trim() : "";
    if (actionRaw === "skip") {
      return {
        accepted: false,
        selectedEntries: [],
        ...fallback,
        reason: typeof llmRes.json?.reason === "string" ? llmRes.json.reason : "轻量模型判定无需合并",
        tokensUsed: llmRes.tokensUsed,
      };
    }

    if (actionRaw === "merge") {
      const entryById = new Map(input.cluster.entries.map((e) => [e.id, e]));
      const rawSelected = llmRes.json?.selectedSourceIds;
      let selectedEntries = input.cluster.entries;
      if (Array.isArray(rawSelected) && rawSelected.length > 0) {
        const picked: MemoryEntryIndexRecord[] = [];
        const seen = new Set<string>();
        for (const rawId of rawSelected) {
          if (typeof rawId !== "string") continue;
          const match = entryById.get(rawId.trim());
          if (!match || seen.has(match.id) || isDreamExemptEntry(match)) continue;
          seen.add(match.id);
          picked.push(match);
        }
        if (picked.length < DREAM_CLUSTER_MIN_SIZE) {
          return {
            accepted: false,
            selectedEntries: [],
            ...fallback,
            reason: "精选合并入选来源不足 2 条，跳过本簇",
            tokensUsed: llmRes.tokensUsed,
          };
        }
        selectedEntries = picked;
      }

      const selectedFallback = synthesizeDeterministicCrystal(selectedEntries, input.bodies);
      const rawTitle = typeof llmRes.json?.title === "string" ? llmRes.json.title.trim() : "";
      const rawContent = typeof llmRes.json?.content === "string" ? llmRes.json.content.trim() : "";
      const cleanBody = rawContent ? redactWithSecretCount(rawContent) : undefined;
      if (cleanBody && cleanBody.meaningfulChars >= 4) {
        return {
          accepted: true,
          selectedEntries,
          title: (rawTitle ? redactWithSecretCount(rawTitle).text.trim() : selectedFallback.title).slice(0, 120)
            || selectedFallback.title,
          content: cleanBody.text.trim().slice(0, 6_000),
          relatedPaths: selectedFallback.relatedPaths,
          reason: typeof llmRes.json?.reason === "string" && llmRes.json.reason.trim()
            ? llmRes.json.reason.trim().slice(0, 200)
            : `轻量模型核验精选合并（${selectedEntries.length}/${input.cluster.entries.length} 条）`,
          tokensUsed: llmRes.tokensUsed,
        };
      }
    }

    // LLM 超时或输出不可解析：高相似簇降级为确定性直并，灰区簇保守跳过
    if (isHighSimilarity) {
      return {
        accepted: true,
        selectedEntries: input.cluster.entries,
        ...fallback,
        reason: `高相似确定性直并（模型响应兜底，avg=${input.cluster.avgSimilarity.toFixed(2)}）`,
        tokensUsed: llmRes.tokensUsed,
      };
    }
    return {
      accepted: false,
      selectedEntries: [],
      ...fallback,
      reason: "灰区模型响应不可用，保守跳过",
      tokensUsed: llmRes.tokensUsed,
    };
  }

  private async executeRun(input: {
    dryRun?: boolean;
    maxClusters?: number;
    scope?: MemoryScope;
    trigger?: DreamRunTrigger;
  }): Promise<DreamRunRecord> {
    await Promise.all([this.dreamStore.ensureLoaded(), this.governanceStore.ensureLoaded()]);
    const startedMs = this.now();
    const runId = `dream_${formatShanghaiDayKey(startedMs).replace(/-/g, "")}_${randomUUID().slice(0, 8)}`;
    const config = await this.dreamStore.getConfig();
    const pointers = await this.dreamStore.getRuntimePointers(startedMs);
    const dryRun = input.dryRun === true;
    const trigger: DreamRunTrigger = input.trigger ?? "manual";

    const runController = new AbortController();
    const onDisposeAbort = () => runController.abort();
    this.abortController.signal.addEventListener("abort", onDisposeAbort, { once: true });
    const deadlineMs = startedMs + this.runTimeoutMs;
    const runTimer = setTimeout(() => runController.abort(), this.runTimeoutMs);
    runTimer.unref?.();

    const targetModel = await this.resolveModelTarget(config.model);
    const modelName = targetModel?.model || config.model;
    const merges: DreamMergeRecord[] = [];
    const similaritySamples: Array<{ similarity: number; merged: boolean }> = [];
    let scannedCount = 0;
    let clusterCount = 0;
    let tokensUsed = 0;
    let estimatedTokensSaved = 0;
    let archivedSources = 0;
    let runError: string | undefined;

    try {
      this.runningStage = "扫描活跃记忆";
      const allowedScopes = input.scope ? new Set<MemoryScope>([input.scope]) : new Set<MemoryScope>(config.scopes);
      const allEntries = await this.governanceStore.listEntries();
      const eligible = allEntries
        .filter((e) => e.status === "active" && !isDreamExemptEntry(e) && allowedScopes.has(e.scope))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, DREAM_MAX_SCAN_ENTRIES);
      scannedCount = eligible.length;

      this.runningStage = "零 LLM 粗聚类";
      const maxClusters = Math.max(
        1,
        Math.min(
          DREAM_MAX_CLUSTERS_HARD_CAP,
          typeof input.maxClusters === "number" && Number.isFinite(input.maxClusters)
            ? Math.trunc(input.maxClusters)
            : config.maxClustersPerRun,
        ),
      );
      const clusters = clusterDreamCandidates({
        entries: eligible,
        grayZoneMin: config.grayZoneMin,
        maxClusters,
      });

      if (!dryRun && clusters.length < maxClusters) {
        this.runningStage = "无路径记忆语义主题分簇";
        const clusteredIds = new Set<string>();
        for (const c of clusters) {
          for (const e of c.entries) clusteredIds.add(e.id);
        }
        const semanticRes = await this.discoverSemanticClustersForZeroPath({
          eligible,
          alreadyClusteredIds: clusteredIds,
          grayZoneMin: config.grayZoneMin,
          maxNewClusters: maxClusters - clusters.length,
          modelTarget: targetModel,
          budgetRemainingTokens: Math.max(0, config.dailyTokenBudget - (pointers.todayUsedTokens + tokensUsed)),
          signal: runController.signal,
          deadlineMs,
        });
        tokensUsed += semanticRes.tokensUsed;
        clusters.push(...semanticRes.clusters);
      }

      clusterCount = clusters.length;

      for (let idx = 0; idx < clusters.length; idx += 1) {
        if (runController.signal.aborted) {
          runError = "梦境萃取已达到单次 120s 超时或服务关闭上限";
          break;
        }
        const cluster = clusters[idx]!;
        this.runningStage = `蒸馏聚类 ${idx + 1}/${clusters.length}`;

        const bodies = new Map<string, string>();
        for (const src of cluster.entries) {
          const disk = await this.governanceStore.readEntryBody(src.uri);
          const body = disk?.body ?? src.overview ?? src.abstract;
          bodies.set(src.id, body);
        }

        const budgetRemaining = Math.max(0, config.dailyTokenBudget - (pointers.todayUsedTokens + tokensUsed));
        const synth = await this.synthesizeCluster({
          cluster,
          bodies,
          config,
          dryRun,
          modelTarget: targetModel,
          budgetRemainingTokens: budgetRemaining,
          signal: runController.signal,
          timeoutMsRemaining: Math.max(1_000, deadlineMs - this.now()),
        });
        tokensUsed += synth.tokensUsed;

        if (!synth.accepted || synth.selectedEntries.length < DREAM_CLUSTER_MIN_SIZE) {
          similaritySamples.push({ similarity: cluster.avgSimilarity, merged: false });
          continue;
        }

        const selectedEntries = synth.selectedEntries;
        let sourceTokensTotal = 0;
        for (const src of selectedEntries) {
          const body = bodies.get(src.id) ?? src.overview ?? src.abstract;
          sourceTokensTotal += estimateTokens(`${src.title}\n${body}`);
        }
        const crystalTokens = estimateTokens(`${synth.title}\n${synth.content}`);
        const savedTokensEstimate = Math.max(0, sourceTokensTotal - crystalTokens);
        const nowMs = this.now();
        const nowIso = new Date(nowMs).toISOString();
        const mergeId = `mrg_${randomUUID().replace(/-/g, "").slice(0, 10)}`;

        const sourceSnapshots: DreamMergeEntrySnapshot[] = selectedEntries.map((src) => ({
          id: src.id,
          uri: src.uri,
          title: src.title,
          scope: src.scope,
          kind: src.kind,
          similarity: cluster.sourceSimMap.get(src.id) ?? cluster.avgSimilarity,
          abstract: src.abstract,
          body: summarizeAbstract(bodies.get(src.id) ?? src.abstract, 400),
          relatedPaths: [...src.relatedPaths],
          createdAt: src.createdAt,
        }));

        const clusterAvgSimilarity = Number(
          (
            sourceSnapshots.reduce((sum, s) => sum + (s.similarity ?? cluster.avgSimilarity), 0)
            / sourceSnapshots.length
          ).toFixed(4),
        );
        const clusterMaxSimilarity = Number(
          sourceSnapshots.reduce((mx, s) => Math.max(mx, s.similarity ?? cluster.avgSimilarity), 0).toFixed(4),
        );

        if (dryRun) {
          merges.push({
            mergeId,
            scope: cluster.scope,
            kind: cluster.kind,
            avgSimilarity: clusterAvgSimilarity,
            maxSimilarity: clusterMaxSimilarity,
            sourceEntries: sourceSnapshots,
            targetEntry: {
              id: `preview_${mergeId}`,
              title: synth.title,
              scope: cluster.scope,
              kind: cluster.kind,
              abstract: summarizeAbstract(synth.content, 180),
              body: synth.content,
              relatedPaths: synth.relatedPaths,
              createdAt: nowIso,
            },
            savedTokensEstimate,
            reason: synth.reason,
            rolledBack: false,
          });
          archivedSources += sourceSnapshots.length;
          estimatedTokensSaved += savedTokensEstimate;
          continue;
        }

        const seed = selectedEntries[0]!;
        const crystal = await this.writeCrystalEntry(
          {
            ...(seed.projectId ? { projectId: seed.projectId } : {}),
            ...(seed.groupId ? { groupId: seed.groupId } : {}),
            ...(seed.botId ? { botId: seed.botId } : {}),
          },
          {
            scope: cluster.scope,
            kind: cluster.kind,
            title: synth.title,
            content: synth.content,
            relatedPaths: synth.relatedPaths,
            sourceRef: `dream:${runId}:${mergeId}`,
          },
        );

        const purgeAtIso = new Date(nowMs + config.retentionDays * DAY_MS).toISOString();
        let anySyncPending = Boolean(crystal.syncPending);
        for (let srcIdx = 0; srcIdx < selectedEntries.length; srcIdx += 1) {
          const src = selectedEntries[srcIdx]!;
          // 双重校验：置顶与宪法规则严禁被软归档
          if (isDreamExemptEntry(src)) continue;
          const srcBody = bodies.get(src.id) ?? src.overview ?? src.abstract;
          let updatedSrc = await this.governanceStore.writeEntry(
            {
              ...src,
              version: src.version + 1,
              status: "superseded",
              pinned: false,
              supersededById: crystal.id,
              purgeAt: purgeAtIso,
              syncPending: false,
              updatedAt: nowIso,
            },
            srcBody,
          );
          let srcSyncPending = false;
          if (this.canAccessRemoteUri(updatedSrc.uri)) {
            await this.client
              .setTags({
                uri: updatedSrc.uri,
                tags: buildMemoryTags(toFrontmatterMeta(updatedSrc)),
                mode: "replace",
              })
              .catch(async () => {
                srcSyncPending = true;
                updatedSrc = await this.governanceStore.writeEntry(
                  { ...updatedSrc, syncPending: true },
                  srcBody,
                );
              });
          } else {
            srcSyncPending = true;
            updatedSrc = await this.governanceStore.writeEntry(
              { ...updatedSrc, syncPending: true },
              srcBody,
            );
          }
          if (srcSyncPending) {
            anySyncPending = true;
            sourceSnapshots[srcIdx] = { ...sourceSnapshots[srcIdx]!, syncPending: true };
          }
        }
        this.invalidateSearchCache();

        merges.push({
          mergeId,
          scope: cluster.scope,
          kind: cluster.kind,
          avgSimilarity: clusterAvgSimilarity,
          maxSimilarity: clusterMaxSimilarity,
          sourceEntries: sourceSnapshots,
          targetEntry: {
            id: crystal.id,
            uri: crystal.uri,
            title: crystal.title,
            scope: crystal.scope,
            kind: crystal.kind,
            abstract: crystal.abstract,
            body: synth.content,
            relatedPaths: [...crystal.relatedPaths],
            createdAt: crystal.createdAt,
            syncPending: Boolean(crystal.syncPending),
          },
          savedTokensEstimate,
          reason: synth.reason,
          rolledBack: false,
          syncPending: anySyncPending,
        });
        similaritySamples.push({ similarity: clusterAvgSimilarity, merged: true });
        archivedSources += sourceSnapshots.length;
        estimatedTokensSaved += savedTokensEstimate;
      }
    } catch (error) {
      runError = error instanceof Error ? error.message : String(error);
      this.lastError = runError;
    } finally {
      clearTimeout(runTimer);
      this.abortController.signal.removeEventListener("abort", onDisposeAbort);
    }

    const finishedMs = this.now();
    const avgSimilarity = merges.length > 0
      ? Number((merges.reduce((sum, m) => sum + m.avgSimilarity, 0) / merges.length).toFixed(4))
      : null;

    const runRecord: DreamRunRecord = {
      runId,
      trigger,
      status: runError && merges.length === 0 ? "failed" : runError ? "partial" : "completed",
      dryRun,
      startedAt: new Date(startedMs).toISOString(),
      finishedAt: new Date(finishedMs).toISOString(),
      durationMs: Math.max(1, finishedMs - startedMs),
      model: modelName,
      scannedCount,
      clusterCount,
      mergedClusters: merges.length,
      archivedSources,
      writeTimeDeduped: 0,
      estimatedTokensSaved,
      tokensUsed,
      avgSimilarity,
      rolledBack: false,
      merges,
      ...(runError ? { error: runError } : {}),
    };

    if (!runError) {
      this.lastError = undefined;
    }

    if (!dryRun) {
      await this.dreamStore.recordRun(runRecord, similaritySamples);
    }
    return runRecord;
  }

  private async revertMergeEntries(merge: DreamMergeRecord): Promise<number> {
    if (merge.rolledBack) return 0;
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    let restoredCount = 0;

    for (const src of merge.sourceEntries) {
      const existing = await this.governanceStore.getEntryById(src.id);
      if (!existing) continue;
      if (existing.status !== "superseded" && existing.status !== "forgotten") continue;

      const disk = await this.governanceStore.readEntryBody(existing.uri);
      const body = disk?.body ?? existing.overview ?? existing.abstract ?? src.body ?? src.title;
      const nextRecord: MemoryEntryIndexRecord = {
        ...existing,
        version: existing.version + 1,
        status: "active",
        updatedAt: nowIso,
      };
      delete nextRecord.forgottenAt;
      delete nextRecord.purgeAt;
      delete nextRecord.supersededById;

      let saved = await this.governanceStore.writeEntry(
        { ...nextRecord, syncPending: false },
        body,
      );
      restoredCount += 1;

      if (this.canAccessRemoteUri(saved.uri)) {
        const updatedDisk = await this.governanceStore.readEntryBody(saved.uri);
        await this.client
          .writeContent({
            uri: saved.uri,
            content: updatedDisk?.raw ?? body,
            mode: "replace",
            wait: false,
            tags: buildMemoryTags(toFrontmatterMeta(saved)),
            tagMode: "replace",
          })
          .catch(async () => {
            saved = await this.governanceStore.writeEntry({ ...saved, syncPending: true }, body);
          });
      } else {
        saved = await this.governanceStore.writeEntry({ ...saved, syncPending: true }, body);
      }
    }

    const crystal = await this.governanceStore.getEntryById(merge.targetEntry.id);
    if (crystal && crystal.status !== "forgotten" && crystal.status !== "superseded") {
      const crystalDisk = await this.governanceStore.readEntryBody(crystal.uri);
      const crystalBody = crystalDisk?.body ?? crystal.overview ?? crystal.abstract;
      let retired = await this.governanceStore.writeEntry(
        {
          ...crystal,
          version: crystal.version + 1,
          status: "forgotten",
          pinned: false,
          forgottenAt: nowIso,
          purgeAt: new Date(nowMs + TRASH_RETENTION_MS).toISOString(),
          syncPending: false,
          updatedAt: nowIso,
        },
        crystalBody,
      );
      if (this.canAccessRemoteUri(retired.uri)) {
        await this.client
          .setTags({
            uri: retired.uri,
            tags: buildMemoryTags(toFrontmatterMeta(retired)),
            mode: "replace",
          })
          .catch(async () => {
            retired = await this.governanceStore.writeEntry(
              { ...retired, syncPending: true },
              crystalBody,
            );
          });
      } else {
        retired = await this.governanceStore.writeEntry(
          { ...retired, syncPending: true },
          crystalBody,
        );
      }
    }

    return restoredCount;
  }

  async rollbackMerge(mergeId: string): Promise<DreamRollbackResponse> {
    await this.governanceStore.ensureLoaded();
    const found = await this.dreamStore.findRunAndMergeByMergeId(mergeId);
    if (!found) {
      throw new MemoryGovernanceError("找不到对应的梦境合并记录", "dream_merge_not_found", 404);
    }
    if (found.merge.rolledBack) {
      return { ok: true, restoredCount: 0 };
    }
    const restoredCount = await this.revertMergeEntries(found.merge);
    await this.dreamStore.markRollbackPersisted({
      runId: found.run.runId,
      mergeIds: [mergeId],
      nowMs: this.now(),
    });
    this.invalidateSearchCache();
    return { ok: true, restoredCount };
  }

  async rollbackRun(runId: string): Promise<DreamRollbackResponse> {
    await this.governanceStore.ensureLoaded();
    const run = await this.dreamStore.getRun(runId);
    if (!run) {
      throw new MemoryGovernanceError("找不到指定的梦境萃取批次", "dream_run_not_found", 404);
    }
    if (run.rolledBack) {
      return { ok: true, restoredCount: 0 };
    }
    let restoredCount = 0;
    const revertedIds: string[] = [];
    for (const merge of run.merges ?? []) {
      if (merge.rolledBack) continue;
      restoredCount += await this.revertMergeEntries(merge);
      revertedIds.push(merge.mergeId);
    }
    if (revertedIds.length > 0) {
      await this.dreamStore.markRollbackPersisted({
        runId: run.runId,
        mergeIds: revertedIds,
        nowMs: this.now(),
      });
    }
    this.invalidateSearchCache();
    return { ok: true, restoredCount };
  }
}
