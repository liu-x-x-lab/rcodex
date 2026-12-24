import { actionMcpServers } from "../../botgroup/botgroup-action-tool-policy.js";
import { randomUUID } from "node:crypto";
import { evaluateDelegatedApproval } from "../../approval-delegation-policy.js";
import { appendAttachmentPrompt } from "../../attachment.js";
import {
  ClaudeSteerUnavailableError,
  type ClaudeRuntimeEvent,
} from "../../claude-code-runtime-client.js";
import {
  appendGatewayMemory,
  memoryTurnContext,
  prepareGatewayMemory,
} from "../../gateway-memory-runtime.js";
import type { StoredProviderConfig } from "../../provider-config.js";
import {
  parseSessionType,
  sessionTypeOf,
  type RemoteSession,
  type SessionAttachment,
} from "../../session.js";
import {
  isBrowserToolEligibleSession,
  isBrowserToolEligibleStart,
  type BrowserToolScopeContext,
} from "../../computer-use/browser-tool-policy.js";
import { prepareWorkspaceDirectory } from "../../workspace-directory.js";
import {
  appendWorkspaceFileReferencePrompt,
  type WorkspaceFileReference,
} from "../../workspace-file.js";
import type { SessionManagerContext } from "../session-manager-context.js";
import {
  SessionActionUnavailableError,
  type SessionRuntimeConfigInput,
  type StartSessionRequest,
} from "../session-manager-types.js";
import {
  approvalPermissionMetadataFromRawEvent,
  stringifyPayload,
} from "../session-payload-helpers.js";
import {
  assertServiceTierSupported,
  createSessionTitle,
  getProviderSessionId,
  mergePastProviderSessionIds,
  mergeRuntimeConfig,
  normalizeLatestPrompt,
  normalizeRuntimeConfig,
  nowIso,
  resolveSupportedReasoningEffort,
} from "../session-runtime-config.js";

/**
 * Claude Code 运行时桥接层：负责启动、续跑、插话、审批恢复与事件投影。
 */
export class ClaudeRuntimeBridge {
  constructor(private readonly ctx: SessionManagerContext) {}

  private async resolveTurnMcpServers(
    sessionId: string,
    memoryToolsEnabled: boolean,
    memoryContext?: StartSessionRequest["memoryContext"],
    browserEligible = false,
    browserContext?: BrowserToolScopeContext,
  ) {
    const pluginServers =
      this.ctx.runtimeCapabilityAggregator?.getActiveMcpServers({ runtime: "claude" }).claudeServers
      ?? this.ctx.userPluginManager?.getActiveMcpServers().claudeServers
      ?? {};
    const memoryServers = memoryToolsEnabled && this.ctx.memoryToolPolicy
      ? this.ctx.memoryToolPolicy.claudeMcpServers(sessionId, memoryContext)
      : {};
    const browserServers = browserEligible && this.ctx.browserToolPolicy
      ? await this.ctx.browserToolPolicy.claudeMcpServers(sessionId, browserContext)
      : {};
    const merged = { ...pluginServers, ...memoryServers, ...browserServers, ...actionMcpServers(sessionId) };
    return Object.keys(merged).length > 0 ? merged : undefined;
  }

