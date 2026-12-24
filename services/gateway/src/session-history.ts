import type { ServerMessage } from "./protocol.js";

export interface SessionTimelineEntry {
  message: ServerMessage;
}

export interface SessionHistoryStoreOptions {
  loadRecentSessionHistoryAsync?: (sessionId: string, maxRounds: number) => Promise<SessionTimelineEntry[]>;
  loadSessionHistorySnapshot?: (sessionId: string, maxEntries: number, cursor: { before?: string; after?: string }) => Promise<SessionTimelineEntry[]>;
  streamSessionHistory?: (sessionId: string) => AsyncIterable<SessionTimelineEntry>;
  maxCachedEntries?: number;
  maxCachedBytes?: number;
  loadRecentSessionHistory?: (
    sessionId: string,
    maxRounds: number,
  ) => SessionTimelineEntry[];
  loadRecentSessionHistoryEntries?: (
    sessionId: string,
    maxEntries: number,
  ) => SessionTimelineEntry[];
  loadRecentSessionHistoryEntriesBefore?: (
    sessionId: string,
    maxEntries: number,
    beforeTimestamp: string,
  ) => SessionTimelineEntry[];
  loadRecentSessionHistoryEntriesAfter?: (
    sessionId: string,
    maxEntries: number,
    afterTimestamp: string,
  ) => SessionTimelineEntry[];
  flushSessionHistory?: (sessionId?: string) => Promise<void>;
  deleteSessionHistory?: (sessionId: string) => void;
}

export class SessionHistoryStore {
  private readonly loadRecentSessionHistoryAsync?: SessionHistoryStoreOptions["loadRecentSessionHistoryAsync"];
  private readonly loadSessionHistorySnapshot?: SessionHistoryStoreOptions["loadSessionHistorySnapshot"];
  private readonly streamSessionHistory?: SessionHistoryStoreOptions["streamSessionHistory"];
  private readonly history = new Map<string, SessionTimelineEntry[]>();
  private readonly historyEntrySizes = new Map<string, number[]>();
  private readonly historyBytes = new Map<string, number>();
  private readonly maxCachedEntries: number;
  private readonly maxCachedBytes: number;
  private readonly loadRecentSessionHistory?: (
    sessionId: string,
    maxRounds: number,
  ) => SessionTimelineEntry[];
  private readonly loadRecentSessionHistoryEntries?: (
    sessionId: string,
    maxEntries: number,
  ) => SessionTimelineEntry[];
  private readonly loadRecentSessionHistoryEntriesBefore?: (
    sessionId: string,
    maxEntries: number,
    beforeTimestamp: string,
  ) => SessionTimelineEntry[];
  private readonly loadRecentSessionHistoryEntriesAfter?: (
    sessionId: string,
    maxEntries: number,
    afterTimestamp: string,
  ) => SessionTimelineEntry[];
  private readonly flushSessionHistory?: (sessionId?: string) => Promise<void>;
  private readonly deleteSessionHistory?: (sessionId: string) => void;

  constructor(
    options: SessionHistoryStoreOptions = {},
    private readonly onAppend?: (
      sessionId: string,
      entry: SessionTimelineEntry,
    ) => void,
  ) {
    this.loadRecentSessionHistoryAsync = options.loadRecentSessionHistoryAsync;
    this.loadSessionHistorySnapshot = options.loadSessionHistorySnapshot;
    this.streamSessionHistory = options.streamSessionHistory;
    this.maxCachedEntries = Math.max(
      1,
      Math.floor(options.maxCachedEntries ?? 2_000),
    );
    this.maxCachedBytes = Math.max(
      1,
      Math.floor(options.maxCachedBytes ?? 8 * 1024 * 1024),
    );
    this.loadRecentSessionHistory = options.loadRecentSessionHistory;
    this.loadRecentSessionHistoryEntries =
      options.loadRecentSessionHistoryEntries;
    this.loadRecentSessionHistoryEntriesBefore =
      options.loadRecentSessionHistoryEntriesBefore;
    this.loadRecentSessionHistoryEntriesAfter =
      options.loadRecentSessionHistoryEntriesAfter;
    this.flushSessionHistory = options.flushSessionHistory;
    this.deleteSessionHistory = options.deleteSessionHistory;
  }

