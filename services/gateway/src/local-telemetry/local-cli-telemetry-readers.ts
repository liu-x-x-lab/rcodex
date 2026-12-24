import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import { codex } from "./adapters/codex-local-adapter.js";
import { claude } from "./adapters/claude-local-adapter.js";
import { antigravity } from "./adapters/antigravity-local-adapter.js";
import type { Cursor, LocalCliUsageStep } from "./local-cli-telemetry-types.js";

const MAX_BYTES = 2 * 1024 * 1024, MAX_LINE = 512 * 1024;
export function roots() {
  return [".codex/sessions", ".claude/projects", ".gemini/antigravity/brain", ".gemini/antigravity-cli/brain"]
    .map(name => join(homedir(), name));
}
export function identify(file: string) {
  const path = relative(homedir(), file).split(sep).join("/");
  const rollout = /^\.codex\/sessions\/(?:[^/]+\/)*rollout-(?:.*-)?([a-f0-9]{8}-[a-f0-9-]{27})\.jsonl$/i.exec(path);
  if (rollout) return { id: rollout[1]!, parse: codex };
  // 非标准日期前缀的日志必须从 session_meta 取得真实线程 ID。
  if (/^\.codex\/sessions\/(?:[^/]+\/)*rollout-[^/]+\.jsonl$/.test(path)) return { id: "", parse: codex };
  const project = /^\.claude\/projects\/(?:[^/]+\/)*([^/]+)\.jsonl$/.exec(path);
  if (project) return { id: project[1]!, parse: claude };
  const brain = /^\.gemini\/antigravity(?:-cli)?\/brain\/([\w-]{8,128})\/\.system_generated\/logs\/transcript\.jsonl$/.exec(path);
  if (brain) return { id: brain[1]!, parse: antigravity };
  return undefined;
}

export interface HistoryRead {
  cursor: Cursor;
  size: number;
  yieldIfNeeded: () => Promise<void> | undefined;
}

export class LocalReader {
  private cursors = new Map<string, Cursor>();
  get size() { return this.cursors.size; }

  async read(file: string, consume: (step: LocalCliUsageStep) => void, history?: HistoryRead): Promise<boolean> {
    const adapter = identify(file);
    if (!adapter) return false;
    const stat = await lstat(file);
    if (!stat.isFile() || stat.nlink !== 1 || await realpath(file) !== file) return false;
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const { size: actualSize, ino, dev, nlink } = await handle.stat();
      // 冷扫描固定本轮文件边界，持续写入的尾部留给下一轮。
      const size = history?.size ?? actualSize;
      if (history && (actualSize < size || history.cursor.ino !== ino || history.cursor.dev !== dev)) return false;
      if (nlink !== 1 || ino !== stat.ino || dev !== stat.dev || await realpath(file) !== file) return false;
      const old = history?.cursor ?? this.cursors.get(file);
      // 首次只看末尾窗口；已有游标分块追赶，不丢失跨批次的半行。
      const cursor: Cursor = old && old.ino === ino && old.dev === dev && old.offset <= size
        ? { ...old } : { offset: Math.max(0, size - MAX_BYTES), skipping: size > MAX_BYTES, ino, dev };
      const start = cursor.offset;
      const buf = Buffer.alloc(Math.min(MAX_BYTES, size - start));
      const { bytesRead } = await handle.read(buf, 0, buf.length, start);
      let pos = 0;
      while (pos < bytesRead) {
        const pause = history?.yieldIfNeeded();
        if (pause) await pause;
        const end = buf.indexOf(10, pos);
        if (end < 0 || end >= bytesRead) {
          if (cursor.skipping || bytesRead - pos > MAX_LINE) {
            cursor.skipping = true;
            pos = bytesRead;
          }
          break;
        }
        if (!cursor.skipping && end - pos <= MAX_LINE) {
          try {
            const event = adapter.parse(buf.toString("utf8", pos, end), adapter.id, cursor);
            if (event) consume(event);
          } catch { /* 单行损坏不阻断后续记录 */ }
        }
        cursor.skipping = false;
        pos = end + 1;
      }
      cursor.offset = start + pos;
      if (history) {
        history.cursor = cursor;
        return start + bytesRead < size;
      }
      this.cursors.delete(file);
      this.cursors.set(file, cursor);
      if (this.size > 500) this.cursors.delete(this.cursors.keys().next().value!);
      return start + bytesRead < size;
    } finally { await handle.close(); }
  }
}
