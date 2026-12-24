import { createHash } from "node:crypto";
import { CodexAppServerRequestError } from "./codex-app-server-client.js";
import type {
  CodexAppServerClient,
  CodexAccountReadResponse,
  CodexMcpServerStatus,
  CodexAppInfo,
  CodexHookMetadata,
  CodexInstalledAppInfo,
  CodexPluginLocator,
  CodexPluginInstallResult,
  CodexPluginSummary,
  CodexSkillMetadata,
  CodexSkillReference,
} from "./codex-app-server-client.js";

const SKILL_CACHE_TTL_MS = 10_000;
const EXTENSION_CACHE_TTL_MS = 15_000;
const MAX_SKILLS = 500;
const MAX_PLUGINS = 200;
const QUERY_TIMEOUT_MS = 10_000;
const MUTATION_TIMEOUT_MS = 120_000;

interface CodexExtensionClient {
  onNotification(listener: (message: { method: string; params?: Record<string, unknown> }) => void): () => void;
  listSkills(cwd: string, forceReload?: boolean): ReturnType<CodexAppServerClient["listSkills"]>;
  writeSkillConfig(path: string, enabled: boolean): Promise<void>;
  listPlugins(
    cwds?: string[],
    forceRefetch?: boolean,
  ): ReturnType<CodexAppServerClient["listPlugins"]>;
  readPlugin(locator: CodexPluginLocator): ReturnType<CodexAppServerClient["readPlugin"]>;
  installPlugin(locator: CodexPluginLocator): Promise<CodexPluginInstallResult>;
  uninstallPlugin(pluginId: string): Promise<void>;
  listMcpServerStatuses(maxServers?: number): Promise<CodexMcpServerStatus[]>;
  listApps(maxApps?: number, forceRefetch?: boolean): Promise<CodexAppInfo[]>;
  listInstalledApps(forceRefresh?: boolean): Promise<CodexInstalledAppInfo[]>;
  listHooks(cwd: string): ReturnType<CodexAppServerClient["listHooks"]>;
  refreshMcpServers(): Promise<void>;
  startMcpOauth(name: string): Promise<string>;
  readAccount(): ReturnType<CodexAppServerClient["readAccount"]>;
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

interface InternalSkillList {
  items: Array<{ public: GatewayCodexSkill; raw: CodexSkillMetadata }>;
  errors: Array<{ message: string }>;
  truncated: boolean;
}

interface InternalPlugin {
  public: GatewayCodexPlugin;
  locator: CodexPluginLocator;
  installedPluginId: string;
}

export interface GatewayExtensionList<T> {
  items: T[];
  truncated: boolean;
  errors: Array<{ message: string }>;
  supported?: boolean;
  accountType?: string;
  emptyReason?: "account_has_no_apps" | "no_apps" | "unsupported";
}

export interface GatewayCodexSkill {
  id: string;
  name: string;
  displayName: string;
  description: string;
  shortDescription?: string;
  enabled: boolean;
  scope: string;
  brandColor?: string;
  defaultPrompt?: string;
  managedBy?: "gateway" | "provider-native" | "workspace";
  gatewaySkillId?: string;
  dependencies: Array<{
    type: string;
    value: string;
    description?: string;
  }>;
}

export interface GatewayCodexPlugin {
  id: string;
  name: string;
  displayName: string;
  description?: string;
  marketplaceName: string;
  installed: boolean;
  enabled: boolean;
  installPolicy: string;
  availability?: string;
  version?: string;
  localVersion?: string;
  logoUrl?: string;
  logoUrlDark?: string;
  brandColor?: string;
  capabilities: string[];
  keywords: string[];
  sourceType: "local" | "git" | "npm" | "remote" | "unknown";
}

export interface GatewayCodexPluginDetail extends GatewayCodexPlugin {
  longDescription?: string;
  skills: Array<{
    name: string;
    description: string;
    enabled: boolean;
  }>;
  mcpServers: string[];
  apps: Array<{ id: string; name: string; description?: string }>;
  hooks: Array<{ event: string; command?: string }>;
  defaultPrompts: string[];
}

export interface GatewayCodexMcpServer {
  name: string;
  title?: string;
  description?: string;
  version?: string;
  authStatus: string;
  toolCount: number;
  resourceCount: number;
}

export interface GatewayCodexHook {
  id: string;
  name: string;
  eventName: string;
  handlerType: string;
  enabled: boolean;
  managed: boolean;
  source: string;
  trustStatus: string;
  timeoutSec: number;
  pluginId?: string;
  matcher?: string;
  statusMessage?: string;
}

export interface GatewayCodexApp {
  id: string;
  name: string;
  description?: string;
  installUrl?: string;
  isAccessible: boolean;
  isEnabled: boolean;
  runtimeEnabled: boolean;
  callable: boolean;
  runtimeName?: string;
  logoUrl?: string;
  logoUrlDark?: string;
  pluginDisplayNames: string[];
}

export interface GatewayPluginInstallResult {
  authPolicy: "ON_INSTALL" | "ON_USE";
  appsNeedingAuth: Array<{
    id: string;
    name: string;
    description?: string;
    installUrl?: string;
  }>;
}

export class CodexExtensionValidationError extends Error {}
export class CodexExtensionBusyError extends Error {}

function stableId(...parts: string[]): string {
  return createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 24);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function detectGatewayManagedSkillFromPath(rawPath: string): string | undefined {
  const normalized = rawPath.replace(/\\/g, "/");
  const segments = normalized.split("/");
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i]!;
    if (seg.startsWith("rcodex-skill--")) {
      const id = seg.slice("rcodex-skill--".length).trim();
      if (id) return id;
    }
  }
  return undefined;
}

