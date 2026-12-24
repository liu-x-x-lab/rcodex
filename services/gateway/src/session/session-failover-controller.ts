import {
  buildFailoverContextSummary,
  extractCurrentTurnTimelineEntries,
  formatAccountFailoverEventPayload,
  classifyTurnSideEffects,
  buildInTurnCheckpointSummary,
  MAX_FAILOVER_RETRIES_PER_TURN,
  type AccountFailoverCoordinator,
  type AccountFailoverEventPayload,
} from "../account-failover-coordinator.js";
import {
  extractCodexFailureSignalFromEvents,
  parseAntigravityQuotaWait,
  parseCodexQuotaWait,
  type AccountFailoverRuntime,
} from "../account-quota-wait-parser.js";
import type { AntigravityQuotaSnapshot } from "../antigravity-runtime-installer.js";
import type { GatewayCodexRateLimit } from "../codex-account-service.js";
import type { CodexThreadOptions } from "../codex-app-server-client.js";
import {
  gatewayMemoryReference,
  memoryTurnContext,
  prepareGatewayMemory,
} from "../gateway-memory-runtime.js";
import { resolveRcodexScheduleSkill } from "../schedule-skill-policy.js";
import { sessionTypeOf, type RemoteSession } from "../session.js";
import type { SessionTimelineEntry } from "../session-history.js";
import { isBrowserToolEligibleSession } from "../computer-use/browser-tool-policy.js";
import type { SessionManagerContext } from "./session-manager-context.js";
import {
  codexProviderName,
  getProviderSessionId,
  nowIso,
} from "./session-runtime-config.js";

export interface SessionAccountFailoverBridge {
  coordinator: AccountFailoverCoordinator;
  getCodexRateLimits?: (providerId: string, accountId: string) => readonly GatewayCodexRateLimit[] | undefined;
  getAntigravityCachedQuota?: (accountId: string) => AntigravityQuotaSnapshot | undefined;
  resolveActiveCodexAccountId?: (providerId?: string) => string | undefined;
  resolveActiveAntigravityAccountId?: () => string | undefined;
}

const MAX_TRACKED_FAILOVER_SESSIONS = 2_000;

/**
 * 普通会话自动切号与原地重试控制器（仅作用于无 `internalOrigin` 的常规用户会话；
 * TaskBot 与 BotGroup 由各自服务层承载上下文重建与群提示）：
 * - 只读直接重试，本地写入携带断点续接，外部高危操作等待确认；
 * - 单轮切号上限 6 次，并发由 coordinator 单飞锁串行化；
 * - 续聊撞限走新号新建线程 + 最近对话摘要衔接，不重复写入 user-input 事件。
 */
export class SessionFailoverController {
  private readonly retriesBySessionId = new Map<string, number>();
  private readonly pendingSessions = new Set<string>();

  constructor(private readonly ctx: SessionManagerContext) {}

  resetTurnRetries(sessionId: string): void {
    this.retriesBySessionId.delete(sessionId);
  }

  deleteSession(sessionId: string): void {
    this.retriesBySessionId.delete(sessionId);
    this.pendingSessions.delete(sessionId);
  }

  isFailoverPending(sessionId: string): boolean {
    return this.pendingSessions.has(sessionId);
  }

  private getRetries(sessionId: string): number {
    return this.retriesBySessionId.get(sessionId) ?? 0;
  }

  // 启动同步失败和后续异步失败共用单轮预算，防止线程建立成功后重新计数。
  recordRetries(sessionId: string, count = 1): void {
    const next = this.getRetries(sessionId) + count;
    this.retriesBySessionId.delete(sessionId);
    this.retriesBySessionId.set(sessionId, next);
    if (this.retriesBySessionId.size > MAX_TRACKED_FAILOVER_SESSIONS) {
      const oldest = this.retriesBySessionId.keys().next().value;
      if (oldest) this.retriesBySessionId.delete(oldest);
    }
  }