  async startSession(input: StartSessionRequest): Promise<RemoteSession> {
    if (!this.ctx.claudeCodeClient) {
      throw new Error("Claude Code provider 未启用");
    }
    const sessionType = parseSessionType(input.sessionType);
    if (sessionType !== "assistant" && !input.workspacePath?.trim()) {
      throw new Error("workspace_required");
    }
    const runtimeConfig = normalizeRuntimeConfig(input.runtimeConfig);
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.ctx.runtimeModelCapabilities,
      "claude-code",
      runtimeConfig.model,
      runtimeConfig.reasoningEffort,
      true,
      input.providerConfigId,
    );
    await assertServiceTierSupported(
      this.ctx.runtimeModelCapabilities,
      "claude-code",
      runtimeConfig.model,
      runtimeConfig.serviceTier,
    );
    const sessionId = input.draftSessionId ?? randomUUID();
    const executionWorkspace = sessionType === "assistant"
      ? await this.ctx.assistantSessionRuntime.ensureWorkspace(sessionId)
      : await prepareWorkspaceDirectory(
          input.workspacePath ?? "",
          this.ctx.config.allowedFilesystemRoots,
        );
    const createdAt = nowIso();
    const session: RemoteSession = {
      id: sessionId,
      provider: "claude-code",
      providerConfigId: input.providerConfigId,
      providerDisplayName: input.providerDisplayName,
      sessionType,
      title: createSessionTitle(input),
      latestPrompt: normalizeLatestPrompt(input.prompt),
      workspacePath: sessionType === "assistant" ? "" : executionWorkspace,
      ...(sessionType === "assistant" ? { assistantWorkspacePath: executionWorkspace } : {}),
      status: "starting",
      canResume: true,
      resumeStatus: "resumable",
      command: this.ctx.config.claudeCommand,
      args: ["agent-sdk", "query"],
      prompt: input.prompt,
      scheduleId: input.scheduleId,
      scheduleRunId: input.scheduleRunId,
      ...(input.memoryToolsEnabled === true ? { memoryToolsEnabled: true } : {}),
      ...(input.memoryMode ? { memoryMode: input.memoryMode } : {}),
      ...(input.approvalDelegationPolicy
        ? { approvalDelegationPolicy: input.approvalDelegationPolicy }
        : {}),
      ...(input.internalOrigin ? { internalOrigin: input.internalOrigin } : {}),
      hiddenAt: input.hiddenAt,
      forkedFromSessionId: input.forkedFromSessionId,
      modelProvider: "Anthropic",
      modelOverride: runtimeConfig.model,
      modelLabel:
        runtimeConfig.model ?? (this.ctx.config.claudeDefaultModel || undefined),
      reasoningEffort: runtimeConfig.reasoningEffort,
      createdAt,
      lastUpdatedAt: createdAt,
    };

    this.ctx.sessionStore.saveSession(session);
    this.ctx.events.emitSessionStarted(session);

