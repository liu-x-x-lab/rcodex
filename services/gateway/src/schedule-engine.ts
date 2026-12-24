import {
  computeNextRunAt,
  type ScheduleDefinition,
  type ScheduleRun,
  type ScheduleRunStatus,
} from "./schedule.js";
import {
  MAX_DUE_CANDIDATES,
  ScheduleStore,
} from "./schedule-store.js";

const ONCE_MISFIRE_GRACE_MS = 24 * 60 * 60 * 1_000;
const MAX_TIMER_DELAY_MS = 2_147_000_000;

export interface ScheduleRunExecutor {
  execute(runId: string): Promise<ScheduleRun>;
  recover?(runId: string): Promise<ScheduleRun>;
}

export interface ScheduleEngineOptions {
  now?: () => Date;
  setTimer?: (callback: () => void, delayMs: number) => NodeJS.Timeout;
  clearTimer?: (timer: NodeJS.Timeout) => void;
  onRunCompleted?: (run: ScheduleRun, schedule: ScheduleDefinition) => void;
}

function isTerminalFailure(status: ScheduleRunStatus): boolean {
  return status === "failed"
    || status === "cancelled"
    || status === "needs_attention";
}

export class ScheduleEngine {
  private readonly now: () => Date;
  private readonly setTimer: ScheduleEngineOptions["setTimer"];
  private readonly clearTimer: ScheduleEngineOptions["clearTimer"];
  private readonly onRunCompleted?: ScheduleEngineOptions["onRunCompleted"];
  private readonly inFlight = new Set<Promise<void>>();
  private readonly activeRunIds = new Set<string>();
  private timer?: NodeJS.Timeout;
  private started = false;
  private tickPromise?: Promise<void>;
  private lastTickAt?: string;
  private lastCandidateCount = 0;

  constructor(
    private readonly store: ScheduleStore,
    private readonly executor: ScheduleRunExecutor,
    options: ScheduleEngineOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.setTimer = options.setTimer
      ?? ((callback, delayMs) => setTimeout(callback, delayMs));
    this.clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
    this.onRunCompleted = options.onRunCompleted;
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.recoverPersistedRuns();
    this.refresh();
  }

  stop(): void {
    this.started = false;
    this.clearCurrentTimer();
  }

  refresh(): void {
    if (!this.started) {
      return;
    }
    this.clearCurrentTimer();
    const nowMs = this.now().getTime();
    let nextWakeAt: number | undefined;
    for (const schedule of this.store.listAllSchedules()) {
      if (schedule.status !== "active") {
        continue;
      }
      for (const timestamp of [schedule.nextRunAt, schedule.expiresAt]) {
        if (!timestamp) {
          continue;
        }
        const candidate = Date.parse(timestamp);
        if (!Number.isFinite(candidate)) {
          continue;
        }
        nextWakeAt = nextWakeAt === undefined
          ? candidate
          : Math.min(nextWakeAt, candidate);
      }
    }
    if (nextWakeAt === undefined) {
      return;
    }
    const delay = Math.min(
      MAX_TIMER_DELAY_MS,
      Math.max(0, nextWakeAt - nowMs),
    );
    this.timer = this.setTimer?.(() => {
      this.timer = undefined;
      if (!this.started) {
        return;
      }
      void this.tick().finally(() => this.refresh());
    }, delay);
  }

  async tick(): Promise<void> {
    if (this.tickPromise) {
      return this.tickPromise;
    }
    const current = this.tickInternal();
    this.tickPromise = current;
    try {
      await current;
    } finally {
      if (this.tickPromise === current) {
        this.tickPromise = undefined;
      }
    }
  }

  async waitForIdle(): Promise<void> {
    while (this.inFlight.size > 0) {
      await Promise.all([...this.inFlight]);
    }
  }

  getDiagnostics(): {
    started: boolean;
    inFlight: number;
    lastTickAt?: string;
    lastCandidateCount: number;
  } {
    return {
      started: this.started,
      inFlight: this.inFlight.size,
      lastTickAt: this.lastTickAt,
      lastCandidateCount: this.lastCandidateCount,
    };
  }

  dispatchRun(runId: string): boolean {
    if (this.activeRunIds.has(runId)) return false;
    const run = this.store.getRun(runId);
    if (!run || run.status !== "queued") {
      return false;
    }
    if (this.store.hasActiveRun(run.scheduleId, run.id)) {
      const now = this.now().toISOString();
      this.store.updateRun(run.id, (current) => ({
        ...current,
        status: "skipped_busy",
        errorCode: "schedule_previous_run_active",
        finishedAt: now,
        updatedAt: now,
      }));
      this.recordCompletion(run.id);
      return false;
    }
    this.startExecution(run.id);
    return true;
  }

  private async tickInternal(): Promise<void> {
    const now = this.now();
    this.expireConfiguredSchedules(now);
    const candidates = this.store.listDueCandidates(now, MAX_DUE_CANDIDATES);
    this.lastTickAt = now.toISOString();
    this.lastCandidateCount = candidates.length;
    for (const candidate of candidates) {
      this.dispatchCandidate(candidate, now);
    }
  }

