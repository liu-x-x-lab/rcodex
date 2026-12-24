import { appendAttachmentPrompt } from "../attachment.js";
import { isAssistantApiSession } from "../assistant-api-session-service.js";
import {
  appendGatewayMemory,
  gatewayMemoryReference,
  memoryTurnContext,
  prepareGatewayMemory,
} from "../gateway-memory-runtime.js";
import {
  sessionTypeOf,
  type RemoteSession,
  type SessionAttachment,
} from "../session.js";
import {
  appendWorkspaceFileReferencePrompt,
  type WorkspaceFileReference,
} from "../workspace-file.js";
import type { SessionManagerContext } from "./session-manager-context.js";
import {
  requireProviderSessionAction,
  SessionActionUnavailableError,
  type SteerSessionRequest,
} from "./session-manager-types.js";
import {
  getProviderSessionId,
  isActiveSessionStatus,
  isMissingActiveTurnError,
  normalizeLatestPrompt,
  nowIso,
} from "./session-runtime-config.js";

/**
 * 负责会话中断（interrupt）与运行中插话（steer / followUp）的多 Provider 分发。
 */
export class SessionInterruptSteerController {
  constructor(private readonly ctx: SessionManagerContext) {}

  async interruptSession(
    sessionId: string,
  ): Promise<RemoteSession | undefined> {
    this.ctx.onSessionInterrupted?.(sessionId);
    const session = this.ctx.getSessionById(sessionId);
    if (!session) {
      return undefined;
    }
    if (isAssistantApiSession(session)) return this.ctx.assistantApi.interrupt(sessionId);

    const startup = this.ctx.startupOperations.get(sessionId);
    if (startup) {
      startup.cancel();
      await startup.finished;
      const remaining = this.ctx.getSessionById(sessionId);
      if (remaining && isActiveSessionStatus(remaining.status)) {
        // 启动确认丢失时仍需核对真实轮次，停止按钮不能静默返回“仍在运行”。
        return await this.interruptSession(sessionId);
      }
      return this.ctx.getSessionById(sessionId);
    }
    if (!isActiveSessionStatus(session.status)) {
      throw new SessionActionUnavailableError(
        "session_interrupt_unavailable",
        "当前会话没有正在执行或等待处理的任务，无法中断",
        session.id,
      );
    }

    requireProviderSessionAction(session, "interrupt");

    if (this.ctx.runtimeAdapters.isManaged(session.provider)) {
      const adapter = this.ctx.runtimeAdapters.get(session.provider);
      const descriptor = this.ctx.runtimeAdapters.getManaged(session.provider);
      if (!adapter) throw new Error(`${descriptor?.displayName ?? "当前 Provider"} 未启用`);
      return adapter.interrupt(session.id);
    }

    if (session.provider === "claude-code") {
      if (!this.ctx.claudeCodeClient) {
        throw new Error("Claude Code provider 未启用");
      }

      try {
        await this.ctx.claudeCodeClient.interruptSession(session.id);
      } catch (error) {
        const recoveredSession = this.ctx.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            status: "failed",
            activeTurnId: undefined,
            canResume: true,
            resumeStatus: "resumable",
            finishedAt: existingSession.finishedAt ?? nowIso(),
            lastTurnFinishedAt: existingSession.lastTurnFinishedAt ?? nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (recoveredSession) {
          this.ctx.events.emitSessionStatus(recoveredSession);
          this.ctx.events.emitSessionFinished(recoveredSession, 1);
          return recoveredSession;
        }
        throw error;
      }

      return this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
        ...existingSession,
        lastUpdatedAt: nowIso(),
      }));
    }

    if (session.provider === "deepseek-harness") {
      if (!this.ctx.deepseekHarnessClient) {
        throw new Error("DeepSeek Harness provider 未启用");
      }

      await this.ctx.deepseekHarnessClient.interruptSession(session.id);
      return this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
        ...existingSession,
        lastUpdatedAt: nowIso(),
      }));
    }

    if (session.provider === "pi-agent") {
      if (!this.ctx.piAgentClient) {
        throw new Error("PI Agent provider 未启用");
      }

      await this.ctx.piAgentClient.interruptSession(session.id);
      return this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
        ...existingSession,
        lastUpdatedAt: nowIso(),
      }));
    }

    if (session.provider !== undefined && session.provider !== "codex") {
      throw new SessionActionUnavailableError(
        "session_provider_unsupported",
        "当前会话使用了 Gateway 无法识别的 Provider",
        session.id,
      );
    }

    let activeTurnId = session.activeTurnId;
    if (!activeTurnId) {
      // 启动回包可能丢失；只查询最近轮次元数据，不读取或重放用户历史。
      activeTurnId = await this.ctx.appServerClient.readActiveTurnId(getProviderSessionId(session));
      if (!activeTurnId) {
        const finishedAt = nowIso();
        const recovered = this.ctx.sessionStore.updateSession(session.id, (existing) => ({
          ...existing,
          status: "failed",
          activeTurnId: undefined,
          canResume: true,
          resumeStatus: "resumable",
          finishedAt,
          lastTurnFinishedAt: finishedAt,
          lastUpdatedAt: finishedAt,
        }));
        if (recovered) {
          this.ctx.events.emitSessionStatus(recovered);
          this.ctx.events.emitSessionFinished(recovered, 1);
        }
        return recovered;
      }
      this.ctx.sessionStore.updateSession(session.id, (existing) => ({
        ...existing,
        activeTurnId,
        lastUpdatedAt: nowIso(),
      }));
    }

    try {
      await this.ctx.appServerClient.interruptTurn(
        getProviderSessionId(session),
        activeTurnId,
      );
    } catch (error) {
      if (!isMissingActiveTurnError(error)) {
        throw error;
      }

      // app-server 被外部清理或重建后，Gateway 可能仍保留旧活动轮次。
      // 此时底层任务已经不存在，应收敛本地状态，避免 App 永久显示运行中。
      const finishedAt = nowIso();
      const recoveredSession = this.ctx.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          status: "failed",
          activeTurnId: undefined,
          canResume: true,
          resumeStatus: "resumable",
          finishedAt: existingSession.finishedAt ?? finishedAt,
          lastTurnFinishedAt:
            existingSession.lastTurnFinishedAt ?? finishedAt,
          lastUpdatedAt: finishedAt,
        }),
      );
      if (recoveredSession) {
        this.ctx.events.emitSessionStatus(recoveredSession);
        this.ctx.events.emitSessionFinished(recoveredSession, 1);
        return recoveredSession;
      }

      throw error;
    }

    return this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
      ...existingSession,
      lastUpdatedAt: nowIso(),
    }));
  }

  async steerSession(
    input: SteerSessionRequest,
  ): Promise<RemoteSession | undefined> {
    const session = this.ctx.getSessionById(input.sessionId);
    if (!session) {
      return undefined;
    }

    if (isAssistantApiSession(session)) {
      throw new SessionActionUnavailableError(
        "session_steer_unavailable",
        "请先停止当前回复，再发送新消息",
        session.id,
      );
    }

    requireProviderSessionAction(session, "steer");

    if (!session.activeTurnId) {
      throw new Error("当前没有可插话的活动轮次");
    }

    if (session.status !== "running") {
      throw new SessionActionUnavailableError(
        "session_steer_unavailable",
        "当前会话不在执行中，暂时不能插话",
        session.id,
      );
    }

    const attachments = input.attachments ?? [];
    const workspaceFileRefs = input.workspaceFileRefs ?? [];
    const sessionType = sessionTypeOf(session);
    if (sessionType === "assistant") {
      if (workspaceFileRefs.length > 0) {
        throw new Error("assistant_workspace_reference_unsupported");
      }
    }
    const latestPrompt = normalizeLatestPrompt(input.prompt);
    let providerPrompt = session.provider === "pi-agent"
      ? input.prompt
      : appendAttachmentPrompt(input.prompt, attachments);
    if (sessionType === "development" && session.provider !== "pi-agent") {
      providerPrompt = await appendWorkspaceFileReferencePrompt(
        providerPrompt,
        session.workspacePath,
        workspaceFileRefs,
      );
    }
    if (session.provider === "pi-agent") {
      if (!this.ctx.piAgentClient) throw new Error("PI Agent 未启用");
      const memoryContext = memoryTurnContext(session, input.prompt, "pi-agent", input.clientUserMessageId);
      const preparedMemory = await prepareGatewayMemory(this.ctx.gatewayMemory, memoryContext);
      try {
        await this.ctx.piAgentClient.steerSession(
          session.id,
          appendGatewayMemory(providerPrompt, preparedMemory),
          input.clientUserMessageId,
          input.deliveryMode ?? "steer",
          { attachments, workspaceFileRefs },
        );
      } catch (error) {
        throw new SessionActionUnavailableError(
          "session_steer_unavailable",
          error instanceof Error ? error.message : "当前会话暂不可插话",
          session.id,
        );
      }
      this.ctx.events.emitSessionUserInput(
        session.id,
        input.prompt,
        attachments,
        workspaceFileRefs,
        input.clientUserMessageId,
      );
      await this.ctx.recordMemoryDelivery(memoryContext, preparedMemory, session.activeTurnId);
      // await 期间可能已经结束；只更新提示和时间，不能把终态回写为 running。
      return this.ctx.sessionStore.updateSession(session.id, (current) => ({
        ...current,
        latestPrompt: latestPrompt ?? current.latestPrompt,
        lastUpdatedAt: nowIso(),
      }));
    }
    if (input.deliveryMode === "followUp") throw new Error("此 Provider 不支持排队输入");
    if (session.provider === "claude-code") {
      return this.ctx.steerClaudeSession(
        session,
        input.prompt,
        providerPrompt,
        attachments,
        workspaceFileRefs,
      );
    }
    if (this.ctx.runtimeAdapters.isManaged(session.provider)) {
      return this.steerAdapterSession(
        session,
        input.prompt,
        providerPrompt,
        attachments,
        workspaceFileRefs,
        input.clientUserMessageId,
      );
    }
    const generatedImageSnapshot = this.ctx.generatedImageCollector.snapshot();
    const generatedImageArchiveCursor =
      await this.ctx.generatedImages.captureArchiveCursor(
        getProviderSessionId(session),
      );
    const memoryContext = memoryTurnContext(session, input.prompt, "codex", input.clientUserMessageId);
    const preparedMemory = await prepareGatewayMemory(this.ctx.gatewayMemory, memoryContext);
    const nextTurnId = await this.ctx.appServerClient.steerTurn(
      getProviderSessionId(session),
      session.activeTurnId,
      providerPrompt,
      attachments,
      input.clientUserMessageId,
      gatewayMemoryReference(preparedMemory),
    );
    this.ctx.generatedImages.rememberSnapshot(
      session.id,
      nextTurnId ?? session.activeTurnId,
      generatedImageSnapshot,
    );
    this.ctx.generatedImages.rememberArchiveCursor(
      session.id,
      nextTurnId ?? session.activeTurnId,
      generatedImageArchiveCursor,
    );
    this.ctx.events.emitSessionUserInput(
      session.id,
      input.prompt,
      attachments,
      workspaceFileRefs,
      input.clientUserMessageId,
    );

    this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
      ...existingSession,
      title: latestPrompt ?? existingSession.title,
      status: "running",
      activeTurnId: nextTurnId ?? existingSession.activeTurnId,
      latestPrompt: latestPrompt ?? existingSession.latestPrompt,
      lastUpdatedAt: nowIso(),
    }));
    await this.ctx.recordMemoryDelivery(memoryContext, preparedMemory, nextTurnId ?? session.activeTurnId);
    return this.ctx.getSessionById(session.id);
  }

  /**
   * 统一运行时适配器插话（如 ACP 取消当前运行中轮次并在同一原生会话上无缝发起新轮次）。
   * 当旧轮次在取消前已自然收尾或已有并发插话时，抛出 session_steer_unavailable 供客户端降级处理。
   */
  private async steerAdapterSession(
    session: RemoteSession,
    prompt: string,
    providerPrompt: string,
    attachments: SessionAttachment[],
    workspaceFileRefs: WorkspaceFileReference[],
    clientUserMessageId?: string,
  ): Promise<RemoteSession | undefined> {
    const adapter = this.ctx.runtimeAdapters.get(session.provider);
    const descriptor = this.ctx.runtimeAdapters.getManaged(session.provider);
    if (!adapter || !adapter.steer || !session.providerConfigId) {
      throw new Error(`${descriptor?.displayName ?? "当前 Provider"} 会话配置不可用`);
    }
    const providerConfigId = session.providerConfigId;
    let result: { session: RemoteSession | undefined; turnId: string };
    try {
      result = await adapter.steer(
        session,
        {
          prompt,
          providerPrompt,
          attachments,
          workspaceFileRefs,
          clientUserMessageId,
        },
        () => this.ctx.checkProviderBinding(providerConfigId, adapter.providerType),
      );
    } catch (error) {
      if (
        error instanceof Error
        && "code" in error
        && (error.code === "cancelled" || error.code === "busy" || error.code === "closed")
      ) {
        throw new SessionActionUnavailableError(
          "session_steer_unavailable",
          error.code === "busy" ? "当前会话正在处理上一条插话，请稍候" : "当前轮次已结束，请改为继续发送",
          session.id,
        );
      }
      throw error;
    }
    return result.session;
  }
}
