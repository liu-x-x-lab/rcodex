import { actionMcpServers, actionSessionUpdateListener } from "../botgroup/botgroup-action-tool-policy.js";
import {
  applyOfficePlanModePrompt,
  isOfficePlanTurnActive,
  OFFICE_PLAN_MODE_BLOCK_FEEDBACK,
} from "../office/office-plan-mode.js";
import type { AgentContentStore } from "../agent-content-store.js";
import { parseAntigravityQuotaWait } from "../account-quota-wait-parser.js";
import type { ApprovalDecision, ApprovalRequest, ApprovalResolveMode } from "../approval.js";
import { evaluateDelegatedApproval } from "../approval-delegation-policy.js";
import type { ApprovalStore } from "../approval-store.js";
import { appendAttachmentPrompt } from "../attachment.js";
import { prependQuoteContextToPrompt } from "../message-quote.js";
import type { InputRequestQuestion } from "../input-request.js";
import { supportsMemoryMcpForProvider, type MemoryToolPolicy } from "../memory-bridge/memory-tool-policy.js";
import {
  isBrowserToolEligibleSession,
  supportsBrowserMcpForProvider,
  type BrowserToolPolicy,
} from "../computer-use/browser-tool-policy.js";
import type { UserPluginManager } from "../user-plugins/manager.js";
import type { SessionOutputPayload, SessionPlanUpdatedPayload } from "../protocol.js";
import {
  sessionTypeOf,
  type RemoteSession,
  type SessionAttachment,
  type SessionPermissionMode,
} from "../session.js";
import { sanitizeSessionError } from "../session-store.js";
import type { SessionStore } from "../session-store.js";
import type {
  AgentRuntimeAdapter,
  SteerRuntimeInput,
} from "../session/runtime-adapter.js";
import type {
  ContinueSessionRequest,
  SessionRuntimeConfigInput,
} from "../session/session-manager-types.js";
import { prepareWorkspaceDirectory } from "../workspace-directory.js";
import { appendWorkspaceFileReferencePrompt } from "../workspace-file.js";
import { AcpContentArchive } from "./acp-content-archive.js";
import type { AcpRuntimeEvent, AcpTurnRef } from "./acp-interaction-handler.js";
import {
  AcpError,
  assertAcpTurnConfig,
  buildAcpApprovalRequestMethod,
  createAcpError,
  type AcpAgentProfile,
  type AcpOutputEvent,
} from "./acp-profile.js";
import { isActiveAcpSession, sameActiveAcpTurn } from "./acp-turn-cancellation.js";
import type { AcpRuntimeClient } from "./acp-runtime-client.js";

export interface AcpSessionEvents {
  started(session: RemoteSession): void;
  status(session: RemoteSession): void;
  finished(session: RemoteSession): void;
  input(input: ContinueSessionRequest): void;
  output(output: SessionOutputPayload): void;
  plan(plan: SessionPlanUpdatedPayload): void;
  completePlan?(sessionId: string, turnId: string): void;
  approval(sessionId: string, approval: ApprovalRequest): void;
  resolved(sessionId: string, approval: ApprovalRequest, decision: ApprovalDecision): void;
  inputRequested?(input: {
    sessionId: string;
    threadId: string;
    turnId: string;
    backendRequestId: string;
    itemId: string;
    questions: InputRequestQuestion[];
    summary: string;
  }): boolean;
  inputExpired?(sessionId: string, backendRequestId: string): void;
  closeInputs?(sessionId: string, resetConnection?: boolean): void;
  hasPendingInput?(sessionId: string): boolean;
}

/**
 * 通用 ACP 会话生命周期适配器，直接实现 AgentRuntimeAdapter 契约。
 * 负责所有 ACP Agent 的状态流转、持久化工作区审批规则、重启恢复、插话单飞保护与大内容归档。
 */
export class AcpSessionLifecycle implements AgentRuntimeAdapter {
  private readonly archive: AcpContentArchive;
  /** 在异步目录准备之前同步占用的单飞插话锁，防止并发插话在 I/O 间隙顺序反转。 */
  private readonly steeringSessions = new Set<string>();
  readonly provider: AcpAgentProfile["provider"];
  readonly protocol = "acp" as const;
  readonly providerType: string;
  readonly displayName: string;
  readonly modelProvider: string;
  readonly defaultCommand: string;
  readonly defaultArgs: readonly string[];
  readonly requiresProviderConfigBinding = true;
  readonly supportsExternalSessionImport: boolean;

