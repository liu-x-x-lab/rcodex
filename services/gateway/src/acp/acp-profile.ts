import { RequestError, type SessionUpdate, type ToolCallUpdate } from "@agentclientprotocol/sdk";
import type {
  AgentRuntimeProtocol,
  RuntimeAdapterProviderId,
} from "../session/runtime-adapter.js";
import type { SessionRuntimeConfigInput } from "../session/session-manager-types.js";
import type { SessionPermissionMode } from "../session.js";

export type AcpErrorCode =
  | "missing"
  | "startup"
  | "auth"
  | "closed"
  | "gateway_restart"
  | "timeout"
  | "cancelled"
  | "resume"
  | "busy"
  | "failed"
  | "max_tokens"
  | "max_turn_requests"
  | "refusal"
  | "limit";

export const BASE_ACP_ENV_KEYS: readonly string[] = [
  "PATH",
  "PATHEXT",
  "COMSPEC",
  "SYSTEMROOT",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "XDG_RUNTIME_DIR",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy", "https_proxy", "all_proxy", "no_proxy",
  "SSL_CERT_FILE",
  "NODE_EXTRA_CA_CERTS",
];

export interface AcpOutputEvent {
  eventType: string;
  chunk: string;
  jsonPayload: Record<string, unknown>;
  fullText?: string;
  fullFields?: Record<string, string>;
}

/**
 * Profile 自定义元工具拦截器（单轮实例），用于把特定 Agent 的过程元工具
 *（如 Antigravity 的 update_steps / update_focus）转为结构化计划或焦点通知，避免产生空白工具行。
 */
export interface AcpTurnToolInterceptor {
  intercept(
    update: ToolCallUpdate,
    emit: (eventType: string, fields: Record<string, unknown>, chunk?: string, fullText?: string) => void,
  ): boolean;
  reset(): void;
}

export interface AcpPermissionStrategy {
  /**
   * - "native-config-option": 通过 ACP session/set_config_option("mode") + 启动参数控制权限（如 Antigravity）。
   * - "gateway-proxy": 由 Gateway 在 session/request_permission 回调中按 full/auto/ask 代答（如 DevEco Code 与通用 ACP CLI）。
   */
  readonly mode: "native-config-option" | "gateway-proxy";
  /** 按优先级匹配 CLI 实际声明的值，记录回退后生效的权限。full 只能由启动参数显式开启。 */
  readonly nativeModeMap?: Partial<Record<"ask" | "auto", readonly {
    value: string;
    effective: "ask" | "auto";
  }[]>>;
  /** 权限模式变化时是否必须重建子进程（例如 CLI 需要带/去 --dangerously-skip-permissions 启动参数）。 */
  requiresProcessRestart?(
    currentMode: SessionPermissionMode | undefined,
    nextMode: SessionPermissionMode | undefined,
  ): boolean;
}

export interface AcpAgentProfile {
  readonly provider: RuntimeAdapterProviderId;
  readonly protocol?: AgentRuntimeProtocol;
  readonly providerType?: string;
  /** 面向用户展示的名称（如 "Antigravity CLI"、"DevEco Code"）。 */
  readonly displayName: string;
  /** 写入会话 modelProvider 字段的名称（如 "Antigravity"、"DevEco Code"）。 */
  readonly modelProvider: string;
  /** 错误文案与事件里使用的简称（如 "Antigravity"、"DevEco Code"）。 */
  readonly shortName: string;
  readonly defaultCommand: string;
  readonly defaultArgs: readonly string[];
  resolveCommand(configuredCommand?: string): string;
  buildSpawnArgs(permissionMode?: SessionPermissionMode): string[];
  readonly extraEnvKeys?: readonly string[];
  readonly clientCapabilities?: Record<string, unknown>;
  readonly permissionStrategy: AcpPermissionStrategy;
  /** 是否要求 session/set_config_option 必须严格校验模型列表与回包 currentValue。 */
  readonly strictModelSelection?: boolean;
  /** 是否开启 ACP elicitation/create 结构化问答回调。 */
  readonly supportsElicitation?: boolean;
  /** 是否支持扫描并导入宿主机外部 CLI 历史会话。 */
  readonly supportsExternalSessionImport?: boolean;
  /** 写入模型 reasoning.source 的标识（缺省 `${provider}-acp`）。 */
  readonly reasoningSource?: string;
  /** 协议事件与审批前缀（向后兼容既有客户端与历史记录）。 */
  readonly approvalMethodPrefix: string;
  readonly noticeEventType: string;
  readonly errorEventType: string;
  readonly testConfigSuccessMessage: string;
  readonly approvalReason: string;
  readonly interruptedByRestartMessage: string;
  readonly permissionExpiredMessage: string;
  readonly unsupportedTurnConfigMessage: string;
  readonly steerStartFailedMessage: string;
  readonly errorMessages?: Partial<Record<AcpErrorCode, string>>;
  readonly hooks?: {
    onSessionMeta?(meta: unknown): void;
    createToolInterceptor?(): AcpTurnToolInterceptor;
    handleExtraSessionUpdate?(
      update: SessionUpdate,
      emit: (eventType: string, fields: Record<string, unknown>) => void,
    ): boolean;
  };
}

