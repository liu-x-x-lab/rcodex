import { randomUUID } from "node:crypto";
import type { ClaudeCodePermissionMode } from "./claude-code-config.js";
import type { GatewayPersistence } from "./persistence.js";
import { normalizePiModelSettings } from "./pi-agent-model-config.js";
import {
  buildProviderConfigSummary,
  assertProviderConfigInput,
  buildProviderModelsUrl,
  cloneStoredProviderConfig,
  isValidProviderType,
  isProviderRuntimeEnabled,
  MAX_PROVIDER_CONFIGS,
  VOUCHER_CLAUDE_PROVIDER_ID,
  VOUCHER_PROVIDER_ID,
  normalizeApiKey,
  normalizeBaseUrl,
  normalizeDisplayName,
  normalizeDeepSeekHarnessToken,
  normalizeModels,
  normalizeOptionalBaseUrl,
  normalizeProviderName,
  parseOpenAiCompatibleModelsPayload,
  type AntigravityProviderConfig,
  type ClaudeCodeProviderConfig,
  type CodexProviderConfig,
  type DevecoCodeProviderConfig,
  type DeepSeekHarnessProviderConfig,
  type OpenAiCompatibleProviderConfig,
  type PiAgentProviderConfig,
  type ProviderConfigInput,
  type ProviderConfigSummary,
  type ProviderConfigTestResult,
  type ProviderType,
  type StoredProviderConfig,
  type VoucherProviderMetadata,
} from "./provider-config.js";
import type { SessionProvider } from "./session.js";
import { migrateToUnifiedProviders } from "./provider-config-migration.js";
import {
  allowsEmptyDefaultModel,
  assertProviderDefaultModelRemoval,
  normalizeProviderDefaultModel,
  withProviderDefaultModel,
} from "./provider-default-model.js";

const PROVIDER_MODELS_TIMEOUT_MS = 5000;
const MAX_PROVIDER_STRING_LIST_ITEMS = 256;
const MAX_PROVIDER_STRING_LIST_ITEM_LENGTH = 256;
const ANTIGRAVITY_INPUT_FIELDS = new Set([
  "type",
  "displayName",
  "enabled",
  "models",
  "defaultModel",
  "modelsSource",
]);
// DevEco 模型目录与默认模型由 CLI 刷新写入，保存配置时需要允许客户端原样带回
const DEVECO_CODE_INPUT_FIELDS = new Set([
  "type",
  "displayName",
  "enabled",
  "models",
  "defaultModel",
  "modelsSource",
]);
const VALID_PERMISSION_MODES: ClaudeCodePermissionMode[] = [
  "default",
  "acceptEdits",
  "bypassPermissions",
  "plan",
  "dontAsk",
  "auto",
];

export interface UnifiedProviderTestOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export type ProviderRuntimeTester<T extends ProviderType = ProviderType> = (
  config: Extract<StoredProviderConfig, { type: T }>,
) => Promise<ProviderConfigTestResult>;

export type ProviderModelRefresher<T extends ProviderType = ProviderType> = (
  config: Extract<StoredProviderConfig, { type: T }>,
) => Promise<string[]>;

export class UnifiedProviderConfigService {
  private providers: StoredProviderConfig[];
  private readonly providerById = new Map<string, StoredProviderConfig>();
  private refreshInFlight = new Map<
    string,
    Promise<ProviderConfigSummary | undefined>
  >();
  private readonly runtimeTesters = new Map<ProviderType, ProviderRuntimeTester>();
  private readonly modelRefreshers = new Map<ProviderType, ProviderModelRefresher>();
  private readonly providerRevisions = new Map<string, number>();
  private nextRevision = 1;

  constructor(
    private readonly persistence: GatewayPersistence,
    private readonly options: UnifiedProviderTestOptions = {},
  ) {
    this.providers = migrateToUnifiedProviders(persistence).map(cloneStoredProviderConfig);
    for (const provider of this.providers) {
      this.providerById.set(provider.id, provider);
      this.providerRevisions.set(provider.id, this.nextRevision++);
    }
  }

  registerRuntimeTester<T extends ProviderType>(
    type: T,
    tester: ProviderRuntimeTester<T>,
  ): () => void {
    const registeredTester = tester as unknown as ProviderRuntimeTester;
    this.runtimeTesters.set(type, registeredTester);
    return () => {
      if (this.runtimeTesters.get(type) === registeredTester) {
        this.runtimeTesters.delete(type);
      }
    };
  }

  registerModelRefresher<T extends ProviderType>(
    type: T,
    refresher: ProviderModelRefresher<T>,
  ): () => void {
    const registeredRefresher = refresher as unknown as ProviderModelRefresher;
    this.modelRefreshers.set(type, registeredRefresher);
    return () => {
      if (this.modelRefreshers.get(type) === registeredRefresher) {
        this.modelRefreshers.delete(type);
      }
    };
  }

  // -----------------------------------------------------------------------
  // CRUD
  // -----------------------------------------------------------------------

  list(): ProviderConfigSummary[] {
    return this.providers
      .slice()
      .sort((a, b) => a.order - b.order)
      .map(buildProviderConfigSummary);
  }

  get(id: string): ProviderConfigSummary | undefined {
    const provider = this.findById(id);
    return provider ? buildProviderConfigSummary(provider) : undefined;
  }

  getStored(id: string): StoredProviderConfig | undefined {
    return this.findById(id);
  }

  ensureOfficialCodexProvider(initial = false): ProviderConfigSummary {
    const existing = this.findFirstByType("codex");
    if (existing) {
      return buildProviderConfigSummary(existing);
    }
    // 追加而非插到首位，保证升级不抢占已有兼容服务的默认选择。
    return this.create({ type: "codex", displayName: "Codex 官方" }, initial ? { archiveName: "openai", initial } : undefined);
  }