  async *streamEntries(sessionId: string): AsyncGenerator<SessionTimelineEntry> {
    await this.flush(sessionId);
    if (this.streamSessionHistory) {
      yield* this.streamSessionHistory(sessionId);
    } else {
      // 无磁盘存储的测试/嵌入式场景使用固定内存快照。
      yield* [...(this.history.get(sessionId) ?? [])];
    }
  }

  append(sessionId: string, message: ServerMessage): void {
    const entries = this.history.get(sessionId) ?? [];
    const entry = { message };
    const sizes = this.historyEntrySizes.get(sessionId) ?? [];
    const entryBytes = estimateTimelineEntryBytes(entry);
    entries.push(entry);
    sizes.push(entryBytes);
    this.history.set(sessionId, entries);
    this.historyEntrySizes.set(sessionId, sizes);
    let totalBytes = (this.historyBytes.get(sessionId) ?? 0) + entryBytes;
    let removeCount = 0;
    while (
      entries.length - removeCount > 1 &&
      (entries.length - removeCount > this.maxCachedEntries ||
        totalBytes > this.maxCachedBytes)
    ) {
      totalBytes -= sizes[removeCount] ?? 0;
      removeCount += 1;
    }
    if (removeCount > 0) {
      entries.splice(0, removeCount);
      sizes.splice(0, removeCount);
    }
    this.historyBytes.set(sessionId, totalBytes);
    this.onAppend?.(sessionId, entry);
  }

  listRecentConversationEntries(
    sessionId: string,
    maxRounds: number,
  ): SessionTimelineEntry[] {
    if (maxRounds <= 0) {
      return [];
    }

    if (!this.loadRecentSessionHistory) {
      return trimSessionTimelineEntriesToRecentRounds(
        this.history.get(sessionId) ?? [],
        maxRounds,
      );
    }

    const recentEntries = this.loadRecentSessionHistory(sessionId, maxRounds);
    const cachedEntries = this.history.get(sessionId) ?? [];
    return trimSessionTimelineEntriesToRecentRounds(
      mergeTimelineEntries(recentEntries, cachedEntries),
      maxRounds,
    );
  }

  async listRecentConversationEntriesAsync(sessionId: string, maxRounds: number): Promise<SessionTimelineEntry[]> {
    if (maxRounds <= 0) return [];
    if (!this.loadRecentSessionHistoryAsync) return this.listRecentConversationEntries(sessionId, maxRounds);
    // 固定读取起点的缓存，避免异步读盘期间缓存淘汰丢失尚未落盘的增量。
    const cached = [...(this.history.get(sessionId) ?? [])];
    const persisted = await this.loadRecentSessionHistoryAsync(sessionId, maxRounds);
    return trimSessionTimelineEntriesToRecentRounds(mergeTimelineEntries(persisted, cached), maxRounds);
  }

  async listSnapshot(sessionId: string, maxEntries: number, cursor: { before?: string; after?: string } = {}): Promise<SessionTimelineEntry[]> {
    if (!this.loadSessionHistorySnapshot) {
      const base = cursor.before
        ? this.listRecentEntriesBefore(sessionId, maxEntries, cursor.before)
        : cursor.after
          ? this.listRecentEntriesAfter(sessionId, maxEntries, cursor.after)
          : this.listRecentEntries(sessionId, maxEntries);
      if (cursor.before && cursor.after) {
        return trimSessionTimelineEntriesToRecentTimestampBoundary(
          filterTimelineEntriesAfterCursor(base, cursor.after),
          maxEntries,
        );
      }
      return base;
    }
    // 先复制内存，保证磁盘读取期间追加/缓存淘汰不会使请求起点的未落盘事件消失。
    const cached = [...(this.history.get(sessionId) ?? [])];
    const persisted = await this.loadSessionHistorySnapshot(sessionId, maxEntries, cursor);
    const before = Date.parse(cursor.before ?? "");
    const merged = mergeTimelineEntries(persisted, cached);
    const beforeFiltered = Number.isFinite(before)
      ? merged.filter(({ message }) => {
          const at = Date.parse(message.timestamp);
          return Number.isFinite(at) && at < before;
        })
      : merged;
    const afterFiltered = cursor.after
      ? filterTimelineEntriesAfterCursor(beforeFiltered, cursor.after)
      : beforeFiltered;
    return trimSessionTimelineEntriesToRecentTimestampBoundary(
      afterFiltered,
      maxEntries,
    );
  }