function mapSkill(raw: CodexSkillMetadata): GatewayCodexSkill {
  const gatewaySkillId = typeof raw.path === "string"
    ? detectGatewayManagedSkillFromPath(raw.path)
    : undefined;
  const managedBy: GatewayCodexSkill["managedBy"] = gatewaySkillId
    ? "gateway"
    : raw.scope === "repo"
      ? "workspace"
      : "provider-native";
  return {
    id: stableId(raw.scope, raw.name, raw.path),
    name: raw.name,
    displayName: raw.interface?.displayName?.trim() || raw.name,
    description: raw.description,
    shortDescription:
      raw.interface?.shortDescription?.trim() || raw.shortDescription?.trim() || undefined,
    enabled: raw.enabled,
    scope: raw.scope,
    brandColor: optionalString(raw.interface?.brandColor),
    defaultPrompt: optionalString(raw.interface?.defaultPrompt),
    managedBy,
    ...(gatewaySkillId ? { gatewaySkillId } : {}),
    dependencies: (raw.dependencies?.tools ?? []).map((dependency) => ({
      type: dependency.type,
      value: dependency.value,
      description: optionalString(dependency.description),
    })),
  };
}

function mapPlugin(
  raw: CodexPluginSummary,
  marketplaceName: string,
): GatewayCodexPlugin {
  const pluginInterface = recordValue(raw.interface);
  return {
    id: raw.id,
    name: raw.name,
    displayName: optionalString(pluginInterface.displayName) ?? raw.name,
    description: optionalString(pluginInterface.shortDescription),
    marketplaceName,
    installed: raw.installed,
    enabled: raw.enabled,
    installPolicy: raw.installPolicy,
    availability: optionalString(raw.availability),
    version: optionalString(raw.version),
    localVersion: optionalString(raw.localVersion),
    logoUrl: optionalString(pluginInterface.logoUrl),
    logoUrlDark: optionalString(pluginInterface.logoUrlDark),
    brandColor: optionalString(pluginInterface.brandColor),
    capabilities: Array.isArray(pluginInterface.capabilities)
      ? pluginInterface.capabilities.filter((item): item is string => typeof item === "string")
      : [],
    keywords: raw.keywords ?? [],
    sourceType: safePluginSourceType(raw.source),
  };
}

