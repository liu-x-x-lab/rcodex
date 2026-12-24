import type { AntigravityRuntimeClient } from "../antigravity-runtime-client.js";
import type { AntigravitySessionImportService } from "../antigravity-session-import.js";
import type { AgentContentStore } from "../agent-content-store.js";
import type { AgentTimelineStore } from "../agent-timeline-store.js";
import type { AssistantApiTools } from "../assistant-api-tools.js";
import type {
  AssistantSessionPolicy,
  AssistantSessionPolicyService,
} from "../assistant-session-policy.js";
import type { AssistantSessionRuntime } from "../assistant-session-runtime.js";
import type {
  CodexSkillReference,
  CodexThreadOptions,
  CodexTurnInput,
} from "../codex-app-server-client.js";
import type { AssistantSessionCapability } from "../codex-runtime-capabilities.js";
import type { CodexReplayParseState } from "../codex-session-import.js";
import type { DevecoCodeRuntimeClient } from "../deveco-code-runtime-client.js";
import type { GatewayMemoryRuntime } from "../gateway-memory-types.js";
import type { ModelReasoningCapabilities } from "../model-reasoning-capabilities.js";
import type { ServerMessage } from "../protocol.js";
import {
  providerCapabilitiesForSessionProvider,
  type ProviderActionCapabilities,
} from "../provider-capabilities.js";
import type { StoredProviderConfig } from "../provider-config.js";
import type { ScheduleToolPolicy } from "../schedule-tool-policy.js";
import type { MemoryScopeContext } from "../memory-bridge/memory-bridge-types.js";
import type { MemoryToolPolicy } from "../memory-bridge/memory-tool-policy.js";
import type { BrowserToolPolicy, BrowserToolScopeContext } from "../computer-use/browser-tool-policy.js";
import type { RuntimeCapabilityAggregator } from "../skill-center/aggregator.js";
import type { UserPluginManager } from "../user-plugins/manager.js";
import type {
  RemoteSession,
  SessionApprovalDelegationPolicy,
  SessionAttachment,
  SessionInternalOrigin,
  SessionMemoryMode,
  SessionPermissionMode,
  SessionReasoningEffort,
  SessionServiceTier,
  SessionType,
} from "../session.js";
import type { HandoffSummarizer } from "../session-handoff-model.js";
import type { SessionProviderResolver } from "../session-provider-resolver.js";
import type { TurnFileUndoService } from "../turn-file-undo-service.js";
import type { WorkspaceFileReference } from "../workspace-file.js";
import type { AgentRuntimeAdapter } from "./runtime-adapter.js";
import type { SessionAccountFailoverBridge } from "./session-failover-controller.js";

export interface SessionRuntimeConfigInput {
  model?: string;
  reasoningEffort?: SessionReasoningEffort | null;
  serviceTier?: SessionServiceTier | null;
  permissionMode?: SessionPermissionMode;
}

export type NormalizedSessionRuntimeConfig = Omit<SessionRuntimeConfigInput, "reasoningEffort"> & {
  reasoningEffort?: SessionReasoningEffort;
};

export interface SessionRuntimeModelCapabilities {
  getReasoningCapabilities?(
    provider: RemoteSession["provider"] | undefined,
    model: string | undefined,
    providerConfigId?: string,
  ): Promise<ModelReasoningCapabilities | undefined>;
  getDefaultReasoningEffort?(
    provider: RemoteSession["provider"] | undefined,
    model: string | undefined,
    providerConfigId?: string,
  ): SessionReasoningEffort | undefined | Promise<SessionReasoningEffort | undefined>;
  supportsReasoningEffort?(
    provider: RemoteSession["provider"] | undefined,
    model: string | undefined,
    reasoningEffort: SessionReasoningEffort,
    providerConfigId?: string,
  ): boolean | Promise<boolean>;
  supportsServiceTier(
    provider: RemoteSession["provider"] | undefined,
    model: string | undefined,
    serviceTier: SessionServiceTier,
    providerConfigId?: string,
  ): boolean | Promise<boolean>;
}

