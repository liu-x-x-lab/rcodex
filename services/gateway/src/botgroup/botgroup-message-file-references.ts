import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { archivePattern as ARCHIVE_NAME } from "./botgroup-message-segments.js";
import type { Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { sessionFileETag } from "../session-file-access.js";
import {
  parseAbsoluteFileReference,
  READ_REGULAR_NOFOLLOW,
  readVerifiedFileBytes,
  type AbsoluteFileReference,
  type ReferencedFilePolicy,
} from "./botgroup-referenced-file-path.js";
import { BOTGROUP_MAX_SEGMENT_LINES, BotGroupValidationError, mapWithConcurrency } from "./botgroup-types.js";

export const ACTIVE_MESSAGES_FILE = "messages.ndjson";
export const MESSAGE_INDEX_FILE = "messages.index.json";

const MAX_ARCHIVES = 23;
const MAX_SCAN_BYTES = 32 * 1024 * 1024;
const MAX_SEGMENT_BYTES = 10 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_REFERENCES = 512;
const MAX_SEGMENT_CACHE = 32;
const MAX_CONCURRENT_SCANS = 2;
const ALIAS_REFRESH_MS = 60_000;

type ReferenceLookup = Map<string, Set<string>>;
const referenceKey = (file: string) => process.platform === "win32" ? file.toLowerCase() : file;

function fileStat(filePath: string): Promise<Stats | undefined> {
  return fs.lstat(filePath).then((stats) => stats.isFile() ? stats : undefined, () => undefined);
}

async function readSnapshot(filePath: string, stats: Stats, revision: string): Promise<Buffer | undefined> {
  const handle = await fs.open(filePath, READ_REGULAR_NOFOLLOW).catch(() => undefined);
  if (!handle) return;
  try {
    return await readVerifiedFileBytes(handle, stats.size, revision);
  } finally {
    await handle.close();
  }
}

function remember<T>(cache: Map<string, T>, key: string, value: T): T {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > MAX_SEGMENT_CACHE) cache.delete(cache.keys().next().value!);
  return value;
}