  constructor(
    private readonly profile: AcpAgentProfile,
    private readonly runtime: Pick<
      AcpRuntimeClient,
      | "onEvent"
      | "startTurn"
      | "steerTurn"
      | "interruptSession"
      | "deleteSession"
      | "labelForModel"
      | "resolvePermission"
      | "resolveElicitation"
      | "updatePermissionMode"
    >,
    private readonly sessions: SessionStore,
    private readonly approvals: ApprovalStore,
    private readonly events: AcpSessionEvents,
    private readonly allowedRoots: string[],
    private readonly flushBinding?: () => Promise<void>,
    contentStore?: AgentContentStore,
    private readonly memoryToolPolicy?: MemoryToolPolicy,
    private readonly userPluginManager?: Pick<UserPluginManager, "getActiveMcpServers">,
    private readonly browserToolPolicy?: BrowserToolPolicy,
    private readonly failoverHooks?: {
      handleTurnFailure: (input: {
        session: RemoteSession;
        error?: string;
        rawError?: string;
      }) => Promise<
        | { outcome: "not_handled" }
        | { outcome: "failed_with_notice"; finalFailureMessage: string }
        | { outcome: "retry"; toAccountId: string; retryPrompt: string }
      >;
    },
    private readonly resolveAssistantWorkspace?: (sessionId: string) => Promise<string>,
  ) {
    this.provider = profile.provider;
    this.providerType = profile.providerType ?? profile.provider;
    this.displayName = profile.displayName;
    this.modelProvider = profile.modelProvider;
    this.defaultCommand = profile.defaultCommand;
    this.defaultArgs = profile.defaultArgs;
    this.supportsExternalSessionImport = profile.supportsExternalSessionImport === true;
    this.archive = new AcpContentArchive(contentStore);
    runtime.onEvent((event) => this.handleEvent(event));
  }

  assertTurnConfig(input: {
    skillName?: string;
    runtimeConfig?: SessionRuntimeConfigInput;
  }): void {
    assertAcpTurnConfig(this.profile, input);
  }

  private async resolveTurnMcpServers(session: RemoteSession, memoryToolsEnabled: boolean) {
    const pluginServers = this.userPluginManager?.getActiveMcpServers().acpServers ?? [];
    const memoryServers =
      memoryToolsEnabled
      && this.memoryToolPolicy
      && supportsMemoryMcpForProvider(this.provider)
        ? this.memoryToolPolicy.acpMcpServers(session.id)
        : [];
    const browserServers =
      isBrowserToolEligibleSession(session)
      && this.browserToolPolicy
      && supportsBrowserMcpForProvider(this.provider)
        ? await this.browserToolPolicy.acpMcpServers(session.id, {
            ...(session.providerConfigId ? { providerConfigId: session.providerConfigId } : {}),
            ...(session.modelOverride ? { model: session.modelOverride } : {}),
          })
        : [];
    const actions = Object.entries(actionMcpServers(session.id)).map(([name, server]) => ({
      ...server, name, env: Object.entries(server.env).map(([key, value]) => ({ name: key, value })),
    }));
    const merged = [...pluginServers, ...memoryServers, ...browserServers, ...actions];
    return merged.length > 0 ? merged : undefined;
  }

  private async resolveSessionCwd(session: RemoteSession): Promise<string> {
    if (sessionTypeOf(session) === "assistant") {
      if (!this.resolveAssistantWorkspace) {
        throw createAcpError(this.profile, "resume");
      }
      return this.resolveAssistantWorkspace(session.id);
    }
    return prepareWorkspaceDirectory(session.workspacePath, this.allowedRoots);
  }

