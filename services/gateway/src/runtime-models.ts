import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { buildCodexCommandInvocation } from "./codex-command.js";
import {
  isProviderRuntimeEnabled,
  type ProviderType,
  type StoredProviderConfig,
} from "./provider-config.js";
import {
  providerCapabilitiesForType,
  type ProviderCapabilities,
} from "./provider-capabilities.js";
import {
  describeProviderDefaultModel,
  type ProviderDefaultModelSource,
} from "./provider-model-resolution.js";
import {
  getCodexModelSupportedReasoningEfforts,
  getCodexModelSupportedServiceTiers,
} from "./codex-model-catalog.js";
import type { GatewayConfig } from "./config.js";
import { applyModelReasoning, resolveProviderModelOptions } from "./provider-model-options.js";
import {
  parseModelReasoningCapabilities,
  type ModelReasoningCapabilities,
} from "./model-reasoning-capabilities.js";
import type {
  RemoteSession,
  SessionProvider,
  SessionReasoningEffort,
  SessionServiceTier,
} from "./session.js";

const execFileAsync = promisify(execFile);
const CODEX_MODEL_DISCOVERY_TIMEOUT_MS = 5000;
const CODEX_PROVIDER_MODEL_DISCOVERY_TIMEOUT_MS = 5000;
const DEPRECATED_CODEX_DISCOVERY_MODEL_IDS = new Set([
  "gpt-5.2",
  "gpt-5.3-codex",
]);

export interface RuntimeModelOption {
  id: string;
  label: string;
  source: "codex" | "config" | "history";
  supportedReasoningEfforts?: SessionReasoningEffort[];
  reasoning?: ModelReasoningCapabilities;
  supportedServiceTiers?: SessionServiceTier[];
  contextWindow?: number;
  maxTokens?: number;
  input?: Array<"text" | "image">;
  cost?: Partial<Record<"input" | "output" | "cacheRead" | "cacheWrite", number>>;
}

export interface RuntimeModelProviderCatalog {
  provider: SessionProvider;
  providerConfigId?: string;
  providerType?: ProviderType;
  label: string;
  enabled?: boolean;
  defaultModel?: string;
  defaultModelSource: ProviderDefaultModelSource;
  models: RuntimeModelOption[];
  capabilities: ProviderCapabilities;
}

export interface RuntimeModelCatalog {
  providers: RuntimeModelProviderCatalog[];
}

interface CodexDebugModelsPayload {
  models?: Array<{
    slug?: unknown;
    display_name?: unknown;
    visibility?: unknown;
    supported_reasoning_levels?: unknown;
    additional_speed_tiers?: unknown;
    service_tiers?: unknown;
  }>;
}

interface CodexProviderModelPayload {
  data?: Array<{
    id?: unknown;
  }>;
}

export interface RuntimeModelCatalogOptions {
  providerModelOptions?: Map<string, RuntimeModelOption[]>;
  codexDiscoveredModels?: RuntimeModelOption[];
  codexConfiguredModels?: string[];
  codexConfiguredModelOptions?: RuntimeModelOption[];
  claudeConfiguredModels?: string[];
  claudeEnabled?: boolean;
}

interface ParsedCodexProviderConfig {
  baseUrl: string;
  apiKeyEnvVar?: string;
  requiresOpenAiAuth: boolean;
}

interface DiscoverCodexProviderModelsOptions {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  readConfigFile?: typeof readFile;
  timeoutMs?: number;
}

type TomlValue = string | boolean;

function appendModel(
  models: RuntimeModelOption[],
  seen: Set<string>,
  model: string | undefined,
  source: RuntimeModelOption["source"],
): void {
  const id = model?.trim();
  if (!id || seen.has(id)) {
    return;
  }

  seen.add(id);
  models.push({
    id,
    label: id,
    source,
    supportedReasoningEfforts: [],
    reasoning: parseModelReasoningCapabilities(undefined, "unknown"),
    supportedServiceTiers: [],
  });
}