function extractReferences(text: string, groupId: string): AbsoluteFileReference[][] {
  const references = new Map<string, AbsoluteFileReference[]>();
  const add = (href: string): void => {
    if (references.size >= MAX_REFERENCES || references.has(href)) return;
    const candidates = parseAbsoluteFileReference(href);
    if (candidates.length) references.set(href, candidates);
  };
  let end = text.lastIndexOf("\n");
  for (let lineCount = 0; end >= 0 && lineCount < BOTGROUP_MAX_SEGMENT_LINES + 1; lineCount += 1) {
    const start = end > 0 ? text.lastIndexOf("\n", end - 1) : -1;
    const line = text.slice(start + 1, end);
    end = start;
    let message: { groupId?: unknown; content?: unknown; attachments?: unknown } | null;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (message?.groupId !== groupId) continue;
    if (typeof message.content === "string") {
      const links = message.content.matchAll(/\[[^\]\r\n]{0,256}\]\([ \t]*(?:<([^<>\r\n]+)>|((?:\\[^\r\n]|[^\\()\s]|\([^()\s]*\))+))(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'))?[ \t]*\)|<(file:[^<>\s]+)>/gi);
      for (const link of links) add((link[1] ?? link[2] ?? link[3]).replace(/\\([()])/g, "$1"));
    }
    if (Array.isArray(message.attachments)) {
      for (const attachment of message.attachments) {
        const absolutePath = attachment?.absolutePath;
        if (typeof absolutePath === "string" && path.isAbsolute(absolutePath)) add(pathToFileURL(absolutePath).href);
      }
    }
    if (references.size >= MAX_REFERENCES) break;
  }
  return [...references.values()];
}

async function indexReferences(
  text: string,
  groupId: string,
  policy: ReferencedFilePolicy,
): Promise<ReferenceLookup> {
  const entries = await mapWithConcurrency(extractReferences(text, groupId), 8, async (candidates) => {
    let missing: string | undefined;
    for (const { absolutePath } of candidates) {
      if (!policy.permits(absolutePath)) return;
      const canonical = await fs.realpath(absolutePath).catch(() => undefined);
      if (canonical) return policy.permits(canonical) ? { absolutePath, canonical } : undefined;
      missing = absolutePath;
    }
    return missing ? { absolutePath: missing, canonical: missing } : undefined;
  });
  const lookup: ReferenceLookup = new Map();
  for (const entry of entries) {
    if (!entry) continue;
    const keys = policy.exactOnly ? [entry.absolutePath] : [entry.absolutePath, entry.canonical];
    for (const key of new Set(keys.map(referenceKey))) {
      const paths = lookup.get(key) ?? new Set<string>();
      paths.add(entry.absolutePath);
      lookup.set(key, paths);
    }
  }
  return lookup;
}

export class BotGroupMessageFileReferences {
  private readonly archives = new Map<string, { revision: string; names: string[] }>();
  private readonly segments = new Map<string, { revision: string; refreshAt: number; lookup: ReferenceLookup }>();
  private readonly pending = new Map<string, Promise<ReferenceLookup | undefined>>();

  async hasReference(input: {
    storeRoot: string;
    groupId: string;
    absolutePath: string;
    realPath: string;
    policy: ReferencedFilePolicy;
  }): Promise<boolean> {
    const storeRoot = await fs.realpath(input.storeRoot).catch(() => undefined);
    if (!storeRoot) return false;
    const groupDir = path.join(storeRoot, input.groupId);
    if (!(await fs.lstat(groupDir).catch(() => undefined))?.isDirectory()) return false;

    let remainingBytes = MAX_SCAN_BYTES;
    for await (const name of this.messageFiles(groupDir)) {
      const filePath = path.join(groupDir, name);
      const stats = await fileStat(filePath);
      if (!stats || stats.size > Math.min(MAX_SEGMENT_BYTES, remainingBytes)) continue;
      remainingBytes -= stats.size;
      const revision = sessionFileETag(stats);
      const lookup = await this.segmentLookup(filePath, stats, revision, input.groupId, input.policy);
      if (!lookup) continue;
      const witnesses = new Set([...(lookup.get(referenceKey(input.absolutePath)) ?? []), ...(lookup.get(referenceKey(input.realPath)) ?? [])]);
      for (const witness of witnesses) {
        // 软链可能在索引命中后改指；必须以当前真实目标为准，旧映射不能授权。
        if (!input.policy.permits(witness)) continue;
        if (referenceKey(witness) !== referenceKey(input.absolutePath)
          && await fs.realpath(witness).catch(() => undefined) !== input.realPath) continue;
        const latest = await fileStat(filePath);
        if (latest && sessionFileETag(latest) === revision && await fs.realpath(groupDir).catch(() => undefined) === groupDir) {
          return true;
        }
      }
    }
    return false;
  }

  private async *messageFiles(groupDir: string): AsyncGenerator<string> {
    yield ACTIVE_MESSAGES_FILE;
    const manifestPath = path.join(groupDir, MESSAGE_INDEX_FILE);
    const stats = await fileStat(manifestPath);
    if (!stats || stats.size > MAX_MANIFEST_BYTES) return;
    const revision = sessionFileETag(stats);
    const cached = this.archives.get(manifestPath);
    if (cached?.revision === revision) {
      yield* remember(this.archives, manifestPath, cached).names;
      return;
    }
    const bytes = await readSnapshot(manifestPath, stats, revision);
    if (!bytes) return;
    let segments: unknown;
    try {
      segments = JSON.parse(bytes.toString("utf8"))?.segments;
    } catch {
      return;
    }
    if (!Array.isArray(segments)) return;
    const names = [...new Set(segments.slice(-MAX_ARCHIVES).reverse().flatMap((segment) =>
      typeof segment?.fileName === "string" && ARCHIVE_NAME.test(segment.fileName) ? [segment.fileName as string] : [],
    ))];
    yield* remember(this.archives, manifestPath, { revision, names }).names;
  }

  private async segmentLookup(
    filePath: string,
    stats: Stats,
    revision: string,
    groupId: string,
    policy: ReferencedFilePolicy,
  ): Promise<ReferenceLookup | undefined> {
    const key = `${filePath}\0${policy.cacheKey}`;
    const cached = this.segments.get(key);
    if (cached?.revision === revision && cached.refreshAt > Date.now()) {
      return remember(this.segments, key, cached).lookup;
    }
    const jobKey = `${key}\0${revision}`;
    let job = this.pending.get(jobKey);
    if (!job) {
      if (this.pending.size >= MAX_CONCURRENT_SCANS) {
        throw new BotGroupValidationError("群文件引用正在索引，请稍后重试", "botgroup_reference_index_busy", 503);
      }
      job = (async () => {
        const bytes = await readSnapshot(filePath, stats, revision);
        if (!bytes) return;
        const raw = filePath.endsWith(".gz")
          ? await promisify(gunzip)(bytes, { maxOutputLength: MAX_SEGMENT_BYTES }).catch(error => {
            // 损坏、截断或膨胀超限的归档不能作为授权依据。
            if (["Z_DATA_ERROR", "Z_BUF_ERROR", "ERR_BUFFER_TOO_LARGE"].includes(error.code)) return undefined;
            throw error;
          }) : bytes;
        if (!raw) return;
        const lookup = await indexReferences(raw.toString("utf8"), groupId, policy);
        return remember(this.segments, key, { revision, lookup, refreshAt: Date.now() + ALIAS_REFRESH_MS }).lookup;
      })().finally(() => this.pending.delete(jobKey));
      this.pending.set(jobKey, job);
    }
    return job;
  }
}
