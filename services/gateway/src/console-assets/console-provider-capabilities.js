const SESSION_TYPES = ["development", "assistant"];
const PERMISSION_MODES = ["ask", "auto", "full"];
const ACTION_KEYS = [
  "continue",
  "interrupt",
  "steer",
  "fork",
  "handoff",
  "rebuild",
  "updateRuntimeConfig",
];
const RUNTIME_CONFIG_KEYS = ["model", "reasoningEffort", "serviceTier"];
const FEATURE_KEYS = [
  "memory",
  "agentPresets",
  "contextUsage",
  "accountUsage",
  "extensions",
  "diagnostics",
];
const EXTENSION_ACCESS_MODES = [
  "manage",
  "read",
  "context-required",
  "isolated",
  "unavailable",
];

const SAFE_DEFAULT = {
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

const KNOWN_CAPABILITIES = {
  codex: {
    sessionTypes: ["development", "assistant"],
    actions: {
      continue: true,
      interrupt: true,
      steer: true,
      fork: true,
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
  },
  "claude-code": {
    sessionTypes: ["development", "assistant"],
    actions: {
      continue: true,
      interrupt: true,
      steer: true,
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
      contextUsage: true,
      accountUsage: false,
      extensions: true,
      extensionAccess: "isolated",
      externalSessionImport: true,
      diagnostics: true,
    },
  },
  "pi-agent": {
    sessionTypes: ["development", "assistant"],
    actions: {
      continue: true,
      interrupt: true,
      steer: true,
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
  },
  "deepseek-harness": {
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
  },
  antigravity: {
    ...SAFE_DEFAULT,
    sessionTypes: ["development", "assistant"],
    runtimeConfig: {
      ...SAFE_DEFAULT.runtimeConfig,
      model: true,
      reasoningEffort: true,
      permissionModes: ["ask", "auto", "full"],
    },
    features: { ...SAFE_DEFAULT.features, contextUsage: true },
    actions: { ...SAFE_DEFAULT.actions, continue: true, interrupt: true, steer: true, updateRuntimeConfig: true },
  },
  // DevEco Code（ACP）权限模式 ask/auto/full 由网关在审批流内代答实现，与后端能力保持一致。
  "deveco-code": {
    ...SAFE_DEFAULT,
    sessionTypes: ["development", "assistant"],
    runtimeConfig: {
      ...SAFE_DEFAULT.runtimeConfig,
      model: true,
      reasoningEffort: true,
      permissionModes: ["ask", "auto", "full"],
    },
    features: { ...SAFE_DEFAULT.features, contextUsage: true },
    actions: { ...SAFE_DEFAULT.actions, continue: true, interrupt: true, steer: true, updateRuntimeConfig: true },
  },
};

function isObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function uniqueAllowedValues(value, allowed) {
  if (!Array.isArray(value)) {
    return [];
  }
  const allowedSet = new Set(allowed);
  return [...new Set(value.filter((item) => allowedSet.has(item)))];
}

function parseBooleanFields(value, keys) {
  const source = isObject(value) ? value : {};
  return Object.fromEntries(keys.map((key) => [key, source[key] === true]));
}

function parseExtensionAccess(value) {
  return EXTENSION_ACCESS_MODES.includes(value) ? value : "unavailable";
}

function cloneCapabilities(value) {
  return {
    sessionTypes: [...value.sessionTypes],
    actions: { ...value.actions },
    runtimeConfig: {
      ...value.runtimeConfig,
      permissionModes: [...value.runtimeConfig.permissionModes],
    },
    features: { ...value.features },
  };
}

function parseServerCapabilities(value) {
  return {
    sessionTypes: uniqueAllowedValues(value.sessionTypes, SESSION_TYPES),
    actions: parseBooleanFields(value.actions, ACTION_KEYS),
    runtimeConfig: {
      ...parseBooleanFields(value.runtimeConfig, RUNTIME_CONFIG_KEYS),
      permissionModes: uniqueAllowedValues(
        value.runtimeConfig?.permissionModes,
        PERMISSION_MODES,
      ),
    },
    features: {
      ...parseBooleanFields(value.features, FEATURE_KEYS),
      extensionAccess: parseExtensionAccess(value.features?.extensionAccess),
      externalSessionImport: value.features?.externalSessionImport === true,
    },
  };
}

function providerKey(value) {
  const type = String(value?.providerType || value?.type || "").trim();
  if (type === "openai-compatible") {
    return "codex";
  }
  if (KNOWN_CAPABILITIES[type]) {
    return type;
  }
  const provider = String(value?.provider || "").trim();
  return KNOWN_CAPABILITIES[provider] ? provider : "";
}

/** 服务端能力优先；能力字段缺失时只对已知 Provider 使用内建保守矩阵。 */
export function resolveConsoleProviderCapabilities(value) {
  const supplied = isObject(value?.capabilities)
    ? value.capabilities
    : isObject(value) && isObject(value.actions) && isObject(value.runtimeConfig)
      ? value
      : null;
  if (supplied) {
    return parseServerCapabilities(supplied);
  }
  const key = providerKey(value);
  return cloneCapabilities(KNOWN_CAPABILITIES[key] || SAFE_DEFAULT);
}

export function providerSupportsAction(value, action) {
  return resolveConsoleProviderCapabilities(value).actions?.[action] === true;
}

export function providerSupportsFeature(value, feature) {
  return resolveConsoleProviderCapabilities(value).features?.[feature] === true;
}

export function providerPermissionModes(value) {
  return resolveConsoleProviderCapabilities(value).runtimeConfig.permissionModes;
}

export function providerRuntimeConfigRequest(value, input = {}) {
  const capabilities = resolveConsoleProviderCapabilities(value).runtimeConfig;
  const optionalString = (field, enabled) => {
    const normalized = String(field || "").trim();
    return enabled && normalized ? normalized : null;
  };
  return {
    model: optionalString(input.model, capabilities.model),
    reasoningEffort: optionalString(
      input.reasoningEffort,
      capabilities.reasoningEffort,
    ),
    serviceTier: optionalString(input.serviceTier, capabilities.serviceTier),
  };
}