  async start(
    session: RemoteSession,
    checkBinding: () => void,
    attachments: SessionAttachment[] = [],
    hiddenInstructions?: string,
    workspaceFileRefs: ContinueSessionRequest["workspaceFileRefs"] = [],
  ): Promise<RemoteSession> {
    const cwd = sessionTypeOf(session) === "assistant"
      ? await this.resolveSessionCwd(session)
      : session.workspacePath;
    const basePrompt = await appendWorkspaceFileReferencePrompt(appendAttachmentPrompt(session.prompt, attachments), cwd, workspaceFileRefs);
    const hiddenPrefix = hiddenInstructions?.trim();
    const runtimePrompt = hiddenPrefix ? `${hiddenPrefix}\n\n${basePrompt}` : basePrompt;
    const mcpServers = await this.resolveTurnMcpServers(session, session.memoryToolsEnabled === true);
    try {
      await this.runtime.startTurn({
        sessionId: session.id,
        providerConfigId: session.providerConfigId!,
        ...(session.antigravityAccountId ? { accountId: session.antigravityAccountId } : {}),
        cwd,
        prompt: runtimePrompt,
        attachments,
        model: session.modelOverride,
        reasoningEffort: session.reasoningEffort,
        permissionMode: isOfficePlanTurnActive(session.id) ? "ask" : session.permissionMode,
        ...(mcpServers ? { mcpServers } : {}),
        onSessionUpdate: actionSessionUpdateListener(),
        onBind: async (turn) => {
          checkBinding();
          // 先持久化原生 ID，再交给 CLI 执行第一条指令。
          this.sessions.saveSession({
            ...session,
            providerSessionId: turn.providerSessionId,
            ...this.turnFields(turn),
            canResume: true,
            resumeStatus: "resumable",
          });
          await this.flushBinding?.();
        },
        onReady: (turn) => {
          checkBinding();
          this.beginTurn({ sessionId: session.id, prompt: session.prompt, attachments, workspaceFileRefs }, turn, true);
        },
      });
      return this.sessions.getSessionById(session.id)!;
    } catch (error) {
      this.finishStartingFailure(session, error);
      throw error;
    }
  }

  private finishStartingFailure(target: RemoteSession, error: unknown): void {
    const saved = this.sessions.getSessionById(target.id);
    if (saved?.status === "starting" && sameActiveAcpTurn(target, saved)) {
      if (error instanceof AcpError && error.code === "gateway_restart") {
        this.finish(saved, "failed", error.message, error.code);
      } else {
        const cancelled = error instanceof AcpError && error.code === "cancelled";
        this.finish(saved, cancelled ? "cancelled" : "failed");
      }
    }
  }

  async continue(
    session: RemoteSession,
    input: ContinueSessionRequest,
    checkBinding: () => void,
  ): Promise<RemoteSession | undefined> {
    this.assertTurnConfig(input);
    if (!session.providerSessionId || !session.providerConfigId) {
      throw createAcpError(this.profile, "resume");
    }
    const isAssistant = sessionTypeOf(session) === "assistant";
    const cwd = await this.resolveSessionCwd(session);
    if (!isAssistant && cwd !== session.workspacePath) throw createAcpError(this.profile, "resume");
    const isPlanMode = input.officePlanMode === true || isOfficePlanTurnActive(session.id);
    const quotedPrompt = prependQuoteContextToPrompt(input.prompt, input.quote);
    const prompt = applyOfficePlanModePrompt(
      isAssistant
        ? appendAttachmentPrompt(quotedPrompt, input.attachments ?? [])
        : await appendWorkspaceFileReferencePrompt(
            appendAttachmentPrompt(quotedPrompt, input.attachments ?? []),
            cwd,
            input.workspaceFileRefs ?? [],
          ),
      isPlanMode,
    );
    checkBinding();
    const target = this.assertStarting(session.id);
    const memoryToolsEnabled = session.memoryToolsEnabled === true && input.memoryToolsEnabled !== false;
    const mcpServers = await this.resolveTurnMcpServers(session, memoryToolsEnabled);
    if (!sameActiveAcpTurn(target, this.sessions.getSessionById(session.id))) throw createAcpError(this.profile, "cancelled");
    try {
      await this.runtime.startTurn({
        sessionId: session.id,
        providerConfigId: session.providerConfigId,
        providerSessionId: session.providerSessionId,
        ...(session.antigravityAccountId ? { accountId: session.antigravityAccountId } : {}),
        cwd,
        prompt,
        attachments: input.attachments ?? [],
        model: input.runtimeConfig?.model?.trim() || session.modelOverride,
        reasoningEffort:
          input.runtimeConfig?.reasoningEffort === null
            ? undefined
            : input.runtimeConfig?.reasoningEffort?.trim() || session.reasoningEffort,
        permissionMode: isPlanMode
          ? "ask"
          : (input.runtimeConfig?.permissionMode ?? session.permissionMode),
        ...(mcpServers ? { mcpServers } : {}),
        onSessionUpdate: actionSessionUpdateListener(),
        onReady: (turn) => {
          checkBinding();
          this.beginTurn(input, turn);
        },
      });
    } catch (error) {
      this.finishStartingFailure(target, error);
      throw error;
    }
    return this.sessions.getSessionById(session.id);
  }

