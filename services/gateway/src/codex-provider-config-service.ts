import { execFile } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  buildCodexModelCatalog,
  getCodexModelSupportedReasoningEfforts,
  getCodexModelSupportedServiceTiers,
  type CodexModelCatalog,
} from "./codex-model-catalog.js";
import { buildCodexCommandInvocation } from "./codex-command.js";
import {
  applyCodexModelCatalogPathToToml,
  applyCodexProviderConfigToToml,
  applyCodexProviderConfigsToToml,
  applyCodexUpdatePlanToolConfigToToml,
  buildCodexProviderConfigSummary,
  buildProviderModelsUrl,
  codexProviderApiKeyEnvName,
  normalizeCodexProviderConfigInput,
  parseOpenAiCompatibleModelsPayload,
  removeManagedCodexProviderConfigsFromToml,
  removeManagedCodexModelCatalogPathFromToml,
  type CodexProviderConfigInput,
  type CodexProviderConfigSummary,
  type StoredCodexProviderConfig,
} from "./codex-provider-config.js";
import type { GatewayConfig } from "./config.js";
import type { GatewayPersistence } from "./persistence.js";
import type {
  CodexProviderConfig,
  OpenAiCompatibleProviderConfig,
} from "./provider-config.js";
import type { RuntimeModelOption } from "./runtime-models.js";
import { getModelReasoningPolicyRevision } from "./model-reasoning-policy.js";
import type {
  SessionReasoningEffort,
  SessionServiceTier,
} from "./session.js";

const PROVIDER_MODELS_TIMEOUT_MS = 5000;
const MODEL_CATALOG_COMMAND_TIMEOUT_MS = 5000;
const MANAGED_MODEL_CATALOG_FILE = "rcodex-model-catalog.json";
const execFileAsync = promisify(execFile);

export interface CodexProviderConfigTestResult {
  ok: boolean;
  models: string[];
  message?: string;
}

interface TestProviderConfigOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  loadBundledModelCatalog?: () => Promise<unknown>;
  buildModelCatalog?: typeof buildCodexModelCatalog;
}

export async function testCodexProviderConfig(
  input: CodexProviderConfigInput,
  options: TestProviderConfigOptions = {},
): Promise<CodexProviderConfigTestResult> {
  const normalized = normalizeCodexProviderConfigInput(input);
  const fetchModels = options.fetch ?? fetch;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (normalized.apiKey) {
    headers.Authorization = `Bearer ${normalized.apiKey}`;
  }

  try {
    const response = await fetchModels(
      buildProviderModelsUrl(normalized.baseUrl),
      {
        headers,
        signal: AbortSignal.timeout(
          options.timeoutMs ?? PROVIDER_MODELS_TIMEOUT_MS,
        ),
      },
    );
    if (!response.ok) {
      return {
        ok: false,
        models: [],
        message: `provider_models_http_${response.status}`,
      };
    }

    return {
      ok: true,
      models: parseOpenAiCompatibleModelsPayload(await response.json()),
    };
  } catch (error) {
    return {
      ok: false,
      models: [],
      message:
        error instanceof Error ? error.message : "provider_models_unavailable",
    };
  }
}

export class CodexProviderConfigService {
  private discoverySignature = "";
  private modelCatalogWrite: Promise<void> = Promise.resolve();
  private providerApiKeyEnv: Record<string, string> = {};
  private refreshModelsInFlight:
    | {
        configKey: string;
        promise: Promise<CodexProviderConfigSummary | undefined>;
      }
    | undefined;
  private bundledModelCatalogPromise: Promise<unknown> | undefined;
  private configuredCatalogCache:
    | {
        configKey: string;
        catalog: CodexModelCatalog;
        modelOptions: RuntimeModelOption[];
      }
    | undefined;

  constructor(
    private readonly config: GatewayConfig,
    private readonly persistence: GatewayPersistence,
    private readonly options: TestProviderConfigOptions = {},
  ) {
    this.persistence.ensureCodexProviderConfig(
      createInitialCodexProviderConfig(config),
    );
  }

