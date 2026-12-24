import { open, readdir } from "node:fs/promises";
import path from "node:path";
import { setImmediate as yieldToIo } from "node:timers/promises";
import {
  parseAfterCursor,
  shareSessionTimelineTimestamp,
  type SessionTimelineEntry,
} from "./session-history.js";

export interface HistoryReadCursor { before?: string; after?: string }

async function names(directory: string): Promise<string[]> {
  try { return await readdir(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

// 一个请求只反向扫描一次；文件块在异步 I/O 之间解析，避免长历史独占事件循环。
export async function readHistoryBackward(
  activeDirectory: string,
  backupDirectory: string,
  maxEntries: number,
  cursor: HistoryReadCursor = {},
  legacyPath?: string,
  maxRounds?: number,
): Promise<SessionTimelineEntry[]> {
  if (maxEntries <= 0 || (maxRounds !== undefined && maxRounds <= 0)) return [];
  // 先列活动段，再列归档，覆盖列目录期间活动段被移动的情况。
  const active = await names(activeDirectory);
  const backup = await names(backupDirectory);
  const numeric = [...new Set([...active, ...backup])]
    .filter((name) => /^\d{12}\.jsonl$/.test(name)).sort().reverse();
  const legacy = backup.filter((name) => /^legacy(?:-\d+)?\.jsonl$/.test(name))
    .sort((a, b) => a === "legacy.jsonl" ? -1 : b === "legacy.jsonl" ? 1 : a.localeCompare(b)).reverse();
  const candidates = numeric.map((name) => [path.join(activeDirectory, name), path.join(backupDirectory, name)]);
  candidates.push(...legacy.map((name) => [path.join(backupDirectory, name)]));
  if (legacyPath && numeric.length === 0) candidates.push([legacyPath]);
  const beforeMs = Date.parse(cursor.before ?? "");
  const parsedAfter = parseAfterCursor(cursor.after);
  const afterMs = parsedAfter?.timestampMs ?? Number.NaN;
  const includeAfterBoundary = parsedAfter?.sameMsOffset !== undefined;
  const entries: SessionTimelineEntry[] = [];
  let userInputs = 0;
  for (const paths of candidates) {
    for await (const line of reverseLines(paths)) {
      let entry: SessionTimelineEntry;
      try { entry = JSON.parse(line) as SessionTimelineEntry; }
      catch { continue; } // 损坏单行不能遮蔽其他历史。
      if (!entry?.message || typeof entry.message.timestamp !== "string") continue;
      const timestamp = Date.parse(entry.message.timestamp);
      if (Number.isFinite(beforeMs) && !(timestamp < beforeMs)) continue;
      // 复合游标 `<ISO>|<同毫秒条数>` 需读全该毫秒组再由上层按数量跳过，避免同毫秒后续事件被截断。
      if (Number.isFinite(afterMs) && (includeAfterBoundary ? timestamp < afterMs : timestamp <= afterMs)) {
        return entries.reverse();
      }
      if (Number.isFinite(afterMs) && !Number.isFinite(timestamp)) continue;
      if (entries.length >= maxEntries && !shareSessionTimelineTimestamp(entry, entries.at(-1))) {
        return entries.reverse();
      }
      entries.push(entry);
      // 两轮用量恢复与旧同步读法保持相同边界，不按页数截断长轮次。
      if (maxRounds !== undefined && entry.message.type === "session-user-input"
        && ++userInputs >= maxRounds) return entries.reverse();
    }
  }
  return entries.reverse();
}

async function* reverseLines(paths: string[]): AsyncGenerator<string> {
  let handle;
  for (const file of paths) {
    try { handle = await open(file, "r"); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  if (!handle) return;
  try {
    let position = (await handle.stat()).size;
    let pending = Buffer.alloc(0);
    let lines = 0;
    while (position > 0) {
      const start = Math.max(0, position - 64 * 1024);
      const chunk = Buffer.allocUnsafe(position - start);
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, start);
      const data = pending.length ? Buffer.concat([chunk.subarray(0, bytesRead), pending]) : chunk.subarray(0, bytesRead);
      let end = data.length;
      for (let index = data.length - 1; index >= 0; index -= 1) {
        if (data[index] !== 10) continue;
        if (end > index + 1) {
          yield data.subarray(index + 1, end).toString("utf8");
          if (++lines % 128 === 0) await yieldToIo();
        }
        end = index;
      }
      pending = Buffer.from(data.subarray(0, end));
      position = start;
    }
    if (pending.length) yield pending.toString("utf8");
  } finally { await handle.close(); }
}
