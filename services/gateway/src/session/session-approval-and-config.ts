import { answerMcpApproval, MCP_REQUEST } from "./runtimes/codex-mcp-approval.js";
import type {
  ApprovalDecision,
  ApprovalRequest,
  ApprovalResolveMode,
} from "../approval.js";
import { isAssistantApiSession } from "../assistant-api-session-service.js";
import { deliverGatewayMemory } from "../gateway-memory-runtime.js";
import type { MemoryTurnContext, PreparedMemory } from "../gateway-memory-types.js";
import { providerCapabilitiesForSessionProvider } from "../provider-capabilities.js";
import {
  sessionTypeOf,
  type RemoteSession,
  type SessionMemoryMode,
} from "../session.js";
import type { SessionManagerContext } from "./session-manager-context.js";
import {
  requireProviderSessionAction,
  SessionActionUnavailableError,
  sessionProviderDisplayName,
  type SessionRuntimeConfigInput,
} from "./session-manager-types.js";
import { compactErrorMessage } from "./session-payload-helpers.js";
import {
  assertServiceTierSupported,
  getProviderSessionId,
  isActiveSessionStatus,
  mergeRuntimeConfig,
  normalizeRuntimeConfig,
  nowIso,
  resolveSupportedReasoningEffort,
} from "./session-runtime-config.js";

/**
 * 统一管理审批处理、运行时参数变更队列、记忆模式切换与记忆投递/重置。
 */
export class SessionApprovalAndConfigController {
  private readonly memoryModeMutationQueues = new Map<string, Promise<void>>();
  private readonly runtimeConfigMutationQueues = new Map<string, Promise<void>>();

  constructor(private readonly ctx: SessionManagerContext) {}

  listApprovals(sessionId: string): ApprovalRequest[] {
    const session = this.ctx.getSessionById(sessionId);
    const approvals = this.ctx.approvalStore.listApprovalsBySession(sessionId);
    if (!session) return approvals;

    let settledAny = false;
    for (const approval of approvals) {
      if (this.settleStaleApprovalIfNeeded(session, approval)) {
        settledAny = true;
      }
    }

    return settledAny
      ? this.ctx.approvalStore.listApprovalsBySession(sessionId)
      : approvals;
  }

