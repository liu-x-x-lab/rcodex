import type { ClaudeCodePermissionMode } from "./claude-code-config.js";
import {
  providerCapabilitiesForType,
  type ProviderCapabilities,
} from "./provider-capabilities.js";
import type { SessionProvider } from "./session.js";
import { clonePiModelSettings, type PiModelSettings } from "./pi-agent-model-config.js";

// ---------------------------------------------------------------------------
// Provider type discriminator
// ---------------------------------------------------------------------------

export type ProviderType =
  | "codex"
  | "openai-compatible"
  | "claude-code"
  | "pi-agent"
  | "deepseek-harness"
  | "antigravity"
  | "deveco-code";

export type ProviderModelsSource = "manual" | "remote";

// 保留旧版最多 64 份配置，额外为官方 Codex 留一项；所有目录扫描同用此上限。
export const MAX_PROVIDER_CONFIGS = 65;
export const VOUCHER_PROVIDER_ID = "rcodex-voucher";
export const VOUCHER_CLAUDE_PROVIDER_ID = "rcodex-voucher-claude";
export type VoucherProviderMetadata =
  | { mode: "trial_encrypted"; label?: string; expiresAt: string }
  | { mode: "personal_key" };

const MAX_PROVIDER_MODELS = 256;
const MAX_PROVIDER_MODEL_LENGTH = 256;
const MAX_PROVIDER_URL_LENGTH = 2048;
const MAX_PROVIDER_API_KEY_LENGTH = 16 * 1024;

// ---------------------------------------------------------------------------
// Stored config — persisted in providers.json (apiKey included)
// ---------------------------------------------------------------------------

export interface BaseProviderConfig {
  inheritedDefault?: true;
  id: string;
  type: ProviderType;
  displayName: string;
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  models: string[];
  defaultModel: string;
  modelsSource: ProviderModelsSource;
  updatedAt: string;
  order: number;
}

export interface CodexProviderConfig extends BaseProviderConfig {
  type: "codex";
  providerName: string;
  baseUrl: string;
}

export interface OpenAiCompatibleProviderConfig extends BaseProviderConfig {
  type: "openai-compatible";
  providerName: string;
  /** 仅用于旧归档归属匹配，不能用于当前运行时端点选择。 */
  legacyProviderNames?: string[];
  voucherMeta?: VoucherProviderMetadata;
  baseUrl: string;
}

export interface ClaudeCodeProviderConfig extends BaseProviderConfig {
  type: "claude-code";
  voucherMeta?: VoucherProviderMetadata;
  enabled: boolean;
  command: string;
  homePath: string;
  defaultModel: string;
  permissionMode: ClaudeCodePermissionMode;
  autoApprove: boolean;
}

export interface PiAgentProviderConfig extends BaseProviderConfig, PiModelSettings {
  type: "pi-agent";
  enabled: boolean;
  modelProvider: string;
  defaultModel: string;
  thinkingLevel: string;
  sessionDir?: string;
  trustMode: string;
  approvedTools?: string[];
}

export interface DeepSeekHarnessProviderConfig extends BaseProviderConfig {
  type: "deepseek-harness";
  /** DSH Web 启动 Token，仅用于换取会话 Cookie，不是模型 API Key。 */
  authToken?: string;
  enabled: boolean;
  command: string;
  homePath?: string;
  defaultModel: string;
  plugins?: string[];
}

export interface AntigravityProviderConfig extends BaseProviderConfig {
  type: "antigravity";
  baseUrl?: never;
  apiKey?: never;
}

/** DevEco Code CLI 经 ACP 协议接入，凭据由 CLI 自身管理，Gateway 不保存密钥。 */
export interface DevecoCodeProviderConfig extends BaseProviderConfig {
  type: "deveco-code";
  baseUrl?: never;
  apiKey?: never;
}

export type StoredProviderConfig =
  | CodexProviderConfig
  | OpenAiCompatibleProviderConfig
  | ClaudeCodeProviderConfig
  | PiAgentProviderConfig
  | DeepSeekHarnessProviderConfig
  | AntigravityProviderConfig
  | DevecoCodeProviderConfig;

// ---------------------------------------------------------------------------
// Summary — sent to the client (apiKey replaced by hasApiKey)
// ---------------------------------------------------------------------------

export interface BaseProviderConfigSummary {
  id: string;
  type: ProviderType;
  sessionProvider: SessionProvider;
  displayName: string;
  enabled: boolean;
  baseUrl?: string;
  requiresApiKey: boolean;
  hasApiKey: boolean;
  models: string[];
  defaultModel: string;
  modelsSource: ProviderModelsSource;
  updatedAt: string;
  order: number;
  capabilities: ProviderCapabilities;
}

