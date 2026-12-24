import type { ApprovalStore } from "../approval-store.js";
import type { AntigravitySessionImportService } from "../antigravity-session-import.js";
import type { AssistantApiSessionService } from "../assistant-api-session-service.js";
import type { AssistantSessionPolicyService } from "../assistant-session-policy.js";
import type { AssistantSessionRuntime } from "../assistant-session-runtime.js";
import type { ClaudeCodeRuntimeClient } from "../claude-code-runtime-client.js";
import type { ClaudeSessionImportService } from "../claude-session-import.js";
import type { CodexAppServerClient } from "../codex-app-server-client.js";
import type { AssistantSessionCapability } from "../codex-runtime-capabilities.js";
import type { CodexSessionImportService } from "../codex-session-import.js";
import type { GatewayConfig } from "../config.js";
import type { DeepSeekHarnessRuntimeClient } from "../deepseek-harness-runtime-client.js";
import type { GatewayMemoryRuntime, MemoryTurnContext, PreparedMemory } from "../gateway-memory-types.js";
import type { GeneratedImageCollector } from "../generated-image-collector.js";
import type { InputRequestStore } from "../input-request-store.js";
import type { PiAgentRuntimeClient } from "../pi-agent-runtime-client.js";
import type { StoredProviderConfig } from "../provider-config.js";
import type { ScheduleToolPolicy } from "../schedule-tool-policy.js";
import type { MemoryScopeContext } from "../memory-bridge/memory-bridge-types.js";
import type { MemoryToolPolicy } from "../memory-bridge/memory-tool-policy.js";
import type { BrowserToolPolicy, BrowserToolScopeContext } from "../computer-use/browser-tool-policy.js";
import type { RuntimeCapabilityAggregator } from "../skill-center/aggregator.js";
import type { UserPluginManager } from "../user-plugins/manager.js";
import type {
  RemoteSession,
  SessionAttachment,
  SessionMemoryMode,
  SessionPermissionMode,
  SessionType,
} from "../session.js";
import type { SessionBranchCoordinator } from "../session-branch.js";
import type { SessionHandoffService } from "../session-handoff.js";
import type { SessionHistoryStore } from "../session-history.js";
import type { SessionInputService } from "../session-input-service.js";
import type { SessionProviderResolver } from "../session-provider-resolver.js";
import type { SessionReconciliationService } from "../session-reconciliation-service.js";
import type { SessionStartupOperation } from "../session-startup-operation.js";
import type { SessionStore } from "../session-store.js";
import type { SessionTurnLock } from "../session-turn-lock.js";
import type { WorkspaceFileReference } from "../workspace-file.js";
import type { RuntimeAdapterRegistry } from "./runtime-adapter-registry.js";
import type { SessionEventPublisher } from "./session-event-publisher.js";
import type { SessionExternalSyncController } from "./session-external-sync.js";
import type {
  SessionAccountFailoverBridge,
  SessionFailoverController,
} from "./session-failover-controller.js";
import type { SessionGeneratedImageController } from "./session-generated-images.js";
import type {
  CodexExecutionContext,
  CodexMemorySettingsReader,
  CodexSessionManagerOptions,
  CodexSkillResolver,
  ContinueSessionRequest,
  ForkSessionRequest,
  SessionRuntimeConfigInput,
  SessionRuntimeModelCapabilities,
  StartSessionRequest,
} from "./session-manager-types.js";
import type { SessionSubagentController } from "./session-subagent-controller.js";

/**
 * CodexSessionManager 内部各职责控制器与 Runtime 桥接层共享的依赖上下文。
 * 只通过类型引用组织协作边界，避免循环导入与重复的回调样板。
 */
export interface SessionManagerContext {
  config: GatewayConfig;
  sessionStore: SessionStore;
  approvalStore: ApprovalStore;
  inputRequestStore: InputRequestStore;
  historyStore: SessionHistoryStore;
  appServerClient: CodexAppServerClient;
  claudeCodeClient?: ClaudeCodeRuntimeClient;
  piAgentClient?: PiAgentRuntimeClient;
  deepseekHarnessClient?: DeepSeekHarnessRuntimeClient;
  importService: CodexSessionImportService;
  claudeImportService: ClaudeSessionImportService;
  antigravityImportService: AntigravitySessionImportService;
  turnLock: SessionTurnLock;
  generatedImageCollector: GeneratedImageCollector;
  skillResolver?: CodexSkillResolver;
  memorySettingsReader?: CodexMemorySettingsReader;
  runtimeModelCapabilities?: SessionRuntimeModelCapabilities;
  turnFileUndo?: CodexSessionManagerOptions["turnFileUndo"];
  branchCoordinator: SessionBranchCoordinator;
  handoffs: SessionHandoffService;
  sessionInputs: SessionInputService;
  sessionReconciliation: SessionReconciliationService;
  assistantSessionRuntime: AssistantSessionRuntime;
  assistantApi: AssistantApiSessionService;
  gatewayMemory?: GatewayMemoryRuntime;
  assistantSessionPolicyService: AssistantSessionPolicyService;
  assistantSessionCapability: AssistantSessionCapability;
  scheduleToolPolicy?: ScheduleToolPolicy;
  memoryToolPolicy?: MemoryToolPolicy;
  browserToolPolicy?: BrowserToolPolicy;
  onSessionInterrupted?: (sessionId: string) => void;
  userPluginManager?: UserPluginManager;
  runtimeCapabilityAggregator?: RuntimeCapabilityAggregator;
  sessionProviderResolver?: SessionProviderResolver;
  resolveActiveCodexAccountId?: (providerId?: string) => string | undefined;
  resolveActiveAntigravityAccountId?: () => string | undefined;
  accountFailover?: SessionAccountFailoverBridge;
  sessionFailover?: SessionFailoverController;
  runtimeAdapters: RuntimeAdapterRegistry;