  getStoredConfig(): StoredCodexProviderConfig | undefined {
    return this.persistence.loadCodexProviderConfig();
  }

  /** 发现只更新名单；有效档位由目录生成器统一读取 JSON。 */
  updateDiscoveredModels(modelOptions: RuntimeModelOption[]): Promise<void> {
    const signature = JSON.stringify([getModelReasoningPolicyRevision("codex"), modelOptions.slice(0, 2048).map((model) => model.id)]);
    if (signature === this.discoverySignature) return this.modelCatalogWrite;
    this.discoverySignature = signature;
    this.configuredCatalogCache = undefined;
    this.modelCatalogWrite = this.modelCatalogWrite.catch(() => undefined).then(async () => {
      // 空发现快照仍保留手工型号；不能因此清除 JSON 中的推理能力。
      const ids = uniqueStrings([
        ...(this.getStoredConfig()?.models ?? []),
        ...modelOptions.map((model) => model.id),
      ]).slice(0, 2048);
      if (!ids.length) return;
      const cached = await this.getConfiguredCatalog(ids);
      await writeJsonFileWithDirectory(path.join(
        path.dirname(this.config.codexConfigPath), MANAGED_MODEL_CATALOG_FILE,
      ), cached.catalog);
    });
    return this.modelCatalogWrite;
  }

  getSummary(): CodexProviderConfigSummary | undefined {
    const stored = this.getStoredConfig();
    return stored ? buildCodexProviderConfigSummary(stored) : undefined;
  }

  async testDraft(
    input: CodexProviderConfigInput,
  ): Promise<CodexProviderConfigTestResult> {
    const stored = this.getStoredConfig();
    return testCodexProviderConfig(
      this.withExistingApiKey(input, stored),
      this.options,
    );
  }

  async save(
    input: CodexProviderConfigInput,
  ): Promise<CodexProviderConfigSummary> {
    const previous = this.getStoredConfig();
    const normalized = normalizeCodexProviderConfigInput(
      this.withExistingApiKey(input, previous),
    );
    const stored: StoredCodexProviderConfig = {
      providerName: normalized.providerName,
      displayName: normalized.displayName,
      baseUrl: normalized.baseUrl,
      apiKey: normalized.clearApiKey ? undefined : normalized.apiKey,
      models: normalized.models,
      modelsSource: normalized.modelsSource,
      updatedAt: new Date().toISOString(),
    };

    await this.writeCodexConfig(stored);
    await this.writeCodexAuth(stored, normalized.clearApiKey);
    this.persistence.saveCodexProviderConfig(stored);
    return buildCodexProviderConfigSummary(stored);
  }

  /**
   * 将 Console 统一 Provider 的当前值应用到 Codex TOML、auth.json 和旧配置镜像。
   * 统一配置已完成输入校验，这里保持其模型顺序与密钥清除语义。
   */
  async syncFromUnifiedProvider(
    provider: CodexProviderConfig | OpenAiCompatibleProviderConfig,
  ): Promise<CodexProviderConfigSummary> {
    await this.syncUnifiedProviders([provider]);
    return this.getSummary()!;
  }

