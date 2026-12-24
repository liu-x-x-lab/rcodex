import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import type { TimelineItem } from "./agent-runtime-event.js";
import type { AgentTimelineUpdate } from "./agent-timeline-stream.js";
import { requestTimelineMigration } from "./agent-timeline-migration.js";
import { atomicTimelineJson, readTimelineJson } from "./agent-timeline-page-storage.js";
import {
  applyTimelineSegmentRecord,
  createTimelineSegmentRecord,
  type TimelineSegmentRecord,
} from "./agent-timeline-segment-format.js";
import {
  appendTimelineSegmentBatch,
  createEmptyTimelineSegmentIndex,
  discoverTimelineSegmentIds,
  findTimelineSegmentItemIndex,
  indexTimelineSegmentRecord,
  materializeTimelineSegmentItem,
  readTimelineSegmentIndex,
  readTimelineSegmentManifest,
  scanTimelineSegment,
  timelineSegmentFile,
  writeTimelineSegmentIndex,
  type TimelineAppendFile,
  type TimelineSegmentDescriptor,
  type TimelineSegmentIndex,
  type TimelineSegmentManifest,
} from "./agent-timeline-segment-storage.js";

export interface AgentTimelineStoreOptions {
  indexFlushMs?: number;
  maxCacheBytes?: number;
  maxPendingBytes?: number;
  maxCachedSessions?: number;
  maxSegmentBytes?: number;
  flushBytes?: number;
  flushRecords?: number;
  onError?: AgentTimelineStoreErrorListener;
  /** 仅用于慢磁盘/故障注入测试。 */
  writeJson?: typeof atomicTimelineJson;
  /** 仅用于慢磁盘/故障注入测试。 */
  appendFile?: TimelineAppendFile;
  /** 仅供受限迁移 worker 使用，生产入口不允许跳过旧格式检查。 */
  legacyImport?: boolean;
}

export type AgentTimelineStoreErrorListener = (sessionId: string, error: Error) => void;
export interface AgentTimelineAppendOptions {
  terminal?: boolean;
  /** 仅供迁移 worker 输入已去重的旧快照，避免为每条历史反查全部分段。 */
  assumeNew?: boolean;
}
export interface AgentTimelineSnapshot { sequence: number; items: TimelineItem[] }

interface CachedTimelineItem {
  key: string;
  sessionId: string;
  item: TimelineItem;
  bytes: number;
  originSegmentId: number;
  latestSegmentId: number;
  pendingRecords: number;
}

interface QueuedTimelineRecord {
  revision: number;
  segmentId: number;
  record: TimelineSegmentRecord;
  serialized: string;
  bytes: number;
  terminal: boolean;
  itemKey: string;
}

interface TimelineSessionState {
  sessionId: string;
  directoryPath: string;
  manifest: TimelineSegmentManifest;
  indexes: Map<number, TimelineSegmentIndex>;
  diskActiveSegmentId: number;
  plannedSegmentId: number;
  plannedBytes: number;
  plannedItemIds: Set<string>;
  pending: QueuedTimelineRecord[];
  pendingBytes: number;
  revision: number;
  persistedRevision: number;
  syncRevision: number;
  persistedManifest: boolean;
  manifestDirty: boolean;
  truncateActiveTo?: number;
}

const DEFAULT_SEGMENT_BYTES = 50 * 1024 * 1024;
const DEFAULT_FLUSH_BYTES = 512 * 1024;
const DEFAULT_FLUSH_RECORDS = 64;
const MAX_ITEM_BYTES = 8 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export class AgentTimelineCapacityError extends Error {
  constructor() { super("agent_timeline_capacity_exceeded"); }
}

/**
 * 单会话单活跃 JSONL：热路径只追加 mutation，达到目标体积后滚动。
 * append 是同步准入入口，所有内存预算在改变保存水位前完成检查。
 */
export class AgentTimelineStore {
  private readonly sessions = new Map<string, TimelineSessionState>();
  private readonly cache = new Map<string, CachedTimelineItem>();
  private readonly errors = new Set<AgentTimelineStoreErrorListener>();
  private readonly dirtySessions = new Set<string>();
  private readonly failures = new Map<string, Error>();
  private readonly waiters = new Set<() => void>();
  private cacheBytes = 0;
  private pendingBytes = 0;
  private timer?: NodeJS.Timeout;
  private timerDue = 0;
  private draining?: Promise<void>;
  private closing = false;
  private readonly cacheLimit: number;
  private readonly pendingLimit: number;
  private readonly sessionLimit: number;
  private readonly delay: number;
  private readonly segmentLimit: number;
  private readonly flushByteLimit: number;
  private readonly flushRecordLimit: number;
  private readonly writeJson: typeof atomicTimelineJson;
  private readonly appendFile: TimelineAppendFile;
  private readonly legacyImport: boolean;
  private readSegments = 0;
  private readBytes = 0;
  private appendBatches = 0;
  private writtenBytes = 0;
  private rotatedSegments = 0;

