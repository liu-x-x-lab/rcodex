import { isProviderRuntimeEnabled } from "./provider-config.js";
import type {
  DeepSeekHarnessProviderConfig,
  StoredProviderConfig,
} from "./provider-config.js";
import {
  claudeRuntimeConfigFromProvider,
  type ClaudeCodeRuntimeConfig,
} from "./claude-code-config.js";
import type { ClaudeExtensionCategory } from "./claude-code-extension-catalog.js";
import type { RemoteSession } from "./session.js";
import type {
  GatewayExtensionList,
} from "./codex-extension-service.js";
import type {
  ExtensionCategoryId,
  ExtensionCategoryMode,
  GatewayExtensionCategory,
  GatewayExtensionCategoryList,
  GatewayExtensionSource,
  GatewayRuntimeExtensionItem,
} from "./extension-center-types.js";

const CODEX_SOURCE_ID = "codex:gateway";
const DEFAULT_CATEGORY_CACHE_TTL_MS = 15_000;
const MAX_CATEGORY_CACHE_ENTRIES = 256;

interface ExtensionCategoryCacheEntry {
  expiresAt: number;
  value: GatewayExtensionCategoryList;
}

export interface ExtensionProviderCatalog {
  getAllProviders(): StoredProviderConfig[];
  getStored(id: string): StoredProviderConfig | undefined;
}

export interface ExtensionSessionCatalog {
  listSessions(): RemoteSession[];
}

export interface ExtensionCodexCatalog {
  listSkills(cwd: string, forceReload?: boolean): Promise<GatewayExtensionList<unknown>>;
  listPlugins(cwds?: string[], forceRefetch?: boolean): Promise<GatewayExtensionList<unknown>>;
  listMcpServers(): Promise<GatewayExtensionList<unknown>>;
  refreshMcpServers(): Promise<GatewayExtensionList<unknown>>;
  listApps(forceRefetch?: boolean): Promise<GatewayExtensionList<unknown>>;
  listHooks(cwd: string, forceReload?: boolean): Promise<GatewayExtensionList<unknown>>;
}

