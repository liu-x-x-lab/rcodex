import type {
  ContinueSessionRequest,
  StartSessionRequest,
} from "./codex-session-manager.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type {
  SessionTokenUsageSnapshot,
} from "./session-token-usage.js";
import type {
  ScheduleDefinition,
  ScheduleRun,
  ScheduleRunStatus,
} from "./schedule.js";
import { ScheduleSessionRetention } from "./schedule-session-retention.js";
import { ScheduleStore } from "./schedule-store.js";
import { finalAnswerForScheduleRun } from "./schedule-run-output.js";
import { MAX_ILINK_CONTENT_BYTES } from "./ilink-text-chunks.js";
import { remainingScheduleRuntime, scheduleRecoveryReason } from "./schedule-recovery.js";

const MAX_EXECUTION_CONCURRENCY = 2;
const RESULT_SUMMARY_MAX_CHARS = 2_000;
const RESULT_CONTENT_MAX_CHARS = 20_000;

export interface ScheduleSessionManager {
  startSession(input: StartSessionRequest): Promise<RemoteSession>;
  continueSession(input: ContinueSessionRequest): Promise<RemoteSession | undefined>;
  getSessionById(sessionId: string): RemoteSession | undefined;
  waitForSessionTerminal(sessionId: string, timeoutMs: number): Promise<RemoteSession>;
  listRecentSessionEvents(sessionId: string, maxEntries: number): SessionTimelineEntry[];
  interruptSession(sessionId: string): Promise<RemoteSession | undefined>;
  publishSessionEvent(message: ServerMessage): void;
  listSessions(): RemoteSession[];
  deleteSession(sessionId: string): boolean;
}

export interface ScheduleTokenUsageReader {
  getSession(sessionId: string): SessionTokenUsageSnapshot | undefined;
}

export interface ScheduleExternalTargetResult {
  status: "succeeded" | "failed" | "cancelled" | "skipped_busy" | "needs_attention";
  sessionId?: string;
  provider?: string;
  providerConfigId?: string;
  providerDisplayName?: string;
  model?: string;
  answer?: string;
  errorCode?: string;
}

export interface ScheduleExecutorOptions {
  saveRunOutput?: (runId: string, content: string) => void;
  now?: () => Date;
  sleep?: (delayMs: number) => Promise<void>;
  tokenUsage?: ScheduleTokenUsageReader;
  retention?: ScheduleSessionRetention;
  prepareExecution?: (schedule: ScheduleDefinition) => Promise<ScheduleDefinition>;
  /** 执行绑定小助手的定时任务。 */
  executeTaskBotSchedule?: (input: {
    botId: string;
    schedule: ScheduleDefinition;
    run: ScheduleRun;
    timeoutMs: number;
  }) => Promise<ScheduleExternalTargetResult>;
  /** 执行绑定协作群的定时任务。 */
  executeBotGroupSchedule?: (input: {
    groupId: string;
    schedule: ScheduleDefinition;
    run: ScheduleRun;
    timeoutMs: number;
  }) => Promise<ScheduleExternalTargetResult>;
}

function errorCodeOf(error: unknown): string {
  return error instanceof Error && error.message.trim()
    ? error.message.trim()
    : "schedule_execution_failed";
}

function truncate(value: string, maxChars: number): string {
  const normalized = value.trim();
  const characters = [...normalized];
  if (characters.length <= maxChars) {
    return normalized;
  }
  return `${characters.slice(0, maxChars - 1).join("")}…`;
}

function shouldUseSourceSession(schedule: ScheduleDefinition): boolean {
  return schedule.executionMode === "assistant"
    && !schedule.providerConfigId
    && schedule.deliveryMode !== "isolated"
    && Boolean(schedule.sourceSessionId?.trim());
}

function isSourceSessionFallbackError(error: unknown): boolean {
  const code = errorCodeOf(error).toLowerCase();
  return code === "session_terminal_wait_timeout"
    || code.includes("session_not_found")
    || code.includes("thread_not_found")
    || code.includes("turn_not_found")
    || code.includes("not_resumable")
    || code.includes("missing-thread")
    || code.includes("resume-failed")
    || code.includes("session_busy")
    || code.includes("active_session")
    || code.includes("turn_lock");
}