  create(input: ProviderConfigInput, imported?: { archiveName: string; initial?: boolean }): ProviderConfigSummary {
    assertProviderConfigInput(input);
    const type = this.resolveType(input.type);
    // 宿主机级 CLI 运行时（Antigravity / DevEco Code）共享宿主机登录态，禁止重复新建同类型模型源卡片（保留历史既有重复项不强删）。
    if ((type === "antigravity" || type === "deveco-code") && this.findFirstByType(type)) {
      throw new Error("provider_singleton_exists");
    }
    // 没有官方项时不让普通配置占用预留名额，满额旧配置也能安全升级。
    const limit = type === "codex" || this.findFirstByType("codex")
      ? MAX_PROVIDER_CONFIGS : MAX_PROVIDER_CONFIGS - 1;
    if (this.providers.length >= limit) {
      throw new Error("provider_limit_reached");
    }
    const maxOrder = this.providers.reduce(
      (max, p) => Math.max(max, p.order),
      -1,
    );
    const id = randomUUID();

    let stored: StoredProviderConfig;
    switch (type) {
      case "codex":
        stored = this.buildCodexProvider(id, input, maxOrder + 1);
        break;
      case "openai-compatible":
        stored = this.buildOpenAiProvider(id, input, maxOrder + 1);
        break;
      case "claude-code":
        stored = this.buildClaudeCodeProvider(id, input, maxOrder + 1);
        break;
      case "pi-agent":
        stored = this.buildPiAgentProvider(id, input, maxOrder + 1);
        break;
      case "deepseek-harness":
        stored = this.buildDeepSeekHarnessProvider(id, input, maxOrder + 1);
        break;
      case "antigravity":
        stored = this.buildAntigravityProvider(id, input, maxOrder + 1);
        break;
      case "deveco-code":
        stored = this.buildDevecoCodeProvider(id, input, maxOrder + 1);
        break;
    }

    if (imported && stored.type === "openai-compatible") {
      if (typeof input.providerName === "string" && /^[a-zA-Z0-9_-]{1,48}$/.test(input.providerName)) {
        stored.providerName = input.providerName;
      }
      // 旧归档按原始 model_provider 精确匹配，不能只保留归一化过的名称。
      if (imported.archiveName !== stored.providerName && imported.archiveName !== "openai"
        && !this.providers.some(p => (p.type === "openai-compatible" || p.type === "codex") && p.providerName === imported.archiveName)) {
        stored.legacyProviderNames = [imported.archiveName];
      }
    }
    if (imported?.initial) {
      stored.inheritedDefault = true;
      stored.order = Math.min(0, ...this.providers.map(p => p.order)) - 1;
    }
    stored = withProviderDefaultModel(stored, input);
    this.assertProviderNameAvailable(stored);
    this.providers.push(stored);
    this.providerById.set(stored.id, stored);
    this.persist();
    this.markProviderChanged(id);
    return buildProviderConfigSummary(stored);
  }

  save(id: string, input: ProviderConfigInput): ProviderConfigSummary {
    assertProviderConfigInput(input);
    const existing = this.findById(id);
    if (!existing) {
      throw new Error("provider_not_found");
    }

    const personalReplacement = this.checkVoucherEndpoint(existing, input);
    const updated = this.previewProvider(existing, input);
    if (personalReplacement && updated.type === "openai-compatible") updated.voucherMeta = { mode: "personal_key" };
    assertProviderDefaultModelRemoval(existing, updated, input);
    this.assertProviderNameAvailable(updated, id);
    if (updated.id === VOUCHER_PROVIDER_ID && updated.type === "openai-compatible" && (
      existing.apiKey !== updated.apiKey || existing.baseUrl !== updated.baseUrl || !updated.enabled
    )) {
      const claude = this.disableVoucherClaudeProvider();
      if (claude) {
        this.commitVoucherProviders([updated, claude]);
        return buildProviderConfigSummary(updated);
      }
    }
    this.replaceProvider(id, updated);
    this.persist();
    this.markProviderChanged(id);
    return buildProviderConfigSummary(updated);
  }

  assertVoucherProviderWritable(): void {
    const existing = this.findById(VOUCHER_PROVIDER_ID);
    if (existing && existing.type !== "openai-compatible") {
      throw new Error("provider_type_conflict");
    }
    if (!existing) {
      const limit = this.findFirstByType("codex") ? MAX_PROVIDER_CONFIGS : MAX_PROVIDER_CONFIGS - 1;
      if (this.providers.length >= limit) throw new Error("provider_limit_reached");
      this.assertProviderNameAvailable(this.buildOpenAiProvider(VOUCHER_PROVIDER_ID, {
        providerName: VOUCHER_PROVIDER_ID,
      }, 0));
    }
  }