  async steer(
    session: RemoteSession,
    input: SteerRuntimeInput,
    checkBinding: () => void,
  ): Promise<{ session: RemoteSession | undefined; turnId: string }> {
    if (!session.providerSessionId || !session.providerConfigId) {
      throw createAcpError(this.profile, "resume");
    }
    if (this.steeringSessions.has(session.id)) throw createAcpError(this.profile, "busy");
    this.steeringSessions.add(session.id);

    let oldTurnCancelled = false;
    let nextTurnId = "";
    try {
      const isAssistant = sessionTypeOf(session) === "assistant";
      const cwd = await this.resolveSessionCwd(session);
      if (!isAssistant && cwd !== session.workspacePath) throw createAcpError(this.profile, "resume");
      checkBinding();
      const mcpServers = await this.resolveTurnMcpServers(session, session.memoryToolsEnabled === true);
      await this.runtime.steerTurn({
        sessionId: session.id,
        providerConfigId: session.providerConfigId,
        providerSessionId: session.providerSessionId,
        ...(session.antigravityAccountId ? { accountId: session.antigravityAccountId } : {}),
        cwd,
        prompt: input.providerPrompt,
        attachments: input.attachments ?? [],
        model: session.modelOverride,
        reasoningEffort: session.reasoningEffort,
        permissionMode: session.permissionMode,
        ...(mcpServers ? { mcpServers } : {}),
        onSessionUpdate: actionSessionUpdateListener(),
        onCancelled: () => { oldTurnCancelled = true; },
        onReady: (turn) => {
          checkBinding();
          nextTurnId = turn.turnId;
          const current = this.sessions.getSessionById(session.id);
          if (!sameActiveAcpTurn(session, current)) throw createAcpError(this.profile, "cancelled");
          const previousTurnId = current.activeTurnId;
          if (previousTurnId) {
            this.turnEvent(current.id, previousTurnId, "turn/completed", "cancelled");
          }
          this.archive.clear(current.id);
          const at = new Date().toISOString();
          const running = this.sessions.saveSession({
            ...current,
            ...this.runningFields(turn, at),
            latestPrompt: input.prompt.trim().slice(0, 500) || current.latestPrompt,
          });
          this.events.input({
            sessionId: running.id,
            prompt: input.prompt,
            attachments: input.attachments,
            workspaceFileRefs: input.workspaceFileRefs,
            clientUserMessageId: input.clientUserMessageId,
            ...(input.quote ? { quote: input.quote } : {}),
          });
          this.turnEvent(running.id, turn.turnId, "turn/started", "inProgress");
          this.events.status(running);
        },
      });
      return { session: this.sessions.getSessionById(session.id), turnId: nextTurnId };
    } catch (error) {
      // 旧轮次已被静默取消，若接续轮次未能启动，必须显式收敛会话，避免永久停留在 running。
      if (oldTurnCancelled && !nextTurnId) {
        const latest = this.sessions.getSessionById(session.id);
        if (sameActiveAcpTurn(session, latest)) {
          const cancelled = error instanceof AcpError && error.code === "cancelled";
          this.finish(
            latest,
            cancelled ? "cancelled" : "failed",
            cancelled ? undefined : error instanceof Error ? error.message : this.profile.steerStartFailedMessage,
            error instanceof AcpError && error.code === "gateway_restart" ? error.code : undefined,
          );
        }
      }
      throw error;
    } finally {
      this.steeringSessions.delete(session.id);
    }
  }

  async interrupt(sessionId: string): Promise<RemoteSession | undefined> {
    const target = this.sessions.getSessionById(sessionId);
    try {
      await this.runtime.interruptSession(sessionId);
    } finally {
      const latest = this.sessions.getSessionById(sessionId);
      if (sameActiveAcpTurn(target, latest)) this.finish(latest, "cancelled");
    }
    return this.sessions.getSessionById(sessionId);
  }

  delete(sessionId: string): void {
    this.runtime.deleteSession(sessionId);
    this.archive.clear(sessionId);
  }

  private expirePendingApprovals(sessionId: string): void {
    for (const approval of this.approvals.listApprovalsBySession(sessionId)) {
      if (approval.status === "pending") this.expire(sessionId, approval, this.profile.permissionExpiredMessage);
    }
  }

