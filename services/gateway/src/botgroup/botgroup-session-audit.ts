import { findCommandFiles, MAX_FILE_CHECKS } from "./botgroup-command-paths.js";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import { redactMemorySecrets } from "../gateway-memory-validation.js";
import type { SessionTimelineEntry } from "../session-history.js";
import { isSilentPassOutput, stripBotGroupActionFences } from "./botgroup-autonomous.js";
import {
  BOTGROUP_MAX_MESSAGE_BYTES,
  BOTGROUP_SESSION_EVENT_MAX_BYTES,
  truncateUtf8,
  type BotGroupHandoverCapsule,
  type BotGroupSessionAuditSummary,
  type BotGroupTurnCachePoint,
  type BotGroupTurnMetrics,
} from "./botgroup-types.js";

const execFileAsync = promisify(execFile);

const MEMORY_SECTION_RE = /(?:^|\n)(## (?:记忆与项目索引[^\n]*|记忆检索[^\n]*|记忆上下文[^\n]*)\n[\s\S]*?)(?=\n## [^\n]+|$)/g;
const MEMORY_TAG_RE = /<memory_context>([\s\S]*?)<\/memory_context>/gi;
const MIN_PROGRESS_MEANINGFUL_CHARS = 4;
const MIN_PROGRESS_NON_WS_CHARS = 6;
const MAX_CLONE_DEPTH = 24;
const BOTGROUP_AUDIT_MAX_TURN_CACHE_POINTS = 40;
const REDACT_CHUNK_CHARS = 4_096;
const SENSITIVE_KEY_RE = /^(?:authorization|api[_-]?key|password|passwd|secret|private[_-]?key|access[_-]?token|refresh[_-]?token)$/i;

/**
 * 按行与有界块调用 redactMemorySecrets，避免超长连续字母数字串触发 [A-Z0-9_]* 正则回溯阻塞事件循环。
 */
function redactStringSafely(raw: string): string {
  if (raw.length <= REDACT_CHUNK_CHARS) {
    return redactMemorySecrets(raw);
  }
  const lines = raw.split("\n");
  const outLines: string[] = [];
  for (const line of lines) {
    if (line.length <= REDACT_CHUNK_CHARS) {
      outLines.push(redactMemorySecrets(line));
      continue;
    }
    let chunked = "";
    for (let offset = 0; offset < line.length; offset += REDACT_CHUNK_CHARS) {
      chunked += redactMemorySecrets(line.slice(offset, offset + REDACT_CHUNK_CHARS));
    }
    outLines.push(chunked);
  }
  return outLines.join("\n");
}

const TOOL_ITEM_TYPES = new Set([
  "commandExecution",
  "fileChange",
  "dynamicToolCall",
  "mcpToolCall",
  "toolCall",
]);

/** 估算提示词字符数与 Token 数（与 memory-bridge 一致，采用 UTF-8 字节数 / 3 向上取整）。 */
export function estimatePromptMetrics(promptText: string): {
  promptChars: number;
  estimatedPromptTokens: number;
} {
  const text = String(promptText ?? "");
  const promptChars = text.length;
  const promptBytes = Buffer.byteLength(text, "utf8");
  return {
    promptChars,
    estimatedPromptTokens: promptBytes > 0 ? Math.ceil(promptBytes / 3) : 0,
  };
}

/**
 * 清洗并过滤智能体工具调用间隙产出的阶段性正文：
 * - 剥离内部 botgroup-action 控制块，防止未解析控制文本外泄到公屏；
 * - 过滤 [PASS] 与极短碎片/纯标点噪音，控制单条体积上限。
 */
export function sanitizeProgressText(rawText: string): string | undefined {
  const cleaned = stripBotGroupActionFences(String(rawText ?? ""));
  if (!cleaned || isSilentPassOutput(cleaned)) {
    return undefined;
  }
  const nonWsCount = cleaned.replace(/\s+/g, "").length;
  if (nonWsCount < MIN_PROGRESS_NON_WS_CHARS) {
    return undefined;
  }
  const meaningfulCount = cleaned.replace(/[\s\p{P}\p{S}]+/gu, "").length;
  if (meaningfulCount < MIN_PROGRESS_MEANINGFUL_CHARS) {
    return undefined;
  }
  return truncateUtf8(cleaned, BOTGROUP_MAX_MESSAGE_BYTES).text;
}

/** 计算过程播报文本的归一化防重指纹，避免双流协议或重放导致重复刷屏。 */
export function buildProgressTextFingerprint(text: string): string {
  const normalized = text.trim().replace(/\s+/g, " ");
  return createHash("sha1").update(normalized, "utf8").digest("hex");
}

function truncateUtf8BytesWithNotice(text: string, maxBytes: number, notice: string): string {
  const noticeBytes = Buffer.byteLength(notice, "utf8");
  const totalBytes = Buffer.byteLength(text, "utf8");
  if (totalBytes <= maxBytes) return text;
  const budget = Math.max(0, maxBytes - noticeBytes);
  const buf = Buffer.from(text, "utf8");
  let end = Math.min(buf.length, budget);
  let sliced = buf.subarray(0, end).toString("utf8");
  while (sliced.endsWith("\uFFFD") && end > 0) {
    end -= 1;
    sliced = buf.subarray(0, end).toString("utf8");
  }
  return `${sliced}${notice}`;
}

function cloneAndRedactValue(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
  parentKey?: string,
): unknown {
  if (typeof value === "string") {
    if (parentKey && SENSITIVE_KEY_RE.test(parentKey) && value.trim()) {
      return "[已隐藏凭据]";
    }
    return redactStringSafely(value);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (depth >= MAX_CLONE_DEPTH) {
    return "[嵌套层级过深已省略]";
  }
  if (seen.has(value)) {
    return "[循环引用已省略]";
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => cloneAndRedactValue(item, depth + 1, seen));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = cloneAndRedactValue(v, depth + 1, seen, k);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

function clipLargeStringsInPlace(
  value: unknown,
  maxStringBytes: number,
  depth = 0,
): boolean {
  if (depth >= MAX_CLONE_DEPTH || value === null || typeof value !== "object") {
    return false;
  }
  let changed = false;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      if (typeof item === "string") {
        if (Buffer.byteLength(item, "utf8") > maxStringBytes) {
          value[i] = truncateUtf8BytesWithNotice(
            item,
            maxStringBytes,
            "\n…[审计视图单字段已截断]",
          );
          changed = true;
        }
      } else if (clipLargeStringsInPlace(item, maxStringBytes, depth + 1)) {
        changed = true;
      }
    }
    return changed;
  }
  const rec = value as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    const val = rec[key];
    if (typeof val === "string") {
      if (Buffer.byteLength(val, "utf8") > maxStringBytes) {
        rec[key] = truncateUtf8BytesWithNotice(
          val,
          maxStringBytes,
          "\n…[审计视图单字段已截断]",
        );
        changed = true;
      }
    } else if (clipLargeStringsInPlace(val, maxStringBytes, depth + 1)) {
      changed = true;
    }
  }
  return changed;
}