  async resolveApproval(
    sessionId: string,
    approvalId: string,
    decision: ApprovalResolveMode,
    note?: string,
  ): Promise<ApprovalRequest | undefined> {
    const session = this.ctx.getSessionById(sessionId);
    const approval = this.ctx.approvalStore.getApprovalById(approvalId);

    // 注意：JSON-RPC 请求 id 允许合法地从 0 开始编号。
    // 这里必须只把 null/undefined 视为缺失，不能把 0 误判成“没有 backendRequestId”，
    // 否则首个审批请求会在 App 点击批准后直接返回 not_found，表现为审批动作卡住。
    if (
      !session ||
      !approval ||
      approval.sessionId !== sessionId ||
      approval.status !== "pending" ||
      approval.backendRequestId === undefined ||
      approval.backendRequestId === null
    ) {
      return undefined;
    }

    const staleApproval = this.settleStaleApprovalIfNeeded(session, approval);
    if (staleApproval) {
      return staleApproval;
    }
    if (this.ctx.runtimeAdapters.isManaged(session.provider)) {
      const adapter = this.ctx.runtimeAdapters.get(session.provider);
      const descriptor = this.ctx.runtimeAdapters.getManaged(session.provider);
      if (!adapter) throw new Error(`${descriptor?.displayName ?? "当前 Provider"} 未启用`);
      return adapter.resolveApproval(session, approval, decision, note);
    }

    if ((session.provider ?? "codex") === "codex" && approval.requestMethod === MCP_REQUEST) {
      if (decision !== "approved" && decision !== "rejected") throw new Error("此授权请求不支持所选操作");
      return answerMcpApproval(this.ctx, approval, decision, note);
    }

    // Pi 先确认 Runtime 仍在等待，再落库或创建长期规则，过期请求不能变成已批准。
    if (
      session.provider === "pi-agent"
      && !this.ctx.piAgentClient?.resolvePermission(
        approval.backendRequestId,
        decision === "rejected" ? "rejected" : "approved",
      )
    ) {
      const expired = this.ctx.approvalStore.resolveApproval(approvalId, "rejected", "授权请求已过期");
      if (expired) this.ctx.events.emitApprovalResolved(sessionId, expired, "rejected");
      throw new Error("PI Agent 授权请求已失效，可能已经超时或被取消");
    }

    if (session.provider === "claude-code" && approval.rawEvent) {
      let allowedDecisions: unknown;
      try {
        allowedDecisions = JSON.parse(approval.rawEvent)?.allowedDecisions;
      } catch {
        /* 兼容旧记录。 */
      }
      // 不支持的选项不是请求过期：保留待授权卡，让用户仍可单次批准或拒绝。
      if (Array.isArray(allowedDecisions) && !allowedDecisions.includes(decision)) {
        throw new Error("此授权请求不支持所选操作");
      }
    }

    // SDK 已决定需要人工授权；先交回仍待处理的请求，不能先把过期卡片写成已批准。
    if (
      session.provider === "claude-code"
      && !this.ctx.claudeCodeClient?.resolvePermission(
        approval.backendRequestId,
        decision === "rejected" ? "rejected" : "approved",
        decision === "always",
      )
    ) {
      const expired = this.ctx.approvalStore.resolveApproval(approvalId, "rejected", "授权请求已过期或取消");
      if (expired) this.ctx.events.emitApprovalResolved(sessionId, expired, "rejected");
      this.ctx.resumeClaudeAfterApproval(sessionId);
      throw new Error("Claude Code 授权请求已失效，可能已经超时或被取消");
    }

    if (decision === "always" && session.provider !== "claude-code") {
      this.ctx.approvalStore.createRule({
        workspacePath: session.workspacePath,
        requestMethod: approval.requestMethod,
        command: approval.command,
      });
    }

    const finalDecision: ApprovalDecision =
      decision === "rejected" ? "rejected" : "approved";
    const resolvedApproval = this.ctx.approvalStore.resolveApproval(
      approvalId,
      finalDecision,
      decision === "always"
        ? session.provider === "claude-code"
          ? "approved-with-sdk-permissions"
          : "always-approved-for-workspace"
        : note,
    );
    if (!resolvedApproval) {
      return undefined;
    }

    if (session.provider === "claude-code") {
      // 拒绝单个工具不代表整轮结束；SDK 的后续事件负责推进轮次终态。
      this.ctx.resumeClaudeAfterApproval(sessionId);
      this.ctx.events.emitApprovalResolved(sessionId, resolvedApproval, finalDecision);
      return resolvedApproval;
    } else if (session.provider === "pi-agent") {
      // 拒绝是一次工具失败，不是假装整个 SDK 已结束；等待 Runtime 唯一终态。
      const updated = this.ctx.sessionStore.updateSession(session.id, (current) => ({
        ...current,
        status: this.ctx.approvalStore.listApprovalsBySession(session.id).some((a) => a.status === "pending")
          ? "waiting-approval"
          : "running",
        lastUpdatedAt: nowIso(),
      }));
      if (updated) this.ctx.events.emitSessionStatus(updated);
      this.ctx.events.emitApprovalResolved(session.id, resolvedApproval, finalDecision);
      return resolvedApproval;
    } else if (session.provider === "deepseek-harness") {
      const resolved = await this.ctx.deepseekHarnessClient?.resolvePermission(
        approval.backendRequestId,
        finalDecision,
      );
      if (!resolved) {
        throw new Error("DeepSeek Harness 授权请求已失效，可能已经超时或被取消");
      }
    } else {
      await this.ctx.appServerClient.respond(approval.backendRequestId, {
        decision: finalDecision === "approved" ? "accept" : "decline",
      });
    }

    const resumedSession = this.ctx.sessionStore.updateSession(
      sessionId,
      (existingSession) => ({
        ...existingSession,
        status: finalDecision === "approved" ? "running" : "cancelled",
        lastUpdatedAt: nowIso(),
        finishedAt:
          finalDecision === "rejected" ? nowIso() : existingSession.finishedAt,
      }),
    );

    if (resumedSession) {
      this.ctx.events.emitSessionStatus(resumedSession);
      if (finalDecision === "rejected") {
        this.ctx.events.emitSessionFinished(resumedSession, null);
      }
    }

    this.ctx.events.emitApprovalResolved(sessionId, resolvedApproval, finalDecision);
    return resolvedApproval;
  }