  restore(session: RemoteSession): void {
    if (isActiveAcpSession(session)) {
      this.finish(session, "failed", this.profile.interruptedByRestartMessage, "gateway_restart");
    } else {
      this.expirePendingApprovals(session.id);
      this.events.closeInputs?.(session.id, true);
    }
  }

  resolveModelLabel(model?: string): string | undefined {
    const selected = model?.trim();
    if (!selected) return undefined;
    return this.runtime.labelForModel(selected) ?? selected;
  }

  updatePermissionMode(sessionId: string, permissionMode?: SessionPermissionMode): void {
    this.runtime.updatePermissionMode(sessionId, permissionMode);
  }

  resolveInputRequest(
    sessionId: string,
    turnId: string | undefined,
    requestId: string,
    answers: Record<string, string[]>,
    skipped: string[],
    cancel: boolean,
  ): boolean {
    if (!this.profile.supportsElicitation) return false;
    return this.runtime.resolveElicitation(sessionId, turnId, requestId, answers, skipped, cancel);
  }

  resolveApproval(
    session: RemoteSession,
    approval: ApprovalRequest,
    decision: ApprovalResolveMode,
    note?: string,
  ): ApprovalRequest | undefined {
    if (!approval.permissionMetadata?.allowedDecisions?.includes(decision)) {
      throw new Error("此授权请求不支持所选操作");
    }
    const finalDecision: ApprovalDecision = decision === "rejected" ? "rejected" : "approved";
    const resolvedPermission =
      typeof approval.backendRequestId === "string"
      && approval.turnId === session.activeTurnId
      && (decision === "always"
        ? this.runtime.resolvePermission(session.id, session.activeTurnId, approval.backendRequestId, "approved", true)
          || this.runtime.resolvePermission(session.id, session.activeTurnId, approval.backendRequestId, "approved", false)
        : this.runtime.resolvePermission(session.id, session.activeTurnId, approval.backendRequestId, finalDecision, false));
    if (!resolvedPermission) {
      this.expire(session.id, approval, this.profile.permissionExpiredMessage);
      this.resumeAfterApproval(session.id);
      throw new Error(this.profile.permissionExpiredMessage);
    }
    if (decision === "always") {
      this.approvals.createRule({
        workspacePath: session.workspacePath,
        requestMethod: approval.requestMethod,
        command: approval.command,
      });
    }
    const resolved = this.approvals.resolveApproval(
      approval.id,
      finalDecision,
      decision === "always" ? "always-approved-for-workspace" : note,
    );
    if (resolved) this.events.resolved(session.id, resolved, finalDecision);
    this.resumeAfterApproval(session.id);
    return resolved;
  }

  private assertStarting(id: string): RemoteSession {
    const session = this.sessions.getSessionById(id);
    if (session?.status !== "starting") throw createAcpError(this.profile, "cancelled");
    return session;
  }

  private modelFields({ model, modelLabel }: Pick<AcpTurnRef, "model" | "modelLabel">): Partial<RemoteSession> {
    if (!model) return {};
    return {
      modelOverride: model,
      modelLabel: (modelLabel !== model && modelLabel) || this.resolveModelLabel(model) || model,
    };
  }

  // 新会话、插话和切号重试均以当前 CLI 确认的权限为准，避免沿用旧账号的授权。
  private turnFields(turn: AcpTurnRef): Partial<RemoteSession> {
    return {
      ...this.modelFields(turn),
      ...(turn.effectivePermissionMode ? { permissionMode: turn.effectivePermissionMode } : {}),
    };
  }

  private runningFields(turn: AcpTurnRef, at: string) {
    return {
      status: "running" as const, activeTurnId: turn.turnId, interruptionReason: undefined,
      finishedAt: undefined, lastTurnStartedAt: at, lastTurnFinishedAt: undefined,
      lastUpdatedAt: at, exitCode: undefined, ...this.turnFields(turn),
    };
  }

  private beginTurn(input: ContinueSessionRequest, turn: AcpTurnRef, isNew = false): void {
    const { turnId } = turn;
    const session = this.assertStarting(input.sessionId);
    const at = new Date().toISOString();
    const running = this.sessions.saveSession({
      ...session,
      ...this.runningFields(turn, at),
      latestPrompt: input.prompt.trim().slice(0, 500) || undefined,
      ...(input.runtimeConfig?.reasoningEffort !== undefined
        ? { reasoningEffort: input.runtimeConfig.reasoningEffort || undefined }
        : {}),
      ...(input.runtimeConfig?.permissionMode && !isOfficePlanTurnActive(input.sessionId)
        ? { permissionMode: input.runtimeConfig.permissionMode }
        : {}),
    });
    if (isNew) this.events.started(running);
    this.events.input(input);
    this.turnEvent(running.id, turnId, "turn/started", "inProgress");
    this.events.status(running);
  }