/**
 * 对单条会话事件执行深拷贝、明文凭据脱敏与 120KB 防 OOM 体积钳制，
 * 绝不原地修改底层会话缓存对象。
 */
export function redactAndBoundAuditEvent(
  entry: SessionTimelineEntry,
  maxBytes = BOTGROUP_SESSION_EVENT_MAX_BYTES,
): { entry: SessionTimelineEntry; clipped: boolean } {
  const cloned = cloneAndRedactValue(entry, 0, new WeakSet<object>()) as SessionTimelineEntry;
  let serialized = JSON.stringify(cloned);
  if (Buffer.byteLength(serialized, "utf8") <= maxBytes) {
    return { entry: cloned, clipped: false };
  }

  let clipped = false;
  for (const threshold of [32 * 1024, 12 * 1024, 4 * 1024, 1024]) {
    if (clipLargeStringsInPlace(cloned, threshold)) {
      clipped = true;
    }
    serialized = JSON.stringify(cloned);
    if (Buffer.byteLength(serialized, "utf8") <= maxBytes) {
      return { entry: cloned, clipped: true };
    }
  }

  // 若事件本身结构极为庞大（例如包含成百上千小字段），降级为安全有界预览并确保二次 JSON 转义后仍 <= maxBytes。
  const msgRec = (cloned.message ?? {}) as unknown as Record<string, unknown>;
  const originalBytes = Buffer.byteLength(serialized, "utf8");
  const buildFallbackEntry = (previewText: string): SessionTimelineEntry => ({
    ...(typeof (cloned as unknown as Record<string, unknown>).sequence === "number"
      ? { sequence: (cloned as unknown as Record<string, unknown>).sequence }
      : {}),
    message: {
      type: typeof msgRec.type === "string" ? msgRec.type : "session-output",
      ...(typeof msgRec.sessionId === "string" ? { sessionId: msgRec.sessionId } : {}),
      timestamp: typeof msgRec.timestamp === "string" ? msgRec.timestamp : new Date(0).toISOString(),
      payload: {
        truncated: true,
        originalBytes,
        preview: previewText,
      },
    } as unknown as SessionTimelineEntry["message"],
  });

  let budget = Math.max(256, Math.floor(maxBytes / 2));
  let fallbackEntry = buildFallbackEntry(
    truncateUtf8BytesWithNotice(serialized, budget, "\n…[事件超出 120KB 上限已截断]"),
  );
  while (Buffer.byteLength(JSON.stringify(fallbackEntry), "utf8") > maxBytes && budget > 64) {
    budget = Math.floor(budget * 0.6);
    fallbackEntry = buildFallbackEntry(
      truncateUtf8BytesWithNotice(serialized, budget, "\n…[事件超出 120KB 上限已截断]"),
    );
  }
  return { entry: fallbackEntry, clipped: clipped || true };
}

