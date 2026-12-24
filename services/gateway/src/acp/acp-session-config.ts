import type {
  InitializeResponse,
  McpServer,
  NewSessionResponse,
  ResumeSessionResponse,
  SessionConfigOption,
} from "@agentclientprotocol/sdk";
import type { SessionPermissionMode, SessionReasoningEffort } from "../session.js";
import type { AcpActiveTurnState } from "./acp-interaction-handler.js";
import {
  configOptionId,
  currentConfigValue,
  hasConfigOptionId,
  hasConfigOptionValue,
  hasModelOption,
  readPromptCapabilities,
  resolveEffectiveAcpModel,
  type AcpPromptCapabilities,
  type AcpSessionModelsInfo,
} from "./acp-model-catalog.js";
import {
  ACP_SESSION_OPEN_TIMEOUT,
  type AcpProcess,
  type AcpProcessHandlers,
} from "./acp-process.js";
import { createAcpError, toAcpError, type AcpAgentProfile } from "./acp-profile.js";

export interface AcpSessionSlot {
  sessionId: string;
  providerConfigId: string;
  cwd: string;
  providerSessionId?: string;
  model?: string;
  reasoningEffort?: SessionReasoningEffort;
  permissionMode?: SessionPermissionMode;
  launchPermissionMode?: SessionPermissionMode;
  contextWindow?: number;
  contextUsedTokens?: number;
  configOptions?: SessionConfigOption[];
  modelsInfo?: AcpSessionModelsInfo;
  modelUpdates?: number;
  promptCapabilities?: AcpPromptCapabilities;
  process?: AcpProcess;
  active?: AcpActiveTurnState;
  /** 单飞插话锁，避免并发插话互相打断。 */
  steering?: boolean;
  /** 插话等待旧轮次取消期间若收到外部中断，则终止插话并收敛会话。 */
  interruptRequested?: boolean;
  idleTimer?: NodeJS.Timeout;
}

export interface OpenAcpSessionDeps {
  profile: AcpAgentProfile;
  handlers: AcpProcessHandlers;
  takeWarmStandby(permissionMode?: SessionPermissionMode): { process: AcpProcess; info: InitializeResponse } | undefined;
  spawnProcess(cwd: string, handlers: AcpProcessHandlers, permissionMode?: SessionPermissionMode): AcpProcess;
  syncConfigOptions(slot: AcpSessionSlot, configOptions?: SessionConfigOption[], modelsInfo?: AcpSessionModelsInfo): void;
  scheduleWarmStandby(permissionMode?: SessionPermissionMode): void;
}

/**
 * 打开或恢复 ACP 会话，并按需同步模型、推理档位与权限模式配置。
 */
export async function openAcpSession(
  deps: OpenAcpSessionDeps,
  slot: AcpSessionSlot,
  restoreId?: string,
  model?: string,
  permissionMode?: SessionPermissionMode,
  reasoningEffort?: SessionReasoningEffort,
  mcpServers?: McpServer[],
): Promise<void> {
  const { profile } = deps;
  const warmed = deps.takeWarmStandby(permissionMode);
  let proc: AcpProcess;
  let info: InitializeResponse;
  if (warmed) {
    proc = slot.process = warmed.process;
    proc.setHandlers(deps.handlers);
    info = warmed.info;
  } else {
    proc = slot.process = deps.spawnProcess(slot.cwd, deps.handlers, permissionMode);
    info = await proc.initialize();
  }
  slot.launchPermissionMode = permissionMode ?? "ask";
  slot.promptCapabilities = readPromptCapabilities(info);
  const args = { cwd: slot.cwd, mcpServers: mcpServers ?? [] };
  let configOptions: SessionConfigOption[] | undefined;
  let modelsInfo: AcpSessionModelsInfo | undefined;

  if (restoreId) {
    try {
      if (info.agentCapabilities?.sessionCapabilities?.resume != null) {
        const result = await proc.call<ResumeSessionResponse & { models?: AcpSessionModelsInfo }>(
          (agent) => agent.request("session/resume", { ...args, sessionId: restoreId }),
          ACP_SESSION_OPEN_TIMEOUT,
        );
        configOptions = result.configOptions ?? undefined;
        modelsInfo = result.models ?? undefined;
      } else if (info.agentCapabilities?.loadSession === true) {
        const result = await proc.call<ResumeSessionResponse & { models?: AcpSessionModelsInfo }>(
          (agent) => agent.request("session/load", { ...args, sessionId: restoreId }),
          ACP_SESSION_OPEN_TIMEOUT,
        );
        configOptions = result.configOptions ?? undefined;
        modelsInfo = result.models ?? undefined;
      } else {
        throw createAcpError(profile, "resume");
      }
    } catch (error) {
      throw toAcpError(profile, error, "resume");
    }
    slot.providerSessionId = restoreId;
  } else {
    const result = await proc.call<
      NewSessionResponse & { models?: AcpSessionModelsInfo; _meta?: unknown }
    >((agent) => agent.request("session/new", args), ACP_SESSION_OPEN_TIMEOUT);
    if (
      typeof result?.sessionId !== "string"
      || !result.sessionId.trim()
      || result.sessionId.length > 512
    ) {
      throw createAcpError(profile, "startup");
    }
    profile.hooks?.onSessionMeta?.(result._meta);
    slot.providerSessionId = result.sessionId;
    configOptions = result.configOptions ?? undefined;
    modelsInfo = result.models ?? undefined;
  }

  deps.syncConfigOptions(slot, configOptions, modelsInfo);
  slot.model = resolveEffectiveAcpModel(slot.configOptions, slot.modelsInfo)?.id;
  if (model) await applyAcpModel(profile, slot, model, slot.configOptions, deps.syncConfigOptions);
  if (reasoningEffort) {
    await applyAcpReasoningEffort(profile, slot, reasoningEffort, slot.configOptions, deps.syncConfigOptions);
  }
  await applyAcpPermissionMode(profile, slot, permissionMode, slot.configOptions, deps.syncConfigOptions);
  if (warmed && info.agentCapabilities?.sessionCapabilities?.close != null) {
    deps.scheduleWarmStandby(permissionMode);
  }
}