export interface ExtensionDeepSeekHarnessCatalog {
  listPlugins(
    providerConfig: DeepSeekHarnessProviderConfig,
    forceRefresh?: boolean,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>>;
  listAgentPresets(
    providerConfig: DeepSeekHarnessProviderConfig,
    forceRefresh?: boolean,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>>;
  listSkills(
    providerConfig: DeepSeekHarnessProviderConfig,
    sessionId: string,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>>;
}

export interface ExtensionPiAgentCatalog {
  listExtensions(
    workspacePath: string,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>>;
  listSkills(
    workspacePath: string,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>>;
  listPrompts(
    workspacePath: string,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>>;
}

export interface ExtensionClaudeCodeCatalog {
  list(
    runtimeConfig: ClaudeCodeRuntimeConfig,
    revision: string,
    workspacePath: string,
    category: ClaudeExtensionCategory,
    refresh?: boolean,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>>;
}

export interface ExtensionCenterSkillMatcher {
  hasManagedSkill(skillId: string): boolean;
  getSkillProjectionInputs?: () => Array<{ id: string; name: string; enabled: boolean }>;
}

export interface ExtensionCenterServiceOptions {
  codexCatalogForProvider?: (providerId: string) => ExtensionCodexCatalog;
  claudeCodeCatalog?: ExtensionClaudeCodeCatalog;
  isPiAgentInstalled?: () => Promise<boolean>;
  deepSeekHarnessCatalog?: ExtensionDeepSeekHarnessCatalog;
  piAgentCatalog?: ExtensionPiAgentCatalog;
  skillCenterManager?: ExtensionCenterSkillMatcher;
  categoryCacheTtlMs?: number;
  now?: () => number;
}

export interface ExtensionCategoryQuery {
  cwd?: string;
  refresh?: boolean;
}

export class ExtensionCenterValidationError extends Error {}
export class ExtensionCenterNotFoundError extends Error {}
export class ExtensionCenterUnavailableError extends Error {}

export class ExtensionCenterService {
  private readonly categoryCache = new Map<string, ExtensionCategoryCacheEntry>();
  private readonly categoryQueries = new Map<
    string,
    Promise<GatewayExtensionCategoryList>
  >();

  constructor(
    private readonly providers: ExtensionProviderCatalog,
    private readonly sessions: ExtensionSessionCatalog,
    private readonly codex: ExtensionCodexCatalog,
    private readonly options: ExtensionCenterServiceOptions = {},
  ) {}

  async listSources(): Promise<GatewayExtensionSource[]> {
    const piInstalled = await this.readPiInstalled();
    const sources: GatewayExtensionSource[] = this.options.codexCatalogForProvider ? [] : [codexSource()];
    const providers = this.providers
      .getAllProviders()
      .slice()
      .sort((left, right) => left.order - right.order);

    for (const provider of providers) {
      if (provider.type === "codex" || provider.type === "openai-compatible") {
        if (this.options.codexCatalogForProvider) sources.push(codexProviderSource(provider));
        continue;
      }
      if (provider.type === "claude-code") {
        sources.push(claudeSource(provider, this.options.claudeCodeCatalog != null));
      } else if (provider.type === "deepseek-harness") {
        sources.push(deepSeekHarnessSource(provider));
      } else if (provider.type === "pi-agent") {
        sources.push(piAgentSource(provider, piInstalled));
      }
    }
    return sources;
  }

  async listCategory(
    sourceId: string,
    category: ExtensionCategoryId,
    query: ExtensionCategoryQuery = {},
  ): Promise<GatewayExtensionCategoryList> {
    const source = (await this.listSources()).find(
      (candidate) => candidate.sourceId === sourceId,
    );
    if (!source) {
      throw new ExtensionCenterNotFoundError("扩展来源不存在或已被删除");
    }
    const capability = source.categories.find((item) => item.id === category);
    if (!capability) {
      throw new ExtensionCenterNotFoundError("当前扩展来源不支持这个分类");
    }
    const cacheKey = this.categoryCacheKey(source, category, query);
    if (!query.refresh) {
      const cached = this.readCategoryCache(cacheKey);
      if (cached) return cached;
    }
    const queryKey = `${query.refresh ? "refresh" : "load"}\0${cacheKey}`;
    const activeQuery = this.categoryQueries.get(queryKey);
    if (activeQuery) {
      return cloneCategoryList(await activeQuery);
    }
    const request = this.listCategoryUncached(source, category, capability, query)
      .then((value) => {
        this.rememberCategoryCache(cacheKey, value);
        return value;
      });
    this.categoryQueries.set(queryKey, request);
    try {
      return cloneCategoryList(await request);
    } finally {
      if (this.categoryQueries.get(queryKey) === request) {
        this.categoryQueries.delete(queryKey);
      }
    }
  }

  invalidateCategoryCache(category?: ExtensionCategoryId): void {
    if (!category) {
      this.categoryCache.clear();
      return;
    }
    const marker = `\0${category}\0`;
    for (const key of this.categoryCache.keys()) {
      if (key.includes(marker)) {
        this.categoryCache.delete(key);
      }
    }
  }

  private async listCategoryUncached(
    source: GatewayExtensionSource,
    category: ExtensionCategoryId,
    capability: GatewayExtensionCategory,
    query: ExtensionCategoryQuery,
  ): Promise<GatewayExtensionCategoryList> {
    const result = await this.fetchCategoryUncached(source, category, capability, query);
    if (category === "skills") {
      return this.annotateGatewayManagedSkills(result);
    }
    return result;
  }

  private annotateGatewayManagedSkills(
    list: GatewayExtensionCategoryList,
  ): GatewayExtensionCategoryList {
    const managedByName = new Map<string, string>();
    for (const skill of this.options.skillCenterManager?.getSkillProjectionInputs?.() ?? []) {
      if (!skill.enabled) continue;
      managedByName.set(skill.id.toLowerCase(), skill.id);
      if (skill.name.trim()) {
        managedByName.set(skill.name.trim().toLowerCase(), skill.id);
      }
    }
    const items = list.items.map((rawItem) => {
      if (!rawItem || typeof rawItem !== "object") return rawItem;
      const item = rawItem as Record<string, unknown>;
      if (item.managedBy === "gateway") return rawItem;
      const name = typeof item.name === "string" ? item.name.trim() : "";
      if (name.startsWith("rcodex-skill--")) {
        const id = name.slice("rcodex-skill--".length).trim();
        return {
          ...item,
          managedBy: "gateway",
          ...(id ? { gatewaySkillId: id } : {}),
        };
      }
      if (item.scope === "workspace" || item.scope === "repo") {
        return {
          ...item,
          managedBy: item.managedBy ?? "workspace",
        };
      }
      if (item.scope === "global" && name) {
        const matchedGatewayId = managedByName.get(name.toLowerCase());
        if (matchedGatewayId) {
          return {
            ...item,
            managedBy: "gateway",
            gatewaySkillId: matchedGatewayId,
          };
        }
      }
      return {
        ...item,
        managedBy: item.managedBy ?? "provider-native",
      };
    });
    return { ...list, items };
  }

  private async fetchCategoryUncached(
    source: GatewayExtensionSource,
    category: ExtensionCategoryId,
    capability: GatewayExtensionCategory,
    query: ExtensionCategoryQuery,
  ): Promise<GatewayExtensionCategoryList> {
    const sourceId = source.sourceId;
    if (source.runtimeType === "codex") {
      if (source.availability !== "available") throw new ExtensionCenterUnavailableError(source.statusMessage ?? "Provider 暂不可用");
      return await this.listCodexCategory(category, capability.mode, query, source);
    }
    if (category === "status") {
      return runtimeStatusList(source, capability);
    }
    if (source.runtimeType === "deepseek-harness") {
      return await this.listDeepSeekHarnessCategory(
        source,
        category,
        capability,
        query,
      );
    }
    if (source.runtimeType === "claude-code") {
      return await this.listClaudeCodeCategory(source, category, query);
    }
    if (source.runtimeType === "pi-agent") {
      return await this.listPiAgentCategory(
        source,
        category,
        capability,
        query,
      );
    }
    throw new ExtensionCenterUnavailableError(
      capability.reason ?? source.statusMessage ?? "当前扩展分类暂不可用",
    );
  }

  private categoryCacheKey(
    source: GatewayExtensionSource,
    category: ExtensionCategoryId,
    query: ExtensionCategoryQuery,
  ): string {
    const providerRevision = source.providerId
      ? this.providers.getStored(source.providerId)?.updatedAt ?? "missing"
      : "gateway";
    return [
      source.sourceId,
      category,
      query.cwd?.trim() ?? "",
      providerRevision,
      source.availability,
      source.categories.find((item) => item.id === category)?.mode ?? "missing",
    ].join("\0");
  }

  private readCategoryCache(
    key: string,
  ): GatewayExtensionCategoryList | undefined {
    const now = this.options.now?.() ?? Date.now();
    const entry = this.categoryCache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.categoryCache.delete(key);
      return undefined;
    }
    this.categoryCache.delete(key);
    this.categoryCache.set(key, entry);
    return cloneCategoryList(entry.value);
  }

  private rememberCategoryCache(
    key: string,
    value: GatewayExtensionCategoryList,
  ): void {
    const now = this.options.now?.() ?? Date.now();
    for (const [cacheKey, entry] of this.categoryCache) {
      if (entry.expiresAt <= now) this.categoryCache.delete(cacheKey);
    }
    this.categoryCache.delete(key);
    this.categoryCache.set(key, {
      expiresAt: now
        + (this.options.categoryCacheTtlMs ?? DEFAULT_CATEGORY_CACHE_TTL_MS),
      value: cloneCategoryList(value),
    });
    while (this.categoryCache.size > MAX_CATEGORY_CACHE_ENTRIES) {
      const oldestKey = this.categoryCache.keys().next().value;
      if (typeof oldestKey !== "string") break;
      this.categoryCache.delete(oldestKey);
    }
  }

  private async listCodexCategory(
    category: ExtensionCategoryId,
    mode: ExtensionCategoryMode,
    query: ExtensionCategoryQuery,
    source: GatewayExtensionSource,
  ): Promise<GatewayExtensionCategoryList> {
    const codex = source.providerId ? this.options.codexCatalogForProvider!(source.providerId) : this.codex;
    const cwd = query.cwd?.trim() ?? "";
    let value: GatewayExtensionList<unknown>;
    if (category === "skills") {
      requireWorkspace(cwd);
      value = await codex.listSkills(cwd, query.refresh);
    } else if (category === "plugins") {
      value = await codex.listPlugins(cwd ? [cwd] : undefined, query.refresh);
    } else if (category === "apps") {
      value = await codex.listApps(query.refresh);
    } else if (category === "mcp") {
      value = query.refresh
        ? await codex.refreshMcpServers()
        : await codex.listMcpServers();
    } else if (category === "hooks") {
      requireWorkspace(cwd);
      value = await codex.listHooks(cwd, query.refresh);
    } else {
      throw new ExtensionCenterNotFoundError("Codex 不支持这个扩展分类");
    }
    return {
      sourceId: source.sourceId,
      category,
      mode,
      ...value,
    };
  }

  private async listDeepSeekHarnessCategory(
    source: GatewayExtensionSource,
    category: ExtensionCategoryId,
    capability: GatewayExtensionCategory,
    query: ExtensionCategoryQuery,
  ): Promise<GatewayExtensionCategoryList<GatewayRuntimeExtensionItem>> {
    const catalog = this.options.deepSeekHarnessCatalog;
    if (!catalog) {
      throw new ExtensionCenterUnavailableError(
        "DeepSeek Harness 扩展目录暂不可用。",
      );
    }
    const provider = source.providerId
      ? this.providers.getStored(source.providerId)
      : undefined;
    if (!provider || provider.type !== "deepseek-harness") {
      throw new ExtensionCenterNotFoundError("DeepSeek Harness Provider 不存在");
    }
    if (!provider.enabled || !provider.baseUrl?.trim()) {
      throw new ExtensionCenterUnavailableError(
        source.statusMessage ?? "DeepSeek Harness Provider 暂不可用。",
      );
    }

    try {
      if (category === "plugins") {
        return extensionList(
          source.sourceId,
          category,
          "read",
          await catalog.listPlugins(provider, query.refresh),
        );
      }
      if (category === "agent-presets") {
        return extensionList(
          source.sourceId,
          category,
          "read",
          await catalog.listAgentPresets(provider, query.refresh),
        );
      }
      if (category === "skills") {
        const cwd = query.cwd?.trim() ?? "";
        requireWorkspace(cwd);
        const providerSessionId = findRecentHarnessSessionId(
          this.sessions.listSessions(),
          provider.id,
          cwd,
        );
        if (!providerSessionId) {
          return {
            sourceId: source.sourceId,
            category,
            mode: "context-required",
            items: [],
            truncated: false,
            errors: [],
            statusMessage: capability.reason
              ?? "需要这个 Provider 和工作区中已有的 DeepSeek Harness 会话。",
          };
        }
        return extensionList(
          source.sourceId,
          category,
          "read",
          await catalog.listSkills(provider, providerSessionId),
        );
      }
    } catch (error) {
      if (
        error instanceof ExtensionCenterValidationError
        || error instanceof ExtensionCenterNotFoundError
        || error instanceof ExtensionCenterUnavailableError
      ) {
        throw error;
      }
      throw new ExtensionCenterUnavailableError(
        boundedErrorMessage(error, "DeepSeek Harness 扩展目录读取失败。"),
      );
    }
    throw new ExtensionCenterNotFoundError(
      "DeepSeek Harness 不支持这个扩展分类",
    );
  }

  private async listClaudeCodeCategory(
    source: GatewayExtensionSource,
    category: ExtensionCategoryId,
    query: ExtensionCategoryQuery,
  ): Promise<GatewayExtensionCategoryList<GatewayRuntimeExtensionItem>> {
    if (category !== "skills" && category !== "agents" && category !== "mcp") {
      throw new ExtensionCenterNotFoundError("Claude Code 不支持这个扩展分类");
    }
    const catalog = this.options.claudeCodeCatalog;
    if (!catalog) {
      throw new ExtensionCenterUnavailableError("Claude Code 扩展目录暂不可用。");
    }
    const provider = source.providerId
      ? this.providers.getStored(source.providerId)
      : undefined;
    if (!provider || provider.type !== "claude-code") {
      throw new ExtensionCenterNotFoundError("Claude Code Provider 不存在");
    }
    const cwd = query.cwd?.trim() ?? "";
    requireWorkspace(cwd);
    try {
      return extensionList(
        source.sourceId,
        category,
        "read",
        await catalog.list(
          claudeRuntimeConfigFromProvider(provider),
          `${provider.id}\0${provider.updatedAt}`,
          cwd,
          category,
          query.refresh,
        ),
      );
    } catch (error) {
      throw new ExtensionCenterUnavailableError(
        boundedErrorMessage(error, "Claude Code 扩展目录读取失败。"),
      );
    }
  }

  private async listPiAgentCategory(
    source: GatewayExtensionSource,
    category: ExtensionCategoryId,
    capability: GatewayExtensionCategory,
    query: ExtensionCategoryQuery,
  ): Promise<GatewayExtensionCategoryList<GatewayRuntimeExtensionItem>> {
    if (capability.mode === "unavailable") {
      return runtimeStatusList(source, capability);
    }
    const cwd = query.cwd?.trim() ?? "";
    requireWorkspace(cwd);
    const catalog = this.options.piAgentCatalog;
    if (!catalog) {
      throw new ExtensionCenterUnavailableError("PI Agent 扩展目录暂不可用。");
    }
    const provider = source.providerId
      ? this.providers.getStored(source.providerId)
      : undefined;
    if (!provider || provider.type !== "pi-agent") {
      throw new ExtensionCenterNotFoundError("PI Agent Provider 不存在");
    }
    if (!provider.enabled) {
      return runtimeStatusList(source, capability);
    }

    try {
      if (category === "extensions") {
        return extensionList(
          source.sourceId,
          category,
          "read",
          await catalog.listExtensions(cwd),
        );
      }
      if (category === "skills") {
        return extensionList(
          source.sourceId,
          category,
          "read",
          await catalog.listSkills(cwd),
        );
      }
      if (category === "prompts") {
        return extensionList(
          source.sourceId,
          category,
          "read",
          await catalog.listPrompts(cwd),
        );
      }
    } catch (error) {
      throw new ExtensionCenterUnavailableError(
        boundedErrorMessage(error, "PI Agent 扩展目录读取失败。"),
      );
    }
    throw new ExtensionCenterNotFoundError("PI Agent 不支持这个扩展分类");
  }

  private async readPiInstalled(): Promise<boolean> {
    try {
      return await (this.options.isPiAgentInstalled?.() ?? Promise.resolve(false));
    } catch {
      return false;
    }
  }
}

function category(
  id: ExtensionCategoryId,
  label: string,
  mode: ExtensionCategoryMode,
  requiresWorkspace = false,
  reason?: string,
): GatewayExtensionCategory {
  return { id, label, mode, requiresWorkspace, ...(reason ? { reason } : {}) };
}

function codexSource(): GatewayExtensionSource {
  return {
    sourceId: CODEX_SOURCE_ID,
    runtimeType: "codex",
    displayName: "Codex（Gateway 环境）",
    enabled: true,
    availability: "available",
    categories: [
      category("plugins", "插件", "manage", false),
      category("skills", "Skills", "manage", true),
      category("apps", "Apps", "read"),
      category("mcp", "MCP", "manage"),
      category("hooks", "Hooks", "read", true),
    ],
  };
}

function codexProviderSource(provider: StoredProviderConfig): GatewayExtensionSource {
  const enabled = isProviderRuntimeEnabled(provider);
  return { ...codexSource(), sourceId: `codex:${provider.id}`, providerId: provider.id,
    providerType: provider.type, displayName: provider.displayName, enabled,
    availability: enabled ? "available" : "disabled",
    ...(!enabled ? { statusMessage: "Provider 已停用。", categories: codexSource().categories.map((item) => ({ ...item, mode: "unavailable" as const, reason: "Provider 已停用。" })) } : {}) };
}

function claudeSource(
  provider: Extract<StoredProviderConfig, { type: "claude-code" }>,
  catalogAvailable: boolean,
): GatewayExtensionSource {
  const base = {
    sourceId: `claude-code:${provider.id}`,
    providerId: provider.id,
    providerType: provider.type,
    runtimeType: "claude-code" as const,
    displayName: provider.displayName,
    enabled: provider.enabled,
  };
  if (!provider.enabled || !catalogAvailable) {
    const reason = provider.enabled ? "Claude Code 扩展目录暂不可用。" : "Provider 已停用。";
    return {
      ...base,
      availability: provider.enabled ? "unavailable" : "disabled",
      statusMessage: reason,
      categories: [category("status", "扩展状态", "unavailable", false, reason)],
    };
  }
  // 与终端里的 claude 一致：读取用户级 ~/.claude 与工作区 .claude 下的扩展，
  // 工作区决定项目级 Skills / Agents / MCP，因此三个分类都需要工作区。
  return {
    ...base,
    availability: "available",
    categories: [
      category("skills", "Skills", "read", true),
      category("agents", "Agents", "read", true),
      category("mcp", "MCP", "read", true),
    ],
  };
}

function deepSeekHarnessSource(
  provider: Extract<StoredProviderConfig, { type: "deepseek-harness" }>,
): GatewayExtensionSource {
  if (!provider.enabled) {
    return unavailableProviderSource(
      provider,
      "deepseek-harness",
      "Provider 已停用。",
    );
  }
  if (!provider.baseUrl?.trim()) {
    return unavailableProviderSource(
      provider,
      "deepseek-harness",
      "本地 DeepSeek Harness 暂不支持读取扩展目录。",
    );
  }
  return {
    sourceId: `deepseek-harness:${provider.id}`,
    providerId: provider.id,
    providerType: provider.type,
    runtimeType: "deepseek-harness",
    displayName: provider.displayName,
    enabled: true,
    availability: "available",
    categories: [
      category("plugins", "插件", "read"),
      category("agent-presets", "Agent 模式", "read"),
      category(
        "skills",
        "Skills",
        "context-required",
        true,
        "需要这个 Provider 和工作区中已有的 DeepSeek Harness 会话。",
      ),
    ],
  };
}

function piAgentSource(
  provider: Extract<StoredProviderConfig, { type: "pi-agent" }>,
  installed: boolean,
): GatewayExtensionSource {
  const available = provider.enabled && installed;
  const reason = !provider.enabled
    ? "Provider 已停用。"
    : installed
      ? undefined
      : "PI Agent 运行时尚未安装，首次使用 PI Agent 后可读取扩展。";
  const mode: ExtensionCategoryMode = available ? "read" : "unavailable";
  return {
    sourceId: `pi-agent:${provider.id}`,
    providerId: provider.id,
    providerType: provider.type,
    runtimeType: "pi-agent",
    displayName: provider.displayName,
    enabled: provider.enabled,
    availability: available
      ? "available"
      : provider.enabled
        ? "unavailable"
        : "disabled",
    ...(reason ? { statusMessage: reason } : {}),
    categories: [
      category("extensions", "Extensions", mode, true, reason),
      category("skills", "Skills", mode, true, reason),
      category("prompts", "提示词", mode, true, reason),
    ],
  };
}

function unavailableProviderSource(
  provider: Extract<StoredProviderConfig, { type: "deepseek-harness" }>,
  runtimeType: "deepseek-harness",
  reason: string,
): GatewayExtensionSource {
  return {
    sourceId: `${runtimeType}:${provider.id}`,
    providerId: provider.id,
    providerType: provider.type,
    runtimeType,
    displayName: provider.displayName,
    enabled: provider.enabled,
    availability: provider.enabled ? "unavailable" : "disabled",
    statusMessage: reason,
    categories: [category("status", "扩展状态", "unavailable", false, reason)],
  };
}

function runtimeStatusList(
  source: GatewayExtensionSource,
  categoryValue: GatewayExtensionCategory,
): GatewayExtensionCategoryList<GatewayRuntimeExtensionItem> {
  const message = categoryValue.reason ?? source.statusMessage ?? "当前扩展不可用。";
  return {
    sourceId: source.sourceId,
    category: categoryValue.id,
    mode: categoryValue.mode,
    items: [{
      kind: "runtime-status",
      id: `${source.sourceId}:status`,
      name: source.displayName,
      displayName: source.displayName,
      description: message,
      scope: "gateway",
      enabled: source.enabled,
      status: source.availability,
    }],
    truncated: false,
    errors: [],
    statusMessage: message,
  };
}

function extensionList<T>(
  sourceId: string,
  category: ExtensionCategoryId,
  mode: ExtensionCategoryMode,
  value: GatewayExtensionList<T>,
): GatewayExtensionCategoryList<T> {
  return {
    sourceId,
    category,
    mode,
    ...value,
  };
}

function findRecentHarnessSessionId(
  sessions: RemoteSession[],
  providerConfigId: string,
  workspacePath: string,
): string | undefined {
  let selectedSessionId: string | undefined;
  let selectedTimestamp = Number.NEGATIVE_INFINITY;
  for (const session of sessions) {
    const providerSessionId = session.providerSessionId?.trim();
    if (
      session.providerConfigId !== providerConfigId
      || session.workspacePath.trim() !== workspacePath
      || !providerSessionId
    ) {
      continue;
    }
    const updatedAt = timestamp(session.lastUpdatedAt);
    if (!selectedSessionId || updatedAt > selectedTimestamp) {
      selectedSessionId = providerSessionId;
      selectedTimestamp = updatedAt;
    }
  }
  return selectedSessionId;
}

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function boundedErrorMessage(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message.trim() : "";
  return message ? message.slice(0, 500) : fallback;
}

function cloneCategoryList<T>(
  value: GatewayExtensionCategoryList<T>,
): GatewayExtensionCategoryList<T> {
  return structuredClone(value);
}

function requireWorkspace(cwd: string): void {
  if (!cwd) {
    throw new ExtensionCenterValidationError("需要提供允许访问的工作区目录");
  }
}
