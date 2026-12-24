import { randomUUID } from "node:crypto";
import type { DeepSeekHarnessAuth } from "./deepseek-harness-auth.js";
import type {
  DeepSeekHarnessProviderConfig,
  ProviderConfigSummary,
  StoredProviderConfig,
} from "./provider-config.js";
import { readBoundedModelsJson } from "./provider-model-discovery-adapters.js";
import type { RuntimeModelOption } from "./runtime-models.js";

export const DSH_SUPPORTED_APIS = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
] as const;

export type DshUpstreamApiProtocol = (typeof DSH_SUPPORTED_APIS)[number];

export const DSH_MAX_PROVIDERS = 64;
export const DSH_MAX_MODELS = 256;
export const DSH_MAX_MODEL_ID_LENGTH = 256;
export const DSH_MAX_ROUTE_ID_LENGTH = 64;
export const DSH_MAX_DISPLAY_NAME_LENGTH = 160;
export const DSH_MAX_URL_LENGTH = 2048;
export const DSH_MAX_API_KEY_LENGTH = 16 * 1024;
export const DSH_RPC_TIMEOUT_MS = 5_000;
export const DSH_WRITE_BUDGET_MS = 10_000;

const DSH_PI_AI_NS = "llm-pi-ai";
const DSH_ROUTE_ID_CREATE_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const DSH_ROUTE_ID_LOOKUP_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const DSH_API_KEY_PATTERN = /^[\x21-\x7E]+$/;
const DSH_SYNCABLE_SOURCE_TYPES = new Set(["openai-compatible", "codex", "pi-agent"]);
const DSH_SUPPORTED_API_SET = new Set<string>(DSH_SUPPORTED_APIS);

export interface DshUpstreamProviderItem {
  id: string;
  displayName: string;
  settingsNs: string;
  api?: string;
  baseUrl?: string;
  models: string[];
  hasApiKey: boolean;
  apiKeyMasked?: string;
  active: boolean;
  configured: boolean;
  editable: boolean;
  removable: boolean;
  builtin: boolean;
  error?: string;
}

export interface DshUpstreamProvidersListResult {
  writable: boolean;
  revision?: number;
  supportedApis: DshUpstreamApiProtocol[];
  providers: DshUpstreamProviderItem[];
}

export interface DshUpstreamProviderCreateInput {
  id: string;
  displayName?: string;
  api?: string;
  baseUrl: string;
  apiKey?: string;
  models: string[];
  expectedRevision?: number;
}

export interface DshUpstreamProviderUpdateInput {
  displayName?: string;
  api?: string;
  baseUrl?: string;
  models?: string[];
  apiKey?: string;
  clearApiKey?: boolean;
  expectedRevision?: number;
}

export interface DshUpstreamProviderMutationResult {
  provider: DshUpstreamProviderItem;
  revision?: number;
  config?: ProviderConfigSummary;
  modelRefreshWarning?: string;
}

export interface DshUpstreamProviderDeleteResult {
  deleted: true;
  revision?: number;
  config?: ProviderConfigSummary;
  modelRefreshWarning?: string;
}

export interface DshUpstreamProviderSyncInput {
  sourceProviderId: string;
  routeId?: string;
  api?: string;
  overwrite?: boolean;
}

export interface DshUpstreamProviderSyncResult extends DshUpstreamProviderMutationResult {
  action: "created" | "updated";
}

export type DshUpstreamProviderErrorCode =
  | "invalid_dsh_provider_input"
  | "dsh_provider_unsupported"
  | "dsh_remote_url_required"
  | "dsh_provider_not_editable"
  | "dsh_provider_not_removable"
  | "dsh_sync_source_incomplete"
  | "dsh_auth_failed"
  | "dsh_settings_readonly"
  | "provider_not_found"
  | "dsh_provider_not_found"
  | "deepseek_harness_disabled"
  | "dsh_provider_exists"
  | "dsh_settings_conflict"
  | "dsh_unreachable"
  | "dsh_timeout";

export class DshUpstreamProviderError extends Error {
  constructor(
    readonly status: number,
    readonly code: DshUpstreamProviderErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DshUpstreamProviderError";
  }
}

export interface DshUpstreamProvidersDeps {
  getStoredSnapshot: (id: string) => StoredProviderConfig | undefined;
  getProviderSummary: (id: string) => ProviderConfigSummary | undefined;
  refreshModels: (id: string) => Promise<ProviderConfigSummary | undefined>;
  discoverModels: (provider: StoredProviderConfig, forceRefresh: boolean) => Promise<RuntimeModelOption[]>;
  getAuth: () => DeepSeekHarnessAuth;
  invalidateModelCatalogCache: (provider: DeepSeekHarnessProviderConfig) => void;
  rpcTimeoutMs?: number;
  writeBudgetMs?: number;
}

interface LlmProviderInfo {
  id: string;
  name: string;
}

interface LlmConfigurableProvider {
  provider: string;
  displayName: string;
  settingsNs: string;
  settingsPath: string[];
  declared?: boolean;
  defaultBaseURL?: string;
  nativeAuth?: { env?: string[]; oauth?: boolean };
  error?: string;
}

interface SettingsNamespaceView {
  ns: string;
  value: unknown;
  base?: unknown;
  user?: unknown;
  revision: number;
}

interface SettingsDescribeValue {
  writable: boolean;
  namespaces: SettingsNamespaceView[];
}

type SettingsPathOp =
  | { op: "set"; path: string[]; value: unknown }
  | { op: "unset"; path: string[] };

interface CredentialInfo {
  configured: boolean;
  writable: boolean;
  masked?: string;
}

interface JoinedEntry {
  provider: string;
  displayName: string;
  settingsNs: string;
  settingsPath: string[];
  declared?: boolean;
  defaultBaseURL?: string;
  nativeAuthEnv: string[];
  error?: string;
  active: boolean;
}

export function deriveDshCredentialRef(routeId: string): string {
  return `${routeId.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY`;
}

