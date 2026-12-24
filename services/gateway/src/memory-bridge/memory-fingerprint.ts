import { createHash, randomUUID } from "node:crypto";
import type { MemoryScope } from "./memory-bridge-types.js";
import type { RejectionFingerprint } from "./memory-governance-types.js";

export const FINGERPRINT_MAX_ITEMS = 2_000;
export const FINGERPRINT_TTL_MS = 180 * 24 * 60 * 60 * 1_000;
const SIMHASH_HAMMING_STRICT = 6;
const JACCARD_STRICT = 0.55;
const SIMHASH_HAMMING_RELAXED = 12;
const JACCARD_RELAXED = 0.65;

export function normalizeMemoryTextForFingerprint(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^---[\s\S]*?---\n?/m, " ")
    .replace(/[^\p{L}\p{N}_./-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeForFingerprint(raw: string): string[] {
  const normalized = normalizeMemoryTextForFingerprint(raw);
  const tokens: string[] = [];
  for (const match of normalized.matchAll(/[\p{Script=Han}]+|[\p{L}\p{N}_./-]+/gu)) {
    const term = match[0];
    if (/\p{Script=Han}/u.test(term)) {
      const chars = [...term];
      for (let i = 0; i < chars.length; i += 1) {
        if (chars.length === 1) {
          tokens.push(chars[i]!);
        } else if (i + 1 < chars.length) {
          tokens.push(chars[i]! + chars[i + 1]!);
        }
      }
    } else if (term.length >= 2) {
      tokens.push(term);
    }
  }
  return tokens;
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function tokenHash64(token: string): bigint {
  const digest = createHash("sha256").update(token, "utf8").digest();
  return digest.readBigUInt64BE(0);
}

export function computeSimhash64(tokens: string[]): string {
  if (tokens.length === 0) return "0000000000000000";
  const weights = new Int32Array(64);
  for (const token of tokens) {
    const h = tokenHash64(token);
    for (let bit = 0; bit < 64; bit += 1) {
      if ((h & (1n << BigInt(bit))) !== 0n) {
        weights[bit] = (weights[bit] ?? 0) + 1;
      } else {
        weights[bit] = (weights[bit] ?? 0) - 1;
      }
    }
  }
  let fp = 0n;
  for (let bit = 0; bit < 64; bit += 1) {
    if ((weights[bit] ?? 0) > 0) {
      fp |= 1n << BigInt(bit);
    }
  }
  return fp.toString(16).padStart(16, "0");
}

export function hammingDistance64(hexA: string, hexB: string): number {
  try {
    let xor = BigInt(`0x${hexA || "0"}`) ^ BigInt(`0x${hexB || "0"}`);
    let count = 0;
    while (xor !== 0n) {
      xor &= xor - 1n;
      count += 1;
    }
    return count;
  } catch {
    return 64;
  }
}

export function jaccardSimilarity(tokensA: string[], tokensB: string[]): number {
  if (tokensA.length === 0 && tokensB.length === 0) return 1;
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersect = 0;
  for (const t of setA) {
    if (setB.has(t)) intersect += 1;
  }
  const union = setA.size + setB.size - intersect;
  return union > 0 ? intersect / union : 0;
}

/**
 * 计算两条记忆文本的综合语义相似度（0~1），用于同域条目 ≥ 0.88 自动合并防膨胀：
 * - 归一化后完全一致直接返回 1；
 * - 结合词元 Dice 系数与较短文本包含度（仅在有效词元 ≥ 6 且 Dice ≥ 0.72 时视为扩写/复述）。
 */
export function computeMemorySemanticSimilarity(textA: string, textB: string): number {
  const normA = normalizeMemoryTextForFingerprint(textA);
  const normB = normalizeMemoryTextForFingerprint(textB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const setA = new Set(tokenizeForFingerprint(textA));
  const setB = new Set(tokenizeForFingerprint(textB));
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersect = 0;
  for (const token of setA) {
    if (setB.has(token)) intersect += 1;
  }
  if (intersect === 0) return 0;

  const dice = (2 * intersect) / (setA.size + setB.size);
  const minSize = Math.min(setA.size, setB.size);
  const overlap = intersect / minSize;
  if (minSize >= 6 && overlap >= 0.9 && dice >= 0.72) {
    return Math.max(dice, Math.min(0.95, overlap * 0.98));
  }
  return dice;
}

export function extractTopTokens(tokens: string[], max = 16): string[] {
  const counts = new Map<string, number>();
  for (const t of tokens) {
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([token]) => token);
}

export function buildFingerprintSignature(title: string, content: string): {
  normalizedHash: string;
  simhash64: string;
  topTokens: string[];
} {
  const combined = `${title}\n${content}`;
  const normalized = normalizeMemoryTextForFingerprint(combined);
  const tokens = tokenizeForFingerprint(combined);
  return {
    normalizedHash: sha256Hex(normalized),
    simhash64: computeSimhash64(tokens),
    topTokens: extractTopTokens(tokens, 16),
  };
}

export function buildScopeBucketKey(
  scope: MemoryScope,
  ctx: { projectId?: string; groupId?: string; botId?: string },
): string {
  if (scope === "project") return `project:${ctx.projectId || "_"}`;
  if (scope === "group") return `group:${ctx.groupId || "_"}`;
  if (scope === "bot_project") return `bot_project:${ctx.botId || "_"}:${ctx.projectId || "_"}`;
  if (scope === "bot_global") return `bot_global:${ctx.botId || "_"}`;
  return "user:global";
}

function candidateBucketKeys(
  scope: MemoryScope,
  ctx: { projectId?: string; groupId?: string; botId?: string },
): string[] {
  const keys = new Set<string>([buildScopeBucketKey(scope, ctx)]);
  // bot_global 与 user 负反馈同时约束对应 Bot 的 bot_project 自动沉淀
  if (scope === "bot_project" && ctx.botId) {
    keys.add(`bot_global:${ctx.botId}`);
    keys.add("user:global");
  }
  return [...keys];
}

/**
 * 负反馈防复燃指纹匹配器：
 * - 按 scopeKey 内存分桶，L1 SHA-256 + L2 SimHash(<=6) & Jaccard(>=0.55) 双层漏斗；
 * - 单次匹配纯内存 < 2ms，上限 2,000 条、TTL 180 天。
 */
export class RejectionFingerprintMatcher {
  private readonly buckets = new Map<string, RejectionFingerprint[]>();
  private allItems: RejectionFingerprint[] = [];

  constructor(initial: RejectionFingerprint[] = []) {
    this.replaceAll(initial);
  }

  replaceAll(items: RejectionFingerprint[], nowMs = Date.now()): void {
    this.buckets.clear();
    const valid = items
      .filter((item) => Date.parse(item.expiresAt) > nowMs)
      .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
    this.allItems = valid.slice(-FINGERPRINT_MAX_ITEMS);
    for (const fp of this.allItems) {
      const key = buildScopeBucketKey(fp.scope, fp);
      const list = this.buckets.get(key) ?? [];
      list.push(fp);
      this.buckets.set(key, list);
    }
  }

  listAll(): RejectionFingerprint[] {
    return [...this.allItems];
  }

  createAndAdd(input: {
    scope: MemoryScope;
    projectId?: string;
    groupId?: string;
    botId?: string;
    sourceEntryId?: string;
    sourceProposalId?: string;
    title: string;
    content: string;
    reason?: string;
    nowMs?: number;
  }): RejectionFingerprint {
    const nowMs = input.nowMs ?? Date.now();
    const sig = buildFingerprintSignature(input.title, input.content);
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + FINGERPRINT_TTL_MS).toISOString();
    const fp: RejectionFingerprint = {
      id: `rfp_${randomUUID().slice(0, 8)}`,
      scope: input.scope,
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.groupId ? { groupId: input.groupId } : {}),
      ...(input.botId ? { botId: input.botId } : {}),
      ...(input.sourceEntryId ? { sourceEntryId: input.sourceEntryId } : {}),
      ...(input.sourceProposalId ? { sourceProposalId: input.sourceProposalId } : {}),
      normalizedHash: sig.normalizedHash,
      simhash64: sig.simhash64,
      topTokens: sig.topTokens,
      sampleTitle: input.title.trim().slice(0, 60),
      ...(input.reason ? { reason: input.reason.trim().slice(0, 200) } : {}),
      createdAt,
      expiresAt,
    };

    // 按同 sourceEntryId 或同 normalizedHash 去重更新
    const filtered = this.allItems.filter((existing) => {
      if (Date.parse(existing.expiresAt) <= nowMs) return false;
      if (fp.sourceEntryId && existing.sourceEntryId === fp.sourceEntryId) return false;
      if (
        existing.normalizedHash === fp.normalizedHash
        && buildScopeBucketKey(existing.scope, existing) === buildScopeBucketKey(fp.scope, fp)
      ) {
        return false;
      }
      return true;
    });
    filtered.push(fp);
    this.replaceAll(filtered, nowMs);
    return fp;
  }

  removeBySourceEntryId(sourceEntryId: string): number {
    const before = this.allItems.length;
    const next = this.allItems.filter((fp) => fp.sourceEntryId !== sourceEntryId);
    if (next.length !== before) {
      this.replaceAll(next);
    }
    return before - next.length;
  }

  removeMatchingForManualCreate(input: {
    scope: MemoryScope;
    projectId?: string;
    groupId?: string;
    botId?: string;
    title: string;
    content: string;
  }): number {
    const matched = this.match(input);
    if (!matched) return 0;
    const next = this.allItems.filter((fp) => fp.id !== matched.id);
    this.replaceAll(next);
    return 1;
  }

  match(input: {
    scope: MemoryScope;
    projectId?: string;
    groupId?: string;
    botId?: string;
    title: string;
    content: string;
    nowMs?: number;
  }): RejectionFingerprint | undefined {
    const nowMs = input.nowMs ?? Date.now();
    const sig = buildFingerprintSignature(input.title, input.content);
    const keys = candidateBucketKeys(input.scope, input);

    for (const key of keys) {
      const bucket = this.buckets.get(key);
      if (!bucket || bucket.length === 0) continue;
      for (const fp of bucket) {
        if (Date.parse(fp.expiresAt) <= nowMs) continue;
        // L1 精确哈希命中
        if (fp.normalizedHash === sig.normalizedHash) {
          return fp;
        }
        // L2 SimHash 近邻 + TopTokens Jaccard 双重校验防碰撞
        const hamming = hammingDistance64(fp.simhash64, sig.simhash64);
        const jaccard = jaccardSimilarity(fp.topTokens, sig.topTokens);
        if (
          (hamming <= SIMHASH_HAMMING_STRICT && jaccard >= JACCARD_STRICT)
          || (hamming <= SIMHASH_HAMMING_RELAXED && jaccard >= JACCARD_RELAXED)
        ) {
          return fp;
        }
      }
    }
    return undefined;
  }
}
