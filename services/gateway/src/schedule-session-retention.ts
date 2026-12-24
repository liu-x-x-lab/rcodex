import type { RemoteSession } from "./session.js";
import type { ScheduleRun } from "./schedule.js";
import { ScheduleStore } from "./schedule-store.js";

const MAX_RETENTION_SCAN = 2_000;
const MAX_SESSIONS_PER_SCHEDULE = 10;
const MAX_SCHEDULE_SESSIONS = 500;
const MAX_SESSION_AGE_MS = 30 * 24 * 60 * 60 * 1_000;
const MAX_DELETIONS_PER_RUN = 20;

const TERMINAL_SESSION_STATUSES = new Set<RemoteSession["status"]>([
  "completed",
  "failed",
  "cancelled",
]);

export interface ScheduleSessionRetentionManager {
  listSessions(): RemoteSession[];
  deleteSession(sessionId: string): boolean;
}

export interface ScheduleSessionRetentionResult {
  scannedRunCount: number;
  scannedSessionCount: number;
  eligibleCount: number;
  selectedCount: number;
  deletedCount: number;
}

function isTerminalRun(run: ScheduleRun): boolean {
  return run.status !== "queued"
    && run.status !== "waiting_session"
    && run.status !== "running";
}

function retentionTimestamp(session: RemoteSession): number {
  for (const value of [
    session.finishedAt,
    session.lastUpdatedAt,
    session.hiddenAt,
    session.createdAt,
  ]) {
    const parsed = Date.parse(value ?? "");
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function newestFirst(left: RemoteSession, right: RemoteSession): number {
  return retentionTimestamp(right) - retentionTimestamp(left)
    || right.id.localeCompare(left.id);
}

function oldestFirst(left: RemoteSession, right: RemoteSession): number {
  return retentionTimestamp(left) - retentionTimestamp(right)
    || left.id.localeCompare(right.id);
}

export class ScheduleSessionRetention {
  private readonly now: () => Date;

  constructor(
    private readonly store: ScheduleStore,
    private readonly sessions: ScheduleSessionRetentionManager,
    options: { now?: () => Date } = {},
  ) {
    this.now = options.now ?? (() => new Date());
  }

  cleanup(
    input: { protectedSessionIds?: Iterable<string> } = {},
  ): ScheduleSessionRetentionResult {
    const protectedSessionIds = new Set(input.protectedSessionIds ?? []);
    const runs = this.store.toSnapshot().runs.slice(-MAX_RETENTION_SCAN);
    const runById = new Map(runs.map((run) => [run.id, run]));
    const scannedSessions = this.sessions.listSessions().slice(-MAX_RETENTION_SCAN);
    const eligible = scannedSessions.filter((session) => {
      // 兼容存量仅写 hiddenAt 的定时任务会话与新引入 internalOrigin: "schedule" 的定时任务会话。
      const isIsolatedScheduleSession = Boolean(session.hiddenAt) || session.internalOrigin === "schedule";
      if (
        !isIsolatedScheduleSession
        || !session.scheduleId
        || !session.scheduleRunId
        || !TERMINAL_SESSION_STATUSES.has(session.status)
      ) {
        return false;
      }
      const run = runById.get(session.scheduleRunId);
      return Boolean(
        run
        && isTerminalRun(run)
        && run.scheduleId === session.scheduleId
        && run.sessionId === session.id,
      );
    });

    const selectedIds = new Set<string>();
    const cutoff = this.now().getTime() - MAX_SESSION_AGE_MS;
    for (const session of eligible) {
      if (retentionTimestamp(session) < cutoff) {
        selectedIds.add(session.id);
      }
    }

    const bySchedule = new Map<string, RemoteSession[]>();
    for (const session of eligible) {
      const group = bySchedule.get(session.scheduleId!) ?? [];
      group.push(session);
      bySchedule.set(session.scheduleId!, group);
    }
    for (const group of bySchedule.values()) {
      group.sort(newestFirst)
        .slice(MAX_SESSIONS_PER_SCHEDULE)
        .forEach((session) => selectedIds.add(session.id));
    }

    [...eligible]
      .sort(newestFirst)
      .slice(MAX_SCHEDULE_SESSIONS)
      .forEach((session) => selectedIds.add(session.id));

    const selected = eligible
      .filter((session) => (
        selectedIds.has(session.id) && !protectedSessionIds.has(session.id)
      ))
      .sort(oldestFirst)
      .slice(0, MAX_DELETIONS_PER_RUN);

    let deletedCount = 0;
    for (const session of selected) {
      try {
        if (this.sessions.deleteSession(session.id)) deletedCount += 1;
      } catch (error) {
        console.warn(
          `[gateway] 定时任务执行会话清理失败: sessionId=${session.id} error=${error instanceof Error ? error.message : "unknown"}`,
        );
      }
    }

    return {
      scannedRunCount: runs.length,
      scannedSessionCount: scannedSessions.length,
      eligibleCount: eligible.length,
      selectedCount: selected.length,
      deletedCount,
    };
  }
}