  private dispatchCandidate(candidate: ScheduleDefinition, now: Date): void {
    const current = this.store.getSchedule(candidate.id);
    if (
      !current
      || current.version !== candidate.version
      || current.status !== "active"
      || current.nextRunAt !== candidate.nextRunAt
      || !current.nextRunAt
    ) {
      return;
    }

    const plannedAt = current.nextRunAt;
    if (
      current.trigger.type === "once"
      && now.getTime() - Date.parse(plannedAt) > ONCE_MISFIRE_GRACE_MS
    ) {
      this.expireSchedule(current);
      return;
    }

    const hadActiveRun = this.store.hasActiveRun(current.id);
    const run = this.store.createRun({
      scheduleId: current.id,
      plannedAt,
      now: now.toISOString(),
    });
    const nextRunAt = computeNextRunAt(current.trigger, now);
    this.store.updateSchedule(current.id, current.version, (schedule) => ({
      ...schedule,
      nextRunAt,
    }));

    if (hadActiveRun) {
      const finishedAt = now.toISOString();
      this.store.updateRun(run.id, (value) => ({
        ...value,
        status: "skipped_busy",
        errorCode: "schedule_previous_run_active",
        finishedAt,
        updatedAt: finishedAt,
      }));
      this.recordCompletion(run.id);
      return;
    }

    this.startExecution(run.id);
  }

  private startExecution(runId: string): void {
    this.activeRunIds.add(runId);
    const execution = this.executeRun(runId).finally(() => {
      this.inFlight.delete(execution);
      this.activeRunIds.delete(runId);
      if (this.started) {
        this.refresh();
      }
    });
    this.inFlight.add(execution);
  }

  private recoverPersistedRuns(): void {
    const recover = this.executor.recover?.bind(this.executor);
    const activeRuns = this.store.listActiveRuns();
    for (const run of activeRuns) {
      if (run.status === "queued") {
        this.dispatchRun(run.id);
        continue;
      }
      if (!recover) {
        continue;
      }
      if (this.activeRunIds.has(run.id)) continue;
      this.activeRunIds.add(run.id);
      const recovery = recover(run.id)
        .catch(() => {
          const now = this.now().toISOString();
          this.store.updateRun(run.id, (current) => ({ ...current, status: "needs_attention",
            errorCode: "schedule_recovery_failed", executionSnapshot: undefined, finishedAt: now, updatedAt: now }));
        })
        .then(() => this.recordCompletion(run.id))
        .finally(() => {
          this.inFlight.delete(recovery);
          this.activeRunIds.delete(run.id);
          if (this.started) {
            this.refresh();
          }
        });
      this.inFlight.add(recovery);
    }
  }

  private async executeRun(runId: string): Promise<void> {
    try {
      await this.executor.execute(runId);
    } catch (error) {
      const now = this.now().toISOString();
      const message = error instanceof Error && error.message.trim()
        ? error.message.trim()
        : "schedule_execution_failed";
      this.store.updateRun(runId, (run) => ({
        ...run,
        status: "failed",
        errorCode: message,
        finishedAt: now,
        updatedAt: now,
      }));
    }
    this.recordCompletion(runId);
  }

  private recordCompletion(runId: string): void {
    const run = this.store.getRun(runId);
    if (!run) {
      return;
    }
    const schedule = this.store.getSchedule(run.scheduleId);
    if (!schedule) {
      return;
    }
    // 用户在运行中改过配置时，旧执行结果只记历史，不覆盖新版本的失败计数或状态。
    if (run.scheduleVersion !== undefined && run.scheduleVersion !== schedule.version) {
      this.store.updateSchedule(schedule.id, schedule.version, (current) => ({ ...current,
        lastRunAt: run.finishedAt ?? run.updatedAt, lastRunStatus: run.status }));
      return;
    }
    const failed = isTerminalFailure(run.status);
    const consecutiveFailures = run.status === "succeeded"
      ? 0
      : failed
      ? schedule.consecutiveFailures + 1
      : schedule.consecutiveFailures;
    const shouldPause = failed
      && consecutiveFailures >= schedule.maxConsecutiveFailures;
    const onceCompleted = schedule.trigger.type === "once"
      && (run.status === "succeeded" || failed);
    this.store.updateSchedule(schedule.id, schedule.version, (current) => ({
      ...current,
      status: shouldPause
        ? "paused"
        : onceCompleted
        ? "expired"
        : current.status,
      consecutiveFailures,
      lastRunAt: run.finishedAt ?? run.updatedAt,
      lastRunStatus: run.status,
    }));
    try {
      this.onRunCompleted?.(run, schedule);
    } catch {
      // 不影响调度状态收敛
    }
  }

  private expireConfiguredSchedules(now: Date): void {
    for (const schedule of this.store.listAllSchedules()) {
      if (
        schedule.status === "active"
        && schedule.expiresAt
        && Date.parse(schedule.expiresAt) <= now.getTime()
      ) {
        this.expireSchedule(schedule);
      }
    }
  }

  private expireSchedule(schedule: ScheduleDefinition): void {
    const current = this.store.getSchedule(schedule.id);
    if (!current || current.status !== "active") {
      return;
    }
    this.store.updateSchedule(current.id, current.version, (value) => ({
      ...value,
      status: "expired",
      nextRunAt: undefined,
    }));
  }

  private clearCurrentTimer(): void {
    if (!this.timer) {
      return;
    }
    this.clearTimer?.(this.timer);
    this.timer = undefined;
  }
}
