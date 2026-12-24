import { closeMcpApproval, MCP_REQUEST, receiveMcpApproval } from "./codex-mcp-approval.js";
import { webCapabilities } from "../../provider-web-search-probe.js";
import { evaluateDelegatedApproval } from "../../approval-delegation-policy.js";
import {
  matchesReconciliationTarget,
  type ReconciliationTarget,
} from "../../codex-session-reconciliation.js";
import {
  isObsoleteCodexTurnStart,
  markCodexTurnStarted,
  normalizeCodexTurnTimestamp,
} from "../../codex-turn-lifecycle.js";
import { attachInlineVisualizationBlocks } from "../../inline-visualization.js";
import { sessionTypeOf, isSessionReasoningEffort } from "../../session.js";
import { normalizeSessionMemoryCitation } from "../../session-memory-citation.js";
import { isTerminalSubagentStatus } from "../../session-subagent-state.js";
import type { SessionManagerContext } from "../session-manager-context.js";
import type {
  JsonRpcNotification,
  JsonRpcServerRequest,
} from "../session-manager-types.js";
import {
  canReuseCodexApproval,
  codexApprovalRequestFamily,
  compactSessionOutput,
  extractTurnId,
  firstText,
  isApprovalRequestMethod,
  isRecord,
  mapTurnStatusToSessionStatus,
  stringifyPayload,
} from "../session-payload-helpers.js";
import {
  getProviderSessionId,
  isActiveSessionStatus,
  isTerminalSessionStatus,
  nowIso,
} from "../session-runtime-config.js";
import {
  collabAgentIds,
  normalizeSessionPlanUpdatedPayload,
  normalizeSessionSubagentsUpdatedPayload,
} from "../session-subagent-normalize.js";

/**
 * Codex App Server 事件与回调处理器：
 * 负责 serverRequest 审批/提问分发、JSON-RPC notification 状态机推进、模型元数据刷新与对账恢复。
 */
export class CodexEventHandler {
  private readonly pendingTurnFailovers = new Set<string>();

  constructor(private readonly ctx: SessionManagerContext) {}

  restoreReconciledActiveTurn(target: ReconciliationTarget): void {
    const current = this.ctx.getSessionById(target.sessionId);
    const prematureTerminal = current?.status === "completed"
      || (current?.status === "failed" && current.pendingReconciliationTurnId === target.turnId);
    if (!matchesReconciliationTarget(current, target) || !prematureTerminal || !current || current.activeTurnId) {
      return;
    }
    const restored = this.ctx.sessionStore.updateSession(target.sessionId, (session) => ({
      ...session,
      status: "running",
      activeTurnId: target.turnId,
      lastCompletedTurnId: target.previousCompletedTurnId,
      pendingReconciliationTurnId: undefined,
      finishedAt: undefined,
      lastTurnFinishedAt: undefined,
      exitCode: undefined,
      lastUpdatedAt: nowIso(),
    }));
    if (restored) this.ctx.events.emitSessionStatus(restored);
  }

  async refreshSessionModelMetadata(sessionId: string): Promise<void> {
    const session = this.ctx.getSessionById(sessionId);
    const metadata = await this.ctx.importService.loadMetadataByThreadId(
      session ? getProviderSessionId(session) : sessionId,
    );
    if (!metadata?.modelLabel && !metadata?.modelProvider) {
      return;
    }

    const updatedSession = this.ctx.sessionStore.updateSession(
      sessionId,
      (existingSession) => {
        const modelLabel = metadata.modelLabel ?? existingSession.modelLabel;
        const modelProvider =
          metadata.modelProvider ?? existingSession.modelProvider;
        if (
          existingSession.modelLabel === modelLabel &&
          existingSession.modelProvider === modelProvider
        ) {
          return existingSession;
        }

        return {
          ...existingSession,
          modelLabel,
          modelProvider,
          lastUpdatedAt: nowIso(),
        };
      },
    );

    if (updatedSession) {
      this.ctx.events.emitSessionStatus(updatedSession);
    }
  }

