import type { ProviderType } from "./provider-config.js";
import type {
  SessionPermissionMode,
  SessionProvider,
  SessionType,
} from "./session.js";

export type ProviderMidTurnInputMode = "steer" | "queue_default";

export interface ProviderActionCapabilities {
  continue: boolean;
  interrupt: boolean;
  steer: boolean;
  midTurnInputMode?: ProviderMidTurnInputMode;
  fork: boolean;
  handoff?: boolean;
  rebuild: boolean;
  updateRuntimeConfig: boolean;
}

export interface ProviderRuntimeConfigCapabilities {
  model: boolean;
  reasoningEffort: boolean;
  serviceTier: boolean;
  permissionModes: SessionPermissionMode[];
}

export type ProviderExtensionAccessMode =
  | "manage"
  | "read"
  | "context-required"
  | "isolated"
  | "unavailable";

export interface ProviderFeatureCapabilities {
  memory: boolean;
  agentPresets: boolean;
  contextUsage: boolean;
  accountUsage: boolean;
  extensions: boolean;
  extensionAccess: ProviderExtensionAccessMode;
  externalSessionImport: boolean;
  diagnostics: boolean;
}

export interface ProviderCapabilities {
  sessionTypes: SessionType[];
  actions: ProviderActionCapabilities;
  runtimeConfig: ProviderRuntimeConfigCapabilities;
  features: ProviderFeatureCapabilities;
}

interface ProviderCapabilityTemplate {
  sessionTypes: readonly SessionType[];
  actions: Readonly<ProviderActionCapabilities>;
  runtimeConfig: Omit<Readonly<ProviderRuntimeConfigCapabilities>, "permissionModes"> & {
    permissionModes: readonly SessionPermissionMode[];
  };
  features: Readonly<ProviderFeatureCapabilities>;
}

const SAFE_DEFAULT: ProviderCapabilityTemplate = {
  sessionTypes: ["development"],
  actions: {
    continue: false,
    interrupt: false,
    steer: false,
    fork: false,
    rebuild: false,
    updateRuntimeConfig: false,
  },
  runtimeConfig: {
    model: false,
    reasoningEffort: false,
    serviceTier: false,
    permissionModes: [],
  },
  features: {
    memory: false,
    agentPresets: false,
    contextUsage: false,
    accountUsage: false,
    extensions: false,
    extensionAccess: "unavailable",
    externalSessionImport: false,
    diagnostics: false,
  },
};

const CODEX_CAPABILITIES: ProviderCapabilityTemplate = {
  sessionTypes: ["development", "assistant"],
  actions: {
    continue: true,
    interrupt: true,
    steer: true,
    midTurnInputMode: "steer",
    fork: true,
    handoff: true,
    rebuild: true,
    updateRuntimeConfig: true,
  },
  runtimeConfig: {
    model: true,
    reasoningEffort: true,
    serviceTier: true,
    permissionModes: ["ask", "auto", "full"],
  },
  features: {
    memory: true,
    agentPresets: false,
    contextUsage: true,
    accountUsage: true,
    extensions: true,
    extensionAccess: "manage",
    externalSessionImport: true,
    diagnostics: true,
  },
};

const CLAUDE_CODE_CAPABILITIES: ProviderCapabilityTemplate = {
  sessionTypes: ["development", "assistant"],
  actions: {
    continue: true,
    interrupt: true,
    steer: true,
    midTurnInputMode: "steer",
    fork: false,
    handoff: true,
    rebuild: true,
    updateRuntimeConfig: true,
  },
  runtimeConfig: {
    model: true,
    reasoningEffort: true,
    serviceTier: false,
    permissionModes: [],
  },
  features: {
    memory: false,
    agentPresets: false,
    contextUsage: true,
    accountUsage: false,
    extensions: true,
    extensionAccess: "isolated",
    externalSessionImport: true,
    diagnostics: true,
  },
};

const PI_AGENT_CAPABILITIES: ProviderCapabilityTemplate = {
  sessionTypes: ["development", "assistant"],
  actions: {
    continue: true,
    interrupt: true,
    steer: true,
    midTurnInputMode: "steer",
    fork: false,
    rebuild: true,
    updateRuntimeConfig: true,
  },
  runtimeConfig: {
    model: true,
    reasoningEffort: true,
    serviceTier: false,
    permissionModes: [],
  },
  features: {
    memory: false,
    agentPresets: false,
    contextUsage: false,
    accountUsage: false,
    extensions: true,
    extensionAccess: "read",
    externalSessionImport: false,
    diagnostics: true,
  },
};

