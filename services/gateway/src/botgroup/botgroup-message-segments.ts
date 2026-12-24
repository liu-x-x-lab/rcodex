import fs from "node:fs/promises";
import path from "node:path";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import type { BotGroupMessage } from "./botgroup-types.js";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
export const archivePattern = /^messages-archive-\d{7,}-\d{7,}\.ndjson(?:\.gz)?$/;
const overlay = (file: string) => file + ".meta.ndjson";

async function optional(file: string) {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

export async function replaceSegmentFile(file: string, bytes: Buffer | string) {
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    await fs.writeFile(tmp, bytes, { mode: 0o600, flag: "wx" });
    await fs.rename(tmp, file);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

export async function writeArchive(file: string, raw: string) {
  await replaceSegmentFile(file, file.endsWith(".gz") ? await compress(raw, { level: 4 }) : raw);
}

export async function readSegment(file: string) {
  const base = path.basename(file);
  if (base !== "messages.ndjson" && !archivePattern.test(base)) throw new Error("群消息段文件名无效");
  const bytes = await optional(file);
  if (!bytes) return undefined;
  const raw = (
    file.endsWith(".gz") ? await decompress(bytes, { maxOutputLength: 64 * 1024 * 1024 }) : bytes
  ).toString("utf8");
  const latest = await readOverlay(file);
  if (!latest.size) return raw;
  return raw
    .split("\n")
    .map((line) => {
      if (!line.trim()) return line;
      let msg: BotGroupMessage;
      try {
        msg = JSON.parse(line);
      } catch {
        return line;
      }
      if (!latest.has(msg.id)) return line;
      return JSON.stringify({ ...msg, meta: latest.get(msg.id) });
    })
    .join("\n");
}

export async function readOverlay(file: string) {
  const log = await optional(overlay(file));

  // 覆盖记录保存完整 meta 快照，按消息 id 取最后一次，重复回放不会恢复已删除字段。
  const latest = new Map<string, BotGroupMessage["meta"]>();
  if (!log?.length) return latest;
  // 损坏的尾部可能来自中途退出或正在追加的写入，换行才表示一条完整记录。
  const text = log.toString("utf8");
  for (const line of text.slice(0, text.lastIndexOf("\n") + 1).split("\n")) {
    if (!line) continue;
    const { id, meta } = JSON.parse(line);
    latest.set(id, meta);
  }
  return latest;
}

export async function appendOverlay(file: string, changes: BotGroupMessage[]) {
  const target = overlay(file);
  const encode = (msg: BotGroupMessage) => JSON.stringify({ id: msg.id, meta: msg.meta });
  const handle = await fs.open(target, "a+", 0o600);
  try {
    const { size } = await handle.stat();
    if (size > 0) {
      const tail = Buffer.alloc(1);
      await handle.read(tail, 0, 1, size - 1);
      if (tail[0] !== 10) {
        const bytes = await fs.readFile(target);
        await handle.truncate(bytes.lastIndexOf(10) + 1);
      }
    }
    await handle.appendFile(changes.map(encode).join("\n") + "\n");
  } finally {
    await handle.close();
  }
  // 冷段不会再次切段，超过阈值时只压实旁路日志，不重写消息正文。
  if ((await fs.stat(target)).size > 1024 * 1024) {
    const last = new Map<string, string>();
    for (const line of (await fs.readFile(target, "utf8")).split("\n")) {
      if (line) last.set(JSON.parse(line).id, line);
    }
    await replaceSegmentFile(target, [...last.values()].join("\n") + "\n");
  }
}
export async function clearActive(file: string) {
  await fs.rm(file, { force: true });
  await fs.rm(overlay(file), { force: true });
}