function safePluginSourceType(
  source: Record<string, unknown> | undefined,
): GatewayCodexPlugin["sourceType"] {
  const type = optionalString(source?.type);
  return type === "local" || type === "git" || type === "npm" || type === "remote"
    ? type
    : "unknown";
}

export class CodexExtensionService {
  private readonly skillCache = new Map<string, CacheEntry<InternalSkillList>>();
  private readonly pluginCache = new Map<string, CacheEntry<InternalPlugin[]>>();
  private mcpCache?: CacheEntry<GatewayCodexMcpServer[]>;
  private appCache?: CacheEntry<GatewayExtensionList<GatewayCodexApp>>;
  private readonly hookCache = new Map<
    string,
    CacheEntry<GatewayExtensionList<GatewayCodexHook>>
  >();
  private readonly oauthRequests = new Set<string>();
  private mutationRunning = false;
  private readonly unsubscribeNotification: () => void;
  private readonly now: () => number;
  private readonly oauthCompletionTimeoutMs: number;

  constructor(
    private readonly client: CodexExtensionClient,
    options: { now?: () => number; oauthCompletionTimeoutMs?: number } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.oauthCompletionTimeoutMs = options.oauthCompletionTimeoutMs ?? 15_000;
    this.unsubscribeNotification = client.onNotification((message) => {
      if (message.method === "skills/changed") {
        this.skillCache.clear();
      }
      if (message.method === "mcpServer/startupStatus/updated"
        || message.method === "mcpServer/oauthLogin/completed") {
        this.mcpCache = undefined;
      }
      if (message.method === "app/list/updated") {
        this.appCache = undefined;
      }
    });
  }

  dispose(): void {
    this.unsubscribeNotification();
  }

  invalidateMcpServerCache(): void {
    this.mcpCache = undefined;
  }

  async listSkills(
    cwd: string,
    forceReload = false,
  ): Promise<GatewayExtensionList<GatewayCodexSkill>> {
    const normalizedCwd = this.requireValue(cwd, "工作目录不能为空");
    const internal = await this.loadSkills(normalizedCwd, forceReload);
    return {
      items: internal.items.map((item) => item.public),
      errors: internal.errors,
      truncated: internal.truncated,
    };
  }

  async setSkillEnabled(
    skillId: string,
    cwd: string,
    enabled: boolean,
  ): Promise<GatewayCodexSkill> {
    const normalizedCwd = this.requireValue(cwd, "工作目录不能为空");
    const internal = await this.loadSkills(normalizedCwd);
    const skill = internal.items.find((item) => item.public.id === skillId);
    if (!skill) {
      throw new CodexExtensionValidationError("Skill 不存在或已失效，请刷新后重试");
    }
    if (skill.public.managedBy === "gateway") {
      throw new CodexExtensionValidationError(
        "该 Skill 由 Gateway 技能中心统一托管，请在技能中心开关或调整绑定范围",
      );
    }

    await withTimeout(
      this.client.writeSkillConfig(skill.raw.path, enabled),
      QUERY_TIMEOUT_MS,
      "Skill 配置请求超时",
    );
    this.skillCache.clear();
    const refreshed = await this.loadSkills(normalizedCwd, true);
    const updated = refreshed.items.find((item) => item.public.name === skill.raw.name);
    if (!updated) {
      throw new CodexExtensionValidationError("Skill 配置已更新，但刷新后未找到该 Skill");
    }
    return updated.public;
  }

  async resolveEnabledSkill(cwd: string, name: string): Promise<CodexSkillReference> {
    const normalizedName = this.requireValue(name, "Skill 名称不能为空");
    const internal = await this.loadSkills(this.requireValue(cwd, "工作目录不能为空"));
    const skill = internal.items.find((item) => item.raw.name === normalizedName);
    if (!skill || !skill.raw.enabled) {
      throw new CodexExtensionValidationError("Skill 不存在、未启用或已失效，请重新选择");
    }
    return { name: skill.raw.name, path: skill.raw.path };
  }

