import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PersistenceBatch, keepRecent } from "./persistence-batch.js";
import type { ApprovalRequest, ApprovalRule } from "./approval.js";
import type { BoardDevice } from "./board-device.js";
import type { StoredClaudeCodeConfig } from "./claude-code-config.js";
import type { CodexImportSyncCursorSnapshot } from "./codex-import-sync-cursor.js";
import type { StoredCodexProviderConfig } from "./codex-provider-config.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { InputRequest } from "./input-request.js";
import type {
  NotificationChannel,
  NotificationOutboxEntry,
} from "./notification.js";
import type { ServerMessage } from "./protocol.js";
import type {
  ScheduleDefinition,
  ScheduleDraft,
  ScheduleRun,
} from "./schedule.js";
import { SegmentedEventHistoryStore } from "./segmented-event-history.js";
import { readHistoryBackward, type HistoryReadCursor } from "./session-history-backward-reader.js";
import { SessionHistoryMigrator } from "./session-history-migrator.js";
import {
  parseAfterCursor,
  trimSessionTimelineEntriesToRecentTimestampBoundary,
  trimSessionTimelineEntriesToRecentRounds,
  type SessionTimelineEntry,
} from "./session-history.js";
import type { SessionTokenUsageStoreSnapshot } from "./session-token-usage.js";
import type { RemoteSession } from "./session.js";
import type {
  EventHistoryRetentionExecutionResult,
  EventHistoryRetentionPolicy,
} from "./event-history-retention.js";
import type { UsageLedgerSnapshot } from "./usage-ledger.js";
import { CoalescedJsonWriter } from "./coalesced-json-writer.js";
import { ThrottledSnapshotWriter } from "./throttled-snapshot-writer.js";
import {
  normalizeInstalledChannelPluginStates,
  type InstalledChannelPluginState,
} from "./channel-plugin-state.js";
import {
  normalizeFeishuConversationMappings,
  type FeishuConversationMapping,
} from "./feishu-conversation-store.js";
import {
  normalizeFeishuInboxSnapshot,
  type FeishuInboxSnapshot,
} from "./feishu-inbox.js";
import { SessionInsightPersistence } from "./session-insight-persistence.js";
import type { SessionCockpitSnapshot } from "./session-cockpit.js";
import type { SessionChangeIndexSnapshot } from "./session-change-index.js";
import {
  USAGE_HISTORY_SUPPLEMENT_MAX_FILE_BYTES,
  normalizeUsageHistorySupplement,
  type UsageHistorySupplementSnapshot,
} from "./usage-history-supplement.js";

const RECENT_HISTORY_CHUNK_BYTES = 256 * 1024;
const RECENT_HISTORY_MAX_BYTES = 32 * 1024 * 1024;

function ensureDirectory(targetPath: string): void {
  fs.mkdirSync(targetPath, { recursive: true });
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) {
      return fallback;
    }

    const content = fs.readFileSync(filePath, "utf-8").trim();
    if (content.length === 0) {
      return fallback;
    }

    return JSON.parse(content) as T;
  } catch {
    // 历史文件损坏时先降级为空，避免单个文件拖垮整个网关启动。
    return fallback;
  }
}

/** 用量快照最小写盘间隔：异常退出时最多丢失这段时间内的增量。 */
const USAGE_SNAPSHOT_WRITE_INTERVAL_MS = 2_000;

function writeSecureJsonFile(filePath: string, payload: unknown): void {
  ensureDirectory(path.dirname(filePath));
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(
      temporaryPath,
      JSON.stringify(payload, null, 2),
      { encoding: "utf-8", mode: 0o600 },
    );
    fs.renameSync(temporaryPath, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // 部分文件系统不支持 chmod，仍保留已完成的原子写入结果。
    }
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }
}

function safeFileName(sessionId: string): string {
  return encodeURIComponent(sessionId);
}

export class GatewayPersistence {
  private readonly batch = new PersistenceBatch();

  flushPendingWrites() { return this.batch.flush(); }

  private read<T>(file: string, fallback: T): T {
    return this.batch.read(file, fallback, readJsonFile);
  }

  private readonly sessionsFilePath: string;
  private readonly eventsDirectoryPath: string;
  private readonly approvalsDirectoryPath: string;
  private readonly inputRequestsDirectoryPath: string;
  private readonly approvalRulesFilePath: string;
  private readonly boardDevicesFilePath: string;
  private readonly claudeCodeConfigFilePath: string;
  private readonly codexProviderConfigFilePath: string;
  private readonly codexImportSyncCursorFilePath: string;
  private readonly usageLedgerFilePath: string;
  private readonly usageHistorySupplementFilePath: string;
  private readonly sessionTokenUsageFilePath: string;
  private readonly schedulesFilePath: string;
  private readonly scheduleDraftsFilePath: string;
  private readonly scheduleRunsFilePath: string;
  private readonly notificationOutboxFilePath: string;
  private readonly notificationChannelsFilePath: string;
  private readonly channelPluginStatesFilePath: string;
  private readonly feishuConversationMappingsFilePath: string;
  private readonly feishuInboxFilePath: string;
  private readonly feishuApprovalSecretFilePath: string;
  private readonly providersFilePath: string;
  private readonly sessionInsights: SessionInsightPersistence;
  private readonly segmentedEventHistory: SegmentedEventHistoryStore;
  private readonly sessionHistoryMigrator: SessionHistoryMigrator;
  private readonly eventHistoryRetentionDryRun: boolean;
  private readonly eventHistoryRetentionScanIntervalMs: number;
  private readonly sessionsWriter: CoalescedJsonWriter<RemoteSession[]>;
  // 用量快照在每条 token 事件上都会变化，节流后异步写盘，避免同步全量重写阻塞主线程。
  private readonly usageLedgerWriter: ThrottledSnapshotWriter<UsageLedgerSnapshot>;
  private readonly sessionTokenUsageWriter: ThrottledSnapshotWriter<SessionTokenUsageStoreSnapshot>;
  private lastEventHistoryRetentionScanAtMs = 0;
  private eventHistoryRetentionInFlight?: Promise<EventHistoryRetentionExecutionResult>;