  emitFailoverEvent(sessionId: string, payload: AccountFailoverEventPayload): void {
    this.ctx.events.emitSessionOutput({
      sessionId,
      stream: "event",
      eventType: "account/failover",
      chunk: payload.message,
      format: "jsonl",
      jsonPayload: payload as unknown as Record<string, unknown>,
    });
  }

  /** 判断一条普通会话的错误文本/错误码是否具备触发额度自动切号的信号（纯同步预检）。 */
  matchesRateLimitSignal(input: {
    session: RemoteSession;
    errorText?: string;
    codexErrorInfo?: unknown;
    rawError?: string;
  }): boolean {
    const bridge = this.ctx.accountFailover;
    if (!bridge || input.session.status === "cancelled" || input.session.interruptionReason === "gateway_restart" || input.session.internalOrigin) return false;
    const provider = input.session.provider ?? "codex";
    if (provider === "codex") {
      const binding = this.ctx.ensureSessionProviderBinding(input.session);
      if (binding.providerConfig && binding.providerConfig.type !== "codex") return false;
      const accountId =
        input.session.codexAccountId
        || bridge.resolveActiveCodexAccountId?.(input.session.providerConfigId)
        || "default";
      const entries = this.ctx.historyStore.listRecentEntries(input.session.id, 60);
      const turnEntries = extractCurrentTurnTimelineEntries(entries);
      const sig = extractCodexFailureSignalFromEvents(turnEntries);
      const combinedText = [input.errorText, sig.primaryErrorText, input.rawError].filter(Boolean).join("\n") || "status=failed";
      return parseCodexQuotaWait({
        errorText: combinedText,
        codexErrorInfo: input.codexErrorInfo ?? sig.codexErrorInfo,
        rateLimits: input.session.providerConfigId
          ? bridge.getCodexRateLimits?.(input.session.providerConfigId, accountId)
          : undefined,
      }).matched;
    }
    if (provider === "antigravity") {
      const accountId =
        input.session.antigravityAccountId
        || bridge.resolveActiveAntigravityAccountId?.()
        || "default";
      const entries = this.ctx.historyStore.listRecentEntries(input.session.id, 60);
      const turnEntries = extractCurrentTurnTimelineEntries(entries);
      const sig = extractCodexFailureSignalFromEvents(turnEntries);
      const combinedText = [input.errorText, sig.primaryErrorText, input.rawError].filter(Boolean).join("\n") || "status=failed";
      return parseAntigravityQuotaWait({
        errorText: combinedText,
        model: input.session.modelOverride,
        cachedQuota: bridge.getAntigravityCachedQuota?.(accountId),
      }).matched;
    }
    return false;
  }

  /**
   * 处理启动阶段（`startThread`/`startTurn` 等同步抛出）的额度受限切换：
   * 无副作用，直接更新 `nextAccountId` 供外层原地重试。
   */
  async tryHandleStartupRateLimit(input: {
    runtime: AccountFailoverRuntime;
    providerConfigId?: string;
    failedAccountId: string;
    model?: string;
    error: unknown;
    attempt: number;
  }): Promise<{ action: "retry"; nextAccountId: string } | { action: "abort"; message?: string }> {
    const bridge = this.ctx.accountFailover;
    if (!bridge) return { action: "abort" };
    if (input.error && typeof input.error === "object" && "requestSent" in input.error && input.error.requestSent) {
      return { action: "abort" };
    }
    const errorText = input.error instanceof Error ? input.error.message : String(input.error ?? "");
    const parsed = input.runtime === "codex"
      ? parseCodexQuotaWait({
          errorText,
          rateLimits: input.providerConfigId
            ? bridge.getCodexRateLimits?.(input.providerConfigId, input.failedAccountId)
            : undefined,
        })
      : parseAntigravityQuotaWait({
          errorText,
          model: input.model,
          cachedQuota: bridge.getAntigravityCachedQuota?.(input.failedAccountId),
        });
    if (!parsed.matched) return { action: "abort" };

    const result = await bridge.coordinator.handleRateLimitFailure({
      runtime: input.runtime,
      providerConfigId: input.providerConfigId,
      failedAccountId: input.failedAccountId,
      recordOnly: input.attempt >= MAX_FAILOVER_RETRIES_PER_TURN,
      parsed,
    });
    if (input.attempt >= MAX_FAILOVER_RETRIES_PER_TURN) return { action: "abort", message: "已达单轮自动切号上限" };
    if (result.action === "disabled") return { action: "abort" };
    if (result.action === "all_exhausted") {
      return { action: "abort", message: result.message };
    }
    return { action: "retry", nextAccountId: result.toAccountId };
  }

