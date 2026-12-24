import { randomUUID } from "node:crypto";
import { evaluateDelegatedApproval } from "../../approval-delegation-policy.js";
import {
  appendGatewayMemory,
  memoryTurnContext,
  prepareGatewayMemory,
} from "../../gateway-memory-runtime.js";
import { piApprovalMethod } from "../../pi-agent-approval-policy.js";
import type {
  PiAgentRuntimeClient,
  PiAgentRuntimeEvent,
} from "../../pi-agent-runtime-client.js";
import type { StoredProviderConfig } from "../../provider-config.js";
import {
  parseSessionType,
  sessionTypeOf,
  type RemoteSession,
} from "../../session.js";
import type { SessionManagerContext } from "../session-manager-context.js";
import type {
  ContinueSessionRequest,
  SessionRuntimeConfigInput,
  StartSessionRequest,
} from "../session-manager-types.js";
import { stringifyPayload } from "../session-payload-helpers.js";
import {
  createSessionTitle,
  isActiveSessionStatus,
  mergeRuntimeConfig,
  normalizeLatestPrompt,
  normalizeRuntimeConfig,
  nowIso,
  resolveSupportedReasoningEffort,
} from "../session-runtime-config.js";

/**
 * PI Agent 运行时桥接层：管理 PI 会话启动、续跑、轮次状态、事件处理与配置并发槽位。
 */
export class PiRuntimeBridge {
  private readonly configPending = new Map<string, number>();
  // 每个会话只保留当前/最近轮次，避免长期会话积累全量已结束 ID。
  private readonly turnStates = new Map<string, { id: string; completed: boolean }>();
  private readonly turnStartPending = new Set<string>();
  private configPendingTotal = 0;

  constructor(private readonly ctx: SessionManagerContext) {}

  deleteSessionState(sessionId: string): void {
    this.turnStates.delete(sessionId);
  }

