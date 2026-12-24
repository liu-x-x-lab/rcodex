import type { FileHandle } from "node:fs/promises";
import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import fs from "node:fs/promises";

export type ConsoleContentEncoding = "br" | "gzip";

type CachedEtag = {
  fingerprint: string;
  value: Promise<string>;
};

function normalizeHeaderValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value.join(",") : value ?? "";
}

function parseEncodingQualities(header: string | string[] | undefined): Map<string, number> {
  const qualities = new Map<string, number>();
  for (const rawEntry of normalizeHeaderValue(header).split(",")) {
    const [rawName, ...parameters] = rawEntry.trim().toLowerCase().split(";");
    const name = rawName?.trim();
    if (!name) {
      continue;
    }
    let quality = 1;
    for (const parameter of parameters) {
      const [rawKey, rawValue] = parameter.split("=", 2);
      if (rawKey?.trim() !== "q") {
        continue;
      }
      const parsed = Number(rawValue?.trim());
      quality = Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0;
    }
    qualities.set(name, quality);
  }
  return qualities;
}

export function preferredConsoleEncodings(
  header: string | string[] | undefined,
): ConsoleContentEncoding[] {
  const qualities = parseEncodingQualities(header);
  const wildcardQuality = qualities.get("*") ?? 0;
  return (["br", "gzip"] as const)
    .map((encoding, serverPreference) => ({
      encoding,
      quality: qualities.get(encoding) ?? wildcardQuality,
      serverPreference,
    }))
    .filter((candidate) => candidate.quality > 0)
    .sort((left, right) =>
      right.quality - left.quality || left.serverPreference - right.serverPreference)
    .map((candidate) => candidate.encoding);
}

function normalizeWeakEtag(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith("W/") ? trimmed.slice(2).trim() : trimmed;
}

export function matchesIfNoneMatch(
  header: string | string[] | undefined,
  etag: string,
): boolean {
  const normalizedEtag = normalizeWeakEtag(etag);
  return normalizeHeaderValue(header)
    .split(",")
    .some((candidate) => {
      const normalizedCandidate = normalizeWeakEtag(candidate);
      return normalizedCandidate === "*" || normalizedCandidate === normalizedEtag;
    });
}

export function isConsoleCompressedSidecarPath(assetPath: string): boolean {
  const lowerPath = assetPath.toLowerCase();
  return lowerPath.endsWith(".br") || lowerPath.endsWith(".gz");
}

export class ConsoleAssetEtagCache {
  private readonly entries = new Map<string, CachedEtag>();

  constructor(private readonly maxEntries = 1_024) {}

  async get(assetPath: string, stats: Stats, file?: FileHandle): Promise<string> {
    const fingerprint = `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}`;
    const cached = this.entries.get(assetPath);
    if (cached?.fingerprint === fingerprint) {
      return cached.value;
    }

    if (!cached && this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }

    // 真实内容哈希用于强 ETag；stat 指纹只负责让进程内缓存失效。
    const value = (file ? file.readFile() : fs.readFile(assetPath))
      .then((content) => `"sha256-${createHash("sha256").update(content).digest("base64url")}"`)
      .catch((error) => {
        const current = this.entries.get(assetPath);
        if (current?.value === value) {
          this.entries.delete(assetPath);
        }
        throw error;
      });
    this.entries.set(assetPath, { fingerprint, value });
    return value;
  }
}