/** 从单条会话事件提取发送给模型的 Prompt 正文（兼容多种 Provider/测试事件格式）。 */
export function extractPromptTextFromEntry(entry: SessionTimelineEntry | undefined): string | undefined {
  const msg = entry?.message as unknown as Record<string, unknown> | undefined;
  if (!msg || typeof msg !== "object") return undefined;
  const type = typeof msg.type === "string" ? msg.type : "";
  const payload = msg.payload && typeof msg.payload === "object"
    ? (msg.payload as Record<string, unknown>)
    : undefined;

  if (type === "session-user-input") {
    const candidate = typeof payload?.prompt === "string"
      ? payload.prompt
      : typeof msg.text === "string"
        ? msg.text
        : "";
    return candidate.trim() ? candidate : undefined;
  }

  if (type === "user-input" || type === "session-input") {
    const candidate = typeof msg.text === "string"
      ? msg.text
      : typeof msg.prompt === "string"
        ? msg.prompt
        : typeof payload?.text === "string"
          ? payload.text
          : typeof payload?.prompt === "string"
            ? payload.prompt
            : "";
    return candidate.trim() ? candidate : undefined;
  }

  if (type === "session-output" && payload?.eventType === "item/completed") {
    const jp = payload.jsonPayload && typeof payload.jsonPayload === "object"
      ? (payload.jsonPayload as Record<string, unknown>)
      : undefined;
    const item = jp?.item && typeof jp.item === "object" && !Array.isArray(jp.item)
      ? (jp.item as Record<string, unknown>)
      : undefined;
    if (item?.type === "userMessage") {
      if (typeof item.text === "string" && item.text.trim()) {
        return item.text;
      }
      if (Array.isArray(item.content)) {
        const parts = item.content
          .map((part) => {
            if (typeof part === "string") return part;
            if (part && typeof part === "object" && typeof (part as Record<string, unknown>).text === "string") {
              return String((part as Record<string, unknown>).text);
            }
            return "";
          })
          .filter(Boolean);
        const joined = parts.join("\n").trim();
        return joined || undefined;
      }
    }
  }
  return undefined;
}

/** 提取注入在 Prompt 中的记忆召回区块。 */
export function extractMemoryBlocksFromPrompt(promptText: string): string[] {
  const blocks: string[] = [];
  for (const match of promptText.matchAll(MEMORY_SECTION_RE)) {
    const block = match[1]?.trim();
    if (block) blocks.push(block);
  }
  if (blocks.length === 0) {
    for (const match of promptText.matchAll(MEMORY_TAG_RE)) {
      const block = match[1]?.trim();
      if (block) blocks.push(block);
    }
  }
  return blocks;
}

function toNonNegativeInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 0 ? Math.trunc(value) : 0;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

/** 计算缓存命中率（0~100，保留 1 位小数）；仅在 inputTokens > 0 时返回。 */
export function computeCacheHitRate(
  cachedInputTokens: number,
  inputTokens: number,
): number | undefined {
  if (!Number.isFinite(inputTokens) || inputTokens <= 0) {
    return undefined;
  }
  const safeCached = Number.isFinite(cachedInputTokens) ? Math.max(0, cachedInputTokens) : 0;
  const clamped = Math.min(inputTokens, safeCached);
  return Math.round((clamped / inputTokens) * 1000) / 10;
}

/** 合并首请求缓存指标：按输入量加权累计，未知缓存量不计为零命中。 */
export function mergeTurnMetrics(
  previous?: BotGroupTurnMetrics,
  delta?: BotGroupTurnMetrics,
): BotGroupTurnMetrics {
  const result: BotGroupTurnMetrics = {};
  for (const metrics of [previous, delta]) {
    if (!metrics) continue;
    const input = metrics.firstRequestInputTokens;
    const cached = metrics.firstRequestCachedTokens;
    if (
      !input
      || !Number.isSafeInteger(input)
      || input <= 0
      || cached === undefined
      || !Number.isSafeInteger(cached)
      || cached < 0
    ) {
      continue;
    }
    result.firstRequestInputTokens = (result.firstRequestInputTokens ?? 0) + input;
    result.firstRequestCachedTokens =
      (result.firstRequestCachedTokens ?? 0) + Math.min(input, cached);
    result.firstRequestCacheHitRate = computeCacheHitRate(
      result.firstRequestCachedTokens,
      result.firstRequestInputTokens,
    );
  }
  return result;
}

type TurnUsageAccumRecord =
  | { kind: "delta"; inputTokens: number; cachedInputTokens: number; at?: string }
  | { kind: "cumulative"; cumIn: number; cumCached: number; at?: string };