  async handleServerRequest(message: JsonRpcServerRequest): Promise<void> {
    const params = message.params ?? {};
    const threadId =
      typeof params.threadId === "string" ? params.threadId : undefined;
    const session = this.ctx.findSessionByThreadId(threadId);

    if (message.method === MCP_REQUEST) {
      return receiveMcpApproval(this.ctx, session, message);
    }
    if (!session) {
      if (isApprovalRequestMethod(message.method)) {
        await this.respondToUnknownThreadRequest(
          message,
          threadId,
          { decision: "decline" },
        );
      } else if (message.method === "item/tool/requestUserInput") {
        await this.respondToUnknownThreadRequest(
          message,
          threadId,
          { answers: {} },
        );
      } else {
        console.warn(`[gateway] 收到未识别的未知会话服务端请求，已拒绝回包防止挂起: method=${message.method} threadId=${threadId ?? "unknown"}`);
        await this.respondToUnknownThreadRequest(
          message,
          threadId,
          { decision: "decline" },
        );
      }
      return;
    }

    if (isApprovalRequestMethod(message.method)) {
      if (sessionTypeOf(session) === "assistant") {
        await this.ctx.appServerClient.respond(message.id, { decision: "decline" });
        console.warn(
          `[gateway] 日常助手越权请求已拒绝: sessionId=${session.id} turnId=${String(params.turnId ?? "unknown")} family=${codexApprovalRequestFamily(message.method)}`,
        );
        return;
      }
      const requestMethod = message.method;
      const command =
        typeof params.command === "string" ? params.command : undefined;
      const priorApproved = this.ctx.approvalStore
        .listApprovalsBySession(session.id)
        .find(
          (approval) =>
            approval.status === "approved" &&
            canReuseCodexApproval({
              priorRequestMethod: approval.requestMethod,
              nextRequestMethod: requestMethod,
            }),
        );
      const matchedRule = this.ctx.approvalStore.findMatchingRule({
        workspacePath: session.workspacePath,
        requestMethod,
        command,
      });
      const delegation = matchedRule || priorApproved
        ? { action: "none" as const }
        : evaluateDelegatedApproval(session, {
            requestMethod,
            summary: message.method,
            command,
          });
      const approval = this.ctx.approvalStore.createApproval({
        sessionId: session.id,
        threadId: String(params.threadId ?? ""),
        turnId: String(params.turnId ?? ""),
        itemId: String(params.itemId ?? ""),
        backendRequestId: message.id,
        summary: message.method,
        reason: delegation.reason ?? String(params.reason ?? params.message ?? "Codex 请求人工授权"),
        source: "event",
        requestMethod,
        command,
        cwd: typeof params.cwd === "string" ? params.cwd : undefined,
        rawEvent: stringifyPayload(params),
        autoApproved:
          matchedRule != null
          || priorApproved != null
          || delegation.action === "auto-approve",
      });

      if (matchedRule || priorApproved || delegation.action === "auto-approve") {
        await this.ctx.appServerClient.respond(message.id, {
          decision: "accept",
        });

        const resolvedApproval =
          this.ctx.approvalStore.resolveApproval(
            approval.id,
            "approved",
            matchedRule
              ? "auto-approved-for-workspace"
              : priorApproved
                ? "auto-approved-by-current-session"
                : delegation.decisionNote,
          ) ?? approval;

        const resumedSession = this.ctx.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            status: "running",
            lastUpdatedAt: nowIso(),
          }),
        );

        if (resumedSession) {
          this.ctx.events.emitSessionStatus(resumedSession);
        }