  constructor(
    private readonly dataDirectoryPath: string,
    options: {
      eventHistoryRetention?: Partial<EventHistoryRetentionPolicy> & {
        scanIntervalMs?: number;
        dryRun?: boolean;
      };
    } = {},
  ) {
    this.sessionsFilePath = path.join(this.dataDirectoryPath, "sessions.json");
    this.eventsDirectoryPath = path.join(this.dataDirectoryPath, "events");
    this.approvalsDirectoryPath = path.join(
      this.dataDirectoryPath,
      "approvals",
    );
    this.inputRequestsDirectoryPath = path.join(
      this.dataDirectoryPath,
      "input-requests",
    );
    this.approvalRulesFilePath = path.join(
      this.dataDirectoryPath,
      "approval-rules.json",
    );
    this.boardDevicesFilePath = path.join(
      this.dataDirectoryPath,
      "boards.json",
    );
    this.claudeCodeConfigFilePath = path.join(
      this.dataDirectoryPath,
      "claude-code-config.json",
    );
    this.codexProviderConfigFilePath = path.join(
      this.dataDirectoryPath,
      "codex-provider-config.json",
    );
    this.codexImportSyncCursorFilePath = path.join(
      this.dataDirectoryPath,
      "codex-import-sync-cursors.json",
    );
    this.usageLedgerFilePath = path.join(
      this.dataDirectoryPath,
      "usage-ledger.json",
    );
    this.usageHistorySupplementFilePath = path.join(
      this.dataDirectoryPath,
      "usage-history-supplement.json",
    );
    this.sessionTokenUsageFilePath = path.join(
      this.dataDirectoryPath,
      "session-token-usage.json",
    );
    this.schedulesFilePath = path.join(
      this.dataDirectoryPath,
      "schedules.json",
    );
    this.scheduleDraftsFilePath = path.join(
      this.dataDirectoryPath,
      "schedule-drafts.json",
    );
    this.scheduleRunsFilePath = path.join(
      this.dataDirectoryPath,
      "schedule-runs.json",
    );
    this.notificationOutboxFilePath = path.join(
      this.dataDirectoryPath,
      "notification-outbox.json",
    );
    this.notificationChannelsFilePath = path.join(
      this.dataDirectoryPath,
      "notification-channels.json",
    );
    this.channelPluginStatesFilePath = path.join(
      this.dataDirectoryPath,
      "channel-plugins.json",
    );
    this.feishuConversationMappingsFilePath = path.join(
      this.dataDirectoryPath,
      "feishu-conversations.json",
    );
    this.feishuInboxFilePath = path.join(
      this.dataDirectoryPath,
      "feishu-inbox.json",
    );
    this.feishuApprovalSecretFilePath = path.join(
      this.dataDirectoryPath,
      "feishu-approval-secret.json",
    );
    this.providersFilePath = path.join(
      this.dataDirectoryPath,
      "providers.json",
    );
    this.sessionInsights = new SessionInsightPersistence(this.dataDirectoryPath);
    this.segmentedEventHistory = new SegmentedEventHistoryStore(
      this.dataDirectoryPath,
      { retentionPolicy: options.eventHistoryRetention },
    );
    this.eventHistoryRetentionDryRun =
      options.eventHistoryRetention?.dryRun !== false;
    this.eventHistoryRetentionScanIntervalMs = Math.max(
      0,
      Math.floor(options.eventHistoryRetention?.scanIntervalMs ?? 6 * 60 * 60 * 1_000),
    );
    this.sessionHistoryMigrator = new SessionHistoryMigrator(
      this.dataDirectoryPath,
      this.segmentedEventHistory,
    );
    this.sessionsWriter = new CoalescedJsonWriter<RemoteSession[]>({
      filePath: this.sessionsFilePath,
      serialize: (sessions) => JSON.stringify(sessions),
      onError: (error) => {
        console.error(
          "[gateway] sessions.json 异步写入失败:",
          error instanceof Error ? error.message : String(error),
        );
      },
    });

    this.usageLedgerWriter = new ThrottledSnapshotWriter<UsageLedgerSnapshot>({
      filePath: this.usageLedgerFilePath,
      intervalMs: USAGE_SNAPSHOT_WRITE_INTERVAL_MS,
      serialize: value => JSON.stringify(value),
      label: "usage-ledger",
    });
    this.sessionTokenUsageWriter = new ThrottledSnapshotWriter<SessionTokenUsageStoreSnapshot>({
      filePath: this.sessionTokenUsageFilePath,
      intervalMs: USAGE_SNAPSHOT_WRITE_INTERVAL_MS,
      serialize: value => JSON.stringify(value),
      label: "session-token-usage",
    });

    ensureDirectory(this.dataDirectoryPath);
    ensureDirectory(this.eventsDirectoryPath);
    ensureDirectory(this.approvalsDirectoryPath);
    ensureDirectory(this.inputRequestsDirectoryPath);
  }

