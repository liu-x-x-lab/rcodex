import type { MemoryProposalKind, MemoryScope } from "./memory-bridge-types.js";
import {
  computeMemorySemanticSimilarity,
  jaccardSimilarity,
  normalizeMemoryTextForFingerprint,
  sha256Hex,
  tokenizeForFingerprint,
} from "./memory-fingerprint.js";
import type { MemoryEntryIndexRecord } from "./memory-governance-types.js";

const CONFLICT_CHECK_KINDS = new Set<MemoryProposalKind>([
  "decision",
  "pitfall",
  "convention",
  "rule",
]);

const STRONG_CONSTRAINT_RE =
  /(禁止|不得|严禁|切勿|不要|不可|不能|改为|替代|替换|必须|务必|移除|弃用|取消|优先|一律|never|must|forbid|avoid|deprecated|instead|replace)/iu;

const NEGATIVE_DIRECTIVE_RE =
  /(禁止|不得|严禁|切勿|不要|不可|不能|移除|弃用|取消|不再|never|forbid|avoid|deprecated)/iu;

const REVERSAL_DIRECTIVE_RE =
  /(改为|替代|替换|不再|弃用|取消|回滚|撤销|废除|推翻|instead|replace|deprecated|rollback|revert)/iu;

export function hasMemoryReversalDirective(text: string): boolean {
  return REVERSAL_DIRECTIVE_RE.test(text);
}

export function hasMemoryPolarityOpposition(existingText: string, incomingText: string): boolean {
  return NEGATIVE_DIRECTIVE_RE.test(existingText) !== NEGATIVE_DIRECTIVE_RE.test(incomingText);
}

const VERSION_TOKEN_RE = /\b(?:v\d+(?:\.\d+)+|v\d+|第\s*\d+\s*版)\b/giu;
const UNIT_VALUE_RE = /(\d+(?:\.\d+)?)\s*(ms|s|sec|min|m|h|kb|mb|gb|%|tokens?|chars?|轮|条|次|分钟|小时|秒|天|字节|字符)(?![a-z])/giu;
const BOUND_VALUE_RE = /(>=|<=|>|<|=|上限|下限|最多|最少|至少|不超过|不少于)\s*(\d+(?:\.\d+)?)/giu;

function normalizeNumericUnit(rawUnit: string): string {
  const u = rawUnit.toLowerCase();
  if (u === "sec" || u === "秒") return "s";
  if (u === "min" || u === "分钟") return "min";
  if (u === "h" || u === "小时") return "h";
  if (u === "tokens" || u === "token") return "token";
  if (u === "chars" || u === "char" || u === "字符") return "char";
  if (u === "字节") return "byte";
  return u;
}

function extractVersionTokens(text: string): string[] {
  const matches = text.match(VERSION_TOKEN_RE) ?? [];
  return [...new Set(matches.map((m) => m.toLowerCase().replace(/\s+/g, "")))].sort();
}

function extractUnitValueMap(text: string): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const m of text.matchAll(UNIT_VALUE_RE)) {
    const val = m[1];
    const unit = m[2];
    if (!val || !unit) continue;
    const key = `u:${normalizeNumericUnit(unit)}`;
    const set = map.get(key) ?? new Set<string>();
    set.add(val);
    map.set(key, set);
  }
  for (const m of text.matchAll(BOUND_VALUE_RE)) {
    const op = m[1]?.toLowerCase();
    const val = m[2];
    if (!op || !val) continue;
    const key = `b:${op}`;
    const set = map.get(key) ?? new Set<string>();
    set.add(val);
    map.set(key, set);
  }
  return map;
}

function arraysDiffer(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return true;
  }
  return false;
}

/** 检测近似条目的版本号变化或同量纲数值/阈值变化（防止近似结论被当成等价重复静默合并）。 */
export function detectVersionOrThresholdDivergence(
  existingText: string,
  incomingText: string,
): { versionChanged: boolean; thresholdChanged: boolean } {
  const verA = extractVersionTokens(existingText);
  const verB = extractVersionTokens(incomingText);
  const versionChanged = verA.length > 0 && verB.length > 0 && arraysDiffer(verA, verB);

  const mapA = extractUnitValueMap(existingText);
  const mapB = extractUnitValueMap(incomingText);
  let thresholdChanged = false;
  for (const [unitKey, valsA] of mapA.entries()) {
    const valsB = mapB.get(unitKey);
    if (!valsB) continue;
    if (arraysDiffer([...valsA].sort(), [...valsB].sort())) {
      thresholdChanged = true;
      break;
    }
  }

  return { versionChanged, thresholdChanged };
}