/** 从事件流中按轮次提取/去重每轮增量输入与缓存命中率，尾部上限 40 轮。 */
export function extractTurnCacheTrend(entries: SessionTimelineEntry[]): {
  cacheHitRate?: number;
  turnCacheTrend?: BotGroupTurnCachePoint[];
} {
  const orderedTurns = new Map<string, TurnUsageAccumRecord>();
  let promptRound = 0;
  let startedRound = 0;
  let fallbackSeq = 0;

  for (const entry of entries) {
    const promptText = extractPromptTextFromEntry(entry);
    if (promptText) {
      promptRound += 1;
    }

    const msg = entry?.message as unknown as Record<string, unknown> | undefined;
    if (!msg || typeof msg !== "object") continue;
    if (msg.type !== "session-output") continue;
    const payload = msg.payload && typeof msg.payload === "object"
      ? (msg.payload as Record<string, unknown>)
      : undefined;
    if (!payload) continue;

    const eventType = typeof payload.eventType === "string" ? payload.eventType : "";
    if (eventType === "turn/started") {
      startedRound += 1;
      continue;
    }
    if (eventType !== "thread/tokenUsage/updated") continue;

    const jp = payload.jsonPayload && typeof payload.jsonPayload === "object"
      ? (payload.jsonPayload as Record<string, unknown>)
      : undefined;
    const tokenUsage = jp?.tokenUsage && typeof jp.tokenUsage === "object"
      ? (jp.tokenUsage as Record<string, unknown>)
      : undefined;
    if (!tokenUsage) continue;

    const rawTurnId = typeof jp?.turnId === "string" && jp.turnId.trim()
      ? jp.turnId.trim()
      : undefined;
    const at = typeof msg.timestamp === "string" && msg.timestamp.trim()
      ? msg.timestamp.trim()
      : undefined;
    const isDelta = tokenUsage.mode === "delta";

    if (isDelta) {
      const block = (
        (tokenUsage.turnUsage && typeof tokenUsage.turnUsage === "object" ? tokenUsage.turnUsage : undefined)
        ?? (tokenUsage.total && typeof tokenUsage.total === "object" ? tokenUsage.total : undefined)
        ?? (tokenUsage.last && typeof tokenUsage.last === "object" ? tokenUsage.last : undefined)
      ) as Record<string, unknown> | undefined;
      if (!block) continue;
      const inputTokens = toNonNegativeInt(block.inputTokens);
      if (inputTokens <= 0) continue;
      const cachedInputTokens = Math.min(inputTokens, toNonNegativeInt(block.cachedInputTokens));
      const key = rawTurnId ? `delta:tid:${rawTurnId}` : `delta:seq:${++fallbackSeq}`;
      orderedTurns.set(key, {
        kind: "delta",
        inputTokens,
        cachedInputTokens,
        ...(at ? { at } : {}),
      });
      continue;
    }

    const totalBlock = (
      (tokenUsage.total && typeof tokenUsage.total === "object" ? tokenUsage.total : undefined)
      ?? (tokenUsage.turnUsage && typeof tokenUsage.turnUsage === "object" ? tokenUsage.turnUsage : undefined)
      ?? (tokenUsage.last && typeof tokenUsage.last === "object" ? tokenUsage.last : undefined)
    ) as Record<string, unknown> | undefined;
    if (!totalBlock) continue;
    const cumIn = toNonNegativeInt(totalBlock.inputTokens);
    if (cumIn <= 0) continue;
    const cumCached = Math.min(cumIn, toNonNegativeInt(totalBlock.cachedInputTokens));
    const roundBucket = promptRound > 0
      ? `p:${promptRound}`
      : startedRound > 0
        ? `s:${startedRound}`
        : `seq:${++fallbackSeq}`;
    const key = rawTurnId ? `cum:tid:${rawTurnId}` : `cum:${roundBucket}`;
    orderedTurns.set(key, {
      kind: "cumulative",
      cumIn,
      cumCached,
      ...(at ? { at } : {}),
    });
  }

  if (orderedTurns.size === 0) {
    return {};
  }

  const allPoints: BotGroupTurnCachePoint[] = [];
  let prevCumIn = 0;
  let prevCumCached = 0;
  let sumInput = 0;
  let sumCached = 0;
  let turnNumber = 0;

  for (const record of orderedTurns.values()) {
    let inputTokens = 0;
    let cachedInputTokens = 0;
    if (record.kind === "delta") {
      inputTokens = record.inputTokens;
      cachedInputTokens = record.cachedInputTokens;
    } else {
      if (record.cumIn < prevCumIn) {
        // 上下文压缩或线程重开导致累计值回退时，重置累加基线按新值起算。
        prevCumIn = 0;
        prevCumCached = 0;
      }
      inputTokens = record.cumIn - prevCumIn;
      cachedInputTokens = Math.min(inputTokens, Math.max(0, record.cumCached - prevCumCached));
      prevCumIn = record.cumIn;
      prevCumCached = record.cumCached;
    }

    if (inputTokens <= 0) continue;
    turnNumber += 1;
    sumInput += inputTokens;
    sumCached += cachedInputTokens;
    const hitRate = computeCacheHitRate(cachedInputTokens, inputTokens) ?? 0;
    allPoints.push({
      turn: turnNumber,
      inputTokens,
      cachedInputTokens,
      hitRate,
      ...(record.at ? { at: record.at } : {}),
    });
  }

  if (allPoints.length === 0) {
    return {};
  }

  const cacheHitRate = computeCacheHitRate(sumCached, sumInput);
  return {
    ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
    turnCacheTrend: allPoints.slice(-BOTGROUP_AUDIT_MAX_TURN_CACHE_POINTS),
  };
}