export async function applyAcpModel(
  profile: AcpAgentProfile,
  slot: AcpSessionSlot,
  model: string | undefined,
  configOptions: SessionConfigOption[] | undefined,
  syncConfigOptions: OpenAcpSessionDeps["syncConfigOptions"],
): Promise<void> {
  const selected = model?.trim();
  if (!selected || selected === slot.model) return;
  if (profile.strictModelSelection) {
    if (!configOptions || !hasModelOption(configOptions, selected)) {
      throw createAcpError(profile, "failed");
    }
  } else if (configOptions && !hasModelOption(configOptions, selected)) {
    throw createAcpError(profile, "failed");
  }
  if (configOptions && currentConfigValue(configOptions, "model") === selected) {
    slot.model = selected;
    return;
  }
  const configId = configOptionId(configOptions, "model") ?? "model";
  const result = await slot.process!.call<{ configOptions?: SessionConfigOption[] }>((agent) =>
    agent.request("session/set_config_option", {
      sessionId: slot.providerSessionId!,
      configId,
      value: selected,
    }),
  );
  if (
    profile.strictModelSelection
    && currentConfigValue(result?.configOptions, "model") !== selected
  ) {
    throw createAcpError(profile, "failed");
  }
  slot.model = currentConfigValue(result?.configOptions, "model")?.trim() || selected;
  syncConfigOptions(slot, result?.configOptions);
  // 切换模型后以 ACP 返回的最新思考档位为准，避免跨模型沿用旧缓存档位。
  slot.reasoningEffort = currentConfigValue(slot.configOptions, "thought_level");
}

export async function applyAcpReasoningEffort(
  profile: AcpAgentProfile,
  slot: AcpSessionSlot,
  reasoningEffort: SessionReasoningEffort | undefined,
  configOptions: SessionConfigOption[] | undefined,
  syncConfigOptions: OpenAcpSessionDeps["syncConfigOptions"],
): Promise<void> {
  const selected = reasoningEffort?.trim();
  if (!selected || selected === slot.reasoningEffort) return;
  if (profile.strictModelSelection) {
    if (!configOptions || !hasConfigOptionId(configOptions, "thought_level")) return;
  } else if (configOptions && !hasConfigOptionId(configOptions, "thought_level")) {
    return;
  }
  if (configOptions && !hasConfigOptionValue(configOptions, "thought_level", selected)) {
    throw createAcpError(profile, "failed");
  }
  if (configOptions && currentConfigValue(configOptions, "thought_level") === selected) {
    slot.reasoningEffort = selected;
    return;
  }
  const configId = configOptionId(configOptions, "thought_level") ?? "thought_level";
  const result = await slot.process!.call<{ configOptions?: SessionConfigOption[] }>((agent) =>
    agent.request("session/set_config_option", {
      sessionId: slot.providerSessionId!,
      configId,
      value: selected,
    }),
  );
  slot.reasoningEffort = selected;
  syncConfigOptions(slot, result?.configOptions);
}

export async function applyAcpPermissionMode(
  profile: AcpAgentProfile,
  slot: AcpSessionSlot,
  permissionMode: SessionPermissionMode | undefined,
  configOptions: SessionConfigOption[] | undefined,
  syncConfigOptions: OpenAcpSessionDeps["syncConfigOptions"],
): Promise<void> {
  if (profile.permissionStrategy.mode !== "native-config-option") return;
  if (permissionMode === "full") {
    slot.permissionMode = "full";
    return;
  }
  const candidates = profile.permissionStrategy.nativeModeMap?.[permissionMode ?? "ask"];
  if (!candidates) return;
  const configId = configOptionId(configOptions, "mode");
  if (!configOptions || !configId) {
    // 旧 CLI 没有可设置的 mode，普通进程沿用默认询问权限。
    slot.permissionMode = "ask";
    return;
  }
  const selected = candidates.find(({ value }) => hasConfigOptionValue(configOptions, "mode", value));
  if (!selected) throw createAcpError(profile, "failed");
  // 恢复或切换模型后，CLI 的实际值可能与上轮缓存不同。
  if (currentConfigValue(configOptions, "mode") !== selected.value) {
    const result = await slot.process!.call<{ configOptions?: SessionConfigOption[] }>((agent) =>
      agent.request("session/set_config_option", {
        sessionId: slot.providerSessionId!,
        configId,
        value: selected.value,
      }),
    );
    const confirmed = currentConfigValue(result?.configOptions, "mode");
    if (confirmed !== undefined && confirmed !== selected.value) throw createAcpError(profile, "failed");
    syncConfigOptions(slot, result?.configOptions);
  }
  slot.permissionMode = selected.effective;
}