  saveVoucherProvider(
    input: ProviderConfigInput,
    metadata?: VoucherProviderMetadata,
    claude?: { baseUrl: string; model: string },
  ): OpenAiCompatibleProviderConfig {
    this.assertVoucherProviderWritable();
    assertProviderConfigInput(input);
    const id = VOUCHER_PROVIDER_ID;
    const existing = this.findById(id);
    const order = this.providers.reduce((max, provider) => Math.max(max, provider.order), -1) + 1;
    const stored = existing?.type === "openai-compatible"
      ? withProviderDefaultModel(this.updateOpenAiProvider(existing, input), input, existing)
      : withProviderDefaultModel(this.buildOpenAiProvider(id, {
        ...input, providerName: id, displayName: "rCodex 体验算力",
      }, order), input);
    if (metadata) stored.voucherMeta = { ...metadata };
    this.assertProviderNameAvailable(stored, id);
    const existingClaude = this.findById(VOUCHER_CLAUDE_PROVIDER_ID);
    const limit = this.findFirstByType("codex") ? MAX_PROVIDER_CONFIGS : MAX_PROVIDER_CONFIGS - 1;
    let storedClaude: ClaudeCodeProviderConfig | undefined;
    if (claude && metadata && stored.apiKey && (
      existingClaude?.type === "claude-code" && existingClaude.voucherMeta
      || !existingClaude && this.providers.length + Number(!existing) < limit
    )) {
      const claudeInput = {
        baseUrl: claude.baseUrl, apiKey: stored.apiKey, models: [claude.model], defaultModel: claude.model,
        enabled: existingClaude?.apiKey ? existingClaude.enabled : true,
      };
      storedClaude = existingClaude?.type === "claude-code"
        ? this.updateClaudeCodeProvider(existingClaude, claudeInput)
        : this.buildClaudeCodeProvider(VOUCHER_CLAUDE_PROVIDER_ID, {
            ...claudeInput, displayName: "rCodex 体验算力 · Claude Code",
          }, order + Number(!existing));
      storedClaude.modelsSource = "remote";
      storedClaude.voucherMeta = { ...metadata };
    } else {
      storedClaude = this.disableVoucherClaudeProvider();
    }
    this.commitVoucherProviders(storedClaude ? [stored, storedClaude] : [stored]);
    return stored;
  }

  private disableVoucherClaudeProvider(): ClaudeCodeProviderConfig | undefined {
    const claude = this.findById(VOUCHER_CLAUDE_PROVIDER_ID);
    if (claude?.type === "claude-code" && claude.voucherMeta && (claude.enabled || claude.apiKey)) {
      return this.updateClaudeCodeProvider(claude, { enabled: false, clearApiKey: true });
    }
    return undefined;
  }

  private commitVoucherProviders(updates: StoredProviderConfig[], removedId?: string): void {
    const pending = new Map(updates.map((provider) => [provider.id, provider]));
    const providers = this.providers.filter((provider) => provider.id !== removedId).map((provider) => {
      const updated = pending.get(provider.id);
      pending.delete(provider.id);
      return updated ?? provider;
    });
    providers.push(...pending.values());
    // 原子落盘成功后才更新内存，避免写入失败后进程使用尚未保存的配置。
    this.persistence.saveProviderConfigs(providers);
    this.providers = providers;
    for (const updated of updates) {
      this.providerById.set(updated.id, updated);
      this.markProviderChanged(updated.id);
    }
    if (removedId) {
      this.providerById.delete(removedId);
      this.providerRevisions.delete(removedId);
    }
  }

  delete(id: string): void {
    const index = this.providers.findIndex((p) => p.id === id);
    if (index < 0) {
      throw new Error("provider_not_found");
    }
    if (id === VOUCHER_PROVIDER_ID) {
      const claude = this.disableVoucherClaudeProvider();
      if (claude) {
        this.commitVoucherProviders([claude], id);
        return;
      }
    }
    this.providers.splice(index, 1);
    this.providerById.delete(id);
    this.persist();
    this.providerRevisions.delete(id);
  }

  // -----------------------------------------------------------------------
  // Test & Refresh
  // -----------------------------------------------------------------------

  async test(
    id: string,
    input: ProviderConfigInput,
  ): Promise<ProviderConfigTestResult> {
    assertProviderConfigInput(input);
    const existing = this.findById(id);
    if (!existing) {
      return { ok: false, message: "provider_not_found" };
    }
    this.checkVoucherEndpoint(existing, input);

    const runtimeTester = this.runtimeTesters.get(existing.type);
    if (runtimeTester) {
      try {
        return await runtimeTester(this.previewProvider(existing, input));
      } catch (error) {
        return {
          ok: false,
          message: error instanceof Error
            ? error.message
            : "provider_runtime_test_failed",
        };
      }
    }

    const mergedInput = this.withExistingApiKey(input, existing);
    const baseUrl =
      typeof mergedInput.baseUrl === "string" && mergedInput.baseUrl.trim()
        ? mergedInput.baseUrl.trim().replace(/\/+$/, "")
        : existing.baseUrl?.trim().replace(/\/+$/, "") || "";
    const apiKey = normalizeApiKey(mergedInput.apiKey);

    if (!baseUrl) {
      return { ok: false, message: "no_base_url" };
    }

    const fetchModels = this.options.fetch ?? fetch;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    try {
      const response = await fetchModels(buildProviderModelsUrl(baseUrl), {
        headers,
        ...(this.isEncryptedVoucher(existing) ? { redirect: "error" } : {}),
        signal: AbortSignal.timeout(
          this.options.timeoutMs ?? PROVIDER_MODELS_TIMEOUT_MS,
        ),
      });

      if (!response.ok) {
        return {
          ok: false,
          models: [],
          message: `provider_models_http_${response.status}`,
        };
      }

      const models = parseOpenAiCompatibleModelsPayload(
        await response.json(),
      );
      return { ok: true, models };
    } catch (error) {
      return {
        ok: false,
        models: [],
        message:
          !this.isEncryptedVoucher(existing) && error instanceof Error
            ? error.message
            : "provider_models_unavailable",
      };
    }
  }