  /**
   * 处理异步轮次终态失败（Codex `turn/completed` failed / AGY `finished` failed）：
   * 负责解析、冷却、副作用门禁校验与原地无感重试调度。
   */
  async handleAsyncTurnRateLimit(input: {
    session: RemoteSession;
    errorText?: string;
    codexErrorInfo?: unknown;
    rawError?: string;
  }): Promise<
    | { outcome: "not_handled" }
    | { outcome: "failed_with_notice"; finalFailureMessage: string }
    | {
        outcome: "retry";
        runtime: AccountFailoverRuntime;
        toAccountId: string;
        retryPrompt: string;
        isFollowUp: boolean;
      }
  > {
    const bridge = this.ctx.accountFailover;
    if (!bridge || input.session.status === "cancelled" || input.session.interruptionReason === "gateway_restart" || input.session.internalOrigin) {
      return { outcome: "not_handled" };
    }
    const provider = input.session.provider ?? "codex";
    const runtime: AccountFailoverRuntime | undefined =
      provider === "codex"
        ? "codex"
        : provider === "antigravity"
          ? "antigravity"
          : undefined;
    if (!runtime) return { outcome: "not_handled" };

    if (runtime === "codex") {
      const binding = this.ctx.ensureSessionProviderBinding(input.session);
      if (binding.providerConfig && binding.providerConfig.type !== "codex") {
        return { outcome: "not_handled" };
      }
    }

    const recentEntries = this.ctx.historyStore.listRecentEntries(input.session.id, 300);
    const turnEntries = extractCurrentTurnTimelineEntries(recentEntries);
    const sig = extractCodexFailureSignalFromEvents(turnEntries);
    const combinedText = [input.errorText, sig.primaryErrorText, input.rawError].filter(Boolean).join("\n") || "status=failed";
    const failedAccountId = runtime === "codex"
      ? (input.session.codexAccountId
        || bridge.resolveActiveCodexAccountId?.(input.session.providerConfigId)
        || "default")
      : (input.session.antigravityAccountId
        || bridge.resolveActiveAntigravityAccountId?.()
        || "default");

    const parsed = runtime === "codex"
      ? parseCodexQuotaWait({
          errorText: combinedText,
          codexErrorInfo: input.codexErrorInfo ?? sig.codexErrorInfo,
          rateLimits: input.session.providerConfigId
            ? bridge.getCodexRateLimits?.(input.session.providerConfigId, failedAccountId)
            : undefined,
        })
      : parseAntigravityQuotaWait({
          errorText: combinedText,
          model: input.session.modelOverride,
          cachedQuota: bridge.getAntigravityCachedQuota?.(failedAccountId),
        });
    if (!parsed.matched) {
      return { outcome: "not_handled" };
    }

    this.pendingSessions.add(input.session.id);
    try {
      const capped = this.getRetries(input.session.id) >= MAX_FAILOVER_RETRIES_PER_TURN;
      const result = await bridge.coordinator.handleRateLimitFailure({
        recordOnly: capped,
        runtime,
        providerConfigId: input.session.providerConfigId,
        failedAccountId,
        parsed,
      });

      if (result.action === "disabled" && !capped) {
        return { outcome: "not_handled" };
      }
      if (result.action === "all_exhausted") {
        this.emitFailoverEvent(
          input.session.id,
          formatAccountFailoverEventPayload({ runtime, result, retried: false }),
        );
        return { outcome: "failed_with_notice", finalFailureMessage: result.message };
      }

      const effects = classifyTurnSideEffects(turnEntries);
      const irreversible = effects.tier === "irreversible_external";
      if (irreversible || result.action === "disabled") {
        const finalMsg = result.action !== "disabled"
          ? `${result.message}；本轮涉及 ${effects.irreversibleReasons.join("、")}，请核对结果并确认后继续。`
          : "已达单轮自动切号上限";
        this.emitFailoverEvent(
          input.session.id,
          formatAccountFailoverEventPayload({
            runtime,
            result,
            retried: false,
            overrideMessage: finalMsg,
          }),
        );
        return { outcome: "failed_with_notice", finalFailureMessage: finalMsg };
      }

      this.recordRetries(input.session.id);
      this.emitFailoverEvent(
        input.session.id,
        formatAccountFailoverEventPayload({ runtime, result, retried: true }),
      );

      const userInputMsg = [...turnEntries]
        .reverse()
        .find((entry) => entry.message?.type === "session-user-input")?.message;
      const currentPrompt =
        (userInputMsg?.type === "session-user-input" ? userInputMsg.payload.prompt : undefined)
        ?? input.session.latestPrompt
        ?? input.session.prompt;
      const isFollowUp =
        Boolean(input.session.lastCompletedTurnId)
        || (input.session.pastProviderSessionIds?.length ?? 0) > 0
        || recentEntries.some(
          (entry) =>
            entry.message?.type === "session-output"
            && entry.message.payload.eventType === "turn/completed"
            && (entry.message.payload.jsonPayload?.turn as { status?: string } | undefined)?.status === "completed",
        );
      let retryPrompt = currentPrompt;
      if (isFollowUp) {
        const priorEntries = recentEntries.slice(0, Math.max(0, recentEntries.length - turnEntries.length));
        const summary = buildFailoverContextSummary(priorEntries, 4_000);
        if (summary) {
          retryPrompt = `${summary}\n\n本轮用户指令：\n${currentPrompt}`;
        }
      }

      if (effects.tier === "recoverable_local" || parsed.reason === "transient_failover" || result.action === "reused_active") {
        retryPrompt += "\n\n" + buildInTurnCheckpointSummary(turnEntries);
      }
      return {
        outcome: "retry",
        runtime,
        toAccountId: result.toAccountId,
        retryPrompt,
        isFollowUp,
      };
    } finally {
      this.pendingSessions.delete(input.session.id);
    }
  }