  acquireConfigSlot(sessionId: string): () => void {
    if ((this.configPending.get(sessionId) ?? 0) >= 8 || this.configPendingTotal >= 64) {
      throw new Error("会话配置保存繁忙，请稍后重试");
    }
    this.configPending.set(sessionId, (this.configPending.get(sessionId) ?? 0) + 1);
    this.configPendingTotal += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const pending = (this.configPending.get(sessionId) ?? 1) - 1;
      if (pending) this.configPending.set(sessionId, pending);
      else this.configPending.delete(sessionId);
      this.configPendingTotal -= 1;
    };
  }

  async startSession(input: StartSessionRequest): Promise<RemoteSession> {
    if (!this.ctx.piAgentClient) {
      throw new Error("PI Agent provider 未配置");
    }
    if (input.skillName || input.runtimeConfig?.permissionMode) {
      throw new Error("PI Agent 暂不支持 Skill 或单轮权限覆盖");
    }

    const sessionId = input.draftSessionId ?? randomUUID();
    const sessionType = parseSessionType(input.sessionType);
    const executionWorkspace = sessionType === "assistant"
      ? await this.ctx.assistantSessionRuntime.ensureWorkspace(sessionId)
      : (input.workspacePath ?? process.cwd());
    const runtimeConfig = normalizeRuntimeConfig(input.runtimeConfig);
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.ctx.runtimeModelCapabilities,
      "pi-agent",
      runtimeConfig.model,
      runtimeConfig.reasoningEffort,
      true,
      input.providerConfigId,
    );
    const createdAt = nowIso();

    const session: RemoteSession = {
      id: sessionId,
      provider: "pi-agent",
      providerConfigId: input.providerConfigId,
      providerDisplayName: input.providerDisplayName,
      sessionType,
      title: createSessionTitle(input),
      latestPrompt: normalizeLatestPrompt(input.prompt),
      workspacePath: sessionType === "assistant" ? "" : executionWorkspace,
      ...(sessionType === "assistant" ? { assistantWorkspacePath: executionWorkspace } : {}),
      status: "starting",
      canResume: false,
      resumeStatus: undefined,
      command: "pi",
      args: ["agent-sdk"],
      prompt: input.prompt,
      scheduleId: input.scheduleId,
      scheduleRunId: input.scheduleRunId,
      ...(input.memoryMode ? { memoryMode: input.memoryMode } : {}),
      ...(input.approvalDelegationPolicy
        ? { approvalDelegationPolicy: input.approvalDelegationPolicy }
        : {}),
      ...(input.internalOrigin ? { internalOrigin: input.internalOrigin } : {}),
      hiddenAt: input.hiddenAt,
      forkedFromSessionId: input.forkedFromSessionId,
      modelProvider: "PI Agent",
      modelOverride: runtimeConfig.model,
      modelLabel: runtimeConfig.model,
      reasoningEffort: runtimeConfig.reasoningEffort,
      createdAt,
      lastUpdatedAt: createdAt,
    };

    this.ctx.sessionStore.saveSession(session);
    this.ctx.events.emitSessionStarted(session);
    this.ctx.events.emitSessionUserInput(sessionId, input.prompt, input.attachments, input.workspaceFileRefs);

    const hiddenPrefix = input.hiddenInstructions?.trim();
    const piPrompt = hiddenPrefix ? `${hiddenPrefix}\n\n${input.prompt ?? ""}` : (input.prompt ?? "");
    return (await this.executeTurn({
      sessionId,
      workspacePath: executionWorkspace,
      prompt: piPrompt,
      attachments: input.attachments, workspaceFileRefs: input.workspaceFileRefs,
      model: runtimeConfig.model,
      reasoningEffort: runtimeConfig.reasoningEffort,
      providerConfig: input.providerConfig?.type === "pi-agent" ? input.providerConfig : undefined,
    })) ?? session;
  }

  async continueSession(
    session: RemoteSession,
    input: ContinueSessionRequest,
    providerConfig?: StoredProviderConfig,
  ): Promise<RemoteSession | undefined> {
    if (!this.ctx.piAgentClient || !session.providerSessionId || !providerConfig || providerConfig.type !== "pi-agent") {
      throw new Error("PI Agent 会话配置不可用");
    }
    if (input.skillName || input.runtimeConfig?.permissionMode) {
      throw new Error("PI Agent 暂不支持 Skill 或单轮权限覆盖");
    }
    const executionWorkspace = sessionTypeOf(session) === "assistant"
      ? await this.ctx.assistantSessionRuntime.ensureWorkspace(
          session.id,
          { existingSession: true, persistedWorkspacePath: session.assistantWorkspacePath },
        )
      : session.workspacePath;
    if (!await this.ctx.piAgentClient.canResume(session.id, session.providerSessionId, providerConfig.id, executionWorkspace)) {
      throw new Error("PI Agent 会话上下文不可恢复，请新建会话");
    }
    const runtime = mergeRuntimeConfig(session, input.runtimeConfig);
    runtime.reasoningEffort = await resolveSupportedReasoningEffort(
      this.ctx.runtimeModelCapabilities,
      "pi-agent",
      runtime.model,
      runtime.reasoningEffort,
      true,
      providerConfig.id,
      false,
    );
    const preparing = this.ctx.sessionStore.updateSession(session.id, (current) => ({
      ...current,
      status: "starting",
      activeTurnId: undefined,
      finishedAt: undefined,
      lastTurnStartedAt: nowIso(),
      lastTurnFinishedAt: undefined,
      lastUpdatedAt: nowIso(),
      latestPrompt: normalizeLatestPrompt(input.prompt),
      // 校验/启动await期间用户可能保存了下一轮配置；不能用本轮旧快照覆盖新值。
      ...(current.modelOverride === session.modelOverride && current.reasoningEffort === session.reasoningEffort
        ? { modelOverride: runtime.model, reasoningEffort: runtime.reasoningEffort }
        : {}),
    }));
    this.ctx.events.emitSessionUserInput(
      session.id,
      input.prompt,
      input.attachments,
      input.workspaceFileRefs,
      input.clientUserMessageId,
    );
    if (preparing) this.ctx.events.emitSessionStatus(preparing);
    return this.executeTurn({
      sessionId: session.id,
      workspacePath: executionWorkspace,
      prompt: input.prompt,
      attachments: input.attachments,
      workspaceFileRefs: input.workspaceFileRefs,
      providerSessionId: session.providerSessionId,
      providerConfig,
      model: runtime.model,
      reasoningEffort: runtime.reasoningEffort,
    });
  }

  async updateSessionConfig(
    session: RemoteSession,
    input: SessionRuntimeConfigInput,
  ): Promise<RemoteSession | undefined> {
    const resolved = session.providerConfigId
      ? this.ctx.sessionProviderResolver?.resolveBound(session.providerConfigId)
      : undefined;
    const provider = resolved?.config;
    if (!this.ctx.piAgentClient || provider?.type !== "pi-agent" || !provider.enabled || provider.id !== session.providerConfigId) {
      throw new Error("PI Agent 会话配置不可用");
    }
    if (input.serviceTier || input.permissionMode) {
      throw new Error("PI 会话仅支持模型和推理档位配置");
    }
    const normalized = normalizeRuntimeConfig(input);
    // 省略保持当前值，null/空模型清除覆盖；清除档位后使用绑定Provider默认，不混用其他Provider默认。
    const model = input.model === undefined ? session.modelOverride : normalized.model;
    const effort = input.reasoningEffort === undefined ? session.reasoningEffort : normalized.reasoningEffort;
    await this.ctx.piAgentClient.validateSessionConfig(
      provider,
      model || provider.defaultModel,
      effort || provider.thinkingLevel || "medium",
    );
    const current = this.ctx.getSessionById(session.id);
    if (!current || current.providerConfigId !== session.providerConfigId) {
      throw new Error("PI Agent 会话配置不可用");
    }
    const latestProvider = this.ctx.sessionProviderResolver?.resolveBound(session.providerConfigId!)?.config;
    if (
      latestProvider?.type !== "pi-agent"
      || !latestProvider.enabled
      || latestProvider.updatedAt !== provider.updatedAt
    ) {
      throw new Error("PI Provider配置已变化，请重新保存");
    }
    const updated = this.ctx.sessionStore.updateSession(session.id, (latest) => ({
      ...latest,
      modelOverride: model,
      modelLabel: model || provider.defaultModel,
      reasoningEffort: effort,
      lastUpdatedAt: nowIso(),
    }));
    // 只更新会话默认；在途SDK、steer/followUp与审批均保持原快照，终态不被覆盖。
    if (updated) this.ctx.events.emitSessionStatus(updated);
    return updated;
  }

  completeTurn(
    session: RemoteSession,
    turnId: string,
    status: "completed" | "failed" | "cancelled",
  ): void {
    this.turnStates.set(session.id, { id: turnId, completed: true });
    const startedMs = Date.parse(session.lastTurnStartedAt ?? "");
    this.ctx.events.emitSessionOutput({
      sessionId: session.id,
      stream: "event",
      eventType: "turn/completed",
      chunk: "",
      jsonPayload: {
        sourceProvider: "pi-agent",
        turnId,
        turn: {
          id: turnId,
          status,
          ...(Number.isFinite(startedMs) ? { durationMs: Math.max(0, Date.now() - startedMs) } : {}),
        },
      },
    });
  }

  handleRuntimeEvent(event: PiAgentRuntimeEvent): void {
    const session = this.ctx.sessionStore.getSessionById(event.sessionId);
    if (!session) return;

    switch (event.type) {
      case "started":
        this.beginTurn(event.sessionId, event);
        break;
      case "status": {
        if (!session.activeTurnId || !isActiveSessionStatus(session.status)) break;
        const status = event.status === "running" ? "running" : "idle";
        const updated = this.ctx.sessionStore.updateSession(
          event.sessionId,
          (s) => ({
            ...s,
            status: status as RemoteSession["status"],
            lastUpdatedAt: nowIso(),
          }),
        );
        if (updated) this.ctx.events.emitSessionStatus(updated);
        break;
      }
      case "approval-requested": {
        const scope = event.approvalScope && /^[a-f0-9]{64}$/.test(event.approvalScope)
          ? event.approvalScope
          : undefined;
        const legacyRequestMethod = `pi-agent/${event.toolName}/${scope ?? event.backendRequestId}`;
        // Provider 绑定缺失或运行快照不匹配时保持旧精确范围，不能退化成跨Provider工具授权。
        const method = (!event.providerConfigId || event.providerConfigId === session.providerConfigId)
          ? piApprovalMethod(session.providerConfigId, event.toolName)
          : undefined;
        const requestMethod = method ?? legacyRequestMethod;
        const matchedRule = sessionTypeOf(session) === "assistant"
          ? undefined
          : (
              this.ctx.approvalStore.findMatchingRule({ workspacePath: session.workspacePath, requestMethod })
              ?? (scope
                ? this.ctx.approvalStore.findMatchingRule({ workspacePath: session.workspacePath, requestMethod: legacyRequestMethod })
                : undefined)
            );
        const delegation = matchedRule
          ? { action: "none" as const }
          : evaluateDelegatedApproval(session, {
              requestMethod,
              toolKind: event.toolName,
              summary: `PI Agent ${event.toolName} 请求授权`,
              command: event.command,
            });
        // 运行时确认接收后才记为自动批准，超时/取消不能伪装成策略放行成功。
        const shouldAutoApprove = Boolean(matchedRule) || delegation.action === "auto-approve";
        const autoApproved = Boolean(
          shouldAutoApprove && this.ctx.piAgentClient?.resolvePermission(event.backendRequestId, "approved"),
        );
        const autoRejected = Boolean(
          !shouldAutoApprove
          && delegation.action === "auto-reject"
          && this.ctx.piAgentClient?.resolvePermission(event.backendRequestId, "rejected"),
        );
        const approval = this.ctx.approvalStore.createApproval({
          sessionId: session.id,
          threadId: event.providerSessionId,
          turnId: session.activeTurnId,
          itemId: event.backendRequestId,
          backendRequestId: event.backendRequestId,
          summary: `PI Agent ${event.toolName} 请求授权`,
          reason: delegation.reason ?? event.reason ?? "请确认工具执行",
          source: "event",
          requestMethod,
          command: event.command,
          rawEvent: stringifyPayload(event),
          autoApproved,
        });
        if (shouldAutoApprove) {
          const decision = autoApproved ? "approved" : "rejected";
          const resolved = this.ctx.approvalStore.resolveApproval(
            approval.id,
            decision,
            autoApproved
              ? (matchedRule ? "auto-approved-for-workspace" : delegation.decisionNote)
              : "授权请求已过期或取消",
          );
          if (resolved) this.ctx.events.emitApprovalResolved(session.id, resolved, decision);
          break;
        }
        if (autoRejected) {
          const resolved = this.ctx.approvalStore.resolveApproval(
            approval.id,
            "rejected",
            delegation.reason ?? delegation.decisionNote,
          );
          if (resolved) this.ctx.events.emitApprovalResolved(session.id, resolved, "rejected");
          break;
        }
        const waiting = this.ctx.sessionStore.updateSession(session.id, (current) => ({
          ...current,
          status: "waiting-approval",
          lastUpdatedAt: nowIso(),
        }));
        if (waiting) this.ctx.events.emitSessionStatus(waiting);
        this.ctx.events.emitApprovalRequested(session.id, approval);
        break;
      }
      case "approval-expired": {
        for (const approval of this.ctx.approvalStore.listApprovalsBySession(session.id)) {
          if (approval.status !== "pending" || approval.backendRequestId !== event.backendRequestId) continue;
          const resolved = this.ctx.approvalStore.resolveApproval(approval.id, "rejected", "授权请求已过期或取消");
          if (resolved) this.ctx.events.emitApprovalResolved(session.id, resolved, "rejected");
        }
        const updated = this.ctx.sessionStore.updateSession(session.id, (current) => ({
          ...current,
          status: current.status === "waiting-approval"
            && !this.ctx.approvalStore.listApprovalsBySession(session.id).some((a) => a.status === "pending")
            ? "running"
            : current.status,
        }));
        if (updated) this.ctx.events.emitSessionStatus(updated);
        break;
      }
      case "output": {
        const data = event.jsonPayload as Record<string, unknown> | undefined;
        if (typeof data?.turnId === "string" && session.activeTurnId && data.turnId !== session.activeTurnId) break;
        if (!session.activeTurnId && !isActiveSessionStatus(session.status)) break;
        this.ctx.touchActiveTurn(event.sessionId, session.activeTurnId);
        this.ctx.events.emitSessionOutput({
          sessionId: event.sessionId,
          stream: event.eventType.includes("command") ? "stdout" : "event",
          chunk: event.chunk,
          eventType: event.eventType,
          jsonPayload: event.jsonPayload as Record<string, unknown> | undefined,
        });
        break;
      }
      case "finished": {
        const known = this.turnStates.get(session.id);
        if (
          (session.activeTurnId && session.activeTurnId !== event.activeTurnId)
          || (known?.id === event.activeTurnId && known.completed)
          || (!session.activeTurnId && !isActiveSessionStatus(session.status) && !this.turnStartPending.has(session.id))
        ) {
          break;
        }
        const started = this.beginTurn(session.id, event) ?? session;
        const finalStatus =
          event.exitStatus === "completed" ? "completed"
            : event.exitStatus === "cancelled" ? "cancelled"
              : "failed";
        if (event.exitStatus === "error" && event.errorMessage) {
          this.ctx.events.emitSessionOutput({
            sessionId: event.sessionId,
            stream: "stderr",
            chunk: event.errorMessage,
            eventType: "error/pi-agent",
          });
        }
        const finished = this.ctx.sessionStore.updateSession(
          event.sessionId,
          (s) => ({
            ...s,
            status: finalStatus as RemoteSession["status"],
            activeTurnId: undefined,
            lastCompletedTurnId: event.activeTurnId,
            canResume: event.canResume === true,
            resumeStatus: event.canResume === true ? "resumable" : "history-only",
            finishedAt: nowIso(),
            lastTurnFinishedAt: nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        for (const approval of this.ctx.approvalStore.listApprovalsBySession(session.id)) {
          if (approval.status !== "pending") continue;
          const resolved = this.ctx.approvalStore.resolveApproval(approval.id, "rejected", "任务已结束");
          if (resolved) this.ctx.events.emitApprovalResolved(session.id, resolved, "rejected");
        }
        if (finished) {
          this.completeTurn(started, event.activeTurnId, finalStatus);
          this.ctx.events.emitSessionStatus(finished);
          this.ctx.events.emitSessionFinished(finished, null);
        }
        break;
      }
    }
  }

  private async executeTurn(
    input: Parameters<PiAgentRuntimeClient["startTurn"]>[0],
  ): Promise<RemoteSession | undefined> {
    const session = this.ctx.getSessionById(input.sessionId);
    const memoryContext = session ? memoryTurnContext(session, input.prompt, "pi-agent") : undefined;
    if (memoryContext) {
      memoryContext.learningDisabled ||= !input.providerSessionId && Boolean(session?.forkedFromSessionId);
    }
    const preparedMemory = memoryContext
      ? await prepareGatewayMemory(this.ctx.gatewayMemory, memoryContext)
      : undefined;
    const previous = this.turnStates.get(input.sessionId);
    this.turnStartPending.add(input.sessionId);
    try {
      const turn = await this.ctx.piAgentClient!.startTurn({
        ...input,
        prompt: appendGatewayMemory(input.prompt, preparedMemory),
      });
      if (memoryContext) {
        await this.ctx.recordMemoryDelivery(memoryContext, preparedMemory, turn.activeTurnId);
      }
      const observed = this.turnStates.get(input.sessionId);
      // SDK 回调可能早于 startTurn 的 Promise 返回；终态不能被元数据改回 running。
      if (observed !== previous && observed?.id === turn.activeTurnId && observed.completed) {
        return this.ctx.sessionStore.getSessionById(input.sessionId);
      }
      return this.beginTurn(input.sessionId, turn, true);
    } catch (error) {
      const current = this.ctx.sessionStore.getSessionById(input.sessionId);
      const observed = this.turnStates.get(input.sessionId);
      if (current && !(observed !== previous && observed?.completed)) {
        const turn = {
          providerSessionId: current.providerSessionId ?? "",
          activeTurnId: current.activeTurnId ?? randomUUID(),
        };
        this.beginTurn(input.sessionId, turn, true);
        this.handleRuntimeEvent({
          type: "finished",
          sessionId: input.sessionId,
          ...turn,
          exitStatus: "error",
          canResume: current.canResume,
        });
      }
      throw error;
    } finally {
      this.turnStartPending.delete(input.sessionId);
    }
  }

  private beginTurn(
    sessionId: string,
    turn: { activeTurnId: string; providerSessionId: string },
    explicit = false,
  ): RemoteSession | undefined {
    const session = this.ctx.sessionStore.getSessionById(sessionId);
    if (!session) return undefined;
    const known = this.turnStates.get(sessionId);
    if (session.activeTurnId === turn.activeTurnId && known?.id === turn.activeTurnId && !known.completed) {
      return session;
    }
    if (
      !explicit
      && (
        (session.activeTurnId && session.activeTurnId !== turn.activeTurnId)
        || (known?.id === turn.activeTurnId && known.completed)
        || (!isActiveSessionStatus(session.status) && !this.turnStartPending.has(sessionId))
      )
    ) {
      return session;
    }
    this.turnStates.set(sessionId, { id: turn.activeTurnId, completed: false });
    const started = this.ctx.sessionStore.updateSession(sessionId, (s) => ({
      ...s,
      status: "running",
      activeTurnId: turn.activeTurnId,
      ...(turn.providerSessionId ? { providerSessionId: turn.providerSessionId } : {}),
      finishedAt: undefined,
      lastTurnStartedAt: s.lastTurnStartedAt ?? nowIso(),
      lastTurnFinishedAt: undefined,
      lastUpdatedAt: nowIso(),
    }));
    this.ctx.events.emitSessionOutput({
      sessionId,
      stream: "event",
      eventType: "turn/started",
      chunk: "",
      jsonPayload: {
        sourceProvider: "pi-agent",
        turnId: turn.activeTurnId,
        turn: { id: turn.activeTurnId, status: "inProgress" },
      },
    });
    if (started) this.ctx.events.emitSessionStatus(started);
    return started;
  }
}