function appendModelOption(
  models: RuntimeModelOption[],
  seen: Set<string>,
  option: RuntimeModelOption,
): void {
  const id = option.id.trim();
  if (!id || seen.has(id)) {
    return;
  }

  seen.add(id);
  const supportedReasoningEfforts =
    option.supportedReasoningEfforts ?? [];
  const supportedServiceTiers = option.supportedServiceTiers ?? [];
  models.push({
    id,
    label: option.label.trim() || id,
    source: option.source,
    ...(option.reasoning ? { reasoning: structuredClone(option.reasoning) } : {}),
    supportedReasoningEfforts: [...supportedReasoningEfforts],
    supportedServiceTiers: [...supportedServiceTiers],
  });
}

function isDeprecatedCodexDiscoveryModel(option: RuntimeModelOption): boolean {
  return (
    option.source === "codex" &&
    DEPRECATED_CODEX_DISCOVERY_MODEL_IDS.has(option.id.trim().toLowerCase())
  );
}

function buildProviderModels(
  configuredModels: string[],
  discoveredModels: RuntimeModelOption[] = [],
  configuredModelOptions?: RuntimeModelOption[],
): RuntimeModelOption[] {
  const models: RuntimeModelOption[] = [];
  const seen = new Set<string>();

  if (configuredModelOptions !== undefined) {
    for (const model of configuredModelOptions) {
      appendModelOption(models, seen, model);
    }
  } else {
    for (const model of configuredModels) {
      appendModel(models, seen, model, "config");
    }
  }

  // 第三方 provider 场景通常通过 CODEX_AVAILABLE_MODELS 显式配置模型；
  // Codex 自动发现结果只做补充，避免覆盖用户配置。
  for (const model of discoveredModels) {
    if (isDeprecatedCodexDiscoveryModel(model)) {
      continue;
    }

    appendModelOption(models, seen, model);
  }

  return models;
}

export function buildRuntimeModelCatalog(
  config: GatewayConfig,
  _sessions: RemoteSession[],
  options: RuntimeModelCatalogOptions = {},
): RuntimeModelCatalog {
  const codexModels = buildProviderModels(
    options.codexConfiguredModels ?? config.codexAvailableModels,
    options.codexDiscoveredModels,
    options.codexConfiguredModelOptions,
  );
  const providers: RuntimeModelProviderCatalog[] = [
    {
      provider: "codex",
      label: "Codex",
      capabilities: providerCapabilitiesForType("codex"),
      defaultModel: codexModels[0]?.id,
      defaultModelSource: "catalog-first",
      models: applyModelReasoning({ type: "codex" }, codexModels),
    },
  ];

  if (options.claudeEnabled ?? config.enableClaudeCode) {
    const defaultModel = config.claudeDefaultModel.trim() || undefined;
    providers.push({
      provider: "claude-code",
      label: "Claude Code",
      capabilities: providerCapabilitiesForType("claude-code"),
      defaultModel,
      defaultModelSource: defaultModel
        ? "provider-default"
        : "runtime-default",
      models: applyModelReasoning({ type: "claude-code" }, buildProviderModels(
        options.claudeConfiguredModels ?? [
          ...config.claudeAvailableModels,
          config.claudeDefaultModel,
        ],
      )),
    });
  }

  return { providers };
}

/**
 * 从统一 provider 列表构建运行时模型目录。
 * 将每个 StoredProviderConfig 映射为 RuntimeModelProviderCatalog，
 * 保持与现有 SessionProvider 类型的兼容。
 */