export interface StartSessionRequest {
  deferFirstTurn?: boolean;
  clientRequestId?: string;
  hasAttachments?: boolean;
  /** 仅内部激活时填入，HTTP 创建接口不得接受这些字段。 */
  draftSessionId?: string;
  attachments?: SessionAttachment[];
  workspaceFileRefs?: WorkspaceFileReference[];
  sessionType?: SessionType;
  workspacePath?: string;
  prompt: string;
  title?: string;
  args?: string[];
  provider?: RemoteSession["provider"];
  providerConfigId?: string;
  codexAccountId?: string;
  antigravityAccountId?: string;
  providerDisplayName?: string;
  /** 仅 Gateway 内部传递，禁止持久化到会话或通过 API 接收。 */
  providerConfig?: StoredProviderConfig;
  agentPreset?: string;
  forkedFromSessionId?: string;
  runtimeConfig?: SessionRuntimeConfigInput;
  skillName?: string;
  scheduleToolsEnabled?: boolean;
  scheduleId?: string;
  scheduleRunId?: string;
  memoryToolsEnabled?: boolean;
  memoryContext?: MemoryScopeContext;
  browserContext?: BrowserToolScopeContext;
  memoryMode?: SessionMemoryMode;
  /** 系统内部托管会话来源（仅 Gateway 内部 Bot/巡检/定时任务透传，外部 HTTP API 禁止注入）。 */
  internalOrigin?: SessionInternalOrigin;
  hiddenAt?: string;
  /** Bot 托管分级审批策略（仅 Gateway 内部 Bot/巡检/定时任务透传）。 */
  approvalDelegationPolicy?: SessionApprovalDelegationPolicy;
  /** 仅 Gateway 内部透传给模型运行器的隐藏系统指令，绝不持久化到会话正文或展示给用户。 */
  hiddenInstructions?: string;
  /** 显式禁用动态 Skill 提示词注入（用于一次性只读 AI 草稿等防污染场景）。 */
  disableDynamicSkills?: boolean;
  /** Gateway 内部 Skill 运行时上下文，用于按 botId/groupId/projectId 精准解析 Scoped Skill。 */
  skillContext?: {
    botId?: string;
    groupId?: string;
    excludeSkillIds?: string[];
  };
}

export interface ContinueSessionRequest {
  clientUserMessageId?: string;
  sessionId: string;
  prompt: string;
  attachments?: SessionAttachment[];
  workspaceFileRefs?: WorkspaceFileReference[];
  runtimeConfig?: SessionRuntimeConfigInput;
  skillName?: string;
  scheduleToolsEnabled?: boolean;
  memoryToolsEnabled?: boolean;
  memoryContext?: MemoryScopeContext;
  browserContext?: BrowserToolScopeContext;
  /** 允许 Bot 复用旧会话时同步补齐内部来源标记（与用户归档语义解耦）。 */
  internalOrigin?: SessionInternalOrigin;
  /** 允许 Bot 复用旧会话时同步补齐/更新托管审批策略。 */
  approvalDelegationPolicy?: SessionApprovalDelegationPolicy;
}

export interface CodexSkillResolver {
  resolveEnabledSkill(cwd: string, name: string, providerId?: string): Promise<CodexSkillReference>;
}

export interface CodexMemorySettingsReader {
  getSettings(providerId?: string): Promise<{ supported: boolean; enabled: boolean }>;
}

export interface SteerSessionRequest {
  deliveryMode?: "steer" | "followUp";
  clientUserMessageId?: string;
  sessionId: string;
  prompt: string;
  attachments?: SessionAttachment[];
  workspaceFileRefs?: WorkspaceFileReference[];
}

export interface ForkSessionRequest {
  sessionId: string;
  prompt?: string;
  title?: string;
  runtimeConfig?: SessionRuntimeConfigInput;
}

export interface CodexSessionManagerOptions {
  handoffSummarizer?: HandoffSummarizer;
  gatewayMemory?: GatewayMemoryRuntime;
  assistantApiTools?: AssistantApiTools;
  assistantApiFetch?: typeof fetch;
  turnFileUndo?: Pick<TurnFileUndoService, "observe" | "beginRun">;
  providerPolicyService?: (providerId: string) => AssistantSessionPolicyService;
  capability?: AssistantSessionCapability;
  runtime?: AssistantSessionRuntime;
  policyService?: AssistantSessionPolicyService;
  scheduleToolPolicy?: ScheduleToolPolicy;
  memoryToolPolicy?: MemoryToolPolicy;
  browserToolPolicy?: BrowserToolPolicy;
  onSessionInterrupted?: (sessionId: string) => void;
  userPluginManager?: UserPluginManager;
  runtimeCapabilityAggregator?: RuntimeCapabilityAggregator;
  timelineStore?: AgentTimelineStore;
  contentStore?: AgentContentStore;
  providerResolver?: SessionProviderResolver;
  resolveActiveCodexAccountId?: (providerId?: string) => string | undefined;
  resolveActiveAntigravityAccountId?: () => string | undefined;
  accountFailover?: SessionAccountFailoverBridge;
  antigravityClient?: AntigravityRuntimeClient;
  antigravityImportService?: AntigravitySessionImportService;
  flushAntigravityBinding?: () => Promise<void>;
  devecoCodeClient?: DevecoCodeRuntimeClient;
  flushDevecoCodeBinding?: () => Promise<void>;
  /** 可选：额外注册的统一运行时适配器（用于通用 ACP 扩展或测试注入）。 */
  runtimeAdapters?: readonly AgentRuntimeAdapter[];
}