export interface CodexProviderConfigSummary
  extends BaseProviderConfigSummary {
  type: "codex";
  providerName: string;
  baseUrl: string;
}

export interface OpenAiCompatibleProviderConfigSummary
  extends BaseProviderConfigSummary {
  type: "openai-compatible";
  providerName: string;
  baseUrl: string;
}

export interface ClaudeCodeProviderConfigSummary
  extends BaseProviderConfigSummary {
  type: "claude-code";
  enabled: boolean;
  command: string;
  homePath: string;
  defaultModel: string;
  permissionMode: ClaudeCodePermissionMode;
  autoApprove: boolean;
}

export interface PiAgentProviderConfigSummary
  extends BaseProviderConfigSummary, PiModelSettings {
  type: "pi-agent";
  enabled: boolean;
  modelProvider: string;
  defaultModel: string;
  thinkingLevel: string;
  sessionDir?: string;
  trustMode: string;
  approvedTools?: string[];
}

export interface DeepSeekHarnessProviderConfigSummary
  extends BaseProviderConfigSummary {
  type: "deepseek-harness";
  hasAuthToken: boolean;
  enabled: boolean;
  command: string;
  homePath?: string;
  defaultModel: string;
  plugins?: string[];
}

export interface AntigravityProviderConfigSummary extends BaseProviderConfigSummary {
  type: "antigravity";
}

export interface DevecoCodeProviderConfigSummary extends BaseProviderConfigSummary {
  type: "deveco-code";
}

export type ProviderConfigSummary =
  | CodexProviderConfigSummary
  | OpenAiCompatibleProviderConfigSummary
  | ClaudeCodeProviderConfigSummary
  | PiAgentProviderConfigSummary
  | DeepSeekHarnessProviderConfigSummary
  | AntigravityProviderConfigSummary
  | DevecoCodeProviderConfigSummary;

// ---------------------------------------------------------------------------
// Input — raw client input for create/update
// ---------------------------------------------------------------------------

export interface ProviderConfigInput {
  type?: unknown;
  displayName?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  clearApiKey?: unknown;
  models?: unknown;
  modelsSource?: unknown;

  // openai-compatible fields
  providerName?: unknown;

  // claude-code fields
  enabled?: unknown;
  command?: unknown;
  homePath?: unknown;
  defaultModel?: unknown;
  permissionMode?: unknown;
  autoApprove?: unknown;

  // pi-agent fields
  modelProvider?: unknown;
  modelApi?: unknown;
  modelCompat?: unknown;
  modelDefinitions?: unknown;
  thinkingLevel?: unknown;
  sessionDir?: unknown;
  trustMode?: unknown;
  approvedTools?: unknown;

  // deepseek-harness fields
  authToken?: unknown;
  clearAuthToken?: unknown;
  plugins?: unknown;
}

// ---------------------------------------------------------------------------
// Test result
// ---------------------------------------------------------------------------

export interface ProviderConfigTestResult {
  ok: boolean;
  models?: string[];
  version?: string;
  message?: string;
}

// ---------------------------------------------------------------------------
// Builders & helpers
// ---------------------------------------------------------------------------

export function buildProviderConfigSummary(
  config: StoredProviderConfig,
): ProviderConfigSummary {
  const requiresApiKey = providerTypeRequiresApiKey(config.type);
  const base: BaseProviderConfigSummary = {
    id: config.id,
    type: config.type,
    sessionProvider: providerTypeToSessionProvider(config.type),
    displayName: config.displayName,
    enabled: config.enabled,
    baseUrl: config.baseUrl,
    requiresApiKey,
    hasApiKey: requiresApiKey && Boolean(config.apiKey?.trim()),
    models: [...config.models],
    defaultModel: config.defaultModel,
    modelsSource: config.modelsSource,
    updatedAt: config.updatedAt,
    order: config.order,
    capabilities: providerCapabilitiesForType(config.type),
  };

  switch (config.type) {
    case "codex":
      return {
        ...base,
        type: "codex",
        providerName: config.providerName,
        baseUrl: config.baseUrl,
      };
    case "openai-compatible":
      return {
        ...base,
        type: "openai-compatible",
        providerName: config.providerName,
        baseUrl: config.baseUrl,
      };
    case "claude-code":
      return {
        ...base,
        type: "claude-code",
        enabled: isProviderRuntimeEnabled(config),
        command: config.command,
        homePath: config.homePath,
        defaultModel: config.defaultModel,
        permissionMode: config.permissionMode,
        autoApprove: config.autoApprove,
      };
    case "pi-agent":
      return {
        ...base,
        type: "pi-agent",
        enabled: config.enabled,
        modelProvider: config.modelProvider,
        ...clonePiModelSettings(config),
        defaultModel: config.defaultModel,
        thinkingLevel: config.thinkingLevel,
        sessionDir: config.sessionDir,
        trustMode: config.trustMode,
        approvedTools: config.approvedTools ? [...config.approvedTools] : undefined,
      };
    case "deepseek-harness":
      return {
        ...base,
        type: "deepseek-harness",
        hasAuthToken: Boolean(config.authToken?.trim()),
        enabled: config.enabled,
        command: config.command,
        homePath: config.homePath,
        defaultModel: config.defaultModel,
        plugins: config.plugins ? [...config.plugins] : undefined,
      };
    case "antigravity":
      return { ...base, type: "antigravity" };
    case "deveco-code":
      return { ...base, type: "deveco-code" };
  }
}