  private handleEvent(event: AcpRuntimeEvent): void {
    const session = this.sessions.getSessionById(event.sessionId);
    if (
      session?.provider !== this.profile.provider
      || session.activeTurnId !== event.turnId
      || session.providerSessionId !== event.providerSessionId
    ) {
      return;
    }
    switch (event.type) {
      case "model": {
        const updated = this.sessions.updateSession(session.id, (current) => ({
          ...current,
          ...this.modelFields(event),
          lastUpdatedAt: new Date().toISOString(),
        }));
        if (updated) this.events.status(updated);
        break;
      }
      case "output":
        this.emitOutput(session.id, event.turnId, event.output);
        break;
      case "approval": {
        if (isOfficePlanTurnActive(session.id)) {
          this.runtime.resolvePermission(
            session.id,
            event.turnId,
            event.requestId,
            "rejected",
            false,
          );
          this.events.output({
            sessionId: session.id,
            stream: "event",
            eventType: "office/plan-mode-blocked",
            chunk: OFFICE_PLAN_MODE_BLOCK_FEEDBACK,
            jsonPayload: {
              officePlanMode: true,
              blocked: true,
              reason: OFFICE_PLAN_MODE_BLOCK_FEEDBACK,
            },
          });
          this.resumeAfterApproval(session.id);
          break;
        }
        const requestMethod = buildAcpApprovalRequestMethod(
          this.profile.approvalMethodPrefix,
          event.toolKind,
        );
        const isAssistant = sessionTypeOf(session) === "assistant";
        const matchedRule = isAssistant
          ? undefined
          : this.approvals.findMatchingRule({
              workspacePath: session.workspacePath,
              requestMethod,
              command: event.command,
            });
        const delegation = matchedRule
          ? { action: "none" as const }
          : evaluateDelegatedApproval(session, {
              requestMethod,
              toolKind: event.toolKind,
              summary: event.summary,
              command: event.command,
            });
        const approval = this.approvals.createApproval({
          sessionId: session.id,
          turnId: event.turnId,
          threadId: event.providerSessionId,
          backendRequestId: event.requestId,
          itemId: event.requestId,
          requestMethod,
          summary: event.summary,
          command: event.command,
          cwd: session.workspacePath,
          reason: delegation.reason ?? this.profile.approvalReason,
          source: "event",
          autoApproved: Boolean(matchedRule) || delegation.action === "auto-approve",
          permissionMetadata: {
            allowedDecisions: [
              ...(event.canApprove ? ["approved" as const] : []),
              ...(event.canApprove || event.canAlwaysApprove ? ["always" as const] : []),
              "rejected" as const,
            ],
          },
        });
        if (
          (matchedRule || delegation.action === "auto-approve")
          && (event.canApprove || event.canAlwaysApprove)
          && this.runtime.resolvePermission(
            session.id,
            event.turnId,
            event.requestId,
            "approved",
            !event.canApprove && event.canAlwaysApprove,
          )
        ) {
          const autoApproved = this.approvals.resolveApproval(
            approval.id,
            "approved",
            matchedRule ? "auto-approved-for-workspace" : delegation.decisionNote,
          );
          if (autoApproved) this.events.resolved(session.id, autoApproved, "approved");
          this.resumeAfterApproval(session.id);
          break;
        }
        if (
          delegation.action === "auto-reject"
          && this.runtime.resolvePermission(
            session.id,
            event.turnId,
            event.requestId,
            "rejected",
            false,
          )
        ) {
          const autoRejected = this.approvals.resolveApproval(
            approval.id,
            "rejected",
            delegation.reason ?? delegation.decisionNote,
          );
          if (autoRejected) this.events.resolved(session.id, autoRejected, "rejected");
          this.resumeAfterApproval(session.id);
          break;
        }
        if (session.status !== "waiting-approval") {
          const waiting = this.sessions.saveSession({
            ...session,
            status: "waiting-approval",
            lastUpdatedAt: new Date().toISOString(),
          });
          this.events.status(waiting);
        }
        this.events.approval(session.id, approval);
        break;
      }
      case "approval-expired": {
        const approval = this.approvals
          .listApprovalsBySession(session.id)
          .find((item) => item.status === "pending" && item.backendRequestId === event.requestId);
        if (approval) this.expire(session.id, approval, this.profile.permissionExpiredMessage);
        this.resumeAfterApproval(session.id);
        break;
      }
      case "input-requested": {
        const accepted =
          this.events.inputRequested?.({
            sessionId: session.id,
            threadId: event.providerSessionId,
            turnId: event.turnId,
            backendRequestId: event.requestId,
            itemId: event.toolCallId ?? event.requestId,
            questions: event.questions,
            summary: event.summary,
          }) ?? false;
        if (!accepted) {
          this.runtime.resolveElicitation(session.id, event.turnId, event.requestId, {}, [], true);
          break;
        }
        if (session.status !== "waiting-approval") {
          const waiting = this.sessions.saveSession({
            ...session,
            status: "waiting-approval",
            lastUpdatedAt: new Date().toISOString(),
          });
          this.events.status(waiting);
        }
        break;
      }
      case "input-expired": {
        this.events.inputExpired?.(session.id, event.requestId);
        this.resumeAfterApproval(session.id);
        break;
      }
      case "finished": {
        if (
          event.status === "failed"
          && !session.internalOrigin
          && this.failoverHooks
          && parseAntigravityQuotaWait({
            errorText: event.rawError || event.error,
            model: session.modelOverride,
          }).matched
        ) {
          void this.handleTurnFailover(
            session,
            event.error,
            event.rawError,
            event.interruptionReason,
          );
          break;
        }
        const quotaMatchedError =
          event.status === "failed"
          && event.rawError
          && parseAntigravityQuotaWait({
            errorText: event.rawError,
            model: session.modelOverride,
          }).matched
            ? event.rawError
            : event.error;
        this.finish(session, event.status, quotaMatchedError, event.interruptionReason);
        break;
      }
    }
  }