  async refreshModels(
    id: string,
    input: ProviderConfigInput = {},
  ): Promise<ProviderConfigSummary | undefined> {
    const existing = this.findById(id);
    if (!existing) {
      return undefined;
    }

    this.checkVoucherEndpoint(existing, input, false);
    // antigravity 与 deveco-code 均已接入模型目录刷新通道

    // 同一 provider 重复刷新去重
    const inFlight = this.refreshInFlight.get(id);
    if (inFlight) {
      return inFlight;
    }

    const expectedRevision = this.providerRevision(id);
    // Claude 自定义地址的模型目录来自该地址，不能用官方 CLI 的目录覆盖。
    const modelRefresher = existing.type === "claude-code" && existing.baseUrl?.trim()
      ? undefined
      : this.modelRefreshers.get(existing.type);
    const refresh = modelRefresher
      ? this.performRuntimeRefreshModels(
          id,
          existing,
          modelRefresher,
          expectedRevision,
        )
      : this.performOpenAiRefreshModels(
          id,
          existing,
          existing.baseUrl?.trim().replace(/\/+$/, ""),
          expectedRevision,
        );
    this.refreshInFlight.set(id, refresh);
    try {
      return await refresh;
    } finally {
      this.refreshInFlight.delete(id);
    }
  }

  // -----------------------------------------------------------------------
  // Compatibility helpers — 旧端点通过 type 查找第一个匹配的 provider
  // -----------------------------------------------------------------------

  findFirstByType<T extends ProviderType>(
    type: T,
  ): Extract<StoredProviderConfig, { type: T }> | undefined {
    let selected: StoredProviderConfig | undefined;
    for (const provider of this.providers) {
      if (
        provider.type === type &&
        !(type === "claude-code" && provider.id === VOUCHER_CLAUDE_PROVIDER_ID) &&
        (!selected || provider.order < selected.order)
      ) {
        selected = provider;
      }
    }
    return selected as Extract<StoredProviderConfig, { type: T }> | undefined;
  }

  findFirstSummaryByType(
    type: ProviderType,
  ): ProviderConfigSummary | undefined {
    const found = this.findFirstByType(type);
    return found ? buildProviderConfigSummary(found) : undefined;
  }

  getAllProviders(): StoredProviderConfig[] {
    return this.providers
      .slice()
      .sort((a, b) => a.order - b.order)
      .map(cloneStoredProviderConfig);
  }

  getStoredSnapshot(id: string): StoredProviderConfig | undefined {
    const provider = this.providerById.get(id);
    return provider ? cloneStoredProviderConfig(provider) : undefined;
  }

  findFirstEnabledForSessionProvider(
    sessionProvider: SessionProvider,
  ): StoredProviderConfig | undefined {
    const provider = this.providers
      .filter((candidate) => {
        if (!isProviderRuntimeEnabled(candidate)) {
          return false;
        }
        if (sessionProvider === "codex") {
          return candidate.type === "openai-compatible" || candidate.type === "codex";
        }
        return candidate.type === sessionProvider;
      })
      .sort((a, b) => {
        if (sessionProvider === "claude-code" && (a.id === VOUCHER_CLAUDE_PROVIDER_ID) !== (b.id === VOUCHER_CLAUDE_PROVIDER_ID)) {
          return a.id === VOUCHER_CLAUDE_PROVIDER_ID ? 1 : -1;
        }
        if (sessionProvider === "codex" && Boolean(a.inheritedDefault) !== Boolean(b.inheritedDefault)) {
          return a.inheritedDefault ? -1 : 1;
        }
        // 无绑定的旧请求继续优先使用已有兼容默认；只有官方时才使用官方。
        if (sessionProvider === "codex" && a.type !== b.type) {
          return a.type === "openai-compatible" ? -1 : 1;
        }
        return a.order - b.order;
      })[0];
    return provider ? cloneStoredProviderConfig(provider) : undefined;
  }

  // -----------------------------------------------------------------------
  // Internal
  // -----------------------------------------------------------------------

  private findById(id: string): StoredProviderConfig | undefined {
    return this.providerById.get(id);
  }

  private replaceProvider(id: string, updated: StoredProviderConfig): void {
    const index = this.providers.findIndex((p) => p.id === id);
    if (index >= 0) {
      this.providers[index] = updated;
      this.providerById.set(id, updated);
    }
  }

  private assertProviderNameAvailable(
    provider: StoredProviderConfig,
    currentId?: string,
  ): void {
    if (provider.type !== "codex" && provider.type !== "openai-compatible") {
      return;
    }
    if (provider.type === "openai-compatible" && ["openai", "ollama", "lmstudio", "amazon-bedrock"].includes(provider.providerName)) {
      throw new Error("provider_name_reserved");
    }
    const duplicate = this.providers.some((candidate) =>
      candidate.id !== currentId
      && (candidate.type === "codex" || candidate.type === "openai-compatible")
      && candidate.providerName.toLowerCase() === provider.providerName.toLowerCase()
    );
    if (duplicate) {
      throw new Error("provider_name_conflict");
    }
  }

  private persist(): void {
    this.persistence.saveProviderConfigs(this.providers);
  }

  private providerRevision(id: string): number {
    return this.providerRevisions.get(id) ?? 0;
  }

  private markProviderChanged(id: string): void {
    this.providerRevisions.set(id, this.nextRevision++);
  }

  private resolveType(value: unknown): ProviderType {
    if (isValidProviderType(value)) {
      return value;
    }
    throw new Error("invalid_provider_type");
  }

  private withExistingApiKey(
    input: ProviderConfigInput,
    existing: StoredProviderConfig,
  ): ProviderConfigInput {
    if (
      input.clearApiKey === true ||
      (typeof input.apiKey === "string" && input.apiKey.trim())
    ) {
      return input;
    }
    return { ...input, apiKey: existing.apiKey };
  }