  loadSessions(): RemoteSession[] {
    return this.read<RemoteSession[]>(this.sessionsFilePath, []);
  }

  saveSessions(sessions: RemoteSession[]): void {
    this.sessionsWriter.enqueue(sessions);
  }

  flushSessions(): Promise<void> {
    return this.sessionsWriter.flush();
  }

  loadSessionCockpit(sessionId: string): SessionCockpitSnapshot | undefined {
    return this.sessionInsights.loadCockpit(sessionId);
  }

  saveSessionCockpit(
    sessionId: string,
    snapshot: SessionCockpitSnapshot,
  ): void {
    this.sessionInsights.saveCockpit(sessionId, snapshot);
  }

  loadSessionChangeIndex(
    sessionId: string,
  ): SessionChangeIndexSnapshot | undefined {
    return this.sessionInsights.loadChangeIndex(sessionId);
  }

  saveSessionChangeIndex(
    sessionId: string,
    snapshot: SessionChangeIndexSnapshot,
  ): void {
    this.sessionInsights.saveChangeIndex(sessionId, snapshot);
  }

  loadSessionDiff(sessionId: string, filePath: string): string | undefined {
    return this.sessionInsights.loadDiff(sessionId, filePath);
  }

  saveSessionDiff(sessionId: string, filePath: string, diff: string): void {
    this.sessionInsights.saveDiff(sessionId, filePath, diff);
  }

  flushSessionInsights(sessionId?: string): Promise<void> {
    return this.sessionInsights.flush(sessionId);
  }

  deleteSessionInsights(sessionId: string): Promise<void> {
    return this.sessionInsights.delete(sessionId);
  }

  loadRecentSessionHistory(
    sessionId: string,
    maxRounds: number,
  ): SessionTimelineEntry[] {
    const segmentedEntries =
      this.segmentedEventHistory.loadRecentConversationEntries(
        sessionId,
        maxRounds,
      );
    if (this.segmentedEventHistory.hasActiveHistory(sessionId)) {
      return segmentedEntries;
    }
    const legacyEntries = this.loadLegacyRecentSessionHistory(
      sessionId,
      maxRounds,
    );
    return trimSessionTimelineEntriesToRecentRounds(
      mergeSessionHistoryEntries(legacyEntries, segmentedEntries),
      maxRounds,
    );
  }