  private emitOutput(sessionId: string, turnId: string, output: AcpOutputEvent): void {
    if (output.eventType === "turn/plan/updated") {
      this.events.plan({
        sessionId,
        threadId: this.sessions.getSessionById(sessionId)?.providerSessionId ?? "",
        turnId,
        explanation:
          typeof output.jsonPayload.explanation === "string"
            ? output.jsonPayload.explanation
            : null,
        steps: output.jsonPayload.plan as SessionPlanUpdatedPayload["steps"],
      });
      return;
    }
    const preview = this.archive.project(sessionId, turnId, output);
    this.events.output({ sessionId, stream: "event", ...preview });
  }

  private async handleTurnFailover(
    session: RemoteSession,
    error?: string,
    rawError?: string,
    interruptionReason?: RemoteSession["interruptionReason"],
  ): Promise<void> {
    let target = session;
    const current = () => sameActiveAcpTurn(target, this.sessions.getSessionById(session.id));
    try {
      const decision = await this.failoverHooks!.handleTurnFailure({ session, error, rawError });
      if (!current()) return;
      if (decision.outcome === "not_handled") {
        const msg = rawError && parseAntigravityQuotaWait({ errorText: rawError, model: session.modelOverride }).matched
          ? rawError
          : error;
        this.finish(session, "failed", msg, interruptionReason);
        return;
      }
      if (decision.outcome === "failed_with_notice") {
        this.finish(session, "failed", decision.finalFailureMessage, interruptionReason);
        return;
      }
      // 等待当前 `runAcpTurn` 的 finally 将 slot.active 置空后再重建新账号池会话。
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (!current()) return;
      this.runtime.deleteSession(session.id);
      const oldProviderSessionId = session.providerSessionId;
      const starting = this.sessions.saveSession({
        ...session,
        antigravityAccountId: decision.toAccountId,
        providerSessionId: undefined,
        pastProviderSessionIds:
          oldProviderSessionId && !(session.pastProviderSessionIds ?? []).includes(oldProviderSessionId)
            ? [...(session.pastProviderSessionIds ?? []), oldProviderSessionId]
            : session.pastProviderSessionIds,
        status: "starting",
        activeTurnId: undefined,
        finishedAt: undefined,
        lastUpdatedAt: new Date().toISOString(),
      });
      target = starting;
      this.events.status(starting);
      if (!current()) return;
      const latest = this.assertStarting(session.id);
      const failoverCwd = await this.resolveSessionCwd(latest);
      if (!current()) return;
      const mcpServers = await this.resolveTurnMcpServers(latest, latest.memoryToolsEnabled === true);
      if (!current()) return;
      await this.runtime.startTurn({
        sessionId: latest.id,
        providerConfigId: latest.providerConfigId!,
        accountId: decision.toAccountId,
        cwd: failoverCwd,
        prompt: decision.retryPrompt,
        attachments: [],
        model: latest.modelOverride,
        reasoningEffort: latest.reasoningEffort,
        permissionMode: latest.permissionMode,
        ...(mcpServers ? { mcpServers } : {}),
        onSessionUpdate: actionSessionUpdateListener(),
        onBind: async (turn) => {
          if (!current()) throw createAcpError(this.profile, "cancelled");
          target = this.sessions.saveSession({
            ...this.assertStarting(latest.id),
            providerSessionId: turn.providerSessionId,
            ...this.turnFields(turn),
            canResume: true,
            resumeStatus: "resumable",
          });
          await this.flushBinding?.();
        },
        onReady: (turn) => {
          if (!current()) throw createAcpError(this.profile, "cancelled");
          const cur = this.assertStarting(latest.id);
          const at = new Date().toISOString();
          const running = this.sessions.saveSession({ ...cur, ...this.runningFields(turn, at) });
          this.turnEvent(running.id, turn.turnId, "turn/started", "inProgress");
          this.events.status(running);
        },
      });
    } catch (retryErr) {
      const latest = this.sessions.getSessionById(session.id);
      if (!sameActiveAcpTurn(target, latest)) return;
      const errMsg = retryErr instanceof Error ? retryErr.message : String(retryErr ?? "Antigravity 切号重试失败");
      this.finish(latest, "failed", errMsg);
    }
  }

