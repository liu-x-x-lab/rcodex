import { randomUUID } from "node:crypto";
import type {
  NotificationChannel,
  NotificationOutboxEntry,
  NotificationOutboxStatus,
} from "./notification.js";
import type {
  ScheduleDefinition,
  ScheduleDraft,
  ScheduleRun,
  ScheduleRunStatus,
} from "./schedule.js";
import { isScheduleDue } from "./schedule.js";

export const MAX_ACTIVE_SCHEDULES = 500;
/** 单个小助手或协作群允许同时处于 active 状态的定时任务上限，避免无人值守失控堆积。 */
export const MAX_ACTIVE_SCHEDULES_PER_TARGET = 20;
export const MAX_RUN_ENTRIES = 2_000;
export const MAX_OUTBOX_ENTRIES = 5_000;
export const MAX_OUTBOX_CONTENT_BYTES = 8 * 1024 * 1024;
export const MAX_DRAFT_ENTRIES = 1_000;
export const MAX_NOTIFICATION_CHANNELS = 50;
export const MAX_SCHEDULE_PAGE_SIZE = 100;
export const MAX_DUE_CANDIDATES = 100;

export interface ScheduleStoreSnapshot {
  schedules: ScheduleDefinition[];
  drafts: ScheduleDraft[];
  runs: ScheduleRun[];
  outbox: NotificationOutboxEntry[];
  channels: NotificationChannel[];
}

export interface ScheduleStoreChangeHandlers {
  onSchedulesChange?: (schedules: ScheduleDefinition[]) => void;
  onDraftsChange?: (drafts: ScheduleDraft[]) => void;
  onRunsChange?: (runs: ScheduleRun[]) => void;
  onOutboxChange?: (entries: NotificationOutboxEntry[]) => void;
  onChannelsChange?: (channels: NotificationChannel[]) => void;
}

export interface ScheduleListQuery {
  status?: ScheduleDefinition["status"];
  executionMode?: ScheduleDefinition["executionMode"];
  targetBotId?: string;
  targetGroupId?: string;
  search?: string;
  offset?: number;
  limit?: number;
}

export interface TargetScheduleSummary {
  totalCount: number;
  activeCount: number;
  runningCount: number;
  nextRunAt?: string;
}

export interface ScheduleRunListQuery {
  scheduleId?: string;
  status?: ScheduleRunStatus;
  offset?: number;
  limit?: number;
}

export interface NotificationOutboxListQuery {
  scheduleRunId?: string;
  channelId?: string;
  status?: NotificationOutboxStatus;
  offset?: number;
  limit?: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
}

function boundedOffset(value: number | undefined): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value ?? 0)) : 0;
}

function boundedLimit(value: number | undefined): number {
  if (!Number.isFinite(value)) {
    return 50;
  }
  return Math.max(1, Math.min(MAX_SCHEDULE_PAGE_SIZE, Math.floor(value ?? 50)));
}

function page<T>(items: T[], offsetValue?: number, limitValue?: number): Page<T> {
  const offset = boundedOffset(offsetValue);
  const limit = boundedLimit(limitValue);
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
    offset,
    limit,
  };
}

function runKey(scheduleId: string, plannedAt: string): string {
  return `${scheduleId}\u0000${plannedAt}`;
}

function outboxKey(scheduleRunId: string, channelId: string): string {
  return `${scheduleRunId}\u0000${channelId}`;
}

function sortIsoDesc<T>(
  items: T[],
  timestamp: (item: T) => string,
): T[] {
  return [...items].sort((left, right) =>
    timestamp(right).localeCompare(timestamp(left))
  );
}

export class ScheduleStore {
  private readonly schedules = new Map<string, ScheduleDefinition>();
  private readonly drafts = new Map<string, ScheduleDraft>();
  private readonly runs = new Map<string, ScheduleRun>();
  private readonly runIdsByKey = new Map<string, string>();
  private readonly outbox = new Map<string, NotificationOutboxEntry>();
  private outboxContentBytes = 0;
  private readonly outboxIdsByKey = new Map<string, string>();
  private readonly channels = new Map<string, NotificationChannel>();

