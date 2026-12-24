import { randomUUID } from "node:crypto";
import { evaluateDelegatedApproval } from "../../approval-delegation-policy.js";
import { appendAttachmentPrompt } from "../../attachment.js";
import { buildDeepSeekHarnessPromptContent } from "../../deepseek-harness-prompt.js";
import type { DeepSeekHarnessRuntimeEvent } from "../../deepseek-harness-runtime-client.js";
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
} from "../../session.js";
import { appendWorkspaceFileReferencePrompt } from "../../workspace-file.js";
import type { SessionManagerContext } from "../session-manager-context.js";
import type {
  ContinueSessionRequest,
  StartSessionRequest,
} from "../session-manager-types.js";
import {
  compactErrorMessage,
  isRecord,
  stringifyPayload,
} from "../session-payload-helpers.js";
import {
  createSessionTitle,
  getProviderSessionId,
  isRemoteDeepSeekProviderConfig,
  mergePastProviderSessionIds,
  mergeRuntimeConfig,
  normalizeLatestPrompt,
  normalizeRuntimeConfig,
  nowIso,
  resolveSupportedReasoningEffort,
} from "../session-runtime-config.js";

/**
 * DeepSeek Harness 运行时桥接层：负责启动、续跑、Preset 解析与事件投影。
 */
export class DeepSeekRuntimeBridge {
  constructor(private readonly ctx: SessionManagerContext) {}

  async startSession(input: StartSessionRequest): Promise<RemoteSession> {
    if (!this.ctx.deepseekHarnessClient) {
      throw new Error("DeepSeek Harness provider 未配置");
    }

    const sessionId = input.draftSessionId ?? randomUUID();
    const sessionType = parseSessionType(input.sessionType);
    const executionWorkspace = sessionType === "assistant"
      ? await this.ctx.assistantSessionRuntime.ensureWorkspace(sessionId)
      : (input.workspacePath ?? process.cwd());
    const runtimeConfig = normalizeRuntimeConfig(input.runtimeConfig);
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.ctx.runtimeModelCapabilities,
      "deepseek-harness",
      runtimeConfig.model,
      runtimeConfig.reasoningEffort,
      true,
      input.providerConfigId,
    );
    const permissionMode = sessionType === "assistant" ? "ask" : (runtimeConfig.permissionMode ?? "ask");
    const remoteProvider = isRemoteDeepSeekProviderConfig(input.providerConfig);
    const createdAt = nowIso();

    const session: RemoteSession = {
      id: sessionId,
      provider: "deepseek-harness",
      providerConfigId: input.providerConfigId,
      providerDisplayName: input.providerDisplayName,
      sessionType,
      agentPreset: input.agentPreset,
      title: createSessionTitle(input),
      latestPrompt: normalizeLatestPrompt(input.prompt),
      workspacePath: sessionType === "assistant" ? "" : executionWorkspace,
      ...(sessionType === "assistant" ? { assistantWorkspacePath: executionWorkspace } : {}),
      status: "starting",
      canResume: remoteProvider,
      resumeStatus: remoteProvider ? "resumable" : undefined,
      command: "dsh",
      args: [],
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
      modelProvider: "DeepSeek",
      modelOverride: runtimeConfig.model,
      modelLabel: runtimeConfig.model,
      reasoningEffort: runtimeConfig.reasoningEffort,
      permissionMode,
      createdAt,
      lastUpdatedAt: createdAt,
    };

    this.ctx.sessionStore.saveSession(session);
    this.ctx.events.emitSessionStarted(session);
    this.ctx.events.emitSessionUserInput(sessionId, input.prompt, input.attachments, input.workspaceFileRefs);