export function buildDefaultAcpErrorMessages(
  shortName: string,
  commandHint: string,
): Record<AcpErrorCode, string> {
  return {
    missing: `Gateway 找不到 ${shortName} CLI（${commandHint}），请确认本机已安装。`,
    startup: `无法启动 ${shortName} CLI 或协商 ACP 协议，请检查 CLI 版本。`,
    auth: `请先用 Gateway 的运行用户登录 ${shortName} CLI。`,
    closed: `${shortName} 连接已中断，无法确认本轮是否完成。`,
    gateway_restart: `Gateway 已重启，无法确认 ${shortName} 上一轮是否完成。`,
    timeout: `${shortName} 响应超时。`,
    cancelled: `${shortName} 任务已停止。`,
    resume: `${shortName} 无法恢复原会话；原历史仍可查看。`,
    busy: `${shortName} 当前会话或 CLI 容量已满，请稍后再试。`,
    failed: `${shortName} 未能完成请求。`,
    max_tokens: `${shortName} 本轮回复达到最大输出长度限制。`,
    max_turn_requests: `${shortName} 本轮工具调用次数达到上限。`,
    refusal: `${shortName} 拒绝处理该请求。`,
    limit: `${shortName} 本轮输出超出 Gateway 限制。`,
  };
}

export function resolveAcpErrorMessage(profile: AcpAgentProfile, code: AcpErrorCode): string {
  if (code === "gateway_restart") return profile.interruptedByRestartMessage;
  const override = profile.errorMessages?.[code];
  if (override) return override;
  return buildDefaultAcpErrorMessages(profile.shortName, profile.defaultCommand)[code];
}

export class AcpError extends Error {
  constructor(
    readonly code: AcpErrorCode,
    message: string,
    readonly provider?: string,
  ) {
    super(message);
    this.name = "AcpError";
  }
}

export function createAcpError(profile: AcpAgentProfile, code: AcpErrorCode): AcpError {
  return new AcpError(code, resolveAcpErrorMessage(profile, code), profile.provider);
}

export function toAcpError(
  profile: AcpAgentProfile,
  error: unknown,
  fallback: AcpErrorCode,
): AcpError {
  if (error instanceof AcpError) return error;
  if (error instanceof RequestError && error.code === RequestError.authRequired().code) {
    return createAcpError(profile, "auth");
  }
  return createAcpError(profile, fallback);
}

export function assertAcpTurnConfig(
  profile: Pick<AcpAgentProfile, "unsupportedTurnConfigMessage">,
  input: { skillName?: string; runtimeConfig?: SessionRuntimeConfigInput },
): void {
  if (input.skillName || input.runtimeConfig?.serviceTier) {
    throw new Error(profile.unsupportedTurnConfigMessage);
  }
}

export function buildAcpApprovalRequestMethod(prefix: string, toolKind?: string): string {
  const normalized = toolKind?.trim().toLowerCase();
  if (normalized && /^[a-z0-9_-]{1,32}$/.test(normalized)) {
    return `${prefix}:${normalized}`;
  }
  return prefix;
}
