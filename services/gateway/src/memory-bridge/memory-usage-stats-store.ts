import { randomBytes } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { MemoryUsageStats } from "./memory-governance-types.js";

const USAGE_STATS_FILE = "usage-stats.json";
const MAX_RECENT_DAYS = 30;
const DEFAULT_FLUSH_DEBOUNCE_MS = 600;

export interface MemoryUsageCountFields {
  findCalls: number;
  findCacheHits: number;
  findSkippedLowSignal: number;
  findLocalShortCircuit: number;
  findRemoteCalled: number;
  findRemoteEmpty: number;
  findRemoteSoftTimeout: number;
  findRemoteErrorFallback: number;
  totalFindLatencyMs: number;
  writeCalls: number;
  distillCalls: number;
  distillItems: number;
  repoMapSkippedRemote: number;
}

export interface MemoryUsageDayRecord {
  dayKey: string;
  counts: MemoryUsageCountFields;
}

export interface MemoryUsageStatsFile {
  version: 1;
  today: {
    dayKey: string;
    startedAt: string;
    counts: MemoryUsageCountFields;
  };
  recentDays: MemoryUsageDayRecord[];
  lifetime: {
    since: string;
    counts: MemoryUsageCountFields;
  };
}

export function localDayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function emptyCounts(): MemoryUsageCountFields {
  return {
    findCalls: 0,
    findCacheHits: 0,
    findSkippedLowSignal: 0,
    findLocalShortCircuit: 0,
    findRemoteCalled: 0,
    findRemoteEmpty: 0,
    findRemoteSoftTimeout: 0,
    findRemoteErrorFallback: 0,
    totalFindLatencyMs: 0,
    writeCalls: 0,
    distillCalls: 0,
    distillItems: 0,
    repoMapSkippedRemote: 0,
  };
}

function sanitizeNonNegInt(val: unknown): number {
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? Math.trunc(val) : 0;
}

function sanitizeCounts(raw: unknown): MemoryUsageCountFields {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  return {
    findCalls: sanitizeNonNegInt(obj.findCalls),
    findCacheHits: sanitizeNonNegInt(obj.findCacheHits),
    findSkippedLowSignal: sanitizeNonNegInt(obj.findSkippedLowSignal),
    findLocalShortCircuit: sanitizeNonNegInt(obj.findLocalShortCircuit),
    findRemoteCalled: sanitizeNonNegInt(obj.findRemoteCalled),
    findRemoteEmpty: sanitizeNonNegInt(obj.findRemoteEmpty),
    findRemoteSoftTimeout: sanitizeNonNegInt(obj.findRemoteSoftTimeout),
    findRemoteErrorFallback: sanitizeNonNegInt(obj.findRemoteErrorFallback),
    totalFindLatencyMs: sanitizeNonNegInt(obj.totalFindLatencyMs),
    writeCalls: sanitizeNonNegInt(obj.writeCalls),
    distillCalls: sanitizeNonNegInt(obj.distillCalls),
    distillItems: sanitizeNonNegInt(obj.distillItems),
    repoMapSkippedRemote: sanitizeNonNegInt(obj.repoMapSkippedRemote),
  };
}