    const memoryContext = memoryTurnContext(session, input.prompt, "deepseek-harness");
    memoryContext.learningDisabled ||= Boolean(input.forkedFromSessionId);
    const preparedMemory = await prepareGatewayMemory(this.ctx.gatewayMemory, memoryContext);
    const hiddenPrefix = input.hiddenInstructions?.trim();
    const baseDeepSeekPrompt = appendGatewayMemory(await appendWorkspaceFileReferencePrompt(
      appendAttachmentPrompt(input.prompt, input.attachments ?? []), executionWorkspace, input.workspaceFileRefs ?? []), preparedMemory);
    const providerPrompt = hiddenPrefix ? `${hiddenPrefix}\n\n${baseDeepSeekPrompt}` : baseDeepSeekPrompt;
    const content = await buildDeepSeekHarnessPromptContent(providerPrompt, input.attachments ?? []);
    const turn = await this.ctx.deepseekHarnessClient
      .startTurn({
        sessionId,
        workspacePath: executionWorkspace,
        prompt: providerPrompt,
        model: runtimeConfig.model,
        reasoningEffort: runtimeConfig.reasoningEffort,
        agentPreset: input.agentPreset,
        permissionMode,
        skillName: input.skillName,
        content,
        providerConfig:
          input.providerConfig?.type === "deepseek-harness"
            ? input.providerConfig
            : undefined,
      })
      .catch((error: unknown) => {
        const failedSession = this.ctx.sessionStore.updateSession(
          sessionId,
          (s) => ({
            ...s,
            status: "failed" as const,
            finishedAt: nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (failedSession) {
          this.ctx.events.emitSessionStatus(failedSession);
          this.ctx.events.emitSessionFinished(failedSession, null);
        }
        throw error;
      });

    const resolvedAgentPreset = turn.agentPreset ?? input.agentPreset;
    const agentPresetName = await this.resolveAgentPresetName(
      input.providerConfig?.type === "deepseek-harness"
        ? input.providerConfig
        : undefined,
      resolvedAgentPreset,
    );

    const runningSession = this.ctx.sessionStore.updateSession(
      sessionId,
      (s) => ({
        ...s,
        status: "running" as const,
        providerSessionId: turn.providerSessionId,
        activeTurnId: turn.activeTurnId,
        agentPreset: resolvedAgentPreset,
        agentPresetName,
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
    input: ContinueSessionRequest,
    providerConfig?: Extract<StoredProviderConfig, { type: "deepseek-harness" }>,
  ): Promise<RemoteSession | undefined> {
    if (!this.ctx.deepseekHarnessClient) {
      throw new Error("DeepSeek Harness provider 未配置");
    }

    const runtimeConfig = mergeRuntimeConfig(session, input.runtimeConfig);
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.ctx.runtimeModelCapabilities,
      "deepseek-harness",
      runtimeConfig.model ?? session.modelLabel,
      runtimeConfig.reasoningEffort,
      true,
      session.providerConfigId,
    );
    const attachments = input.attachments ?? [];
    const workspaceFileRefs = input.workspaceFileRefs ?? [];
    let providerPrompt = appendAttachmentPrompt(input.prompt, attachments);
    const executionWorkspace = sessionTypeOf(session) === "assistant"
      ? await this.ctx.assistantSessionRuntime.ensureWorkspace(
          session.id,
          { existingSession: true, persistedWorkspacePath: session.assistantWorkspacePath },
        )
      : session.workspacePath;
    if (sessionTypeOf(session) === "development") {
      providerPrompt = await appendWorkspaceFileReferencePrompt(
        providerPrompt,
        executionWorkspace,
        workspaceFileRefs,
      );
    }

    const memoryContext = memoryTurnContext(
      session,
      input.prompt,
      "deepseek-harness",
      input.clientUserMessageId,
    );
    const preparedMemory = await prepareGatewayMemory(this.ctx.gatewayMemory, memoryContext);
    providerPrompt = appendGatewayMemory(providerPrompt, preparedMemory);
    const previousProviderSessionId = getProviderSessionId(session);
    const content = await buildDeepSeekHarnessPromptContent(
      providerPrompt,
      attachments,
    );
    const turn = await this.ctx.deepseekHarnessClient.startTurn({
      sessionId: session.id,
      workspacePath: executionWorkspace,
      prompt: providerPrompt,
      model: runtimeConfig.model,
      reasoningEffort: runtimeConfig.reasoningEffort,
      providerSessionId: previousProviderSessionId,
      permissionMode: runtimeConfig.permissionMode ?? "ask",
      skillName: input.skillName,
      content,
      providerConfig,
    });

    const latestPrompt = normalizeLatestPrompt(input.prompt);
    this.ctx.events.emitSessionUserInput(
      session.id,
      input.prompt,
      attachments,
      workspaceFileRefs,
    );

    const runningSession = this.ctx.sessionStore.updateSession(
      session.id,
      (existingSession) => ({
        ...existingSession,
        title: latestPrompt ?? existingSession.title,
        pastProviderSessionIds: mergePastProviderSessionIds(
          existingSession.pastProviderSessionIds,
          previousProviderSessionId,
          turn.providerSessionId,
        ),
        providerSessionId: turn.providerSessionId,
        status: "running",
        activeTurnId: turn.activeTurnId,
        latestPrompt: latestPrompt ?? existingSession.latestPrompt,
        canResume: true,
        resumeStatus: "resumable",
        resumeFailureReason: undefined,
        modelOverride: runtimeConfig.model,
        modelLabel: runtimeConfig.model ?? existingSession.modelLabel,
        reasoningEffort: runtimeConfig.reasoningEffort,
        serviceTier: runtimeConfig.serviceTier ?? undefined,
        permissionMode: runtimeConfig.permissionMode,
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

  handleRuntimeEvent(event: DeepSeekHarnessRuntimeEvent): void {
    const session = this.ctx.sessionStore.getSessionById(event.sessionId);
    if (!session) return;

    switch (event.type) {
      case "started":
      case "status": {
        const status = event.type === "started"
          ? "running"
          : event.status === "running"
            ? "running"
            : "idle";
        const updated = this.ctx.sessionStore.updateSession(
          event.sessionId,
          (s) => ({
            ...s,
            status: status as RemoteSession["status"],
            ...(event.type === "started"
              ? {
                  providerSessionId: event.providerSessionId,
                  activeTurnId: event.activeTurnId,
                }
              : {}),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (updated) this.ctx.events.emitSessionStatus(updated);
        break;
      }
      case "output":
        this.ctx.touchActiveTurn(
          event.sessionId,
          isRecord(event.jsonPayload) && typeof event.jsonPayload.turnId === "string"
            ? event.jsonPayload.turnId
            : undefined,
        );
        this.ctx.events.emitSessionOutput({
          sessionId: event.sessionId,
          stream: event.eventType.includes("command") ? "stdout" : "event",
          chunk: event.chunk,
          eventType: event.eventType,
          jsonPayload: event.jsonPayload as Record<string, unknown> | undefined,
        });
        break;
      case "approval-requested": {
        const requestMethod = `deepseek-harness/${event.toolName}`;
        const isAssistant = sessionTypeOf(session) === "assistant";
        const priorApproved = isAssistant
          ? undefined
          : this.ctx.approvalStore
              .listApprovalsBySession(session.id)
              .find(
                (approval) =>
                  approval.status === "approved" &&
                  approval.requestMethod === requestMethod,
              );
        const matchedRule = isAssistant
          ? undefined
          : this.ctx.approvalStore.findMatchingRule({
              workspacePath: session.workspacePath,
              requestMethod,
              command: event.command,
            });
        const delegation = matchedRule || priorApproved
          ? { action: "none" as const }
          : evaluateDelegatedApproval(session, {
              requestMethod,
              toolKind: event.toolName,
              summary: `DeepSeek Harness ${event.toolName} 请求授权`,
              command: event.command,
            });
        const approval = this.ctx.approvalStore.createApproval({
          sessionId: session.id,
          threadId: event.providerSessionId,
          turnId: session.activeTurnId,
          itemId: event.backendRequestId,
          backendRequestId: event.backendRequestId,
          summary: `DeepSeek Harness ${event.toolName} 请求授权`,
          reason: delegation.reason ?? event.reason ?? "DeepSeek Harness 请求人工授权",
          source: "event",
          requestMethod,
          command: event.command,
          rawEvent: stringifyPayload(event),
          autoApproved:
            matchedRule != null
            || priorApproved != null
            || delegation.action === "auto-approve",
        });

        if (matchedRule || priorApproved || delegation.action === "auto-approve") {
          void Promise.resolve(
            this.ctx.deepseekHarnessClient?.resolvePermission(
              event.backendRequestId,
              "approved",
            ),
          ).then((resolved) => {
            if (resolved !== true) {
              console.warn(
                `[gateway] DeepSeek Harness 自动授权请求已失效: sessionId=${session.id}`,
              );
            }
          }).catch((error: unknown) => {
            console.warn(
              `[gateway] DeepSeek Harness 自动授权响应失败: sessionId=${session.id} error=${compactErrorMessage(error)}`,
            );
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
          break;
        }

        if (delegation.action === "auto-reject") {
          void Promise.resolve(
            this.ctx.deepseekHarnessClient?.resolvePermission(
              event.backendRequestId,
              "rejected",
            ),
          ).catch(() => undefined);
          const resolvedApproval =
            this.ctx.approvalStore.resolveApproval(
              approval.id,
              "rejected",
              delegation.reason ?? delegation.decisionNote,
            ) ?? approval;
          this.ctx.events.emitApprovalResolved(session.id, resolvedApproval, "rejected");
          break;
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
        break;
      }
      case "finished": {
        const finalStatus =
          event.exitStatus === "completed" ? "completed"
            : event.exitStatus === "cancelled" ? "cancelled"
              : "failed";
        if (event.exitStatus === "error" && event.errorMessage) {
          this.ctx.events.emitSessionOutput({
            sessionId: event.sessionId,
            stream: "stderr",
            chunk: event.errorMessage,
            eventType: "error/deepseek-harness",
          });
        }
        const finished = this.ctx.sessionStore.updateSession(
          event.sessionId,
          (s) => ({
            ...s,
            providerSessionId: event.providerSessionId,
            status: finalStatus as RemoteSession["status"],
            activeTurnId: undefined,
            finishedAt: nowIso(),
            lastTurnFinishedAt: nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (finished) {
          this.ctx.events.emitSessionStatus(finished);
          this.ctx.events.emitSessionFinished(finished, null);
        }
        break;
      }
    }
  }

  private async resolveAgentPresetName(
    providerConfig: Extract<StoredProviderConfig, { type: "deepseek-harness" }> | undefined,
    agentPreset: string | undefined,
  ): Promise<string | undefined> {
    if (!providerConfig || !agentPreset || !this.ctx.deepseekHarnessClient) {
      return undefined;
    }
    try {
      const catalog = await this.ctx.deepseekHarnessClient.listAgentPresets(providerConfig);
      return catalog.presets.find((preset) => preset.id === agentPreset)?.name;
    } catch {
      // Preset 名称仅用于展示；会话已经由 Harness 创建成功时不能因目录刷新失败而回滚。
      return undefined;
    }
  }
}
