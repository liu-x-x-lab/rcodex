import type { ApprovalRequest, ApprovalResolveMode } from "../approval.js";
import type {
  RemoteSession,
  SessionAttachment,
  SessionPermissionMode,
  SessionProvider,
} from "../session.js";
import type { WorkspaceFileReference } from "../workspace-file.js";
import type {
  ContinueSessionRequest,
  SessionRuntimeConfigInput,
} from "./session-manager-types.js";

export type AgentRuntimeProtocol = "acp" | "native";

/** 允许标准 SessionProvider 自动补全，同时兼容通用 ACP 扩展或测试用虚拟 Provider。 */
export type RuntimeAdapterProviderId = SessionProvider | (string & {});

export interface SteerRuntimeInput {
  prompt: string;
  providerPrompt: string;
  attachments?: SessionAttachment[];
  workspaceFileRefs?: WorkspaceFileReference[];
  clientUserMessageId?: string;
}

/**
 * 受管运行时的静态描述，用于已声明但当前未启用客户端的 Provider 给出明确错误与绑定保护。
 */
export interface ManagedRuntimeDescriptor {
  readonly provider: RuntimeAdapterProviderId;
  readonly protocol: AgentRuntimeProtocol;
  /** 对应 StoredProviderConfig.type，用于校验会话与 Provider 配置类型一致。 */
  readonly providerType: string;
  readonly displayName: string;
  readonly requiresProviderConfigBinding: boolean;
  readonly supportsExternalSessionImport: boolean;
  /** 可选配置校验：即便运行时客户端未装配，仍可校验会话级参数边界。 */
  assertTurnConfig?(input: {
    skillName?: string;
    runtimeConfig?: SessionRuntimeConfigInput;
  }): void;
}

/**
 * Gateway 会话编排层面向所有 Agent 运行时的统一生命周期契约。
 * 不暴露任何特定协议（如 ACP/Codex/Claude）的私有结构，便于后续平滑扩展其他运行时。
 */
export interface AgentRuntimeAdapter extends ManagedRuntimeDescriptor {
  readonly modelProvider: string;
  readonly defaultCommand: string;
  readonly defaultArgs: readonly string[];

  assertTurnConfig(input: {
    skillName?: string;
    runtimeConfig?: SessionRuntimeConfigInput;
  }): void;

  resolveModelLabel(model?: string): string | undefined;

  start(
    session: RemoteSession,
    checkBinding: () => void,
    attachments?: SessionAttachment[],
    hiddenInstructions?: string,
    workspaceFileRefs?: WorkspaceFileReference[],
  ): Promise<RemoteSession>;

  continue(
    session: RemoteSession,
    input: ContinueSessionRequest,
    checkBinding: () => void,
  ): Promise<RemoteSession | undefined>;

  steer?(
    session: RemoteSession,
    input: SteerRuntimeInput,
    checkBinding: () => void,
  ): Promise<{ session: RemoteSession | undefined; turnId: string }>;

  interrupt(sessionId: string): Promise<RemoteSession | undefined>;

  resolveApproval(
    session: RemoteSession,
    approval: ApprovalRequest,
    decision: ApprovalResolveMode,
    note?: string,
  ): ApprovalRequest | undefined | Promise<ApprovalRequest | undefined>;

  /** 可选：处理阻塞式结构化问答（如 ACP elicitation）。 */
  resolveInputRequest?(
    sessionId: string,
    turnId: string | undefined,
    requestId: string,
    answers: Record<string, string[]>,
    skipped: string[],
    cancel: boolean,
  ): boolean;

  /** 可选：运行中同步切换权限模式。 */
  updatePermissionMode?(sessionId: string, permissionMode?: SessionPermissionMode): void;

  /** Gateway 启动/重启时恢复历史会话与过期审批。 */
  restore(session: RemoteSession): void;

  /** 删除会话时清理运行时槽位与关联进程。 */
  delete(sessionId: string): void;
}