  constructor(private readonly rootPath: string, options: AgentTimelineStoreOptions = {}) {
    this.cacheLimit = options.maxCacheBytes ?? 16 * 1024 * 1024;
    this.pendingLimit = options.maxPendingBytes ?? 32 * 1024 * 1024;
    this.sessionLimit = options.maxCachedSessions ?? 64;
    this.delay = Math.max(1, options.indexFlushMs ?? 1_000);
    this.segmentLimit = Math.max(1_024, options.maxSegmentBytes ?? DEFAULT_SEGMENT_BYTES);
    this.flushByteLimit = Math.max(1_024, options.flushBytes ?? DEFAULT_FLUSH_BYTES);
    this.flushRecordLimit = Math.max(1, options.flushRecords ?? DEFAULT_FLUSH_RECORDS);
    this.writeJson = options.writeJson ?? atomicTimelineJson;
    this.appendFile = options.appendFile ?? (async (file, data, encoding) => await fsp.appendFile(file, data, encoding));
    this.legacyImport = options.legacyImport === true;
    if (options.onError) this.errors.add(options.onError);
  }

  onError(listener: AgentTimelineStoreErrorListener): () => void {
    this.errors.add(listener);
    return () => { this.errors.delete(listener); };
  }

  stats() {
    return {
      cacheBytes: this.cacheBytes,
      pendingBytes: this.pendingBytes,
      cachedPages: this.cache.size,
      cachedItems: this.cache.size,
      cachedSessions: this.sessions.size,
      pendingPages: this.dirtySessions.size,
      pendingSessions: this.dirtySessions.size,
      readPages: this.readSegments,
      readSegments: this.readSegments,
      readBytes: this.readBytes,
      writtenPages: this.appendBatches,
      appendBatches: this.appendBatches,
      writtenBytes: this.writtenBytes,
      rotatedSegments: this.rotatedSegments,
    };
  }

  /** 只恢复尾部工作集，完整历史继续通过 before 向前读取。 */
  load(sessionId: string): AgentTimelineSnapshot {
    return { sequence: this.sequence(sessionId), items: this.latest(sessionId, 200) };
  }

  sequence(sessionId: string): number { return this.session(sessionId).manifest.sequence; }

  append(update: AgentTimelineUpdate, options: AgentTimelineAppendOptions = {}): void {
    if (this.closing) throw new Error("agent_timeline_store_closed");
    if (update.sessionId !== update.item.sessionId) throw new Error("timeline_item_session_mismatch");
    const state = this.session(update.sessionId);
    const key = itemKey(update.sessionId, update.item.itemId);
    const direct = this.cacheEntry(key);
    const isInitialSequence = update.item.firstSequence === update.item.lastSequence;
    const definitelyNew = options.assumeNew === true
      || (isInitialSequence && update.item.firstSequence > state.manifest.sequence);
    const cached = direct ?? (state.pending.some((record) => record.itemKey === key)
      || !definitelyNew
      ? this.locateLatestItem(state, update.item.itemId)
      : undefined);
    if (cached && cached.item.lastSequence >= update.item.lastSequence) return;
    if (cached && cached.item.firstSequence !== update.item.firstSequence) throw new Error("agent_timeline_item_sequence_mismatch");

    const item = structuredClone(update.item);
    const itemSize = itemBytes(item);
    if (itemSize > MAX_ITEM_BYTES) throw new AgentTimelineCapacityError();
    const assignedSegmentId = state.plannedSegmentId;
    const originSegmentId = cached?.originSegmentId ?? assignedSegmentId;
    const record = createTimelineSegmentRecord(
      state.plannedItemIds.has(item.itemId) ? cached?.item : undefined,
      item,
      Math.max(update.sequence, item.lastSequence),
      originSegmentId,
      options.terminal === true,
    );
    const serialized = JSON.stringify(record);
    const bytes = Buffer.byteLength(serialized, "utf8") + 1;
    if (this.pendingBytes + bytes > this.pendingLimit
      || (state.pending.length === 0 && this.dirtySessions.size >= 128)) {
      this.evict();
      throw new AgentTimelineCapacityError();
    }
    this.ensureCacheBudget(itemSize - (cached?.bytes ?? 0), key);

    const revision = ++state.revision;
    state.pending.push({ revision, segmentId: assignedSegmentId, record, serialized, bytes,
      terminal: options.terminal === true, itemKey: key });
    state.pendingBytes += bytes;
    this.pendingBytes += bytes;
    this.dirtySessions.add(state.sessionId);
    state.manifest.sequence = Math.max(state.manifest.sequence, update.sequence, item.lastSequence);
    state.plannedBytes += bytes;
    state.plannedItemIds.add(item.itemId);
    if (state.plannedBytes >= this.segmentLimit) {
      state.plannedSegmentId += 1;
      state.plannedBytes = 0;
      state.plannedItemIds.clear();
    }
    this.putCache({ key, sessionId: state.sessionId, item, bytes: itemSize, originSegmentId,
      latestSegmentId: assignedSegmentId, pendingRecords: (cached?.pendingRecords ?? 0) + 1 });
    this.evict();
    const immediate = options.terminal === true || state.pending.length >= this.flushRecordLimit
      || state.pendingBytes >= this.flushByteLimit;
    this.schedule(immediate ? 0 : this.delay);
  }