export interface ConflictDetectionResult {
  existingEntry: MemoryEntryIndexRecord;
  conflictReason: string;
  overlapPaths: string[];
  topicOverlap: number;
  hasReversal: boolean;
  polarityOpposite: boolean;
  versionChanged: boolean;
  thresholdChanged: boolean;
}

// 短标题与长正文直接做全集 Jaccard 容易稀释同一业务对象。只有具体文件内的
// 强制与禁止对立、置顶规则被显式推翻时，才核对双方共同指向的字段或标题主题。
function subjectOverlap(title: string, body: string, otherTitle: string, otherBody: string): number {
  const fields = (text: string): string[] => text.match(/\b[a-z][a-z0-9]*(?:[A-Z][a-z0-9]+)+\b/g) ?? [];
  const a = fields(body), b = fields(otherBody);
  if (new Set(a.filter(x => b.includes(x))).size >= 2) return jaccardSimilarity(a,b);
  const terms = (text:string) => new Set(tokenizeForFingerprint(text).filter(t =>
    !/^(规则|约定|必须|严禁|禁止|改为|要求|不要|需要|调整|优化|方案|实现|使用|默认|配置)$/.test(t)));
  const left = terms(title), right = terms(otherTitle);
  const leftBody = terms(body), rightBody = terms(otherBody);
  const sharedBody = [...leftBody].filter(t => rightBody.has(t));
  if (!sharedBody.length || ![...left].some(t => right.has(t))) return 0;
  const coverage = (subject: Set<string>, other: Set<string>, text: Set<string>) => {
    const hits = [...subject].filter(t => other.has(t) || text.has(t));
    return hits.length >= 2 && hits.some(t => text.has(t)) ? hits.length / subject.size : 0;
  };
  return Math.max(coverage(left,right,rightBody),coverage(right,left,leftBody));
}

function normalizePathList(paths?: string[]): string[] {
  if (!paths || paths.length === 0) return [];
  return [...new Set(paths.map((p) => p.trim().replace(/\\/g, "/").replace(/^\/+/, "")).filter(Boolean))];
}

function sameScopeBucket(
  entry: MemoryEntryIndexRecord,
  target: { scope: MemoryScope; projectId?: string; groupId?: string; botId?: string },
): boolean {
  if (entry.scope !== target.scope) return false;
  if (target.scope === "project") return entry.projectId === target.projectId;
  if (target.scope === "group") return entry.groupId === target.groupId;
  if (target.scope === "bot_project") {
    return entry.botId === target.botId && entry.projectId === target.projectId;
  }
  if (target.scope === "bot_global") return entry.botId === target.botId;
  return true;
}

/**
 * 规则冲突检测器（纯内存扫描，耗时 < 5ms）：
 * - 仅针对 decision / pitfall / convention / rule 规则类条目或覆盖 Pinned 铁律；
 * - 命中同域同路径或高主题重合度且存在约束表述分歧时，隔离新草稿进冲突队列，严禁矛盾新规注入 Prompt。
 */