  async syncUnifiedProviders(
    providers: Array<CodexProviderConfig | OpenAiCompatibleProviderConfig>,
  ): Promise<void> {
    const enabledProviders = providers
      .filter((provider) => provider.enabled && provider.baseUrl.trim().length > 0)
      .sort((left, right) => left.order - right.order);
    if (enabledProviders.length === 0) {
      await this.clearUnifiedCodexConfig();
      this.providerApiKeyEnv = {};
      return;
    }

    const bindings = enabledProviders.map((provider, index) => {
      const config = toStoredCodexProviderConfig(provider);
      if (index === 0) {
        return {
          config,
          requiresOpenAiAuth: Boolean(config.apiKey?.trim()),
        };
      }
      return {
        config,
        envKey: config.apiKey?.trim()
          ? codexProviderApiKeyEnvName(provider.id)
          : undefined,
      };
    });
    const nextApiKeyEnv: Record<string, string> = {};
    for (const provider of enabledProviders.slice(1)) {
      const apiKey = provider.apiKey?.trim();
      if (apiKey) {
        nextApiKeyEnv[codexProviderApiKeyEnvName(provider.id)] = apiKey;
      }
    }

    await this.writeUnifiedCodexConfig(bindings);
    const defaultStored = bindings[0]!.config;
    await this.writeCodexAuth(defaultStored, !defaultStored.apiKey);
    this.persistence.saveCodexProviderConfig(defaultStored);
    this.providerApiKeyEnv = nextApiKeyEnv;
  }

  async refreshModels(): Promise<CodexProviderConfigSummary | undefined> {
    const stored = this.getStoredConfig();
    if (!stored) {
      return undefined;
    }
    if (stored.baseUrl.trim().length === 0) {
      return buildCodexProviderConfigSummary(stored);
    }

    const configKey = providerRefreshKey(stored);
    if (this.refreshModelsInFlight?.configKey === configKey) {
      return this.refreshModelsInFlight.promise;
    }

    const refresh = this.performRefreshModels(stored, configKey);
    const inFlight = { configKey, promise: refresh };
    this.refreshModelsInFlight = inFlight;
    try {
      return await refresh;
    } finally {
      if (this.refreshModelsInFlight === inFlight) {
        this.refreshModelsInFlight = undefined;
      }
    }
  }

  private async performRefreshModels(
    stored: StoredCodexProviderConfig,
    configKey: string,
  ): Promise<CodexProviderConfigSummary | undefined> {
    const result = await testCodexProviderConfig(stored, this.options);
    if (!result.ok || result.models.length === 0) {
      const current = this.getStoredConfig();
      return current ? buildCodexProviderConfigSummary(current) : undefined;
    }

    // 刷新期间可能保存了新 Provider，旧请求结果不能覆盖新配置。
    const current = this.getStoredConfig();
    if (!current) {
      return undefined;
    }
    if (providerRefreshKey(current) !== configKey) {
      return buildCodexProviderConfigSummary(current);
    }

    const modelsChanged =
      current.modelsSource !== "remote"
      || !sameStringArray(current.models, result.models);
    const updated: StoredCodexProviderConfig = modelsChanged
      ? {
          ...current,
          models: result.models,
          modelsSource: "remote",
          updatedAt: new Date().toISOString(),
        }
      : current;
    await this.writeCodexConfig(updated);
    if (modelsChanged) {
      this.persistence.saveCodexProviderConfig(updated);
    }
    return buildCodexProviderConfigSummary(updated);
  }

  getProviderApiKeyEnv(): Record<string, string> {
    return { ...this.providerApiKeyEnv };
  }

  getConfiguredModels(): string[] | undefined {
    const stored = this.getStoredConfig();
    return stored ? [...stored.models] : undefined;
  }

  async syncRuntimeConfig(): Promise<void> {
    const stored = this.getStoredConfig();
    // 空 baseUrl 是内置 Codex 登录态的占位配置，不能写成自定义 provider。
    if (stored?.baseUrl.trim()) {
      await this.writeCodexConfig(stored);
      return;
    }

    let currentConfig = "";
    try {
      currentConfig = await readFile(this.config.codexConfigPath, "utf8");
    } catch {
      // 新用户可能尚未生成 config.toml，此时只写入 Gateway 必需的工具配置。
    }
    await writeFileWithDirectoryIfChanged(
      this.config.codexConfigPath,
      applyCodexUpdatePlanToolConfigToToml(currentConfig),
    );
  }

  async getConfiguredModelOptions(): Promise<RuntimeModelOption[] | undefined> {
    const stored = this.getStoredConfig();
    if (!stored) {
      return undefined;
    }

    if (stored.models.length === 0) {
      return [];
    }
    const cached = await this.getConfiguredCatalog(stored.models);
    return cached.modelOptions.map(cloneRuntimeModelOption);
  }