  /** 在同一个 `session.id` 下切换 Codex 账号并重建原生线程原地重试本轮。 */
  async retryCodexSessionInPlace(
    session: RemoteSession,
    toAccountId: string,
    retryPrompt: string,
  ): Promise<void> {
    const oldThreadId = getProviderSessionId(session);
    if (oldThreadId && this.ctx.threadToSessionId.get(oldThreadId) === session.id) {
      this.ctx.threadToSessionId.delete(oldThreadId);
    }
    const startingSession = this.ctx.sessionStore.updateSession(session.id, (existing) => ({
      ...existing,
      codexAccountId: toAccountId,
      providerSessionId: undefined,
      pastProviderSessionIds:
        oldThreadId && !(existing.pastProviderSessionIds ?? []).includes(oldThreadId)
          ? [...(existing.pastProviderSessionIds ?? []), oldThreadId]
          : existing.pastProviderSessionIds,
      status: "starting",
      activeTurnId: undefined,
      finishedAt: undefined,
      lastUpdatedAt: nowIso(),
    }));
    if (startingSession) {
      this.ctx.events.emitSessionStatus(startingSession);
    }

    try {
      const latest = this.ctx.getSessionById(session.id) ?? startingSession ?? session;
      const binding = this.ctx.ensureSessionProviderBinding(latest);
      const sessionType = sessionTypeOf(latest);
      const executionContext = await this.ctx.resolveCodexExecutionContext({
        providerConfig: binding.providerConfig,
        providerConfigId: latest.providerConfigId,
        sessionType,
        sessionId: latest.id,
        workspacePath: latest.workspacePath,
        permissionMode: latest.permissionMode,
        prompt: retryPrompt,
        scheduleToolsEnabled: latest.scheduleToolsEnabled,
        memoryToolsEnabled: latest.memoryToolsEnabled,
        internalOrigin: latest.internalOrigin,
        scheduleId: latest.scheduleId,
        scheduleRunId: latest.scheduleRunId,
        browserToolsEnabled: isBrowserToolEligibleSession(latest),
      });
      const memoryMode = latest.memoryMode
        ?? await this.ctx.resolveDefaultSessionMemoryMode(latest.providerConfigId);
      const scheduleSkill = latest.scheduleToolsEnabled !== false && this.ctx.scheduleToolPolicy
        ? resolveRcodexScheduleSkill(sessionType, retryPrompt)
        : undefined;
      const threadOptions: CodexThreadOptions = {
        providerConfigId: latest.providerConfigId,
        codexAccountId: toAccountId,
        cwd: executionContext.workspacePath,
        ...executionContext.threadPermissionOptions,
        model: latest.modelOverride,
        modelProvider: codexProviderName(binding.providerConfig),
        serviceTier: latest.serviceTier,
      };
      const threadResponse = typeof this.ctx.appServerClient.startThread === "function"
        ? await this.ctx.appServerClient.startThread(threadOptions)
        : await this.ctx.appServerClient.request<{ thread?: { id?: string } }>("thread/start", {
            ...threadOptions,
            ephemeral: false,
          });
      const newThreadId = threadResponse.thread?.id;
      if (!newThreadId) {
        throw new Error("Codex app-server 未返回 thread id");
      }
      this.ctx.threadToSessionId.set(newThreadId, latest.id);
      await this.ctx.applyMemoryModeBestEffort(newThreadId, memoryMode);
      const memoryContext = memoryTurnContext(latest, retryPrompt, "codex");
      const preparedMemory = await prepareGatewayMemory(this.ctx.gatewayMemory, memoryContext);
      const activeTurnId = await this.ctx.appServerClient.startTurn({
        threadId: newThreadId,
        prompt: retryPrompt,
        gatewayMemoryReference: gatewayMemoryReference(preparedMemory),
        attachments: [],
        cwd: executionContext.workspacePath,
        ...executionContext.turnPermissionOptions,
        model: latest.modelOverride,
        reasoningEffort: latest.reasoningEffort,
        serviceTier: latest.serviceTier,
        skill: scheduleSkill,
      });
      const running = this.ctx.sessionStore.updateSession(latest.id, (existing) => ({
        ...existing,
        codexAccountId: toAccountId,
        providerSessionId: newThreadId,
        status: "running",
        activeTurnId,
        finishedAt: undefined,
        lastTurnStartedAt: nowIso(),
        lastUpdatedAt: nowIso(),
      }));
      if (running) {
        this.ctx.events.emitSessionStatus(running);
        await this.ctx.recordMemoryDelivery(memoryContext, preparedMemory, activeTurnId);
      }
    } catch (error) {
      const current = this.ctx.getSessionById(session.id) ?? startingSession ?? session;
      const errorText = error instanceof Error ? error.message : String(error ?? "Codex 切号重试失败");
      const chained = await this.handleAsyncTurnRateLimit({
        session: current,
        errorText,
      });
      if (chained.outcome === "retry") {
        await this.retryCodexSessionInPlace(current, chained.toAccountId, chained.retryPrompt);
        return;
      }
      const finalError = chained.outcome === "failed_with_notice" ? chained.finalFailureMessage : errorText;
      this.ctx.events.emitSessionOutput({
        sessionId: session.id,
        stream: "stderr",
        eventType: "error",
        chunk: finalError,
      });
      const failed = this.ctx.sessionStore.updateSession(session.id, (existing) => ({
        ...existing,
        status: "failed",
        activeTurnId: undefined,
        finishedAt: nowIso(),
        lastTurnFinishedAt: nowIso(),
        lastUpdatedAt: nowIso(),
        exitCode: 1,
      }));
      if (failed) {
        this.ctx.events.emitSessionStatus(failed);
        this.ctx.events.emitSessionFinished(failed, 1);
      }
    }
  }
}