/** DSH 模型认证由其运行时管理，Web 访问使用独立 authToken。 */
export function providerTypeRequiresApiKey(type: ProviderType): boolean {
  return type !== "deepseek-harness" && type !== "codex" && type !== "antigravity" && type !== "deveco-code";
}

/** 旧归档只记录名称；多个配置命中时保持只读，不能猜测为官方或兼容服务。 */
export function resolveCodexArchiveProviderId(providers: StoredProviderConfig[], name?: string): string | undefined {
  if (!name) return undefined;
  const matches = providers.filter((p) => (p.type === "codex" || p.type === "openai-compatible")
    && (p.providerName === name || p.type === "openai-compatible" && p.legacyProviderNames?.includes(name)));
  return matches.length === 1 ? matches[0]!.id : undefined;
}

export function normalizeProviderName(value: unknown): string {
  const source = typeof value === "string" ? value : "";
  const normalized = source
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);

  return normalized || "rcodex_app";
}

export function normalizeDisplayName(value: unknown, fallback = "Provider"): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return fallback;
  }

  return value.trim().slice(0, 80);
}

export function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("missing_provider_base_url");
  }
  if (value.trim().length > MAX_PROVIDER_URL_LENGTH) {
    throw new Error("provider_base_url_too_long");
  }

  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("invalid_provider_base_url");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("unsupported_provider_base_url");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("invalid_provider_base_url");
  }

  return parsed.toString().replace(/\/+$/, "");
}

export function normalizeOptionalBaseUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }
  if (value.trim().length > MAX_PROVIDER_URL_LENGTH) {
    throw new Error("provider_base_url_too_long");
  }

  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("invalid_provider_base_url");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("unsupported_provider_base_url");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("invalid_provider_base_url");
  }

  return parsed.toString().replace(/\/+$/, "");
}

export function normalizeModels(value: unknown): string[] {
  const rawModels = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/\r?\n|,/)
      : [];
  const seen = new Set<string>();
  const models: string[] = [];

  for (const item of rawModels) {
    const model = typeof item === "string"
      ? item.trim().slice(0, MAX_PROVIDER_MODEL_LENGTH)
      : "";
    if (!model || seen.has(model)) {
      continue;
    }
    seen.add(model);
    models.push(model);
    if (models.length >= MAX_PROVIDER_MODELS) {
      break;
    }
  }

  return models;
}

export function normalizeDeepSeekHarnessToken(value: unknown): string | undefined {
  if (value === undefined || typeof value === "string" && !value.trim()) return undefined;
  if (typeof value !== "string" || value.trim().length > MAX_PROVIDER_API_KEY_LENGTH
    || /[^\x21-\x7e]/.test(value.trim())) throw new Error("invalid_deepseek_harness_token");
  return value.trim();
}

export function normalizeApiKey(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }
  const normalized = value.trim();
  if (normalized.length > MAX_PROVIDER_API_KEY_LENGTH) {
    throw new Error("provider_api_key_too_long");
  }
  return normalized;
}

export function buildProviderModelsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/models")) {
    return trimmed;
  }
  return `${trimmed}/models`;
}

export function parseOpenAiCompatibleModelsPayload(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") {
    return [];
  }

  const data = (payload as Record<string, unknown>).data;
  if (!Array.isArray(data)) {
    return [];
  }

  return normalizeModels(
    data.map((item) => {
      if (!item || typeof item !== "object") {
        return "";
      }
      return (item as Record<string, unknown>).id;
    }),
  );
}

export function isValidProviderType(value: unknown): value is ProviderType {
  return (
    value === "codex" ||
    value === "openai-compatible" ||
    value === "claude-code" ||
    value === "pi-agent" ||
    value === "deepseek-harness" ||
    value === "antigravity" ||
    value === "deveco-code"
  );
}

