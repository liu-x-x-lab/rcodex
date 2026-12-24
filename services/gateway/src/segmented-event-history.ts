import fs from "node:fs";
import { createHash } from "node:crypto";
import {
  appendFile,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { streamHistoryFiles } from "./session-history-stream.js";
import {
  normalizeEventHistoryRetentionPolicy,
  selectEventHistoryRetentionCandidates,
  type EventHistoryArchiveFile,
  type EventHistoryRetentionAudit,
  type EventHistoryRetentionExecutionResult,
  type EventHistoryRetentionPolicy,
} from "./event-history-retention.js";
import {
  parseAfterCursor,
  shareSessionTimelineTimestamp,
  trimSessionTimelineEntriesToRecentRounds,
  type SessionTimelineEntry,
} from "./session-history.js";

const DEFAULT_SEGMENT_MAX_BYTES = 4 * 1024 * 1024;
const DEFAULT_ACTIVE_SEGMENT_LIMIT = 5;
const REVERSE_READ_CHUNK_BYTES = 64 * 1024;
const MANIFEST_VERSION = 1;

interface SegmentManifest {
  version: number;
  currentSequence: number;
  segments: string[];
}

interface SessionWriteState {
  currentSequence: number;
  currentSegmentName: string;
  currentSegmentBytes: number;
  segments: string[];
  currentHandle?: FileHandle;
}

export interface SegmentedEventHistoryOptions {
  segmentMaxBytes?: number;
  activeSegmentLimit?: number;
  retentionPolicy?: Partial<EventHistoryRetentionPolicy>;
  onError?: (error: Error, context: string) => void;
}

export class SegmentedEventHistoryStore {
  private readonly eventsDirectoryPath: string;
  private readonly backupDirectoryPath: string;
  private readonly segmentMaxBytes: number;
  private readonly activeSegmentLimit: number;
  private readonly onError: (error: Error, context: string) => void;
  private readonly retentionPolicy: EventHistoryRetentionPolicy;
  private readonly writeQueues = new Map<string, Promise<void>>();
  private readonly maintenanceQueues = new Map<string, Promise<void>>();
  private readonly writeStates = new Map<string, SessionWriteState>();

  constructor(
    private readonly dataDirectoryPath: string,
    options: SegmentedEventHistoryOptions = {},
  ) {
    this.eventsDirectoryPath = path.join(this.dataDirectoryPath, "events");
    this.backupDirectoryPath = path.join(
      this.dataDirectoryPath,
      "events-backup",
    );
    this.segmentMaxBytes = Math.max(
      1,
      Math.floor(options.segmentMaxBytes ?? DEFAULT_SEGMENT_MAX_BYTES),
    );
    this.activeSegmentLimit = Math.max(
      1,
      Math.floor(options.activeSegmentLimit ?? DEFAULT_ACTIVE_SEGMENT_LIMIT),
    );
    this.retentionPolicy = normalizeEventHistoryRetentionPolicy(
      options.retentionPolicy,
    );
    this.onError =
      options.onError ??
      ((error, context) => {
        console.error(`[event-history] ${context}`, error);
      });
    fs.mkdirSync(this.eventsDirectoryPath, { recursive: true });
    fs.mkdirSync(this.backupDirectoryPath, { recursive: true });
  }

  append(sessionId: string, entry: SessionTimelineEntry): void {
    const line = `${JSON.stringify(entry)}\n`;
    const previous = this.writeQueues.get(sessionId) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(() => this.appendLine(sessionId, line))
      .catch((error: unknown) => {
        this.onError(asError(error), `追加会话 ${sessionId} 事件失败`);
      });
    this.writeQueues.set(sessionId, next);
  }

  async flush(sessionId?: string): Promise<void> {
    if (sessionId) {
      await (this.writeQueues.get(sessionId) ?? Promise.resolve());
      return;
    }
    await Promise.all(this.writeQueues.values());
  }

  async flushMaintenance(): Promise<void> {
    await Promise.all(this.maintenanceQueues.values());
  }

  async close(): Promise<void> {
    await this.flush();
    await this.flushMaintenance();
    await Promise.all(
      [...this.writeStates.values()].map(async (state) => {
        await state.currentHandle?.close();
        state.currentHandle = undefined;
      }),
    );
  }

  async auditRetention(nowMs = Date.now()): Promise<EventHistoryRetentionAudit> {
    const files = await this.scanArchivedFiles();
    return selectEventHistoryRetentionCandidates(
      files,
      this.retentionPolicy,
      nowMs,
    );
  }

  async applyRetention(
    options: { execute?: boolean; nowMs?: number } = {},
  ): Promise<EventHistoryRetentionExecutionResult> {
    const audit = await this.auditRetention(options.nowMs);
    if (options.execute !== true) {
      return {
        ...audit,
        executed: false,
        deletedFileCount: 0,
        deletedBytes: 0,
        skippedFileCount: 0,
        errors: [],
      };
    }

    let deletedFileCount = 0;
    let deletedBytes = 0;
    let skippedFileCount = 0;
    const errors: string[] = [];
    for (const candidate of audit.candidates) {
      if (!isPathInside(this.backupDirectoryPath, candidate.filePath)) {
        skippedFileCount += 1;
        errors.push(`归档候选路径越界：${candidate.filePath}`);
        continue;
      }
      try {
        const current = await stat(candidate.filePath);
        if (
          !current.isFile()
          || current.size !== candidate.sizeBytes
          || Math.trunc(current.mtimeMs) !== Math.trunc(candidate.modifiedAtMs)
        ) {
          skippedFileCount += 1;
          errors.push(`归档候选已变化：${candidate.filePath}`);
          continue;
        }
        await rm(candidate.filePath);
        deletedFileCount += 1;
        deletedBytes += candidate.sizeBytes;
      } catch (error: unknown) {
        skippedFileCount += 1;
        const message = `删除归档候选失败：${candidate.filePath}`;
        errors.push(message);
        this.onError(asError(error), message);
      }
    }

    return {
      ...audit,
      executed: true,
      deletedFileCount,
      deletedBytes,
      skippedFileCount,
      errors,
    };
  }

  async *streamEntries(sessionId: string): AsyncGenerator<SessionTimelineEntry> {
    await this.flush(sessionId);
    await this.flushMaintenance();
    const active = this.sessionDirectoryPath(sessionId);
    const backup = this.sessionBackupDirectoryPath(sessionId);
    const files = listCombinedSegmentPaths(active, backup).map((filePath) => ({
      path: filePath,
      fallbackPath: path.dirname(filePath) === active ? path.join(backup, path.basename(filePath)) : undefined,
    }));
    const legacy = path.join(this.eventsDirectoryPath, `${encodeURIComponent(sessionId)}.jsonl`);
    if (fs.existsSync(legacy)) files.unshift({ path: legacy, fallbackPath: undefined });
    // 旧文件迁移时末尾窗口也写入数字分段；跳过重复窗口，保留同毫秒新事件。
    let legacyCutoff = "";
    const boundaryCounts = new Map<string, number>();
    for (const file of files) {
      const isLegacy = !/^\d{12}\.jsonl$/.test(path.basename(file.path));
      for await (const entry of streamHistoryFiles([file])) {
        const timestamp = entry.message.timestamp;
        const key = () => createHash("sha256").update(JSON.stringify(entry)).digest("hex");
        if (isLegacy) {
          if (timestamp > legacyCutoff) { legacyCutoff = timestamp; boundaryCounts.clear(); }
          if (timestamp === legacyCutoff) {
            const signature = key();
            boundaryCounts.set(signature, (boundaryCounts.get(signature) ?? 0) + 1);
            if (boundaryCounts.size > 10_000) throw new Error("会话历史时间边界过大，暂时无法分支");
          }
        } else if (legacyCutoff) {
          if (timestamp < legacyCutoff) continue;
          if (timestamp === legacyCutoff) {
            const signature = key();
            const count = boundaryCounts.get(signature) ?? 0;
            if (count > 0) { boundaryCounts.set(signature, count - 1); continue; }
          }
        }
        yield entry;
      }
    }
  }

  hasActiveHistory(sessionId: string): boolean {
    return listSegmentFiles(this.sessionDirectoryPath(sessionId)).length > 0;
  }

  hasArchivedHistory(sessionId: string): boolean {
    const directoryPath = this.sessionBackupDirectoryPath(sessionId);
    return (
      listSegmentFiles(directoryPath).length > 0 ||
      listLegacyBackupFiles(directoryPath).length > 0
    );
  }

  async installImportedLines(sessionId: string, lines: string[]): Promise<void> {
    if (this.hasActiveHistory(sessionId) || lines.length === 0) {
      return;
    }

    const encodedSessionId = encodeURIComponent(sessionId);
    const temporaryDirectoryPath = path.join(
      this.eventsDirectoryPath,
      `.${encodedSessionId}.migrating`,
    );
    await rm(temporaryDirectoryPath, { recursive: true, force: true });
    await mkdir(temporaryDirectoryPath, { recursive: true });

    let sequence = 1;
    let segmentName = segmentFileName(sequence);
    let segmentBytes = 0;
    const segments = [segmentName];
    for (const rawLine of lines) {
      const line = rawLine.endsWith("\n") ? rawLine : `${rawLine}\n`;
      const lineBytes = Buffer.byteLength(line);
      if (segmentBytes > 0 && segmentBytes + lineBytes > this.segmentMaxBytes) {
        sequence += 1;
        segmentName = segmentFileName(sequence);
        segmentBytes = 0;
        segments.push(segmentName);
      }
      await appendFile(
        path.join(temporaryDirectoryPath, segmentName),
        line,
        "utf8",
      );
      segmentBytes += lineBytes;
    }

    const manifest: SegmentManifest = {
      version: MANIFEST_VERSION,
      currentSequence: sequence,
      segments,
    };
    await writeFile(
      path.join(temporaryDirectoryPath, "manifest.json"),
      JSON.stringify(manifest),
      "utf8",
    );
    await rename(temporaryDirectoryPath, this.sessionDirectoryPath(sessionId));
    this.writeStates.delete(sessionId);
    if (segments.length > this.activeSegmentLimit) {
      this.scheduleMaintenance(sessionId);
    }
  }

  loadRecentConversationEntries(
    sessionId: string,
    maxRounds: number,
  ): SessionTimelineEntry[] {
    if (maxRounds <= 0) {
      return [];
    }
    let userInputCount = 0;
    const entries = this.readActiveEntriesBackward(
      sessionId,
      undefined,
      () => true,
      Number.POSITIVE_INFINITY,
      (entry) => {
        if (entry.message.type === "session-user-input") {
          userInputCount += 1;
        }
        return userInputCount >= maxRounds;
      },
    );
    return trimSessionTimelineEntriesToRecentRounds(entries, maxRounds);
  }

  loadRecentEntries(
    sessionId: string,
    maxEntries: number,
  ): SessionTimelineEntry[] {
    if (maxEntries <= 0) {
      return [];
    }
    return this.readActiveEntriesBackward(
      sessionId,
      undefined,
      () => true,
      maxEntries,
    );
  }

  loadRecentEntriesBefore(
    sessionId: string,
    maxEntries: number,
    beforeTimestamp: string,
  ): SessionTimelineEntry[] {
    if (maxEntries <= 0) {
      return [];
    }
    const beforeMs = Date.parse(beforeTimestamp);
    if (!Number.isFinite(beforeMs)) {
      return this.loadRecentEntries(sessionId, maxEntries);
    }
    return this.readActiveEntriesBackward(
      sessionId,
      undefined,
      (entry) => {
        const timestamp = Date.parse(entry.message.timestamp);
        return Number.isFinite(timestamp) && timestamp < beforeMs;
      },
      maxEntries,
      undefined,
      true,
    );
  }

  loadRecentEntriesAfter(
    sessionId: string,
    maxEntries: number,
    afterTimestamp: string,
  ): SessionTimelineEntry[] {
    if (maxEntries <= 0) {
      return [];
    }
    const parsedAfter = parseAfterCursor(afterTimestamp);
    if (!parsedAfter) {
      return this.loadRecentEntries(sessionId, maxEntries);
    }
    const afterMs = parsedAfter.timestampMs;
    const includeBoundary = parsedAfter.sameMsOffset !== undefined;
    return this.readActiveEntriesBackward(
      sessionId,
      (entry) => {
        const timestamp = Date.parse(entry.message.timestamp);
        if (!Number.isFinite(timestamp)) {
          return false;
        }
        return includeBoundary ? timestamp < afterMs : timestamp <= afterMs;
      },
      (entry) => {
        const timestamp = Date.parse(entry.message.timestamp);
        if (!Number.isFinite(timestamp)) {
          return false;
        }
        return includeBoundary ? timestamp >= afterMs : timestamp > afterMs;
      },
      maxEntries,
    );
  }

  delete(sessionId: string): void {
    const state = this.writeStates.get(sessionId);
    void state?.currentHandle?.close().catch(() => undefined);
    this.writeStates.delete(sessionId);
    this.writeQueues.delete(sessionId);
    const activeDirectoryPath = this.sessionDirectoryPath(sessionId);
    fs.rmSync(activeDirectoryPath, { recursive: true, force: true });
    fs.rmSync(this.sessionBackupDirectoryPath(sessionId), {
      recursive: true,
      force: true,
    });
  }

  private async appendLine(sessionId: string, line: string): Promise<void> {
    const state = await this.loadWriteState(sessionId);
    const lineBytes = Buffer.byteLength(line);
    if (
      state.currentSegmentBytes > 0 &&
      state.currentSegmentBytes + lineBytes > this.segmentMaxBytes
    ) {
      await state.currentHandle?.close();
      state.currentHandle = undefined;
      state.currentSequence += 1;
      state.currentSegmentName = segmentFileName(state.currentSequence);
      state.currentSegmentBytes = 0;
      state.segments.push(state.currentSegmentName);
      await this.writeManifest(sessionId, state);
    }

    state.currentHandle ??= await open(
      path.join(this.sessionDirectoryPath(sessionId), state.currentSegmentName),
      "a",
    );
    await state.currentHandle.appendFile(line, "utf8");
    state.currentSegmentBytes += lineBytes;
    if (state.segments.length > this.activeSegmentLimit) {
      this.scheduleMaintenance(sessionId);
    }
  }

  private async scanArchivedFiles(): Promise<EventHistoryArchiveFile[]> {
    const sessionEntries = await readdir(this.backupDirectoryPath, {
      withFileTypes: true,
    }).catch((error: unknown) => {
      this.onError(asError(error), "扫描事件归档目录失败");
      return [];
    });
    const result: EventHistoryArchiveFile[] = [];
    for (const sessionEntry of sessionEntries) {
      if (!sessionEntry.isDirectory()) {
        continue;
      }
      const sessionDirectoryPath = path.join(
        this.backupDirectoryPath,
        sessionEntry.name,
      );
      const fileEntries = await readdir(sessionDirectoryPath, {
        withFileTypes: true,
      }).catch((error: unknown) => {
        this.onError(
          asError(error),
          `扫描会话 ${sessionEntry.name} 归档失败`,
        );
        return [];
      });
      for (const fileEntry of fileEntries) {
        if (!fileEntry.isFile() || !isArchivedHistoryFile(fileEntry.name)) {
          continue;
        }
        const filePath = path.join(sessionDirectoryPath, fileEntry.name);
        try {
          const fileStats = await stat(filePath);
          if (!fileStats.isFile()) {
            continue;
          }
          result.push({
            sessionId: decodeSessionDirectoryName(sessionEntry.name),
            fileName: fileEntry.name,
            filePath,
            sizeBytes: fileStats.size,
            modifiedAtMs: fileStats.mtimeMs,
          });
        } catch (error: unknown) {
          this.onError(asError(error), `读取事件归档属性失败：${filePath}`);
        }
      }
    }
    return result;
  }

  private async loadWriteState(sessionId: string): Promise<SessionWriteState> {
    const cached = this.writeStates.get(sessionId);
    if (cached) {
      return cached;
    }

    const directoryPath = this.sessionDirectoryPath(sessionId);
    await mkdir(directoryPath, { recursive: true });
    const segmentNames = listSegmentFiles(directoryPath);
    const currentSegmentName =
      segmentNames.at(-1) ?? segmentFileName(1);
    const currentSequence = parseSegmentSequence(currentSegmentName) ?? 1;
    const currentPath = path.join(directoryPath, currentSegmentName);
    let currentSegmentBytes = 0;
    try {
      currentSegmentBytes = (await stat(currentPath)).size;
    } catch {
      segmentNames.push(currentSegmentName);
    }
    const state: SessionWriteState = {
      currentSequence,
      currentSegmentName,
      currentSegmentBytes,
      segments: [...new Set(segmentNames)].sort(),
    };
    this.writeStates.set(sessionId, state);
    await this.writeManifest(sessionId, state);
    return state;
  }

  private scheduleMaintenance(sessionId: string): void {
    const previous = this.maintenanceQueues.get(sessionId) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(() => this.moveOverflowSegments(sessionId))
      .catch((error: unknown) => {
        this.onError(asError(error), `移动会话 ${sessionId} 旧事件段失败`);
      });
    this.maintenanceQueues.set(sessionId, next);
  }

  private async moveOverflowSegments(sessionId: string): Promise<void> {
    const activeDirectoryPath = this.sessionDirectoryPath(sessionId);
    const backupDirectoryPath = this.sessionBackupDirectoryPath(sessionId);
    await mkdir(backupDirectoryPath, { recursive: true });

    let segmentNames = listSegmentFiles(activeDirectoryPath);
    while (segmentNames.length > this.activeSegmentLimit) {
      const oldest = segmentNames[0];
      if (!oldest) {
        break;
      }
      await rename(
        path.join(activeDirectoryPath, oldest),
        path.join(backupDirectoryPath, oldest),
      );
      segmentNames = segmentNames.slice(1);
      const state = this.writeStates.get(sessionId);
      if (state) {
        state.segments = state.segments.filter((name) => name !== oldest);
      }
    }
  }

  private async writeManifest(
    sessionId: string,
    state: SessionWriteState,
  ): Promise<void> {
    const directoryPath = this.sessionDirectoryPath(sessionId);
    const manifest: SegmentManifest = {
      version: MANIFEST_VERSION,
      currentSequence: state.currentSequence,
      segments: [...state.segments],
    };
    const targetPath = path.join(directoryPath, "manifest.json");
    const temporaryPath = `${targetPath}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(manifest), "utf8");
    await rename(temporaryPath, targetPath);
  }

  private readActiveEntriesBackward(
    sessionId: string,
    stopBeforeEntry?: (entry: SessionTimelineEntry) => boolean,
    includeEntry: (entry: SessionTimelineEntry) => boolean = () => true,
    maxEntries = Number.POSITIVE_INFINITY,
    stopAfterEntry?: (entry: SessionTimelineEntry) => boolean,
    includeBackup = false,
  ): SessionTimelineEntry[] {
    const directoryPath = this.sessionDirectoryPath(sessionId);
    const entries: SessionTimelineEntry[] = [];
    let oldestSelectedEntry: SessionTimelineEntry | undefined;
    const segments = includeBackup
      ? listCombinedSegmentPaths(
          directoryPath,
          this.sessionBackupDirectoryPath(sessionId),
        ).reverse()
      : listSegmentFiles(directoryPath)
          .reverse()
          .map((segmentName) => path.join(directoryPath, segmentName));
    for (const filePath of segments) {
      const stopped = readLinesBackward(filePath, (line) => {
        if (!line.trim()) {
          return false;
        }
        try {
          const entry = JSON.parse(line) as SessionTimelineEntry;
          if (stopBeforeEntry?.(entry)) {
            return true;
          }
          if (!includeEntry(entry)) {
            return false;
          }
          if (
            entries.length >= maxEntries
            && oldestSelectedEntry
            && !shareSessionTimelineTimestamp(entry, oldestSelectedEntry)
          ) {
            return true;
          }
          entries.push(entry);
          if (entries.length === maxEntries) {
            oldestSelectedEntry = entry;
          }
          if (stopAfterEntry?.(entry)) {
            return true;
          }
        } catch {
          // 单条损坏事件不应影响同段中的其他历史。
        }
        return false;
      });
      if (stopped) {
        return entries.reverse();
      }
    }
    return entries.reverse();
  }

  private sessionDirectoryPath(sessionId: string): string {
    return path.join(this.eventsDirectoryPath, encodeURIComponent(sessionId));
  }

  private sessionBackupDirectoryPath(sessionId: string): string {
    return path.join(this.backupDirectoryPath, encodeURIComponent(sessionId));
  }
}

function listSegmentFiles(directoryPath: string): string[] {
  try {
    return fs
      .readdirSync(directoryPath)
      .filter((name) => /^\d{12}\.jsonl$/.test(name))
      .sort();
  } catch {
    return [];
  }
}

function listCombinedSegmentPaths(
  activeDirectoryPath: string,
  backupDirectoryPath: string,
): string[] {
  const segments = new Map<string, string>();
  for (const name of listSegmentFiles(backupDirectoryPath)) {
    segments.set(name, path.join(backupDirectoryPath, name));
  }
  // 维护任务跨目录移动时，活动段是当前权威版本；同名时覆盖备份路径。
  for (const name of listSegmentFiles(activeDirectoryPath)) {
    segments.set(name, path.join(activeDirectoryPath, name));
  }
  const legacyPaths = listLegacyBackupFiles(backupDirectoryPath).map((name) =>
    path.join(backupDirectoryPath, name),
  );
  const segmentPaths = [...segments.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, filePath]) => filePath);
  // 旧单文件包含迁移前历史，时间上早于迁移后生成的数字分段。
  return [...legacyPaths, ...segmentPaths];
}

function listLegacyBackupFiles(directoryPath: string): string[] {
  try {
    return fs
      .readdirSync(directoryPath)
      .filter(
        (name) => name === "legacy.jsonl" || /^legacy-\d+\.jsonl$/.test(name),
      )
      .sort((left, right) => {
        if (left === "legacy.jsonl") {
          return right === "legacy.jsonl" ? 0 : -1;
        }
        if (right === "legacy.jsonl") {
          return 1;
        }
        return left.localeCompare(right);
      });
  } catch {
    return [];
  }
}

function isArchivedHistoryFile(fileName: string): boolean {
  return (
    /^\d{12}\.jsonl$/.test(fileName)
    || fileName === "legacy.jsonl"
    || /^legacy-\d+\.jsonl$/.test(fileName)
  );
}

function decodeSessionDirectoryName(directoryName: string): string {
  try {
    return decodeURIComponent(directoryName);
  } catch {
    return directoryName;
  }
}

function isPathInside(parent: string, child: string): boolean {
  const relativePath = path.relative(parent, path.resolve(child));
  return (
    relativePath !== ""
    && !relativePath.startsWith("..")
    && !path.isAbsolute(relativePath)
  );
}

function readLinesBackward(
  filePath: string,
  visitLine: (line: string) => boolean,
): boolean {
  let descriptor: number;
  try {
    descriptor = fs.openSync(filePath, "r");
  } catch {
    return false;
  }

  try {
    let position = fs.fstatSync(descriptor).size;
    let pending = Buffer.alloc(0);
    while (position > 0) {
      const start = Math.max(0, position - REVERSE_READ_CHUNK_BYTES);
      const chunk = Buffer.allocUnsafe(position - start);
      const bytesRead = fs.readSync(
        descriptor,
        chunk,
        0,
        chunk.length,
        start,
      );
      const current = chunk.subarray(0, bytesRead);
      const data = pending.length > 0 ? Buffer.concat([current, pending]) : current;
      let lineEnd = data.length;
      for (let index = data.length - 1; index >= 0; index -= 1) {
        if (data[index] !== 0x0a) {
          continue;
        }
        const line = data.subarray(index + 1, lineEnd);
        lineEnd = index;
        if (line.length > 0 && visitLine(line.toString("utf8"))) {
          return true;
        }
      }
      pending = Buffer.from(data.subarray(0, lineEnd));
      position = start;
    }
    return pending.length > 0 && visitLine(pending.toString("utf8"));
  } catch {
    return false;
  } finally {
    fs.closeSync(descriptor);
  }
}

function segmentFileName(sequence: number): string {
  return `${String(sequence).padStart(12, "0")}.jsonl`;
}

function parseSegmentSequence(fileName: string): number | undefined {
  const matched = /^(\d{12})\.jsonl$/.exec(fileName);
  if (!matched) {
    return undefined;
  }
  const value = Number.parseInt(matched[1] ?? "", 10);
  return Number.isFinite(value) ? value : undefined;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