  private isEncryptedVoucher(provider: StoredProviderConfig): boolean {
    return (provider.id === VOUCHER_PROVIDER_ID && provider.type === "openai-compatible"
      || provider.id === VOUCHER_CLAUDE_PROVIDER_ID && provider.type === "claude-code")
      && provider.voucherMeta?.mode === "trial_encrypted";
  }

  private checkVoucherEndpoint(provider: StoredProviderConfig, input: ProviderConfigInput, allowReplacement = true): boolean {
    if (provider.id === VOUCHER_CLAUDE_PROVIDER_ID && provider.type === "claude-code" && provider.voucherMeta) {
      if (input.baseUrl !== undefined && normalizeOptionalBaseUrl(input.baseUrl) !== provider.baseUrl) {
        throw new Error("voucher_base_url_locked");
      }
      if (input.clearApiKey === true || typeof input.apiKey === "string" && input.apiKey.trim()) {
        throw new Error("voucher_key_replacement_invalid");
      }
      return false;
    }
    if (!this.isEncryptedVoucher(provider)) return false;
    const key = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    const replacement = allowReplacement && input.clearApiKey !== true && key !== provider.apiKey
      && key.length <= 4096 && /^sk-[\x21-\x7e]+$/.test(key);
    if (allowReplacement && key && !replacement) throw new Error("voucher_key_replacement_invalid");
    if (typeof input.baseUrl === "string" && input.baseUrl.trim()
      && normalizeBaseUrl(input.baseUrl) !== provider.baseUrl && !replacement) {
      throw new Error("voucher_base_url_locked");
    }
    return replacement;
  }

  private previewProvider(
    existing: StoredProviderConfig,
    input: ProviderConfigInput,
  ): StoredProviderConfig {
    switch (existing.type) {
      case "codex":
        return withProviderDefaultModel(this.updateCodexProvider(existing, input), input, existing);
      case "openai-compatible":
        return withProviderDefaultModel(this.updateOpenAiProvider(existing, input), input, existing);
      case "claude-code":
        return withProviderDefaultModel(this.updateClaudeCodeProvider(existing, input), input, existing);
      case "pi-agent":
        return withProviderDefaultModel(this.updatePiAgentProvider(existing, input), input, existing);
      case "deepseek-harness":
        return withProviderDefaultModel(this.updateDeepSeekHarnessProvider(existing, input), input, existing);
      case "antigravity":
        return withProviderDefaultModel(
          this.buildAntigravityProvider(existing.id, input, existing.order, existing),
          input,
          existing,
        );
      case "deveco-code":
        return this.buildDevecoCodeProvider(existing.id, input, existing.order, existing);
    }
  }

  private buildAntigravityProvider(
    id: string, input: ProviderConfigInput, order: number, existing?: AntigravityProviderConfig,
  ): AntigravityProviderConfig {
    // CLI 路径、认证与密钥仍归宿主管理，只允许维护常用模型列表、默认模型与启用状态。
    if (Object.keys(input).some((key) => !ANTIGRAVITY_INPUT_FIELDS.has(key))
      || (input.type !== undefined && input.type !== "antigravity")) {
      throw new Error("antigravity_config_field_unsupported");
    }
    return {
      id, type: "antigravity", order, updatedAt: new Date().toISOString(),
      displayName: normalizeDisplayName(input.displayName, existing?.displayName ?? "Antigravity CLI"),
      enabled: typeof input.enabled === "boolean" ? input.enabled : existing?.enabled ?? true,
      models: input.models !== undefined ? normalizeModels(input.models) : [...(existing?.models ?? [])],
      defaultModel: existing?.defaultModel ?? "",
      modelsSource:
        input.modelsSource === "remote"
          ? "remote"
          : input.modelsSource === "manual"
            ? "manual"
            : (existing?.modelsSource ?? "manual"),
    };
  }

  private buildDevecoCodeProvider(
    id: string, input: ProviderConfigInput, order: number, existing?: DevecoCodeProviderConfig,
  ): DevecoCodeProviderConfig {
    // CLI 路径、认证和设置属于宿主；不让远程 Provider 请求修改它们。
    if (Object.keys(input).some((key) => !DEVECO_CODE_INPUT_FIELDS.has(key))
      || (input.type !== undefined && input.type !== "deveco-code")) {
      throw new Error("deveco_code_config_field_unsupported");
    }
    const models = input.models !== undefined
      ? normalizeModels(input.models)
      : existing?.models ?? [];
    return {
      id, type: "deveco-code", order, updatedAt: new Date().toISOString(),
      displayName: normalizeDisplayName(input.displayName, existing?.displayName ?? "DevEco Code"),
      enabled: typeof input.enabled === "boolean" ? input.enabled : existing?.enabled ?? true,
      models,
      defaultModel: normalizeProviderDefaultModel(input.defaultModel, existing?.defaultModel, models),
      modelsSource: "manual",
    };
  }

  // -- Codex builders ----------------------------------------------------

  private buildCodexProvider(
    id: string,
    input: ProviderConfigInput,
    order: number,
  ): CodexProviderConfig {
    this.assertOfficialCodexInput(input);
    const displayName = normalizeDisplayName(
      input.displayName,
      "Codex 官方",
    );
    return {
      id,
      type: "codex",
      providerName: "openai",
      displayName,
      enabled: typeof input.enabled === "boolean"
        ? input.enabled
        : true,
      baseUrl: "",
      models: normalizeModels(input.models),
      defaultModel: "",
      modelsSource:
        input.modelsSource === "remote" ? "remote" : "manual",
      updatedAt: new Date().toISOString(),
      order,
    };
  }