const DEEPSEEK_HARNESS_CAPABILITIES: ProviderCapabilityTemplate = {
  sessionTypes: ["development", "assistant"],
  actions: {
    continue: true,
    interrupt: true,
    steer: false,
    fork: false,
    rebuild: true,
    updateRuntimeConfig: true,
  },
  runtimeConfig: {
    model: true,
    reasoningEffort: true,
    serviceTier: false,
    permissionModes: ["ask", "full"],
  },
  features: {
    memory: false,
    agentPresets: true,
    contextUsage: true,
    accountUsage: false,
    extensions: true,
    extensionAccess: "context-required",
    externalSessionImport: false,
    diagnostics: true,
  },
};

function cloneCapabilities(
  template: ProviderCapabilityTemplate,
): ProviderCapabilities {
  return {
    sessionTypes: [...template.sessionTypes],
    actions: { ...template.actions },
    runtimeConfig: {
      ...template.runtimeConfig,
      permissionModes: [...template.runtimeConfig.permissionModes],
    },
    features: { ...template.features },
  };
}

/**
 * 返回当前产品真正支持的 Provider 能力。
 * 未知值采用保守关闭，避免新增运行时在客户端默认获得 Codex 高风险动作。
 */
export function providerCapabilitiesForType(
  type: ProviderType | string | null | undefined,
): ProviderCapabilities {
  switch (type) {
    case "codex":
    case "openai-compatible":
      return cloneCapabilities(CODEX_CAPABILITIES);
    case "claude-code":
      return cloneCapabilities(CLAUDE_CODE_CAPABILITIES);
    case "pi-agent":
      return cloneCapabilities(PI_AGENT_CAPABILITIES);
    case "deepseek-harness":
      return cloneCapabilities(DEEPSEEK_HARNESS_CAPABILITIES);
    case "antigravity":
      return cloneCapabilities({
        ...SAFE_DEFAULT,
        sessionTypes: ["development", "assistant"],
        runtimeConfig: {
          ...SAFE_DEFAULT.runtimeConfig,
          model: true,
          reasoningEffort: true,
          permissionModes: ["ask", "auto", "full"],
        },
        features: { ...SAFE_DEFAULT.features, contextUsage: true },
        actions: { ...SAFE_DEFAULT.actions, continue: true, interrupt: true, steer: true, midTurnInputMode: "queue_default", updateRuntimeConfig: true },
      });
    case "deveco-code":
      // DevEco Code（ACP）无原生权限模式，ask/auto/full 由网关在 request_permission 审批流内代答实现。
      return cloneCapabilities({
        ...SAFE_DEFAULT,
        sessionTypes: ["development", "assistant"],
        runtimeConfig: {
          ...SAFE_DEFAULT.runtimeConfig,
          model: true,
          reasoningEffort: true,
          permissionModes: ["ask", "auto", "full"],
        },
        features: { ...SAFE_DEFAULT.features, contextUsage: true },
        actions: { ...SAFE_DEFAULT.actions, continue: true, interrupt: true, steer: true, midTurnInputMode: "queue_default", updateRuntimeConfig: true },
      });
    default:
      return cloneCapabilities(SAFE_DEFAULT);
  }
}

export function providerCapabilitiesForSessionProvider(
  provider: SessionProvider | string | null | undefined,
): ProviderCapabilities {
  return providerCapabilitiesForType(provider === "codex" ? "codex" : provider);
}

/**
 * 会话启动/续聊时能否携带单会话 permissionMode 覆盖。
 * Claude Code 的权限由 Gateway 的 Claude 配置统一决定，会话层收到该字段会直接抛错；
 * PI Agent 不支持单轮权限覆盖。TaskBot 总会落盘 permissionMode，调用方必须经此判断再透传。
 */
export function supportsSessionPermissionModeOverride(
  provider: SessionProvider | string | null | undefined,
): boolean {
  return provider !== "claude-code" && provider !== "pi-agent";
}