  listRecentEntries(
    sessionId: string,
    maxEntries: number,
  ): SessionTimelineEntry[] {
    if (maxEntries <= 0) {
      return [];
    }

    const persistedEntries = this.loadRecentSessionHistoryEntries
      ? this.loadRecentSessionHistoryEntries(sessionId, maxEntries)
      : [];
    const cachedEntries = this.history.get(sessionId) ?? [];
    return trimSessionTimelineEntriesToRecentTimestampBoundary(
      mergeTimelineEntries(persistedEntries, cachedEntries),
      maxEntries,
    );
  }

  listRecentEntriesBefore(
    sessionId: string,
    maxEntries: number,
    beforeTimestamp: string,
  ): SessionTimelineEntry[] {
    if (maxEntries <= 0) {
      return [];
    }

    const beforeMs = Date.parse(beforeTimestamp);
    if (!Number.isFinite(beforeMs)) {
      return this.listRecentEntries(sessionId, maxEntries);
    }

    const persistedEntries = this.loadRecentSessionHistoryEntriesBefore
      ? this.loadRecentSessionHistoryEntriesBefore(
          sessionId,
          maxEntries,
          beforeTimestamp,
        )
      : [];
    const cachedEntries = (this.history.get(sessionId) ?? []).filter(
      (entry) => {
        const timestamp = Date.parse(entry.message.timestamp);
        return Number.isFinite(timestamp) && timestamp < beforeMs;
      },
    );
    return trimSessionTimelineEntriesToRecentTimestampBoundary(
      mergeTimelineEntries(persistedEntries, cachedEntries),
      maxEntries,
    );
  }

  listRecentEntriesAfter(
    sessionId: string,
    maxEntries: number,
    afterTimestamp: string,
  ): SessionTimelineEntry[] {
    if (maxEntries <= 0) {
      return [];
    }

    const parsedAfter = parseAfterCursor(afterTimestamp);
    if (!parsedAfter) {
      return this.listRecentEntries(sessionId, maxEntries);
    }

    const includeSameMs = parsedAfter.sameMsOffset !== undefined;
    const history = this.history.get(sessionId) ?? [];
    const cachedEntries = history.filter((entry) => {
      const timestamp = Date.parse(entry.message.timestamp);
      if (!Number.isFinite(timestamp)) {
        return false;
      }
      return includeSameMs
        ? timestamp >= parsedAfter.timestampMs
        : timestamp > parsedAfter.timestampMs;
    });
    // 携带同毫秒计数游标时，只有缓存里存在严格早于游标毫秒的事件，才能确定该毫秒组
    // 未因缓存淘汰被截断，否则必须合并磁盘上的同毫秒事件后再统一跳过。
    const cacheCoversCursor = includeSameMs
      ? history.some((entry) => {
          const timestamp = Date.parse(entry.message.timestamp);
          return Number.isFinite(timestamp) && timestamp < parsedAfter.timestampMs;
        })
      : history.some((entry) => entry.message.timestamp === parsedAfter.timestamp);
    const persistedEntries =
      !cacheCoversCursor && this.loadRecentSessionHistoryEntriesAfter
        ? this.loadRecentSessionHistoryEntriesAfter(
            sessionId,
            maxEntries,
            afterTimestamp,
          )
        : [];

    return trimSessionTimelineEntriesToRecentTimestampBoundary(
      filterTimelineEntriesAfterCursor(
        mergeTimelineEntries(persistedEntries, cachedEntries),
        afterTimestamp,
      ),
      maxEntries,
    );
  }

  delete(sessionId: string): void {
    this.history.delete(sessionId);
    this.historyEntrySizes.delete(sessionId);
    this.historyBytes.delete(sessionId);
    this.deleteSessionHistory?.(sessionId);
  }

  async flush(sessionId?: string): Promise<void> {
    await this.flushSessionHistory?.(sessionId);
  }
}

function estimateTimelineEntryBytes(entry: SessionTimelineEntry): number {
  return estimateValueBytes(entry, 0, new Set<object>());
}

function estimateValueBytes(
  value: unknown,
  depth: number,
  visited: Set<object>,
): number {
  if (value === null || value === undefined) {
    return 4;
  }
  if (typeof value === "string") {
    // UTF-16 字符长度乘二是稳定的 O(1) 估算，避免大输出上重复扫描字符串。
    return value.length * 2;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return 8;
  }
  if (typeof value !== "object" || depth >= 6 || visited.has(value)) {
    return 0;
  }
  visited.add(value);
  let bytes = Array.isArray(value) ? 16 : 32;
  for (const [key, nestedValue] of Object.entries(value)) {
    bytes += key.length * 2;
    bytes += estimateValueBytes(nestedValue, depth + 1, visited);
  }
  return bytes;
}