export interface CodexExecutionContext {
  workspacePath: string;
  permissionMode?: SessionPermissionMode;
  assistantPolicy?: AssistantSessionPolicy;
  threadPermissionOptions: Pick<
    CodexThreadOptions,
    | "approvalPolicy"
    | "approvalsReviewer"
    | "sandbox"
    | "permissions"
    | "environments"
    | "runtimeWorkspaceRoots"
    | "baseInstructions"
    | "developerInstructions"
    | "config"
  >;
  turnPermissionOptions: Pick<
    CodexTurnInput,
    | "approvalPolicy"
    | "approvalsReviewer"
    | "sandboxPolicy"
    | "environments"
    | "runtimeWorkspaceRoots"
  >;
}

export class SessionActionUnavailableError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly sessionId?: string,
  ) {
    super(message);
    this.name = "SessionActionUnavailableError";
  }
}

export type ProviderSessionAction = keyof ProviderActionCapabilities;

export function sessionProviderDisplayName(session: RemoteSession): string {
  const configured = session.providerDisplayName?.trim();
  if (configured) return configured;
  switch (session.provider) {
    case "claude-code":
      return "Claude Code";
    case "pi-agent":
      return "PI Agent";
    case "deepseek-harness":
      return "DeepSeek Harness";
    case "antigravity":
      return "Antigravity CLI";
    case "deveco-code":
      return "DevEco Code";
    case "codex":
    case undefined:
      return "Codex";
    default:
      return "当前 Provider";
  }
}

export function providerActionUnavailableError(
  session: RemoteSession,
  action: ProviderSessionAction,
): SessionActionUnavailableError {
  const providerName = sessionProviderDisplayName(session);
  const definitions: Record<ProviderSessionAction, { code: string; message: string }> = {
    continue: {
      code: "provider_continue_unsupported",
      message: `${providerName} 当前不支持继续已完成会话，请使用按此配置重建`,
    },
    interrupt: {
      code: "provider_interrupt_unsupported",
      message: `${providerName} 当前不支持中断会话`,
    },
    steer: {
      code: "provider_steer_unsupported",
      message: `${providerName} 当前不支持运行中插话，请等待本轮结束`,
    },
    fork: {
      code: "provider_fork_unsupported",
      message: `${providerName} 当前不支持原生分叉`,
    },
    handoff: { code: "handoff_unavailable", message: `${providerName} 不支持交接会话` },
    rebuild: {
      code: "provider_rebuild_unsupported",
      message: `${providerName} 当前不支持按现有会话重建`,
    },
    updateRuntimeConfig: {
      code: "provider_runtime_config_unsupported",
      message: `${providerName} 当前不支持修改现有会话的运行配置，请使用按此配置重建`,
    },
  };
  const definition = definitions[action];
  return new SessionActionUnavailableError(
    definition.code,
    definition.message,
    session.id,
  );
}

export function requireProviderSessionAction(
  session: RemoteSession,
  action: ProviderSessionAction,
): void {
  const capabilities = providerCapabilitiesForSessionProvider(
    session.provider ?? "codex",
  );
  if (!capabilities.actions[action]) {
    throw providerActionUnavailableError(session, action);
  }
}

export type SessionEventListener = (message: ServerMessage) => void;

export interface ExternalSessionSyncState {
  subscriptionCount: number;
  archivePath?: string;
  offset: number;
  partialLine: string;
  parseState?: CodexReplayParseState;
  cursorTimestampMs: number;
  cursorBootstrapped: boolean;
  seenEventKeys: Set<string>;
  seenAgentMessageSemanticKeys: Map<string, number>;
  timer?: ReturnType<typeof setTimeout>;
  syncing: boolean;
  idlePolls: number;
}

export type JsonRpcNotification = {
  method: string;
  params?: Record<string, unknown>;
};

export type JsonRpcServerRequest = {
  id: string | number;
  method: string;
  params?: Record<string, unknown>;
};

export interface CapturedGeneratedImage {
  sha256: string;
  relativePath: string;
}