  private expire(sessionId: string, approval: ApprovalRequest, reason: string): void {
    const expired = this.approvals.resolveApproval(approval.id, "rejected", reason);
    if (expired) this.events.resolved(sessionId, expired, "rejected");
  }

  private resumeAfterApproval(sessionId: string): void {
    const session = this.sessions.getSessionById(sessionId);
    if (
      session?.status !== "waiting-approval"
      || this.approvals.getPendingApprovalBySession(sessionId)
      || this.events.hasPendingInput?.(sessionId)
    ) {
      return;
    }
    this.events.status(
      this.sessions.saveSession({
        ...session,
        status: "running",
        lastUpdatedAt: new Date().toISOString(),
      }),
    );
  }

  private finish(
    session: RemoteSession,
    status: "completed" | "failed" | "cancelled",
    error?: string,
    interruptionReason?: RemoteSession["interruptionReason"],
  ): void {
    this.archive.clear(session.id);
    const at = new Date().toISOString();
    const canResume = Boolean(session.providerSessionId && session.providerConfigId);
    const finished = this.sessions.saveSession({
      ...session,
      status,
      interruptionReason,
      ...(status === "failed"
        ? sanitizeSessionError(
            error ?? interruptionReason ?? `${this.profile.provider} 会话执行失败`,
            interruptionReason || `${this.profile.provider}_turn_failed`,
          )
        : { errorCode: undefined, errorSummary: undefined }),
      activeTurnId: undefined,
      canResume,
      resumeStatus: canResume ? "resumable" : "history-only",
      ...(session.activeTurnId
        ? { lastCompletedTurnId: session.activeTurnId, lastTurnFinishedAt: at }
        : {}),
      lastUpdatedAt: at,
      finishedAt: at,
    });
    this.expirePendingApprovals(session.id);
    this.events.closeInputs?.(session.id, interruptionReason === "gateway_restart");
    if (error) {
      this.events.output({
        sessionId: session.id,
        stream: "stderr",
        eventType: this.profile.errorEventType,
        chunk: error,
      });
    }
    if (session.activeTurnId) {
      if (status === "completed") {
        this.events.completePlan?.(session.id, session.activeTurnId);
      }
      this.turnEvent(session.id, session.activeTurnId, "turn/completed", status);
    }
    this.events.status(finished);
    this.events.finished(finished);
  }

  private turnEvent(sessionId: string, turnId: string, eventType: string, status: string): void {
    this.events.output({
      sessionId,
      stream: "event",
      eventType,
      chunk: "",
      jsonPayload: {
        sourceProtocol: "acp",
        sourceProvider: this.profile.provider,
        turnId,
        turn: { id: turnId, status },
      },
    });
  }
}
