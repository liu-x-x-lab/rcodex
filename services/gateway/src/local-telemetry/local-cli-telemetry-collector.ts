import { watch, type FSWatcher } from "node:fs";
import { lstat, opendir, realpath } from "node:fs/promises";
import { basename, join } from "node:path";
import type { RemoteSession } from "../session.js";
import { identify, LocalReader, roots } from "./local-cli-telemetry-readers.js";
import type { LocalCliUsageStep } from "./local-cli-telemetry-types.js";

export function managedIds(sessions: RemoteSession[]) {
  const ids = new Set<string>();
  for (const s of sessions) {
    const engine = s.provider === "claude-code" ? "claude" : s.provider ?? "codex";
    if (engine !== "claude" && engine !== "antigravity" && engine !== "codex") continue;
    for (const id of [s.id, s.providerSessionId, ...s.pastProviderSessionIds ?? []]) {
      if (id) ids.add(engine + ":" + id);
    }
  }
  return ids;
}

const recursive = process.platform === "darwin" || process.platform === "win32";
const WEEK = 7 * 86400_000;

export class LocalCliTelemetryCollector {
  private watches = new Map<string, FSWatcher>();
  private pending = new Set<string>();
  private seen = new Set<string>();
  private reader = new LocalReader();
  private timer?: NodeJS.Timeout;
  private interval?: NodeJS.Timeout;
  private discovery?: NodeJS.Timeout;
  private missingRoots = new Set<string>();
  private scanning = false;
  private draining = false;
  private since = 0;

  constructor(private sessions: () => RemoteSession[],
    private emit: (step: LocalCliUsageStep) => void,
    private flush: () => void) {}

  start() {
    if (this.interval) return;
    this.since = Date.now();
    this.lastScan = 0;
    this.interval = setInterval(() => void this.scan(), 30_000).unref();
    this.discovery = setInterval(() => {
      if (this.missingRoots.size) void this.scan(true);
    }, 500).unref();
    void this.scan();
  }

  stop() {
    clearInterval(this.interval);
    clearInterval(this.discovery);
    this.discovery = undefined;
    this.missingRoots.clear();
    clearTimeout(this.timer);
    this.interval = this.timer = undefined;
    for (const w of this.watches.values()) w.close();
    this.watches.clear();
    this.pending.clear();
    this.seen.clear();
    this.reader = new LocalReader();
  }

  private listen(dir: string) {
    if (this.watches.has(dir) || this.watches.size >= 500) return;
    try {
      const w = watch(dir, { recursive, persistent: false }, (event, name) => {
        if (!this.interval) return;
        const file = name && join(dir, name);
        if (file && identify(file)) this.enqueue(file);
        else if (!name || event === "rename") this.scheduleScan();
      });
      this.watches.set(dir, w);
      w.on("error", () => { w.close(); this.watches.delete(dir); });
    } catch { /* 无法监听时仍有定时补扫 */ }
  }

  private overflow = false;
  private rescan = false;
  private scheduleScan() {
    this.rescan = true;
    this.schedule();
  }
  private enqueue(file: string) {
    if (this.pending.size >= 500 && !this.pending.has(file)) {
      // 突发写满时由下一轮补扫接续，避免无界积压。
      this.overflow = true;
      return;
    }
    this.pending.add(file);
    this.schedule();
  }
  private schedule() {
    if (!this.interval || this.timer || this.draining) return;
    // 固定窗口合并写事件，持续输出时也不会无限延后。
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.rescan) void this.scan();
      void this.drain();
    }, 500).unref();
  }
  private async drain() {
    const generation = this.interval;
    if (!generation || this.draining) return;
    this.draining = true;
    try {
      let managed: Set<string> | undefined;
      // 每个窗口最多处理 32 个文件，批间让出事件循环。
      for (const file of [...this.pending].slice(0, 32)) {
        if (this.interval !== generation) return;
        this.pending.delete(file);
        try {
          const more = await this.reader.read(file, step => {
            const time = Date.parse(step.timestamp);
            if (this.interval !== generation || time < this.since || time > Date.now() + 5000 ||
                this.seen.has(step.eventKey)) return;
            managed ??= managedIds(this.sessions());
            if (managed.has(step.engine + ":" + step.externalSessionId)) return;
            this.seen.add(step.eventKey);
            if (this.seen.size > 20000) this.seen.delete(this.seen.values().next().value!);
            this.emit(step);
          });
          if (more && this.interval === generation) this.enqueue(file);
        } catch { /* 文件轮转或权限变化只影响当前文件 */ }
      }
      if (this.interval === generation) this.flush();
    } finally {
      this.draining = false;
      if (this.pending.size || this.rescan) this.schedule();
    }
  }

  private async scan(discoverOnly = false) {
    if (!this.interval) return;
    if (this.scanning) {
      if (!discoverOnly) this.scheduleScan();
      return;
    }
    this.scanning = true;
    if (!discoverOnly) this.rescan = false;
    const generation = this.interval;
    const active = new Set<string>();
    const visit = async (dir: string, depth: number): Promise<void> => {
      if (depth > 8 || generation !== this.interval) return;
      try {
        const stat = await lstat(dir);
        if (!stat.isDirectory() || await realpath(dir) !== dir || generation !== this.interval) return;
        if (!depth) this.missingRoots.delete(dir);
        if (!depth || (!recursive && Date.now() - stat.mtimeMs <= WEEK)) {
          this.listen(dir);
          if (this.watches.has(dir)) active.add(dir);
        }
        // Codex 按日期分层，跳过过期的日目录，保留年、月目录以发现新会话。
        if (depth === 3 && /[\\/]\.codex[\\/]sessions[\\/]/.test(dir) &&
            /^\d\d$/.test(basename(dir)) && Date.now() - stat.mtimeMs > WEEK) return;
        for await (const entry of await opendir(dir)) {
          if (generation !== this.interval) return;
          const path = join(dir, entry.name);
          if (entry.isDirectory()) {
            // Antigravity 会话还包含工作产物，不进入日志链以外的子树。
            if (dir.includes(".gemini") && ((depth === 2 && entry.name !== "logs") ||
              (depth === 1 && entry.name !== ".system_generated") || depth >= 3)) continue;
            await visit(path, depth + 1);
          }
          else if (entry.isFile() && identify(path)) {
            const mtime = await lstat(path).then(s => s.mtimeMs, () => 0);
            if (generation !== this.interval) return;
            if (!recursive && Date.now() - mtime <= WEEK) {
              this.listen(dir);
              if (this.watches.has(dir)) active.add(dir);
            }
            if (mtime >= this.since && mtime > this.lastScan - 1000) this.enqueue(path);
          }
        }
      } catch { /* 未安装的 CLI 或缺失目录不影响其他来源 */ }
    };
    const started = Date.now();
    try {
      // 仅探测最多四个白名单根，不监听 HOME。首次可用时先挂监听，再补读建目录时的写入。
      for (const root of roots()) {
        if (generation !== this.interval) return;
        if (discoverOnly && !this.missingRoots.has(root)) continue;
        this.missingRoots.add(root);
        await visit(root, 0);
      }
      // 局部发现不能清理其他根的监听器，也不能推进全局补扫时间。
      if (discoverOnly) return;
      if (generation !== this.interval) return;
      if (!this.overflow) this.lastScan = started;
      this.overflow = false;
      for (const [dir, w] of this.watches) if (!active.has(dir)) { w.close(); this.watches.delete(dir); }
    } finally {
      this.scanning = false;
      if (this.rescan) this.schedule();
    }
  }
  private lastScan = 0;
}