  async updateSessionMemoryMode(
    sessionId: string,
    mode: SessionMemoryMode,
  ): Promise<RemoteSession | undefined> {
    return await this.enqueueMemoryModeMutation(sessionId, async () => {
      const session = this.ctx.getSessionById(sessionId);
      if (!session) {
        return undefined;
      }
      if (!providerCapabilitiesForSessionProvider(
        session.provider ?? "codex",
      ).features.memory) {
        throw new SessionActionUnavailableError(
          "session_memory_unsupported",
          `${sessionProviderDisplayName(session)} 会话不支持 Codex 记忆`,
          session.id,
        );
      }

      const threadId = getProviderSessionId(session);
      if (!isAssistantApiSession(session)) {
        await this.ctx.appServerClient.setThreadMemoryMode(threadId, mode);
      }
      this.ctx.appliedMemoryModesByThreadId.set(threadId, mode);

      const updatedSession = this.ctx.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          memoryMode: mode,
          lastUpdatedAt: nowIso(),
        }),
      );
      if (updatedSession) {
        if (mode === "disabled") {
          try {
            await this.ctx.gatewayMemory?.disableProjectCapture?.(
              session.id,
              session.providerConfigId ?? "default",
              session.workspacePath,
            );
          } catch {
            console.warn("[gateway-memory] project_disable_failed");
          }
        }
        this.ctx.events.emitSessionStatus(updatedSession);
      }
      return updatedSession;
    });
  }

  async updateSessionRuntimeConfig(
    sessionId: string,
    input: SessionRuntimeConfigInput,
  ): Promise<RemoteSession | undefined> {
    const configProvider = this.ctx.getSessionById(sessionId)?.provider;
    const releasePiSlot = configProvider === "pi-agent"
      ? this.ctx.acquirePiConfigSlot(sessionId)
      : undefined;
    try {
      return await this.enqueueRuntimeConfigMutation(sessionId, async () => {
        const session = this.ctx.getSessionById(sessionId);
        if (!session) {
          return undefined;
        }

        requireProviderSessionAction(session, "updateRuntimeConfig");
        if (session.provider === "pi-agent") {
          return this.ctx.updatePiSessionConfig(session, input);
        }
        const normalizedInputConfig = normalizeRuntimeConfig(input);
        if (sessionTypeOf(session) === "assistant" && normalizedInputConfig.permissionMode) {
          throw new SessionActionUnavailableError(
            "assistant_permission_fixed",
            "日常助手使用固定访问权限",
            session.id,
          );
        }
        if (this.ctx.runtimeAdapters.isManaged(session.provider)) {
          const adapter = this.ctx.runtimeAdapters.get(session.provider);
          const descriptor = this.ctx.runtimeAdapters.getManaged(session.provider);
          const normalized = normalizeRuntimeConfig(input);
          (adapter ?? descriptor)?.assertTurnConfig?.({ runtimeConfig: normalized });
          const runtimeConfig = mergeRuntimeConfig(session, normalized);
          const updated = this.ctx.sessionStore.updateSession(sessionId, (existingSession) => ({
            ...existingSession,
            modelOverride: runtimeConfig.model,
            modelLabel: adapter?.resolveModelLabel(runtimeConfig.model)
              ?? runtimeConfig.model ?? existingSession.modelLabel,
            reasoningEffort: runtimeConfig.reasoningEffort,
            permissionMode: runtimeConfig.permissionMode,
            lastUpdatedAt: nowIso(),
          }));
          // 支持运行中权限切换的适配器立即同步到活跃槽位，确保从 full/auto 切回 ask 时即时拦截后续工具审批。
          adapter?.updatePermissionMode?.(sessionId, runtimeConfig.permissionMode);
          if (updated) this.ctx.events.emitSessionStatus(updated);
          return updated;
        }

        const runtimeConfig = normalizeRuntimeConfig(input);
        if (
          sessionTypeOf(session) === "assistant"
          && runtimeConfig.permissionMode
        ) {
          throw new SessionActionUnavailableError(
            "assistant_permission_fixed",
            "日常助手使用固定访问权限",
            session.id,
          );
        }
        const selectedModel =
          runtimeConfig.model ?? session.modelOverride ?? session.modelLabel;
        runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
          this.ctx.runtimeModelCapabilities,
          session.provider ?? "codex",
          selectedModel,
          runtimeConfig.reasoningEffort,
          true,
          session.providerConfigId,
          sessionTypeOf(session) !== "assistant",
        );
        await assertServiceTierSupported(
          this.ctx.runtimeModelCapabilities,
          session.provider ?? "codex",
          selectedModel,
          runtimeConfig.serviceTier,
          session.providerConfigId,
        );

        // 非活动会话的旧 thread 可能已经被 Codex 回收；这里先持久化下一轮配置，
        // 继续会话时会通过 resume/thread/start 和 turn/start 直接携带最新值。
        if (session.provider === "claude-code") {
          if (runtimeConfig.permissionMode) {
            throw new Error("Claude Code 会话不支持 Codex 权限模式");
          }
          if (runtimeConfig.serviceTier) {
            throw new Error("Claude Code 会话不支持快速模式");
          }
        } else if (
          session.provider !== "deepseek-harness" && !isAssistantApiSession(session)
          && isActiveSessionStatus(session.status)
          && (
            runtimeConfig.model !== session.modelOverride
            || runtimeConfig.reasoningEffort !== session.reasoningEffort
            || (runtimeConfig.serviceTier ?? undefined) !== session.serviceTier
          )
        ) {
          // 权限只在下一轮 turn 参数中生效，不依赖可能已回收的旧 thread。
          // 仅模型、推理强度或速度真实变化时同步 app-server thread 设置。
          await this.ctx.appServerClient.updateThreadSettings(
            getProviderSessionId(session),
            {
              model: runtimeConfig.model ?? null,
              reasoningEffort: runtimeConfig.reasoningEffort ?? null,
              serviceTier: runtimeConfig.serviceTier ?? null,
            },
          );
        }

        const updatedSession = this.ctx.sessionStore.updateSession(
          sessionId,
          (existingSession) => ({
            ...existingSession,
            modelOverride: runtimeConfig.model,
            modelLabel: runtimeConfig.model ?? existingSession.modelLabel,
            reasoningEffort: runtimeConfig.reasoningEffort,
            serviceTier: runtimeConfig.serviceTier ?? undefined,
            permissionMode: mergeRuntimeConfig(
              existingSession,
              runtimeConfig,
            ).permissionMode,
            lastUpdatedAt: nowIso(),
          }),
        );

        if (updatedSession) {
          this.ctx.events.emitSessionStatus(updatedSession);
        }

        return updatedSession;
      });
    } finally {
      releasePiSlot?.();
    }
  }

  async recordMemoryDelivery(
    context: MemoryTurnContext,
    prepared: PreparedMemory | undefined,
    turnId: string | undefined,
  ): Promise<void> {
    if (!this.ctx.gatewayMemory || !prepared) return;
    const current = this.ctx.getSessionById(context.sessionId);
    if (!current || current.memoryMode === "disabled") return;
    try {
      await this.ctx.historyStore.flush(context.sessionId);
    } catch {
      console.warn("[gateway-memory] history_flush_failed");
      return;
    }
    if (this.ctx.getSessionById(context.sessionId)?.memoryMode === "disabled") return;
    await deliverGatewayMemory(
      this.ctx.gatewayMemory,
      {
        ...context,
        turnId: turnId ?? context.sourceId,
        structuredAnswer: this.ctx.deliveringStructuredAnswers.has(context.sourceId),
      },
      prepared,
    );
  }

  async resetMemoryContext(
    session: RemoteSession,
    preserveReferences = false,
  ): Promise<void> {
    if (!this.ctx.gatewayMemory?.resetContext || session.memoryMode === "disabled") return;
    try {
      await this.ctx.gatewayMemory.resetContext(session.id, preserveReferences);
    } catch {
      console.warn("[gateway-memory] context_reset_failed");
    }
  }

  async resolveDefaultSessionMemoryMode(providerId?: string): Promise<SessionMemoryMode> {
    try {
      // Gateway 统一记忆独立于原生 Codex 功能支持，不能被原生关闭状态挡住新会话。
      if (await this.ctx.gatewayMemory?.isEnabled?.()) return "enabled";
    } catch {
      console.warn("[gateway-memory] default_mode_read_failed");
    }
    if (!this.ctx.memorySettingsReader) {
      return "disabled";
    }

    try {
      const settings = await this.ctx.memorySettingsReader.getSettings(providerId);
      return settings.supported && settings.enabled ? "enabled" : "disabled";
    } catch (error) {
      console.warn(
        `[gateway] 读取空间记忆配置失败，新会话已降级为关闭记忆：${compactErrorMessage(error)}`,
      );
      return "disabled";
    }
  }

  private isComputerUseApprovalAlive(
    session: RemoteSession,
    approval: ApprovalRequest,
  ): boolean {
    if (!approval.itemId) return false;
    const liveWaiting = this.ctx.hasWaitingComputerUseApproval?.(session.id, approval.itemId);
    if (liveWaiting !== undefined) return liveWaiting;
    return (
      session.computerUseSessionId === approval.itemId &&
      session.computerUse?.status === "waiting_user"
    );
  }

  private settleStaleApprovalIfNeeded(
    session: RemoteSession,
    approval: ApprovalRequest,
  ): ApprovalRequest | undefined {
    if (approval.status !== "pending") {
      return undefined;
    }
    // 浏览器人工接管审批仅在对应 ComputerUseSession 仍存在且处于 waiting_user 时豁免；任务已销毁/失活则立刻结算清理。
    if (approval.requestMethod === "computer-use-human-input") {
      if (this.isComputerUseApprovalAlive(session, approval)) {
        return undefined;
      }
    } else if (isActiveSessionStatus(session.status)) {
      return undefined;
    }

    // 会话已经离开等待授权态时，底层请求要么已超时，要么已随会话结束失效。
    // 这里只做本地结算，不再向后端 runtime 回写，避免对已失效 request id 误发送授权。
    const resolvedApproval = this.ctx.approvalStore.resolveApproval(
      approval.id,
      "rejected",
      "stale-session-not-waiting",
    );
    if (resolvedApproval) {
      this.ctx.events.emitApprovalResolved(session.id, resolvedApproval, "rejected");
    }
    return resolvedApproval;
  }

  private async enqueueMemoryModeMutation<T>(
    sessionId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.memoryModeMutationQueues.get(sessionId)
      ?? Promise.resolve();
    const current = previous.then(operation, operation);
    const tail = current.then(
      () => undefined,
      () => undefined,
    );
    this.memoryModeMutationQueues.set(sessionId, tail);

    try {
      return await current;
    } finally {
      if (this.memoryModeMutationQueues.get(sessionId) === tail) {
        this.memoryModeMutationQueues.delete(sessionId);
      }
    }
  }

  private async enqueueRuntimeConfigMutation<T>(
    sessionId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.runtimeConfigMutationQueues.get(sessionId)
      ?? Promise.resolve();
    const current = previous.then(operation, operation);
    const tail = current.then(
      () => undefined,
      () => undefined,
    );
    this.runtimeConfigMutationQueues.set(sessionId, tail);

    try {
      return await current;
    } finally {
      if (this.runtimeConfigMutationQueues.get(sessionId) === tail) {
        this.runtimeConfigMutationQueues.delete(sessionId);
      }
    }
  }
}