  private updateCodexProvider(
    existing: CodexProviderConfig,
    input: ProviderConfigInput,
  ): CodexProviderConfig {
    this.assertOfficialCodexInput(input);
    const merged = input;
    const displayName = normalizeDisplayName(
      merged.displayName ?? existing.displayName,
      existing.displayName,
    );
    return {
      ...existing,
      providerName: "openai",
      displayName,
      enabled:
        merged.enabled !== undefined
          ? merged.enabled === true
          : existing.enabled,
      baseUrl: "",
      apiKey: undefined,
      models: merged.models !== undefined
        ? normalizeModels(merged.models)
        : existing.models,
      modelsSource:
        merged.modelsSource === "remote"
          ? "remote"
          : merged.modelsSource === "manual"
            ? "manual"
            : existing.modelsSource,
      updatedAt: new Date().toISOString(),
    };
  }

  private assertOfficialCodexInput(input: ProviderConfigInput): void {
    if ((typeof input.baseUrl === "string" && input.baseUrl.trim())
      || (typeof input.apiKey === "string" && input.apiKey.trim())) {
      throw new Error("official_codex_custom_endpoint_unsupported");
    }
  }

  // -- OpenAI Compatible builders ----------------------------------------

  private buildOpenAiProvider(
    id: string,
    input: ProviderConfigInput,
    order: number,
  ): OpenAiCompatibleProviderConfig {
    const displayName = normalizeDisplayName(
      input.displayName ?? input.providerName,
      "New Provider",
    );
    const baseUrl = typeof input.baseUrl === "string" && input.baseUrl.trim()
      ? normalizeBaseUrl(input.baseUrl)
      : "";
    return {
      id,
      type: "openai-compatible",
      providerName: normalizeProviderName(input.providerName ?? displayName),
      displayName,
      enabled: typeof input.enabled === "boolean"
        ? input.enabled
        : Boolean(baseUrl),
      baseUrl,
      apiKey: normalizeApiKey(input.apiKey),
      models: normalizeModels(input.models),
      defaultModel: "",
      modelsSource:
        input.modelsSource === "remote" ? "remote" : "manual",
      updatedAt: new Date().toISOString(),
      order,
    };
  }

  private updateOpenAiProvider(
    existing: OpenAiCompatibleProviderConfig,
    input: ProviderConfigInput,
  ): OpenAiCompatibleProviderConfig {
    const merged = this.withExistingApiKey(input, existing);
    const displayName = normalizeDisplayName(
      merged.displayName ?? merged.providerName ?? existing.displayName,
      existing.displayName,
    );
    const clearApiKey = merged.clearApiKey === true;
    const apiKey = clearApiKey ? undefined : normalizeApiKey(merged.apiKey);

    return {
      ...existing,
      providerName: (merged.providerName ?? existing.providerName) === existing.providerName ? existing.providerName : normalizeProviderName(
        merged.providerName ?? existing.providerName,
      ),
      displayName,
      enabled:
        merged.enabled !== undefined
          ? merged.enabled === true
          : existing.enabled,
      baseUrl:
        typeof merged.baseUrl === "string" && merged.baseUrl.trim()
          ? normalizeBaseUrl(merged.baseUrl)
          : existing.baseUrl,
      apiKey,
      models: merged.models !== undefined
        ? normalizeModels(merged.models)
        : existing.models,
      modelsSource:
        merged.modelsSource === "remote"
          ? "remote"
          : merged.modelsSource === "manual"
            ? "manual"
            : existing.modelsSource,
      updatedAt: new Date().toISOString(),
    };
  }

  // -- Claude Code builders ----------------------------------------------

  private buildClaudeCodeProvider(
    id: string,
    input: ProviderConfigInput,
    order: number,
  ): ClaudeCodeProviderConfig {
    return {
      id,
      type: "claude-code",
      displayName: normalizeDisplayName(input.displayName, "Claude Code"),
      baseUrl: normalizeOptionalBaseUrl(input.baseUrl),
      apiKey: normalizeApiKey(input.apiKey),
      models: normalizeModels(input.models),
      modelsSource: "manual",
      updatedAt: new Date().toISOString(),
      order,
      enabled: input.enabled === true,
      command: normalizeString(input.command, "claude", 160),
      homePath: normalizeString(input.homePath, "", 260),
      defaultModel: normalizeString(input.defaultModel, "", 120),
      permissionMode: normalizePermissionMode(input.permissionMode),
      autoApprove: input.autoApprove === true,
    };
  }

  private updateClaudeCodeProvider(
    existing: ClaudeCodeProviderConfig,
    input: ProviderConfigInput,
  ): ClaudeCodeProviderConfig {
    const merged = this.withExistingApiKey(input, existing);
    const clearApiKey = merged.clearApiKey === true;
    const apiKey = clearApiKey ? undefined : normalizeApiKey(merged.apiKey);

    return {
      ...existing,
      displayName: normalizeDisplayName(
        merged.displayName ?? existing.displayName,
        existing.displayName,
      ),
      baseUrl:
        merged.baseUrl !== undefined
          ? normalizeOptionalBaseUrl(merged.baseUrl)
          : existing.baseUrl,
      apiKey,
      models:
        merged.models !== undefined
          ? normalizeModels(merged.models)
          : existing.models,
      modelsSource:
        merged.modelsSource === "remote"
          ? "remote"
          : merged.modelsSource === "manual"
            ? "manual"
            : existing.modelsSource,
      updatedAt: new Date().toISOString(),
      enabled:
        merged.enabled !== undefined
          ? merged.enabled === true
          : existing.enabled,
      command: normalizeString(
        merged.command,
        existing.command,
        160,
      ),
      homePath: normalizeString(
        merged.homePath,
        existing.homePath,
        260,
      ),
      defaultModel: normalizeString(
        merged.defaultModel,
        existing.defaultModel,
        120,
      ),
      permissionMode:
        merged.permissionMode !== undefined
          ? normalizePermissionMode(merged.permissionMode)
          : existing.permissionMode,
      autoApprove:
        merged.autoApprove !== undefined
          ? merged.autoApprove === true
          : existing.autoApprove,
    };
  }