export function trimSessionTimelineEntriesToRecentRounds(
  entries: SessionTimelineEntry[],
  maxRounds: number,
): SessionTimelineEntry[] {
  if (maxRounds <= 0 || entries.length === 0) {
    return [];
  }

  const userInputIndexes: number[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    if (entries[index]?.message.type === "session-user-input") {
      userInputIndexes.push(index);
    }
  }

  // 历史事件里不包含初始 prompt，因此总轮次 = 1 + session-user-input 数量。
  // 当总轮次超过上限时，需要从第 N 个用户追问开始截取后续所有事件。
  const totalRounds = userInputIndexes.length + 1;
  const roundsToDrop = totalRounds - maxRounds;
  if (roundsToDrop <= 0) {
    return [...entries];
  }

  const startIndex = userInputIndexes[roundsToDrop - 1];
  if (typeof startIndex !== "number") {
    return [...entries];
  }

  return entries.slice(startIndex);
}

export function trimSessionTimelineEntriesToRecentTimestampBoundary(
  entries: SessionTimelineEntry[],
  maxEntries: number,
): SessionTimelineEntry[] {
  if (maxEntries <= 0 || entries.length === 0) {
    return [];
  }
  if (entries.length <= maxEntries) {
    return [...entries];
  }

  let startIndex = entries.length - maxEntries;
  const boundaryEntry = entries[startIndex];
  if (!boundaryEntry) {
    return [];
  }
  // 时间戳是历史分页游标；若在同一毫秒组中间截断，下一页的严格小于查询
  // 会永久跳过组内剩余事件。条数上限因此允许只溢出一个时间戳组。
  while (
    startIndex > 0
    && shareSessionTimelineTimestamp(entries[startIndex - 1], boundaryEntry)
  ) {
    startIndex -= 1;
  }
  return entries.slice(startIndex);
}

export interface ParsedAfterCursor {
  raw: string;
  timestamp: string;
  timestampMs: number;
  /**
   * 同毫秒内已消费的原始事件数量（复合游标格式：`<ISO时间戳>|<数量>`）。
   * - 未携带时兼容历史严格大于（`timestamp > timestampMs`）语义；
   * - 携带时保留同毫秒后续事件并跳过前 `sameMsOffset` 条，避免同毫秒跨边界漏读。
   */
  sameMsOffset?: number;
}

export function parseAfterCursor(raw?: string): ParsedAfterCursor | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return null;
  }
  const sepIndex = trimmed.lastIndexOf("|");
  if (sepIndex > 0) {
    const tsPart = trimmed.slice(0, sepIndex).trim();
    const offsetPart = trimmed.slice(sepIndex + 1).trim();
    if (/^\d+$/.test(offsetPart)) {
      const timestampMs = Date.parse(tsPart);
      if (Number.isFinite(timestampMs)) {
        return {
          raw: trimmed,
          timestamp: tsPart,
          timestampMs,
          sameMsOffset: Number.parseInt(offsetPart, 10),
        };
      }
    }
  }
  const timestampMs = Date.parse(trimmed);
  if (!Number.isFinite(timestampMs)) {
    return null;
  }
  return {
    raw: trimmed,
    timestamp: trimmed,
    timestampMs,
  };
}

export function formatAfterCursor(
  timestamp: string,
  sameMsCount: number,
): string {
  const normalized = timestamp.trim();
  if (!normalized) {
    return "";
  }
  return `${normalized}|${Math.max(0, Math.floor(sameMsCount))}`;
}

export function countTrailingSameTimestampEntries(
  entries: SessionTimelineEntry[],
): number {
  const last = entries.at(-1);
  if (!last) {
    return 0;
  }
  let count = 0;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (!shareSessionTimelineTimestamp(entries[index], last)) {
      break;
    }
    count += 1;
  }
  return count;
}

