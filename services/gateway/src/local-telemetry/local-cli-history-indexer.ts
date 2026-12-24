import { lstat, opendir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import { setImmediate as yieldLoop } from "node:timers/promises";
import { identify, LocalReader, roots, type HistoryRead } from "./local-cli-telemetry-readers.js";
import { hash } from "./local-cli-telemetry-types.js";
import { loadIndex, saveIndex, type IndexedFile, type YieldCheck } from "./local-history-checkpoint.js";
import type { UsageLedgerHourlyBreakdown } from "../usage-ledger.js";

export interface LocalBucket extends UsageLedgerHourlyBreakdown {
  session: string;
  model: string;
  hour: string;
}

export class ScanBudget {
  private files = 0;
  private started = performance.now();
  yields = 0;
  constructor(private active: () => boolean) {}

  check = (file = false): Promise<void> | undefined => {
    if (!this.active()) throw new Error("采集已关闭");
    if (file) this.files++;
    if (this.files <= 20 && performance.now() - this.started < 15) return;
    this.files = file ? 1 : 0;
    this.yields++;
    return yieldLoop().then(() => {
      if (!this.active()) throw new Error("采集已关闭");
      this.started = performance.now();
    });
  };
}

async function* logs(dir: string, check: YieldCheck, depth = 0, brain = false): AsyncGenerator<string> {
  if (depth > 8) return;
  try {
    if (!(await lstat(dir)).isDirectory() || await realpath(dir) !== dir) return;
    for await (const entry of await opendir(dir)) {
      const pause = check();
      if (pause) await pause;
      const file = join(dir, entry.name);
      if (entry.isFile() && identify(file)) yield file;
      if (!entry.isDirectory()) continue;
      if (brain && ((depth === 1 && entry.name !== ".system_generated") ||
          (depth === 2 && entry.name !== "logs") || depth >= 3)) continue;
      yield* logs(file, check, depth + 1, brain);
    }
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
    // 未安装、目录失效或无权读取的 CLI 不影响其他来源。
  }
}

async function aggregate(files: Iterable<IndexedFile>, since: number, now: number, check: YieldCheck) {
  const seen = new Set<string>();
  const buckets = new Map<string, LocalBucket>();
  for (const file of files) {
    for (const [key, session, time, model, input, cached, output, reasoning, total] of file.events) {
      const pause = check();
      if (pause) await pause;
      if (time < since || time > now || seen.has(key)) continue;
      seen.add(key);
      const date = new Date(time);
      date.setMinutes(0, 0, 0);
      const hour = date.toISOString();
      const id = session + ":" + hour + ":" + model;
      let bucket = buckets.get(id);
      if (!bucket) {
        bucket = { session, model, hour, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0,
          reasoningOutputTokens: 0, totalTokens: 0 };
        buckets.set(id, bucket);
      }
      bucket.inputTokens += input;
      bucket.cachedInputTokens += cached;
      bucket.outputTokens += output;
      bucket.reasoningOutputTokens += reasoning;
      bucket.totalTokens += total;
      bucket.turnCount = (bucket.turnCount ?? 0) + 1;
    }
  }
  return [...buckets.values()];
}

export class LocalCliHistoryIndexer {
  private files?: Map<string, IndexedFile>;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private generation = 0;
  private readonly path: string;
  private rows: LocalBucket[] = [];
  private since = 0;
  private dirty = false;
  stats = { read: 0, skipped: 0, appended: 0, yields: 0 };

  constructor(directory: string, private changed: () => void = () => {}) {
    this.path = join(directory, "local-telemetry-index.json");
  }

  get snapshot(): readonly LocalBucket[] { return this.timer ? this.rows : []; }

  start() {
    if (this.timer) return;
    const generation = ++this.generation;
    const run = async () => {
      try { await this.refresh(); } catch { /* 扫描异常保留上一份完整快照 */ }
      if (generation === this.generation) this.timer = setTimeout(run, 30000).unref();
    };
    this.timer = setTimeout(run, 5000).unref();
  }

  stop() {
    this.generation++;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.rows = [];
    this.files = undefined;
    this.running = undefined;
    this.dirty = false;
    this.since = 0;
    this.changed();
  }

  refresh(now = Date.now()) {
    if (!this.timer) return Promise.resolve();
    if (this.running) return this.running;
    const generation = this.generation;
    const running = this.scan(generation, now).catch(error => {
      if (generation === this.generation) throw error;
    }).finally(() => {
      // 旧扫描可能晚于重新启用返回，不能清空新一轮的任务引用。
      if (this.running === running) this.running = undefined;
    });
    this.running = running;
    return running;
  }

  private async scan(generation: number, now: number) {
    const active = () => this.generation === generation;
    // 扫描可能持续数秒，读取和聚合沿用同一时间轴及 5 秒时钟偏差容限。
    const started = performance.now();
    const upperBound = () => now + (performance.now() - started) + 5000;
    const budget = new ScanBudget(active);
    const previous = this.files ?? await loadIndex(this.path, budget.check);
    if (!active()) return;
    const next = new Map<string, IndexedFile>();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 89);
    const since = start.getTime();
    const stats = { read: 0, skipped: 0, appended: 0, yields: 0 };
    const reader = new LocalReader();
    for (const root of roots()) {
      for await (const file of logs(root, budget.check, 0, root.endsWith("brain"))) {
        const pause = budget.check(true);
        if (pause) await pause;
        const key = hash(relative(homedir(), file).split(sep).join("/"));
        const old = previous.get(key);
        try {
          const stat = await lstat(file);
          const { dev, ino, size, mtimeMs } = stat;
          if (!stat.isFile() || stat.nlink !== 1 || mtimeMs < since || await realpath(file) !== file) continue;
          const same = old && old.dev === dev && old.ino === ino;
          if (same && old.size === size && old.mtimeMs === mtimeMs) {
            next.set(key, old);
            stats.skipped++;
            continue;
          }
          const append = same && !old.replay && size > old.size && mtimeMs >= old.mtimeMs;
          const state: HistoryRead = { size, yieldIfNeeded: budget.check,
            cursor: append ? { dev, ino, offset: old.offset, model: old.model,
              skipping: old.skipping, cumulative: old.cumulative } : { dev, ino, offset: 0 } };
          const events = append ? old.events.slice() : [];
          let more = true;
          while (more) {
            const before = state.cursor;
            more = await reader.read(file, step => {
              const time = Date.parse(step.timestamp);
              if (time >= since && time <= upperBound()) events.push([step.eventKey, step.stableId, time, step.model,
                step.inputTokens, step.cachedInputTokens, step.outputTokens, step.reasoningTokens, step.totalTokens]);
            }, state);
            if (before === state.cursor) throw new Error("文件已轮转");
          }
          const { offset, skipping, model, cumulative, session } = state.cursor;
          // 非标准 Codex 日志的标识只能由首行恢复，避免将原生 ID 写进索引。
          const replay = !!session && session !== identify(file)?.id;
          next.set(key, { key, dev, ino, size, mtimeMs, offset, skipping, model, cumulative, replay, events });
          stats.read++;
          if (append) stats.appended++;
        } catch {
          if (!active()) return;
          // 单个文件不可读时不采用旧签名，下一轮重新核验。
        }
      }
    }
    if (!active()) return;
    const modified = stats.read > 0 || previous.size !== next.size;
    if (modified || since !== this.since) {
      const rows = await aggregate(next.values(), since, upperBound(), budget.check);
      if (!active()) return;
      this.rows = rows;
      this.since = since;
      this.changed();
      if (!active()) return;
    }
    this.files = next;
    this.dirty ||= modified;
    if (this.dirty) {
      await saveIndex(this.path, next.values(), budget.check, active);
      if (active()) this.dirty = false;
    }
    if (!active()) return;
    stats.yields = budget.yields;
    this.stats = stats;
  }
}