export class ScheduleExecutor {
  private readonly now: () => Date;
  private readonly tokenUsage?: ScheduleTokenUsageReader;
  private readonly retention: ScheduleSessionRetention;
  private readonly prepareExecution?: ScheduleExecutorOptions["prepareExecution"];
  private readonly saveRunOutput?: ScheduleExecutorOptions["saveRunOutput"];
  private readonly executeTaskBotSchedule?: ScheduleExecutorOptions["executeTaskBotSchedule"];
  private readonly executeBotGroupSchedule?: ScheduleExecutorOptions["executeBotGroupSchedule"];
  private activeCount = 0;
  private readonly waiters: Array<() => void> = [];
  private readonly inFlight = new Map<string, Promise<ScheduleRun>>();

  constructor(
    private readonly store: ScheduleStore,
    private readonly sessions: ScheduleSessionManager,
    options: ScheduleExecutorOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.tokenUsage = options.tokenUsage;
    this.prepareExecution = options.prepareExecution;
    this.saveRunOutput = options.saveRunOutput;
    this.executeTaskBotSchedule = options.executeTaskBotSchedule;
    this.executeBotGroupSchedule = options.executeBotGroupSchedule;
    this.retention = options.retention ?? new ScheduleSessionRetention(
      store,
      sessions,
      { now: this.now },
    );
  }

  async execute(runId: string): Promise<ScheduleRun> {
    return this.singleFlight(runId, () => this.executeOnce(runId));
  }

  async recover(runId: string): Promise<ScheduleRun> {
    return this.singleFlight(runId, () => this.recoverOnce(runId));
  }

  private singleFlight(runId: string, operation: () => Promise<ScheduleRun>): Promise<ScheduleRun> {
    const pending = this.inFlight.get(runId);
    if (pending) return pending;
    const run = this.store.getRun(runId);
    if (run && !["queued", "waiting_session", "running"].includes(run.status)) return Promise.resolve(run);
    const current = operation().finally(() => this.inFlight.delete(runId));
    this.inFlight.set(runId, current);
    return current;
  }

  private async executeOnce(runId: string): Promise<ScheduleRun> {
    const release = await this.acquire();
    try {
      return await this.executeInternal(runId);
    } finally {
      release();
    }
  }

  private async recoverOnce(runId: string): Promise<ScheduleRun> {
    const release = await this.acquire();
    try {
      const run = this.store.getRun(runId);
      if (!run) {
        throw new Error("schedule_run_not_found");
      }
      if (run.status === "queued") {
        return await this.executeInternal(runId);
      }
      const schedule = run.executionSnapshot ?? this.store.getSchedule(run.scheduleId);
      if (!schedule) {
        return this.completeRun(run, undefined, "failed", {
          sessionId: run.sessionId,
          errorCode: "schedule_not_found",
        });
      }
      if (run.status === "waiting_session") {
        if (schedule.executionMode === "heartbeat") {
          return await this.executeHeartbeat(run, schedule);
        }
        if (shouldUseSourceSession(schedule)) {
          return await this.executeAssistant(run, schedule);
        }
      }
      if (run.status !== "running") {
        return run;
      }
      if (schedule.executionMode === "taskbot" || schedule.executionMode === "botgroup") {
        // 进程重启后无法续接已中断的小助手/协作群外部调用，明确标记待处理避免重复触发副作用。
        return this.completeRun(run, schedule, "needs_attention", {
          sessionId: run.sessionId,
          errorCode: "schedule_recovery_interrupted",
        });
      }
      const session = run.sessionId ? this.sessions.getSessionById(run.sessionId) : undefined;
      const reason = scheduleRecoveryReason(run, schedule, session);
      if (reason) {
        if (remainingScheduleRuntime(run, schedule, this.now()) <= 0) throw new Error("session_terminal_wait_timeout");
        if ((run.recoveryCount ?? 0) >= 1) throw new Error("schedule_recovery_limit");
        // 先持久化恢复次数，再启动请求；再次崩溃也不能无限重复上游执行。
        this.store.updateRun(run.id, (current) => ({ ...current, recoveryCount: (current.recoveryCount ?? 0) + 1,
          recoveryReason: reason, previousSessionId: current.sessionId, recoveredAt: this.now().toISOString(),
          sessionId: undefined, executionTurnId: undefined, sessionStartedAt: undefined }));
        const prepared = this.prepareExecution ? await this.prepareExecution(schedule) : schedule;
        return await this.executeIsolated(this.store.getRun(run.id)!, prepared);
      }
      if (!session) {
        this.pauseForAttention(schedule);
        return this.completeRun(run, schedule, "needs_attention", {
          sessionId: run.sessionId,
          errorCode: "schedule_recovery_session_not_found",
        });
      }
      return await this.waitForCreatedSession(run, schedule, session.id);
    } catch (error) {
      const run = this.store.getRun(runId);
      if (!run) throw error;
      return await this.failRun(run, run.executionSnapshot ?? this.store.getSchedule(run.scheduleId), error);
    } finally {
      release();
    }
  }