  constructor(
    seed: Partial<ScheduleStoreSnapshot> = {},
    private readonly handlers: ScheduleStoreChangeHandlers = {},
  ) {
    for (const schedule of seed.schedules ?? []) {
      this.schedules.set(schedule.id, schedule);
    }
    for (const draft of (seed.drafts ?? []).slice(-MAX_DRAFT_ENTRIES)) {
      this.drafts.set(draft.id, draft);
    }
    for (const run of (seed.runs ?? []).slice(-MAX_RUN_ENTRIES)) {
      this.runs.set(run.id, run);
      this.runIdsByKey.set(runKey(run.scheduleId, run.plannedAt), run.id);
    }
    for (const entry of (seed.outbox ?? []).slice(-MAX_OUTBOX_ENTRIES)) {
      // 进程退出留下的 sending 必须恢复，否则已发前几段的通知永远卡在队列中。
      const restored = this.fitOutboxContent(entry.status === "sending" ? { ...entry, status: "queued" } : entry);
      this.outbox.set(entry.id, restored);
      this.outboxContentBytes += Buffer.byteLength(restored.content ?? "");
      this.outboxIdsByKey.set(
        outboxKey(entry.scheduleRunId, entry.channelId),
        entry.id,
      );
    }
    for (const channel of (seed.channels ?? []).slice(-MAX_NOTIFICATION_CHANNELS)) {
      this.channels.set(channel.id, channel);
    }
  }

  toSnapshot(): ScheduleStoreSnapshot {
    return {
      schedules: this.listAllSchedules(),
      drafts: [...this.drafts.values()].slice(-MAX_DRAFT_ENTRIES),
      runs: [...this.runs.values()].slice(-MAX_RUN_ENTRIES),
      outbox: [...this.outbox.values()].slice(-MAX_OUTBOX_ENTRIES),
      channels: [...this.channels.values()].slice(-MAX_NOTIFICATION_CHANNELS),
    };
  }

  listAllSchedules(): ScheduleDefinition[] {
    return [...this.schedules.values()];
  }

  listSchedules(query: ScheduleListQuery = {}): Page<ScheduleDefinition> {
    const search = query.search?.trim().toLocaleLowerCase();
    const targetBotId = query.targetBotId?.trim();
    const targetGroupId = query.targetGroupId?.trim();
    const filtered = this.listAllSchedules()
      .filter((schedule) => !query.status || schedule.status === query.status)
      .filter((schedule) =>
        !query.executionMode || schedule.executionMode === query.executionMode
      )
      .filter((schedule) => !targetBotId || schedule.targetBotId === targetBotId)
      .filter((schedule) => !targetGroupId || schedule.targetGroupId === targetGroupId)
      .filter((schedule) => {
        if (!search) {
          return true;
        }
        return schedule.name.toLocaleLowerCase().includes(search)
          || schedule.description.toLocaleLowerCase().includes(search)
          || (schedule.targetBotName?.toLocaleLowerCase().includes(search) ?? false)
          || (schedule.targetGroupName?.toLocaleLowerCase().includes(search) ?? false);
      })
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    return page(filtered, query.offset, query.limit);
  }

  getSchedule(scheduleId: string): ScheduleDefinition | undefined {
    return this.schedules.get(scheduleId);
  }

  createSchedule(schedule: ScheduleDefinition): ScheduleDefinition {
    if (this.schedules.has(schedule.id)) {
      throw new Error("schedule_already_exists");
    }
    if (
      schedule.status === "active"
      && this.activeScheduleCount() >= MAX_ACTIVE_SCHEDULES
    ) {
      throw new Error("schedule_active_limit_exceeded");
    }
    if (schedule.status === "active") {
      this.assertTargetActiveQuota(schedule);
    }
    this.schedules.set(schedule.id, schedule);
    this.notifySchedules();
    return schedule;
  }