export function filterTimelineEntriesAfterCursor(
  entries: SessionTimelineEntry[],
  afterCursor: string | undefined,
): SessionTimelineEntry[] {
  const parsed = parseAfterCursor(afterCursor);
  if (!parsed) {
    return entries;
  }
  if (parsed.sameMsOffset === undefined) {
    return entries.filter(({ message }) => {
      const at = Date.parse(message.timestamp);
      return Number.isFinite(at) && at > parsed.timestampMs;
    });
  }
  let skippedAtBoundary = 0;
  const result: SessionTimelineEntry[] = [];
  for (const entry of entries) {
    const at = Date.parse(entry.message.timestamp);
    if (!Number.isFinite(at) || at < parsed.timestampMs) {
      continue;
    }
    if (at === parsed.timestampMs) {
      if (skippedAtBoundary < parsed.sameMsOffset) {
        skippedAtBoundary += 1;
        continue;
      }
    }
    result.push(entry);
  }
  return result;
}

export function shareSessionTimelineTimestamp(
  left: SessionTimelineEntry | undefined,
  right: SessionTimelineEntry | undefined,
): boolean {
  if (!left || !right) {
    return false;
  }
  const leftTimestamp = left.message.timestamp;
  const rightTimestamp = right.message.timestamp;
  const leftMs = Date.parse(leftTimestamp);
  const rightMs = Date.parse(rightTimestamp);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs)) {
    return leftMs === rightMs;
  }
  return leftTimestamp === rightTimestamp;
}

function mergeTimelineEntries(
  persistedEntries: SessionTimelineEntry[],
  cachedEntries: SessionTimelineEntry[],
): SessionTimelineEntry[] {
  if (cachedEntries.length === 0) {
    return [...persistedEntries];
  }
  if (persistedEntries.length === 0) {
    return [...cachedEntries];
  }

  // 运行期缓存与落盘窗口存在重叠，但同一毫秒内也可能合法地产生多个完全相同的
  // 单字符 delta。这里按“数量”抵消两份来源的重叠，不能用 Set 把同一来源里的
  // 重复字符压成一条，否则返回条数会缩短并让分页器误判已经到达历史起点。
  const persistedKeyCounts = new Map<string, number>();
  for (const entry of persistedEntries) {
    const key = timelineEntryKey(entry);
    persistedKeyCounts.set(key, (persistedKeyCounts.get(key) ?? 0) + 1);
  }
  const remainingPersistedMatches = new Map(persistedKeyCounts);
  const merged: SessionTimelineEntry[] = [...persistedEntries];
  for (const entry of cachedEntries) {
    const key = timelineEntryKey(entry);
    const remainingMatches = remainingPersistedMatches.get(key) ?? 0;
    if (remainingMatches > 0) {
      remainingPersistedMatches.set(key, remainingMatches - 1);
      continue;
    }
    merged.push(entry);
  }
  return merged.sort((left, right) => {
    const leftTime = Date.parse(left.message.timestamp);
    const rightTime = Date.parse(right.message.timestamp);
    if (
      !Number.isFinite(leftTime) ||
      !Number.isFinite(rightTime) ||
      leftTime === rightTime
    ) {
      return 0;
    }
    return leftTime - rightTime;
  });
}

function timelineEntryKey(entry: SessionTimelineEntry): string {
  const payload = "payload" in entry.message ? entry.message.payload : undefined;
  return [
    entry.message.type,
    entry.message.sessionId ?? "",
    entry.message.timestamp,
    payloadKeyParts(payload),
  ].join("\u0000");
}

function payloadKeyParts(payload: unknown): string {
  if (!isRecord(payload)) {
    return "";
  }

  const jsonPayload = isRecord(payload.jsonPayload)
    ? payload.jsonPayload
    : undefined;

  // 历史合并只需要识别持久化文件和运行期缓存里的同一条事件。
  // 不能对完整 payload 做 JSON.stringify；长会话里 diff/命令输出可能很大，
  // 下拉历史时反复 stringify 会把 Node 堆内存打满。
  return [
    shortKey(payload.eventType),
    shortKey(payload.stream),
    shortKey(payload.status),
    shortKey(payload.sequence),
    shortKey(payload.prompt),
    shortKey(payload.chunk),
    shortKey(jsonPayload?.threadId),
    shortKey(jsonPayload?.turnId),
    shortKey(jsonPayload?.itemId),
    shortKey(jsonPayload?.id),
    shortKey(jsonPayload?.delta),
  ].join("\u0001");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function shortKey(value: unknown): string {
  if (typeof value === "string") {
    return value.length > 256 ? value.slice(0, 256) : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}