/** 聚合计算单次会话事件列表的审计指标摘要（Prompt 体积、Token 估算、记忆召回块、工具调用次数）。 */
export function summarizeSessionEventsAudit(
  entries: SessionTimelineEntry[],
  options?: { truncated?: boolean; fallbackTurnCount?: number },
): BotGroupSessionAuditSummary & { eventCount: number } {
  let userTurnCount = 0;
  let turnStartedCount = 0;
  let totalPromptChars = 0;
  let totalPromptBytes = 0;
  let memoryBlocksCount = 0;
  let memoryChars = 0;
  let citationBlocksCount = 0;
  let citationChars = 0;
  const toolKeys = new Set<string>();

  entries.forEach((entry, index) => {
    const promptText = extractPromptTextFromEntry(entry);
    if (promptText) {
      userTurnCount += 1;
      totalPromptChars += promptText.length;
      totalPromptBytes += Buffer.byteLength(promptText, "utf8");
      const memoryBlocks = extractMemoryBlocksFromPrompt(promptText);
      for (const block of memoryBlocks) {
        memoryBlocksCount += 1;
        memoryChars += block.length;
      }
    }

    const msg = entry?.message as unknown as Record<string, unknown> | undefined;
    if (!msg || typeof msg !== "object") return;
    const type = typeof msg.type === "string" ? msg.type : "";
    const payload = msg.payload && typeof msg.payload === "object"
      ? (msg.payload as Record<string, unknown>)
      : undefined;

    if (type === "session-memory-citation" && Array.isArray(payload?.entries)) {
      for (const item of payload.entries) {
        if (!item || typeof item !== "object") continue;
        const note = typeof (item as Record<string, unknown>).note === "string"
          ? String((item as Record<string, unknown>).note)
          : "";
        if (note) {
          citationBlocksCount += 1;
          citationChars += note.length;
        }
      }
    }

    if (type === "session-timeline" && Array.isArray(payload?.items)) {
      payload.items.forEach((rawItem, itemIdx) => {
        if (!rawItem || typeof rawItem !== "object") return;
        const item = rawItem as Record<string, unknown>;
        if (item.kind !== "tool-call") return;
        const callId = typeof item.callId === "string" && item.callId.trim()
          ? item.callId.trim()
          : typeof item.itemId === "string" && item.itemId.trim()
            ? item.itemId.trim()
            : `tl:${index}:${itemIdx}`;
        toolKeys.add(callId);
      });
    }

    if (type === "session-output" && payload) {
      const eventType = typeof payload.eventType === "string" ? payload.eventType : "";
      if (eventType === "turn/started") {
        turnStartedCount += 1;
      }
      if (eventType === "item/started" || eventType === "item/updated" || eventType === "item/completed") {
        const jp = payload.jsonPayload && typeof payload.jsonPayload === "object"
          ? (payload.jsonPayload as Record<string, unknown>)
          : undefined;
        const item = jp?.item && typeof jp.item === "object" && !Array.isArray(jp.item)
          ? (jp.item as Record<string, unknown>)
          : undefined;
        const itemType = typeof item?.type === "string" ? item.type : "";
        if (item && TOOL_ITEM_TYPES.has(itemType)) {
          const itemId = typeof item.id === "string" && item.id.trim()
            ? item.id.trim()
            : `so:${index}`;
          toolKeys.add(itemId);
        }
      }
    }
  });

  if (memoryBlocksCount === 0 && citationBlocksCount > 0) {
    memoryBlocksCount = citationBlocksCount;
    memoryChars = citationChars;
  }

  const turnCount = userTurnCount > 0
    ? userTurnCount
    : turnStartedCount > 0
      ? turnStartedCount
      : Math.max(0, options?.fallbackTurnCount ?? 0);

  const turnCache = extractTurnCacheTrend(entries);

  return {
    eventCount: entries.length,
    turnCount,
    totalPromptChars,
    estimatedPromptTokens: totalPromptBytes > 0 ? Math.ceil(totalPromptBytes / 3) : 0,
    memoryBlocksCount,
    memoryChars,
    toolCallCount: toolKeys.size,
    truncated: Boolean(options?.truncated),
    ...(turnCache.cacheHitRate !== undefined ? { cacheHitRate: turnCache.cacheHitRate } : {}),
    ...(turnCache.turnCacheTrend ? { turnCacheTrend: turnCache.turnCacheTrend } : {}),
  };
}

