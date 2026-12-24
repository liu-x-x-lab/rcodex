import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { MemoryScope } from "./memory-bridge-types.js";
import { MemoryGovernanceError } from "./memory-governance-types.js";
import {
  createEmptySimilarityHistogram,
  DEFAULT_DREAM_CONFIG,
  DREAM_MAX_CLUSTERS_HARD_CAP,
  DREAM_RETENTION_MAX_DAYS,
  DREAM_RUNS_MAX_COUNT,
  DREAM_VALID_SCOPES,
  type DreamConfig,
  type DreamDailyBucketInternal,
  type DreamDailyTrendItem,
  type DreamKpiOverview,
  type DreamMergeRecord,
  type DreamRunRecord,
  type DreamSimilarityBucket,
} from "./memory-dream-types.js";

const DREAM_CONFIG_FILE = "dream-config.json";
const DREAM_RUNS_FILE = "dream-runs.jsonl";
const DREAM_DAILY_STATS_FILE = "dream-daily-stats.json";
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

interface DreamStatsTotals {
  totalRuns: number;
  totalMergedClusters: number;
  totalArchivedSources: number;
  totalWriteTimeDeduped: number;
  estimatedTokensSaved: number;
  similaritySum: number;
  similarityWeight: number;
  conflictBlockedCount: number;
  rollbackCount: number;
}

interface DreamDailyStatsFile {
  version: 1;
  updatedAt: string;
  lastScheduledDayKey?: string;
  incrementalWritesSinceLastDream: number;
  totals: DreamStatsTotals;
  similarityHistogram: DreamSimilarityBucket[];
  days: Record<string, DreamDailyBucketInternal>;
}

function emptyStatsTotals(): DreamStatsTotals {
  return {
    totalRuns: 0,
    totalMergedClusters: 0,
    totalArchivedSources: 0,
    totalWriteTimeDeduped: 0,
    estimatedTokensSaved: 0,
    similaritySum: 0,
    similarityWeight: 0,
    conflictBlockedCount: 0,
    rollbackCount: 0,
  };
}

function emptyDailyStatsFile(nowIso = new Date().toISOString()): DreamDailyStatsFile {
  return {
    version: 1,
    updatedAt: nowIso,
    incrementalWritesSinceLastDream: 0,
    totals: emptyStatsTotals(),
    similarityHistogram: createEmptySimilarityHistogram(),
    days: {},
  };
}