export function buildRuntimeModelCatalogFromProviders(
  unifiedProviders: StoredProviderConfig[],
  config: GatewayConfig,
  options: RuntimeModelCatalogOptions = {},
): RuntimeModelCatalog {
  const catalogs: RuntimeModelProviderCatalog[] = [];

  for (const provider of unifiedProviders) {
    const sessionProvider: SessionProvider = mapProviderTypeToSession(provider.type);

    const isCodexLike =
      provider.type === "codex" || provider.type === "openai-compatible";

    const scopedOptions = options.providerModelOptions?.get(provider.id);
    const configuredModels = provider.models.length > 0
      ? provider.models
      : isCodexLike && !(provider.type === "codex" && scopedOptions && scopedOptions.length > 0)
        ? config.codexAvailableModels
        // 原生 Claude 可继承全局目录；第三方空列表不能借用其他端点的候选型号。
        : provider.type === "claude-code" && !provider.baseUrl?.trim()
          ? [...config.claudeAvailableModels, config.claudeDefaultModel]
          : [];

    const models = scopedOptions !== undefined
      ? buildProviderModels(
          configuredModels,
          [],
          [
            ...scopedOptions,
            ...configuredModels
              .filter((id) => !scopedOptions.some((model) => model.id === id))
              .map((id) => ({ id, label: id, source: "config" as const })),
          ],
        )
      : isCodexLike
        ? buildProviderScopedCodexModels(configuredModels, options)
        : buildProviderModels(configuredModels);
    const defaultModel = describeProviderDefaultModel(provider);
    const resolvedModels = resolveProviderModelOptions({ ...provider, models: configuredModels }, models);
    const capabilities = providerCapabilitiesForType(provider.type);
    if (provider.type === "deepseek-harness") {
      // 旧 App 也使用此能力字段；整个 DSH 目录无可选档位时一并隐藏入口。
      capabilities.runtimeConfig.reasoningEffort = resolvedModels.some((model) =>
        (model.supportedReasoningEfforts?.length ?? 0) > 0);
    }

    catalogs.push({
      provider: sessionProvider,
      providerConfigId: provider.id,
      providerType: provider.type,
      label: provider.displayName,
      enabled: isProviderRuntimeEnabled(provider),
      ...defaultModel,
      models: resolvedModels,
      capabilities,
    });
  }

  // 确保至少有一个 Codex provider
  if (!catalogs.some((c) => c.provider === "codex")) {
    const models = buildProviderModels(
      options.codexConfiguredModels ?? config.codexAvailableModels,
      options.codexDiscoveredModels,
      options.codexConfiguredModelOptions,
    );
    catalogs.unshift({
      provider: "codex",
      label: "Codex",
      capabilities: providerCapabilitiesForType("codex"),
      defaultModel: models[0]?.id,
      defaultModelSource: "catalog-first",
      models: applyModelReasoning({ type: "codex" }, models),
    });
  }

  return { providers: catalogs };
}

/**
 * 每份 Codex 类 Provider 只暴露自己的模型集合，同时按模型 ID 复用
 * Codex metadata，避免第二份同类型配置丢失推理强度和 Fast 能力信息。
 */
function buildProviderScopedCodexModels(
  configuredModels: string[],
  options: RuntimeModelCatalogOptions,
): RuntimeModelOption[] {
  const metadataById = new Map<string, RuntimeModelOption>();
  for (const option of options.codexDiscoveredModels ?? []) {
    if (!isDeprecatedCodexDiscoveryModel(option)) {
      metadataById.set(option.id.trim(), option);
    }
  }
  for (const option of options.codexConfiguredModelOptions ?? []) {
    metadataById.set(option.id.trim(), option);
  }

  const models: RuntimeModelOption[] = [];
  const seen = new Set<string>();
  if (configuredModels.length === 0) {
    for (const option of metadataById.values()) {
      appendModelOption(models, seen, option);
    }
    return models;
  }

  for (const model of configuredModels) {
    const id = model.trim();
    const metadata = metadataById.get(id);
    if (metadata) {
      appendModelOption(models, seen, metadata);
    } else {
      appendModel(models, seen, id, "config");
    }
  }
  return models;
}