export function detectMemoryConflict(input: {
  candidates: MemoryEntryIndexRecord[];
  scope: MemoryScope;
  kind: MemoryProposalKind;
  projectId?: string;
  groupId?: string;
  botId?: string;
  title: string;
  content: string;
  relatedPaths?: string[];
  getExistingContent?: (entry: MemoryEntryIndexRecord) => string;
}): ConflictDetectionResult | null {
  if (!CONFLICT_CHECK_KINDS.has(input.kind)) {
    return null;
  }

  const incomingText = `${input.title}\n${input.content}`;
  const incomingHash = sha256Hex(normalizeMemoryTextForFingerprint(incomingText));
  const incomingTokens = tokenizeForFingerprint(incomingText);
  const incomingPaths = normalizePathList(input.relatedPaths);
  const incomingPathSet = new Set(incomingPaths);
  const incomingHasConstraint = STRONG_CONSTRAINT_RE.test(incomingText);
  const incomingNeg = NEGATIVE_DIRECTIVE_RE.test(incomingText);

  let bestMatch: ConflictDetectionResult | null = null;

  for (const entry of input.candidates) {
    if (entry.status !== "active" && entry.status !== "stale") continue;
    if (!sameScopeBucket(entry, input)) continue;

    const existingBody = input.getExistingContent?.(entry) ?? entry.overview ?? entry.abstract;
    const existingText = `${entry.title}\n${existingBody}`;
    const existingHash = sha256Hex(normalizeMemoryTextForFingerprint(existingText));
    // 完全一致的内容属于重复沉淀，不记为冲突
    if (existingHash === incomingHash) continue;

    const existingPaths = normalizePathList(entry.relatedPaths);
    const overlapPaths = existingPaths.filter((p) => incomingPathSet.has(p));
    const existingTokens = tokenizeForFingerprint(existingText);
    let topicOverlap = jaccardSimilarity(existingTokens, incomingTokens);

    // 公共约定、目录及通用说明文件不能作为同一业务主题的证据。
    const hasPathOverlap = overlapPaths.some(p => /\.[a-z0-9]{1,12}$/i.test(p)
      && !/(?:^|\/)(?:agents(?:\.local)?|readme|changelog|contributing)\.md$/i.test(p));
    const { versionChanged, thresholdChanged } = detectVersionOrThresholdDivergence(existingText, incomingText);
    const hasHardDivergence = versionChanged || thresholdChanged;
    if (!hasPathOverlap && topicOverlap < 0.55) continue;

    const existingHasConstraint = STRONG_CONSTRAINT_RE.test(existingText);
    const existingNeg = NEGATIVE_DIRECTIVE_RE.test(existingText);
    const polarityOpposite = incomingNeg !== existingNeg;
    const hasReversal = REVERSAL_DIRECTIVE_RE.test(incomingText);

    const opposed = polarityOpposite && /必须|务必|must/i.test(existingNeg ? incomingText : existingText)
      && /禁止|严禁|不得|never|forbid/i.test(existingNeg ? existingText : incomingText);
    if (hasPathOverlap && ((entry.pinned && hasReversal) || (opposed && !hasReversal))) {
      topicOverlap = Math.max(topicOverlap, subjectOverlap(entry.title,existingBody,input.title,input.content));
    }

    // 同极性且无推翻/版本/阈值变化的高度同义复述（非置顶铁律）属于同义合并而非规则冲突
    if (
      !entry.pinned
      && !polarityOpposite
      && !hasReversal
      && !hasHardDivergence
      && computeMemorySemanticSimilarity(existingText, incomingText) >= 0.85
    ) {
      continue;
    }

    const semanticConflictSignal =
      topicOverlap >= 0.42
      || (polarityOpposite && topicOverlap >= 0.32)
      || (hasReversal && topicOverlap >= 0.22)
      || (hasHardDivergence && topicOverlap >= 0.35);
    if (!semanticConflictSignal) continue;

    const directiveDivergence =
      (incomingHasConstraint || existingHasConstraint || hasHardDivergence || polarityOpposite || hasReversal)
      && semanticConflictSignal;
    const pinnedOverlap = entry.pinned && semanticConflictSignal;

    if (!directiveDivergence && !pinnedOverlap) continue;

    const overlapPercent = Math.round(topicOverlap * 100);
    const reasonParts: string[] = [];
    if (overlapPaths.length > 0) {
      reasonParts.push(`同路径 ${overlapPaths.slice(0, 2).join("、")}`);
    } else {
      reasonParts.push(`主题重合度 ${overlapPercent}%`);
    }
    if (entry.pinned) {
      reasonParts.push("与置顶铁律存在表述分歧");
    } else if (versionChanged || thresholdChanged) {
      reasonParts.push("版本号或关键数值阈值发生变化");
    } else {
      reasonParts.push("约束表述存在冲突");
    }

    const candidate: ConflictDetectionResult = {
      existingEntry: entry,
      conflictReason: reasonParts.join("，"),
      overlapPaths,
      topicOverlap,
      hasReversal,
      polarityOpposite,
      versionChanged,
      thresholdChanged,
    };
    if (
      !bestMatch
      || candidate.topicOverlap > bestMatch.topicOverlap
      || (candidate.topicOverlap === bestMatch.topicOverlap && entry.pinned && !bestMatch.existingEntry.pinned)
    ) {
      bestMatch = candidate;
    }
  }

  return bestMatch;
}