  private async executeInternal(runId: string): Promise<ScheduleRun> {
    const run = this.store.getRun(runId);
    if (!run) {
      throw new Error("schedule_run_not_found");
    }
    let schedule = this.store.getSchedule(run.scheduleId);
    if (!schedule) {
      return this.completeRun(run, undefined, "failed", {
        errorCode: "schedule_not_found",
      });
    }

    const startedAt = this.now().toISOString();
    const initialSchedule = schedule;
    this.store.updateRun(run.id, (current) => ({
      ...current,
      status: "running",
      provider: "codex",
      providerConfigId: initialSchedule.providerConfigId,
      providerDisplayName: initialSchedule.providerDisplayName,
      scheduleVersion: initialSchedule.version,
      model: initialSchedule.model,
      skillName: initialSchedule.skillName,
      permissionMode: initialSchedule.permissionMode,
      startedAt,
      updatedAt: startedAt,
    }));

    try {
      if (this.prepareExecution) schedule = await this.prepareExecution(schedule);
      // 启动后固定本轮全部配置；编辑只影响下轮，恢复和通知都读取这一快照。
      const snapshot = structuredClone(schedule);
      this.store.updateRun(run.id, (current) => ({ ...current,
        providerConfigId: snapshot.providerConfigId, providerDisplayName: snapshot.providerDisplayName,
        model: snapshot.model, scheduleVersion: snapshot.version, executionSnapshot: snapshot }));
      if (schedule.executionMode === "heartbeat") {
        return await this.executeHeartbeat(run, schedule);
      }
      if (schedule.executionMode === "taskbot") {
        return await this.executeTaskBot(run, schedule);
      }
      if (schedule.executionMode === "botgroup") {
        return await this.executeBotGroup(run, schedule);
      }
      if (schedule.executionMode === "assistant") {
        return await this.executeAssistant(run, schedule);
      }
      return await this.executeIsolated(run, schedule);
    } catch (error) {
      return await this.failRun(run, schedule, error);
    }
  }

  private async failRun(run: ScheduleRun, schedule: ScheduleDefinition | undefined, error: unknown): Promise<ScheduleRun> {
    const errorCode = errorCodeOf(error);
    const sessionId = this.store.getRun(run.id)?.sessionId;
    if (errorCode === "session_terminal_wait_timeout") {
      if (sessionId) await this.sessions.interruptSession(sessionId).catch(() => undefined);
      return this.completeRun(run, schedule, "failed", { sessionId, errorCode: "schedule_runtime_timeout" });
    }
    const needsAttention = errorCode.includes("skill") || errorCode.includes("approval")
      || errorCode.includes("not_resumable") || errorCode === "schedule_recovery_limit"
      || /^schedule_(provider|model|notification|heartbeat_provider|reasoning|service_tier|target_bot|target_group)/.test(errorCode);
    if (needsAttention && schedule) this.pauseForAttention(schedule);
    return this.completeRun(run, schedule, needsAttention ? "needs_attention" : "failed", { sessionId, errorCode });
  }