  // -- PI Agent builders --------------------------------------------------

  private buildPiAgentProvider(
    id: string,
    input: ProviderConfigInput,
    order: number,
  ): PiAgentProviderConfig {
    return {
      id,
      type: "pi-agent",
      displayName: normalizeDisplayName(input.displayName, "PI Agent"),
      baseUrl: normalizeOptionalBaseUrl(input.baseUrl),
      apiKey: normalizeApiKey(input.apiKey),
      models: normalizeModels(input.models),
      modelsSource: "manual",
      updatedAt: new Date().toISOString(),
      order,
      enabled: input.enabled === true,
      modelProvider: normalizeString(input.modelProvider, "anthropic", 48),
      ...normalizePiModelSettings(input as Record<string, unknown>),
      defaultModel: normalizeString(input.defaultModel, "", 120),
      thinkingLevel: normalizeThinkingLevel(input.thinkingLevel),
      sessionDir: normalizeOptionalString(input.sessionDir, 260),
      trustMode: normalizeTrustMode(input.trustMode),
      approvedTools: normalizeStringList(input.approvedTools),
    };
  }

  private updatePiAgentProvider(
    existing: PiAgentProviderConfig,
    input: ProviderConfigInput,
  ): PiAgentProviderConfig {
    const merged = this.withExistingApiKey(input, existing);
    const clearApiKey = merged.clearApiKey === true;
    const apiKey = clearApiKey ? undefined : normalizeApiKey(merged.apiKey);

    return {
      ...existing,
      displayName: normalizeDisplayName(
        merged.displayName ?? existing.displayName,
        existing.displayName,
      ),
      baseUrl:
        merged.baseUrl !== undefined
          ? normalizeOptionalBaseUrl(merged.baseUrl)
          : existing.baseUrl,
      apiKey,
      models:
        merged.models !== undefined
          ? normalizeModels(merged.models)
          : existing.models,
      modelsSource:
        merged.modelsSource === "remote"
          ? "remote"
          : merged.modelsSource === "manual"
            ? "manual"
            : existing.modelsSource,
      updatedAt: new Date().toISOString(),
      enabled:
        merged.enabled !== undefined
          ? merged.enabled === true
          : existing.enabled,
      modelProvider: normalizeString(
        merged.modelProvider,
        existing.modelProvider,
        48,
      ),
      ...normalizePiModelSettings(merged as Record<string, unknown>, existing),
      defaultModel: normalizeString(
        merged.defaultModel,
        existing.defaultModel,
        120,
      ),
      thinkingLevel:
        merged.thinkingLevel !== undefined
          ? normalizeThinkingLevel(merged.thinkingLevel)
          : existing.thinkingLevel,
      sessionDir:
        merged.sessionDir !== undefined
          ? normalizeOptionalString(merged.sessionDir, 260)
          : existing.sessionDir,
      trustMode:
        merged.trustMode !== undefined
          ? normalizeTrustMode(merged.trustMode)
          : existing.trustMode,
      approvedTools:
        merged.approvedTools !== undefined
          ? normalizeStringList(merged.approvedTools)
          : existing.approvedTools,
    };
  }

  // -- DeepSeek Harness builders -----------------------------------------

  private buildDeepSeekHarnessProvider(
    id: string,
    input: ProviderConfigInput,
    order: number,
  ): DeepSeekHarnessProviderConfig {
    return {
      id,
      type: "deepseek-harness",
      authToken: input.clearAuthToken === true ? undefined : normalizeDeepSeekHarnessToken(input.authToken),
      displayName: normalizeDisplayName(input.displayName, "DeepSeek Harness"),
      baseUrl: normalizeOptionalBaseUrl(input.baseUrl),
      models: normalizeModels(input.models),
      modelsSource: "manual",
      updatedAt: new Date().toISOString(),
      order,
      enabled: input.enabled === true,
      command: normalizeString(input.command, "dsh", 160),
      homePath: normalizeOptionalString(input.homePath, 260),
      defaultModel: normalizeString(input.defaultModel, "", 120),
      plugins: normalizeStringList(input.plugins),
    };
  }

  private updateDeepSeekHarnessProvider(
    existing: DeepSeekHarnessProviderConfig,
    input: ProviderConfigInput,
  ): DeepSeekHarnessProviderConfig {
    // 旧客户端可能仍提交 apiKey；服务端以 Provider 类型能力为最终边界并直接忽略。
    const merged = input;

    return {
      ...existing,
      authToken: merged.clearAuthToken === true ? undefined
        : normalizeDeepSeekHarnessToken(merged.authToken) ?? existing.authToken,
      displayName: normalizeDisplayName(
        merged.displayName ?? existing.displayName,
        existing.displayName,
      ),
      baseUrl:
        merged.baseUrl !== undefined
          ? normalizeOptionalBaseUrl(merged.baseUrl)
          : existing.baseUrl,
      apiKey: undefined,
      models:
        merged.models !== undefined
          ? normalizeModels(merged.models)
          : existing.models,
      modelsSource:
        merged.modelsSource === "remote"
          ? "remote"
          : merged.modelsSource === "manual"
            ? "manual"
            : existing.modelsSource,
      updatedAt: new Date().toISOString(),
      enabled:
        merged.enabled !== undefined
          ? merged.enabled === true
          : existing.enabled,
      command: normalizeString(
        merged.command,
        existing.command,
        160,
      ),
      homePath:
        merged.homePath !== undefined
          ? normalizeOptionalString(merged.homePath, 260)
          : existing.homePath,
      defaultModel: normalizeString(
        merged.defaultModel,
        existing.defaultModel,
        120,
      ),
      plugins:
        merged.plugins !== undefined
          ? normalizeStringList(merged.plugins)
          : existing.plugins,
    };
  }