  private loadLegacyRecentSessionHistory(
    sessionId: string,
    maxRounds: number,
  ): SessionTimelineEntry[] {
    if (maxRounds <= 0) {
      return [];
    }

    const filePath = path.join(
      this.eventsDirectoryPath,
      `${safeFileName(sessionId)}.jsonl`,
    );
    if (!fs.existsSync(filePath)) {
      return [];
    }

    let fd: number | undefined;
    try {
      const stat = fs.statSync(filePath);
      if (stat.size <= 0) {
        return [];
      }

      fd = fs.openSync(filePath, "r");
      let position = stat.size;
      let totalBytes = 0;
      const chunks: Buffer[] = [];

      while (position > 0 && totalBytes < RECENT_HISTORY_MAX_BYTES) {
        const nextBytes = Math.min(
          RECENT_HISTORY_CHUNK_BYTES,
          position,
          RECENT_HISTORY_MAX_BYTES - totalBytes,
        );
        position -= nextBytes;

        const buffer = Buffer.allocUnsafe(nextBytes);
        const bytesRead = fs.readSync(fd, buffer, 0, nextBytes, position);
        if (bytesRead <= 0) {
          break;
        }

        totalBytes += bytesRead;
        chunks.unshift(
          bytesRead === nextBytes ? buffer : buffer.subarray(0, bytesRead),
        );

        const entries = parseTailSessionHistory(
          Buffer.concat(chunks, totalBytes),
          sessionId,
          position > 0,
        );
        if (hasEnoughRecentConversationRounds(entries, maxRounds)) {
          return trimSessionTimelineEntriesToRecentRounds(entries, maxRounds);
        }
      }

      const entries = parseTailSessionHistory(
        Buffer.concat(chunks, totalBytes),
        sessionId,
        position > 0,
      );
      return trimSessionTimelineEntriesToRecentRounds(entries, maxRounds);
    } catch {
      return [];
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // 关闭失败不影响历史读取降级结果。
        }
      }
    }
  }

  async loadSessionHistorySnapshot(
    sessionId: string, maxEntries: number, cursor: HistoryReadCursor,
  ): Promise<SessionTimelineEntry[]> {
    const name = safeFileName(sessionId);
    return readHistoryBackward(
      path.join(this.eventsDirectoryPath, name),
      path.join(path.dirname(this.eventsDirectoryPath), "events-backup", name),
      maxEntries, cursor, path.join(this.eventsDirectoryPath, `${name}.jsonl`),
    );
  }

  async loadRecentSessionHistoryAsync(sessionId: string, maxRounds: number): Promise<SessionTimelineEntry[]> {
    const name = safeFileName(sessionId);
    return readHistoryBackward(
      path.join(this.eventsDirectoryPath, name),
      path.join(path.dirname(this.eventsDirectoryPath), "events-backup", name),
      Infinity, {}, path.join(this.eventsDirectoryPath, `${name}.jsonl`), maxRounds,
    );
  }

  loadRecentSessionHistoryEntries(
    sessionId: string,
    maxEntries: number,
  ): SessionTimelineEntry[] {
    const segmentedEntries = this.segmentedEventHistory.loadRecentEntries(
      sessionId,
      maxEntries,
    );
    if (this.segmentedEventHistory.hasActiveHistory(sessionId)) {
      return segmentedEntries;
    }
    const legacyEntries = this.loadLegacyRecentSessionHistoryEntries(
      sessionId,
      maxEntries,
    );
    return trimSessionTimelineEntriesToRecentTimestampBoundary(
      mergeSessionHistoryEntries(legacyEntries, segmentedEntries),
      maxEntries,
    );
  }

  hasArchivedSessionHistory(sessionId: string): boolean {
    return this.segmentedEventHistory.hasArchivedHistory(sessionId);
  }

  private loadLegacyRecentSessionHistoryEntries(
    sessionId: string,
    maxEntries: number,
  ): SessionTimelineEntry[] {
    if (maxEntries <= 0) {
      return [];
    }

    const filePath = path.join(
      this.eventsDirectoryPath,
      `${safeFileName(sessionId)}.jsonl`,
    );
    if (!fs.existsSync(filePath)) {
      return [];
    }

    let fd: number | undefined;
    try {
      const stat = fs.statSync(filePath);
      if (stat.size <= 0) {
        return [];
      }

      fd = fs.openSync(filePath, "r");
      let position = stat.size;
      let totalBytes = 0;
      const chunks: Buffer[] = [];
      let entries: SessionTimelineEntry[] = [];

      while (
        position > 0
        && shouldContinueRecentHistoryTailScan(
          entries,
          maxEntries,
          totalBytes,
        )
      ) {
        const chunkBudget =
          totalBytes < RECENT_HISTORY_MAX_BYTES
            ? RECENT_HISTORY_MAX_BYTES - totalBytes
            : RECENT_HISTORY_CHUNK_BYTES;
        const nextBytes = Math.min(
          RECENT_HISTORY_CHUNK_BYTES,
          position,
          chunkBudget,
        );
        position -= nextBytes;

        const buffer = Buffer.allocUnsafe(nextBytes);
        const bytesRead = fs.readSync(fd, buffer, 0, nextBytes, position);
        if (bytesRead <= 0) {
          break;
        }

        totalBytes += bytesRead;
        chunks.unshift(
          bytesRead === nextBytes ? buffer : buffer.subarray(0, bytesRead),
        );

        entries = parseTailSessionHistory(
          Buffer.concat(chunks, totalBytes),
          sessionId,
          position > 0,
        );
        const recentEntries =
          trimSessionTimelineEntriesToRecentTimestampBoundary(
            entries,
            maxEntries,
          );
        if (
          entries.length >= maxEntries
          && recentEntries.length < entries.length
        ) {
          return recentEntries;
        }
      }

      return trimSessionTimelineEntriesToRecentTimestampBoundary(
        entries,
        maxEntries,
      );
    } catch {
      return [];
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // 关闭失败不影响历史读取降级结果。
        }
      }
    }
  }

  loadRecentSessionHistoryEntriesBefore(
    sessionId: string,
    maxEntries: number,
    beforeTimestamp: string,
  ): SessionTimelineEntry[] {
    const segmentedEntries =
      this.segmentedEventHistory.loadRecentEntriesBefore(
        sessionId,
        maxEntries,
        beforeTimestamp,
      );
    if (this.segmentedEventHistory.hasActiveHistory(sessionId)) {
      return segmentedEntries;
    }
    const legacyEntries = this.loadLegacyRecentSessionHistoryEntriesBefore(
      sessionId,
      maxEntries,
      beforeTimestamp,
    );
    return trimSessionTimelineEntriesToRecentTimestampBoundary(
      mergeSessionHistoryEntries(legacyEntries, segmentedEntries),
      maxEntries,
    );
  }

  private loadLegacyRecentSessionHistoryEntriesBefore(
    sessionId: string,
    maxEntries: number,
    beforeTimestamp: string,
  ): SessionTimelineEntry[] {
    if (maxEntries <= 0) {
      return [];
    }

    const beforeMs = Date.parse(beforeTimestamp);
    if (!Number.isFinite(beforeMs)) {
      return this.loadLegacyRecentSessionHistoryEntries(sessionId, maxEntries);
    }

    const filePath = path.join(
      this.eventsDirectoryPath,
      `${safeFileName(sessionId)}.jsonl`,
    );
    if (!fs.existsSync(filePath)) {
      return [];
    }

    let fd: number | undefined;
    try {
      const stat = fs.statSync(filePath);
      if (stat.size <= 0) {
        return [];
      }

      fd = fs.openSync(filePath, "r");
      let position = stat.size;
      let totalBytes = 0;
      const chunks: Buffer[] = [];
      let entries: SessionTimelineEntry[] = [];

      while (
        position > 0
        && shouldContinueRecentHistoryTailScan(
          entries,
          maxEntries,
          totalBytes,
        )
      ) {
        const chunkBudget =
          totalBytes < RECENT_HISTORY_MAX_BYTES
            ? RECENT_HISTORY_MAX_BYTES - totalBytes
            : RECENT_HISTORY_CHUNK_BYTES;
        const nextBytes = Math.min(
          RECENT_HISTORY_CHUNK_BYTES,
          position,
          chunkBudget,
        );
        position -= nextBytes;

        const buffer = Buffer.allocUnsafe(nextBytes);
        const bytesRead = fs.readSync(fd, buffer, 0, nextBytes, position);
        if (bytesRead <= 0) {
          break;
        }

        totalBytes += bytesRead;
        chunks.unshift(
          bytesRead === nextBytes ? buffer : buffer.subarray(0, bytesRead),
        );

        entries = filterEntriesBefore(
          parseTailSessionHistory(
            Buffer.concat(chunks, totalBytes),
            sessionId,
            position > 0,
          ),
          beforeMs,
        );
        const recentEntries =
          trimSessionTimelineEntriesToRecentTimestampBoundary(
            entries,
            maxEntries,
          );
        if (
          entries.length >= maxEntries
          && recentEntries.length < entries.length
        ) {
          return recentEntries;
        }
      }

      return trimSessionTimelineEntriesToRecentTimestampBoundary(
        entries,
        maxEntries,
      );
    } catch {
      return [];
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // 关闭失败不影响历史读取降级结果。
        }
      }
    }
  }

  loadRecentSessionHistoryEntriesAfter(
    sessionId: string,
    maxEntries: number,
    afterTimestamp: string,
  ): SessionTimelineEntry[] {
    const segmentedEntries =
      this.segmentedEventHistory.loadRecentEntriesAfter(
        sessionId,
        maxEntries,
        afterTimestamp,
      );
    if (this.segmentedEventHistory.hasActiveHistory(sessionId)) {
      return segmentedEntries;
    }
    const legacyEntries = this.loadLegacyRecentSessionHistoryEntriesAfter(
      sessionId,
      maxEntries,
      afterTimestamp,
    );
    return trimSessionTimelineEntriesToRecentTimestampBoundary(
      mergeSessionHistoryEntries(legacyEntries, segmentedEntries),
      maxEntries,
    );
  }

  private loadLegacyRecentSessionHistoryEntriesAfter(
    sessionId: string,
    maxEntries: number,
    afterTimestamp: string,
  ): SessionTimelineEntry[] {
    if (maxEntries <= 0) {
      return [];
    }

    const parsedAfter = parseAfterCursor(afterTimestamp);
    if (!parsedAfter) {
      return this.loadLegacyRecentSessionHistoryEntries(sessionId, maxEntries);
    }
    const afterMs = parsedAfter.timestampMs;
    const includeBoundary = parsedAfter.sameMsOffset !== undefined;

    const filePath = path.join(
      this.eventsDirectoryPath,
      `${safeFileName(sessionId)}.jsonl`,
    );
    if (!fs.existsSync(filePath)) {
      return [];
    }

    let fd: number | undefined;
    try {
      const stat = fs.statSync(filePath);
      if (stat.size <= 0) {
        return [];
      }

      fd = fs.openSync(filePath, "r");
      let position = stat.size;
      let totalBytes = 0;
      const chunks: Buffer[] = [];
      let scannedEntries: SessionTimelineEntry[] = [];
      let entries: SessionTimelineEntry[] = [];

      while (
        position > 0
        && shouldContinueRecentHistoryTailScan(
          entries,
          maxEntries,
          totalBytes,
        )
      ) {
        const chunkBudget =
          totalBytes < RECENT_HISTORY_MAX_BYTES
            ? RECENT_HISTORY_MAX_BYTES - totalBytes
            : RECENT_HISTORY_CHUNK_BYTES;
        const nextBytes = Math.min(
          RECENT_HISTORY_CHUNK_BYTES,
          position,
          chunkBudget,
        );
        position -= nextBytes;

        const buffer = Buffer.allocUnsafe(nextBytes);
        const bytesRead = fs.readSync(fd, buffer, 0, nextBytes, position);
        if (bytesRead <= 0) {
          break;
        }

        totalBytes += bytesRead;
        chunks.unshift(
          bytesRead === nextBytes ? buffer : buffer.subarray(0, bytesRead),
        );

        scannedEntries = parseTailSessionHistory(
          Buffer.concat(chunks, totalBytes),
          sessionId,
          position > 0,
        );
        entries = filterEntriesAfter(scannedEntries, afterMs, includeBoundary);
        const recentEntries =
          trimSessionTimelineEntriesToRecentTimestampBoundary(
            entries,
            maxEntries,
          );
        if (
          entries.length >= maxEntries
          && recentEntries.length < entries.length
        ) {
          return recentEntries;
        }

        // 事件文件按追加顺序写入。倒读时一旦扫到游标及更早事件，
        // 更旧的数据不可能再包含新增事件，可以直接结束增量查询。
        if (hasReachedTimelineCursor(scannedEntries, afterMs, includeBoundary)) {
          return recentEntries;
        }
      }

      return trimSessionTimelineEntriesToRecentTimestampBoundary(
        entries,
        maxEntries,
      );
    } catch {
      return [];
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // 关闭失败不影响历史读取降级结果。
        }
      }
    }
  }

  async *streamSessionHistory(sessionId: string): AsyncGenerator<SessionTimelineEntry> {
    await this.flushSessionHistory(sessionId);
    yield* this.segmentedEventHistory.streamEntries(sessionId);
  }

  appendSessionHistory(sessionId: string, entry: SessionTimelineEntry): void {
    this.sessionHistoryMigrator.append(sessionId, entry);
  }

  flushSessionHistory(sessionId?: string): Promise<void> {
    return this.sessionHistoryMigrator.flush(sessionId);
  }

  async closeSessionHistories(): Promise<void> {
    await this.sessionHistoryMigrator.flush();
    await this.segmentedEventHistory.close();
  }

  async runEventHistoryRetentionMaintenance(
    options: { force?: boolean; nowMs?: number } = {},
  ): Promise<EventHistoryRetentionExecutionResult | undefined> {
    const nowMs = options.nowMs ?? Date.now();
    if (
      options.force !== true
      && this.lastEventHistoryRetentionScanAtMs > 0
      && nowMs - this.lastEventHistoryRetentionScanAtMs
        < this.eventHistoryRetentionScanIntervalMs
    ) {
      return undefined;
    }
    if (this.eventHistoryRetentionInFlight) {
      return this.eventHistoryRetentionInFlight;
    }

    this.lastEventHistoryRetentionScanAtMs = nowMs;
    const task = this.segmentedEventHistory.applyRetention({
      execute: !this.eventHistoryRetentionDryRun,
      nowMs,
    });
    this.eventHistoryRetentionInFlight = task;
    try {
      return await task;
    } finally {
      if (this.eventHistoryRetentionInFlight === task) {
        this.eventHistoryRetentionInFlight = undefined;
      }
    }
  }

  startSessionHistoryMigration(): void {
    this.sessionHistoryMigrator.start();
  }

  deleteSessionHistory(sessionId: string): void {
    this.sessionHistoryMigrator.cancel(sessionId);
    this.segmentedEventHistory.delete(sessionId);
    const filePath = path.join(
      this.eventsDirectoryPath,
      `${safeFileName(sessionId)}.jsonl`,
    );
    if (fs.existsSync(filePath)) {
      fs.rmSync(filePath, { force: true });
    }
  }

  loadApprovals(): ApprovalRequest[] {
    return this.loadDirectoryJsonFiles<ApprovalRequest>(
      this.approvalsDirectoryPath,
    );
  }

  saveApprovalsBySession(
    sessionId: string,
    approvals: ApprovalRequest[],
  ): void {
    const filePath = path.join(
      this.approvalsDirectoryPath,
      `${safeFileName(sessionId)}.json`,
    );
    this.batch.put(filePath, approvals);
  }

  deleteApprovalsBySession(sessionId: string): void {
    const filePath = path.join(
      this.approvalsDirectoryPath,
      `${safeFileName(sessionId)}.json`,
    );
    this.batch.put(filePath, undefined);
  }

  loadApprovalRules(): ApprovalRule[] {
    return this.read<ApprovalRule[]>(this.approvalRulesFilePath, []);
  }

  saveApprovalRules(rules: ApprovalRule[]): void {
    this.batch.put(this.approvalRulesFilePath, rules);
  }

  loadBoardDevices(): BoardDevice[] {
    return this.read<BoardDevice[]>(this.boardDevicesFilePath, []);
  }

  saveBoardDevices(devices: BoardDevice[]): void {
    this.batch.put(this.boardDevicesFilePath, devices);
  }

  loadClaudeCodeConfig(): StoredClaudeCodeConfig | undefined {
    return this.read<StoredClaudeCodeConfig | undefined>(
      this.claudeCodeConfigFilePath,
      undefined,
    );
  }

  ensureClaudeCodeConfig(config: StoredClaudeCodeConfig): void {
    if (this.batch.has(this.claudeCodeConfigFilePath) || fs.existsSync(this.claudeCodeConfigFilePath)) {
      return;
    }

    this.saveClaudeCodeConfig(config);
  }

  saveClaudeCodeConfig(config: StoredClaudeCodeConfig): void {
    this.batch.put(this.claudeCodeConfigFilePath, config);
  }

  loadCodexProviderConfig(): StoredCodexProviderConfig | undefined {
    return this.read<StoredCodexProviderConfig | undefined>(
      this.codexProviderConfigFilePath,
      undefined,
    );
  }

  ensureCodexProviderConfig(config: StoredCodexProviderConfig): void {
    if (this.batch.has(this.codexProviderConfigFilePath) || fs.existsSync(this.codexProviderConfigFilePath)) {
      return;
    }

    // 首次启动先落一个 Gateway 自己的配置文件，App 后续只读取这一份数据源。
    this.saveCodexProviderConfig(config);
  }

  saveCodexProviderConfig(config: StoredCodexProviderConfig): void {
    this.batch.put(this.codexProviderConfigFilePath, config);
  }

  // -- Unified Provider Configs ------------------------------------------

  loadProviderConfigs(): StoredProviderConfig[] {
    return this.read<StoredProviderConfig[]>(this.providersFilePath, []);
  }

  hasProviderConfigs(): boolean {
    return fs.existsSync(this.providersFilePath);
  }

  saveProviderConfigs(configs: StoredProviderConfig[]): void {
    writeSecureJsonFile(this.providersFilePath, configs);
  }

  loadUsageLedger(): UsageLedgerSnapshot | undefined {
    return this.read<UsageLedgerSnapshot | undefined>(
      this.usageLedgerFilePath,
      undefined,
    );
  }

  saveUsageLedger(snapshot: UsageLedgerSnapshot): void {
    this.usageLedgerWriter.markDirty(() => snapshot);
  }

  /** 高频路径使用：只记录取快照的 getter，节流后异步写盘。 */
  scheduleUsageLedgerSave(getSnapshot: () => UsageLedgerSnapshot): void {
    this.usageLedgerWriter.markDirty(getSnapshot);
  }

  loadUsageHistorySupplement(): UsageHistorySupplementSnapshot | undefined {
    if (!fs.existsSync(this.usageHistorySupplementFilePath)) {
      return undefined;
    }
    try {
      const stat = fs.statSync(this.usageHistorySupplementFilePath);
      if (stat.size > USAGE_HISTORY_SUPPLEMENT_MAX_FILE_BYTES) {
        throw new Error(`文件超过 ${USAGE_HISTORY_SUPPLEMENT_MAX_FILE_BYTES} 字节上限`);
      }
      const parsed: unknown = JSON.parse(
        fs.readFileSync(this.usageHistorySupplementFilePath, "utf8"),
      );
      const normalized = normalizeUsageHistorySupplement(parsed);
      if (!normalized) {
        throw new Error("文件格式或版本不受支持");
      }
      return normalized;
    } catch (error) {
      // 历史补充只用于增强 Console 展示，异常时必须保持生产账本正常可用。
      console.warn(
        "[gateway] 历史用量补充快照读取失败，已回退生产账本:",
        error instanceof Error ? error.message : String(error),
      );
      return undefined;
    }
  }

  loadSessionTokenUsage(): SessionTokenUsageStoreSnapshot | undefined {
    return this.read<SessionTokenUsageStoreSnapshot | undefined>(
      this.sessionTokenUsageFilePath,
      undefined,
    );
  }

  saveSessionTokenUsage(snapshot: SessionTokenUsageStoreSnapshot): void {
    this.sessionTokenUsageWriter.markDirty(() => snapshot);
  }

  /** 高频路径使用：只记录取快照的 getter，节流后异步写盘。 */
  scheduleSessionTokenUsageSave(getSnapshot: () => SessionTokenUsageStoreSnapshot): void {
    this.sessionTokenUsageWriter.markDirty(getSnapshot);
  }

  /** 关停前写出节流窗口内尚未落盘的用量快照。 */
  flushUsageSnapshots(): Promise<void> {
    return Promise.all([
      this.usageLedgerWriter.flush(),
      this.sessionTokenUsageWriter.flush(),
    ]).then(() => undefined);
  }

  loadSchedules(): ScheduleDefinition[] {
    return this.read<ScheduleDefinition[]>(this.schedulesFilePath, []);
  }

  saveSchedules(schedules: ScheduleDefinition[]): void {
    this.batch.put(this.schedulesFilePath, schedules);
  }

  loadScheduleDrafts(): ScheduleDraft[] {
    return this.read<ScheduleDraft[]>(this.scheduleDraftsFilePath, []);
  }

  saveScheduleDrafts(drafts: ScheduleDraft[]): void {
    this.batch.put(this.scheduleDraftsFilePath, drafts);
  }

  loadScheduleRuns(): ScheduleRun[] {
    return this.read<ScheduleRun[]>(this.scheduleRunsFilePath, []);
  }

  saveScheduleRuns(runs: ScheduleRun[]): void {
    this.batch.put(this.scheduleRunsFilePath, keepRecent(runs, ["succeeded", "failed", "cancelled", "skipped_busy"]));
  }

  loadNotificationOutbox(): NotificationOutboxEntry[] {
    return this.read<NotificationOutboxEntry[]>(
      this.notificationOutboxFilePath,
      [],
    );
  }

  saveNotificationOutbox(entries: NotificationOutboxEntry[]): void {
    this.batch.put(this.notificationOutboxFilePath, keepRecent(entries, ["delivered", "abandoned"]));
  }

  loadNotificationChannels(): NotificationChannel[] {
    return this.read<NotificationChannel[]>(
      this.notificationChannelsFilePath,
      [],
    );
  }

  saveNotificationChannels(channels: NotificationChannel[]): void {
    this.batch.put(this.notificationChannelsFilePath, channels);
    try {
      fs.chmodSync(this.notificationChannelsFilePath, 0o600);
    } catch {
      // 通知渠道可能包含 iLink token；不支持 chmod 的文件系统保留原行为。
    }
  }

  loadChannelPluginStates(): InstalledChannelPluginState[] {
    return normalizeInstalledChannelPluginStates(
      this.read<unknown>(this.channelPluginStatesFilePath, []),
    );
  }

  saveChannelPluginStates(states: InstalledChannelPluginState[]): void {
    writeSecureJsonFile(
      this.channelPluginStatesFilePath,
      normalizeInstalledChannelPluginStates(states),
    );
  }

  loadFeishuConversationMappings(): FeishuConversationMapping[] {
    return normalizeFeishuConversationMappings(
      this.read<unknown>(this.feishuConversationMappingsFilePath, []),
    );
  }

  saveFeishuConversationMappings(
    mappings: FeishuConversationMapping[],
  ): void {
    writeSecureJsonFile(
      this.feishuConversationMappingsFilePath,
      normalizeFeishuConversationMappings(mappings),
    );
  }

  loadFeishuInbox(): FeishuInboxSnapshot {
    return normalizeFeishuInboxSnapshot(
      this.read<unknown>(this.feishuInboxFilePath, {}),
    );
  }

  saveFeishuInbox(snapshot: FeishuInboxSnapshot): void {
    writeSecureJsonFile(
      this.feishuInboxFilePath,
      normalizeFeishuInboxSnapshot(snapshot),
    );
  }

  loadOrCreateFeishuApprovalSecret(): Buffer {
    const stored = this.read<unknown>(this.feishuApprovalSecretFilePath, {});
    if (
      typeof stored === "object"
      && stored !== null
      && !Array.isArray(stored)
      && (stored as Record<string, unknown>).version === 1
      && typeof (stored as Record<string, unknown>).secret === "string"
    ) {
      const secret = Buffer.from(
        (stored as Record<string, string>).secret,
        "base64",
      );
      if (secret.length === 32) return secret;
    }
    const secret = randomBytes(32);
    writeSecureJsonFile(this.feishuApprovalSecretFilePath, {
      version: 1,
      secret: secret.toString("base64"),
    });
    return secret;
  }

  loadCodexImportSyncCursors(): CodexImportSyncCursorSnapshot | undefined {
    return this.read<CodexImportSyncCursorSnapshot | undefined>(
      this.codexImportSyncCursorFilePath,
      undefined,
    );
  }

  saveCodexImportSyncCursors(snapshot: CodexImportSyncCursorSnapshot): void {
    this.batch.put(this.codexImportSyncCursorFilePath, snapshot);
  }

  loadInputRequests(): InputRequest[] {
    return this.loadDirectoryJsonFiles<InputRequest>(
      this.inputRequestsDirectoryPath,
    );
  }

  saveInputRequestsBySession(
    sessionId: string,
    requests: InputRequest[],
  ): void {
    const filePath = path.join(
      this.inputRequestsDirectoryPath,
      `${safeFileName(sessionId)}.json`,
    );
    this.batch.put(filePath, requests);
  }

  deleteInputRequestsBySession(sessionId: string): void {
    const filePath = path.join(
      this.inputRequestsDirectoryPath,
      `${safeFileName(sessionId)}.json`,
    );
    this.batch.put(filePath, undefined);
  }

  private loadDirectoryJsonFiles<T>(directoryPath: string): T[] {
    try {
      const fileNames = [...new Set([...fs.readdirSync(directoryPath), ...this.batch.names(directoryPath)])]
        .filter((fileName) => fileName.endsWith(".json"));
      return fileNames.flatMap((fileName) => {
        const filePath = path.join(directoryPath, fileName);
        const payload = this.read<T[] | T>(filePath, []);
        return Array.isArray(payload) ? payload : [payload];
      });
    } catch {
      return [];
    }
  }
}

