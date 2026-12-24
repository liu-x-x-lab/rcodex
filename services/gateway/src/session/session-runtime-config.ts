import type { ServerMessage } from "../protocol.js";
import { providerCapabilitiesForSessionProvider } from "../provider-capabilities.js";
import type { StoredProviderConfig } from "../provider-config.js";
import {
  isSessionPermissionMode,
  isSessionReasoningEffort,
  sessionTypeOf,
  type RemoteSession,
  type SessionReasoningEffort,
  type SessionServiceTier,
} from "../session.js";
import type { ResolvedSessionProvider } from "../session-provider-resolver.js";
import {
  SessionActionUnavailableError,
  sessionProviderDisplayName,
  type NormalizedSessionRuntimeConfig,
  type SessionRuntimeConfigInput,
  type SessionRuntimeModelCapabilities,
  type StartSessionRequest,
} from "./session-manager-types.js";

export function nowIso(): string {
  return new Date().toISOString();
}

export function toIsoFromEpochSeconds(value: number | undefined): string {
  if (!value || Number.isNaN(value)) {
    return nowIso();
  }

  return new Date(value * 1000).toISOString();
}

export function createSessionTitle(input: StartSessionRequest): string {
  if (input.title && input.title.trim().length > 0) {
    return input.title.trim();
  }

  const files = input.attachments ?? [];
  if (!input.prompt.trim() && files.length) {
    const images = files.filter(f => f.kind === "image").length;
    if (images !== files.length) return (images ? "附件" : "文件") + "对话（" + files.length + " 个）";
    if (images > 1) return "图片对话（" + images + " 张）";
    const name = files[0].originalName.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "").trim();
    if (!name || /^(?:image(?:[._ -]?\d+)?$|clipboard|img_|screenshot|\d+$|[a-f\d]{32}$|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$)/i.test(name)) return "图片对话";
    return "图片 · " + Array.from(name).slice(0, 24).join("");
  }
  return input.prompt.slice(0, 32) || "Codex 会话";
}

export function normalizeLatestPrompt(prompt: string): string | undefined {
  const normalizedPrompt = prompt.trim();
  return normalizedPrompt.length > 0 ? normalizedPrompt : undefined;
}

export function normalizeRuntimeConfig(
  input: SessionRuntimeConfigInput | undefined,
): NormalizedSessionRuntimeConfig {
  const model = input?.model?.trim();
  const reasoningEffort = input?.reasoningEffort ?? undefined;
  const serviceTier = input?.serviceTier;
  const permissionMode = input?.permissionMode;
  if (reasoningEffort && !isSessionReasoningEffort(reasoningEffort)) {
    throw new Error(
      "reasoningEffort 必须是模型声明的推理档位",
    );
  }
  if (
    serviceTier !== undefined
    && serviceTier !== null
    && serviceTier !== "fast"
  ) {
    throw new Error("unsupported_service_tier");
  }
  if (permissionMode && !isSessionPermissionMode(permissionMode)) {
    throw new Error("unsupported_permission_mode");
  }

  return {
    model: model && model.length > 0 ? model : undefined,
    reasoningEffort,
    serviceTier,
    permissionMode,
  };
}

export function assertReasoningEffortSupported(
  _provider: RemoteSession["provider"] | undefined,
  _model: string | undefined,
  reasoningEffort: SessionReasoningEffort | undefined,
): void {
  if (reasoningEffort && !isSessionReasoningEffort(reasoningEffort)) {
    throw new Error(
      `当前 Provider 或模型不支持 ${reasoningEffort} 推理强度`,
    );
  }
}