  async listPlugins(
    cwds?: string[],
    forceRefetch = false,
  ): Promise<GatewayExtensionList<GatewayCodexPlugin>> {
    const internal = await this.loadPlugins(cwds, forceRefetch);
    return {
      items: internal.slice(0, MAX_PLUGINS).map((item) => item.public),
      truncated: internal.length > MAX_PLUGINS,
      errors: [],
    };
  }

  async readPlugin(pluginId: string, cwds?: string[]): Promise<GatewayCodexPluginDetail> {
    const plugin = await this.findPlugin(pluginId, cwds);
    const response = await withTimeout(
      this.client.readPlugin(plugin.locator),
      QUERY_TIMEOUT_MS,
      "插件详情请求超时",
    );
    const detail = recordValue(response.plugin);
    const summary = recordValue(detail.summary);
    const pluginInterface = recordValue(summary.interface);
    const skills = Array.isArray(detail.skills) ? detail.skills.map(recordValue) : [];
    const apps = Array.isArray(detail.apps) ? detail.apps.map(recordValue) : [];
    const hooks = Array.isArray(detail.hooks) ? detail.hooks.map(recordValue) : [];

    return {
      ...plugin.public,
      longDescription:
        optionalString(detail.description) ?? optionalString(pluginInterface.longDescription),
      skills: skills.map((skill) => ({
        name: optionalString(skill.name) ?? "",
        description: optionalString(skill.description) ?? "",
        enabled: skill.enabled === true,
      })),
      mcpServers: Array.isArray(detail.mcpServers)
        ? detail.mcpServers.filter((item): item is string => typeof item === "string")
        : [],
      apps: apps.map((app) => ({
        id: optionalString(app.id) ?? "",
        name: optionalString(app.name) ?? "",
        description: optionalString(app.description),
      })),
      hooks: hooks.map((hook) => ({
        event: optionalString(hook.event) ?? optionalString(hook.name) ?? "",
        command: optionalString(hook.command),
      })),
      defaultPrompts: Array.isArray(pluginInterface.defaultPrompt)
        ? pluginInterface.defaultPrompt.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
    };
  }

  async installPlugin(
    pluginId: string,
    cwds?: string[],
  ): Promise<GatewayPluginInstallResult> {
    let result: GatewayPluginInstallResult | undefined;
    await this.withMutation(async () => {
      const plugin = await this.findPlugin(pluginId, cwds);
      if (plugin.public.installed) {
        throw new CodexExtensionValidationError("插件已经安装");
      }
      const installed = await this.client.installPlugin(plugin.locator);
      result = {
        authPolicy: installed.authPolicy,
        appsNeedingAuth: installed.appsNeedingAuth.map((app) => ({
          id: app.id,
          name: app.name,
          description: optionalString(app.description),
          installUrl: this.safeOptionalUrl(app.installUrl),
        })),
      };
      this.invalidateAll();
    });
    return result ?? { authPolicy: "ON_USE", appsNeedingAuth: [] };
  }

  async uninstallPlugin(
    pluginId: string,
    confirmation: string,
    cwds?: string[],
  ): Promise<void> {
    await this.withMutation(async () => {
      const plugin = await this.findPlugin(pluginId, cwds);
      if (!plugin.public.installed) {
        throw new CodexExtensionValidationError("插件尚未安装");
      }
      if (confirmation.trim() !== plugin.public.name) {
        throw new CodexExtensionValidationError("插件名称确认不匹配");
      }
      await this.client.uninstallPlugin(plugin.installedPluginId);
      this.invalidateAll();
    });
  }