function mergeSessionHistoryEntries(
  legacyEntries: SessionTimelineEntry[],
  segmentedEntries: SessionTimelineEntry[],
): SessionTimelineEntry[] {
  return [...legacyEntries, ...segmentedEntries].sort((left, right) => {
    const leftTime = Date.parse(left.message.timestamp);
    const rightTime = Date.parse(right.message.timestamp);
    if (!Number.isFinite(leftTime) || !Number.isFinite(rightTime)) {
      return 0;
    }
    return leftTime - rightTime;
  });
}

export function createSessionTimelineEntry(
  message: ServerMessage,
): SessionTimelineEntry {
  return { message };
}

function parseTailSessionHistory(
  buffer: Buffer,
  sessionId: string,
  hasDroppedLeadingBytes: boolean,
): SessionTimelineEntry[] {
  const lines = buffer.toString("utf-8").split("\n");
  if (hasDroppedLeadingBytes) {
    // 尾部读取可能从 JSONL 行中间开始，首行必须丢弃，避免解析半截 JSON。
    lines.shift();
  }
  return parseSessionHistoryLines(lines, sessionId);
}

function parseSessionHistoryLines(
  lines: string[],
  sessionId: string,
): SessionTimelineEntry[] {
  const entries: SessionTimelineEntry[] = [];
  for (const line of lines) {
    const normalizedLine = line.trim();
    if (normalizedLine.length === 0) {
      continue;
    }

    try {
      const entry = JSON.parse(normalizedLine) as SessionTimelineEntry;
      if (entry && entry.message && entry.message.sessionId === sessionId) {
        entries.push(entry);
      }
    } catch {
      // 单行损坏时跳过该事件，避免历史文件局部损坏拖垮网关。
    }
  }
  return entries;
}