  latest(sessionId: string, limit: number): TimelineItem[] {
    const state = this.session(sessionId);
    const segmentIds = this.allSegmentIds(state).filter((id) => this.segmentHasRecords(state, id)).slice(-2);
    return this.readWindow(state, segmentIds, Number.MAX_SAFE_INTEGER, limit, true);
  }

  before(sessionId: string, beforeSequence: number, limit: number): TimelineItem[] {
    const state = this.session(sessionId);
    const segmentIds: number[] = [];
    for (const id of this.allSegmentIds(state).reverse()) {
      if (!this.segmentHasOriginBefore(state, id, beforeSequence)) continue;
      segmentIds.unshift(id);
      if (segmentIds.length === 2) break;
    }
    return this.readWindow(state, segmentIds, beforeSequence, limit, false);
  }

  /** 按增量序号读取 lastSequence > afterSequence 的变更项；超限或超字节预算时标记 hasMore=true 供端侧回落快照。 */
  after(sessionId: string, afterSequence: number, limit: number): { items: TimelineItem[]; hasMore: boolean } {
    const state = this.session(sessionId);
    if (state.manifest.sequence <= afterSequence) {
      return { items: [], hasMore: false };
    }
    const max = Math.min(200, Math.max(0, Math.trunc(limit) || 0));
    if (!max) return { items: [], hasMore: false };

    const descriptorById = new Map(state.manifest.segments.map((segment) => [segment.id, segment]));
    const candidateIds = new Set<string>();
    for (const id of this.allSegmentIds(state).reverse()) {
      const descriptor = descriptorById.get(id);
      if (descriptor && descriptor.lastSequence <= afterSequence && id !== state.manifest.activeSegmentId) {
        continue;
      }
      const index = this.getIndex(state, id);
      for (const entry of index.items) {
        if (entry.lastSequence > afterSequence) {
          candidateIds.add(entry.itemId);
        }
      }
    }
    for (const queued of state.pending) {
      if (queued.record.sequence <= afterSequence) continue;
      const itemId = queued.record.type === "snapshot"
        ? queued.record.item.itemId
        : queued.record.itemId;
      candidateIds.add(itemId);
    }
    for (const entry of this.cache.values()) {
      if (entry.sessionId === state.sessionId && entry.item.lastSequence > afterSequence) {
        candidateIds.add(entry.item.itemId);
      }
    }
    if (candidateIds.size === 0) {
      this.evict();
      return { items: [], hasMore: false };
    }

    const resolved = this.resolveLatestItems(state, [...candidateIds]);
    const ordered = [...resolved.values()]
      .filter((item) => item.lastSequence > afterSequence)
      .sort((left, right) => left.firstSequence - right.firstSequence || left.itemId.localeCompare(right.itemId));

    const result: TimelineItem[] = [];
    let bytes = 0;
    let hasMore = false;
    for (const item of ordered) {
      if (result.length >= max) {
        hasMore = true;
        break;
      }
      const size = Buffer.byteLength(JSON.stringify(item), "utf8");
      if (result.length > 0 && bytes + size > MAX_RESPONSE_BYTES) {
        hasMore = true;
        break;
      }
      result.push(structuredClone(item));
      bytes += size;
    }
    this.evict();
    return { items: result, hasMore };
  }

  get(sessionId: string, firstSequence: number, itemId: string): TimelineItem | undefined {
    const found = this.locateLatestItem(this.session(sessionId), itemId);
    const result = found?.item.firstSequence === firstSequence ? structuredClone(found.item) : undefined;
    this.evict();
    return result;
  }

  find(sessionId: string, itemId: string): TimelineItem | undefined {
    const found = this.locateLatestItem(this.session(sessionId), itemId);
    const result = found ? structuredClone(found.item) : undefined;
    this.evict();
    return result;
  }