  async supportsModelServiceTier(
    model: string | undefined,
    serviceTier: SessionServiceTier,
  ): Promise<boolean> {
    const normalizedModel = model?.trim().toLowerCase();
    if (!normalizedModel) {
      return false;
    }

    const options = await this.getConfiguredModelOptions();
    const matched = options?.find(
      (option) => option.id.trim().toLowerCase() === normalizedModel,
    );
    return matched?.supportedServiceTiers?.includes(serviceTier) ?? false;
  }

  async supportsModelReasoningEffort(
    model: string | undefined,
    reasoningEffort: SessionReasoningEffort,
  ): Promise<boolean> {
    if (!model) {
      return false;
    }

    const options = await this.getConfiguredModelOptions();
    const matched = options?.find(
      (option) => option.id === model,
    );
    return matched?.supportedReasoningEfforts?.includes(reasoningEffort)
      ?? false;
  }

  private withExistingApiKey(
    input: CodexProviderConfigInput,
    previous: StoredCodexProviderConfig | undefined,
  ): CodexProviderConfigInput {
    if (
      input.clearApiKey === true ||
      (typeof input.apiKey === "string" && input.apiKey.trim())
    ) {
      return input;
    }

    return {
      ...input,
      apiKey: previous?.apiKey,
    };
  }

  private async writeCodexConfig(
    stored: StoredCodexProviderConfig,
  ): Promise<void> {
    let currentConfig = "";
    try {
      currentConfig = await readFile(this.config.codexConfigPath, "utf8");
    } catch {
      // Codex 配置文件可能尚不存在，保存 provider 时直接创建。
    }

    let nextConfig = applyCodexProviderConfigToToml(currentConfig, stored);
    const modelCatalogPath = path.join(
      path.dirname(this.config.codexConfigPath),
      MANAGED_MODEL_CATALOG_FILE,
    );
    if (stored.models.length > 0) {
      const cached = await this.getConfiguredCatalog(stored.models);
      await writeJsonFileWithDirectory(modelCatalogPath, cached.catalog);
      nextConfig = applyCodexModelCatalogPathToToml(
        nextConfig,
        modelCatalogPath,
      );
    } else {
      nextConfig = removeManagedCodexModelCatalogPathFromToml(
        nextConfig,
        modelCatalogPath,
      );
    }
    nextConfig = applyCodexUpdatePlanToolConfigToToml(nextConfig);
    await writeFileWithDirectoryIfChanged(
      this.config.codexConfigPath,
      nextConfig,
    );
  }

  private async writeUnifiedCodexConfig(
    bindings: Array<{
      config: StoredCodexProviderConfig;
      envKey?: string;
      requiresOpenAiAuth?: boolean;
    }>,
  ): Promise<void> {
    let currentConfig = "";
    try {
      currentConfig = await readFile(this.config.codexConfigPath, "utf8");
    } catch {
      // 首次运行时配置文件可以不存在。
    }
    const configuredModels = uniqueStrings(
      bindings.flatMap((binding) => binding.config.models),
    );
    const previousProviderName = this.getStoredConfig()?.providerName;
    let nextConfig = applyCodexProviderConfigsToToml(
      currentConfig,
      bindings,
      bindings[0]!.config.providerName,
      previousProviderName ? [previousProviderName] : [],
    );
    const modelCatalogPath = path.join(
      path.dirname(this.config.codexConfigPath),
      MANAGED_MODEL_CATALOG_FILE,
    );
    if (configuredModels.length > 0) {
      const cached = await this.getConfiguredCatalog(configuredModels);
      await writeJsonFileWithDirectory(modelCatalogPath, cached.catalog);
      nextConfig = applyCodexModelCatalogPathToToml(
        nextConfig,
        modelCatalogPath,
      );
    } else {
      nextConfig = removeManagedCodexModelCatalogPathFromToml(
        nextConfig,
        modelCatalogPath,
      );
    }
    nextConfig = applyCodexUpdatePlanToolConfigToToml(nextConfig);
    await writeFileWithDirectoryIfChanged(
      this.config.codexConfigPath,
      nextConfig,
    );
  }