function addCounts(target: MemoryUsageCountFields, delta: Partial<MemoryUsageCountFields>): void {
  if (delta.findCalls) target.findCalls += sanitizeNonNegInt(delta.findCalls);
  if (delta.findCacheHits) target.findCacheHits += sanitizeNonNegInt(delta.findCacheHits);
  if (delta.findSkippedLowSignal) target.findSkippedLowSignal += sanitizeNonNegInt(delta.findSkippedLowSignal);
  if (delta.findLocalShortCircuit) target.findLocalShortCircuit += sanitizeNonNegInt(delta.findLocalShortCircuit);
  if (delta.findRemoteCalled) target.findRemoteCalled += sanitizeNonNegInt(delta.findRemoteCalled);
  if (delta.findRemoteEmpty) target.findRemoteEmpty += sanitizeNonNegInt(delta.findRemoteEmpty);
  if (delta.findRemoteSoftTimeout) target.findRemoteSoftTimeout += sanitizeNonNegInt(delta.findRemoteSoftTimeout);
  if (delta.findRemoteErrorFallback) target.findRemoteErrorFallback += sanitizeNonNegInt(delta.findRemoteErrorFallback);
  if (delta.totalFindLatencyMs) target.totalFindLatencyMs += sanitizeNonNegInt(delta.totalFindLatencyMs);
  if (delta.writeCalls) target.writeCalls += sanitizeNonNegInt(delta.writeCalls);
  if (delta.distillCalls) target.distillCalls += sanitizeNonNegInt(delta.distillCalls);
  if (delta.distillItems) target.distillItems += sanitizeNonNegInt(delta.distillItems);
  if (delta.repoMapSkippedRemote) target.repoMapSkippedRemote += sanitizeNonNegInt(delta.repoMapSkippedRemote);
}

function hasAnyUsage(counts: MemoryUsageCountFields): boolean {
  return (
    counts.findCalls > 0
    || counts.findCacheHits > 0
    || counts.findSkippedLowSignal > 0
    || counts.findLocalShortCircuit > 0
    || counts.findRemoteCalled > 0
    || counts.findRemoteEmpty > 0
    || counts.findRemoteSoftTimeout > 0
    || counts.findRemoteErrorFallback > 0
    || counts.writeCalls > 0
    || counts.distillCalls > 0
    || counts.distillItems > 0
    || counts.repoMapSkippedRemote > 0
  );
}

function mergeDayIntoRecent(
  recentDays: MemoryUsageDayRecord[],
  dayKey: string,
  counts: MemoryUsageCountFields,
): MemoryUsageDayRecord[] {
  if (!dayKey || !hasAnyUsage(counts)) return recentDays;
  const byDay = new Map<string, MemoryUsageCountFields>();
  for (const item of recentDays) {
    if (!item?.dayKey || !hasAnyUsage(item.counts)) continue;
    const existing = byDay.get(item.dayKey) ?? emptyCounts();
    addCounts(existing, item.counts);
    byDay.set(item.dayKey, existing);
  }
  const target = byDay.get(dayKey) ?? emptyCounts();
  addCounts(target, counts);
  byDay.set(dayKey, target);

  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-MAX_RECENT_DAYS)
    .map(([k, c]) => ({ dayKey: k, counts: c }));
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  await fs.chmod(tmpPath, 0o600).catch(() => undefined);
  await fs.rename(tmpPath, filePath);
  await fs.chmod(filePath, 0o600).catch(() => undefined);
}

function atomicWriteFileSync(filePath: string, content: string): void {
  fsSync.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  fsSync.writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  try {
    fsSync.chmodSync(tmpPath, 0o600);
  } catch {
    // 忽略不支持 chmod 的平台
  }
  fsSync.renameSync(tmpPath, filePath);
  try {
    fsSync.chmodSync(filePath, 0o600);
  } catch {
    // 忽略不支持 chmod 的平台
  }
}

/**
 * 记忆引擎用量轻量持久化存储（`<dataDir>/memory-cache/usage-stats.json`）：
 * - 维护当日增量（跨日自动归档）、最近 30 天滚动明细及历史累计；
 * - 热路径仅写内存 + 600ms 防抖原子落盘（0600），停机 dispose 时同步刷盘防丢数。
 */
export class MemoryUsageStatsStore {
  readonly filePath: string;
  private readonly flushDebounceMs: number;
  private readonly now: () => Date;