/** 按 Asia/Shanghai 时区格式化自然日键（YYYY-MM-DD）。 */
export function formatShanghaiDayKey(now: Date | number = Date.now()): string {
  const ms = typeof now === "number" ? now : now.getTime();
  return new Date(ms + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
}

/** 返回 Asia/Shanghai 时区下当前小时与分钟。 */
export function getShanghaiHourMinute(now: Date | number = Date.now()): { hour: number; minute: number } {
  const ms = typeof now === "number" ? now : now.getTime();
  const d = new Date(ms + SHANGHAI_OFFSET_MS);
  return { hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}

/** 基于最近 N 个 Asia/Shanghai 自然日构造连续日期键序列（旧 → 新）。 */
export function listRecentShanghaiDayKeys(days: number, nowMs = Date.now()): string[] {
  const safeDays = Math.max(1, Math.min(DREAM_RETENTION_MAX_DAYS, Math.trunc(days)));
  const result: string[] = [];
  for (let i = safeDays - 1; i >= 0; i -= 1) {
    result.push(formatShanghaiDayKey(nowMs - i * DAY_MS));
  }
  return result;
}

/** 计算下一次 Asia/Shanghai 每日计划入梦时间戳（ISO 字符串）。 */
export function computeNextShanghaiScheduleIso(scheduleTime: string, nowMs = Date.now()): string {
  const match = scheduleTime.match(/^(\d{2}):(\d{2})$/);
  const hh = match ? Number(match[1]) : 3;
  const mm = match ? Number(match[2]) : 0;
  const shNow = new Date(nowMs + SHANGHAI_OFFSET_MS);
  const year = shNow.getUTCFullYear();
  const month = shNow.getUTCMonth();
  const day = shNow.getUTCDate();
  const todayTargetUtcMs = Date.UTC(year, month, day, hh, mm, 0, 0) - SHANGHAI_OFFSET_MS;
  const nextUtcMs = todayTargetUtcMs > nowMs ? todayTargetUtcMs : todayTargetUtcMs + DAY_MS;
  return new Date(nextUtcMs).toISOString();
}

function clampFinite(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

function sanitizeNonNegNum(val: unknown): number {
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : 0;
}

function sanitizeNonNegInt(val: unknown): number {
  return Math.trunc(sanitizeNonNegNum(val));
}

export function normalizeDreamConfig(
  raw: Partial<DreamConfig> | undefined,
  base: DreamConfig = DEFAULT_DREAM_CONFIG,
  strictValidation = false,
): DreamConfig {
  const obj = raw ?? {};
  const autoEnabled = typeof obj.autoEnabled === "boolean" ? obj.autoEnabled : base.autoEnabled;
  const idleOnly = typeof obj.idleOnly === "boolean" ? obj.idleOnly : base.idleOnly;

  let scheduleTime = base.scheduleTime;
  let scheduleHour = base.scheduleHour;
  if (typeof obj.scheduleTime === "string") {
    const trimmed = obj.scheduleTime.trim();
    const m = trimmed.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    if (!m) {
      if (strictValidation) {
        throw new MemoryGovernanceError("scheduleTime 必须为 HH:MM 格式", "memory_invalid_params", 400);
      }
    } else {
      scheduleHour = Number(m[1]);
      scheduleTime = `${String(scheduleHour).padStart(2, "0")}:${m[2]}`;
    }
  } else if (typeof obj.scheduleHour === "number") {
    if (strictValidation && (!Number.isFinite(obj.scheduleHour) || obj.scheduleHour < 0 || obj.scheduleHour > 23)) {
      throw new MemoryGovernanceError("scheduleHour 必须在 0~23 之间", "memory_invalid_params", 400);
    }
    scheduleHour = Math.trunc(clampFinite(obj.scheduleHour, 0, 23, base.scheduleHour));
    scheduleTime = `${String(scheduleHour).padStart(2, "0")}:00`;
  }

  let grayZoneMin = base.grayZoneMin;
  if (typeof obj.grayZoneMin === "number") {
    if (strictValidation && (!Number.isFinite(obj.grayZoneMin) || obj.grayZoneMin < 0.25 || obj.grayZoneMin > 0.85)) {
      throw new MemoryGovernanceError("grayZoneMin 必须在 0.25~0.85 之间", "memory_invalid_params", 400);
    }
    grayZoneMin = Number(clampFinite(obj.grayZoneMin, 0.25, 0.85, base.grayZoneMin).toFixed(2));
  }

  let autoMergeMin = base.autoMergeMin;
  if (typeof obj.autoMergeMin === "number") {
    if (strictValidation && (!Number.isFinite(obj.autoMergeMin) || obj.autoMergeMin < 0.7 || obj.autoMergeMin > 0.98)) {
      throw new MemoryGovernanceError("autoMergeMin 必须在 0.70~0.98 之间", "memory_invalid_params", 400);
    }
    autoMergeMin = Number(clampFinite(obj.autoMergeMin, 0.7, 0.98, base.autoMergeMin).toFixed(2));
  }

  if (autoMergeMin < grayZoneMin + 0.05) {
    if (strictValidation) {
      throw new MemoryGovernanceError("autoMergeMin 必须至少比 grayZoneMin 高 0.05", "memory_invalid_params", 400);
    }
    autoMergeMin = Number(Math.min(0.98, grayZoneMin + 0.05).toFixed(2));
  }

  if (
    strictValidation
    && typeof obj.maxClustersPerRun === "number"
    && (!Number.isFinite(obj.maxClustersPerRun) || obj.maxClustersPerRun < 1 || obj.maxClustersPerRun > DREAM_MAX_CLUSTERS_HARD_CAP)
  ) {
    throw new MemoryGovernanceError(
      `maxClustersPerRun 必须在 1~${DREAM_MAX_CLUSTERS_HARD_CAP} 之间`,
      "memory_invalid_params",
      400,
    );
  }
  const maxClustersPerRun = Math.trunc(
    clampFinite(obj.maxClustersPerRun, 1, DREAM_MAX_CLUSTERS_HARD_CAP, base.maxClustersPerRun),
  );

  if (
    strictValidation
    && typeof obj.minIncrementalTrigger === "number"
    && (!Number.isFinite(obj.minIncrementalTrigger) || obj.minIncrementalTrigger < 1 || obj.minIncrementalTrigger > 500)
  ) {
    throw new MemoryGovernanceError("minIncrementalTrigger 必须在 1~500 之间", "memory_invalid_params", 400);
  }
  const minIncrementalTrigger = Math.trunc(
    clampFinite(obj.minIncrementalTrigger, 1, 500, base.minIncrementalTrigger),
  );

  if (
    strictValidation
    && typeof obj.dailyTokenBudget === "number"
    && (!Number.isFinite(obj.dailyTokenBudget) || obj.dailyTokenBudget < 10_000 || obj.dailyTokenBudget > 2_000_000)
  ) {
    throw new MemoryGovernanceError("dailyTokenBudget 必须在 10,000~2,000,000 之间", "memory_invalid_params", 400);
  }
  const dailyTokenBudget = Math.trunc(
    clampFinite(obj.dailyTokenBudget, 10_000, 2_000_000, base.dailyTokenBudget),
  );

  if (
    strictValidation
    && typeof obj.retentionDays === "number"
    && (!Number.isFinite(obj.retentionDays) || obj.retentionDays < 7 || obj.retentionDays > DREAM_RETENTION_MAX_DAYS)
  ) {
    throw new MemoryGovernanceError(
      `retentionDays 必须在 7~${DREAM_RETENTION_MAX_DAYS} 之间`,
      "memory_invalid_params",
      400,
    );
  }
  const retentionDays = Math.trunc(
    clampFinite(obj.retentionDays, 7, DREAM_RETENTION_MAX_DAYS, base.retentionDays),
  );

  let model = base.model;
  if (obj.model !== undefined) {
    if (obj.model === null) {
      model = "";
    } else if (typeof obj.model !== "string") {
      if (strictValidation) {
        throw new MemoryGovernanceError("model 必须为字符串或空字符串", "memory_invalid_params", 400);
      }
    } else {
      const trimmed = obj.model.trim();
      model = trimmed.length === 0 ? "" : trimmed.slice(0, 120);
    }
  }

  let scopes = base.scopes;
  if (obj.scopes !== undefined) {
    if (!Array.isArray(obj.scopes)) {
      if (strictValidation) {
        throw new MemoryGovernanceError("scopes 必须为作用域数组", "memory_invalid_params", 400);
      }
    } else {
      const validSet = new Set<string>(DREAM_VALID_SCOPES);
      const filtered = [...new Set(obj.scopes.filter((s): s is MemoryScope => typeof s === "string" && validSet.has(s)))];
      if (strictValidation && filtered.length === 0) {
        throw new MemoryGovernanceError("scopes 至少保留一个有效作用域", "memory_invalid_params", 400);
      }
      if (filtered.length > 0) {
        scopes = filtered;
      }
    }
  }

  return {
    autoEnabled,
    scheduleTime,
    scheduleHour,
    minIncrementalTrigger,
    idleOnly,
    grayZoneMin,
    autoMergeMin,
    maxClustersPerRun,
    model,
    dailyTokenBudget,
    retentionDays,
    scopes: [...scopes],
  };
}

async function atomicWriteFile0600(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  await fs.chmod(tmpPath, 0o600).catch(() => undefined);
  await fs.rename(tmpPath, filePath);
  await fs.chmod(filePath, 0o600).catch(() => undefined);
}

function summarizeRunForList(run: DreamRunRecord): DreamRunRecord {
  const { merges: _merges, ...summary } = run;
  return { ...summary };
}

/**
 * 梦境记忆萃取持久化存储（全部 0600 原子写 + 严格容量上限）：
 * - dream-config.json：策略护栏配置；
 * - dream-runs.jsonl：保留最近 90 天 / 最多 180 次执行明细；
 * - dream-daily-stats.json：按 Asia/Shanghai 自然日预聚合（保留 90 天），保障概览查询 O(1) 零全库扫描。
 */
export class MemoryDreamStore {
  readonly cacheRootDir: string;
  readonly configFilePath: string;
  readonly runsFilePath: string;
  readonly dailyStatsFilePath: string;

  private loaded = false;
  private loadingPromise?: Promise<void>;
  private writeChain: Promise<void> = Promise.resolve();
  private config: DreamConfig = { ...DEFAULT_DREAM_CONFIG, scopes: [...DEFAULT_DREAM_CONFIG.scopes] };
  private runs: DreamRunRecord[] = [];
  private runsById = new Map<string, DreamRunRecord>();
  private mergeIndex = new Map<string, { runId: string; mergeIndex: number }>();
  private dailyStats: DreamDailyStatsFile = emptyDailyStatsFile();

  constructor(dataDir: string) {
    this.cacheRootDir = path.join(dataDir, "memory-cache");
    this.configFilePath = path.join(this.cacheRootDir, DREAM_CONFIG_FILE);
    this.runsFilePath = path.join(this.cacheRootDir, DREAM_RUNS_FILE);
    this.dailyStatsFilePath = path.join(this.cacheRootDir, DREAM_DAILY_STATS_FILE);
  }

  private enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.writeChain.catch(() => undefined).then(fn);
    this.writeChain = run.then(() => undefined, () => undefined);
    return run;
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (!this.loadingPromise) {
      this.loadingPromise = this.loadFromDisk()
        .then(() => {
          this.loaded = true;
        })
        .finally(() => {
          this.loadingPromise = undefined;
        });
    }
    await this.loadingPromise;
  }

  private async loadFromDisk(): Promise<void> {
    await fs.mkdir(this.cacheRootDir, { recursive: true, mode: 0o700 });

    const configRaw = await fs.readFile(this.configFilePath, "utf8").catch(() => undefined);
    if (configRaw) {
      try {
        const parsed = JSON.parse(configRaw) as Partial<DreamConfig>;
        this.config = normalizeDreamConfig(parsed, DEFAULT_DREAM_CONFIG, false);
      } catch {
        this.config = { ...DEFAULT_DREAM_CONFIG, scopes: [...DEFAULT_DREAM_CONFIG.scopes] };
      }
    }

    const runsRaw = await fs.readFile(this.runsFilePath, "utf8").catch(() => undefined);
    if (runsRaw) {
      const parsedRuns: DreamRunRecord[] = [];
      for (const line of runsRaw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const item = JSON.parse(trimmed) as DreamRunRecord;
          if (item && typeof item.runId === "string" && typeof item.startedAt === "string") {
            parsedRuns.push(item);
          }
        } catch {
          // 跳过损坏行，保证其余梦境日志可读
        }
      }
      this.replaceBoundedRuns(parsedRuns);
    }

    const statsRaw = await fs.readFile(this.dailyStatsFilePath, "utf8").catch(() => undefined);
    if (statsRaw) {
      try {
        const parsed = JSON.parse(statsRaw) as Partial<DreamDailyStatsFile>;
        this.dailyStats = this.sanitizeStatsFile(parsed);
      } catch {
        this.dailyStats = emptyDailyStatsFile();
      }
    }
  }

  private sanitizeStatsFile(parsed: Partial<DreamDailyStatsFile>): DreamDailyStatsFile {
    const base = emptyDailyStatsFile(typeof parsed.updatedAt === "string" ? parsed.updatedAt : undefined);
    if (typeof parsed.lastScheduledDayKey === "string") {
      base.lastScheduledDayKey = parsed.lastScheduledDayKey;
    }
    base.incrementalWritesSinceLastDream = sanitizeNonNegInt(parsed.incrementalWritesSinceLastDream);

    if (parsed.totals && typeof parsed.totals === "object") {
      base.totals = {
        totalRuns: sanitizeNonNegInt(parsed.totals.totalRuns),
        totalMergedClusters: sanitizeNonNegInt(parsed.totals.totalMergedClusters),
        totalArchivedSources: sanitizeNonNegInt(parsed.totals.totalArchivedSources),
        totalWriteTimeDeduped: sanitizeNonNegInt(parsed.totals.totalWriteTimeDeduped),
        estimatedTokensSaved: sanitizeNonNegInt(parsed.totals.estimatedTokensSaved),
        similaritySum: sanitizeNonNegNum(parsed.totals.similaritySum),
        similarityWeight: sanitizeNonNegNum(parsed.totals.similarityWeight),
        conflictBlockedCount: sanitizeNonNegInt(parsed.totals.conflictBlockedCount),
        rollbackCount: sanitizeNonNegInt(parsed.totals.rollbackCount),
      };
    }

    if (Array.isArray(parsed.similarityHistogram)) {
      const byBucket = new Map(
        parsed.similarityHistogram
          .filter((b): b is DreamSimilarityBucket => Boolean(b && typeof b.bucket === "string"))
          .map((b) => [b.bucket, b]),
      );
      base.similarityHistogram = createEmptySimilarityHistogram().map((def) => {
        const existing = byBucket.get(def.bucket);
        return existing
          ? {
              ...def,
              count: sanitizeNonNegInt(existing.count),
              mergedCount: sanitizeNonNegInt(existing.mergedCount),
            }
          : def;
      });
    }

    const cutoffKey = formatShanghaiDayKey(Date.now() - DREAM_RETENTION_MAX_DAYS * DAY_MS);
    if (parsed.days && typeof parsed.days === "object") {
      for (const [key, day] of Object.entries(parsed.days)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key < cutoffKey || !day || typeof day !== "object") {
          continue;
        }
        base.days[key] = {
          date: key,
          runs: sanitizeNonNegInt(day.runs),
          mergedClusters: sanitizeNonNegInt(day.mergedClusters),
          archivedSources: sanitizeNonNegInt(day.archivedSources),
          writeTimeDeduped: sanitizeNonNegInt(day.writeTimeDeduped),
          tokensSaved: sanitizeNonNegInt(day.tokensSaved),
          tokensUsed: sanitizeNonNegInt(day.tokensUsed),
          rollbacks: sanitizeNonNegInt(day.rollbacks),
          conflictBlocked: sanitizeNonNegInt(day.conflictBlocked),
        };
      }
    }
    return base;
  }

  private replaceBoundedRuns(runs: DreamRunRecord[], nowMs = Date.now()): void {
    const cutoffMs = nowMs - DREAM_RETENTION_MAX_DAYS * DAY_MS;
    const byId = new Map<string, DreamRunRecord>();
    for (const r of runs) {
      const startedMs = Date.parse(r.startedAt);
      if (Number.isFinite(startedMs) && startedMs < cutoffMs) continue;
      byId.set(r.runId, r);
    }
    this.runs = [...byId.values()]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, DREAM_RUNS_MAX_COUNT);
    this.rebuildRunIndexes();
  }

  private rebuildRunIndexes(): void {
    this.runsById.clear();
    this.mergeIndex.clear();
    for (const run of this.runs) {
      this.runsById.set(run.runId, run);
      if (Array.isArray(run.merges)) {
        run.merges.forEach((m, idx) => {
          this.mergeIndex.set(m.mergeId, { runId: run.runId, mergeIndex: idx });
        });
      }
    }
  }

  private ensureDayBucket(dayKey: string): DreamDailyBucketInternal {
    const existing = this.dailyStats.days[dayKey];
    if (existing) return existing;
    const created: DreamDailyBucketInternal = {
      date: dayKey,
      runs: 0,
      mergedClusters: 0,
      archivedSources: 0,
      writeTimeDeduped: 0,
      tokensSaved: 0,
      tokensUsed: 0,
      rollbacks: 0,
      conflictBlocked: 0,
    };
    this.dailyStats.days[dayKey] = created;
    this.pruneOldDays();
    return created;
  }

  private pruneOldDays(nowMs = Date.now()): void {
    const cutoffKey = formatShanghaiDayKey(nowMs - DREAM_RETENTION_MAX_DAYS * DAY_MS);
    for (const key of Object.keys(this.dailyStats.days)) {
      if (key < cutoffKey) {
        delete this.dailyStats.days[key];
      }
    }
  }

  private recordSimilaritySample(similarity: number, merged: boolean): void {
    if (!Number.isFinite(similarity) || similarity < 0.25) return;
    const clamped = Math.min(1, Math.max(0.45, similarity));
    const idx = clamped >= 0.85 ? 3 : clamped >= 0.75 ? 2 : clamped >= 0.6 ? 1 : 0;
    const bucket = this.dailyStats.similarityHistogram[idx];
    if (!bucket) return;
    bucket.count += 1;
    if (merged) {
      bucket.mergedCount += 1;
    }
  }

  private async persistRunsLocked(): Promise<void> {
    const content = this.runs.map((r) => JSON.stringify(r)).join("\n") + (this.runs.length > 0 ? "\n" : "");
    await atomicWriteFile0600(this.runsFilePath, content);
  }

  private async persistStatsLocked(): Promise<void> {
    this.dailyStats.updatedAt = new Date().toISOString();
    this.pruneOldDays();
    await atomicWriteFile0600(this.dailyStatsFilePath, JSON.stringify(this.dailyStats, null, 2));
  }

  async getConfig(): Promise<DreamConfig> {
    await this.ensureLoaded();
    return { ...this.config, scopes: [...this.config.scopes] };
  }

  async updateConfig(patch: Partial<DreamConfig>): Promise<DreamConfig> {
    await this.ensureLoaded();
    return await this.enqueueWrite(async () => {
      const next = normalizeDreamConfig(patch, this.config, true);
      this.config = next;
      await atomicWriteFile0600(this.configFilePath, JSON.stringify(next, null, 2));
      return { ...next, scopes: [...next.scopes] };
    });
  }

  async listRuns(limit = 20, offset = 0): Promise<{
    items: DreamRunRecord[];
    total: number;
    limit: number;
    offset: number;
  }> {
    await this.ensureLoaded();
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    const safeOffset = Math.max(0, Math.trunc(offset));
    const slice = this.runs.slice(safeOffset, safeOffset + safeLimit).map(summarizeRunForList);
    return {
      items: slice,
      total: this.runs.length,
      limit: safeLimit,
      offset: safeOffset,
    };
  }

  async getRun(runId: string): Promise<DreamRunRecord | undefined> {
    await this.ensureLoaded();
    const found = this.runsById.get(runId);
    return found ? structuredClone(found) : undefined;
  }

  async findRunAndMergeByMergeId(
    mergeId: string,
  ): Promise<{ run: DreamRunRecord; merge: DreamMergeRecord } | undefined> {
    await this.ensureLoaded();
    const ptr = this.mergeIndex.get(mergeId);
    if (!ptr) return undefined;
    const run = this.runsById.get(ptr.runId);
    const merge = run?.merges?.[ptr.mergeIndex];
    if (!run || !merge) return undefined;
    return { run: structuredClone(run), merge: structuredClone(merge) };
  }

  async getRuntimePointers(nowMs = Date.now()): Promise<{
    lastRunAt: string | null;
    lastRunDurationMs: number | null;
    lastStatus: string | null;
    todayUsedTokens: number;
    incrementalWritesSinceLastDream: number;
    lastScheduledDayKey?: string;
  }> {
    await this.ensureLoaded();
    const last = this.runs[0];
    const todayKey = formatShanghaiDayKey(nowMs);
    const todayBucket = this.dailyStats.days[todayKey];
    return {
      lastRunAt: last?.finishedAt ?? last?.startedAt ?? null,
      lastRunDurationMs: typeof last?.durationMs === "number" ? last.durationMs : null,
      lastStatus: last?.status ?? "idle",
      todayUsedTokens: todayBucket?.tokensUsed ?? 0,
      incrementalWritesSinceLastDream: this.dailyStats.incrementalWritesSinceLastDream,
      lastScheduledDayKey: this.dailyStats.lastScheduledDayKey,
    };
  }

  async getOverviewSnapshot(days = 14, nowMs = Date.now()): Promise<{
    config: DreamConfig;
    kpi: DreamKpiOverview;
    dailyTrend: DreamDailyTrendItem[];
    similarityHistogram: DreamSimilarityBucket[];
    recentRuns: DreamRunRecord[];
    todayUsedTokens: number;
  }> {
    await this.ensureLoaded();
    const dayKeys = listRecentShanghaiDayKeys(days, nowMs);
    const dailyTrend: DreamDailyTrendItem[] = dayKeys.map((dayKey) => {
      const bucket = this.dailyStats.days[dayKey];
      return {
        date: dayKey,
        runs: bucket?.runs ?? 0,
        mergedClusters: bucket?.mergedClusters ?? 0,
        archivedSources: bucket?.archivedSources ?? 0,
        writeTimeDeduped: bucket?.writeTimeDeduped ?? 0,
        tokensSaved: bucket?.tokensSaved ?? 0,
        tokensUsed: bucket?.tokensUsed ?? 0,
      };
    });

    const recent30Keys = listRecentShanghaiDayKeys(30, nowMs);
    let rollbackCount30d = 0;
    for (const k of recent30Keys) {
      rollbackCount30d += this.dailyStats.days[k]?.rollbacks ?? 0;
    }

    const totals = this.dailyStats.totals;
    const avgClusterSimilarity =
      totals.similarityWeight > 0
        ? Number((totals.similaritySum / totals.similarityWeight).toFixed(4))
        : null;
    const rollbackRate =
      totals.totalMergedClusters > 0
        ? Number(Math.min(100, (totals.rollbackCount / totals.totalMergedClusters) * 100).toFixed(2))
        : null;

    const todayKey = formatShanghaiDayKey(nowMs);
    const todayUsedTokens = this.dailyStats.days[todayKey]?.tokensUsed ?? 0;

    return {
      config: { ...this.config, scopes: [...this.config.scopes] },
      kpi: {
        totalRuns: totals.totalRuns,
        totalMergedClusters: totals.totalMergedClusters,
        totalArchivedSources: totals.totalArchivedSources,
        totalWriteTimeDeduped: totals.totalWriteTimeDeduped,
        estimatedTokensSaved: totals.estimatedTokensSaved,
        avgClusterSimilarity,
        conflictBlockedCount: totals.conflictBlockedCount,
        rollbackCount30d,
        rollbackRate,
      },
      dailyTrend,
      similarityHistogram: this.dailyStats.similarityHistogram.map((b) => ({ ...b })),
      recentRuns: this.runs.slice(0, 10).map(summarizeRunForList),
      todayUsedTokens,
    };
  }

  async recordRun(
    run: DreamRunRecord,
    similaritySamples: Array<{ similarity: number; merged: boolean }>,
  ): Promise<void> {
    await this.ensureLoaded();
    await this.enqueueWrite(async () => {
      const startedMs = Date.parse(run.startedAt) || Date.now();
      const dayKey = formatShanghaiDayKey(startedMs);
      const dayBucket = this.ensureDayBucket(dayKey);

      dayBucket.runs += 1;
      dayBucket.mergedClusters += run.mergedClusters;
      dayBucket.archivedSources += run.archivedSources;
      dayBucket.tokensSaved += run.estimatedTokensSaved;
      dayBucket.tokensUsed += run.tokensUsed ?? 0;

      this.dailyStats.totals.totalRuns += 1;
      this.dailyStats.totals.totalMergedClusters += run.mergedClusters;
      this.dailyStats.totals.totalArchivedSources += run.archivedSources;
      this.dailyStats.totals.estimatedTokensSaved += run.estimatedTokensSaved;

      if (typeof run.avgSimilarity === "number" && run.mergedClusters > 0) {
        this.dailyStats.totals.similaritySum += run.avgSimilarity * run.mergedClusters;
        this.dailyStats.totals.similarityWeight += run.mergedClusters;
      }

      for (const sample of similaritySamples) {
        this.recordSimilaritySample(sample.similarity, sample.merged);
      }

      if (run.trigger === "scheduled") {
        this.dailyStats.lastScheduledDayKey = dayKey;
      }
      this.dailyStats.incrementalWritesSinceLastDream = 0;

      this.replaceBoundedRuns([run, ...this.runs]);
      await Promise.all([this.persistRunsLocked(), this.persistStatsLocked()]);
    });
  }

  async recordWriteTimeEvent(input: {
    similarity?: number;
    merged: boolean;
    tokensSaved?: number;
    tokensUsed?: number;
    incrementalAdded?: boolean;
    nowMs?: number;
  }): Promise<void> {
    await this.ensureLoaded();
    await this.enqueueWrite(async () => {
      const nowMs = input.nowMs ?? Date.now();
      const dayKey = formatShanghaiDayKey(nowMs);
      const dayBucket = this.ensureDayBucket(dayKey);

      if (typeof input.similarity === "number") {
        this.recordSimilaritySample(input.similarity, input.merged);
      }
      if (input.merged) {
        dayBucket.writeTimeDeduped += 1;
        this.dailyStats.totals.totalWriteTimeDeduped += 1;
      }
      if (input.tokensSaved && input.tokensSaved > 0) {
        dayBucket.tokensSaved += Math.trunc(input.tokensSaved);
        this.dailyStats.totals.estimatedTokensSaved += Math.trunc(input.tokensSaved);
      }
      if (input.tokensUsed && input.tokensUsed > 0) {
        dayBucket.tokensUsed += Math.trunc(input.tokensUsed);
      }
      if (input.incrementalAdded) {
        this.dailyStats.incrementalWritesSinceLastDream += 1;
      }

      await this.persistStatsLocked();
    });
  }

  async recordConflictBlocked(nowMs = Date.now()): Promise<void> {
    await this.ensureLoaded();
    await this.enqueueWrite(async () => {
      const dayBucket = this.ensureDayBucket(formatShanghaiDayKey(nowMs));
      dayBucket.conflictBlocked = (dayBucket.conflictBlocked ?? 0) + 1;
      this.dailyStats.totals.conflictBlockedCount += 1;
      await this.persistStatsLocked();
    });
  }

  async markRollbackPersisted(input: {
    runId: string;
    mergeIds: string[];
    nowMs?: number;
  }): Promise<void> {
    await this.ensureLoaded();
    await this.enqueueWrite(async () => {
      const nowMs = input.nowMs ?? Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const run = this.runsById.get(input.runId);
      if (!run || !Array.isArray(run.merges)) return;

      const targetSet = new Set(input.mergeIds);
      let newlyRolledBackMerges = 0;
      for (const merge of run.merges) {
        if (targetSet.has(merge.mergeId) && !merge.rolledBack) {
          merge.rolledBack = true;
          merge.rolledBackAt = nowIso;
          newlyRolledBackMerges += 1;
        }
      }
      if (run.merges.length > 0 && run.merges.every((m) => m.rolledBack)) {
        run.rolledBack = true;
        run.rolledBackAt = nowIso;
      }

      if (newlyRolledBackMerges > 0) {
        const dayBucket = this.ensureDayBucket(formatShanghaiDayKey(nowMs));
        dayBucket.rollbacks = (dayBucket.rollbacks ?? 0) + newlyRolledBackMerges;
        this.dailyStats.totals.rollbackCount += newlyRolledBackMerges;
      }

      await Promise.all([this.persistRunsLocked(), this.persistStatsLocked()]);
    });
  }
}
