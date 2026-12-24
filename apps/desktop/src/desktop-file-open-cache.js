import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { assertSafeFileHeader, DesktopFileOpenError, FILE_HEADER_BYTES } from "./desktop-file-open-policy.js";

const MIB = 1024 * 1024;
const CACHE_KEY = /^[a-f\d]{64}$/;
const MAX_CACHE_ENTRIES = 256;

async function ensureCacheDirectory(directory) {
  await fs.mkdir(directory, { mode: 0o700 }).catch((error) => {
    if (error.code !== "EEXIST") throw error;
  });
  const stats = await fs.lstat(directory);
  if (!stats.isDirectory() || (process.platform !== "win32" && (stats.mode & 0o022))) {
    throw new DesktopFileOpenError("cache_failed");
  }
}

async function readEntry(directory) {
  const stats = await fs.lstat(directory).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!stats) return null;
  if (!stats.isDirectory()) throw new DesktopFileOpenError("cache_failed");
  const contents = await fs.opendir(directory);
  try {
    const entry = await contents.read();
    if (!entry) return { directory, file: null, size: 0, used: stats.mtimeMs };
    if (!entry.isFile() || await contents.read()) throw new DesktopFileOpenError("cache_failed");
    const file = path.join(directory, entry.name);
    const info = await fs.lstat(file);
    if (!info.isFile() || info.nlink !== 1) throw new DesktopFileOpenError("cache_failed");
    return { directory, file, size: info.size, mode: info.mode, used: stats.mtimeMs };
  } finally {
    await contents.close();
  }
}

async function removeEntry(entry) {
  if (entry.file) await fs.unlink(entry.file);
  await fs.rmdir(entry.directory);
}

async function* verifiedChunks(download, action, maxBytes, isCurrent) {
  const header = Buffer.alloc(FILE_HEADER_BYTES);
  let length = 0;
  let headerLength = 0;
  for await (const chunk of download.chunks) {
    if (!isCurrent()) throw new DesktopFileOpenError("stale");
    length += chunk.byteLength;
    if (length > maxBytes) throw new DesktopFileOpenError("too_large");
    if (headerLength < header.length) {
      headerLength += Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).copy(header, headerLength);
      if (headerLength === header.length) assertSafeFileHeader(header, action);
    }
    yield chunk;
  }
  if (download.length !== null && download.length !== length) throw new DesktopFileOpenError("download_failed");
  if (headerLength < header.length) assertSafeFileHeader(header.subarray(0, headerLength), action);
}

export class DesktopFileOpenCache {
  constructor({ home = homedir(), maxFileBytes = 100 * MIB, maxCacheBytes = 500 * MIB } = {}) {
    this.home = home;
    this.maxFileBytes = maxFileBytes;
    this.maxCacheBytes = maxCacheBytes;
  }

  async #rootDirectory() {
    let directory = await fs.realpath(this.home);
    for (const segment of [".rcodex", "desktop", "open-cache"]) {
      directory = path.join(directory, segment);
      await ensureCacheDirectory(directory);
    }
    return directory;
  }

  async #reserve(root, bytes) {
    const entries = [];
    let size = 0;
    for await (const entry of await fs.opendir(root)) {
      if (!CACHE_KEY.test(entry.name)) continue;
      const cached = await readEntry(path.join(root, entry.name));
      if (!cached) continue;
      entries.push(cached);
      size += cached.size;
      if (entries.length > MAX_CACHE_ENTRIES) throw new DesktopFileOpenError("cache_failed");
    }
    entries.sort((left, right) => left.used - right.used);
    let count = entries.length;
    for (const entry of entries) {
      if (size + bytes <= this.maxCacheBytes && count < MAX_CACHE_ENTRIES) break;
      await removeEntry(entry);
      size -= entry.size;
      count -= 1;
    }
    if (size + bytes > this.maxCacheBytes) throw new DesktopFileOpenError("too_large");
  }

  async materialize(keyParts, download, action, isCurrent) {
    const reservation = download.length ?? this.maxFileBytes;
    if (reservation > this.maxFileBytes || reservation > this.maxCacheBytes) {
      throw new DesktopFileOpenError("too_large");
    }
    const root = await this.#rootDirectory();
    // 只复用当前 Gateway 已重新鉴权且强 ETag 完全相同的文件，不信任渲染端版本号。
    const key = createHash("sha256").update(JSON.stringify([...keyParts, download.etag ?? randomUUID()])).digest("hex");
    const directory = path.join(root, key);
    const file = path.join(directory, download.fileName);
    const existing = await readEntry(directory);
    if (existing?.file === file && existing.size === download.length && !(existing.mode & 0o222)) {
      const now = new Date();
      await fs.utimes(directory, now, now);
      return file;
    }
    if (existing) await removeEntry(existing);
    await this.#reserve(root, reservation);
    await fs.mkdir(directory, { mode: 0o700 });
    try {
      await pipeline(
        Readable.from(verifiedChunks(download, action, reservation, isCurrent), { objectMode: false }),
        createWriteStream(file, { flags: "wx", mode: 0o600 }),
      );
      await fs.chmod(file, 0o444);
    } catch (error) {
      await fs.unlink(file).catch(() => {});
      await fs.rmdir(directory).catch(() => {});
      throw error;
    }
    return file;
  }
}