  private async clearUnifiedCodexConfig(): Promise<void> {
    let currentConfig = "";
    try {
      currentConfig = await readFile(this.config.codexConfigPath, "utf8");
    } catch {
      // 没有配置文件时只需要确保密钥环境为空。
    }
    const previousProviderName = this.getStoredConfig()?.providerName;
    let nextConfig = currentConfig;
    if (nextConfig) {
      const modelCatalogPath = path.join(
        path.dirname(this.config.codexConfigPath),
        MANAGED_MODEL_CATALOG_FILE,
      );
      const withoutProviders = removeManagedCodexProviderConfigsFromToml(
        nextConfig,
        previousProviderName ? [previousProviderName] : [],
      );
      nextConfig = removeManagedCodexModelCatalogPathFromToml(
        withoutProviders,
        modelCatalogPath,
      );
    }
    await writeFileWithDirectoryIfChanged(
      this.config.codexConfigPath,
      applyCodexUpdatePlanToolConfigToToml(nextConfig),
    );
    await updateCodexAuthJson(
      path.join(path.dirname(this.config.codexConfigPath), "auth.json"),
      undefined,
    );
  }

  private async getConfiguredCatalog(
    configuredModels: string[],
  ): Promise<{
    catalog: CodexModelCatalog;
    modelOptions: RuntimeModelOption[];
  }> {
    const configKey = JSON.stringify([getModelReasoningPolicyRevision("codex"),
      configuredModels.map((model) => model.trim()).filter(Boolean)]);
    if (this.configuredCatalogCache?.configKey === configKey) {
      return this.configuredCatalogCache;
    }

    const buildModelCatalog =
      this.options.buildModelCatalog ?? buildCodexModelCatalog;
    const catalog = buildModelCatalog(
      await this.loadBundledModelCatalog(),
      configuredModels,
      // 自定义兼容 Provider 使用标准 Responses 且仅发送标准 function 工具，避免第三方端点拒收 custom / tool_search。
      { useResponsesLite: false, functionToolsOnly: true },
    );
    const metadataBySlug = new Map(
      catalog.models.map((model) => [model.slug.toLowerCase(), model]),
    );
    const modelOptions = configuredModels.map((id) => {
      const metadata = metadataBySlug.get(id.trim().toLowerCase());
      const displayName = metadata?.display_name;
      const supportedReasoningEfforts =
        getCodexModelSupportedReasoningEfforts(metadata);
      const supportedServiceTiers =
        getCodexModelSupportedServiceTiers(metadata);
      return {
        id,
        label:
          typeof displayName === "string" && displayName.trim().length > 0
            ? displayName.trim()
            : id,
        source: "config" as const,
        supportedReasoningEfforts,
        supportedServiceTiers,
      };
    });
    this.configuredCatalogCache = {
      configKey,
      catalog,
      modelOptions,
    };
    return this.configuredCatalogCache;
  }

  private async loadBundledModelCatalog(): Promise<unknown> {
    if (!this.bundledModelCatalogPromise) {
      this.bundledModelCatalogPromise = this.readBundledModelCatalog();
    }

    const load = this.bundledModelCatalogPromise;
    try {
      return await load;
    } catch (error) {
      if (this.bundledModelCatalogPromise === load) {
        this.bundledModelCatalogPromise = undefined;
      }
      throw error;
    }
  }