export async function resolveSupportedReasoningEffort(
  capabilities: SessionRuntimeModelCapabilities | undefined,
  provider: RemoteSession["provider"] | undefined,
  model: string | undefined,
  reasoningEffort: SessionReasoningEffort | undefined,
  _rejectUnsupported: boolean,
  providerConfigId?: string,
  useConfiguredDefault = true,
): Promise<SessionReasoningEffort | undefined> {
  const inheritPiDefault = provider === "pi-agent" && !reasoningEffort && useConfiguredDefault;
  // 开发会话保留人工默认档位；普通对话的空值表示不向上游传推理参数。
  if (!reasoningEffort && useConfiguredDefault && capabilities?.getDefaultReasoningEffort) {
    reasoningEffort = await capabilities.getDefaultReasoningEffort(provider, model, providerConfigId);
  }
  if (!reasoningEffort) {
    return undefined;
  }

  assertReasoningEffortSupported(provider, model, reasoningEffort);
  // 首次使用时发现目录可能尚无 SDK。继承值交给执行路径安装后、创建原生会话前校验，
  // 避免空目录阻断按需安装；显式选择和历史覆盖仍按目录检查。
  if (inheritPiDefault) return reasoningEffort;
  if (provider === "deepseek-harness" && capabilities?.getReasoningCapabilities) {
    const reasoning = await capabilities.getReasoningCapabilities(provider, model, providerConfigId);
    // 隐藏不支持的控件后，历史会话和旧客户端仍可能保留档位；仅在 DSH 明确
    // 不支持参数时清除它，目录未知/请求失败不能冒充不支持，也不影响其他协议。
    if (reasoning?.status === "unsupported") return undefined;
  }
  if (!capabilities?.supportsReasoningEffort) {
    return reasoningEffort;
  }

  let supported = false;
  try {
    supported = Boolean(
      await capabilities.supportsReasoningEffort(
        provider,
        model,
        reasoningEffort,
        providerConfigId,
      ),
    );
  } catch {
    supported = false;
  }
  if (supported) {
    return reasoningEffort;
  }
  // 显式或历史档位均不能静默降级；用户选择默认后才清除覆盖。
  throw new Error(
    `当前 Provider 或模型不支持 ${reasoningEffort} 推理强度，请选择默认或可用档位`,
  );
}

export function mergeRuntimeConfig(
  session: RemoteSession,
  input: SessionRuntimeConfigInput | undefined,
): NormalizedSessionRuntimeConfig {
  const normalizedInput = normalizeRuntimeConfig(input);
  const capabilities = providerCapabilitiesForSessionProvider(
    session.provider ?? "codex",
  );
  const permissionModes = capabilities.runtimeConfig.permissionModes;
  if (
    normalizedInput.permissionMode
    && !permissionModes.includes(normalizedInput.permissionMode)
  ) {
    throw new SessionActionUnavailableError(
      "provider_permission_mode_unsupported",
      `${sessionProviderDisplayName(session)} 不支持该会话权限模式`,
      session.id,
    );
  }
  const storedPermissionMode = session.permissionMode
    && permissionModes.includes(session.permissionMode)
    ? session.permissionMode
    : undefined;
  const runtimeConfig = {
    model: normalizedInput.model ?? session.modelOverride,
    reasoningEffort: input?.reasoningEffort === null
      ? undefined
      : normalizedInput.reasoningEffort ?? session.reasoningEffort,
    serviceTier:
      normalizedInput.serviceTier !== undefined
        ? normalizedInput.serviceTier
        : session.serviceTier,
    permissionMode: sessionTypeOf(session) === "assistant"
      ? undefined
      : normalizedInput.permissionMode
        ?? storedPermissionMode
        ?? permissionModes[0],
  };
  assertReasoningEffortSupported(
    session.provider ?? "codex",
    runtimeConfig.model ?? session.modelLabel,
    runtimeConfig.reasoningEffort,
  );
  return runtimeConfig;
}