  // 共享运行态索引表与控制器
  threadToSessionId: Map<string, string>;
  appliedMemoryModesByThreadId: Map<string, SessionMemoryMode>;
  startupOperations: Map<string, SessionStartupOperation>;
  deliveringStructuredAnswers: Set<string>;
  providerPolicyServices: Map<string, AssistantSessionPolicyService>;
  providerPolicyFactory?: (providerId: string) => AssistantSessionPolicyService;
  events: SessionEventPublisher;
  subagents: SessionSubagentController;
  generatedImages: SessionGeneratedImageController;
  externalSync: SessionExternalSyncController;

  // 跨模块协作入口
  getSessionById: (sessionId: string) => RemoteSession | undefined;
  deleteSession: (sessionId: string) => boolean;
  findSessionByThreadId: (threadId: string | undefined) => RemoteSession | undefined;
  findSessionByProviderSessionId: (providerSessionId: string | undefined) => RemoteSession | undefined;
  registerSessionThread: (sessionId: string, threadId: string) => void;
  touchActiveTurn: (sessionId: string, turnId: string | undefined) => void;
  requireSkillResolver: () => CodexSkillResolver;
  ensureSessionProviderBinding: (session: RemoteSession) => {
    session: RemoteSession;
    providerConfig?: StoredProviderConfig;
  };
  isRemoteDeepSeekSession: (session: RemoteSession) => boolean;
  hasWaitingComputerUseApproval?: (gatewaySessionId: string, computerSessionId: string) => boolean | undefined;
  checkProviderBinding: (providerId: string, expectedProviderType: string) => void;
  assertAssistantSessionSupported: () => void;

  // 记忆与配置协作
  recordMemoryDelivery: (
    context: MemoryTurnContext,
    prepared: PreparedMemory | undefined,
    turnId: string | undefined,
  ) => Promise<void>;
  resetMemoryContext: (session: RemoteSession, preserveReferences?: boolean) => Promise<void>;
  resolveDefaultSessionMemoryMode: (providerId?: string) => Promise<SessionMemoryMode>;

  // 运行时协作入口
  startSession: (input: StartSessionRequest) => Promise<RemoteSession>;
  continueSession: (input: ContinueSessionRequest) => Promise<RemoteSession | undefined>;
  interruptSession: (sessionId: string) => Promise<RemoteSession | undefined>;
  resolveCodexExecutionContext: (input: {
    providerConfigId?: string;
    providerConfig?: StoredProviderConfig;
    sessionType: SessionType;
    sessionId: string;
    workspacePath?: string;
    permissionMode?: SessionPermissionMode;
    prompt: string;
    forceRefresh?: boolean;
    scheduleToolsEnabled?: boolean;
    memoryToolsEnabled?: boolean;
    memoryContext?: MemoryScopeContext;
    internalOrigin?: RemoteSession["internalOrigin"];
    scheduleId?: string;
    scheduleRunId?: string;
    browserToolsEnabled?: boolean;
    browserContext?: BrowserToolScopeContext;
    hiddenInstructions?: string;
  }) => Promise<CodexExecutionContext>;
  applyMemoryModeBestEffort: (
    threadId: string,
    mode: SessionMemoryMode,
    signal?: AbortSignal,
  ) => Promise<void>;
  cancelStartedCodexTurn: (
    sessionId: string,
    threadId: string,
    confirmedTurnId?: string,
  ) => Promise<void>;
  forkCodexSession: (
    sourceSession: RemoteSession,
    input: ForkSessionRequest,
    providerConfig?: StoredProviderConfig,
    branch?: { sessionId: string; lastTurnId: string; requestedTurnId?: string },
  ) => Promise<RemoteSession | undefined>;
  refreshSessionModelMetadata: (sessionId: string) => Promise<void>;
  resumeClaudeAfterApproval: (sessionId: string) => void;
  startClaudeSession: (input: StartSessionRequest) => Promise<RemoteSession>;
  continueClaudeSession: (
    session: RemoteSession,
    prompt: string,
    attachments: SessionAttachment[],
    workspaceFileRefs: WorkspaceFileReference[],
    inputRuntimeConfig?: SessionRuntimeConfigInput,
    providerConfig?: Extract<StoredProviderConfig, { type: "claude-code" }>,
  ) => Promise<RemoteSession | undefined>;
  steerClaudeSession: (
    session: RemoteSession,
    prompt: string,
    providerPrompt: string,
    attachments: SessionAttachment[],
    workspaceFileRefs: WorkspaceFileReference[],
  ) => Promise<RemoteSession | undefined>;
  startPiAgentSession: (input: StartSessionRequest) => Promise<RemoteSession>;
  continuePiAgentSession: (
    session: RemoteSession,
    input: ContinueSessionRequest,
    providerConfig?: StoredProviderConfig,
  ) => Promise<RemoteSession | undefined>;
  completePiTurn: (
    session: RemoteSession,
    turnId: string,
    status: "completed" | "failed" | "cancelled",
  ) => void;
  updatePiSessionConfig: (
    session: RemoteSession,
    input: SessionRuntimeConfigInput,
  ) => Promise<RemoteSession | undefined>;
  acquirePiConfigSlot: (sessionId: string) => () => void;
  startDeepSeekHarnessSession: (input: StartSessionRequest) => Promise<RemoteSession>;
  continueDeepSeekHarnessSession: (
    session: RemoteSession,
    input: ContinueSessionRequest,
    providerConfig?: Extract<StoredProviderConfig, { type: "deepseek-harness" }>,
  ) => Promise<RemoteSession | undefined>;
}