  async flush(sessionId?: string): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.timerDue = 0;
    if (sessionId) this.failures.delete(sessionId); else this.failures.clear();
    const targets = [...this.sessions.values()]
      .filter((state) => (state.pending.length > 0 || state.manifestDirty) && (!sessionId || state.sessionId === sessionId))
      .map((state) => ({ state, revision: state.revision }));
    if (!targets.length) return;
    if (this.waiters.size >= 64) throw new AgentTimelineCapacityError();
    for (const target of targets) target.state.syncRevision = Math.max(target.state.syncRevision, target.revision);
    await new Promise<void>((resolve, reject) => {
      const check = () => {
        const error = targets.map(({ state }) => this.failures.get(state.sessionId)).find(Boolean);
        if (error) { this.waiters.delete(check); reject(error); return; }
        if (targets.every(({ state, revision }) => state.persistedRevision >= revision && !state.manifestDirty)) {
          this.waiters.delete(check);
          resolve();
        }
      };
      this.waiters.add(check);
      void this.startDrain();
      check();
    });
  }

  retrySession(sessionId: string): void { this.failures.delete(sessionId); this.schedule(0); }

  async delete(sessionId: string): Promise<void> {
    await this.flush(sessionId);
    await fsp.rm(resolveAgentTimelineSessionPaths(this.rootPath, sessionId).directoryPath, { recursive: true, force: true });
    this.sessions.delete(sessionId);
    this.dirtySessions.delete(sessionId);
    for (const entry of [...this.cache.values()]) if (entry.sessionId === sessionId) this.removeCache(entry);
  }

  async close(): Promise<void> {
    this.closing = true;
    await this.flush();
    await this.draining;
    for (const state of this.sessions.values()) {
      if (state.persistedManifest || state.manifest.sequence > 0) await this.persistManifest(state);
    }
    this.sessions.clear();
    this.cache.clear();
    this.cacheBytes = 0;
  }

  private session(sessionId: string): TimelineSessionState {
    const cached = this.sessions.get(sessionId);
    if (cached) {
      this.sessions.delete(sessionId);
      this.sessions.set(sessionId, cached);
      return cached;
    }
    this.evictSessionsFor(sessionId);
    const paths = resolveAgentTimelineSessionPaths(this.rootPath, sessionId);
    const legacyExists = fs.existsSync(paths.indexPath) || fs.existsSync(paths.logPath)
      || fs.existsSync(paths.legacyManifestPath) || fs.existsSync(paths.legacyJournalPath);
    if (!this.legacyImport && legacyExists && !fs.existsSync(paths.migratedPath)) {
      requestTimelineMigration(this.rootPath, sessionId);
    }
    const diskManifest = readTimelineSegmentManifest(paths.manifestPath, sessionId);
    const manifest: TimelineSegmentManifest = diskManifest ?? {
      version: 3, sessionId, sequence: 0, activeSegmentId: 1, segments: [],
    };
    this.ensureManifestBudget(manifest.segments.length * 64 + 512, sessionId);
    const discovered = discoverTimelineSegmentIds(paths.directoryPath);
    let activeId = Math.max(manifest.activeSegmentId, discovered.at(-1) ?? 1);
    const activeDiskIndex = readTimelineSegmentIndex(paths.directoryPath, sessionId, activeId);
    const recoveredIndexes = new Map<number, TimelineSegmentIndex>();
    if (activeDiskIndex?.closed) {
      recoveredIndexes.set(activeId, activeDiskIndex);
      upsertDescriptor(manifest, descriptorFromIndex(activeDiskIndex, true));
      manifest.sequence = Math.max(manifest.sequence, activeDiskIndex.lastSequence);
      activeId += 1;
    }
    for (const id of discovered) {
      if (id >= activeId || recoveredIndexes.has(id) || manifest.segments.some((segment) => segment.id === id)) continue;
      const recovered = readTimelineSegmentIndex(paths.directoryPath, sessionId, id)
        ?? scanTimelineSegment(paths.directoryPath, sessionId, id);
      recoveredIndexes.set(id, recovered);
      upsertDescriptor(manifest, descriptorFromIndex(recovered, true));
      manifest.sequence = Math.max(manifest.sequence, recovered.lastSequence);
      this.readSegments++;
      this.readBytes += recovered.bytes;
    }
    const activeIndex = activeId === (discovered.at(-1) ?? -1)
      ? scanTimelineSegment(paths.directoryPath, sessionId, activeId)
      : createEmptyTimelineSegmentIndex(sessionId, activeId);
    if (activeIndex.bytes > 0) {
      this.readSegments++;
      this.readBytes += activeIndex.bytes;
      manifest.sequence = Math.max(manifest.sequence, activeIndex.lastSequence);
      upsertDescriptor(manifest, descriptorFromIndex(activeIndex, false));
    }
    manifest.activeSegmentId = activeId;
    const state: TimelineSessionState = {
      sessionId, directoryPath: paths.directoryPath, manifest,
      indexes: new Map([...recoveredIndexes, [activeId, activeIndex]]), diskActiveSegmentId: activeId,
      plannedSegmentId: activeIndex.bytes >= this.segmentLimit ? activeId + 1 : activeId,
      plannedBytes: activeIndex.bytes >= this.segmentLimit ? 0 : activeIndex.bytes,
      plannedItemIds: activeIndex.bytes >= this.segmentLimit ? new Set() : new Set(activeIndex.items.map((entry) => entry.itemId)),
      pending: [], pendingBytes: 0, revision: 0, persistedRevision: 0, syncRevision: 0,
      persistedManifest: diskManifest !== undefined, manifestDirty: false,
    };
    if (activeIndex.bytes > 0) {
      const size = fs.statSync(timelineSegmentFile(paths.directoryPath, activeId)).size;
      if (size > activeIndex.bytes) state.truncateActiveTo = activeIndex.bytes;
    }
    this.sessions.set(sessionId, state);
    return state;
  }

  private readWindow(state: TimelineSessionState, segmentIds: number[], beforeSequence: number,
    limit: number, allowCheckpointFallback: boolean): TimelineItem[] {
    const max = Math.min(201, Math.max(0, Math.trunc(limit) || 0));
    if (!max || !segmentIds.length) return [];
    const candidates = new Map<string, { itemId: string; firstSequence: number }>();
    for (const id of segmentIds) {
      const index = this.getIndex(state, id);
      for (const entry of index.items) {
        if (entry.originSegmentId === id && entry.firstSequence < beforeSequence) {
          candidates.set(entry.itemId, { itemId: entry.itemId, firstSequence: entry.firstSequence });
        }
      }
      for (const entry of this.cache.values()) {
        if (entry.sessionId === state.sessionId && entry.originSegmentId === id && entry.item.firstSequence < beforeSequence) {
          candidates.set(entry.item.itemId, { itemId: entry.item.itemId, firstSequence: entry.item.firstSequence });
        }
      }
    }
    if (allowCheckpointFallback && candidates.size === 0) {
      for (const id of segmentIds) {
        for (const entry of this.getIndex(state, id).items) {
          if (entry.firstSequence < beforeSequence) candidates.set(entry.itemId, { itemId: entry.itemId, firstSequence: entry.firstSequence });
        }
      }
    }
    const ordered = [...candidates.values()].sort((left, right) =>
      right.firstSequence - left.firstSequence || right.itemId.localeCompare(left.itemId));
    const resolved = this.resolveLatestItems(state, ordered.slice(0, max).map((candidate) => candidate.itemId));
    const result: TimelineItem[] = [];
    let bytes = 0;
    for (const candidate of ordered) {
      const item = resolved.get(candidate.itemId);
      if (!item || item.firstSequence >= beforeSequence) continue;
      const size = Buffer.byteLength(JSON.stringify(item), "utf8");
      if (result.length > 0 && bytes + size > MAX_RESPONSE_BYTES) break;
      result.push(structuredClone(item));
      bytes += size;
      if (result.length >= max) break;
    }
    this.evict();
    return result.reverse();
  }

  private resolveLatestItems(state: TimelineSessionState, itemIds: string[]): Map<string, TimelineItem> {
    const resolved = new Map<string, TimelineItem>();
    const unresolved = new Set(itemIds);
    for (const itemId of itemIds) {
      const key = itemKey(state.sessionId, itemId);
      const cached = this.cacheEntry(key) ?? this.materializePendingItem(state, itemId);
      if (!cached) continue;
      resolved.set(itemId, cached.item);
      unresolved.delete(itemId);
    }
    for (const segmentId of this.allSegmentIds(state).reverse()) {
      if (!unresolved.size) break;
      const index = this.getIndex(state, segmentId);
      for (const itemId of [...unresolved]) {
        const entry = findTimelineSegmentItemIndex(index, itemId);
        if (!entry) continue;
        const materialized = materializeTimelineSegmentItem(state.directoryPath, entry);
        this.readBytes += materialized.readBytes;
        if (!materialized.item) continue;
        resolved.set(itemId, materialized.item);
        unresolved.delete(itemId);
        const cachedItem: CachedTimelineItem = { key: itemKey(state.sessionId, itemId),
          sessionId: state.sessionId, item: materialized.item, bytes: itemBytes(materialized.item),
          originSegmentId: entry.originSegmentId, latestSegmentId: segmentId, pendingRecords: 0 };
        // 写缓存失败不影响本次读取结果，只记录原因便于排查缓存预算问题。
        try { this.ensureCacheBudget(cachedItem.bytes, cachedItem.key); this.putCache(cachedItem); } catch (error) {
          console.warn(`[agent-timeline] 时间线条目写入缓存失败: ${errorMessage(error)}`);
        }
      }
    }
    return resolved;
  }

  private locateLatestItem(state: TimelineSessionState, itemId: string): CachedTimelineItem | undefined {
    const key = itemKey(state.sessionId, itemId);
    const cached = this.cacheEntry(key);
    if (cached) return cached;
    const pending = this.materializePendingItem(state, itemId);
    if (pending) {
      this.ensureCacheBudget(pending.bytes, key);
      this.putCache(pending);
      return pending;
    }
    return this.locatePersistedItem(state, itemId);
  }

  private locatePersistedItem(state: TimelineSessionState, itemId: string): CachedTimelineItem | undefined {
    const key = itemKey(state.sessionId, itemId);
    for (const id of this.allSegmentIds(state).reverse()) {
      const entry = findTimelineSegmentItemIndex(this.getIndex(state, id), itemId);
      if (!entry) continue;
      const materialized = materializeTimelineSegmentItem(state.directoryPath, entry);
      this.readBytes += materialized.readBytes;
      if (!materialized.item) continue;
      const cachedItem: CachedTimelineItem = { key, sessionId: state.sessionId, item: materialized.item,
        bytes: itemBytes(materialized.item), originSegmentId: entry.originSegmentId,
        latestSegmentId: id, pendingRecords: 0 };
      this.ensureCacheBudget(cachedItem.bytes, key);
      this.putCache(cachedItem);
      return cachedItem;
    }
    return undefined;
  }

  private materializePendingItem(state: TimelineSessionState, itemId: string): CachedTimelineItem | undefined {
    const key = itemKey(state.sessionId, itemId);
    const records = state.pending.filter((record) => record.itemKey === key);
    if (!records.length) return undefined;
    let start = records.length - 1;
    while (start > 0 && records[start]!.record.type !== "snapshot") start--;
    let item: TimelineItem | undefined;
    if (records[start]!.record.type !== "snapshot") {
      item = this.locatePersistedItem(state, itemId)?.item;
      start = 0;
    }
    for (let index = start; index < records.length; index++) {
      item = applyTimelineSegmentRecord(item, records[index]!.record);
    }
    if (!item) return undefined;
    const latest = records.at(-1)!;
    return {
      key,
      sessionId: state.sessionId,
      item,
      bytes: itemBytes(item),
      originSegmentId: latest.record.originSegmentId,
      latestSegmentId: latest.segmentId,
      pendingRecords: records.length,
    };
  }

  private getIndex(state: TimelineSessionState, id: number): TimelineSegmentIndex {
    const cached = state.indexes.get(id);
    if (cached) return cached;
    const disk = readTimelineSegmentIndex(state.directoryPath, state.sessionId, id);
    const index = disk ?? scanTimelineSegment(state.directoryPath, state.sessionId, id);
    this.readSegments++;
    this.readBytes += disk
      ? safeFileSize(path.join(state.directoryPath, "segments", `${String(id).padStart(8, "0")}.idx.json`))
      : index.bytes;
    state.indexes.set(id, index);
    this.trimIndexCache(state);
    return index;
  }

  private allSegmentIds(state: TimelineSessionState): number[] {
    return [...new Set([...state.manifest.segments.map((segment) => segment.id), ...state.indexes.keys(),
      ...state.pending.map((record) => record.segmentId), state.diskActiveSegmentId, state.plannedSegmentId])]
      .filter((id) => id > 0).sort((left, right) => left - right);
  }

  private segmentHasRecords(state: TimelineSessionState, id: number): boolean {
    if (state.pending.some((record) => record.segmentId === id)) return true;
    const descriptor = state.manifest.segments.find((segment) => segment.id === id);
    return descriptor ? descriptor.bytes > 0 : this.getIndex(state, id).bytes > 0;
  }

  private segmentHasOriginBefore(state: TimelineSessionState, id: number, beforeSequence: number): boolean {
    if ([...this.cache.values()].some((entry) => entry.sessionId === state.sessionId
      && entry.originSegmentId === id && entry.item.firstSequence < beforeSequence)) return true;
    const descriptor = state.manifest.segments.find((segment) => segment.id === id);
    if (descriptor?.createdMinSequence !== undefined && descriptor.createdMinSequence >= beforeSequence) return false;
    return this.getIndex(state, id).items.some((entry) => entry.originSegmentId === id && entry.firstSequence < beforeSequence);
  }

  private schedule(delay: number): void {
    if (this.draining) return;
    const due = Date.now() + delay;
    if (this.timer && this.timerDue <= due) return;
    if (this.timer) clearTimeout(this.timer);
    this.timerDue = due;
    this.timer = setTimeout(() => { this.timer = undefined; this.timerDue = 0; void this.startDrain(); }, delay);
    this.timer.unref();
  }

  private startDrain(): Promise<void> {
    if (this.draining) return this.draining;
    const task = this.drain();
    this.draining = task;
    void task.finally(() => {
      this.draining = undefined;
      if ([...this.dirtySessions].some((id) => !this.failures.has(id))) this.schedule(0);
    });
    return task;
  }

  private async drain(): Promise<void> {
    for (;;) {
      const sessionId = [...this.dirtySessions].find((id) => !this.failures.has(id));
      if (!sessionId) return;
      const state = this.sessions.get(sessionId);
      if (!state) { this.dirtySessions.delete(sessionId); continue; }
      if (!state.pending.length) {
        if (!state.manifestDirty) { this.dirtySessions.delete(sessionId); continue; }
        try {
          await this.persistManifest(state);
          this.dirtySessions.delete(sessionId);
          for (const check of this.waiters) check();
        } catch (error) {
          this.recordFailure(sessionId, error);
        }
        continue;
      }
      const segmentId = state.pending[0]!.segmentId;
      const count = countLeadingSegmentRecords(state.pending, segmentId);
      const batch = state.pending.slice(0, count);
      try {
        if (!state.persistedManifest) await this.persistManifest(state);
        await this.prepareSegment(state, segmentId);
        const index = state.indexes.get(segmentId) ?? createEmptyTimelineSegmentIndex(state.sessionId, segmentId);
        state.indexes.set(segmentId, index);
        let offset = index.bytes;
        const shouldSync = batch.some((record) => record.terminal) || state.syncRevision > state.persistedRevision;
        const written = await appendTimelineSegmentBatch(state.directoryPath, segmentId,
          batch.map((record) => record.serialized), shouldSync, this.appendFile);
        for (const queued of batch) {
          indexTimelineSegmentRecord(index, queued.record, offset, queued.bytes - 1);
          offset += queued.bytes;
        }
        if (written !== batch.reduce((sum, record) => sum + record.bytes, 0)) throw new Error("agent_timeline_append_size_mismatch");
        index.bytes = offset;
        this.appendBatches++;
        this.writtenBytes += written;
        upsertDescriptor(state.manifest, descriptorFromIndex(index, false));
        state.manifest.sequence = Math.max(state.manifest.sequence, index.lastSequence);
        state.pending.splice(0, count);
        state.pendingBytes -= written;
        this.pendingBytes -= written;
        state.persistedRevision = batch.at(-1)!.revision;
        if (state.syncRevision <= state.persistedRevision) state.syncRevision = 0;
        for (const queued of batch) {
          const cached = this.cache.get(queued.itemKey);
          if (cached) cached.pendingRecords = Math.max(0, cached.pendingRecords - 1);
        }
        const rotated = index.bytes >= this.segmentLimit
          && (state.pending[0]?.segmentId ?? state.plannedSegmentId) > segmentId;
        if (rotated) await this.finalizeSegment(state, index);
        if (!state.pending.length && state.manifestDirty) await this.persistManifest(state);
        if (!state.pending.length) this.dirtySessions.delete(sessionId);
        else { this.dirtySessions.delete(sessionId); this.dirtySessions.add(sessionId); }
        this.evict();
        for (const check of this.waiters) check();
      } catch (error) {
        this.recordFailure(sessionId, error);
      }
    }
  }

  private async prepareSegment(state: TimelineSessionState, segmentId: number): Promise<void> {
    if (state.truncateActiveTo !== undefined && segmentId === state.diskActiveSegmentId) {
      await fsp.truncate(timelineSegmentFile(state.directoryPath, segmentId), state.truncateActiveTo);
      state.truncateActiveTo = undefined;
    }
    while (state.diskActiveSegmentId < segmentId) {
      const prior = state.indexes.get(state.diskActiveSegmentId) ?? this.getIndex(state, state.diskActiveSegmentId);
      if (prior.bytes > 0 && !prior.closed) await this.finalizeSegment(state, prior);
      else state.diskActiveSegmentId += 1;
    }
    state.diskActiveSegmentId = segmentId;
    state.manifest.activeSegmentId = segmentId;
  }

  private async finalizeSegment(state: TimelineSessionState, index: TimelineSegmentIndex): Promise<void> {
    if (!index.closed) {
      await writeTimelineSegmentIndex(state.directoryPath, index, this.writeJson);
      index.closed = true;
      this.rotatedSegments++;
    }
    upsertDescriptor(state.manifest, descriptorFromIndex(index, true));
    state.diskActiveSegmentId = Math.max(state.diskActiveSegmentId, index.id + 1);
    state.manifest.activeSegmentId = state.diskActiveSegmentId;
    if (!state.indexes.has(state.diskActiveSegmentId)) {
      state.indexes.set(state.diskActiveSegmentId, createEmptyTimelineSegmentIndex(state.sessionId, state.diskActiveSegmentId));
    }
    state.manifestDirty = true;
  }

  private async persistManifest(state: TimelineSessionState): Promise<void> {
    state.manifest.segments.sort((left, right) => left.id - right.id);
    await this.writeJson(resolveAgentTimelineSessionPaths(this.rootPath, state.sessionId).manifestPath, state.manifest);
    state.persistedManifest = true;
    state.manifestDirty = false;
  }

  private recordFailure(sessionId: string, error: unknown): void {
    const failure = error instanceof Error ? error : new Error(String(error));
    this.failures.set(sessionId, failure);
    for (const listener of this.errors) {
      try { listener(sessionId, failure); } catch (listenerError) {
        // 单个监听器异常不能阻断其它监听器和等待者，只记录日志。
        console.warn(`[agent-timeline] 失败监听器执行异常: ${errorMessage(listenerError)}`);
      }
    }
    for (const check of this.waiters) check();
  }

  private cacheEntry(key: string): CachedTimelineItem | undefined {
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry;
  }

  private putCache(entry: CachedTimelineItem): void {
    const prior = this.cache.get(entry.key);
    if (prior) this.cacheBytes -= prior.bytes;
    this.cache.delete(entry.key);
    this.cache.set(entry.key, entry);
    this.cacheBytes += entry.bytes;
  }

  private removeCache(entry: CachedTimelineItem): void {
    if (!this.cache.delete(entry.key)) return;
    this.cacheBytes -= entry.bytes;
  }

  private ensureCacheBudget(additional: number, keepKey: string): void {
    if (additional <= 0 || this.cacheBytes + additional <= this.cacheLimit) return;
    for (const entry of this.cache.values()) {
      if (entry.key === keepKey || !this.canEvictCacheEntry(entry)) continue;
      this.removeCache(entry);
      if (this.cacheBytes + additional <= this.cacheLimit) return;
    }
    if (this.cacheBytes + additional > this.cacheLimit) throw new AgentTimelineCapacityError();
  }

  private evict(): void {
    for (const entry of this.cache.values()) {
      if (this.cacheBytes <= this.cacheLimit && this.cache.size <= 2_048) break;
      if (this.canEvictCacheEntry(entry)) this.removeCache(entry);
    }
    this.evictSessionsFor("");
  }

  private evictSessionsFor(keepId: string): void {
    const overLimit = () => this.sessions.size > this.sessionLimit
      || (keepId.length > 0 && this.sessions.size >= this.sessionLimit && !this.sessions.has(keepId));
    while (overLimit()) {
      const removable = [...this.sessions.values()].find((state) => state.sessionId !== keepId && state.pending.length === 0);
      if (!removable) throw new AgentTimelineCapacityError();
      this.sessions.delete(removable.sessionId);
      for (const entry of [...this.cache.values()]) {
        if (entry.sessionId === removable.sessionId && this.canEvictCacheEntry(entry)) this.removeCache(entry);
      }
    }
  }

  private trimIndexCache(state: TimelineSessionState): void {
    if (state.indexes.size <= 8) return;
    for (const [id] of state.indexes) {
      if (state.indexes.size <= 8) break;
      if (id !== state.diskActiveSegmentId && !state.pending.some((record) => record.segmentId === id)) state.indexes.delete(id);
    }
  }

  private canEvictCacheEntry(entry: CachedTimelineItem): boolean {
    if (entry.pendingRecords === 0) return true;
    const state = this.sessions.get(entry.sessionId);
    if (!state) return false;
    for (let index = state.pending.length - 1; index >= 0; index--) {
      const record = state.pending[index]!;
      if (record.itemKey === entry.key) return record.record.type === "snapshot";
    }
    return false;
  }

  private ensureManifestBudget(additional: number, keepId: string): void {
    let bytes = [...this.sessions.values()].reduce((sum, state) => sum + state.manifest.segments.length * 64 + 512, 0);
    if (bytes + additional <= 8 * 1024 * 1024) return;
    for (const state of this.sessions.values()) {
      if (state.sessionId === keepId || state.pending.length > 0) continue;
      this.sessions.delete(state.sessionId);
      bytes -= state.manifest.segments.length * 64 + 512;
      if (bytes + additional <= 8 * 1024 * 1024) return;
    }
    throw new AgentTimelineCapacityError();
  }
}