  private state: MemoryUsageStatsFile;
  private dirty = false;
  private flushTimer?: ReturnType<typeof setTimeout>;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    dataDir: string,
    options?: {
      flushDebounceMs?: number;
      now?: () => Date;
    },
  ) {
    this.filePath = path.join(dataDir, "memory-cache", USAGE_STATS_FILE);
    this.flushDebounceMs = options?.flushDebounceMs ?? DEFAULT_FLUSH_DEBOUNCE_MS;
    this.now = options?.now ?? (() => new Date());

    const current = this.now();
    const iso = current.toISOString();
    this.state = {
      version: 1,
      today: {
        dayKey: localDayKey(current),
        startedAt: iso,
        counts: emptyCounts(),
      },
      recentDays: [],
      lifetime: {
        since: iso,
        counts: emptyCounts(),
      },
    };
  }

  async load(): Promise<void> {
    let parsed: unknown;
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return;
    }
    const obj = parsed as Record<string, unknown>;
    const current = this.now();
    const currentKey = localDayKey(current);
    const currentIso = current.toISOString();

    const rawToday = obj.today && typeof obj.today === "object" && !Array.isArray(obj.today)
      ? (obj.today as Record<string, unknown>)
      : {};
    const diskTodayKey = typeof rawToday.dayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawToday.dayKey)
      ? rawToday.dayKey
      : currentKey;
    const diskTodayStartedAt = typeof rawToday.startedAt === "string" && rawToday.startedAt
      ? rawToday.startedAt
      : currentIso;
    const diskTodayCounts = sanitizeCounts(rawToday.counts);

    let recentDays: MemoryUsageDayRecord[] = [];
    if (Array.isArray(obj.recentDays)) {
      for (const item of obj.recentDays) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const rec = item as Record<string, unknown>;
        if (typeof rec.dayKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rec.dayKey)) continue;
        recentDays = mergeDayIntoRecent(recentDays, rec.dayKey, sanitizeCounts(rec.counts));
      }
    }

    const rawLifetime = obj.lifetime && typeof obj.lifetime === "object" && !Array.isArray(obj.lifetime)
      ? (obj.lifetime as Record<string, unknown>)
      : {};
    const diskLifetimeSince = typeof rawLifetime.since === "string" && rawLifetime.since
      ? rawLifetime.since
      : diskTodayStartedAt;
    const diskLifetimeCounts = sanitizeCounts(rawLifetime.counts);

    // 合并 load() 完成前可能已记入的极早期内存增量，避免启动窗口丢数
    const pendingToday = this.state.today.counts;
    const mergedLifetime = sanitizeCounts(diskLifetimeCounts);
    addCounts(mergedLifetime, pendingToday);

    if (diskTodayKey === currentKey) {
      const mergedToday = sanitizeCounts(diskTodayCounts);
      addCounts(mergedToday, pendingToday);
      recentDays = recentDays.filter((d) => d.dayKey !== currentKey);
      this.state = {
        version: 1,
        today: {
          dayKey: currentKey,
          startedAt: diskTodayStartedAt,
          counts: mergedToday,
        },
        recentDays,
        lifetime: {
          since: diskLifetimeSince,
          counts: mergedLifetime,
        },
      };
    } else {
      recentDays = mergeDayIntoRecent(recentDays, diskTodayKey, diskTodayCounts)
        .filter((d) => d.dayKey !== currentKey);
      this.state = {
        version: 1,
        today: {
          dayKey: currentKey,
          startedAt: currentIso,
          counts: sanitizeCounts(pendingToday),
        },
        recentDays,
        lifetime: {
          since: diskLifetimeSince,
          counts: mergedLifetime,
        },
      };
      this.dirty = true;
      this.scheduleFlush();
    }
  }

  private rolloverIfNeeded(): void {
    const current = this.now();
    const currentKey = localDayKey(current);
    if (currentKey === this.state.today.dayKey) return;

    this.state.recentDays = mergeDayIntoRecent(
      this.state.recentDays,
      this.state.today.dayKey,
      this.state.today.counts,
    ).filter((d) => d.dayKey !== currentKey);

    this.state.today = {
      dayKey: currentKey,
      startedAt: current.toISOString(),
      counts: emptyCounts(),
    };
    this.dirty = true;
    this.scheduleFlush();
  }

  record(delta: Partial<MemoryUsageCountFields>): void {
    this.rolloverIfNeeded();
    addCounts(this.state.today.counts, delta);
    addCounts(this.state.lifetime.counts, delta);
    this.dirty = true;
    this.scheduleFlush();
  }

  getSnapshot(): MemoryUsageStats {
    this.rolloverIfNeeded();
    const c = this.state.today.counts;
    const lt = this.state.lifetime.counts;
    const trackedDayKeys = new Set(
      this.state.recentDays.filter((d) => hasAnyUsage(d.counts)).map((d) => d.dayKey),
    );
    if (hasAnyUsage(c)) {
      trackedDayKeys.add(this.state.today.dayKey);
    }
    const trackedDays = trackedDayKeys.size > 0
      ? trackedDayKeys.size
      : hasAnyUsage(lt)
        ? 1
        : 0;

    return {
      dayKey: this.state.today.dayKey,
      startedAt: this.state.today.startedAt,
      findCalls: c.findCalls,
      findCacheHits: c.findCacheHits,
      findSkippedLowSignal: c.findSkippedLowSignal,
      findLocalShortCircuit: c.findLocalShortCircuit,
      findRemoteCalled: c.findRemoteCalled,
      findRemoteEmpty: c.findRemoteEmpty,
      findRemoteSoftTimeout: c.findRemoteSoftTimeout,
      findRemoteErrorFallback: c.findRemoteErrorFallback,
      findAvgLatencyMs: c.findCalls > 0 ? Math.round(c.totalFindLatencyMs / c.findCalls) : 0,
      writeCalls: c.writeCalls,
      distillCalls: c.distillCalls,
      distillItems: c.distillItems,
      repoMapSkippedRemote: c.repoMapSkippedRemote,
      savedRequestsTotal: c.findCacheHits + c.findSkippedLowSignal + c.findLocalShortCircuit,
      lifetime: {
        since: this.state.lifetime.since,
        trackedDays,
        findCalls: lt.findCalls,
        findCacheHits: lt.findCacheHits,
        findSkippedLowSignal: lt.findSkippedLowSignal,
        findLocalShortCircuit: lt.findLocalShortCircuit,
        findRemoteCalled: lt.findRemoteCalled,
        findRemoteEmpty: lt.findRemoteEmpty,
        findRemoteSoftTimeout: lt.findRemoteSoftTimeout,
        findRemoteErrorFallback: lt.findRemoteErrorFallback,
        findAvgLatencyMs: lt.findCalls > 0 ? Math.round(lt.totalFindLatencyMs / lt.findCalls) : 0,
        writeCalls: lt.writeCalls,
        distillCalls: lt.distillCalls,
        distillItems: lt.distillItems,
        repoMapSkippedRemote: lt.repoMapSkippedRemote,
        savedRequestsTotal: lt.findCacheHits + lt.findSkippedLowSignal + lt.findLocalShortCircuit,
      },
    };
  }

  private scheduleFlush(): void {
    if (!this.dirty || this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      if (this.dirty) {
        void this.flush().catch(() => undefined);
      }
    }, this.flushDebounceMs);
    this.flushTimer.unref?.();
  }

  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    if (!this.dirty) {
      await this.writeChain;
      return;
    }
    const snapshotJson = `${JSON.stringify(this.state, null, 2)}\n`;
    this.dirty = false;
    const writeTask = this.writeChain
      .catch(() => undefined)
      .then(() => atomicWriteFile(this.filePath, snapshotJson));
    this.writeChain = writeTask.then(() => undefined, () => undefined);
    await writeTask;
  }

  dispose(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    if (!this.dirty) return;
    this.dirty = false;
    try {
      atomicWriteFileSync(this.filePath, `${JSON.stringify(this.state, null, 2)}\n`);
    } catch {
      // 停机阶段写盘失败不阻断进程退出
    }
  }
}