  async listMcpServers(): Promise<GatewayExtensionList<GatewayCodexMcpServer>> {
    if (this.mcpCache && this.mcpCache.expiresAt > this.now()) {
      return { items: this.mcpCache.value, truncated: false, errors: [] };
    }
    const raw = await withTimeout(
      this.client.listMcpServerStatuses(500),
      QUERY_TIMEOUT_MS,
      "MCP 状态请求超时",
    );
    const items = raw.map((status) => {
      const serverInfo = recordValue(status.serverInfo);
      return {
        name: status.name,
        title: optionalString(serverInfo.title),
        description: optionalString(serverInfo.description),
        version: optionalString(serverInfo.version),
        authStatus: status.authStatus,
        toolCount: Object.keys(status.tools ?? {}).length,
        resourceCount: (status.resources?.length ?? 0) +
          (status.resourceTemplates?.length ?? 0),
      };
    });
    this.mcpCache = { expiresAt: this.now() + EXTENSION_CACHE_TTL_MS, value: items };
    return { items, truncated: false, errors: [] };
  }

  async refreshMcpServers(): Promise<GatewayExtensionList<GatewayCodexMcpServer>> {
    await withTimeout(
      this.client.refreshMcpServers(),
      QUERY_TIMEOUT_MS,
      "MCP 刷新请求超时",
    );
    this.mcpCache = undefined;
    return await this.listMcpServers();
  }

  async listHooks(
    cwd: string,
    forceReload = false,
  ): Promise<GatewayExtensionList<GatewayCodexHook>> {
    const normalizedCwd = this.requireValue(cwd, "工作目录不能为空");
    const cached = this.hookCache.get(normalizedCwd);
    if (!forceReload && cached && cached.expiresAt > this.now()) {
      return cached.value;
    }
    const response = await withTimeout(
      this.client.listHooks(normalizedCwd),
      QUERY_TIMEOUT_MS,
      "Hooks 列表请求超时",
    );
    const entry = response.data.find((item) => item.cwd === normalizedCwd)
      ?? response.data[0];
    const hooks = [...(entry?.hooks ?? [])]
      .sort((left, right) => left.displayOrder - right.displayOrder)
      .slice(0, MAX_SKILLS)
      .map(mapHook);
    const value: GatewayExtensionList<GatewayCodexHook> = {
      items: hooks,
      truncated: (entry?.hooks.length ?? 0) > MAX_SKILLS,
      errors: [
        ...(entry?.errors ?? []).map((error) => ({ message: error.message })),
        ...(entry?.warnings ?? []).map((message) => ({ message })),
      ],
    };
    this.hookCache.set(normalizedCwd, {
      expiresAt: this.now() + EXTENSION_CACHE_TTL_MS,
      value,
    });
    return value;
  }

  async listApps(forceRefetch = false): Promise<GatewayExtensionList<GatewayCodexApp>> {
    if (!forceRefetch && this.appCache && this.appCache.expiresAt > this.now()) {
      return this.appCache.value;
    }
    const accountPromise = withTimeout(
      this.client.readAccount(),
      QUERY_TIMEOUT_MS,
      "Codex 账号状态请求超时",
    ).catch((): CodexAccountReadResponse => ({}));
    let raw: CodexAppInfo[];
    let installed: CodexInstalledAppInfo[];
    try {
      [raw, installed] = await withTimeout(
        Promise.all([
          this.client.listApps(201, forceRefetch),
          this.client.listInstalledApps(forceRefetch),
        ]),
        QUERY_TIMEOUT_MS,
        "App 列表请求超时",
      );
    } catch (error) {
      if (!isUnsupportedExtensionMethod(error)) throw error;
      const account = await accountPromise;
      const value: GatewayExtensionList<GatewayCodexApp> = {
        items: [],
        truncated: false,
        errors: [],
        supported: false,
        accountType: optionalString(account.account?.type),
        emptyReason: "unsupported",
      };
      this.appCache = {
        expiresAt: this.now() + EXTENSION_CACHE_TTL_MS,
        value,
      };
      return value;
    }
    const account = await accountPromise;
    const installedById = new Map(installed.map((app) => [app.id, app]));
    const items = raw.map((app) => ({
      ...(() => {
        const runtime = installedById.get(app.id);
        return {
          runtimeEnabled: runtime?.enabled ?? false,
          callable: runtime?.callable ?? false,
          runtimeName: optionalString(runtime?.runtimeName),
        };
      })(),
      id: app.id,
      name: app.name,
      description: optionalString(app.description),
      installUrl: this.safeOptionalUrl(app.installUrl),
      isAccessible: app.isAccessible,
      isEnabled: app.isEnabled,
      logoUrl: this.safeOptionalUrl(app.logoUrl),
      logoUrlDark: this.safeOptionalUrl(app.logoUrlDark),
      pluginDisplayNames: app.pluginDisplayNames ?? [],
    }));
    const accountType = optionalString(account.account?.type);
    const value: GatewayExtensionList<GatewayCodexApp> = {
      items: items.slice(0, 200),
      truncated: items.length > 200,
      errors: [],
      supported: true,
      accountType,
      emptyReason: items.length === 0
        ? accountType === "apiKey"
          ? "account_has_no_apps"
          : "no_apps"
        : undefined,
    };
    this.appCache = { expiresAt: this.now() + EXTENSION_CACHE_TTL_MS, value };
    return value;
  }