export function resolveAgentTimelineSessionPaths(rootPath: string, sessionId: string) {
  const directoryPath = path.resolve(rootPath, `session-${createHash("sha256").update(sessionId).digest("hex")}`);
  return {
    directoryPath,
    indexPath: path.join(directoryPath, "index.json"),
    logPath: path.join(directoryPath, "events.jsonl"),
    manifestPath: path.join(directoryPath, "manifest-v3.json"),
    migratedPath: path.join(directoryPath, "migration-v3.done"),
    legacyManifestPath: path.join(directoryPath, "manifest-v2.json"),
    legacyJournalPath: path.join(directoryPath, "journal-v2.json"),
    legacyMigratedPath: path.join(directoryPath, "migration-v2.done"),
  };
}

function descriptorFromIndex(index: TimelineSegmentIndex, closed: boolean): TimelineSegmentDescriptor {
  return { id: index.id, bytes: index.bytes, closed, firstSequence: index.firstSequence,
    lastSequence: index.lastSequence,
    ...(index.createdMinSequence === undefined ? {} : { createdMinSequence: index.createdMinSequence }),
    ...(index.createdMaxSequence === undefined ? {} : { createdMaxSequence: index.createdMaxSequence }) };
}

function upsertDescriptor(manifest: TimelineSegmentManifest, descriptor: TimelineSegmentDescriptor): void {
  const index = manifest.segments.findIndex((candidate) => candidate.id === descriptor.id);
  if (index >= 0) manifest.segments[index] = descriptor; else manifest.segments.push(descriptor);
}

function countLeadingSegmentRecords(records: QueuedTimelineRecord[], segmentId: number): number {
  let count = 0;
  while (count < records.length && records[count]!.segmentId === segmentId) count++;
  return count;
}

function itemKey(sessionId: string, itemId: string): string { return `${sessionId}\0${itemId}`; }
function itemBytes(item: TimelineItem): number { return Buffer.byteLength(JSON.stringify(item), "utf8") * 2 + 128; }
function safeFileSize(file: string): number { try { return fs.statSync(file).size; } catch { return 0; } }

/** 仅供迁移 worker 读取旧 v2 页面。 */
export function readLegacyTimelineManifest(file: string) {
  return readTimelineJson<{ version: 2; sessionId: string; sequence: number; pages: number[] }>(file, 4 * 1024 * 1024);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