  private buildStartRequest(
    schedule: ScheduleDefinition,
    run: ScheduleRun,
  ): StartSessionRequest {
    const runtimeConfig = {
      model: schedule.model,
      reasoningEffort: schedule.reasoningEffort,
      serviceTier: schedule.serviceTier,
      ...(schedule.executionMode === "development"
        ? { permissionMode: "auto" as const }
        : {}),
    };
    if (schedule.executionMode === "development") {
      return {
        sessionType: "development",
        scheduleToolsEnabled: false,
        approvalDelegationPolicy: "bot-delegated",
        workspacePath: schedule.workspacePath,
        prompt: schedule.prompt,
        title: schedule.name,
        provider: "codex",
        ...(schedule.providerConfigId ? { providerConfigId: schedule.providerConfigId } : {}),
        runtimeConfig,
        skillName: schedule.skillName,
        scheduleId: schedule.id,
        scheduleRunId: run.id,
        internalOrigin: "schedule",
      };
    }
    return {
      sessionType: "assistant",
      scheduleToolsEnabled: false,
      prompt: schedule.prompt,
      title: schedule.name,
      provider: "codex",
      ...(schedule.providerConfigId ? { providerConfigId: schedule.providerConfigId } : {}),
      runtimeConfig,
      scheduleId: schedule.id,
      scheduleRunId: run.id,
      internalOrigin: "schedule",
    };
  }

  private async executeTaskBot(
    run: ScheduleRun,
    schedule: ScheduleDefinition,
  ): Promise<ScheduleRun> {
    const botId = schedule.targetBotId?.trim();
    if (!botId) {
      this.pauseForAttention(schedule);
      return this.completeRun(run, schedule, "needs_attention", {
        errorCode: "schedule_target_bot_required",
      });
    }
    if (!this.executeTaskBotSchedule) {
      this.pauseForAttention(schedule);
      return this.completeRun(run, schedule, "needs_attention", {
        errorCode: "schedule_taskbot_executor_unavailable",
      });
    }
    const result = await this.executeTaskBotSchedule({
      botId,
      schedule,
      run: this.store.getRun(run.id) ?? run,
      timeoutMs: schedule.maxRuntimeSeconds * 1_000,
    });
    if (result.provider || result.providerConfigId || result.model || result.sessionId) {
      this.store.updateRun(run.id, (current) => ({
        ...current,
        sessionId: result.sessionId ?? current.sessionId,
        provider: result.provider ?? current.provider,
        providerConfigId: result.providerConfigId ?? current.providerConfigId,
        providerDisplayName: result.providerDisplayName ?? current.providerDisplayName,
        model: result.model ?? current.model,
        updatedAt: this.now().toISOString(),
      }));
    }
    if (result.status === "needs_attention") {
      this.pauseForAttention(schedule);
    }
    return this.completeRun(run, schedule, result.status, {
      sessionId: result.sessionId,
      errorCode: result.errorCode,
      directAnswer: result.answer,
    });
  }

  private async executeBotGroup(
    run: ScheduleRun,
    schedule: ScheduleDefinition,
  ): Promise<ScheduleRun> {
    const groupId = schedule.targetGroupId?.trim();
    if (!groupId) {
      this.pauseForAttention(schedule);
      return this.completeRun(run, schedule, "needs_attention", {
        errorCode: "schedule_target_group_required",
      });
    }
    if (!this.executeBotGroupSchedule) {
      this.pauseForAttention(schedule);
      return this.completeRun(run, schedule, "needs_attention", {
        errorCode: "schedule_botgroup_executor_unavailable",
      });
    }
    const result = await this.executeBotGroupSchedule({
      groupId,
      schedule,
      run: this.store.getRun(run.id) ?? run,
      timeoutMs: schedule.maxRuntimeSeconds * 1_000,
    });
    if (result.status === "needs_attention") {
      this.pauseForAttention(schedule);
    }
    return this.completeRun(run, schedule, result.status, {
      sessionId: result.sessionId,
      errorCode: result.errorCode,
      directAnswer: result.answer,
    });
  }