const CAPSULE_MAX_RECENT_FILES = 8;
const CAPSULE_LAST_REPLY_MAX_CHARS = 200;
const COMMAND_SCAN_MAX_CHARS = 16_384;
const FILE_TITLE_PREFIX_RE =
  /^(?:File|Read|Write|Edit|read_file|write_file|edit_file|view_file|replace_file_content|multi_replace_file_content|apply_patch|查阅|修改|写入|读取)\s+(.+)$/i;
const PATH_ARG_KEYS = ["path", "filePath", "TargetFile", "AbsolutePath", "Path", "targetFile", "file"] as const;
const INTERNAL_MCP_SCHEMA_PATH_RE = /antigravity-profiles\/[^/]+\/(?:.*\/)?mcp\/.+\.json$/i;
const WORKTREE_SEGMENT_RE = /\/_worktrees\/[^/]+\/(.+)$/;
const PATCH_FILE_HEADER_RE = /^(?:\*\*\* (?:Update|Add|Delete) File:\s*(.+)|(?:\+\+\+|---)\s+[ab]\/(.+))$/gm;
const COMMAND_FILE_TOKEN_RE = /(?:^|[\s"'`=(,])((?:file:\/\/)?(?:\.{0,2}\/|\/)?[A-Za-z0-9_@.-]+(?:\/[A-Za-z0-9_@.-]+)*\.[A-Za-z0-9]{1,8})(?=$|[\s"'`),:;])/g;
const IGNORED_COMMAND_PATH_PREFIXES = ["/bin/", "/usr/", "/dev/", "/proc/", "/sys/", "/etc/", "/var/tmp/"];
const ALLOWED_COMMAND_EXTENSIONS = new Set([
  "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "json", "md", "mdx",
  "py", "dart", "go", "rs", "java", "kt", "swift", "c", "cc", "cpp", "h", "hpp",
  "css", "scss", "less", "html", "vue", "svelte", "sql", "yaml", "yml", "toml", "sh", "xml",
]);

function normalizeExtractedFilePath(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  let cleaned = raw.trim().replace(/^['"`]+|['"`]+$/g, "").replace(/^file:\/\//i, "").trim();
  if (!cleaned || cleaned.includes("\n") || /^https?:\/\//i.test(cleaned)) return undefined;
  if (cleaned.length > 240) cleaned = cleaned.slice(-240);
  if (!cleaned.includes("/") && !cleaned.includes("\\") && !/\.[a-z0-9]{1,8}$/i.test(cleaned)) {
    return undefined;
  }
  const slashNorm = cleaned.replace(/\\/g, "/");
  if (INTERNAL_MCP_SCHEMA_PATH_RE.test(slashNorm)) return undefined;
  return slashNorm;
}

function canonicalizeCapsuleFilePath(
  rawPath: string,
  normalizedWorkspace?: string,
): { display: string; key: string } | undefined {
  const slash = rawPath.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  const norm = path.posix.normalize(slash);
  if (!norm || norm === "." || norm === "/" || INTERNAL_MCP_SCHEMA_PATH_RE.test(norm)) {
    return undefined;
  }
  let display = norm;
  if (normalizedWorkspace) {
    if (norm === normalizedWorkspace) return undefined;
    if (norm.startsWith(`${normalizedWorkspace}/`)) {
      display = norm.slice(normalizedWorkspace.length + 1);
    } else if (normalizedWorkspace.startsWith("/") && norm.startsWith("../")) {
      const tail = norm.replace(/^(?:\.\.\/)+/, "");
      if (`/${tail}`.startsWith(`${normalizedWorkspace}/`)) {
        display = `/${tail}`.slice(normalizedWorkspace.length + 1);
      }
    }
  }
  if (display === norm) {
    const wtMatch = display.match(WORKTREE_SEGMENT_RE);
    if (wtMatch?.[1]) {
      display = wtMatch[1];
    }
  }
  display = display.replace(/^\.\//, "");
  if (!display || INTERNAL_MCP_SCHEMA_PATH_RE.test(display)) return undefined;
  const key = display.replace(/^(?:\.\.\/)+/, "").replace(/^\/+/, "");
  if (!key) return undefined;
  return { display, key };
}

function extractPathsFromPatchText(raw: unknown, sink: string[]): void {
  if (typeof raw !== "string" || !raw) return;
  const slice = raw.length > COMMAND_SCAN_MAX_CHARS ? raw.slice(0, COMMAND_SCAN_MAX_CHARS) : raw;
  PATCH_FILE_HEADER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PATCH_FILE_HEADER_RE.exec(slice)) !== null) {
    const candidate = normalizeExtractedFilePath(match[1] ?? match[2]);
    if (candidate) sink.push(candidate);
  }
}

function extractPathsFromCommand(rawCommand: unknown, sink: string[]): void {
  const text = Array.isArray(rawCommand)
    ? rawCommand.map((part) => (typeof part === "string" ? part : "")).filter(Boolean).join(" ")
    : typeof rawCommand === "string"
      ? rawCommand
      : "";
  if (!text) return;
  const slice = text.length > COMMAND_SCAN_MAX_CHARS ? text.slice(0, COMMAND_SCAN_MAX_CHARS) : text;
  extractPathsFromPatchText(slice, sink);
  COMMAND_FILE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = COMMAND_FILE_TOKEN_RE.exec(slice)) !== null) {
    const token = match[1];
    if (!token || token.startsWith("-") || token.includes("*") || token.includes("?") || token.includes("$")) {
      continue;
    }
    const candidate = normalizeExtractedFilePath(token);
    if (!candidate || candidate.endsWith("/")) continue;
    if (candidate.includes("node_modules/") || candidate.includes("/.git/") || candidate.startsWith(".git/")) {
      continue;
    }
    if (IGNORED_COMMAND_PATH_PREFIXES.some((prefix) => candidate.startsWith(prefix))) {
      continue;
    }
    const extIdx = candidate.lastIndexOf(".");
    if (extIdx <= 0) continue;
    const ext = candidate.slice(extIdx + 1).toLowerCase();
    if (!ALLOWED_COMMAND_EXTENSIONS.has(ext)) continue;
    sink.push(candidate);
  }
}

function collectCommandActionPaths(actions: unknown, sink: string[]): void {
  if (!Array.isArray(actions)) return;
  for (const raw of actions) {
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const candidate = normalizeExtractedFilePath(rec.path);
    if (candidate) sink.push(candidate);
    if (typeof rec.command === "string") {
      extractPathsFromCommand(rec.command, sink);
    }
  }
}

function collectPathsFromObject(obj: unknown, sink: string[]): void {
  if (typeof obj === "string") {
    const trimmed = obj.trim();
    if (trimmed.startsWith("{") && trimmed.length <= 8_192) {
      try {
        collectPathsFromObject(JSON.parse(trimmed), sink);
      } catch {
        // 非 JSON 字符串忽略
      }
    }
    return;
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
  const rec = obj as Record<string, unknown>;
  for (const key of PATH_ARG_KEYS) {
    const candidate = normalizeExtractedFilePath(rec[key]);
    if (candidate) sink.push(candidate);
  }
  if (Array.isArray(rec.changes)) {
    for (const ch of rec.changes) {
      if (ch && typeof ch === "object") {
        const candidate = normalizeExtractedFilePath((ch as Record<string, unknown>).path);
        if (candidate) sink.push(candidate);
      }
    }
  }
}

function extractPathsFromEntry(entry: SessionTimelineEntry | undefined, budget: { remaining: number }, workspacePath?: string): string[] {
  const msg = entry?.message as unknown as Record<string, unknown> | undefined;
  if (!msg || typeof msg !== "object") return [];
  const type = typeof msg.type === "string" ? msg.type : "";
  const payload = msg.payload && typeof msg.payload === "object"
    ? (msg.payload as Record<string, unknown>)
    : undefined;
  if (!payload) return [];

  const paths: string[] = [];
  if (type === "session-timeline" && Array.isArray(payload.items)) {
    for (const rawItem of payload.items) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const item = rawItem as Record<string, unknown>;
      if (item.kind !== "tool-call") continue;
      const detail = item.detail && typeof item.detail === "object"
        ? (item.detail as Record<string, unknown>)
        : undefined;
      if (!detail) continue;
      const detailType = typeof detail.type === "string" ? detail.type : "";
      if (detailType === "read" || detailType === "write" || detailType === "edit" || detailType === "search") {
        const candidate = normalizeExtractedFilePath(detail.path);
        if (candidate) paths.push(candidate);
      } else if (detailType === "command") {
        collectCommandActionPaths(detail.commandActions, paths);
        extractPathsFromCommand(detail.command, paths);
      } else if (detailType === "file-change" && Array.isArray(detail.changes)) {
        for (const ch of detail.changes) {
          if (ch && typeof ch === "object") {
            const candidate = normalizeExtractedFilePath((ch as Record<string, unknown>).path);
            if (candidate) paths.push(candidate);
          }
        }
      }
    }
    return paths;
  }

  if (type === "session-output") {
    const jp = payload.jsonPayload && typeof payload.jsonPayload === "object"
      ? (payload.jsonPayload as Record<string, unknown>)
      : undefined;
    if (payload.eventType === "claude-code/toolSnapshot") {
      const candidate = normalizeExtractedFilePath(jp?.path);
      if (candidate) return [candidate];
      return workspacePath && typeof jp?.command === "string" ? findCommandFiles(jp.command, workspacePath, budget) : [];
    }
    const item = jp?.item && typeof jp.item === "object" && !Array.isArray(jp.item)
      ? (jp.item as Record<string, unknown>)
      : undefined;
    if (!item) return [];
    const itemType = typeof item.type === "string" ? item.type : "";
    if (itemType === "commandExecution") {
      collectCommandActionPaths(item.commandActions, paths);
      // 保留官方结构化动作，在只有命令文本时按工作目录核实文件。
      if (paths.length || !workspacePath || Array.isArray(item.command)) {
        extractPathsFromCommand(item.command, paths);
      } else if (typeof item.command === "string") {
        // 删除补丁指向的文件可能已经不存在，优先保留明确的补丁路径。
        extractPathsFromPatchText(item.command, paths);
        if (!paths.length) {
          paths.push(...findCommandFiles(item.command, workspacePath, budget, typeof item.cwd === "string" ? item.cwd : undefined));
        }
      }
      collectPathsFromObject(item.arguments, paths);
      return paths;
    }
    if (
      itemType === "fileChange"
      || itemType === "read"
      || itemType === "write"
      || itemType === "edit"
      || itemType === "dynamicToolCall"
      || itemType === "mcpToolCall"
      || itemType === "toolCall"
      || itemType === "claudeTool"
      || itemType === "acpToolCall"
    ) {
      collectPathsFromObject(item, paths);
      collectPathsFromObject(item.arguments, paths);
      collectPathsFromObject(item.input, paths);
      collectPathsFromObject(item.params, paths);
      extractPathsFromPatchText(item.patch, paths);
      extractPathsFromPatchText(item.diff, paths);
      if (typeof item.title === "string") {
        const match = item.title.trim().match(FILE_TITLE_PREFIX_RE);
        if (match) {
          const candidate = normalizeExtractedFilePath(match[1]);
          if (candidate) paths.push(candidate);
        }
      }
    }
  }
  return paths;
}

/** 轻量只读获取工作区 Git 分支与短提交号，非 Git 目录或超时静默返回空。 */
export async function readWorkspaceGitAnchor(
  workspacePath?: string,
): Promise<{ workspaceBranch?: string; headCommit?: string }> {
  const cwd = workspacePath?.trim();
  if (!cwd) return {};
  try {
    const [branchRes, commitRes] = await Promise.all([
      execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd, timeout: 1_500 }),
      execFileAsync("git", ["rev-parse", "--short", "HEAD"], { cwd, timeout: 1_500 }),
    ]);
    const branch = branchRes.stdout.trim();
    const headCommit = commitRes.stdout.trim();
    return {
      ...(branch && branch !== "HEAD" ? { workspaceBranch: branch } : {}),
      ...(headCommit ? { headCommit } : {}),
    };
  } catch {
    return {};
  }
}