  async completeMcpOauthCallback(name: string, forward: () => Promise<void>): Promise<void> {
    // 先订阅再转发，避免回调 HTTP 结束前已收到凭据交换结果；Provider 由绑定客户端隔离。
    let unsubscribe = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const completion = new Promise<"success" | "failed" | "timeout">((resolve) => {
      unsubscribe = this.client.onNotification((message) => {
        if (message.method !== "mcpServer/oauthLogin/completed" || message.params?.name !== name) return;
        resolve(message.params.success === true ? "success" : "failed");
      });
      timer = setTimeout(() => resolve("timeout"), this.oauthCompletionTimeoutMs);
    });
    try {
      await forward();
      const result = await completion;
      if (result === "timeout") throw new CodexExtensionValidationError("MCP 授权结果确认超时，请刷新状态后重试");
      if (result !== "success") throw new CodexExtensionValidationError("MCP 授权未完成，请重新发起授权");
      this.invalidateMcpServerCache();
    } finally {
      if (timer) clearTimeout(timer);
      unsubscribe();
    }
  }

  async startMcpOauth(name: string): Promise<string> {
    const normalizedName = this.requireValue(name, "MCP Server 名称不能为空");
    const servers = await this.listMcpServers();
    if (!servers.items.some((server) => server.name === normalizedName)) {
      throw new CodexExtensionValidationError("MCP Server 不存在或已失效，请刷新后重试");
    }
    if (this.oauthRequests.has(normalizedName)) {
      throw new CodexExtensionBusyError("该 MCP Server 的授权请求正在进行");
    }
    this.oauthRequests.add(normalizedName);
    try {
      const url = await withTimeout(
        this.client.startMcpOauth(normalizedName),
        QUERY_TIMEOUT_MS,
        "MCP 授权请求超时",
      );
      return this.requireSafeUrl(url);
    } finally {
      this.oauthRequests.delete(normalizedName);
    }
  }

  private async loadSkills(cwd: string, forceReload = false): Promise<InternalSkillList> {
    const cached = this.skillCache.get(cwd);
    if (!forceReload && cached && cached.expiresAt > this.now()) {
      return cached.value;
    }
    const response = await withTimeout(
      this.client.listSkills(cwd, forceReload),
      QUERY_TIMEOUT_MS,
      "Skill 列表请求超时",
    );
    const entry = response.data.find((item) => item.cwd === cwd) ?? response.data[0];
    const rawSkills = entry?.skills ?? [];
    const value: InternalSkillList = {
      items: rawSkills.slice(0, MAX_SKILLS).map((raw) => ({ public: mapSkill(raw), raw })),
      errors: (entry?.errors ?? []).map((error) => ({ message: error.message })),
      truncated: rawSkills.length > MAX_SKILLS,
    };
    this.skillCache.set(cwd, {
      expiresAt: this.now() + SKILL_CACHE_TTL_MS,
      value,
    });
    return value;
  }