function filterEntriesBefore(
  entries: SessionTimelineEntry[],
  beforeMs: number,
): SessionTimelineEntry[] {
  return entries.filter((entry) => {
    const timestamp = Date.parse(entry.message.timestamp);
    return Number.isFinite(timestamp) && timestamp < beforeMs;
  });
}

function filterEntriesAfter(
  entries: SessionTimelineEntry[],
  afterMs: number,
  includeBoundary = false,
): SessionTimelineEntry[] {
  return entries.filter((entry) => {
    const timestamp = Date.parse(entry.message.timestamp);
    if (!Number.isFinite(timestamp)) {
      return false;
    }
    return includeBoundary ? timestamp >= afterMs : timestamp > afterMs;
  });
}

function hasReachedTimelineCursor(
  entries: SessionTimelineEntry[],
  cursorMs: number,
  includeBoundary = false,
): boolean {
  return entries.some((entry) => {
    const timestamp = Date.parse(entry.message.timestamp);
    if (!Number.isFinite(timestamp)) {
      return false;
    }
    return includeBoundary ? timestamp < cursorMs : timestamp <= cursorMs;
  });
}

function hasEnoughRecentConversationRounds(
  entries: SessionTimelineEntry[],
  maxRounds: number,
): boolean {
  if (entries.length === 0) {
    return false;
  }

  let userInputCount = 0;
  for (const entry of entries) {
    if (entry.message.type === "session-user-input") {
      userInputCount += 1;
    }
  }

  return userInputCount >= maxRounds;
}

function shouldContinueRecentHistoryTailScan(
  entries: SessionTimelineEntry[],
  maxEntries: number,
  totalBytes: number,
): boolean {
  if (totalBytes < RECENT_HISTORY_MAX_BYTES) {
    return true;
  }
  if (entries.length < maxEntries) {
    return false;
  }
  // 常规尾读仍受 32 MiB 限制；只有最老入选时间戳组尚未读完整时，
  // 才按块继续到该组边界，避免时间戳游标永久跳过组内事件。
  return (
    trimSessionTimelineEntriesToRecentTimestampBoundary(entries, maxEntries)
      .length === entries.length
  );
}
