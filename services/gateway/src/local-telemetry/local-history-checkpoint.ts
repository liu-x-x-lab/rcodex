import { basename, dirname, join } from "node:path";
import { constants } from "node:fs";
import { lstat, open, realpath, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { safeModel } from "./local-cli-telemetry-types.js";

export const MAX_INDEX_BYTES = 16 * 1024 * 1024;
export type HistoryEvent = [event: string, session: string, timestamp: number, model: string,
  input: number, cached: number, output: number, reasoning: number, total: number];
export interface IndexedFile {
  key: string;
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
  offset: number;
  skipping?: boolean;
  model?: string;
  cumulative?: number;
  replay?: boolean;
  events: HistoryEvent[];
}
export type YieldCheck = () => Promise<void> | undefined;
const digest = /^[a-f0-9]{16}$/;
const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;

function valid(file: IndexedFile) {
  return file && typeof file.key === "string" && digest.test(file.key)
    && [file.dev, file.ino, file.size, file.offset].every(count) && file.offset <= file.size
    && Number.isFinite(file.mtimeMs) && (file.model === undefined || safeModel(file.model) === file.model)
    && (file.cumulative === undefined || count(file.cumulative))
    && (file.skipping === undefined || typeof file.skipping === "boolean")
    && (file.replay === undefined || typeof file.replay === "boolean")
    && Array.isArray(file.events) && file.events.every(e => Array.isArray(e) && e.length === 9
      && typeof e[0] === "string" && digest.test(e[0]) && typeof e[1] === "string"
      && /^local:(codex|claude|antigravity):[a-f0-9]{16}$/.test(e[1])
      && count(e[2]) && e[2] <= 8640000000000000 && e[3] === safeModel(e[3])
      && e.slice(4).every(count) && e[5] <= e[4]);
}

// 文件逐行解码，避免一次 JSON.parse 整个 16 MiB 索引阻塞主线程。
const header = '{"version":1,"files":[';
export async function loadIndex(path: string, check: YieldCheck) {
  const files = new Map<string, IndexedFile>();
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_INDEX_BYTES) return files;
    // 数据目录允许由系统别名或软链定位，索引文件本身仍必须是该目录下的普通文件。
    const directory = await realpath(dirname(path));
    if (await realpath(path) !== join(directory, basename(path))) return files;
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = await handle.stat();
      if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size || !opened.size) return files;
      const stream = handle.createReadStream({ autoClose: false, end: opened.size - 1 });
      let started = false, ended = false;
      for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
        const pause = check();
        if (pause) await pause;
        if (!started && line === header) { started = true; continue; }
        if (!started || ended) throw new Error();
        if (line === "]}") { ended = true; continue; }
        if (files.size && !line.startsWith(",")) throw new Error();
        const file: IndexedFile = JSON.parse(files.size ? line.slice(1) : line);
        if (!valid(file) || files.has(file.key)) throw new Error();
        files.set(file.key, file);
      }
      if (!ended) files.clear();
    } finally { await handle.close(); }
  } catch { files.clear(); }
  return files;
}

export async function saveIndex(path: string, files: Iterable<IndexedFile>, check: YieldCheck, active: () => boolean) {
  const temporary = path + "." + randomUUID() + ".tmp";
  const handle = await open(temporary, "wx", 0o600);
  try {
    let buffer = header + "\n", bytes = Buffer.byteLength(buffer) + 3, first = true;
    for (const file of files) {
      const pause = check();
      if (pause) await pause;
      // 超限时只省略缓存项，不截断本轮统计，下次启动会从原日志恢复。
      if (file.events.length > 8192) continue;
      const line = (first ? "" : ",") + JSON.stringify(file) + "\n";
      const length = Buffer.byteLength(line);
      if (bytes + length > MAX_INDEX_BYTES) continue;
      buffer += line;
      first = false;
      bytes += length;
      if (buffer.length >= 65536) { await handle.writeFile(buffer); buffer = ""; }
    }
    await handle.writeFile(buffer + "]}\n");
    await handle.close();
    if (active()) await rename(temporary, path);
  } finally {
    await handle.close();
    await unlink(temporary).catch(() => undefined);
  }
}