  private async loadPlugins(
    cwds?: string[],
    forceRefetch = false,
  ): Promise<InternalPlugin[]> {
    const cacheKey = [...(cwds ?? [])].sort().join("\0");
    const cached = this.pluginCache.get(cacheKey);
    if (!forceRefetch && cached && cached.expiresAt > this.now()) {
      return cached.value;
    }
    const response = await withTimeout(
      this.client.listPlugins(cwds, forceRefetch),
      QUERY_TIMEOUT_MS,
      "插件列表请求超时",
    );
    const items = response.marketplaces.flatMap((marketplace) =>
      marketplace.plugins.map((raw) => ({
        public: mapPlugin(raw, marketplace.interface?.displayName ?? marketplace.name),
        locator: {
          pluginName: raw.name,
          ...(marketplace.path
            ? { marketplacePath: marketplace.path }
            : { remoteMarketplaceName: marketplace.name }),
        },
        installedPluginId: raw.id,
      })),
    );
    this.pluginCache.set(cacheKey, {
      expiresAt: this.now() + EXTENSION_CACHE_TTL_MS,
      value: items,
    });
    return items;
  }

  private async findPlugin(pluginId: string, cwds?: string[]): Promise<InternalPlugin> {
    const normalizedId = this.requireValue(pluginId, "插件标识不能为空");
    const plugin = (await this.loadPlugins(cwds)).find(
      (item) => item.public.id === normalizedId,
    );
    if (!plugin) {
      throw new CodexExtensionValidationError("插件不存在或已失效，请刷新后重试");
    }
    return plugin;
  }

  private async withMutation(action: () => Promise<void>): Promise<void> {
    if (this.mutationRunning) {
      throw new CodexExtensionBusyError("另一个扩展变更正在进行，请稍后重试");
    }
    this.mutationRunning = true;
    const operation = action();
    void operation.then(
      () => {
        this.mutationRunning = false;
      },
      () => {
        this.mutationRunning = false;
      },
    );
    try {
      await withTimeout(
        operation,
        MUTATION_TIMEOUT_MS,
        "扩展变更请求超时，正在重新确认实际状态",
      );
    } catch (error) {
      if (error instanceof Error && error.message.includes("请求超时")) {
        this.invalidateAll();
      }
      throw error;
    }
    if (this.mutationRunning) {
      this.mutationRunning = false;
    }
  }

  private invalidateAll(): void {
    this.skillCache.clear();
    this.pluginCache.clear();
    this.mcpCache = undefined;
    this.appCache = undefined;
    this.hookCache.clear();
  }

  private requireValue(value: string, message: string): string {
    const normalized = value.trim();
    if (!normalized) {
      throw new CodexExtensionValidationError(message);
    }
    return normalized;
  }

  private requireSafeUrl(value: string): string {
    const normalized = this.requireValue(value, "Codex 未返回授权地址");
    let parsed: URL;
    try {
      parsed = new URL(normalized);
    } catch {
      throw new CodexExtensionValidationError("Codex 返回了无效的授权地址");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new CodexExtensionValidationError("授权地址只允许 HTTP 或 HTTPS");
    }
    return parsed.toString();
  }

  private safeOptionalUrl(value: unknown): string | undefined {
    const text = optionalString(value);
    if (!text) return undefined;
    try {
      return this.requireSafeUrl(text);
    } catch {
      return undefined;
    }
  }
}

function isUnsupportedExtensionMethod(error: unknown): boolean {
  if (error instanceof CodexAppServerRequestError && error.code === -32601) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /method not found|unknown method|not supported/i.test(message);
}

function mapHook(raw: CodexHookMetadata): GatewayCodexHook {
  return {
    id: stableId(raw.source, raw.key, raw.eventName),
    name: raw.key,
    eventName: raw.eventName,
    handlerType: raw.handlerType,
    enabled: raw.enabled,
    managed: raw.isManaged,
    source: raw.source,
    trustStatus: raw.trustStatus,
    timeoutSec: raw.timeoutSec,
    pluginId: optionalString(raw.pluginId),
    matcher: optionalString(raw.matcher),
    statusMessage: optionalString(raw.statusMessage),
  };
}