/** 从 rCodex Provider 标识规整推导合法 DSH 路由 ID。 */
export function deriveDshRouteIdFromSource(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!cleaned) return "";
  const prefixed = /^[a-z]/.test(cleaned) ? cleaned : `p-${cleaned}`;
  return prefixed.slice(0, DSH_MAX_ROUTE_ID_LENGTH).replace(/-+$/g, "");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function readString(record: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = record?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function getPathValue(root: unknown, segments: readonly string[]): unknown {
  let current: unknown = root;
  for (const seg of segments) {
    const obj = asRecord(current);
    if (!obj || !Object.hasOwn(obj, seg)) return undefined;
    current = obj[seg];
  }
  return current;
}

function hasPathValue(root: unknown, segments: readonly string[]): boolean {
  if (segments.length === 0) return root !== undefined;
  return getPathValue(root, segments) !== undefined;
}

function isValidHttpUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > DSH_MAX_URL_LENGTH) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function sanitizeRpcErrorText(raw: string, fallback: string): string {
  const compact = raw
    .replace(/([?&]token=)[^&\s]+/gi, "$1***")
    .replace(/(Bearer\s+)[^\s]+/gi, "$1***")
    .replace(/(dsh-auth-[A-Za-z0-9_-]+=)[^\s;]+/gi, "$1***")
    .replace(/\s+/g, " ")
    .trim();
  if (!compact) return fallback;
  return compact.length > 240 ? `${compact.slice(0, 239)}…` : compact;
}

function maskSecretPreview(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 8) return "****";
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

function extractModelIds(rawModels: unknown): string[] {
  if (!Array.isArray(rawModels)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawModels) {
    const id = typeof item === "string"
      ? item.trim()
      : readString(asRecord(item), "id");
    if (!id || id.length > DSH_MAX_MODEL_ID_LENGTH || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= DSH_MAX_MODELS) break;
  }
  return out;
}

function normalizeInputModels(
  rawModels: unknown,
  code: DshUpstreamProviderErrorCode = "invalid_dsh_provider_input",
): string[] {
  if (!Array.isArray(rawModels)) {
    throw new DshUpstreamProviderError(400, code, "请至少提供 1 个有效模型 ID。");
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawModels) {
    if (typeof item !== "string") {
      throw new DshUpstreamProviderError(400, code, "模型 ID 必须为非空字符串。");
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > DSH_MAX_MODEL_ID_LENGTH) {
      throw new DshUpstreamProviderError(400, code, `单个模型 ID 不得超过 ${DSH_MAX_MODEL_ID_LENGTH} 个字符。`);
    }
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  if (result.length === 0) {
    throw new DshUpstreamProviderError(400, code, "请至少提供 1 个模型 ID。");
  }
  if (result.length > DSH_MAX_MODELS) {
    throw new DshUpstreamProviderError(400, code, `单个提供商最多支持 ${DSH_MAX_MODELS} 个模型。`);
  }
  return result;
}

function validateApiKeyOrThrow(
  rawKey: unknown,
  code: DshUpstreamProviderErrorCode = "invalid_dsh_provider_input",
): string | undefined {
  if (rawKey === undefined || rawKey === null) return undefined;
  if (typeof rawKey !== "string") {
    throw new DshUpstreamProviderError(400, code, "API Key 格式无效。");
  }
  const trimmed = rawKey.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > DSH_MAX_API_KEY_LENGTH || !DSH_API_KEY_PATTERN.test(trimmed)) {
    throw new DshUpstreamProviderError(400, code, "API Key 仅支持可见 ASCII 字符且不超过 16KB。");
  }
  return trimmed;
}

function validateApiProtocolOrThrow(rawApi: unknown, fallback?: DshUpstreamApiProtocol): DshUpstreamApiProtocol {
  if (rawApi === undefined || rawApi === null || rawApi === "") {
    if (fallback) return fallback;
    throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "请选择接口协议。");
  }
  if (typeof rawApi !== "string" || !DSH_SUPPORTED_API_SET.has(rawApi.trim())) {
    throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "不支持的 DSH 接口协议。");
  }
  return rawApi.trim() as DshUpstreamApiProtocol;
}

function validateExpectedRevision(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) {
    throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "expectedRevision 必须为非负整数。");
  }
  return raw;
}

function mergeUpdatedModels(existingRaw: unknown, nextIds: readonly string[]): Array<Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>();
  if (Array.isArray(existingRaw)) {
    for (const item of existingRaw) {
      const rec = asRecord(item);
      const id = readString(rec, "id");
      if (rec && id && !byId.has(id)) {
        byId.set(id, rec);
      }
    }
  }
  // 保留既有模型的扩展字段（如 reasoningEfforts/contextWindow），避免更新列表时误清高级参数。
  return nextIds.map((id) => {
    const existing = byId.get(id);
    return existing ? { ...existing, id } : { id };
  });
}

function isBuiltinEntry(entry: JoinedEntry, nsView: SettingsNamespaceView | undefined): boolean {
  if (entry.declared === true) return false;
  if (entry.settingsNs !== DSH_PI_AI_NS) return true;
  if (entry.declared === false) return true;
  if (nsView && hasPathValue(nsView.base, entry.settingsPath)) return true;
  return !nsView || !hasPathValue(nsView.user, entry.settingsPath);
}