  updateSchedule(
    scheduleId: string,
    expectedVersion: number,
    updater: (schedule: ScheduleDefinition) => ScheduleDefinition,
  ): ScheduleDefinition {
    const current = this.schedules.get(scheduleId);
    if (!current) {
      throw new Error("schedule_not_found");
    }
    if (current.version !== expectedVersion) {
      throw new Error("schedule_version_conflict");
    }
    const candidate = updater(current);
    if (candidate.id !== current.id) {
      throw new Error("schedule_id_immutable");
    }
    if (
      current.status !== "active"
      && candidate.status === "active"
      && this.activeScheduleCount() >= MAX_ACTIVE_SCHEDULES
    ) {
      throw new Error("schedule_active_limit_exceeded");
    }
    if (candidate.status === "active") {
      this.assertTargetActiveQuota(candidate, current.id);
    }
    const updated = {
      ...candidate,
      id: current.id,
      version: current.version + 1,
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.schedules.set(scheduleId, updated);
    this.notifySchedules();
    return updated;
  }

  deleteSchedule(scheduleId: string, expectedVersion: number): ScheduleDefinition {
    const current = this.schedules.get(scheduleId);
    if (!current) {
      throw new Error("schedule_not_found");
    }
    if (current.version !== expectedVersion) {
      throw new Error("schedule_version_conflict");
    }
    this.schedules.delete(scheduleId);
    this.notifySchedules();
    let outboxChanged = false;
    for (const [entryId, entry] of this.outbox) {
      if (
        entry.scheduleId === scheduleId
        && entry.status !== "delivered"
        && entry.status !== "abandoned"
      ) {
        this.outbox.delete(entryId);
        this.outboxIdsByKey.delete(
          outboxKey(entry.scheduleRunId, entry.channelId),
        );
        outboxChanged = true;
      }
    }
    if (outboxChanged) {
      this.notifyOutbox();
    }
    return current;
  }

  listDueCandidates(now: Date, limit = MAX_DUE_CANDIDATES): ScheduleDefinition[] {
    return this.listAllSchedules()
      .filter((schedule) => isScheduleDue(schedule, now))
      .sort((left, right) =>
        (left.nextRunAt ?? "").localeCompare(right.nextRunAt ?? "")
      )
      .slice(0, Math.min(MAX_DUE_CANDIDATES, Math.max(1, limit)));
  }

  saveDraft(draft: ScheduleDraft): ScheduleDraft {
    this.drafts.delete(draft.id);
    this.drafts.set(draft.id, draft);
    this.trimMap(this.drafts, MAX_DRAFT_ENTRIES);
    this.handlers.onDraftsChange?.([...this.drafts.values()]);
    return draft;
  }

  getDraft(draftId: string): ScheduleDraft | undefined {
    return this.drafts.get(draftId);
  }

  listDraftsBySourceSession(
    sourceSessionId: string,
    limit = MAX_DRAFT_ENTRIES,
  ): ScheduleDraft[] {
    const boundedLimit = Math.max(
      1,
      Math.min(MAX_DRAFT_ENTRIES, Math.floor(limit)),
    );
    return sortIsoDesc(
      [...this.drafts.values()].filter(
        (draft) => draft.sourceSessionId === sourceSessionId,
      ),
      (draft) => draft.createdAt,
    ).slice(0, boundedLimit);
  }

  updateDraft(
    draftId: string,
    updater: (draft: ScheduleDraft) => ScheduleDraft,
  ): ScheduleDraft {
    const current = this.drafts.get(draftId);
    if (!current) {
      throw new Error("schedule_draft_not_found");
    }
    const updated = updater(current);
    if (updated.id !== current.id) {
      throw new Error("schedule_draft_id_immutable");
    }
    this.drafts.set(draftId, updated);
    this.handlers.onDraftsChange?.([...this.drafts.values()]);
    return updated;
  }

  deleteDraft(draftId: string): boolean {
    const deleted = this.drafts.delete(draftId);
    if (deleted) {
      this.handlers.onDraftsChange?.([...this.drafts.values()]);
    }
    return deleted;
  }

  createRun(input: {
    scheduleId: string;
    plannedAt: string;
    now?: string;
  }): ScheduleRun {
    const key = runKey(input.scheduleId, input.plannedAt);
    const existingId = this.runIdsByKey.get(key);
    const existing = existingId ? this.runs.get(existingId) : undefined;
    if (existing) {
      return existing;
    }
    const now = input.now ?? new Date().toISOString();
    const created: ScheduleRun = {
      id: randomUUID(),
      scheduleId: input.scheduleId,
      plannedAt: input.plannedAt,
      status: "queued",
      createdAt: now,
      updatedAt: now,
    };
    this.runs.set(created.id, created);
    this.runIdsByKey.set(key, created.id);
    this.trimRuns();
    this.notifyRuns();
    return created;
  }

  updateRun(
    runId: string,
    updater: (run: ScheduleRun) => ScheduleRun,
  ): ScheduleRun {
    const current = this.runs.get(runId);
    if (!current) {
      throw new Error("schedule_run_not_found");
    }
    const updated = updater(current);
    if (
      updated.id !== current.id
      || updated.scheduleId !== current.scheduleId
      || updated.plannedAt !== current.plannedAt
    ) {
      throw new Error("schedule_run_identity_immutable");
    }
    this.runs.set(runId, updated);
    this.notifyRuns();
    return updated;
  }

  getRun(runId: string): ScheduleRun | undefined {
    return this.runs.get(runId);
  }

  listActiveRuns(): ScheduleRun[] {
    // 启动恢复不能受历史首页限制；只扫描有界存储中的活动记录，不复制配置/正文。
    return [...this.runs.values()].filter((run) => ["queued", "waiting_session", "running"].includes(run.status))
      .sort((a, b) => a.plannedAt.localeCompare(b.plannedAt));
  }

  listRuns(query: ScheduleRunListQuery = {}): Page<ScheduleRun> {
    const filtered = sortIsoDesc(
      [...this.runs.values()]
        .filter((run) => !query.scheduleId || run.scheduleId === query.scheduleId)
        .filter((run) => !query.status || run.status === query.status),
      (run) => run.plannedAt,
    );
    return page(filtered, query.offset, query.limit);
  }

  hasActiveRun(scheduleId: string, excludeRunId?: string): boolean {
    return [...this.runs.values()].some((run) =>
      run.scheduleId === scheduleId
      && run.id !== excludeRunId
      && (run.status === "queued"
        || run.status === "waiting_session"
        || run.status === "running")
    );
  }

  /** 返回指定定时任务当前正在运行或排队中的最新一次执行记录（无则返回 undefined）。 */
  getActiveRunBySchedule(scheduleId: string): ScheduleRun | undefined {
    let latest: ScheduleRun | undefined;
    for (const run of this.runs.values()) {
      if (
        run.scheduleId === scheduleId
        && (run.status === "queued"
          || run.status === "waiting_session"
          || run.status === "running")
      ) {
        if (!latest || run.plannedAt.localeCompare(latest.plannedAt) > 0) {
          latest = run;
        }
      }
    }
    return latest;
  }

  /** O(N) 有界聚合某个小助手或协作群名下的调度状态摘要，供列表角标与头部状态条直接展示。 */
  summarizeTargetSchedules(target: {
    botId?: string;
    groupId?: string;
  }): TargetScheduleSummary {
    const botId = target.botId?.trim();
    const groupId = target.groupId?.trim();
    if (!botId && !groupId) {
      return { totalCount: 0, activeCount: 0, runningCount: 0 };
    }
    const activeRunScheduleIds = new Set<string>();
    for (const run of this.runs.values()) {
      if (run.status === "queued" || run.status === "waiting_session" || run.status === "running") {
        activeRunScheduleIds.add(run.scheduleId);
      }
    }
    let totalCount = 0;
    let activeCount = 0;
    let runningCount = 0;
    let nextRunAt: string | undefined;
    for (const schedule of this.schedules.values()) {
      const matched = botId
        ? schedule.executionMode === "taskbot" && schedule.targetBotId === botId
        : schedule.executionMode === "botgroup" && schedule.targetGroupId === groupId;
      if (!matched) continue;
      totalCount += 1;
      if (schedule.status === "active") {
        activeCount += 1;
        if (schedule.nextRunAt && (!nextRunAt || schedule.nextRunAt.localeCompare(nextRunAt) < 0)) {
          nextRunAt = schedule.nextRunAt;
        }
      }
      if (activeRunScheduleIds.has(schedule.id)) {
        runningCount += 1;
      }
    }
    return { totalCount, activeCount, runningCount, ...(nextRunAt ? { nextRunAt } : {}) };
  }

  enqueueNotification(input: {
    scheduleRunId: string;
    scheduleId: string;
    channelId: string;
    title: string;
    summary: string;
    content?: string;
    preparationErrorCode?: string;
    sessionId?: string;
    now?: string;
  }): NotificationOutboxEntry {
    const key = outboxKey(input.scheduleRunId, input.channelId);
    const existingId = this.outboxIdsByKey.get(key);
    const existing = existingId ? this.outbox.get(existingId) : undefined;
    if (existing) {
      return existing;
    }
    const now = input.now ?? new Date().toISOString();
    const entry: NotificationOutboxEntry = this.fitOutboxContent({
      id: randomUUID(),
      scheduleRunId: input.scheduleRunId,
      scheduleId: input.scheduleId,
      channelId: input.channelId,
      status: "queued",
      title: input.title,
      summary: input.summary,
      content: input.content,
      preparationErrorCode: input.preparationErrorCode,
      sessionId: input.sessionId,
      attemptCount: 0,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    });
    this.outbox.set(entry.id, entry);
    this.outboxContentBytes += Buffer.byteLength(entry.content ?? "");
    this.outboxIdsByKey.set(key, entry.id);
    this.trimOutbox();
    this.notifyOutbox();
    return entry;
  }

  updateOutbox(
    entryId: string,
    updater: (entry: NotificationOutboxEntry) => NotificationOutboxEntry,
  ): NotificationOutboxEntry {
    const current = this.outbox.get(entryId);
    if (!current) {
      throw new Error("notification_outbox_entry_not_found");
    }
    const candidate = updater(current);
    const updated = this.fitOutboxContent(candidate, Buffer.byteLength(current.content ?? ""));
    if (
      updated.id !== current.id
      || updated.scheduleRunId !== current.scheduleRunId
      || updated.channelId !== current.channelId
    ) {
      throw new Error("notification_outbox_identity_immutable");
    }
    this.outbox.set(entryId, updated);
    this.outboxContentBytes += Buffer.byteLength(updated.content ?? "") - Buffer.byteLength(current.content ?? "");
    this.notifyOutbox();
    return updated;
  }

  getOutboxEntry(entryId: string): NotificationOutboxEntry | undefined {
    return this.outbox.get(entryId);
  }

  listOutbox(
    query: NotificationOutboxListQuery = {},
  ): Page<NotificationOutboxEntry> {
    const filtered = sortIsoDesc(
      [...this.outbox.values()]
        .filter((entry) => !query.scheduleRunId || entry.scheduleRunId === query.scheduleRunId)
        .filter((entry) => !query.channelId || entry.channelId === query.channelId)
        .filter((entry) => !query.status || entry.status === query.status),
      (entry) => entry.createdAt,
    );
    return page(filtered, query.offset, query.limit);
  }

  listDueOutbox(now: Date, limit = 100): NotificationOutboxEntry[] {
    return [...this.outbox.values()]
      .filter((entry) =>
        (entry.status === "queued" || entry.status === "failed")
        && Date.parse(entry.nextAttemptAt) <= now.getTime()
      )
      .sort((left, right) => left.nextAttemptAt.localeCompare(right.nextAttemptAt))
      .slice(0, Math.min(100, Math.max(1, limit)));
  }

  saveChannel(channel: NotificationChannel): NotificationChannel {
    if (
      !this.channels.has(channel.id)
      && this.channels.size >= MAX_NOTIFICATION_CHANNELS
    ) {
      throw new Error("notification_channel_limit_exceeded");
    }
    this.channels.delete(channel.id);
    this.channels.set(channel.id, channel);
    this.handlers.onChannelsChange?.([...this.channels.values()]);
    return channel;
  }

  getChannel(channelId: string): NotificationChannel | undefined {
    return this.channels.get(channelId);
  }

  listChannels(): NotificationChannel[] {
    return [...this.channels.values()];
  }

  deleteChannel(channelId: string): boolean {
    const deleted = this.channels.delete(channelId);
    if (deleted) {
      this.handlers.onChannelsChange?.([...this.channels.values()]);
    }
    return deleted;
  }

  private activeScheduleCount(): number {
    let count = 0;
    for (const schedule of this.schedules.values()) {
      if (schedule.status === "active") {
        count += 1;
      }
    }
    return count;
  }

  private assertTargetActiveQuota(
    schedule: Pick<ScheduleDefinition, "executionMode" | "targetBotId" | "targetGroupId">,
    excludeScheduleId?: string,
  ): void {
    if (schedule.executionMode === "taskbot" && schedule.targetBotId) {
      let count = 0;
      for (const existing of this.schedules.values()) {
        if (
          existing.id !== excludeScheduleId
          && existing.status === "active"
          && existing.executionMode === "taskbot"
          && existing.targetBotId === schedule.targetBotId
        ) {
          count += 1;
        }
      }
      if (count >= MAX_ACTIVE_SCHEDULES_PER_TARGET) {
        throw new Error("schedule_target_active_limit_exceeded");
      }
    }
    if (schedule.executionMode === "botgroup" && schedule.targetGroupId) {
      let count = 0;
      for (const existing of this.schedules.values()) {
        if (
          existing.id !== excludeScheduleId
          && existing.status === "active"
          && existing.executionMode === "botgroup"
          && existing.targetGroupId === schedule.targetGroupId
        ) {
          count += 1;
        }
      }
      if (count >= MAX_ACTIVE_SCHEDULES_PER_TARGET) {
        throw new Error("schedule_target_active_limit_exceeded");
      }
    }
  }

  private trimRuns(): void {
    while (this.runs.size > MAX_RUN_ENTRIES) {
      const oldestId = this.runs.keys().next().value as string | undefined;
      if (!oldestId) {
        break;
      }
      const oldest = this.runs.get(oldestId);
      this.runs.delete(oldestId);
      if (oldest) {
        this.runIdsByKey.delete(runKey(oldest.scheduleId, oldest.plannedAt));
      }
    }
  }

  private trimOutbox(): void {
    while (this.outbox.size > MAX_OUTBOX_ENTRIES) {
      const oldestId = this.outbox.keys().next().value as string | undefined;
      if (!oldestId) {
        break;
      }
      const oldest = this.outbox.get(oldestId);
      this.outbox.delete(oldestId);
      if (oldest) {
        this.outboxContentBytes -= Buffer.byteLength(oldest.content ?? "");
        this.outboxIdsByKey.delete(
          outboxKey(oldest.scheduleRunId, oldest.channelId),
        );
      }
    }
  }

  private fitOutboxContent(entry: NotificationOutboxEntry, previousBytes = 0): NotificationOutboxEntry {
    if (entry.status === "delivered" || entry.status === "abandoned") return { ...entry, content: undefined, deliveryProgress: undefined };
    const bytes = Buffer.byteLength(entry.content ?? "");
    if (bytes > 64 * 1024 || this.outboxContentBytes - previousBytes + bytes > MAX_OUTBOX_CONTENT_BYTES) {
      // 全文持久化有总预算，避免 5000 条积压时每段进度写盘放大为数百 MB。
      return { ...entry, content: undefined, preparationErrorCode: "notification_content_capacity_exceeded" };
    }
    return entry;
  }

  private trimMap<T>(map: Map<string, T>, maxSize: number): void {
    while (map.size > maxSize) {
      const oldestId = map.keys().next().value as string | undefined;
      if (!oldestId) {
        break;
      }
      map.delete(oldestId);
    }
  }

  private notifySchedules(): void {
    this.handlers.onSchedulesChange?.(this.listAllSchedules());
  }

  private notifyRuns(): void {
    this.handlers.onRunsChange?.([...this.runs.values()]);
  }

  private notifyOutbox(): void {
    this.handlers.onOutboxChange?.([...this.outbox.values()]);
  }
}