export function providerTypeToSessionProvider(
  type: ProviderType,
): SessionProvider {
  return type === "openai-compatible" ? "codex" : type;
}

export function isProviderRuntimeEnabled(
  config: StoredProviderConfig,
): boolean {
  if (config.type === "openai-compatible") {
    return config.enabled && Boolean(config.baseUrl.trim());
  }
  if (config.type === "claude-code" && config.id === VOUCHER_CLAUDE_PROVIDER_ID) {
    const metadata = config.voucherMeta;
    return config.enabled && Boolean(config.apiKey?.trim()) && Boolean(metadata && (
      metadata.mode === "personal_key" || Date.parse(metadata.expiresAt) > Date.now()
    ));
  }
  return config.enabled;
}

export function cloneStoredProviderConfig(
  config: StoredProviderConfig,
): StoredProviderConfig {
  // 新版字段白名单：不透传磁盘未知字段，也不把已移除策略带回快照或落盘。
  const base: BaseProviderConfig = {
    ...(config.inheritedDefault === true ? { inheritedDefault: true } : {}),
    id: config.id, type: config.type, displayName: config.displayName,
    enabled: config.enabled, baseUrl: config.baseUrl, apiKey: config.apiKey,
    models: [...config.models],
    defaultModel: config.defaultModel,
    modelsSource: config.modelsSource, updatedAt: config.updatedAt, order: config.order,
  };
  switch (config.type) {
    case "codex": return { ...base, type: config.type, providerName: config.providerName, baseUrl: config.baseUrl };
    case "openai-compatible": return { ...base, type: config.type, providerName: config.providerName, baseUrl: config.baseUrl,
      ...(config.id === VOUCHER_PROVIDER_ID && config.voucherMeta ? {
        voucherMeta: config.voucherMeta.mode === "trial_encrypted"
          ? { mode: "trial_encrypted" as const, label: config.voucherMeta.label, expiresAt: config.voucherMeta.expiresAt }
          : { mode: "personal_key" as const },
      } : {}),
      ...(config.legacyProviderNames ? { legacyProviderNames: [...config.legacyProviderNames] } : {}) };
    case "claude-code": return { ...base, type: config.type, command: config.command, homePath: config.homePath,
      defaultModel: config.defaultModel, permissionMode: config.permissionMode, autoApprove: config.autoApprove,
      ...(config.id === VOUCHER_CLAUDE_PROVIDER_ID && config.voucherMeta ? { voucherMeta: { ...config.voucherMeta } } : {}) };
    case "pi-agent": return { ...base, type: config.type, modelProvider: config.modelProvider,
      ...clonePiModelSettings(config),
      defaultModel: config.defaultModel, thinkingLevel: config.thinkingLevel, sessionDir: config.sessionDir,
      trustMode: config.trustMode, ...(config.approvedTools ? { approvedTools: [...config.approvedTools] } : {}) };
    case "deepseek-harness": return { ...base, type: config.type, command: config.command,
      authToken: config.authToken,
      homePath: config.homePath, defaultModel: config.defaultModel,
      ...(config.plugins ? { plugins: [...config.plugins] } : {}) };
    case "antigravity": return { ...base, type: config.type, inheritedDefault: undefined,
      baseUrl: undefined, apiKey: undefined };
    case "deveco-code": return { ...base, type: config.type, inheritedDefault: undefined,
      baseUrl: undefined, apiKey: undefined,
      // 模型目录由 CLI 刷新写回，保存时必须保留，否则默认模型会被清空
      models: [...config.models], defaultModel: config.defaultModel, modelsSource: config.modelsSource };
  }
}

const PROVIDER_INPUT_FIELDS = new Set([
  "type", "displayName", "baseUrl", "apiKey", "clearApiKey", "models", "modelsSource", "providerName",
  "enabled", "command", "homePath", "defaultModel", "permissionMode", "autoApprove", "modelProvider",
  "thinkingLevel", "sessionDir", "trustMode", "approvedTools", "plugins", "authToken", "clearAuthToken",
  "modelApi", "modelCompat", "modelDefinitions",
]);

/** 已删除字段与其他未知输入一律拒绝，不为旧请求提供隐藏适配。 */
export function assertProviderConfigInput(input: ProviderConfigInput): void {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || Object.keys(input).some((key) => !PROVIDER_INPUT_FIELDS.has(key))) {
    throw new Error("provider_config_field_unknown");
  }
}

export function providerTypeLabel(type: ProviderType): string {
  switch (type) {
    case "codex":
      return "Codex";
    case "openai-compatible":
      return "OpenAI Compatible";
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
  }
}