function buildProviderItem(
  entry: JoinedEntry,
  nsView: SettingsNamespaceView | undefined,
  credentials: Readonly<Record<string, CredentialInfo>>,
  overrideCredential?: { hasApiKey: boolean; apiKeyMasked?: string },
): DshUpstreamProviderItem {
  const profile = asRecord(getPathValue(nsView?.value, entry.settingsPath));
  const configured = nsView !== undefined
    && (entry.settingsPath.length === 0 || getPathValue(nsView.value, entry.settingsPath) !== undefined);
  const editable = Boolean(entry.settingsNs)
    && entry.provider !== "deepseek-account"
    && nsView !== undefined;
  const removable = nsView !== undefined
    && entry.settingsPath.length > 0
    && hasPathValue(nsView.user, entry.settingsPath)
    && !hasPathValue(nsView.base, entry.settingsPath);
  const builtin = isBuiltinEntry(entry, nsView);

  const apiKeyEnv = readString(profile, "apiKeyEnv");
  let hasApiKey = false;
  let apiKeyMasked: string | undefined;
  if (overrideCredential) {
    hasApiKey = overrideCredential.hasApiKey;
    apiKeyMasked = overrideCredential.apiKeyMasked;
  } else if (entry.provider !== "deepseek-account") {
    const candidates = apiKeyEnv
      ? [apiKeyEnv]
      : [deriveDshCredentialRef(entry.provider), ...entry.nativeAuthEnv];
    for (const ref of candidates) {
      const info = credentials[ref];
      if (info?.configured) {
        hasApiKey = true;
        apiKeyMasked = info.masked;
        break;
      }
    }
  }

  const displayName = readString(profile, "displayName") ?? entry.displayName ?? entry.provider;
  const api = readString(profile, "api");
  const baseUrl = readString(profile, "baseURL") ?? entry.defaultBaseURL;
  const models = extractModelIds(profile?.models);

  return {
    id: entry.provider,
    displayName,
    settingsNs: entry.settingsNs,
    ...(api ? { api } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    models,
    hasApiKey,
    ...(apiKeyMasked ? { apiKeyMasked } : {}),
    active: entry.active,
    configured,
    editable,
    removable,
    builtin,
    ...(entry.error ? { error: sanitizeRpcErrorText(entry.error, "路由配置异常") } : {}),
  };
}

function joinDirectory(
  registered: readonly LlmProviderInfo[],
  configurable: readonly LlmConfigurableProvider[],
  piAiNs: SettingsNamespaceView | undefined,
): JoinedEntry[] {
  const activeIds = new Set(registered.map((item) => item.id));
  const declaredIds = new Set(configurable.map((item) => item.provider));
  const entries: JoinedEntry[] = configurable.map((item) => ({
    provider: item.provider,
    displayName: item.displayName || item.provider,
    settingsNs: item.settingsNs ?? "",
    settingsPath: Array.isArray(item.settingsPath) ? [...item.settingsPath] : [],
    ...(typeof item.declared === "boolean" ? { declared: item.declared } : {}),
    ...(item.defaultBaseURL ? { defaultBaseURL: item.defaultBaseURL } : {}),
    nativeAuthEnv: Array.isArray(item.nativeAuth?.env) ? [...item.nativeAuth.env] : [],
    ...(item.error ? { error: item.error } : {}),
    active: activeIds.has(item.provider),
  }));

  // 兜底补齐只存在于 llm-pi-ai 用户配置但未出现在可配置目录中的异常自定义路由。
  const piAiProviders = asRecord(getPathValue(piAiNs?.value, ["providers"]));
  if (piAiProviders) {
    for (const routeId of Object.keys(piAiProviders)) {
      if (declaredIds.has(routeId)) continue;
      declaredIds.add(routeId);
      const profile = asRecord(piAiProviders[routeId]);
      entries.push({
        provider: routeId,
        displayName: readString(profile, "displayName") ?? routeId,
        settingsNs: DSH_PI_AI_NS,
        settingsPath: ["providers", routeId],
        declared: true,
        nativeAuthEnv: [],
        active: activeIds.has(routeId),
      });
    }
  }

  for (const item of registered) {
    if (declaredIds.has(item.id)) continue;
    entries.push({
      provider: item.id,
      displayName: item.name || item.id,
      settingsNs: "",
      settingsPath: [],
      nativeAuthEnv: [],
      active: true,
    });
  }

  const rank = (id: string): number =>
    id === "deepseek-account" ? 0 : id === "deepseek-official" ? 1 : 2;
  return entries.sort((a, b) => rank(a.provider) - rank(b.provider));
}

function defaultProtocolForSyncSource(source: StoredProviderConfig): DshUpstreamApiProtocol {
  if (source.type === "pi-agent") {
    const mp = source.modelProvider.trim().toLowerCase();
    if (mp === "anthropic") return "anthropic-messages";
    if (mp === "google" || mp === "gemini") return "google-generative-ai";
  }
  return "openai-completions";
}

/** 封装 DSH 远程上游提供商管理与一键同步编排。 */
export class DeepSeekHarnessUpstreamProvidersService {
  private readonly writeLocks = new Map<string, Promise<unknown>>();

  constructor(private readonly deps: DshUpstreamProvidersDeps) {}

  async listUpstreamProviders(
    providerId: string,
    options: { includeUnconfigured?: boolean } = {},
  ): Promise<DshUpstreamProvidersListResult> {
    const provider = this.requireRemoteHarnessProvider(providerId);
    const signal = AbortSignal.timeout(this.deps.rpcTimeoutMs ?? DSH_RPC_TIMEOUT_MS);
    const [registered, configurable, settings] = await Promise.all([
      this.callRpc<LlmProviderInfo[]>(provider, "llm/listProviders", {}, signal),
      this.callRpc<LlmConfigurableProvider[]>(provider, "llm/listConfigurableProviders", {}, signal),
      this.callRpc<SettingsDescribeValue>(provider, "settings/describe", {}, signal),
    ]);

    const namespaces = new Map<string, SettingsNamespaceView>(
      (Array.isArray(settings.namespaces) ? settings.namespaces : []).map((ns) => [ns.ns, ns]),
    );
    const piAiNs = namespaces.get(DSH_PI_AI_NS);
    const joined = joinDirectory(
      Array.isArray(registered) ? registered : [],
      Array.isArray(configurable) ? configurable : [],
      piAiNs,
    );

    const visibleEntries = (
      options.includeUnconfigured
        ? joined
        : joined.filter((entry) => {
            if (entry.active) return true;
            const ns = namespaces.get(entry.settingsNs);
            return ns !== undefined
              && (entry.settingsPath.length === 0 || getPathValue(ns.value, entry.settingsPath) !== undefined);
          })
    ).slice(0, DSH_MAX_PROVIDERS);

    const refs = this.collectCredentialRefs(visibleEntries, namespaces);
    const credentials = await this.describeCredentialsBatched(provider, refs, signal);

    return {
      writable: Boolean(settings.writable),
      ...(piAiNs ? { revision: piAiNs.revision } : {}),
      supportedApis: [...DSH_SUPPORTED_APIS],
      providers: visibleEntries.map((entry) =>
        buildProviderItem(entry, namespaces.get(entry.settingsNs), credentials),
      ),
    };
  }

  async createUpstreamProvider(
    providerId: string,
    rawInput: unknown,
  ): Promise<DshUpstreamProviderMutationResult> {
    const input = this.parseCreateInput(rawInput);
    return await this.withProviderLock(providerId, async () => {
      const provider = this.requireRemoteHarnessProvider(providerId);
      const budgetSignal = AbortSignal.timeout(this.deps.writeBudgetMs ?? DSH_WRITE_BUDGET_MS);
      const [configurable, settings] = await Promise.all([
        this.callRpc<LlmConfigurableProvider[]>(provider, "llm/listConfigurableProviders", {}, this.rpcSignal(budgetSignal)),
        this.callRpc<SettingsDescribeValue>(provider, "settings/describe", {}, this.rpcSignal(budgetSignal)),
      ]);
      this.assertSettingsWritable(settings);

      const piAiNs = settings.namespaces.find((ns) => ns.ns === DSH_PI_AI_NS);
      if (!piAiNs) {
        throw new DshUpstreamProviderError(400, "dsh_provider_not_editable", "DSH 未挂载自定义提供商命名空间。");
      }
      const existingConfigurable = (Array.isArray(configurable) ? configurable : [])
        .find((entry) => entry.provider === input.id);
      const existingProfile = getPathValue(piAiNs.value, ["providers", input.id]);
      if (existingConfigurable || existingProfile !== undefined) {
        throw new DshUpstreamProviderError(409, "dsh_provider_exists", `路由 ${input.id} 已存在。`);
      }

      const keyRef = deriveDshCredentialRef(input.id);
      const profile: Record<string, unknown> = {
        ...(input.displayName ? { displayName: input.displayName } : {}),
        ...(input.apiKey ? { apiKeyEnv: keyRef } : {}),
        api: input.api,
        baseURL: input.baseUrl,
        models: input.models.map((id) => ({ id })),
      };

      const mutated = await this.callRpc<SettingsNamespaceView>(
        provider,
        "settings/mutate",
        {
          ns: DSH_PI_AI_NS,
          ops: [{ op: "set", path: ["providers", input.id], value: profile }],
          expectedRevision: input.expectedRevision ?? piAiNs.revision,
        },
        this.rpcSignal(budgetSignal),
      );

      if (input.apiKey) {
        await this.callRpc<void>(
          provider,
          "credentials/set",
          { ref: keyRef, value: input.apiKey },
          this.rpcSignal(budgetSignal),
        );
      }

      const refresh = await this.refreshAfterMutation(providerId, provider);
      const item = buildProviderItem(
        {
          provider: input.id,
          displayName: input.displayName ?? input.id,
          settingsNs: DSH_PI_AI_NS,
          settingsPath: ["providers", input.id],
          declared: true,
          nativeAuthEnv: [],
          active: true,
        },
        mutated,
        {},
        {
          hasApiKey: Boolean(input.apiKey),
          ...(input.apiKey ? { apiKeyMasked: maskSecretPreview(input.apiKey) } : {}),
        },
      );
      return {
        provider: item,
        revision: mutated.revision,
        ...(refresh.config ? { config: refresh.config } : {}),
        ...(refresh.warning ? { modelRefreshWarning: refresh.warning } : {}),
      };
    });
  }

  async updateUpstreamProvider(
    providerId: string,
    routeId: string,
    rawInput: unknown,
  ): Promise<DshUpstreamProviderMutationResult> {
    const normalizedRouteId = this.validateLookupRouteId(routeId);
    const input = this.parseUpdateInput(rawInput);
    return await this.withProviderLock(providerId, async () => {
      const provider = this.requireRemoteHarnessProvider(providerId);
      const budgetSignal = AbortSignal.timeout(this.deps.writeBudgetMs ?? DSH_WRITE_BUDGET_MS);
      const result = await this.applyUpdateInLock(
        providerId,
        provider,
        normalizedRouteId,
        input,
        budgetSignal,
      );
      const refresh = await this.refreshAfterMutation(providerId, provider);
      return {
        provider: result.item,
        revision: result.revision,
        ...(refresh.config ? { config: refresh.config } : {}),
        ...(refresh.warning ? { modelRefreshWarning: refresh.warning } : {}),
      };
    });
  }

  async deleteUpstreamProvider(
    providerId: string,
    routeId: string,
  ): Promise<DshUpstreamProviderDeleteResult> {
    const normalizedRouteId = this.validateLookupRouteId(routeId);
    return await this.withProviderLock(providerId, async () => {
      const provider = this.requireRemoteHarnessProvider(providerId);
      const budgetSignal = AbortSignal.timeout(this.deps.writeBudgetMs ?? DSH_WRITE_BUDGET_MS);
      const [configurable, settings] = await Promise.all([
        this.callRpc<LlmConfigurableProvider[]>(provider, "llm/listConfigurableProviders", {}, this.rpcSignal(budgetSignal)),
        this.callRpc<SettingsDescribeValue>(provider, "settings/describe", {}, this.rpcSignal(budgetSignal)),
      ]);
      this.assertSettingsWritable(settings);

      const entry = this.findJoinedEntryForRoute(normalizedRouteId, configurable, settings);
      if (!entry) {
        throw new DshUpstreamProviderError(404, "dsh_provider_not_found", `找不到 DSH 路由：${normalizedRouteId}`);
      }
      const nsView = settings.namespaces.find((ns) => ns.ns === entry.settingsNs);
      const removable = nsView !== undefined
        && entry.settingsPath.length > 0
        && hasPathValue(nsView.user, entry.settingsPath)
        && !hasPathValue(nsView.base, entry.settingsPath);
      if (!removable || !nsView) {
        throw new DshUpstreamProviderError(400, "dsh_provider_not_removable", "内置路由不允许删除。");
      }

      const resolvedProfile = asRecord(getPathValue(nsView.value, entry.settingsPath));
      const existingApiKeyEnv = readString(resolvedProfile, "apiKeyEnv");
      const derivedRef = deriveDshCredentialRef(normalizedRouteId);
      if (!existingApiKeyEnv || existingApiKeyEnv === derivedRef) {
        await this.callRpc<void>(
          provider,
          "credentials/unset",
          { ref: derivedRef },
          this.rpcSignal(budgetSignal),
        );
      }

      const mutated = await this.callRpc<SettingsNamespaceView>(
        provider,
        "settings/mutate",
        {
          ns: entry.settingsNs,
          ops: [{ op: "unset", path: entry.settingsPath }],
          expectedRevision: nsView.revision,
        },
        this.rpcSignal(budgetSignal),
      );

      const refresh = await this.refreshAfterMutation(providerId, provider);
      return {
        deleted: true,
        revision: mutated.revision,
        ...(refresh.config ? { config: refresh.config } : {}),
        ...(refresh.warning ? { modelRefreshWarning: refresh.warning } : {}),
      };
    });
  }

  async syncFromGatewayProvider(
    providerId: string,
    rawInput: unknown,
  ): Promise<DshUpstreamProviderSyncResult> {
    const input = this.parseSyncInput(rawInput);
    if (input.sourceProviderId === providerId) {
      throw new DshUpstreamProviderError(400, "dsh_sync_source_incomplete", "不能将当前 DSH 实例同步给自己。");
    }
    const source = this.deps.getStoredSnapshot(input.sourceProviderId);
    if (!source) {
      throw new DshUpstreamProviderError(404, "provider_not_found", `找不到源 Provider：${input.sourceProviderId}`);
    }
    if (!DSH_SYNCABLE_SOURCE_TYPES.has(source.type)) {
      throw new DshUpstreamProviderError(400, "dsh_sync_source_incomplete", "该 Provider 类型不支持同步到 DSH。");
    }
    const baseUrl = source.baseUrl?.trim();
    if (!isValidHttpUrl(baseUrl)) {
      throw new DshUpstreamProviderError(400, "dsh_sync_source_incomplete", "源 Provider 缺少有效的 Base URL。");
    }
    const rawModels = source.models.length > 0
      ? source.models
      : (source.defaultModel?.trim() ? [source.defaultModel.trim()] : []);
    const models = normalizeInputModels(rawModels, "dsh_sync_source_incomplete");
    const apiKey = validateApiKeyOrThrow(source.apiKey, "dsh_sync_source_incomplete");

    const routeId = input.routeId ?? deriveDshRouteIdFromSource(source.id || source.displayName);
    if (!routeId || routeId.length > DSH_MAX_ROUTE_ID_LENGTH || !DSH_ROUTE_ID_CREATE_PATTERN.test(routeId)) {
      throw new DshUpstreamProviderError(400, "dsh_sync_source_incomplete", "无法从源 Provider 生成合法 DSH 路由 ID。");
    }
    const api = input.api ?? defaultProtocolForSyncSource(source);
    const displayName = (source.displayName?.trim() || routeId).slice(0, DSH_MAX_DISPLAY_NAME_LENGTH);

    return await this.withProviderLock(providerId, async () => {
      const provider = this.requireRemoteHarnessProvider(providerId);
      const budgetSignal = AbortSignal.timeout(this.deps.writeBudgetMs ?? DSH_WRITE_BUDGET_MS);
      const [configurable, settings] = await Promise.all([
        this.callRpc<LlmConfigurableProvider[]>(provider, "llm/listConfigurableProviders", {}, this.rpcSignal(budgetSignal)),
        this.callRpc<SettingsDescribeValue>(provider, "settings/describe", {}, this.rpcSignal(budgetSignal)),
      ]);
      this.assertSettingsWritable(settings);

      const piAiNs = settings.namespaces.find((ns) => ns.ns === DSH_PI_AI_NS);
      if (!piAiNs) {
        throw new DshUpstreamProviderError(400, "dsh_provider_not_editable", "DSH 未挂载自定义提供商命名空间。");
      }

      const existing = this.findJoinedEntryForRoute(routeId, configurable, settings);
      if (existing) {
        if (input.overwrite !== true) {
          throw new DshUpstreamProviderError(409, "dsh_provider_exists", `DSH 路由 ${routeId} 已存在，请确认是否覆盖。`);
        }
        const updated = await this.applyUpdateInLock(
          providerId,
          provider,
          routeId,
          { displayName, api, baseUrl, models, ...(apiKey ? { apiKey } : {}) },
          budgetSignal,
          { configurable, settings },
        );
        const refresh = await this.refreshAfterMutation(providerId, provider);
        return {
          action: "updated",
          provider: updated.item,
          revision: updated.revision,
          ...(refresh.config ? { config: refresh.config } : {}),
          ...(refresh.warning ? { modelRefreshWarning: refresh.warning } : {}),
        };
      }

      const keyRef = deriveDshCredentialRef(routeId);
      const profile: Record<string, unknown> = {
        displayName,
        ...(apiKey ? { apiKeyEnv: keyRef } : {}),
        api,
        baseURL: baseUrl,
        models: models.map((id) => ({ id })),
      };
      const mutated = await this.callRpc<SettingsNamespaceView>(
        provider,
        "settings/mutate",
        {
          ns: DSH_PI_AI_NS,
          ops: [{ op: "set", path: ["providers", routeId], value: profile }],
          expectedRevision: piAiNs.revision,
        },
        this.rpcSignal(budgetSignal),
      );
      if (apiKey) {
        await this.callRpc<void>(
          provider,
          "credentials/set",
          { ref: keyRef, value: apiKey },
          this.rpcSignal(budgetSignal),
        );
      }

      const refresh = await this.refreshAfterMutation(providerId, provider);
      const item = buildProviderItem(
        {
          provider: routeId,
          displayName,
          settingsNs: DSH_PI_AI_NS,
          settingsPath: ["providers", routeId],
          declared: true,
          nativeAuthEnv: [],
          active: true,
        },
        mutated,
        {},
        {
          hasApiKey: Boolean(apiKey),
          ...(apiKey ? { apiKeyMasked: maskSecretPreview(apiKey) } : {}),
        },
      );
      return {
        action: "created",
        provider: item,
        revision: mutated.revision,
        ...(refresh.config ? { config: refresh.config } : {}),
        ...(refresh.warning ? { modelRefreshWarning: refresh.warning } : {}),
      };
    });
  }

  private async applyUpdateInLock(
    _providerId: string,
    provider: DeepSeekHarnessProviderConfig,
    routeId: string,
    input: {
      displayName?: string;
      api?: DshUpstreamApiProtocol;
      baseUrl?: string;
      models?: string[];
      apiKey?: string;
      clearApiKey?: boolean;
      expectedRevision?: number;
    },
    budgetSignal: AbortSignal,
    prefetched?: { configurable: LlmConfigurableProvider[]; settings: SettingsDescribeValue },
  ): Promise<{ item: DshUpstreamProviderItem; revision: number }> {
    const [configurable, settings] = prefetched
      ? [prefetched.configurable, prefetched.settings]
      : await Promise.all([
          this.callRpc<LlmConfigurableProvider[]>(provider, "llm/listConfigurableProviders", {}, this.rpcSignal(budgetSignal)),
          this.callRpc<SettingsDescribeValue>(provider, "settings/describe", {}, this.rpcSignal(budgetSignal)),
        ]);
    this.assertSettingsWritable(settings);

    const entry = this.findJoinedEntryForRoute(routeId, configurable, settings);
    if (!entry) {
      throw new DshUpstreamProviderError(404, "dsh_provider_not_found", `找不到 DSH 路由：${routeId}`);
    }
    let nsView = settings.namespaces.find((ns) => ns.ns === entry.settingsNs);
    if (!entry.settingsNs || entry.provider === "deepseek-account" || !nsView) {
      throw new DshUpstreamProviderError(400, "dsh_provider_not_editable", "该 DSH 路由不支持编辑。");
    }

    const resolvedProfile = asRecord(getPathValue(nsView.value, entry.settingsPath)) ?? {};
    const existingApiKeyEnv = readString(resolvedProfile, "apiKeyEnv");
    const derivedRef = deriveDshCredentialRef(routeId);
    const targetKeyRef = existingApiKeyEnv ?? derivedRef;

    if (input.clearApiKey === true) {
      await this.callRpc<void>(
        provider,
        "credentials/unset",
        { ref: targetKeyRef },
        this.rpcSignal(budgetSignal),
      );
    }

    const ops: SettingsPathOp[] = [];
    if (input.displayName !== undefined && input.displayName !== readString(resolvedProfile, "displayName")) {
      ops.push({ op: "set", path: [...entry.settingsPath, "displayName"], value: input.displayName });
    }
    if (input.api !== undefined && input.api !== readString(resolvedProfile, "api")) {
      ops.push({ op: "set", path: [...entry.settingsPath, "api"], value: input.api });
    }
    if (input.baseUrl !== undefined && input.baseUrl !== readString(resolvedProfile, "baseURL")) {
      ops.push({ op: "set", path: [...entry.settingsPath, "baseURL"], value: input.baseUrl });
    }
    if (input.models !== undefined) {
      const nextModels = mergeUpdatedModels(resolvedProfile.models, input.models);
      if (JSON.stringify(nextModels) !== JSON.stringify(resolvedProfile.models ?? [])) {
        ops.push({ op: "set", path: [...entry.settingsPath, "models"], value: nextModels });
      }
    }
    if (input.clearApiKey === true) {
      if (hasPathValue(nsView.user, [...entry.settingsPath, "apiKeyEnv"])) {
        ops.push({ op: "unset", path: [...entry.settingsPath, "apiKeyEnv"] });
      }
    } else if (input.apiKey && !existingApiKeyEnv) {
      ops.push({ op: "set", path: [...entry.settingsPath, "apiKeyEnv"], value: targetKeyRef });
    }

    if (ops.length > 0) {
      const expectedRevision = entry.settingsNs === DSH_PI_AI_NS
        ? (input.expectedRevision ?? nsView.revision)
        : nsView.revision;
      nsView = await this.callRpc<SettingsNamespaceView>(
        provider,
        "settings/mutate",
        {
          ns: entry.settingsNs,
          ops,
          expectedRevision,
        },
        this.rpcSignal(budgetSignal),
      );
    }

    if (input.clearApiKey !== true && input.apiKey) {
      await this.callRpc<void>(
        provider,
        "credentials/set",
        { ref: targetKeyRef, value: input.apiKey },
        this.rpcSignal(budgetSignal),
      );
    }

    let credentialOverride: { hasApiKey: boolean; apiKeyMasked?: string };
    if (input.clearApiKey === true) {
      credentialOverride = { hasApiKey: false };
    } else if (input.apiKey) {
      credentialOverride = { hasApiKey: true, apiKeyMasked: maskSecretPreview(input.apiKey) };
    } else {
      const described = await this.describeCredentialsBatched(
        provider,
        [targetKeyRef, ...entry.nativeAuthEnv],
        this.rpcSignal(budgetSignal),
      ).catch(() => ({} as Record<string, CredentialInfo>));
      const matched = [targetKeyRef, ...entry.nativeAuthEnv]
        .map((ref) => described[ref])
        .find((info) => info?.configured);
      credentialOverride = matched
        ? { hasApiKey: true, ...(matched.masked ? { apiKeyMasked: matched.masked } : {}) }
        : { hasApiKey: false };
    }

    return {
      item: buildProviderItem(entry, nsView, {}, credentialOverride),
      revision: nsView.revision,
    };
  }

  private findJoinedEntryForRoute(
    routeId: string,
    configurable: readonly LlmConfigurableProvider[],
    settings: SettingsDescribeValue,
  ): JoinedEntry | undefined {
    const piAiNs = settings.namespaces.find((ns) => ns.ns === DSH_PI_AI_NS);
    const joined = joinDirectory([], Array.isArray(configurable) ? configurable : [], piAiNs);
    return joined.find((item) => item.provider === routeId);
  }

  private collectCredentialRefs(
    entries: readonly JoinedEntry[],
    namespaces: ReadonlyMap<string, SettingsNamespaceView>,
  ): string[] {
    const refs = new Set<string>();
    for (const entry of entries) {
      if (entry.provider === "deepseek-account") continue;
      const ns = namespaces.get(entry.settingsNs);
      const profile = asRecord(getPathValue(ns?.value, entry.settingsPath));
      const apiKeyEnv = readString(profile, "apiKeyEnv");
      if (apiKeyEnv) {
        refs.add(apiKeyEnv);
      } else {
        refs.add(deriveDshCredentialRef(entry.provider));
        for (const envRef of entry.nativeAuthEnv) {
          if (envRef.trim()) refs.add(envRef.trim());
        }
      }
    }
    return [...refs];
  }

  private async describeCredentialsBatched(
    provider: DeepSeekHarnessProviderConfig,
    refs: readonly string[],
    signal: AbortSignal,
  ): Promise<Record<string, CredentialInfo>> {
    if (refs.length === 0) return {};
    const out: Record<string, CredentialInfo> = {};
    for (let i = 0; i < refs.length; i += DSH_MAX_PROVIDERS) {
      const chunk = refs.slice(i, i + DSH_MAX_PROVIDERS);
      const part = await this.callRpc<Record<string, CredentialInfo>>(
        provider,
        "credentials/describe",
        { refs: chunk },
        signal,
      );
      if (asRecord(part)) {
        Object.assign(out, part);
      }
    }
    return out;
  }

  private requireRemoteHarnessProvider(providerId: string): DeepSeekHarnessProviderConfig {
    const provider = this.deps.getStoredSnapshot(providerId);
    if (!provider) {
      throw new DshUpstreamProviderError(404, "provider_not_found", `找不到 Provider：${providerId}`);
    }
    if (provider.type !== "deepseek-harness") {
      throw new DshUpstreamProviderError(400, "dsh_provider_unsupported", "仅 DeepSeek Harness 类型支持该操作。");
    }
    if (!provider.enabled) {
      throw new DshUpstreamProviderError(409, "deepseek_harness_disabled", "该 DeepSeek Harness Provider 未启用。");
    }
    if (!isValidHttpUrl(provider.baseUrl)) {
      throw new DshUpstreamProviderError(400, "dsh_remote_url_required", "纯本地 CLI 模式不支持远程配置，请先填写 DSH 服务地址。");
    }
    return provider;
  }

  private assertSettingsWritable(settings: SettingsDescribeValue): void {
    if (!settings?.writable) {
      throw new DshUpstreamProviderError(403, "dsh_settings_readonly", "DSH 当前配置处于只读模式，禁止修改。");
    }
  }

  private rpcSignal(budgetSignal: AbortSignal): AbortSignal {
    return AbortSignal.any([budgetSignal, AbortSignal.timeout(this.deps.rpcTimeoutMs ?? DSH_RPC_TIMEOUT_MS)]);
  }

  private async withProviderLock<T>(providerId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.writeLocks.get(providerId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.writeLocks.set(providerId, next);
    try {
      return await next;
    } finally {
      if (this.writeLocks.get(providerId) === next) {
        this.writeLocks.delete(providerId);
      }
    }
  }

  private async refreshAfterMutation(
    providerId: string,
    provider: DeepSeekHarnessProviderConfig,
  ): Promise<{ config?: ProviderConfigSummary; warning?: string }> {
    let warning: string | undefined;
    this.deps.invalidateModelCatalogCache(provider);
    try {
      await this.deps.refreshModels(providerId);
      const latest = this.deps.getStoredSnapshot(providerId);
      if (latest) {
        await this.deps.discoverModels(latest, true);
      }
    } catch {
      warning = "已保存 DSH 提供商配置，但模型目录热刷新失败，请稍后手动刷新模型。";
    }
    return {
      config: this.deps.getProviderSummary(providerId),
      ...(warning ? { warning } : {}),
    };
  }

  private async callRpc<T>(
    provider: DeepSeekHarnessProviderConfig,
    method: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<T> {
    const rpcId = randomUUID();
    let response: Response;
    try {
      response = await this.deps.getAuth().fetch(provider, `/api/${method}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          type: "client-request",
          rpcId,
          method,
          payload: { args },
        }),
        signal,
      });
    } catch (error) {
      throw this.mapTransportError(error);
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 401) {
        throw new DshUpstreamProviderError(401, "dsh_auth_failed", "DSH 认证失败，请检查启动 Token 是否有效。");
      }
      if (response.status === 403) {
        throw new DshUpstreamProviderError(403, "dsh_settings_readonly", "DSH 拒绝写入，当前权限不足或配置为只读。");
      }
      throw new DshUpstreamProviderError(502, "dsh_unreachable", `DSH 服务返回异常状态（HTTP ${response.status}）。`);
    }

    let full: Record<string, unknown>;
    try {
      const parsed = await readBoundedModelsJson(response);
      const record = asRecord(parsed);
      if (!record) throw new Error("invalid_rpc_envelope");
      full = record;
    } catch (error) {
      if (error instanceof DshUpstreamProviderError) throw error;
      throw this.mapTransportError(error, "DSH 返回了无法解析的响应内容。");
    }

    if (full.rpcId !== rpcId) {
      throw new DshUpstreamProviderError(502, "dsh_unreachable", "DSH RPC 响应序号不匹配。");
    }
    const result = asRecord(full.result);
    if (!result) {
      throw new DshUpstreamProviderError(502, "dsh_unreachable", "DSH RPC 响应结构无效。");
    }
    if (result.ok === false) {
      const err = asRecord(result.error);
      const code = readString(err, "code") ?? "";
      const safeMsg = sanitizeRpcErrorText(readString(err, "message") ?? "", "DSH 操作被拒绝。");
      if (code === "settings/conflict") {
        throw new DshUpstreamProviderError(409, "dsh_settings_conflict", "DSH 配置已被其他客户端更新，请刷新后重试。");
      }
      if (code.includes("read-only") || code.includes("readonly")) {
        throw new DshUpstreamProviderError(403, "dsh_settings_readonly", safeMsg);
      }
      if (code.includes("auth") || code.includes("unauthorized")) {
        throw new DshUpstreamProviderError(401, "dsh_auth_failed", "DSH 认证失败，请检查启动 Token 是否有效。");
      }
      if (
        code.includes("invalid")
        || code.includes("validation")
        || code.includes("schema")
        || code.includes("argument")
      ) {
        throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", safeMsg);
      }
      throw new DshUpstreamProviderError(502, "dsh_unreachable", safeMsg);
    }
    return result.value as T;
  }

  private mapTransportError(error: unknown, fallback = "无法连接 DSH 服务，请确认远程进程运行正常。"): DshUpstreamProviderError {
    if (error instanceof DshUpstreamProviderError) return error;
    const name = error instanceof Error ? error.name : "";
    const msg = error instanceof Error ? error.message : String(error ?? "");
    if (name === "TimeoutError" || name === "AbortError" || msg.toLowerCase().includes("timed out")) {
      return new DshUpstreamProviderError(504, "dsh_timeout", "连接或请求 DSH 服务超时，请稍后重试。");
    }
    if (
      msg.includes("Token 无效")
      || msg.includes("需要认证")
      || msg.includes("Cookie")
    ) {
      return new DshUpstreamProviderError(401, "dsh_auth_failed", "DSH 认证失败，请检查启动 Token 是否有效。");
    }
    if (msg.includes("认证连接失败")) {
      return new DshUpstreamProviderError(502, "dsh_unreachable", "无法连接 DSH 服务，请检查地址与服务状态。");
    }
    return new DshUpstreamProviderError(502, "dsh_unreachable", fallback);
  }

  private validateLookupRouteId(rawRouteId: string): string {
    const trimmed = rawRouteId.trim();
    if (!trimmed || !DSH_ROUTE_ID_LOOKUP_PATTERN.test(trimmed)) {
      throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "路由 ID 格式无效。");
    }
    return trimmed;
  }

  private parseCreateInput(raw: unknown): {
    id: string;
    displayName?: string;
    api: DshUpstreamApiProtocol;
    baseUrl: string;
    apiKey?: string;
    models: string[];
    expectedRevision?: number;
  } {
    const body = asRecord(raw);
    if (!body) {
      throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "请求体必须为 JSON 对象。");
    }
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id || id.length > DSH_MAX_ROUTE_ID_LENGTH || !DSH_ROUTE_ID_CREATE_PATTERN.test(id)) {
      throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "路由 ID 须以小写字母开头，仅含小写字母、数字与连字符且不超过 64 字符。");
    }
    const displayName = typeof body.displayName === "string" ? body.displayName.trim() : undefined;
    if (displayName && displayName.length > DSH_MAX_DISPLAY_NAME_LENGTH) {
      throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", `名称不能超过 ${DSH_MAX_DISPLAY_NAME_LENGTH} 个字符。`);
    }
    const api = validateApiProtocolOrThrow(body.api, "openai-completions");
    const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
    if (!isValidHttpUrl(baseUrl)) {
      throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "请填写有效的 http:// 或 https:// Base URL。");
    }
    const apiKey = validateApiKeyOrThrow(body.apiKey);
    const models = normalizeInputModels(body.models);
    const expectedRevision = validateExpectedRevision(body.expectedRevision);
    return {
      id,
      ...(displayName ? { displayName } : {}),
      api,
      baseUrl,
      ...(apiKey ? { apiKey } : {}),
      models,
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    };
  }

  private parseUpdateInput(raw: unknown): {
    displayName?: string;
    api?: DshUpstreamApiProtocol;
    baseUrl?: string;
    models?: string[];
    apiKey?: string;
    clearApiKey?: boolean;
    expectedRevision?: number;
  } {
    const body = asRecord(raw);
    if (!body) {
      throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "请求体必须为 JSON 对象。");
    }
    let displayName: string | undefined;
    if (body.displayName !== undefined) {
      if (typeof body.displayName !== "string" || !body.displayName.trim()) {
        throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "名称不能为空。");
      }
      displayName = body.displayName.trim();
      if (displayName.length > DSH_MAX_DISPLAY_NAME_LENGTH) {
        throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", `名称不能超过 ${DSH_MAX_DISPLAY_NAME_LENGTH} 个字符。`);
      }
    }
    const api = body.api !== undefined ? validateApiProtocolOrThrow(body.api) : undefined;
    let baseUrl: string | undefined;
    if (body.baseUrl !== undefined) {
      const candidate = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
      if (!isValidHttpUrl(candidate)) {
        throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "请填写有效的 http:// 或 https:// Base URL。");
      }
      baseUrl = candidate;
    }
    const models = body.models !== undefined ? normalizeInputModels(body.models) : undefined;
    const clearApiKey = body.clearApiKey === true;
    const apiKey = clearApiKey ? undefined : validateApiKeyOrThrow(body.apiKey);
    const expectedRevision = validateExpectedRevision(body.expectedRevision);
    return {
      ...(displayName !== undefined ? { displayName } : {}),
      ...(api !== undefined ? { api } : {}),
      ...(baseUrl !== undefined ? { baseUrl } : {}),
      ...(models !== undefined ? { models } : {}),
      ...(apiKey !== undefined ? { apiKey } : {}),
      ...(clearApiKey ? { clearApiKey: true } : {}),
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    };
  }

  private parseSyncInput(raw: unknown): {
    sourceProviderId: string;
    routeId?: string;
    api?: DshUpstreamApiProtocol;
    overwrite: boolean;
  } {
    const body = asRecord(raw);
    if (!body) {
      throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "请求体必须为 JSON 对象。");
    }
    const sourceProviderId = typeof body.sourceProviderId === "string" ? body.sourceProviderId.trim() : "";
    if (!sourceProviderId) {
      throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "缺少 sourceProviderId。");
    }
    let routeId: string | undefined;
    if (body.routeId !== undefined && body.routeId !== null && body.routeId !== "") {
      if (typeof body.routeId !== "string") {
        throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "routeId 格式无效。");
      }
      const trimmed = body.routeId.trim();
      if (!trimmed || trimmed.length > DSH_MAX_ROUTE_ID_LENGTH || !DSH_ROUTE_ID_CREATE_PATTERN.test(trimmed)) {
        throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "路由 ID 须以小写字母开头，仅含小写字母、数字与连字符。");
      }
      routeId = trimmed;
    }
    const api = body.api !== undefined && body.api !== "" ? validateApiProtocolOrThrow(body.api) : undefined;
    return {
      sourceProviderId,
      ...(routeId !== undefined ? { routeId } : {}),
      ...(api !== undefined ? { api } : {}),
      overwrite: body.overwrite === true,
    };
  }
}