    const memoryContext = memoryTurnContext(session, input.prompt, "claude-code");
    memoryContext.learningDisabled ||= Boolean(input.forkedFromSessionId);
    const preparedMemory = await prepareGatewayMemory(this.ctx.gatewayMemory, memoryContext);
    const generatedImageSnapshot = this.ctx.generatedImageCollector.snapshot();
    const hiddenPrefix = input.hiddenInstructions?.trim();
    const claudePrompt = appendGatewayMemory(await appendWorkspaceFileReferencePrompt(
      appendAttachmentPrompt(input.prompt, input.attachments ?? []), executionWorkspace, input.workspaceFileRefs ?? []), preparedMemory);
    const mcpServers = await this.resolveTurnMcpServers(
      sessionId,
      input.memoryToolsEnabled === true,
      input.memoryContext,
      isBrowserToolEligibleStart(input),
      {
        ...(input.browserContext ?? {}),
        ...(input.providerConfig?.id ? { providerConfigId: input.providerConfig.id } : {}),
        ...(runtimeConfig.model ? { model: runtimeConfig.model } : {}),
      },
    );
    const turn = await this.ctx.claudeCodeClient
      .startTurn({
        sessionId,
        workspacePath: executionWorkspace,
        prompt: hiddenPrefix ? `${hiddenPrefix}\n\n${claudePrompt}` : claudePrompt,
        model: runtimeConfig.model,
        reasoningEffort: runtimeConfig.reasoningEffort,
        ...(mcpServers ? { mcpServers } : {}),
        providerConfig:
          input.providerConfig?.type === "claude-code"
            ? input.providerConfig
            : undefined,
      })
      .catch((error: unknown) => {
        const failedSession = this.ctx.sessionStore.updateSession(
          sessionId,
          (existingSession) => ({
            ...existingSession,
            status: "failed",
            activeTurnId: undefined,
            canResume: true,
            resumeStatus: "resumable",
            finishedAt: nowIso(),
            lastTurnFinishedAt: nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (failedSession) {
          this.ctx.events.emitSessionStatus(failedSession);
          this.ctx.events.emitSessionFinished(failedSession, 1);
        }
        throw error;
      });
    this.ctx.generatedImages.rememberSnapshot(
      sessionId,
      turn.activeTurnId,
      generatedImageSnapshot,
    );
    this.ctx.events.emitSessionUserInput(sessionId, input.prompt, input.attachments, input.workspaceFileRefs);

    const runningSession = this.ctx.sessionStore.updateSession(
      sessionId,
      (existingSession) => ({
        ...existingSession,
        pastProviderSessionIds: mergePastProviderSessionIds(
          existingSession.pastProviderSessionIds,
          existingSession.providerSessionId,
          turn.providerSessionId,
        ),
        providerSessionId: turn.providerSessionId,
        status: "running",
        activeTurnId: turn.activeTurnId,
        startedAt: nowIso(),
        lastTurnStartedAt: nowIso(),
        lastUpdatedAt: nowIso(),
      }),
    );

    if (runningSession) {
      this.ctx.events.emitSessionStatus(runningSession);
    }

    // 记忆持久化期间可能收到终态，返回存储中的最新状态，避免复活会话。
    await this.ctx.recordMemoryDelivery(memoryContext, preparedMemory, turn.activeTurnId);
    return this.ctx.getSessionById(sessionId) ?? session;
  }

  async continueSession(
    session: RemoteSession,
    prompt: string,
    attachments: SessionAttachment[],
    workspaceFileRefs: WorkspaceFileReference[],
    inputRuntimeConfig?: SessionRuntimeConfigInput,
    providerConfig?: Extract<StoredProviderConfig, { type: "claude-code" }>,
  ): Promise<RemoteSession | undefined> {
    if (!this.ctx.claudeCodeClient) {
      throw new Error("Claude Code provider 未启用");
    }
    if (inputRuntimeConfig?.permissionMode) {
      throw new Error("Claude Code 会话不支持 Codex 权限模式");
    }

    const runtimeConfig = mergeRuntimeConfig(session, inputRuntimeConfig);
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.ctx.runtimeModelCapabilities,
      "claude-code",
      runtimeConfig.model ?? session.modelLabel,
      runtimeConfig.reasoningEffort,
      true,
      session.providerConfigId,
    );
    await assertServiceTierSupported(
      this.ctx.runtimeModelCapabilities,
      "claude-code",
      runtimeConfig.model ?? session.modelLabel,
      runtimeConfig.serviceTier,
    );
    const workspacePath = sessionTypeOf(session) === "assistant"
      ? await this.ctx.assistantSessionRuntime.ensureWorkspace(
          session.id,
          { existingSession: true, persistedWorkspacePath: session.assistantWorkspacePath },
        )
      : await prepareWorkspaceDirectory(
          session.workspacePath,
          this.ctx.config.allowedFilesystemRoots,
        );
    const memoryContext = memoryTurnContext(session, prompt, "claude-code");
    const preparedMemory = await prepareGatewayMemory(this.ctx.gatewayMemory, memoryContext);
    const generatedImageSnapshot = this.ctx.generatedImageCollector.snapshot();
    const mcpServers = await this.resolveTurnMcpServers(
      session.id,
      session.memoryToolsEnabled === true,
      undefined,
      isBrowserToolEligibleSession(session),
      {
        ...(session.providerConfigId ? { providerConfigId: session.providerConfigId } : {}),
        ...(runtimeConfig.model ?? session.modelOverride ? { model: runtimeConfig.model ?? session.modelOverride } : {}),
      },
    );
    const turn = await this.ctx.claudeCodeClient.startTurn({
      sessionId: session.id,
      providerSessionId: session.providerSessionId,
      workspacePath,
      prompt: appendGatewayMemory(
        await appendWorkspaceFileReferencePrompt(
          await this.ctx.handoffs.firstPrompt(session, appendAttachmentPrompt(prompt, attachments)),
          workspacePath,
          workspaceFileRefs,
        ),
        preparedMemory,
      ),
      model: runtimeConfig.model,
      reasoningEffort: runtimeConfig.reasoningEffort,
      ...(mcpServers ? { mcpServers } : {}),
      providerConfig,
    });
    if (session.handoffPending) {
      this.ctx.sessionStore.updateSession(session.id, (current) => ({
        ...current,
        handoffPending: false,
      }));
    }
    this.ctx.generatedImages.rememberSnapshot(
      session.id,
      turn.activeTurnId,
      generatedImageSnapshot,
    );

    this.ctx.events.emitSessionUserInput(
      session.id,
      prompt,
      attachments,
      workspaceFileRefs,
    );

    const latestPrompt = normalizeLatestPrompt(prompt);
    const runningSession = this.ctx.sessionStore.updateSession(
      session.id,
      (existingSession) => ({
        ...existingSession,
        title: latestPrompt ?? existingSession.title,
        pastProviderSessionIds: mergePastProviderSessionIds(
          existingSession.pastProviderSessionIds,
          existingSession.providerSessionId,
          turn.providerSessionId,
        ),
        providerSessionId: turn.providerSessionId,
        status: "running",
        activeTurnId: turn.activeTurnId,
        latestPrompt: latestPrompt ?? existingSession.latestPrompt,
        workspacePath,
        canResume: true,
        resumeStatus: "resumable",
        modelOverride: runtimeConfig.model,
        modelLabel: runtimeConfig.model ?? existingSession.modelLabel,
        reasoningEffort: runtimeConfig.reasoningEffort,
        finishedAt: undefined,
        lastTurnStartedAt: nowIso(),
        lastUpdatedAt: nowIso(),
      }),
    );

    if (runningSession) {
      this.ctx.events.emitSessionStatus(runningSession);
    }

    // 记忆持久化期间可能收到终态，返回存储中的最新状态，避免复活会话。
    await this.ctx.recordMemoryDelivery(memoryContext, preparedMemory, turn.activeTurnId);
    return this.ctx.getSessionById(session.id);
  }

  /**
   * Claude Code 插话：消息写入当前轮次的长驻 SDK 进程，不新建轮次，activeTurnId 保持不变。
   * 轮次已在收尾（输入已关闭）时返回 session_steer_unavailable，客户端可改为继续对话。
   */
  async steerSession(
    session: RemoteSession,
    prompt: string,
    providerPrompt: string,
    attachments: SessionAttachment[],
    workspaceFileRefs: WorkspaceFileReference[],
  ): Promise<RemoteSession | undefined> {
    if (!this.ctx.claudeCodeClient) {
      throw new Error("Claude Code provider 未启用");
    }
    const memoryContext = memoryTurnContext(session, prompt, "claude-code");
    const preparedMemory = await prepareGatewayMemory(this.ctx.gatewayMemory, memoryContext);
    try {
      this.ctx.claudeCodeClient.steerSession(
        session.id,
        appendGatewayMemory(providerPrompt, preparedMemory),
      );
    } catch (error) {
      if (error instanceof ClaudeSteerUnavailableError) {
        throw new SessionActionUnavailableError(
          "session_steer_unavailable",
          error.message,
          session.id,
        );
      }
      throw error;
    }
    this.ctx.events.emitSessionUserInput(session.id, prompt, attachments, workspaceFileRefs);
    await this.ctx.recordMemoryDelivery(memoryContext, preparedMemory, session.activeTurnId);

    const latestPrompt = normalizeLatestPrompt(prompt);
    return this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
      ...existingSession,
      title: latestPrompt ?? existingSession.title,
      latestPrompt: latestPrompt ?? existingSession.latestPrompt,
      lastUpdatedAt: nowIso(),
    }));
  }

  resumeAfterApproval(sessionId: string): void {
    const session = this.ctx.sessionStore.getSessionById(sessionId);
    // 并行工具可能仍在等其他授权或提问，且迟到的关闭事件不能复活终态会话。
    if (
      session?.status !== "waiting-approval"
      || this.ctx.approvalStore.listApprovalsBySession(sessionId).some((approval) => approval.status === "pending")
      || this.ctx.inputRequestStore.listBySession(sessionId).some((request) =>
        request.isBlocking && ["pending", "sending", "uncertain"].includes(request.status))
    ) {
      return;
    }
    const resumed = this.ctx.sessionStore.updateSession(sessionId, (current) => ({
      ...current,
      status: "running",
      lastUpdatedAt: nowIso(),
    }));
    if (resumed) this.ctx.events.emitSessionStatus(resumed);
  }

  handleRuntimeEvent(event: ClaudeRuntimeEvent): void {
    const session = this.ctx.getSessionById(event.sessionId);
    if (!session || session.provider !== "claude-code") {
      return;
    }

    if (event.type === "agent-runtime") {
      this.ctx.events.acceptAgentRuntimeEvent(session.id, event.event);
      return;
    }

    if (event.type === "plan") {
      this.ctx.events.emitSessionPlanUpdated({
        sessionId: session.id,
        threadId: event.providerSessionId || getProviderSessionId(session),
        turnId: event.turnId,
        explanation: event.explanation,
        steps: event.steps,
      });
      return;
    }

    if (event.type === "started") {
      this.ctx.sessionInputs.bindClaudeThread(session.id, event.providerSessionId);
      this.ctx.events.retryAgentPersistence(session.id);
      const updatedSession = this.ctx.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          pastProviderSessionIds: mergePastProviderSessionIds(
            existingSession.pastProviderSessionIds,
            existingSession.providerSessionId,
            event.providerSessionId,
          ),
          providerSessionId: event.providerSessionId,
          modelLabel: event.modelLabel ?? existingSession.modelLabel,
          lastUpdatedAt: nowIso(),
        }),
      );

      if (updatedSession) {
        this.ctx.events.emitSessionStatus(updatedSession);
      }
      return;
    }

    if (event.type === "status") {
      const waitingForInput = this.ctx.inputRequestStore.listBySession(session.id).some((request) =>
        request.transport === "claude-tool" && request.isBlocking !== false
        && ["pending", "sending", "uncertain"].includes(request.status)
        && (request.ownerTurnId ?? request.turnId) === (event.activeTurnId ?? session.activeTurnId));
      const updatedSession = this.ctx.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          pastProviderSessionIds: mergePastProviderSessionIds(
            existingSession.pastProviderSessionIds,
            existingSession.providerSessionId,
            event.providerSessionId,
          ),
          providerSessionId: event.providerSessionId,
          status: event.status === "running" && waitingForInput ? "waiting-approval" : event.status,
          activeTurnId: event.activeTurnId ?? existingSession.activeTurnId,
          modelLabel: event.modelLabel ?? existingSession.modelLabel,
          lastUpdatedAt: nowIso(),
        }),
      );

      if (updatedSession) {
        this.ctx.events.emitSessionStatus(updatedSession);
      }
      return;
    }

    if (event.type === "output") {
      // 旧 session-output 管道继续保留：App 和不支持 timeline 的客户端仍依赖它。
      // Console 前端在 timeline 数据存在时会自动优先使用 timeline 渲染。
      // 子任务统计可能迟于下一轮到达，只更新统计，不能回拨父会话的活动轮次。
      if (event.eventType !== "claude-code/toolSnapshot") {
        this.ctx.touchActiveTurn(session.id, String(event.jsonPayload.turnId ?? ""));
      }
      const jsonPayload = this.ctx.generatedImages.appendToAgentMessage(
        session,
        event.eventType,
        event.jsonPayload,
      );
      this.ctx.events.emitSessionOutput({
        sessionId: session.id,
        stream: "event",
        chunk: event.chunk,
        format: "jsonl",
        eventType: event.eventType,
        jsonPayload,
      });
      return;
    }

    if (event.type === "subagent-output") {
      this.ctx.subagents.emitOutput({
        sessionId: session.id,
        threadId: event.threadId,
        agentId: event.agentId,
        stream: "event",
        format: "jsonl",
        eventType: event.eventType,
        chunk: stringifyPayload(event.jsonPayload),
        jsonPayload: event.jsonPayload,
      });
      return;
    }

    if (event.type === "subagent") {
      // 复用 Codex 的子 Agent 快照管道：合并、去重、持久化和 WS 下发保持一致，
      // App 与 Console 的子 Agent 列表因此对两种 Provider 走同一套数据。
      const { update } = event;
      const existing = this.ctx.subagents.getSnapshot(session.id)
        ?.agents.find((agent) => agent.id === update.agentId);
      const updatedAt = nowIso();
      this.ctx.subagents.emitUpdated({
        sessionId: session.id,
        threadId: event.providerSessionId,
        turnId: event.turnId,
        parentWaiting: false,
        agents: [{
          id: update.agentId,
          ...(update.threadId ? { threadId: update.threadId } : {}),
          parentTurnId: update.parentTurnId,
          originToolCallId: update.originToolCallId,
          name: update.name ?? existing?.name ?? `Agent ${update.agentId.slice(0, 6)}`,
          status: update.status,
          ...(update.role ? { role: update.role } : {}),
          ...(update.task ? { task: update.task } : {}),
          ...(update.summary ? { summary: update.summary } : {}),
          ...(update.result ? { result: update.result } : {}),
          ...(update.error ? { error: update.error } : {}),
          toolCallCount: update.toolCallCount,
          turnId: event.turnId,
          activityType: update.activityType,
          activitySummary: update.activitySummary,
          lastActivityAt: updatedAt,
          updatedAt,
        }],
      });
      return;
    }

    if (event.type === "input-requested") {
      // 旧轮次或终态的迟到问题不能回拨活动轮次；启动中的首个问题允许绑定轮次。
      if (
        !["starting", "running", "waiting-approval"].includes(session.status)
        || (session.activeTurnId && session.activeTurnId !== event.turnId)
      ) {
        this.ctx.claudeCodeClient?.resolveInput(session.id, event.turnId, event.backendRequestId, {}, [], true);
        return;
      }
      const request = this.ctx.sessionInputs.receiveRpc(session.id, event.backendRequestId, {
        threadId: getProviderSessionId(session),
        turnId: event.turnId,
        itemId: event.toolUseId,
        questions: event.questions,
      }, "claude-tool");
      if (request?.status === "pending") {
        const waiting = this.ctx.sessionStore.updateSession(session.id, (current) => ({
          ...current,
          status: "waiting-approval",
          activeTurnId: event.turnId,
          lastUpdatedAt: nowIso(),
        }));
        if (waiting) this.ctx.events.emitSessionStatus(waiting);
      }
      return;
    }
    if (event.type === "input-closed") {
      this.ctx.sessionInputs.resolveNative(session.id, event.backendRequestId);
      return;
    }
    if (event.type === "approval-closed") {
      for (const approval of this.ctx.approvalStore.listApprovalsBySession(session.id)) {
        if (approval.status !== "pending" || approval.backendRequestId !== event.backendRequestId) continue;
        const resolved = this.ctx.approvalStore.resolveApproval(approval.id, "rejected", "授权请求已过期或取消");
        if (resolved) this.ctx.events.emitApprovalResolved(session.id, resolved, "rejected");
      }
      this.resumeAfterApproval(session.id);
      return;
    }
    if (event.type === "approval-requested") {
      // 到达 canUseTool 的动作默认呈现人工授权卡；仅当 Bot 托管/只读巡检策略命中时按分级策略自动代答。
      const requestMethod = `claude/tool/${event.toolName}`;
      const delegation = evaluateDelegatedApproval(session, {
        requestMethod,
        toolKind: event.toolName,
        summary: event.summary,
        command: event.command,
      });
      const autoApproved =
        delegation.action === "auto-approve"
        && Boolean(this.ctx.claudeCodeClient?.resolvePermission(event.backendRequestId, "approved", false));
      const autoRejected =
        !autoApproved
        && delegation.action === "auto-reject"
        && Boolean(this.ctx.claudeCodeClient?.resolvePermission(event.backendRequestId, "rejected", false));
      const approval = this.ctx.approvalStore.createApproval({
        sessionId: session.id,
        threadId: event.providerSessionId,
        turnId: event.turnId,
        itemId: typeof event.rawEvent.toolUseId === "string"
          ? event.rawEvent.toolUseId
          : event.backendRequestId,
        backendRequestId: event.backendRequestId,
        summary: event.summary,
        reason: delegation.reason ?? event.reason,
        source: "event",
        requestMethod,
        command: event.command,
        cwd: event.cwd,
        permissionMetadata: approvalPermissionMetadataFromRawEvent(event.rawEvent),
        rawEvent: stringifyPayload(event.rawEvent),
        autoApproved,
      });

      if (autoApproved || autoRejected) {
        const decision = autoApproved ? "approved" : "rejected";
        const resolved = this.ctx.approvalStore.resolveApproval(
          approval.id,
          decision,
          autoApproved ? delegation.decisionNote : (delegation.reason ?? delegation.decisionNote),
        );
        if (resolved) this.ctx.events.emitApprovalResolved(session.id, resolved, decision);
        this.resumeAfterApproval(session.id);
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

    if (event.type === "finished") {
      this.ctx.events.clearRuntimeTimelineProjection(session.id);
      const completedTurnId = event.turnId ?? session.activeTurnId;
      const finishedSession = this.ctx.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          providerSessionId: event.providerSessionId,
          status: event.status,
          lastCompletedTurnId: event.status === "completed"
            ? event.turnId ?? existingSession.activeTurnId
            : existingSession.lastCompletedTurnId,
          activeTurnId: undefined,
          finishedAt: nowIso(),
          lastTurnFinishedAt: nowIso(),
          lastUpdatedAt: nowIso(),
          exitCode: event.exitCode,
        }),
      );

      if (finishedSession) {
        if (event.status === "completed") {
          this.ctx.events.emitCompletedSessionPlanIfNeeded(
            session.id,
            completedTurnId,
          );
        }
        this.ctx.events.emitSessionStatus(finishedSession);
        this.ctx.events.emitSessionFinished(finishedSession, event.exitCode);
      }
    }
  }
}