  // -- Model refresh implementation --------------------------------------

  private async performRuntimeRefreshModels(
    id: string,
    stored: StoredProviderConfig,
    refresher: ProviderModelRefresher,
    expectedRevision: number,
  ): Promise<ProviderConfigSummary | undefined> {
    try {
      const models = normalizeModels(await refresher(stored));
      if (models.length === 0) {
        const current = this.findById(id);
        return current ? buildProviderConfigSummary(current) : undefined;
      }
      return this.applyRefreshedModels(id, models, expectedRevision);
    } catch (error) {
      // AGY / Claude CLI 未安装/未登录/繁忙等异常需明确向上抛出，同时保持旧配置不被修改。
      if (stored.type === "antigravity" || stored.type === "claude-code") {
        throw error;
      }
      const current = this.findById(id);
      return current ? buildProviderConfigSummary(current) : undefined;
    }
  }

  private async performOpenAiRefreshModels(
    id: string,
    stored: StoredProviderConfig,
    baseUrl: string | undefined,
    expectedRevision: number,
  ): Promise<ProviderConfigSummary | undefined> {
    if (!baseUrl) {
      return buildProviderConfigSummary(stored);
    }
    const apiKey = stored.apiKey?.trim();
    const fetchModels = this.options.fetch ?? fetch;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    try {
      const response = await fetchModels(buildProviderModelsUrl(baseUrl), {
        headers,
        ...(this.isEncryptedVoucher(stored) ? { redirect: "error" } : {}),
        signal: AbortSignal.timeout(
          this.options.timeoutMs ?? PROVIDER_MODELS_TIMEOUT_MS,
        ),
      });

      if (!response.ok) {
        const current = this.findById(id);
        return current ? buildProviderConfigSummary(current) : undefined;
      }

      const models = parseOpenAiCompatibleModelsPayload(
        await response.json(),
      );
      if (models.length === 0) {
        const current = this.findById(id);
        return current ? buildProviderConfigSummary(current) : undefined;
      }

      return this.applyRefreshedModels(id, models, expectedRevision);
    } catch {
      const current = this.findById(id);
      return current ? buildProviderConfigSummary(current) : undefined;
    }
  }

  private applyRefreshedModels(
    id: string,
    models: string[],
    expectedRevision: number,
  ): ProviderConfigSummary | undefined {
    // 刷新期间可能保存了新配置，旧结果不覆盖新配置。
    const current = this.findById(id);
    if (!current) {
      return undefined;
    }
    if (this.providerRevision(id) !== expectedRevision) {
      return buildProviderConfigSummary(current);
    }

    const modelsChanged =
      current.modelsSource !== "remote" ||
      !sameStringArray(current.models, models);
    if (!modelsChanged) {
      return buildProviderConfigSummary(current);
    }

    const updated: StoredProviderConfig = {
      ...current,
      models,
      defaultModel: normalizeProviderDefaultModel(
        undefined,
        current.defaultModel,
        models,
        { allowEmptyDefault: allowsEmptyDefaultModel(current) },
      ),
      modelsSource: "remote",
      updatedAt: new Date().toISOString(),
    };
    this.replaceProvider(id, updated);
    this.persist();
    this.markProviderChanged(id);
    return buildProviderConfigSummary(updated);
  }
}

// ---------------------------------------------------------------------------
// Utils
// ---------------------------------------------------------------------------

function normalizeString(
  value: unknown,
  fallback: string,
  maxLength: number,
): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return fallback;
  }
  return value.trim().slice(0, maxLength);
}

function normalizePermissionMode(value: unknown): ClaudeCodePermissionMode {
  if (
    typeof value === "string" &&
    VALID_PERMISSION_MODES.includes(value as ClaudeCodePermissionMode)
  ) {
    return value as ClaudeCodePermissionMode;
  }
  return "default";
}

function sameStringArray(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

const VALID_THINKING_LEVELS = [
  "off", "minimal", "low", "medium", "high", "xhigh", "max",
];

function normalizeThinkingLevel(value: unknown): string {
  if (
    typeof value === "string" &&
    VALID_THINKING_LEVELS.includes(value.trim().toLowerCase())
  ) {
    return value.trim().toLowerCase();
  }
  return "medium";
}

const VALID_TRUST_MODES = ["ask", "always", "never"];

function normalizeTrustMode(value: unknown): string {
  if (
    typeof value === "string" &&
    VALID_TRUST_MODES.includes(value.trim().toLowerCase())
  ) {
    return value.trim().toLowerCase();
  }
  return "ask";
}

function normalizeOptionalString(
  value: unknown,
  maxLength: number,
): string | undefined {
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }
  return value.trim().slice(0, maxLength);
}

function normalizeStringList(value: unknown): string[] | undefined {
  const source = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/\r?\n|,/)
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of source) {
    const normalized = typeof item === "string"
      ? item.trim().slice(0, MAX_PROVIDER_STRING_LIST_ITEM_LENGTH)
      : "";
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
    if (result.length >= MAX_PROVIDER_STRING_LIST_ITEMS) {
      break;
    }
  }
  return result.length > 0 ? result : undefined;
}