function mapProviderTypeToSession(
  type: StoredProviderConfig["type"],
): SessionProvider {
  switch (type) {
    case "codex":
    case "openai-compatible":
      return "codex";
    case "claude-code":
      return "claude-code";
    case "pi-agent":
      return "pi-agent";
    case "deepseek-harness":
      return "deepseek-harness";
    case "antigravity":
      return "antigravity";
    case "deveco-code":
      return "deveco-code";
  }
}

export function parseCodexDebugModels(stdout: string): RuntimeModelOption[] {
  let payload: CodexDebugModelsPayload;

  try {
    payload = JSON.parse(stdout) as CodexDebugModelsPayload;
  } catch {
    return [];
  }

  const models: RuntimeModelOption[] = [];
  const seen = new Set<string>();

  for (const item of payload.models ?? []) {
    if (item.visibility !== "list") {
      continue;
    }

    const id = typeof item.slug === "string" ? item.slug.trim() : "";
    if (!id || seen.has(id)) {
      continue;
    }

    seen.add(id);
    const supportedReasoningEfforts =
      getCodexModelSupportedReasoningEfforts({
        supported_reasoning_levels: item.supported_reasoning_levels,
      });
    const supportedServiceTiers = getCodexModelSupportedServiceTiers({
      additional_speed_tiers: item.additional_speed_tiers,
      service_tiers: item.service_tiers,
    });
    models.push({
      id,
      label:
        typeof item.display_name === "string" &&
        item.display_name.trim().length > 0
          ? item.display_name.trim()
          : id,
      source: "codex",
      supportedReasoningEfforts,
      supportedServiceTiers,
    });
  }

  return models;
}

function stripTomlComment(line: string): string {
  let quote: '"' | "'" | undefined;
  let escaping = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote === '"' && escaping) {
      escaping = false;
      continue;
    }

    if (quote === '"' && char === "\\") {
      escaping = true;
      continue;
    }

    if (!quote && (char === '"' || char === "'")) {
      quote = char;
      continue;
    }

    if (quote && char === quote) {
      quote = undefined;
      continue;
    }

    if (!quote && char === "#") {
      return line.slice(0, index);
    }
  }

  return line;
}

function parseTomlValue(value: string): TomlValue | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  if (trimmed === "true") {
    return true;
  }

  if (trimmed === "false") {
    return false;
  }

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    if (trimmed.startsWith("'")) {
      return trimmed.slice(1, -1);
    }

    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }

  return undefined;
}

function normalizeTomlKey(key: string): string {
  const trimmed = key.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function parseCodexProviderConfig(
  configText: string,
): ParsedCodexProviderConfig | undefined {
  const root = new Map<string, TomlValue>();
  const providers = new Map<string, Map<string, TomlValue>>();
  let currentSection = "";

  for (const rawLine of configText.split(/\r?\n/)) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) {
      continue;
    }

    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1]?.trim() ?? "";
      continue;
    }

    const assignmentMatch = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/);
    if (!assignmentMatch) {
      continue;
    }

    const key = normalizeTomlKey(assignmentMatch[1] ?? "");
    const value = parseTomlValue(assignmentMatch[2] ?? "");
    if (value === undefined) {
      continue;
    }

    if (!currentSection) {
      root.set(key, value);
      continue;
    }

    if (currentSection.startsWith("model_providers.")) {
      const providerName = normalizeTomlKey(
        currentSection.slice("model_providers.".length),
      );
      const provider =
        providers.get(providerName) ?? new Map<string, TomlValue>();
      provider.set(key, value);
      providers.set(providerName, provider);
    }
  }

  const providerName = root.get("model_provider");
  if (typeof providerName !== "string" || providerName.trim().length === 0) {
    return undefined;
  }

  const provider = providers.get(providerName.trim());
  if (!provider) {
    return undefined;
  }

  const baseUrl = provider.get("base_url");
  if (typeof baseUrl !== "string" || baseUrl.trim().length === 0) {
    return undefined;
  }

  const envKey = provider.get("env_key");
  const requiresOpenAiAuth = provider.get("requires_openai_auth");
  const apiKeyEnvVar =
    typeof envKey === "string" && envKey.trim().length > 0
      ? envKey.trim()
      : undefined;

  return {
    baseUrl: baseUrl.trim(),
    apiKeyEnvVar,
    requiresOpenAiAuth: requiresOpenAiAuth === true,
  };
}

function buildProviderModelsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/models")) {
    return trimmed;
  }

  return `${trimmed}/models`;
}

function parseProviderModelsPayload(
  payload: CodexProviderModelPayload,
): RuntimeModelOption[] {
  const models: RuntimeModelOption[] = [];
  const seen = new Set<string>();

  for (const item of payload.data ?? []) {
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id || seen.has(id)) {
      continue;
    }

    seen.add(id);
    models.push({
      id,
      label: id,
      source: "codex",
      supportedServiceTiers: [],
    });
  }

  return models;
}

function readAuthJsonBearerToken(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") {
    return undefined;
  }

  const record = payload as Record<string, unknown>;
  const apiKey = record.OPENAI_API_KEY;
  if (typeof apiKey === "string" && apiKey.trim().length > 0) {
    return apiKey.trim();
  }

  const tokens = record.tokens;
  if (tokens && typeof tokens === "object") {
    const accessToken = (tokens as Record<string, unknown>).access_token;
    if (typeof accessToken === "string" && accessToken.trim().length > 0) {
      return accessToken.trim();
    }
  }

  return undefined;
}

async function readCodexAuthBearerToken(
  configPath: string,
  readConfigFile: typeof readFile,
): Promise<string | undefined> {
  try {
    return readAuthJsonBearerToken(
      JSON.parse(
        await readConfigFile(
          path.join(path.dirname(configPath), "auth.json"),
          "utf8",
        ),
      ),
    );
  } catch {
    return undefined;
  }
}

export async function discoverCodexProviderModels(
  config: GatewayConfig,
  options: DiscoverCodexProviderModelsOptions = {},
): Promise<RuntimeModelOption[]> {
  const readConfigFile = options.readConfigFile ?? readFile;
  const fetchModels = options.fetch ?? fetch;
  const env = options.env ?? process.env;

  try {
    const configText = await readConfigFile(config.codexConfigPath, "utf8");
    const providerConfig = parseCodexProviderConfig(configText);
    if (!providerConfig) {
      return [];
    }

    const apiKey = providerConfig.requiresOpenAiAuth
      ? (env.OPENAI_API_KEY ??
        (await readCodexAuthBearerToken(
          config.codexConfigPath,
          readConfigFile,
        )))
      : providerConfig.apiKeyEnvVar
        ? env[providerConfig.apiKeyEnvVar]
        : undefined;
    if (
      (providerConfig.requiresOpenAiAuth || providerConfig.apiKeyEnvVar) &&
      !apiKey
    ) {
      return [];
    }

    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const response = await fetchModels(
      buildProviderModelsUrl(providerConfig.baseUrl),
      {
        headers,
        signal: AbortSignal.timeout(
          options.timeoutMs ?? CODEX_PROVIDER_MODEL_DISCOVERY_TIMEOUT_MS,
        ),
      },
    );
    if (!response.ok) {
      return [];
    }

    return parseProviderModelsPayload(
      (await response.json()) as CodexProviderModelPayload,
    );
  } catch {
    return [];
  }
}

export async function discoverCodexAvailableModels(
  config: GatewayConfig,
): Promise<RuntimeModelOption[]> {
  const providerModels = await discoverCodexProviderModels(config);
  if (providerModels.length > 0) {
    return providerModels;
  }

  try {
    const invocation = buildCodexCommandInvocation(config, [
      "debug",
      "models",
    ]);
    const { stdout } = await execFileAsync(
      invocation.executable,
      invocation.args,
      {
        timeout: CODEX_MODEL_DISCOVERY_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
      },
    );

    return parseCodexDebugModels(stdout);
  } catch {
    return [];
  }
}