        this.ctx.events.emitApprovalResolved(session.id, resolvedApproval, "approved");
        return;
      }

      if (delegation.action === "auto-reject") {
        await this.ctx.appServerClient.respond(message.id, {
          decision: "decline",
        });
        const resolvedApproval =
          this.ctx.approvalStore.resolveApproval(
            approval.id,
            "rejected",
            delegation.reason ?? delegation.decisionNote,
          ) ?? approval;
        this.ctx.events.emitApprovalResolved(session.id, resolvedApproval, "rejected");
        return;
      }

      const waitingSession = this.ctx.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          status: "waiting-approval",
          lastUpdatedAt: nowIso(),
        }),
      );

      if (waitingSession) {
        this.ctx.events.emitSessionStatus(waitingSession);
      }

      this.ctx.events.emitApprovalRequested(session.id, approval);
      return;
    }

    if (message.method === "item/tool/requestUserInput") {
      const request = this.ctx.sessionInputs.receiveRpc(session.id, message.id, params);
      if (!request) {
        // 畸形题目不能伪造选项；空响应明确不提供答案，避免挂死原生工具。
        await this.ctx.appServerClient.respond(message.id, { answers: {} });
        return;
      }
      if (request.isBlocking && request.status === "pending") {
        const waiting = this.ctx.sessionStore.updateSession(session.id, (current) => ({
          ...current,
          activeTurnId: current.activeTurnId || request.turnId,
          status: "waiting-approval",
          lastUpdatedAt: nowIso(),
        }));
        if (waiting) this.ctx.events.emitSessionStatus(waiting);
      }
      return;
    }

    // 兜底拒绝未知 serverRequest 并告警，防止新协议变体导致 GPT 工具静默挂死。
    console.warn(`[gateway] 收到未识别的服务端交互请求，已拒绝回包防止挂起: sessionId=${session.id} method=${message.method}`);
    try {
      await this.ctx.appServerClient.respond(message.id, { decision: "decline" });
    } catch {
      console.warn(`[gateway] 拒绝未知服务端请求回包失败: sessionId=${session.id} method=${message.method}`);
    }
  }

  handleNotification(
    message: JsonRpcNotification,
    recovery?: { timestamp: string; skipOutput: boolean },
  ): void {
    const params = message.params ?? {};
    const thread = isRecord(params.thread) ? params.thread : undefined;
    const threadId = typeof params.threadId === "string" ? params.threadId
      : message.method === "thread/started" && typeof thread?.id === "string" ? thread.id : undefined;
    let session = this.ctx.findSessionByThreadId(threadId);

    if (!session) {
      return;
    }

    // 子 Agent 的 RPC 完成通知同样需要结算主会话问答，再转入子线程流水。
    if (message.method === "serverRequest/resolved") {
      if (!recovery) closeMcpApproval(this.ctx, session.id, params.requestId);
      this.ctx.sessionInputs.resolveNative(session.id, params.requestId);
      return;
    }
    if (threadId && threadId !== getProviderSessionId(session)) {
      this.ctx.subagents.handleNotification(session.id, threadId, message);
      return;
    }

    if (!recovery && this.ctx.sessionReconciliation.ignoreLateNotification(session.id, message)) {
      return;
    }

    if (
      !recovery
      && (message.method === "thread/compacted"
        || (message.method === "item/completed" && isRecord(params.item)
          && params.item.type === "contextCompaction" && params.item.status !== "failed"
          && params.item.status !== "cancelled"))
    ) {
      // 压缩摘要可能保留旧记忆，保留版本记录才能在后续纠正或遗忘时通知失效。
      void this.ctx.resetMemoryContext(session, true);
    }

    if (["item/started", "item/completed"].includes(message.method)) {
      this.ctx.sessionInputs.observeUserMessage(session.id, params);
    }
    const questionRequest = ["item/started", "item/completed"].includes(message.method)
      ? this.ctx.sessionInputs.receiveAsync(session.id, params, recovery?.timestamp)
      : undefined;

    const turnId = extractTurnId(params);
    const startedAt = message.method === "turn/started"
      ? normalizeCodexTurnTimestamp(isRecord(params.turn) ? params.turn.startedAt : undefined)
      : undefined;
    const obsoleteStart = message.method === "turn/started"
      && (!turnId || isObsoleteCodexTurnStart(session, turnId, startedAt));
    const staleTerminalEvent = Boolean(
      turnId && session.activeTurnId && turnId !== session.activeTurnId
      && (message.method === "turn/completed"
        || message.method === "thread/status/changed"),
    );
    if (!recovery && !obsoleteStart && !staleTerminalEvent) {
      // 只补原生通知中的缺省值，保留用户明确配置及已观测到的模型。
      if (["thread/started","turn/started","turn/completed"].includes(message.method)) {
        const detail = isRecord(params.turn) ? params.turn : thread;
        const model = params.model ?? detail?.model;
        const effort = params.reasoningEffort ?? params.effort ?? detail?.reasoningEffort ?? detail?.effort;
        const modelLabel = typeof model === "string" && /^[\w.:-]+(?:\/[\w.:-]+)?$/.test(model) && model.length <= 128 ? model : undefined;
        const reasoningEffort = isSessionReasoningEffort(effort) && /^[\w.-]+$/.test(effort) ? effort : undefined;
        if ((!session.modelLabel && modelLabel) || (!session.reasoningEffort && reasoningEffort)) {
          session = this.ctx.sessionStore.updateSession(session.id, current => ({
            ...current, modelLabel: current.modelLabel || modelLabel,
            reasoningEffort: current.reasoningEffort || reasoningEffort,
          })) ?? session;
        }
      }
      this.ctx.sessionReconciliation.observe(session, message);
      // 在展示裁剪之前保存原生累积差异；回放与子线程不能重新拍摄主轮次文件。
      this.ctx.turnFileUndo?.observe(session, message.method, params);
    }
    if (message.method === "turn/started" && turnId && !obsoleteStart) {
      // 自动目标续跑不会经过 Gateway 的 turn/start 请求，必须从通知建立新轮次。
      const nextSession = markCodexTurnStarted(session, turnId, startedAt, nowIso());
      if (nextSession !== session) {
        this.ctx.sessionStore.saveSession(nextSession);
        this.ctx.events.emitSessionStatus(nextSession);
      }
    }

    // 网关统一把底层结构化事件原样透传，App 只需要按 eventType 和 chunk 做显示。
    if (message.method === "item/agentMessage/delta") {
      this.ctx.touchActiveTurn(session.id, turnId);
      this.ctx.events.emitSessionOutput({
        sessionId: session.id,
        stream: "event",
        chunk: String(params.delta ?? ""),
        format: "jsonl",
        eventType: message.method,
        jsonPayload: params,
      });
      return;
    }

    if (message.method === "item/commandExecution/outputDelta") {
      this.ctx.touchActiveTurn(session.id, turnId);
      this.ctx.events.emitSessionOutput({
        sessionId: session.id,
        stream: "stdout",
        chunk: String(params.delta ?? ""),
        format: "jsonl",
        eventType: message.method,
        jsonPayload: params,
      });
      return;
    }

    if (message.method === "thread/status/changed" && !staleTerminalEvent) {
      const status = (params.status as { type?: string } | undefined)?.type;
      if (
        status === "systemError"
        && (this.pendingTurnFailovers.has(session.id) || this.ctx.sessionFailover?.isFailoverPending(session.id))
      ) {
        return;
      }
      if (status === "active" && isTerminalSessionStatus(session.status)) {
        // Codex 可能在轮次结束后因残留命令再次上报线程 active。
        // 没有新 turn/start 时不能跨越终态边界，否则 App 会长期显示“同步中”。
        return;
      }
      // resume 的 idle 描述旧线程，不代表尚未发送的新任务已经完成。
      const preparingIdle = status === "idle"
        && session.status === "starting"
        && !session.activeTurnId
        && this.ctx.turnLock.isLocked(session.id);
      const preparingActive = status === "active"
        && session.status === "starting"
        && !session.activeTurnId
        && this.ctx.startupOperations.get(session.id)?.stage === "preparing";
      const isTerminalStatusEvent = !preparingIdle
        && (status === "idle" || status === "systemError");
      const nextStatus =
        status === "systemError"
          ? "failed"
          : status === "idle" && !preparingIdle && isActiveSessionStatus(session.status)
            ? "completed"
            : status === "active" && !preparingActive
              ? "running"
              : session.status;
      const finishedAt =
        isTerminalStatusEvent && isActiveSessionStatus(session.status)
          ? nowIso()
          : undefined;

      const updatedSession = this.ctx.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          status: nextStatus,
          activeTurnId: isTerminalStatusEvent
            ? undefined
            : existingSession.activeTurnId,
          pendingReconciliationTurnId: isTerminalStatusEvent && isActiveSessionStatus(session.status)
            ? existingSession.activeTurnId ?? existingSession.pendingReconciliationTurnId
            : existingSession.pendingReconciliationTurnId,
          lastCompletedTurnId: isTerminalStatusEvent
            ? isActiveSessionStatus(session.status)
              ? turnId ?? existingSession.activeTurnId ?? existingSession.lastCompletedTurnId
              : existingSession.lastCompletedTurnId ?? turnId
            : existingSession.lastCompletedTurnId,
          finishedAt: finishedAt ?? existingSession.finishedAt,
          lastTurnFinishedAt: finishedAt ?? existingSession.lastTurnFinishedAt,
          lastUpdatedAt: finishedAt ?? nowIso(),
          exitCode:
            status === "systemError" ? 1 : (existingSession.exitCode ?? undefined),
        }),
      );

      if (updatedSession) {
        this.ctx.events.emitSessionStatus(updatedSession);
        if (isTerminalStatusEvent && isActiveSessionStatus(session.status)) {
          if (status === "idle") {
            this.ctx.events.emitCompletedSessionPlanIfNeeded(
              session.id,
              extractTurnId(params) ?? session.activeTurnId,
            );
          }
          this.ctx.events.emitSessionFinished(
            updatedSession,
            status === "systemError" ? 1 : 0,
          );
        }
      }
    }

    if (message.method === "model/rerouted") {
      const toModel =
        typeof params.toModel === "string" ? params.toModel.trim() : "";
      if (toModel.length > 0) {
        const updatedSession = this.ctx.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            modelLabel: toModel,
            lastUpdatedAt: nowIso(),
          }),
        );

        if (updatedSession) {
          this.ctx.events.emitSessionStatus(updatedSession);
        }
      }
    }

    // 底层大多数运行态事件都会带 turnId。
    // 这里统一做一次活动轮刷新，避免只依赖 turn/start 返回值，
    // 也兼容网关运行中途接回老会话时由实时事件把 activeTurnId 重新补齐。
    if (!obsoleteStart && !staleTerminalEvent) {
      this.ctx.touchActiveTurn(session.id, turnId);
    }
    this.ctx.generatedImages.captureEvent(session, message.method, params);

    if (message.method === "turn/plan/updated") {
      const planPayload = normalizeSessionPlanUpdatedPayload(session.id, params);
      if (planPayload) {
        this.ctx.events.emitSessionPlanUpdated(planPayload);
      }
    }

    const subagentPayload = normalizeSessionSubagentsUpdatedPayload(
      session.id,
      message.method,
      params,
      threadId ?? getProviderSessionId(session),
      this.ctx.subagents.getLatest(session.id),
    );
    const subagentItem = isRecord(params.item) ? params.item : undefined;
    if (subagentPayload) {
      this.ctx.subagents.emitUpdated(subagentPayload);
      if (
        subagentItem?.type === "subAgentActivity" ||
        subagentItem?.type === "collabAgentToolCall"
      ) {
        this.ctx.subagents.requestRefresh(
          subagentPayload.sessionId,
          subagentPayload.agents.map((agent) => agent.id),
        );
      }
    } else if (
      subagentItem?.type === "collabAgentToolCall" &&
      firstText(subagentItem, ["tool"], 80)?.toLowerCase() === "wait"
    ) {
      // Codex 的无目标 wait 不带 receiverThreadIds，需要主动刷新现有活动 Agent。
      const latest = this.ctx.subagents.getLatest(session.id);
      const targetIds = collabAgentIds(subagentItem);
      this.ctx.subagents.requestRefresh(
        session.id,
        targetIds.length > 0
          ? targetIds
          : (latest?.agents ?? [])
              .filter((agent) => !isTerminalSubagentStatus(agent.status))
              .map((agent) => agent.id),
      );
    }

    if (message.method === "turn/completed" && !staleTerminalEvent) {
      const turn = params.turn as { status?: string; error?: { message?: string; codexErrorInfo?: unknown } } | undefined;
      if (turn?.status === "failed" && this.ctx.config.dataDir) {
        webCapabilities(this.ctx.config.dataDir).failure(session.id, turn.error?.message ?? "", turn.error?.codexErrorInfo);
      }
      if (
        turn?.status === "failed"
        && !recovery
        && !session.internalOrigin
        && this.ctx.sessionFailover?.matchesRateLimitSignal({
          session,
          errorText: turn.error?.message,
          codexErrorInfo: turn.error?.codexErrorInfo,
        })
      ) {
        this.pendingTurnFailovers.add(session.id);
        void this.handleCodexTurnRateLimit(session, params, turn);
        return;
      }
      this.finalizeCodexTurnCompleted(session, params, turn, recovery);
    }

    const memoryCitation = message.method === "item/completed"
      ? normalizeSessionMemoryCitation(session.id, params)
      : undefined;
    let compactPayload = compactSessionOutput(message.method, params);
    if (compactPayload) {
      compactPayload = this.ctx.generatedImages.appendToAgentMessage(
        session,
        message.method,
        compactPayload,
      );
    }
    if (
      compactPayload &&
      message.method === "item/completed" &&
      isRecord(compactPayload.item)
    ) {
      compactPayload = {
        ...compactPayload,
        item: attachInlineVisualizationBlocks(compactPayload.item),
      };
    }
    if (questionRequest && compactPayload && isRecord(compactPayload.item)) {
      compactPayload = {
        ...compactPayload,
        item: {
          ...compactPayload.item,
          inputRequest: this.ctx.inputRequestStore.getById(questionRequest.id) ?? questionRequest,
        },
      };
    }
    if (compactPayload && !recovery?.skipOutput) {
      this.ctx.events.emitSessionOutput({
        sessionId: session.id,
        stream: "event",
        chunk: stringifyPayload(compactPayload),
        format: "jsonl",
        eventType: message.method,
        jsonPayload: compactPayload,
      });
    }
    if (memoryCitation) {
      this.ctx.events.emitSessionMemoryCitation(memoryCitation);
    }
  }

  private finalizeCodexTurnCompleted(
    session: import("../../session.js").RemoteSession,
    params: Record<string, unknown>,
    turn: { status?: string } | undefined,
    recovery?: { timestamp: string; skipOutput: boolean },
  ): void {
    const wasActive = isActiveSessionStatus(session.status);
    const reconcileTerminal = wasActive || recovery !== undefined;
    const finishedAt = reconcileTerminal ? recovery?.timestamp ?? nowIso() : undefined;
    const completedTurnId = extractTurnId(params);
    if (completedTurnId) {
      // 当前 Codex 版本可能不通过 app-server 上报图片项，轮次完成后从本轮新增归档回退提取。
      void this.ctx.generatedImages.captureFromArchive(
        session,
        completedTurnId,
      );
    } else {
      this.ctx.generatedImages.forget(session.id, undefined);
    }
    const finishedSession = this.ctx.sessionStore.updateSession(
      session.id,
      (existingSession) => ({
        ...existingSession,
        status: reconcileTerminal
          ? mapTurnStatusToSessionStatus(turn?.status)
          : existingSession.status,
        activeTurnId: undefined,
        pendingReconciliationTurnId: undefined,
        lastCompletedTurnId: reconcileTerminal
          ? completedTurnId ?? existingSession.activeTurnId ?? existingSession.lastCompletedTurnId
          : existingSession.lastCompletedTurnId ?? completedTurnId,
        finishedAt: finishedAt ?? existingSession.finishedAt,
        lastTurnFinishedAt: finishedAt ?? existingSession.lastTurnFinishedAt,
        // 完成时间属于原生轮次，快照版本时间属于本次修复，避免客户端丢弃较旧快照。
        lastUpdatedAt: recovery ? nowIso() : finishedAt ?? existingSession.lastUpdatedAt,
        ...(recovery ? { exitCode: turn?.status === "failed" ? 1 : 0 } : {}),
      }),
    );

    if (finishedSession && reconcileTerminal) {
      this.ctx.events.emitSessionStatus(finishedSession);
      if (finishedSession.status === "completed") {
        this.ctx.events.emitCompletedSessionPlanIfNeeded(
          session.id,
          extractTurnId(params),
        );
      }
      // idle 已发过相同终态时只修正元数据与输出，避免重复触发完成通知。
      if (wasActive || finishedSession.status !== session.status) {
        this.ctx.events.emitSessionFinished(
          finishedSession,
          turn?.status === "failed" ? 1 : 0,
        );
      }
    }
  }

  private async handleCodexTurnRateLimit(
    session: import("../../session.js").RemoteSession,
    params: Record<string, unknown>,
    turn: { status?: string; error?: { message?: string; codexErrorInfo?: unknown } } | undefined,
  ): Promise<void> {
    try {
      const failover = this.ctx.sessionFailover;
      if (!failover) {
        this.finalizeCodexTurnCompleted(session, params, turn);
        return;
      }
      const res = await failover.handleAsyncTurnRateLimit({
        session,
        errorText: turn?.error?.message,
        codexErrorInfo: turn?.error?.codexErrorInfo,
      });
      if (res.outcome === "retry") {
        await failover.retryCodexSessionInPlace(session, res.toAccountId, res.retryPrompt);
        return;
      }
      if (res.outcome === "failed_with_notice") {
        this.ctx.events.emitSessionOutput({
          sessionId: session.id,
          stream: "stderr",
          eventType: "error",
          chunk: res.finalFailureMessage,
        });
      }
      this.finalizeCodexTurnCompleted(session, params, turn);
      const compactPayload = compactSessionOutput("turn/completed", params);
      if (compactPayload) {
        this.ctx.events.emitSessionOutput({
          sessionId: session.id,
          stream: "event",
          chunk: stringifyPayload(compactPayload),
          format: "jsonl",
          eventType: "turn/completed",
          jsonPayload: compactPayload,
        });
      }
    } finally {
      this.pendingTurnFailovers.delete(session.id);
    }
  }

  private async respondToUnknownThreadRequest(
    message: JsonRpcServerRequest,
    threadId: string | undefined,
    result: Record<string, unknown>,
  ): Promise<void> {
    // 未知线程通常来自父子线程注册竞态或已删除会话。不能静默丢弃，
    // 否则 app-server 会一直等待；日志只保留路由字段，不记录命令和输入正文。
    console.warn(
      `[gateway] 拒绝无法归属会话的 Codex 请求: method=${message.method} threadId=${threadId ?? "unknown"}`,
    );
    try {
      await this.ctx.appServerClient.respond(message.id, result);
    } catch (error) {
      console.warn(
        `[gateway] 回应未知 Codex 请求失败: method=${message.method} threadId=${threadId ?? "unknown"} error=${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