  private async readBundledModelCatalog(): Promise<unknown> {
    if (this.options.loadBundledModelCatalog) {
      return this.options.loadBundledModelCatalog();
    }

    // 只在 Provider 配置同步时读取一次 bundled catalog，不进入会话执行热路径。
    const invocation = buildCodexCommandInvocation(this.config, [
      "debug",
      "models",
      "--bundled",
    ]);
    const { stdout } = await execFileAsync(
      invocation.executable,
      invocation.args,
      {
        timeout: MODEL_CATALOG_COMMAND_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    return JSON.parse(stdout);
  }

  private async writeCodexAuth(
    stored: StoredCodexProviderConfig,
    clearApiKey: boolean,
  ): Promise<void> {
    const apiKey = stored.apiKey?.trim();
    if (!apiKey && !clearApiKey) {
      return;
    }

    await updateCodexAuthJson(
      path.join(path.dirname(this.config.codexConfigPath), "auth.json"),
      apiKey || undefined,
    );
  }
}

function createInitialCodexProviderConfig(
  config: GatewayConfig,
): StoredCodexProviderConfig {
  return {
    providerName: "rcodex_app",
    displayName: "rCodex App Provider",
    baseUrl: "",
    models: [...config.codexAvailableModels],
    modelsSource: "manual",
    updatedAt: new Date().toISOString(),
  };
}

function toStoredCodexProviderConfig(
  provider: CodexProviderConfig | OpenAiCompatibleProviderConfig,
): StoredCodexProviderConfig {
  return {
    providerName: provider.providerName,
    displayName: provider.displayName,
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey,
    models: [...provider.models],
    modelsSource: provider.modelsSource,
    updatedAt: provider.updatedAt,
  };
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const value of values) {
    const normalized = value.trim();
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) {
      continue;
    }
    seen.add(key);
    output.push(normalized);
  }
  return output;
}

function sameStringArray(left: string[], right: string[]): boolean {
  return (
    left.length === right.length
    && left.every((value, index) => value === right[index])
  );
}

function cloneRuntimeModelOption(
  option: RuntimeModelOption,
): RuntimeModelOption {
  return {
    ...option,
    ...(option.supportedReasoningEfforts
      ? { supportedReasoningEfforts: [...option.supportedReasoningEfforts] }
      : {}),
    ...(option.supportedServiceTiers
      ? { supportedServiceTiers: [...option.supportedServiceTiers] }
      : {}),
  };
}

function providerRefreshKey(config: StoredCodexProviderConfig): string {
  return JSON.stringify({
    providerName: config.providerName,
    displayName: config.displayName,
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    models: config.models,
    modelsSource: config.modelsSource,
  });
}

async function writeFileWithDirectoryIfChanged(
  filePath: string,
  content: string,
): Promise<boolean> {
  try {
    if ((await readFile(filePath, "utf8")) === content) {
      return false;
    }
  } catch {
    // 文件不存在或不可读时按新内容写入。
  }

  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
  return true;
}

async function updateCodexAuthJson(
  authPath: string,
  apiKey: string | undefined,
): Promise<void> {
  let payload: Record<string, unknown> = {};
  try {
    const current = JSON.parse(await readFile(authPath, "utf8"));
    if (current && typeof current === "object" && !Array.isArray(current)) {
      payload = current as Record<string, unknown>;
    }
  } catch {
    payload = {};
  }

  if (apiKey) {
    payload.OPENAI_API_KEY = apiKey;
  } else {
    delete payload.OPENAI_API_KEY;
  }

  await writeJsonFileWithDirectory(authPath, payload);
}

async function writeJsonFileWithDirectory(
  filePath: string,
  payload: unknown,
): Promise<void> {
  const content = `${JSON.stringify(payload, null, 2)}\n`;
  let changed = true;
  try {
    changed = (await readFile(filePath, "utf8")) !== content;
  } catch {
    // 文件不存在或不可读时按新内容写入。
  }
  if (changed) {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content, {
      encoding: "utf8",
      mode: 0o600,
    });
  }
  try {
    await chmod(filePath, 0o600);
  } catch {
    // Windows 或部分挂载文件系统可能不支持 chmod；写入成功即可继续。
  }
}