/**
 * 零成本纯规则提取本轮工作现场胶囊（0 额外 LLM 调用）：
 * - recentFiles：最近读写/搜索过的 Top 8 唯一路径（按最近出现优先）；
 * - lastReplySummary：剥离 botgroup-action 后的终稿前 200 字；
 * - workspaceBranch / headCommit：当前工作区 Git 锚点。
 */
export function extractHandoverCapsuleFromTurn(input: {
  turnEvents: SessionTimelineEntry[];
  finalReplyText: string;
  workspacePath?: string;
  workspaceBranch?: string;
  headCommit?: string;
  updatedAt: string;
}): BotGroupHandoverCapsule {
  const normalizedWorkspace = input.workspacePath?.trim()
    ? path.posix.normalize(input.workspacePath.trim().replace(/\\/g, "/")).replace(/\/+$/, "")
    : undefined;
  const budget = { remaining: MAX_FILE_CHECKS };
  const orderedRecent: string[] = [];
  const seen = new Set<string>();
  for (let i = input.turnEvents.length - 1; i >= 0; i -= 1) {
    const entryPaths = extractPathsFromEntry(input.turnEvents[i], budget, input.workspacePath);
    for (let j = entryPaths.length - 1; j >= 0; j -= 1) {
      const canonical = canonicalizeCapsuleFilePath(entryPaths[j]!, normalizedWorkspace);
      if (!canonical || seen.has(canonical.key)) continue;
      seen.add(canonical.key);
      orderedRecent.push(canonical.display);
      if (orderedRecent.length >= CAPSULE_MAX_RECENT_FILES) break;
    }
    if (orderedRecent.length >= CAPSULE_MAX_RECENT_FILES) break;
  }

  const cleanedReply = stripBotGroupActionFences(String(input.finalReplyText ?? ""))
    .replace(/\s+/g, " ")
    .trim();
  const replyChars = [...cleanedReply];
  const lastReplySummary = replyChars.length <= CAPSULE_LAST_REPLY_MAX_CHARS
    ? cleanedReply
    : `${replyChars.slice(0, CAPSULE_LAST_REPLY_MAX_CHARS).join("")}…`;

  return {
    updatedAt: input.updatedAt,
    ...(input.workspaceBranch ? { workspaceBranch: input.workspaceBranch } : {}),
    ...(input.headCommit ? { headCommit: input.headCommit } : {}),
    recentFiles: orderedRecent,
    lastReplySummary,
  };
}