  private async executeAssistant(
    run: ScheduleRun,
    schedule: ScheduleDefinition,
  ): Promise<ScheduleRun> {
    const sourceSessionId = schedule.sourceSessionId?.trim();
    if (sourceSessionId && shouldUseSourceSession(schedule)) {
      const continuedSessionId = await this.tryContinueSourceSession(
        run,
        schedule,
        sourceSessionId,
      );
      if (continuedSessionId) {
        return await this.waitForCreatedSession(
          run,
          schedule,
          continuedSessionId,
        );
      }
    }
    return await this.executeIsolated(run, schedule);
  }

  private async executeIsolated(
    run: ScheduleRun,
    schedule: ScheduleDefinition,
  ): Promise<ScheduleRun> {
    const created = await this.sessions.startSession(
      this.buildStartRequest(schedule, run),
    );
    return await this.waitForCreatedSession(run, schedule, created.id);
  }

  private async tryContinueSourceSession(
    run: ScheduleRun,
    schedule: ScheduleDefinition,
    sourceSessionId: string,
  ): Promise<string | undefined> {
    let source = this.sessions.getSessionById(sourceSessionId);
    if (
      !source
      || source.canResume === false
      || source.status === "waiting-approval"
    ) {
      return undefined;
    }

    if (source.status === "starting" || source.status === "running") {
      this.store.updateRun(run.id, (current) => ({
        ...current,
        status: "waiting_session",
        sessionId: sourceSessionId,
        updatedAt: this.now().toISOString(),
      }));
      try {
        source = await this.sessions.waitForSessionTerminal(
          sourceSessionId,
          schedule.maxHeartbeatWaitSeconds * 1_000,
        );
      } catch (error) {
        if (isSourceSessionFallbackError(error)) {
          return undefined;
        }
        throw error;
      }
    }

    if (source.canResume === false || source.status === "waiting-approval") {
      return undefined;
    }

    try {
      const continued = await this.sessions.continueSession({
        sessionId: sourceSessionId,
        prompt: schedule.prompt,
        scheduleToolsEnabled: false,
        runtimeConfig: {
          model: schedule.model,
          reasoningEffort: schedule.reasoningEffort,
          serviceTier: schedule.serviceTier,
        },
      });
      return continued?.id;
    } catch (error) {
      if (isSourceSessionFallbackError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  private async executeHeartbeat(
    run: ScheduleRun,
    schedule: ScheduleDefinition,
  ): Promise<ScheduleRun> {
    const targetSessionId = schedule.targetSessionId;
    if (!targetSessionId) {
      this.pauseForAttention(schedule);
      return this.completeRun(run, schedule, "needs_attention", {
        errorCode: "schedule_target_session_required",
      });
    }
    let target = this.sessions.getSessionById(targetSessionId);
    if (!target) {
      this.pauseForAttention(schedule);
      return this.completeRun(run, schedule, "needs_attention", {
        errorCode: "schedule_target_session_not_found",
      });
    }
    if (target.canResume === false) {
      this.pauseForAttention(schedule);
      return this.completeRun(run, schedule, "needs_attention", {
        sessionId: target.id,
        errorCode: "schedule_target_session_not_resumable",
      });
    }
    if (target.status === "waiting-approval") {
      this.pauseForAttention(schedule);
      return this.completeRun(run, schedule, "needs_attention", {
        sessionId: target.id,
        errorCode: "schedule_session_requires_approval",
      });
    }
    if (target.status === "starting" || target.status === "running") {
      this.store.updateRun(run.id, (current) => ({
        ...current,
        status: "waiting_session",
        sessionId: targetSessionId,
        updatedAt: this.now().toISOString(),
      }));
      try {
        target = await this.sessions.waitForSessionTerminal(
          targetSessionId,
          schedule.maxHeartbeatWaitSeconds * 1_000,
        );
      } catch (error) {
        if (errorCodeOf(error) === "session_terminal_wait_timeout") {
          return this.completeRun(run, schedule, "skipped_busy", {
            sessionId: targetSessionId,
            errorCode: "schedule_target_session_busy_timeout",
          });
        }
        throw error;
      }
    }
    if (target.status === "waiting-approval") {
      this.pauseForAttention(schedule);
      return this.completeRun(run, schedule, "needs_attention", {
        sessionId: target.id,
        errorCode: "schedule_session_requires_approval",
      });
    }

    const continued = await this.sessions.continueSession({
      sessionId: targetSessionId,
      prompt: schedule.prompt,
      scheduleToolsEnabled: false,
    });
    if (!continued) {
      this.pauseForAttention(schedule);
      return this.completeRun(run, schedule, "needs_attention", {
        sessionId: targetSessionId,
        errorCode: "schedule_target_session_not_found",
      });
    }
    return await this.waitForCreatedSession(run, schedule, targetSessionId);
  }

  private async waitForCreatedSession(
    run: ScheduleRun,
    schedule: ScheduleDefinition,
    sessionId: string,
  ): Promise<ScheduleRun> {
    const existing = this.sessions.getSessionById(sessionId);
    this.store.updateRun(run.id, (current) => ({
      ...current,
      status: "running",
      sessionId,
      executionTurnId: current.executionTurnId ?? existing?.activeTurnId
        ?? (existing?.scheduleRunId === run.id ? existing.lastCompletedTurnId : undefined),
      sessionStartedAt: current.sessionStartedAt ?? this.now().toISOString(),
      updatedAt: this.now().toISOString(),
    }));
    const remaining = remainingScheduleRuntime(this.store.getRun(run.id)!, schedule, this.now());
    const terminal = existing && ["completed", "failed", "cancelled", "waiting-approval"].includes(existing.status);
    if (!terminal && remaining <= 0) throw new Error("session_terminal_wait_timeout");
    const session = terminal && remaining <= 0 ? existing : await this.sessions.waitForSessionTerminal(sessionId, remaining);
    this.store.updateRun(run.id, (current) => ({ ...current,
      assistantResult: session.assistantTurnResult?.turnId === current.executionTurnId ? session.assistantTurnResult : undefined,
      provider: session.provider ?? current.provider,
      providerConfigId: session.providerConfigId ?? current.providerConfigId,
      providerDisplayName: session.providerDisplayName ?? current.providerDisplayName,
      model: session.modelOverride ?? session.modelLabel ?? current.model }));
    if (session.status === "waiting-approval") {
      this.pauseForAttention(schedule);
      return this.completeRun(run, schedule, "needs_attention", {
        sessionId,
        errorCode: "schedule_session_requires_approval",
      });
    }
    if (session.status === "failed") {
      return this.completeRun(run, schedule, "failed", {
        sessionId,
        errorCode: "schedule_session_failed",
      });
    }
    if (session.status === "cancelled") {
      return this.completeRun(run, schedule, "cancelled", {
        sessionId,
        errorCode: "schedule_session_cancelled",
      });
    }
    return this.completeRun(run, schedule, "succeeded", { sessionId });
  }

  private completeRun(
    originalRun: ScheduleRun,
    schedule: ScheduleDefinition | undefined,
    status: ScheduleRunStatus,
    input: { sessionId?: string; errorCode?: string; directAnswer?: string },
  ): ScheduleRun {
    const now = this.now().toISOString();
    const entries = input.sessionId
      ? this.sessions.listRecentSessionEvents(input.sessionId, 200)
      : [];
    const currentRun = this.store.getRun(originalRun.id) ?? originalRun;
    const answer = input.directAnswer?.trim()
      || finalAnswerForScheduleRun({ ...currentRun, sessionId: input.sessionId ?? currentRun.sessionId }, entries);
    if (answer) {
      try { this.saveRunOutput?.(originalRun.id, answer); }
      catch { console.warn("[schedule-result] 本次结果留存失败，仍可从执行会话查看", { runId: originalRun.id }); }
    }
    const summary = truncate(
      answer ?? (status === "failed" ? currentRun.assistantResult?.error?.message : undefined) ?? this.fallbackSummary(status, input.errorCode),
      RESULT_SUMMARY_MAX_CHARS,
    );
    const content = truncate(answer ?? summary, RESULT_CONTENT_MAX_CHARS);
    const usage = input.sessionId
      ? this.tokenUsage?.getSession(input.sessionId)
      : undefined;
    const completed = this.store.updateRun(originalRun.id, (current) => ({
      ...current,
      status,
      sessionId: input.sessionId ?? current.sessionId,
      resultSummary: summary,
      resultSource: answer ? "model" : "status",
      inputTokens: usage?.lastInputTokens,
      outputTokens: usage?.lastOutputTokens,
      totalTokens: usage?.lastTokens,
      errorCode: input.errorCode,
      executionSnapshot: undefined,
      finishedAt: now,
      updatedAt: now,
    }));

    const sourceSessionId = schedule?.sourceSessionId?.trim();
    if (
      schedule
      && schedule.executionMode !== "heartbeat"
      && sourceSessionId
      && input.sessionId !== sourceSessionId
    ) {
      this.sessions.publishSessionEvent({
        type: "schedule-run-result",
        sessionId: sourceSessionId,
        timestamp: now,
        payload: {
          scheduleId: schedule.id,
          scheduleRunId: completed.id,
          scheduleName: schedule.name,
          status,
          resultSummary: summary,
          content,
          executionSessionId: input.sessionId,
          errorCode: input.errorCode,
        },
      });
    }

    if (
      schedule
      && schedule.notificationChannelIds.length > 0
      && (status === "succeeded" || schedule.notifyOnFailure)
    ) {
      for (const channelId of schedule.notificationChannelIds) {
        const title = status === "succeeded" ? `${schedule.name}：执行成功` : `${schedule.name}：需要处理`;
        const fullContent = answer ?? summary;
        const channelType = this.store.getChannel(channelId)?.type;
        const isIlink = channelType === "ilink";
        const isFeishu = channelType === "feishu";
        const tooLong = isIlink && Buffer.byteLength(`${title}\n\n${fullContent}`, "utf8") > MAX_ILINK_CONTENT_BYTES;
        this.store.enqueueNotification({
          scheduleRunId: completed.id,
          scheduleId: schedule.id,
          channelId,
          title,
          summary: truncate(summary, schedule.notificationSummaryMaxChars),
          // 微信与飞书均透传完整正文：微信按保守分片发送且超总预算明确失败，飞书在 24 KiB 内单条直发。
          content: (isIlink && !tooLong) || isFeishu ? fullContent : undefined,
          preparationErrorCode: tooLong ? "ilink_message_too_long" : undefined,
          sessionId: sourceSessionId || completed.sessionId,
          now,
        });
      }
    }
    if (input.sessionId) {
      const executionSession = this.sessions.getSessionById(input.sessionId);
      if (executionSession?.scheduleRunId === completed.id) {
        try {
          this.retention.cleanup({ protectedSessionIds: [input.sessionId] });
        } catch (error) {
          console.warn(
            `[gateway] 定时任务执行会话保留策略失败: runId=${completed.id} error=${error instanceof Error ? error.message : "unknown"}`,
          );
        }
      }
    }
    return completed;
  }

  private pauseForAttention(schedule: ScheduleDefinition): void {
    const current = this.store.getSchedule(schedule.id);
    if (!current || current.status !== "active" || current.version !== schedule.version) {
      return;
    }
    this.store.updateSchedule(current.id, current.version, (value) => ({
      ...value,
      status: "paused",
    }));
  }

  private fallbackSummary(
    status: ScheduleRunStatus,
    errorCode?: string,
  ): string {
    if (status === "succeeded") {
      return "任务已完成。";
    }
    if (status === "skipped_busy") {
      return "目标会话持续忙碌，本次执行已跳过。";
    }
    if (status === "needs_attention") {
      return `任务需要用户处理${errorCode ? `：${errorCode}` : ""}`;
    }
    return `任务执行失败${errorCode ? `：${errorCode}` : ""}`;
  }

  private async acquire(): Promise<() => void> {
    if (this.activeCount >= MAX_EXECUTION_CONCURRENCY) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.activeCount += 1;
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.activeCount -= 1;
      this.waiters.shift()?.();
    };
  }
}
