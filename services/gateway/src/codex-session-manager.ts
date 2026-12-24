import fs from "node:fs/promises";
import { isPathWithinAllowedRoots } from "./workspace-path.js";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { AgentContentPage } from "./agent-content-store.js";
import type { TimelineItem } from "./agent-runtime-event.js";
import type { ApprovalRequest, ApprovalResolveMode } from "./approval.js";
import type { MemoryTurnCapturedEvent } from "./memory-bridge/memory-governance-types.js";
import { ApprovalStore } from "./approval-store.js";
import {
  type AssistantApiSessionService,
  isAssistantApiSession,
} from "./assistant-api-session-service.js";
import type { AssistantSessionPolicyService } from "./assistant-session-policy.js";
import type { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import type { ClaudeCodeRuntimeClient } from "./claude-code-runtime-client.js";
import { AntigravitySessionImportService } from "./antigravity-session-import.js";
import { ClaudeSessionImportService } from "./claude-session-import.js";
import { CodexAppServerClient } from "./codex-app-server-client.js";
import type { CodexImportSyncCursorStoreLike } from "./codex-import-sync-cursor.js";
import type { AssistantSessionCapability } from "./codex-runtime-capabilities.js";
import {
  CodexSessionImportService,
  type CodexReplayImportProgress,
  type ImportableThreadSummary,
} from "./codex-session-import.js";
import { loadGatewayConfig, type GatewayConfig } from "./config.js";
import type { DeepSeekHarnessRuntimeClient } from "./deepseek-harness-runtime-client.js";
import type { GatewayMemoryRuntime } from "./gateway-memory-types.js";
import {
  FileSystemGeneratedImageCollector,
  type GeneratedImageCollector,
} from "./generated-image-collector.js";
import type { InputRequest } from "./input-request.js";
import { InputRequestStore } from "./input-request-store.js";
import type { PiAgentRuntimeClient } from "./pi-agent-runtime-client.js";
import type {
  ServerMessage,
  SessionSubagent,
  SessionSubagentsUpdatedPayload,
} from "./protocol.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { ScheduleToolPolicy } from "./schedule-tool-policy.js";
import type { MemoryToolPolicy } from "./memory-bridge/memory-tool-policy.js";
import type { BrowserToolPolicy } from "./computer-use/browser-tool-policy.js";
import type { RuntimeCapabilityAggregator } from "./skill-center/aggregator.js";
import type { UserPluginManager } from "./user-plugins/manager.js";
import type { RemoteSession, SessionInternalOrigin, SessionMemoryMode } from "./session.js";
import { SessionBranchCoordinator, type BranchSessionRequest } from "./session-branch.js";
import { SessionHandoffService } from "./session-handoff.js";
import { createHandoffSummarizer } from "./session-handoff-model.js";
import { SessionHistoryStore } from "./session-history.js";
import type { SessionInputService, SubmitInputOptions } from "./session-input-service.js";
import type { SessionProviderResolver } from "./session-provider-resolver.js";
import type { SessionReconciliationService } from "./session-reconciliation-service.js";
import type { SessionStartupOperation } from "./session-startup-operation.js";
import { SessionStore } from "./session-store.js";
import { SessionSubagentHistoryStore } from "./session-subagent-history.js";
import { SessionTurnLock } from "./session-turn-lock.js";
import { ClaudeRuntimeBridge } from "./session/runtimes/claude-runtime-bridge.js";
import { CodexEventHandler } from "./session/runtimes/codex-event-handler.js";
import { CodexSessionOps } from "./session/runtimes/codex-session-ops.js";
import { DeepSeekRuntimeBridge } from "./session/runtimes/deepseek-runtime-bridge.js";
import { PiRuntimeBridge } from "./session/runtimes/pi-runtime-bridge.js";
import { SessionApprovalAndConfigController } from "./session/session-approval-and-config.js";
import { SessionContinueController } from "./session/session-continue-controller.js";
import { SessionEventPublisher, type WaitForSessionTerminalOptions } from "./session/session-event-publisher.js";
import { SessionExternalSyncController } from "./session/session-external-sync.js";
import { SessionFailoverController } from "./session/session-failover-controller.js";
import { SessionGeneratedImageController } from "./session/session-generated-images.js";
import { SessionImportRestoreController } from "./session/session-import-restore.js";
import { SessionInterruptSteerController } from "./session/session-interrupt-steer.js";
import type { SessionManagerContext } from "./session/session-manager-context.js";
import {
  SessionActionUnavailableError,
  type CodexMemorySettingsReader,
  type CodexSessionManagerOptions,
  type CodexSkillResolver,
  type ContinueSessionRequest,
  type ForkSessionRequest,
  type JsonRpcNotification,
  type SessionEventListener,
  type SessionRuntimeConfigInput,
  type SessionRuntimeModelCapabilities,
  type StartSessionRequest,
  type SteerSessionRequest,
} from "./session/session-manager-types.js";
import type { RuntimeAdapterRegistry } from "./session/runtime-adapter-registry.js";
import {
  createAssistantRuntimeServices,
  createRuntimeAdapterRegistry,
  createSessionInputService,
  createSessionReconciliationService,
} from "./session/session-manager-wiring.js";
import {
  applySessionProviderBinding,
  getProviderSessionId,
  isActiveSessionStatus,
  isRemoteDeepSeekProviderConfig,
  nowIso,
} from "./session/session-runtime-config.js";
import { SessionStartAndBranchController } from "./session/session-start-and-branch.js";
import { SessionSubagentController } from "./session/session-subagent-controller.js";

export {
  SessionActionUnavailableError,
  type ContinueSessionRequest,
  type ForkSessionRequest,
  type SessionRuntimeConfigInput,
  type SessionRuntimeModelCapabilities,
  type StartSessionRequest,
  type SteerSessionRequest,
} from "./session/session-manager-types.js";

/**
 * 多 Provider 会话协调门面：
 * 负责装配各领域控制器与运行时桥接层，并对外提供稳定的会话生命周期 API。
 */
export class CodexSessionManager {
  private readonly branchCoordinator = new SessionBranchCoordinator();
  private readonly handoffs: SessionHandoffService;
  private readonly threadToSessionId = new Map<string, string>();
  private readonly appliedMemoryModesByThreadId = new Map<string, SessionMemoryMode>();
  private readonly startupOperations = new Map<string, SessionStartupOperation>();
  private readonly deliveringStructuredAnswers = new Set<string>();
  private readonly providerPolicyServices = new Map<string, AssistantSessionPolicyService>();

  private readonly sessionInputs: SessionInputService;
  private readonly sessionReconciliation: SessionReconciliationService;
  private readonly claudeImportService: ClaudeSessionImportService;
  private readonly antigravityImportService: AntigravitySessionImportService;
  private readonly assistantSessionRuntime: AssistantSessionRuntime;
  private readonly assistantApi: AssistantApiSessionService;
  private readonly gatewayMemory?: GatewayMemoryRuntime;
  private readonly assistantSessionPolicyService: AssistantSessionPolicyService;
  private readonly assistantSessionCapability: AssistantSessionCapability;
  private readonly scheduleToolPolicy?: ScheduleToolPolicy;
  private readonly memoryToolPolicy?: MemoryToolPolicy;
  private readonly browserToolPolicy?: BrowserToolPolicy;
  private readonly onSessionInterruptedCallback?: (sessionId: string) => void;
  private readonly userPluginManager?: UserPluginManager;
  private readonly runtimeCapabilityAggregator?: RuntimeCapabilityAggregator;
  private readonly sessionProviderResolver?: SessionProviderResolver;
  private readonly runtimeAdapters: RuntimeAdapterRegistry;

  private readonly eventPublisher: SessionEventPublisher;
  private readonly subagentController: SessionSubagentController;
  private readonly generatedImageController: SessionGeneratedImageController;
  private readonly externalSyncController: SessionExternalSyncController;
  private readonly sessionFailoverController: SessionFailoverController;

  private readonly claudeBridge: ClaudeRuntimeBridge;
  private readonly piBridge: PiRuntimeBridge;
  private readonly deepseekBridge: DeepSeekRuntimeBridge;
  private readonly codexEventHandler: CodexEventHandler;
  private readonly codexSessionOps: CodexSessionOps;

  private readonly importRestoreController: SessionImportRestoreController;
  private readonly approvalConfigController: SessionApprovalAndConfigController;
  private readonly startBranchController: SessionStartAndBranchController;
  private readonly continueController: SessionContinueController;
  private readonly interruptSteerController: SessionInterruptSteerController;
  private computerUseApprovalWaitingCheck?: (gatewaySessionId: string, computerSessionId: string) => boolean;

  /** 兼容内部诊断与白盒测试对子 Agent 快照表的只读访问。 */
  private get latestSubagentsBySessionId(): Map<string, SessionSubagentsUpdatedPayload> {
    return this.subagentController.latestBySessionId;
  }

  constructor(
    private readonly config: GatewayConfig,
    private readonly sessionStore: SessionStore,
    private readonly approvalStore: ApprovalStore,
    private readonly inputRequestStore: InputRequestStore,
    private readonly historyStore: SessionHistoryStore,
    private readonly appServerClient: CodexAppServerClient,
    private readonly claudeCodeClient?: ClaudeCodeRuntimeClient,
    private readonly piAgentClient?: PiAgentRuntimeClient,
    private readonly deepseekHarnessClient?: DeepSeekHarnessRuntimeClient,
    private readonly importService = new CodexSessionImportService(),
    claudeImportService?: ClaudeSessionImportService,
    private readonly turnLock = new SessionTurnLock(),
    private readonly generatedImageCollector: GeneratedImageCollector = new FileSystemGeneratedImageCollector(),
    private readonly externalSyncCursorStore?: CodexImportSyncCursorStoreLike,
    private readonly skillResolver?: CodexSkillResolver,
    private readonly memorySettingsReader?: CodexMemorySettingsReader,
    private readonly subagentHistoryStore = new SessionSubagentHistoryStore(),
    private readonly runtimeModelCapabilities?: SessionRuntimeModelCapabilities,
    options: CodexSessionManagerOptions = {},
  ) {
    this.handoffs = new SessionHandoffService(
      path.join(config.dataDir, "session-handoffs"),
      options.handoffSummarizer ?? createHandoffSummarizer(appServerClient),
    );
    this.sessionInputs = createSessionInputService({
      inputRequestStore: this.inputRequestStore,
      sessionStore: this.sessionStore,
      appServerClient: this.appServerClient,
      claudeCodeClient: this.claudeCodeClient,
      getRuntimeAdapters: () => this.runtimeAdapters,
      deliveringStructuredAnswers: this.deliveringStructuredAnswers,
      getSessionById: (sessionId) => this.sessionStore.getSessionById(sessionId),
      listApprovals: (sessionId) => this.listApprovals(sessionId),
      continueSession: (input) => this.continueSession(input),
      steerSession: (input) => this.steerSession(input),
      getEvents: () => this.eventPublisher,
    });
    this.eventPublisher = new SessionEventPublisher({
      historyStore: this.historyStore,
      sessionInputs: this.sessionInputs,
      getSessionById: (sessionId) => this.sessionStore.getSessionById(sessionId),
      agentTimelineStore: options.timelineStore,
      agentContentStore: options.contentStore,
      claudeCodeClient: this.claudeCodeClient,
      onSessionFinishedBeforeEmit: (session) => this.subagentController.emitTerminalSubagents(session),
      onSessionFinishedAfterEmit: (session) => this.subagentController.clearRefreshStates(session.id),
    });

    this.scheduleToolPolicy = options.scheduleToolPolicy;
    this.memoryToolPolicy = options.memoryToolPolicy;
    this.browserToolPolicy = options.browserToolPolicy;
    this.onSessionInterruptedCallback = options.onSessionInterrupted;
    this.userPluginManager = options.userPluginManager;
    this.runtimeCapabilityAggregator = options.runtimeCapabilityAggregator;
    this.sessionProviderResolver = options.providerResolver;
    this.gatewayMemory = options.gatewayMemory;
    this.claudeImportService =
      claudeImportService ?? new ClaudeSessionImportService(this.config.claudeHomePath);
    this.antigravityImportService =
      options.antigravityImportService ?? new AntigravitySessionImportService(this.config.antigravityHomePath);

    const assistantServices = createAssistantRuntimeServices({
      config: this.config,
      sessionStore: this.sessionStore,
      historyStore: this.historyStore,
      appServerClient: this.appServerClient,
      events: this.eventPublisher,
      options,
    });
    this.assistantSessionRuntime = assistantServices.assistantSessionRuntime;
    this.assistantApi = assistantServices.assistantApi;
    this.assistantSessionPolicyService = assistantServices.assistantSessionPolicyService;
    this.assistantSessionCapability = assistantServices.assistantSessionCapability;

    this.subagentController = new SessionSubagentController({
      getSessionById: (sessionId) => this.sessionStore.getSessionById(sessionId),
      historyStore: this.historyStore,
      subagentHistoryStore: this.subagentHistoryStore,
      appServerClient: this.appServerClient,
      claudeCodeClient: this.claudeCodeClient,
      registerSessionThread: (sessionId, threadId) => this.registerSessionThread(sessionId, threadId),
      emit: (message, persistedMessage) => this.eventPublisher.emit(message, persistedMessage),
      emitLiveEvent: (message) => this.eventPublisher.emitLiveEvent(message),
    });
    this.generatedImageController = new SessionGeneratedImageController({
      importService: this.importService,
      generatedImageCollector: this.generatedImageCollector,
      assistantSessionRuntime: this.assistantSessionRuntime,
      emitSessionGeneratedImage: (payload, sourceTimestamp) =>
        this.eventPublisher.emitSessionGeneratedImage(payload, sourceTimestamp),
    });
    this.externalSyncController = new SessionExternalSyncController({
      getSessionById: (sessionId) => this.sessionStore.getSessionById(sessionId),
      sessionStore: this.sessionStore,
      historyStore: this.historyStore,
      importService: this.importService,
      externalSyncCursorStore: this.externalSyncCursorStore,
      emit: (message, persistedMessage) => this.eventPublisher.emit(message, persistedMessage),
      emitSessionStatus: (session) => this.eventPublisher.emitSessionStatus(session),
    });
    this.sessionReconciliation = createSessionReconciliationService({
      appServerClient: this.appServerClient,
      historyStore: this.historyStore,
      turnLock: this.turnLock,
      listSessions: () => {
        this.startBranchController?.collectDrafts();
        return this.listSessions();
      },
      getSessionById: (id) => this.sessionStore.getSessionById(id),
      getCodexEventHandler: () => this.codexEventHandler,
    });

    this.runtimeAdapters = createRuntimeAdapterRegistry({
      config: this.config,
      sessionStore: this.sessionStore,
      approvalStore: this.approvalStore,
      inputRequestStore: this.inputRequestStore,
      sessionInputs: this.sessionInputs,
      events: this.eventPublisher,
      options,
      getSessionFailover: () => this.sessionFailoverController,
      resolveAssistantWorkspace: (sessionId) => this.assistantSessionRuntime.ensureWorkspace(sessionId),
    });

    const ctx: SessionManagerContext = {
      config: this.config,
      sessionStore: this.sessionStore,
      approvalStore: this.approvalStore,
      inputRequestStore: this.inputRequestStore,
      historyStore: this.historyStore,
      appServerClient: this.appServerClient,
      claudeCodeClient: this.claudeCodeClient,
      piAgentClient: this.piAgentClient,
      deepseekHarnessClient: this.deepseekHarnessClient,
      importService: this.importService,
      claudeImportService: this.claudeImportService,
      antigravityImportService: this.antigravityImportService,
      turnLock: this.turnLock,
      generatedImageCollector: this.generatedImageCollector,
      skillResolver: this.skillResolver,
      memorySettingsReader: this.memorySettingsReader,
      runtimeModelCapabilities: this.runtimeModelCapabilities,
      turnFileUndo: options.turnFileUndo,
      branchCoordinator: this.branchCoordinator,
      handoffs: this.handoffs,
      sessionInputs: this.sessionInputs,
      sessionReconciliation: this.sessionReconciliation,
      assistantSessionRuntime: this.assistantSessionRuntime,
      assistantApi: this.assistantApi,
      gatewayMemory: this.gatewayMemory,
      assistantSessionPolicyService: this.assistantSessionPolicyService,
      assistantSessionCapability: this.assistantSessionCapability,
      scheduleToolPolicy: this.scheduleToolPolicy,
      memoryToolPolicy: this.memoryToolPolicy,
      browserToolPolicy: this.browserToolPolicy,
      onSessionInterrupted: this.onSessionInterruptedCallback,
      userPluginManager: this.userPluginManager,
      runtimeCapabilityAggregator: this.runtimeCapabilityAggregator,
      sessionProviderResolver: this.sessionProviderResolver,
      resolveActiveCodexAccountId:
        options.resolveActiveCodexAccountId ?? options.accountFailover?.resolveActiveCodexAccountId,
      resolveActiveAntigravityAccountId:
        options.resolveActiveAntigravityAccountId ?? options.accountFailover?.resolveActiveAntigravityAccountId,
      accountFailover: options.accountFailover,
      runtimeAdapters: this.runtimeAdapters,
      threadToSessionId: this.threadToSessionId,
      appliedMemoryModesByThreadId: this.appliedMemoryModesByThreadId,
      startupOperations: this.startupOperations,
      deliveringStructuredAnswers: this.deliveringStructuredAnswers,
      providerPolicyServices: this.providerPolicyServices,
      providerPolicyFactory: options.providerPolicyService,
      events: this.eventPublisher,
      subagents: this.subagentController,
      generatedImages: this.generatedImageController,
      externalSync: this.externalSyncController,
      getSessionById: (id) => this.sessionStore.getSessionById(id),
      deleteSession: (id) => this.deleteSession(id),
      findSessionByThreadId: (id) => this.findSessionByThreadId(id),
      findSessionByProviderSessionId: (id) => this.findSessionByProviderSessionId(id),
      registerSessionThread: (sid, tid) => this.registerSessionThread(sid, tid),
      touchActiveTurn: (sid, tid) => this.touchActiveTurn(sid, tid),
      requireSkillResolver: () => this.requireSkillResolver(),
      ensureSessionProviderBinding: (s) => this.ensureSessionProviderBinding(s),
      isRemoteDeepSeekSession: (s) => this.isRemoteDeepSeekSession(s),
      checkProviderBinding: (pid, expectedType) => this.checkProviderBinding(pid, expectedType),
      assertAssistantSessionSupported: () => this.assertAssistantSessionSupported(),
      recordMemoryDelivery: (c, p, t) => this.approvalConfigController.recordMemoryDelivery(c, p, t),
      resetMemoryContext: (s, pr) => this.approvalConfigController.resetMemoryContext(s, pr),
      resolveDefaultSessionMemoryMode: (pid) => this.approvalConfigController.resolveDefaultSessionMemoryMode(pid),
      startSession: (input) => this.startSession(input),
      continueSession: (input) => this.continueSession(input),
      interruptSession: (sid) => this.interruptSession(sid),
      resolveCodexExecutionContext: (input) => this.codexSessionOps.resolveExecutionContext(input),
      applyMemoryModeBestEffort: (tid, mode, sig) => this.codexSessionOps.applyMemoryModeBestEffort(tid, mode, sig),
      cancelStartedCodexTurn: (sid, tid, cid) => this.codexSessionOps.cancelStartedTurn(sid, tid, cid),
      forkCodexSession: (s, i, p, b) => this.codexSessionOps.forkSession(s, i, p, b),
      refreshSessionModelMetadata: (sid) => this.codexEventHandler.refreshSessionModelMetadata(sid),
      resumeClaudeAfterApproval: (sid) => this.claudeBridge.resumeAfterApproval(sid),
      startClaudeSession: (input) => this.claudeBridge.startSession(input),
      continueClaudeSession: (s, p, a, w, r, c) => this.claudeBridge.continueSession(s, p, a, w, r, c),
      steerClaudeSession: (s, p, pp, a, w) => this.claudeBridge.steerSession(s, p, pp, a, w),
      startPiAgentSession: (input) => this.piBridge.startSession(input),
      continuePiAgentSession: (s, i, p) => this.piBridge.continueSession(s, i, p),
      completePiTurn: (s, t, st) => this.piBridge.completeTurn(s, t, st),
      updatePiSessionConfig: (s, i) => this.piBridge.updateSessionConfig(s, i),
      acquirePiConfigSlot: (sid) => this.piBridge.acquireConfigSlot(sid),
      startDeepSeekHarnessSession: (input) => this.deepseekBridge.startSession(input),
      continueDeepSeekHarnessSession: (s, i, p) => this.deepseekBridge.continueSession(s, i, p),
      hasWaitingComputerUseApproval: (gatewaySessionId, computerSessionId) => (
        this.computerUseApprovalWaitingCheck
          ? this.computerUseApprovalWaitingCheck(gatewaySessionId, computerSessionId)
          : undefined
      ),
    };

    this.sessionFailoverController = new SessionFailoverController(ctx);
    ctx.sessionFailover = this.sessionFailoverController;
    this.claudeBridge = new ClaudeRuntimeBridge(ctx);
    this.piBridge = new PiRuntimeBridge(ctx);
    this.deepseekBridge = new DeepSeekRuntimeBridge(ctx);
    this.codexEventHandler = new CodexEventHandler(ctx);
    this.codexSessionOps = new CodexSessionOps(ctx);
    this.importRestoreController = new SessionImportRestoreController(ctx);
    this.approvalConfigController = new SessionApprovalAndConfigController(ctx);
    this.startBranchController = new SessionStartAndBranchController(ctx);
    this.continueController = new SessionContinueController(ctx);
    this.interruptSteerController = new SessionInterruptSteerController(ctx);

    this.appServerClient.onConnectionReady?.((providerId) => {
      for (const session of this.sessionStore.listSessions()) {
        if ((session.provider ?? "codex") === "codex" && (!providerId || session.providerConfigId === providerId)) {
          this.sessionInputs.connectionReset(session.id);
        }
      }
      this.sessionReconciliation.connectionReady(providerId);
    });
    this.appServerClient.onNotification((message) => this.codexEventHandler.handleNotification(message));
    this.appServerClient.onServerRequest((message) => {
      void this.codexEventHandler.handleServerRequest(message);
    });
    this.claudeCodeClient?.onEvent((event) => this.claudeBridge.handleRuntimeEvent(event));
    this.piAgentClient?.onEvent((event) => this.piBridge.handleRuntimeEvent(event));
    this.deepseekHarnessClient?.onEvent((event) => this.deepseekBridge.handleRuntimeEvent(event));
  }

  onSessionEvent(listener: SessionEventListener): () => void {
    return this.eventPublisher.onSessionEvent(listener);
  }

  emitSessionMemoryCaptured(payload: MemoryTurnCapturedEvent & { sessionId: string }): void {
    this.eventPublisher.emitSessionMemoryCaptured(payload);
  }

  publishSessionEvent(message: ServerMessage): void {
    this.eventPublisher.emit(message);
  }

  waitForSessionTerminal(
    sessionId: string,
    timeoutMsOrOptions: number | WaitForSessionTerminalOptions,
    options?: WaitForSessionTerminalOptions,
  ): Promise<RemoteSession> {
    return this.eventPublisher.waitForSessionTerminal(sessionId, timeoutMsOrOptions, options);
  }

  listSessions(): RemoteSession[] {
    return this.sessionStore.listSessions().filter(s => !s.pendingFirstTurn);
  }

  getSessionById(sessionId: string): RemoteSession | undefined {
    return this.sessionStore.committedSession(sessionId);
  }

  updateSessionMemoryMode(sessionId: string, mode: SessionMemoryMode): Promise<RemoteSession | undefined> {
    return this.approvalConfigController.updateSessionMemoryMode(sessionId, mode);
  }

  listApprovals(sessionId: string): ApprovalRequest[] {
    return this.approvalConfigController.listApprovals(sessionId);
  }

  listApprovalRules() {
    return this.approvalStore.listRules();
  }

  deleteApprovalRule(ruleId: string): boolean {
    return this.approvalStore.deleteRule(ruleId);
  }

  hideSession(sessionId: string): RemoteSession | undefined {
    return this.sessionStore.updateSession(sessionId, (s) => ({ ...s, hiddenAt: nowIso(), lastUpdatedAt: nowIso() }));
  }

  unhideSession(sessionId: string): RemoteSession | undefined {
    return this.sessionStore.updateSession(sessionId, (s) => ({ ...s, hiddenAt: undefined, lastUpdatedAt: nowIso() }));
  }

  /** 为历史存量内部托管会话补充来源标记并解除对 `hiddenAt` 归档时间戳的借用。 */
  markSessionInternalOrigin(
    sessionId: string,
    internalOrigin: SessionInternalOrigin,
  ): RemoteSession | undefined {
    return this.sessionStore.updateSession(sessionId, (s) => ({
      ...s,
      internalOrigin,
      hiddenAt: undefined,
      lastUpdatedAt: nowIso(),
    }));
  }

  /** 为尚未发起文字对话的智能体线程懒创建轻量宿主会话，供浏览器任务挂载与权限隔离。 */
  createIdleTaskBotSession(input: {
    botId: string;
    title: string;
    workspacePath: string;
    provider: RemoteSession["provider"];
    providerConfigId?: string;
    model?: string;
  }): RemoteSession {
    const id = randomUUID();
    const createdAt = nowIso();
    const session: RemoteSession = {
      id,
      sessionType: "development",
      provider: input.provider ?? "codex",
      ...(input.providerConfigId ? { providerConfigId: input.providerConfigId } : {}),
      ...(input.model ? { modelOverride: input.model, modelLabel: input.model } : {}),
      title: input.title,
      prompt: "",
      workspacePath: input.workspacePath,
      status: "completed",
      canResume: false,
      resumeStatus: "history-only",
      command: "taskbot-session",
      args: [],
      approvalDelegationPolicy: "bot-delegated",
      internalOrigin: "taskbot",
      createdAt,
      lastUpdatedAt: createdAt,
    };
    return this.sessionStore.saveSession(session);
  }

  pinSession(sessionId: string): RemoteSession | undefined {
    return this.sessionStore.updateSession(sessionId, (s) => ({ ...s, pinnedAt: s.pinnedAt ?? nowIso(), lastUpdatedAt: nowIso() }));
  }

  unpinSession(sessionId: string): RemoteSession | undefined {
    return this.sessionStore.updateSession(sessionId, (s) => ({ ...s, pinnedAt: undefined, lastUpdatedAt: nowIso() }));
  }

  updateSessionDisplayName(sessionId: string, displayName: string | undefined): RemoteSession | undefined {
    const normalizedDisplayName = displayName?.trim();
    if (normalizedDisplayName && Array.from(normalizedDisplayName).length > 80) {
      throw new Error("display_name_too_long");
    }
    return this.sessionStore.updateSession(sessionId, (s) => ({
      ...s,
      displayName: normalizedDisplayName || undefined,
      lastUpdatedAt: nowIso(),
    }));
  }

  private async removeDraftAttachments(session: RemoteSession) {
    if (!/^[a-f0-9-]{36}$/i.test(session.id) ||
        !isPathWithinAllowedRoots(session.workspacePath, this.config.allowedFilesystemRoots)) return;
    const dir = path.resolve(session.workspacePath, ".rcodex", "attachments", session.id);
    try {
      // 工作区由用户控制，父目录被换成符号链接时绝不跟随删除。
      if (await fs.realpath(dir) === dir) await fs.rm(dir, {recursive:true, force:true});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("[draft] 附件目录清理失败");
    }
  }

  deleteSession(sessionId: string): boolean {
    if (this.sessionStore.isStaging(sessionId)) return false;
    this.assistantApi.cancel(sessionId);
    const existingSession = this.sessionStore.getSessionById(sessionId);
    if (!existingSession) return false;

    if (existingSession.pendingFirstTurn && existingSession.sessionType !== "assistant")
      void this.removeDraftAttachments(existingSession);
    const subagentSnapshot = this.getSessionSubagentSnapshot(sessionId);
    for (const agent of subagentSnapshot?.agents ?? []) {
      if (agent.threadId) this.subagentHistoryStore.deleteThread(sessionId, agent.threadId);
    }
    this.subagentHistoryStore.deleteSession(sessionId);
    this.eventPublisher.deleteSessionState(sessionId);
    this.sessionFailoverController.deleteSession(sessionId);
    this.sessionStore.deleteSession(sessionId);
    this.runtimeAdapters.delete(existingSession.provider, sessionId);
    if (existingSession.sessionType === "assistant") {
      void this.assistantSessionRuntime.removeWorkspace(sessionId).catch(() => console.warn("[session] 助手工作区清理失败"));
    }
    if (existingSession.handoffKind) {
      void this.handoffs.remove(sessionId).catch(() => console.warn("[handoff] 清理摘要失败"));
    }
    this.piBridge.deleteSessionState(sessionId);
    this.historyStore.delete(sessionId);
    this.approvalStore.deleteBySession(sessionId);
    this.inputRequestStore.deleteBySession(sessionId);
    this.subagentController.deleteSession(sessionId);
    // 子 Agent 与父线程共用同一张反向索引。删除会话时按 value 清理，避免残留。
    for (const [threadId, mappedSessionId] of this.threadToSessionId) {
      if (mappedSessionId === sessionId) {
        this.threadToSessionId.delete(threadId);
        this.appliedMemoryModesByThreadId.delete(threadId);
      }
    }
    this.appliedMemoryModesByThreadId.delete(getProviderSessionId(existingSession));
    return true;
  }

  listInputRequests(sessionId: string): InputRequest[] {
    this.sessionInputs.closeInactive(sessionId);
    return this.inputRequestStore.listBySession(sessionId);
  }

  listSessionEvents(sessionId: string, maxRounds = 5) {
    return this.sessionInputs.decorateHistory(sessionId, this.historyStore.listRecentConversationEntries(sessionId, maxRounds));
  }

  async listSessionEventsAsync(sessionId: string, maxRounds = 5) {
    return this.sessionInputs.decorateHistory(sessionId, await this.historyStore.listRecentConversationEntriesAsync(sessionId, maxRounds));
  }

  listRecentSessionEvents(sessionId: string, maxEntries: number) {
    return this.sessionInputs.decorateHistory(sessionId, this.historyStore.listRecentEntries(sessionId, maxEntries));
  }

  async listSessionEventSnapshot(sessionId: string, maxEntries: number, cursor: { before?: string; after?: string }) {
    return this.sessionInputs.decorateHistory(sessionId, await this.historyStore.listSnapshot(sessionId, maxEntries, cursor));
  }

  listAgentTimelineItems(sessionId: string, limit: number, beforeSequence?: number): TimelineItem[] {
    return this.eventPublisher.listAgentTimelineItems(sessionId, limit, beforeSequence);
  }

  listAgentTimelineItemsAfter(sessionId: string, afterSequence: number, limit: number): { items: TimelineItem[]; hasMore: boolean } {
    return this.eventPublisher.listAgentTimelineItemsAfter(sessionId, afterSequence, limit);
  }

  hasMaterializedAgentTimelineItem(sessionId: string, itemId: string): boolean {
    return this.eventPublisher.hasMaterializedAgentTimelineItem(sessionId, itemId);
  }

  getAgentTimelineSequence(sessionId: string): number {
    return this.eventPublisher.getAgentTimelineSequence(sessionId);
  }

  readAgentContent(sessionId: string, contentRef: string, offset?: number, maxBytes?: number): Promise<AgentContentPage> {
    return this.eventPublisher.readAgentContent(sessionId, contentRef, offset, maxBytes);
  }

  readAllRetainedAgentContent(sessionId: string, contentRef: string): Promise<AgentContentPage> {
    return this.eventPublisher.readAllRetainedAgentContent(sessionId, contentRef);
  }

  flushAgentPersistence(): Promise<void> { return this.eventPublisher.flushAgentPersistence(); }
  listRecentSessionEventsBefore(sessionId: string, maxEntries: number, beforeTimestamp: string) {
    return this.sessionInputs.decorateHistory(sessionId, this.historyStore.listRecentEntriesBefore(sessionId, maxEntries, beforeTimestamp));
  }
  listRecentSessionEventsAfter(sessionId: string, maxEntries: number, afterTimestamp: string) {
    return this.sessionInputs.decorateHistory(sessionId, this.historyStore.listRecentEntriesAfter(sessionId, maxEntries, afterTimestamp));
  }
  getSubagentStopCapabilities(sessionId: string) { return this.subagentController.getStopCapabilities(sessionId); }
  stopSubagent(sessionId: string, threadId: string) { return this.subagentController.stopSubagent(sessionId, threadId); }
  getSessionSubagentByThreadId(sessionId: string, threadId: string): SessionSubagent | undefined {
    return this.subagentController.getByThreadId(sessionId, threadId);
  }
  /** 仅从内存缓存 O(1) 读取当前会话最新子智能体快照，避免遥测高频读取触发磁盘回放。 */
  getLatestSessionSubagents(sessionId: string): readonly SessionSubagent[] | undefined {
    return this.subagentController.getLatest(sessionId)?.agents;
  }
  listRecentSessionSubagentEvents(sessionId: string, threadId: string, maxEntries: number) {
    return this.subagentHistoryStore.listRecentEntries(sessionId, threadId, maxEntries);
  }
  listRecentSessionSubagentEventsBefore(sessionId: string, threadId: string, maxEntries: number, beforeTimestamp: string) {
    return this.subagentHistoryStore.listRecentEntriesBefore(sessionId, threadId, maxEntries, beforeTimestamp);
  }
  listRecentSessionSubagentEventsAfter(sessionId: string, threadId: string, maxEntries: number, afterTimestamp: string) {
    return this.subagentHistoryStore.listRecentEntriesAfter(sessionId, threadId, maxEntries, afterTimestamp);
  }
  subscribeExternalSessionSync(sessionId: string): () => void { return this.externalSyncController.subscribe(sessionId); }
  syncExternalSessionOnce(sessionId: string): Promise<number> { return this.externalSyncController.syncOnce(sessionId); }

  getSessionRuntimeDiagnostics() {
    const lockedSessionIds = this.turnLock.listLockedSessionIds();
    const lockedSessions = lockedSessionIds.map((sessionId) => {
      const session = this.sessionStore.getSessionById(sessionId);
      return {
        sessionId,
        title: session?.title ?? "",
        status: session?.status ?? "unknown",
        provider: session?.provider ?? "unknown",
        activeTurnId: session?.activeTurnId,
      };
    });
    return {
      reconciliation: this.sessionReconciliation.diagnostics(),
      turnLock: { lockedCount: lockedSessionIds.length, lockedSessionIds, lockedSessions },
      ...(typeof this.appServerClient.getRequestDiagnostics === "function"
        ? { codexRequests: this.appServerClient.getRequestDiagnostics() }
        : {}),
    };
  }

  listImportableThreads(): Promise<ImportableThreadSummary[]> { return this.importRestoreController.listImportableThreads(); }
  listImportableThreadGroups(providers: readonly StoredProviderConfig[] = [], groupsOnly = false) {
    return this.importRestoreController.listImportableThreadGroups(providers, groupsOnly);
  }
  restorePersistedSessions(): Promise<void> { this.startBranchController.collectDrafts(); return this.importRestoreController.restorePersistedSessions(); }
  setComputerUseApprovalWaitingCheck(checker: (gatewaySessionId: string, computerSessionId: string) => boolean): void {
    this.computerUseApprovalWaitingCheck = checker;
  }
  startSessionReconciliation(): void { this.sessionReconciliation.start(); }
  stopSessionReconciliation(): Promise<void> { return this.sessionReconciliation.stop(); }
  reconcileSessionsOnce(): Promise<void> { return this.sessionReconciliation.checkNow(); }
  resolveApproval(sessionId: string, approvalId: string, decision: ApprovalResolveMode, note?: string): Promise<ApprovalRequest | undefined> {
    return this.approvalConfigController.resolveApproval(sessionId, approvalId, decision, note);
  }
  resolveInputRequest(sessionId: string, requestId: string, answers: Record<string, string[]>, options: SubmitInputOptions = {}): Promise<InputRequest | undefined> {
    return this.sessionInputs.submit(sessionId, requestId, answers, options);
  }
  startSession(input: StartSessionRequest): Promise<RemoteSession> { return this.startBranchController.startSession(input); }
  importSession(input: {
    threadId: string;
    title?: string;
    provider?: RemoteSession["provider"];
    onProgress?: (progress: CodexReplayImportProgress) => Promise<void> | void;
  }): Promise<RemoteSession | undefined> {
    return this.importRestoreController.importSession(input);
  }
  continueSession(input: ContinueSessionRequest): Promise<RemoteSession | undefined> { return this.continueController.continueSession(input); }
  interruptSession(sessionId: string): Promise<RemoteSession | undefined> { return this.interruptSteerController.interruptSession(sessionId); }
  steerSession(input: SteerSessionRequest): Promise<RemoteSession | undefined> { return this.interruptSteerController.steerSession(input); }
  branchSession(input: BranchSessionRequest): Promise<RemoteSession | undefined> { return this.startBranchController.branchSession(input); }
  forkSession(input: ForkSessionRequest): Promise<RemoteSession | undefined> { return this.startBranchController.forkSession(input); }
  updateSessionRuntimeConfig(sessionId: string, input: SessionRuntimeConfigInput): Promise<RemoteSession | undefined> {
    return this.approvalConfigController.updateSessionRuntimeConfig(sessionId, input);
  }

  /** 兼容内部集成测试直接注入 Codex JSON-RPC 通知。 */
  private handleNotification(
    message: JsonRpcNotification,
    recovery?: { timestamp: string; skipOutput: boolean },
  ): void {
    this.codexEventHandler.handleNotification(message, recovery);
  }

  private assertAssistantSessionSupported(): void {
    if (!this.assistantSessionCapability.supported) {
      throw new SessionActionUnavailableError(
        "assistant_session_unsupported",
        "当前 Codex 版本不支持日常助手会话，请升级 Codex 与 Gateway",
      );
    }
  }

  private requireSkillResolver(): CodexSkillResolver {
    if (!this.skillResolver) throw new Error("当前 Gateway 未启用 Codex Skill 能力");
    return this.skillResolver;
  }

  private ensureSessionProviderBinding(session: RemoteSession): {
    session: RemoteSession;
    providerConfig?: StoredProviderConfig;
  } {
    if (!this.sessionProviderResolver) return { session };
    const expectedProvider = session.provider ?? "codex";
    if (this.runtimeAdapters.requiresProviderConfigBinding(expectedProvider) && !session.providerConfigId?.trim()) {
      throw new Error("session_provider_config_missing");
    }
    const resolved = this.sessionProviderResolver.resolveForExistingSession({
      provider: expectedProvider,
      providerConfigId: session.providerConfigId,
    });
    if (resolved.sessionProvider !== expectedProvider) throw new Error("session_provider_type_mismatch");
    const nextSession = applySessionProviderBinding(session, resolved, true);
    if (nextSession === session) return { session, providerConfig: resolved.config };
    const boundSession = this.sessionStore.updateSession(
      session.id,
      (current) => applySessionProviderBinding(current, resolved, true),
    ) ?? session;
    return { session: boundSession, providerConfig: resolved.config };
  }

  private isRemoteDeepSeekSession(session: RemoteSession): boolean {
    if (session.provider !== "deepseek-harness") return false;
    if (session.canResume === true && session.providerSessionId?.trim()) return true;
    if (!this.sessionProviderResolver) return false;
    try {
      const resolved = this.sessionProviderResolver.resolveForExistingSession({
        provider: "deepseek-harness",
        providerConfigId: session.providerConfigId,
      });
      return isRemoteDeepSeekProviderConfig(resolved.config);
    } catch {
      return false;
    }
  }

  private checkProviderBinding(providerId: string, expectedProviderType: string): void {
    if (this.sessionProviderResolver && this.sessionProviderResolver.resolveBound(providerId).config.type !== expectedProviderType) {
      throw new Error("session_provider_type_mismatch");
    }
  }

  private findSessionByThreadId(threadId: string | undefined): RemoteSession | undefined {
    if (!threadId) return undefined;
    const mappedSessionId = this.threadToSessionId.get(threadId);
    if (mappedSessionId) {
      const mappedSession = this.sessionStore.getSessionById(mappedSessionId);
      if (mappedSession && !isAssistantApiSession(mappedSession)) return mappedSession;
      this.threadToSessionId.delete(threadId);
    }
    const directSession = this.sessionStore.getSessionById(threadId) ?? this.findSessionByProviderSessionId(threadId);
    if (directSession && !isAssistantApiSession(directSession)) {
      this.registerSessionThread(directSession.id, threadId);
      return directSession;
    }
    // 子 Agent 可能在 started 快照写入映射前立即请求授权，命中后补写 O(1) 索引。
    const fallbackSessionId = this.subagentController.findSessionIdByThreadId(threadId);
    if (fallbackSessionId) {
      const session = this.sessionStore.getSessionById(fallbackSessionId);
      if (session && !isAssistantApiSession(session)) {
        this.registerSessionThread(session.id, threadId);
        return session;
      }
    }
    return undefined;
  }

  private getSessionSubagentSnapshot(sessionId: string): SessionSubagentsUpdatedPayload | undefined {
    return this.subagentController.getSnapshot(sessionId);
  }

  private registerSessionThread(sessionId: string, threadId: string): void {
    const normalizedThreadId = threadId.trim();
    if (!normalizedThreadId || !this.sessionStore.getSessionById(sessionId)) return;
    const mappedSessionId = this.threadToSessionId.get(normalizedThreadId);
    if (mappedSessionId && mappedSessionId !== sessionId) {
      console.warn(`[gateway] Codex 线程映射已更新: threadId=${normalizedThreadId} oldSessionId=${mappedSessionId} newSessionId=${sessionId}`);
    }
    this.threadToSessionId.set(normalizedThreadId, sessionId);
  }

  private findSessionByProviderSessionId(providerSessionId: string | undefined): RemoteSession | undefined {
    if (!providerSessionId) return undefined;
    return this.sessionStore.listSessions().find(
      (session) =>
        getProviderSessionId(session) === providerSessionId
        || (session.pastProviderSessionIds ?? []).includes(providerSessionId),
    );
  }

  private touchActiveTurn(sessionId: string, turnId: string | undefined): void {
    if (!turnId) return;
    const session = this.sessionStore.getSessionById(sessionId);
    // 有活动 ID 时只允许明确的 started 切轮；相同输出也不能触发快照写放大。
    if (
      !session
      || !isActiveSessionStatus(session.status)
      || session.activeTurnId === turnId
      || ((session.provider ?? "codex") === "codex"
        && (session.activeTurnId || session.lastCompletedTurnId === turnId))
    ) {
      return;
    }
    const updatedSession = this.sessionStore.saveSession({
      ...session,
      activeTurnId: turnId,
      lastUpdatedAt: nowIso(),
    });
    this.eventPublisher.emitSessionStatus(updatedSession);
  }
}

export function createCodexSessionManager(
  config: GatewayConfig = loadGatewayConfig(),
  sessionStore = new SessionStore([]),
  approvalStore = new ApprovalStore(),
  inputRequestStore = new InputRequestStore(),
  historyStore = new SessionHistoryStore(),
  appServerClient = new CodexAppServerClient(config),
): CodexSessionManager {
  return new CodexSessionManager(
    config,
    sessionStore,
    approvalStore,
    inputRequestStore,
    historyStore,
    appServerClient,
  );
}