export async function assertServiceTierSupported(
  capabilities: SessionRuntimeModelCapabilities | undefined,
  provider: RemoteSession["provider"] | undefined,
  model: string | undefined,
  serviceTier: SessionServiceTier | null | undefined,
  providerConfigId?: string,
): Promise<void> {
  if (!serviceTier) {
    return;
  }
  if (provider === "claude-code") {
    throw new Error("Claude Code 会话不支持快速模式");
  }

  let supported = false;
  try {
    supported = Boolean(
      await capabilities?.supportsServiceTier(provider, model, serviceTier, providerConfigId),
    );
  } catch {
    supported = false;
  }
  if (!supported) {
    throw new Error("当前模型不支持快速模式");
  }
}

export function codexProviderName(
  providerConfig: StoredProviderConfig | undefined,
): string | undefined {
  return providerConfig?.type === "codex"
    || providerConfig?.type === "openai-compatible"
    ? providerConfig.providerName
    : undefined;
}

export function isActiveSessionStatus(status: RemoteSession["status"]): boolean {
  return (
    status === "starting" ||
    status === "running" ||
    status === "waiting-approval"
  );
}

export function isTerminalSessionStatus(status: RemoteSession["status"]): boolean {
  return (
    status === "completed" || status === "failed" || status === "cancelled"
  );
}

export function hasContradictoryFinishedState(session: RemoteSession): boolean {
  return (
    isActiveSessionStatus(session.status) &&
    !session.activeTurnId &&
    Boolean(session.finishedAt || session.lastTurnFinishedAt)
  );
}

export function terminalStatusFromHistoryMessage(
  message: ServerMessage,
): RemoteSession["status"] | undefined {
  if (
    message.type !== "session-status" &&
    message.type !== "session-finished"
  ) {
    return undefined;
  }

  const status = message.payload.session.status;
  return isTerminalSessionStatus(status) ? status : undefined;
}

export function isMissingActiveTurnError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const message = error.message.toLowerCase();
  return (
    message.includes("thread not found") || message.includes("turn not found")
  );
}

export function getProviderSessionId(session: RemoteSession): string {
  return session.providerSessionId?.trim() || session.id;
}

export function activePermissionProfileId(response: {
  activePermissionProfile?: { id?: string | null } | null;
}): string | undefined {
  const profileId = response.activePermissionProfile?.id?.trim();
  return profileId || undefined;
}

export function mergePastProviderSessionIds(
  existing: string[] | undefined,
  previousId: string | undefined,
  currentId: string | undefined,
): string[] | undefined {
  const normalizedPreviousId = previousId?.trim();
  const normalizedCurrentId = currentId?.trim();
  if (!normalizedPreviousId || normalizedPreviousId === normalizedCurrentId) {
    return existing;
  }

  const merged = [...(existing ?? [])];
  if (!merged.includes(normalizedPreviousId)) {
    merged.push(normalizedPreviousId);
  }

  return merged.length > 0 ? merged : undefined;
}

export function isRemoteDeepSeekProviderConfig(
  providerConfig: StoredProviderConfig | undefined,
): boolean {
  return providerConfig?.type === "deepseek-harness"
    && Boolean(providerConfig.baseUrl?.trim());
}

export function applySessionProviderBinding(
  session: RemoteSession,
  resolved: ResolvedSessionProvider,
  touchLastUpdatedAt: boolean,
): RemoteSession {
  const currentProviderConfigId = session.providerConfigId?.trim();
  const bindingChanged = currentProviderConfigId !== resolved.config.id;
  const providerDisplayName = bindingChanged
    ? resolved.displayName
    : session.providerDisplayName ?? resolved.displayName;
  const provider = session.provider ?? resolved.sessionProvider;
  if (
    currentProviderConfigId === resolved.config.id
    && session.providerDisplayName === providerDisplayName
    && session.provider === provider
  ) {
    return session;
  }

  return {
    ...session,
    provider,
    providerConfigId: resolved.config.id,
    providerDisplayName,
    ...(touchLastUpdatedAt ? { lastUpdatedAt: nowIso() } : {}),
  };
}
