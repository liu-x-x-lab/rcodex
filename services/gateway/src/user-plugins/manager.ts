import {materialize} from "../market/local-files.js"
import type { McpServer as AcpMcpServer } from "@agentclientprotocol/sdk";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, type Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { invalidateTaskBotSkillsCache } from "../taskbot-skills.js";
import { resolveUserHomeDirectory } from "../user-paths.js";
import {
  UserPluginAuditStore,
  type PluginAuditAction,
  type PluginAuditLogEntry,
} from "./audit-log.js";
import {
  computeDirectoryIntegritySha256,
  installPluginFromGit,
  probeGitPluginRemoteUpdate,
  scaffoldLocalPlugin,
  type GitCloneExecutor,
  type GitLsRemoteExecutor,
  type ScaffoldPluginOptions,
} from "./git-installer.js";
import {
  UserPluginHookRunner,
  interpolateSettingsTemplate,
  type HookDispatchTarget,
  type UserPluginHookLogEntry,
} from "./hook-runner.js";
import {
  PLUGIN_PLACEMENT_IDS,
  USER_PLUGIN_ID_RE,
  USER_PLUGIN_MAX_COUNT,
  USER_PLUGIN_WIDGET_ASSET_MAX_BYTES,
  computePermissionFingerprint,
  extractExternalViewerOrigins,
  isChannelPluginDirectory,
  loadPluginManifestFromDir,
  resolveContainedPath,
  resolveEffectiveFileViewer,
  type ManifestLoadResult,
  type PluginCapabilityId,
  type PluginDisplayMode,
  type PluginExecutionProfile,
  type PluginOpenMode,
  type PluginPlacementId,
  type PluginPlacementWithHidden,
  type PluginTrustTier,
  type PluginUiOverride,
  type UserPluginCommandDef,
  type UserPluginEventName,
  type UserPluginFileViewerView,
  type UserPluginManifest,
  type UserPluginMcpServerDef,
  type UserPluginMessageActionDef,
  type UserPluginPanelDef,
  type UserPluginRecommendedSkillDef,
  type UserPluginSettingField,
  type UserPluginWidgetView,
} from "./manifest.js";
import {
  OFFICIAL_MARKETPLACE_ID,
  UserPluginMarketplaceService,
  type MarketplacePluginEntry,
  type MarketplaceServiceOptions,
  type MarketplaceSourceView,
} from "./marketplace.js";
import type { NetworkGuardDnsLookup } from "./network-guard.js";
import { UserPluginSecretStore } from "./secret-store.js";
import { SandboxBundleService, type BuiltViewerBundle } from "./viewer-bundle.js";

const HOSTED_SKILL_PREFIX = "rcodex-plugin--";
const REGISTRY_FILENAME = "registry.json";
const SNAPSHOTS_DIRNAME = ".snapshots";
const UPDATE_CHECK_CONCURRENCY = 4;

function resolveGatewayVersionFallback(): string {
  try {
    const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../package.json");
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: unknown };
    if (typeof parsed.version === "string" && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // 忽略，回退默认值
  }
  return "2.0.7";
}

export class UserPluginActionError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "UserPluginActionError";
  }
}

const PLUGIN_ASSET_CONTENT_TYPES: Record<string, string> = {
  ".gif": "image/gif",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

function normalizePluginAssetRelativePath(raw: string): string {
  if (!raw || raw.length > 512 || raw.includes("\0") || raw.includes("\\")) {
    throw new UserPluginActionError(400, "user_plugin_asset_path_invalid", "插件资源路径非法");
  }
  const normalized = raw.startsWith("./") ? raw.slice(2) : raw;
  if (!normalized || path.isAbsolute(normalized) || /^[A-Za-z]:[\\/]/.test(normalized)) {
    throw new UserPluginActionError(400, "user_plugin_asset_path_invalid", "插件资源路径必须为相对路径");
  }
  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new UserPluginActionError(400, "user_plugin_asset_path_invalid", "插件资源路径包含非法目录段");
  }
  return normalized;
}

function buildPluginWidgetAssetUrl(pluginId: string, asset: string): string {
  const encodedAsset = asset.split("/").map(encodeURIComponent).join("/");
  return `/user-plugins/${encodeURIComponent(pluginId)}/assets/${encodedAsset}`;
}

export interface PersistedRollbackSnapshot {
  dirName: string;
  version: string;
  sourceCommitSha?: string;
  integritySha256?: string;
  capturedAt: string;
}

export interface PersistedMigratedCapabilities {
  skills?: boolean;
  mcpServers?: boolean;
  migratedAt?: string;
}

export interface PersistedPluginUpdateCheck {
  checkedAt: string;
  hasUpdate: boolean;
  latestVersion?: string;
  latestCommitSha?: string;
  updateKind?: "version" | "commit";
  error?: string;
}

export interface PluginUpdateCheckItem {
  pluginId: string;
  status: "update_available" | "up_to_date" | "skipped" | "error";
  hasUpdate: boolean;
  currentVersion: string;
  currentCommitSha?: string;
  latestVersion?: string;
  latestCommitSha?: string;
  updateKind?: "version" | "commit";
  checkedAt: string;
  error?: string;
}

export interface PluginBatchUpdateCheckResult {
  checkedAt: string;
  summary: {
    total: number;
    checked: number;
    updatable: number;
    upToDate: number;
    skipped: number;
    failed: number;
  };
  results: PluginUpdateCheckItem[];
  plugins: UserPluginView[];
}

export interface PersistedUserPluginEntry {
  id: string;
  source: "local" | "git";
  schemaVersion?: 1 | 2;
  trustTier?: PluginTrustTier;
  marketplaceId?: string;
  repoUrl?: string;
  gitRef?: string;
  sourceCommitSha?: string;
  integritySha256?: string;
  previousSnapshot?: PersistedRollbackSnapshot;
  migratedCapabilities?: PersistedMigratedCapabilities;
  updateCheck?: PersistedPluginUpdateCheck;
  enabled: boolean;
  settings: Record<string, string | boolean>;
  uiOverrides?: Record<string, PluginUiOverride>;
  approvedPermissionFingerprint?: string;
  consecutiveFailures: number;
  circuitOpen: boolean;
  installedAt: string;
  updatedAt: string;
}

interface PersistedRegistryFile {
  version: 1;
  dismissedBundledIds?: string[];
  plugins: Record<string, PersistedUserPluginEntry>;
}

export interface UserPluginView {
  id: string;
  name: string;
  version: string;
  description: string;
  schemaVersion: 1 | 2;
  trustTier: PluginTrustTier;
  marketplaceId?: string;
  profile: PluginExecutionProfile;
  engines?: { gateway: string };
  source: "local" | "git";
  repoUrl?: string;
  gitRef?: string;
  sourceCommitSha?: string;
  integritySha256?: string;
  hasRollbackSnapshot: boolean;
  rollbackSnapshot?: {
    version: string;
    sourceCommitSha?: string;
    capturedAt: string;
  };
  hasUpdate?: boolean;
  latestVersion?: string;
  latestCommitSha?: string;
  updateKind?: "version" | "commit";
  lastUpdateCheckedAt?: string;
  updateCheckError?: string;
  migratedCapabilities?: PersistedMigratedCapabilities;
  shadowedBySkillCenter?: string[];
  pluginDir: string;
  enabled: boolean;
  status: "ok" | "invalid_manifest";
  manifestError?: string;
  capabilities: {
    skills: string[];
    mcpServers: string[];
    hooks: Array<{ id: string; events: UserPluginEventName[]; mode: "webhook" | "script" }>;
    fileViewers: UserPluginFileViewerView[];
    declaredCapabilities: PluginCapabilityId[];
    networkEgressAllowlist: string[];
    recommendedSkills: UserPluginRecommendedSkillDef[];
    panels: Array<Omit<UserPluginPanelDef, "entryPath" | "entry">>;
    commands: UserPluginCommandDef[];
    messageActions: UserPluginMessageActionDef[];
  };
  contributes: {
    widgets: UserPluginWidgetView[];
  };
  externalOrigins: string[];
  settingsSchema: UserPluginSettingField[];
  settings: Record<string, string | boolean>;
  uiOverrides?: Record<string, PluginUiOverride>;
  configuredSecrets: string[];
  missingRequiredSettings: string[];
  needsPermissionConfirm: boolean;
  circuitOpen: boolean;
  consecutiveFailures: number;
  lastError?: string;
  recentLogs: UserPluginHookLogEntry[];
  installedAt: string;
  updatedAt: string;
}

export interface UserPluginAssetResult {
  data: Buffer;
  contentType: string;
  etag: string;
}

export interface ActivePluginMcpEntry {
  pluginId: string;
  pluginDir: string;
  serverKey: string;
  prefixedName: string;
  def: UserPluginMcpServerDef;
  publicSettings: Record<string, string | boolean>;
  secrets: Record<string, string>;
}

export interface UserPluginMigrationSnapshot {
  pluginId: string;
  pluginDir: string;
  schemaVersion: 1 | 2;
  skills: Array<{ name: string; dirPath: string }>;
  mcpServers: Record<string, UserPluginMcpServerDef>;
  publicSettings: Record<string, string | boolean>;
  secrets: Record<string, string>;
  migratedCapabilities?: PersistedMigratedCapabilities;
}

export interface UserPluginChangeEvent {
  reason:
    | "installed"
    | "updated"
    | "rollback"
    | "enabled"
    | "disabled"
    | "settings"
    | "deleted"
    | "migrated"
    | "rescan";
  pluginId?: string;
}

export interface UserPluginManagerOptions {
  pluginsDir?: string;
  stateDir?: string;
  skillsTargetDir?: string;
  bundledPluginsDir?: string | null;
  gitCloneExecutor?: GitCloneExecutor;
  gitLsRemoteExecutor?: GitLsRemoteExecutor;
  fetchImpl?: typeof fetch;
  dnsLookup?: NetworkGuardDnsLookup;
  allowedHosts?: string[];
  gatewayVersion?: string;
  allowUnverified?: boolean;
  officialMarketplaceUrl?: string;
  officialMarketplaceCatalog?: MarketplaceServiceOptions["officialCatalog"];
  marketplaceCacheTtlMs?: number;
  now?: () => number;
  onSkillsChanged?: () => void;
  onPluginsChanged?: (event: UserPluginChangeEvent) => void;
}

function resolveDefaultBundledPluginsDir(): string | null {
  const envDir = process.env.RCODEX_BUNDLED_PLUGINS_DIR?.trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../bundled-plugins"),
    path.resolve(currentDir, "../../../../plugins"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

const VALID_PLACEMENT_WITH_HIDDEN = new Set<string>([...PLUGIN_PLACEMENT_IDS, "hidden"]);
const VALID_OPEN_MODES = new Set<string>(["drawer", "modal", "page", "popover"]);
const VALID_DISPLAY_MODES = new Set<string>(["icon-only", "icon-label"]);

function sanitizeUiOverrides(
  raw: unknown,
  options: { strict?: boolean; allowedByPanelId?: Map<string, PluginPlacementId[]> } = {},
): Record<string, PluginUiOverride> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (options.strict && entries.length > 32) {
    throw new UserPluginActionError(400, "plugin_ui_override_invalid", "uiOverrides 键数量超出 32 上限");
  }
  const result: Record<string, PluginUiOverride> = {};
  for (const [slotId, val] of entries.slice(0, 32)) {
    if (!slotId || slotId.length > 64) {
      if (options.strict) throw new UserPluginActionError(400, "plugin_ui_override_invalid", "uiOverrides 条目 ID 非法");
      continue;
    }
    if (!val || typeof val !== "object" || Array.isArray(val)) continue;
    const obj = val as Record<string, unknown>;
    const clean: PluginUiOverride = {};

    if (obj.placement !== undefined && obj.placement !== null && obj.placement !== "") {
      if (typeof obj.placement !== "string" || !VALID_PLACEMENT_WITH_HIDDEN.has(obj.placement)) {
        if (options.strict) {
          throw new UserPluginActionError(400, "plugin_ui_override_invalid", `无效显示位置: ${String(obj.placement)}`);
        }
      } else {
        const allowed = options.allowedByPanelId?.get(slotId);
        if (
          options.strict
          && allowed
          && obj.placement !== "hidden"
          && !allowed.includes(obj.placement as PluginPlacementId)
        ) {
          throw new UserPluginActionError(
            400,
            "plugin_ui_override_invalid",
            `插件入口 "${slotId}" 不支持切换至插入点 "${obj.placement}"`,
          );
        }
        clean.placement = obj.placement as PluginPlacementWithHidden;
      }
    }

    if (obj.displayMode !== undefined && obj.displayMode !== null && obj.displayMode !== "") {
      if (typeof obj.displayMode !== "string" || !VALID_DISPLAY_MODES.has(obj.displayMode)) {
        if (options.strict) {
          throw new UserPluginActionError(400, "plugin_ui_override_invalid", `无效入口样式: ${String(obj.displayMode)}`);
        }
      } else {
        clean.displayMode = obj.displayMode as PluginDisplayMode;
      }
    }

    if (obj.openMode !== undefined && obj.openMode !== null && obj.openMode !== "") {
      if (typeof obj.openMode !== "string" || !VALID_OPEN_MODES.has(obj.openMode)) {
        if (options.strict) {
          throw new UserPluginActionError(400, "plugin_ui_override_invalid", `无效打开方式: ${String(obj.openMode)}`);
        }
      } else {
        clean.openMode = obj.openMode as PluginOpenMode;
      }
    }

    if (clean.placement || clean.displayMode || clean.openMode) {
      result[slotId] = clean;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function hostedSkillName(pluginId: string, skillName: string): string {
  return `${HOSTED_SKILL_PREFIX}${pluginId}--${skillName}`;
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tempPath, JSON.stringify(value, null, 2) + "\n", {
      encoding: "utf8",
      mode: 0o600,
    });
    await fs.rename(tempPath, filePath);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 超轻量用户插件管理器：支持 V1/V2 清单兼容、市场订阅与缓存、升级快照与回滚、热禁用与审计日志。
 */
export class UserPluginManager {
  readonly pluginsDir: string;
  readonly stateDir: string;
  readonly skillsTargetDir: string;
  readonly bundledPluginsDir: string | null;
  readonly maxPlugins = USER_PLUGIN_MAX_COUNT;
  readonly gatewayVersion: string;

  private readonly registryPath: string;
  private readonly secretStore: UserPluginSecretStore;
  private readonly auditStore: UserPluginAuditStore;
  private readonly marketplace: UserPluginMarketplaceService;
  private readonly hookRunner: UserPluginHookRunner;
  private readonly sandboxBundle = new SandboxBundleService();
  private readonly gitCloneExecutor?: GitCloneExecutor;
  private readonly gitLsRemoteExecutor?: GitLsRemoteExecutor;
  private readonly now: () => number;
  private readonly onSkillsChanged?: () => void;
  private readonly onPluginsChanged?: (event: UserPluginChangeEvent) => void;

  private registry: Record<string, PersistedUserPluginEntry> = {};
  private dismissedBundledIds = new Set<string>();
  private knownBundledIds = new Set<string>();
  private manifests = new Map<string, ManifestLoadResult>();
  private configuredSecretKeys = new Map<string, string[]>();
  private cachedSecrets = new Map<string, Record<string, string>>();
  private shadowedMcpResolver?: (pluginId: string, serverKeys: string[]) => string[];
  private checkUpdateInFlight = new Map<string, Promise<{ plugin: UserPluginView; result: PluginUpdateCheckItem }>>();
  private checkAllUpdatesInFlight?: Promise<PluginBatchUpdateCheckResult>;
  private mutationTail: Promise<void> = Promise.resolve();
  private initialized = false;

  constructor(options: UserPluginManagerOptions = {}) {
    const homeDir = resolveUserHomeDirectory(process.env);
    this.pluginsDir = path.resolve(
      options.pluginsDir
      ?? (process.env.RCODEX_PLUGINS_DIR?.trim() || path.join(homeDir, ".rcodex", "plugins")),
    );
    this.stateDir = path.resolve(
      options.stateDir
      ?? (process.env.RCODEX_USER_PLUGINS_STATE_DIR?.trim() || path.join(homeDir, ".rcodex", "gateway", "user-plugins")),
    );
    this.skillsTargetDir = path.resolve(
      options.skillsTargetDir ?? path.join(homeDir, ".agents", "skills"),
    );
    if (options.bundledPluginsDir !== undefined) {
      this.bundledPluginsDir = options.bundledPluginsDir ? path.resolve(options.bundledPluginsDir) : null;
    } else if (options.pluginsDir !== undefined && !process.env.RCODEX_BUNDLED_PLUGINS_DIR?.trim()) {
      // 单测传入隔离 pluginsDir 时默认不自动注入预置插件，需测预置物化时显式传 bundledPluginsDir。
      this.bundledPluginsDir = null;
    } else {
      this.bundledPluginsDir = resolveDefaultBundledPluginsDir();
    }
    this.gatewayVersion = options.gatewayVersion ?? resolveGatewayVersionFallback();
    this.registryPath = path.join(this.stateDir, REGISTRY_FILENAME);
    this.secretStore = new UserPluginSecretStore(this.stateDir);
    this.gitCloneExecutor = options.gitCloneExecutor;
    this.gitLsRemoteExecutor = options.gitLsRemoteExecutor;
    this.now = options.now ?? Date.now;
    this.onSkillsChanged = options.onSkillsChanged;
    this.onPluginsChanged = options.onPluginsChanged;

    this.auditStore = new UserPluginAuditStore(this.stateDir, this.now);
    this.marketplace = new UserPluginMarketplaceService({
      stateDir: this.stateDir,
      fetchImpl: options.fetchImpl,
      dnsLookup: options.dnsLookup,
      gitCloneExecutor: options.gitCloneExecutor,
      allowedHosts: options.allowedHosts,
      allowUnverified: options.allowUnverified,
      officialUrl: options.officialMarketplaceUrl,
      officialCatalog: options.officialMarketplaceCatalog,
      cacheTtlMs: options.marketplaceCacheTtlMs,
      now: this.now,
    });

    this.hookRunner = new UserPluginHookRunner({
      stateDir: this.stateDir,
      fetchImpl: options.fetchImpl,
      dnsLookup: options.dnsLookup,
      allowedHosts: options.allowedHosts,
      now: this.now,
      onStateChange: (update) => {
        const entry = this.registry[update.pluginId];
        if (!entry) return;
        const wasOpen = entry.circuitOpen;
        entry.consecutiveFailures = update.consecutiveFailures;
        entry.circuitOpen = update.circuitOpen;
        entry.updatedAt = new Date(this.now()).toISOString();
        void this.withMutationLock(() => this.persistRegistry()).catch(() => undefined);
        if (!wasOpen && update.circuitOpen) {
          void this.recordAuditSafe({
            pluginId: update.pluginId,
            action: "hook_circuit_open",
            status: "failed",
            summary: `Hook 连续失败 ${update.consecutiveFailures} 次触发熔断`,
          });
        }
      },
    });
  }

  /** 允许运行时能力聚合器注入“被技能中心同名遮蔽的 MCP”查询回调，避免循环依赖。 */
  setShadowedMcpResolver(resolver: (pluginId: string, serverKeys: string[]) => string[]): void {
    this.shadowedMcpResolver = resolver;
  }

  private withMutationLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.mutationTail.then(fn, fn);
    this.mutationTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async recordAuditSafe(input: {
    pluginId: string;
    action: PluginAuditAction;
    actor?: string;
    status: "ok" | "denied" | "failed";
    summary: string;
    details?: Record<string, unknown>;
  }): Promise<void> {
    try {
      const secrets = this.cachedSecrets.get(input.pluginId);
      await this.auditStore.record({
        ...input,
        secretValues: secrets ? Object.values(secrets) : [],
      });
    } catch {
      // 审计失败不阻断主流程
    }
  }

  async initialize(): Promise<void> {
    return this.withMutationLock(async () => {
      if (this.initialized) return;
      await fs.mkdir(this.pluginsDir, { recursive: true });
      await fs.mkdir(this.stateDir, { recursive: true, mode: 0o700 });
      await this.loadRegistryFromDisk();
      await this.materializeBundledPluginsUnlocked();
      await this.scanDiskInternal();
      await this.marketplace.initialize();
      this.initialized = true;
    });
  }

  async rescan(): Promise<UserPluginView[]> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      this.sandboxBundle.clear();
      await this.scanDiskInternal();
      this.onPluginsChanged?.({ reason: "rescan" });
      return this.buildPluginViews();
    });
  }

  get bundleCacheStats(): { entries: number; totalBytes: number } {
    return this.sandboxBundle.cacheStats;
  }

  listPlugins(): UserPluginView[] {
    return this.buildPluginViews();
  }

  getPlugin(pluginId: string): UserPluginView | undefined {
    return this.buildPluginViews().find((item) => item.id === pluginId);
  }

  async getPluginAsset(pluginId: string, relativePath: string): Promise<UserPluginAssetResult> {
    await this.ensureInitializedUnlockedIfNeeded();
    const entry = this.requireEntry(pluginId);
    if (!entry.enabled || entry.circuitOpen) {
      throw new UserPluginActionError(403, "user_plugin_asset_forbidden", "插件未启用或已熔断");
    }
    const loaded = this.manifests.get(pluginId);
    if (!loaded || !loaded.ok) {
      throw new UserPluginActionError(403, "user_plugin_asset_forbidden", "插件清单不可用");
    }

    const normalizedPath = normalizePluginAssetRelativePath(relativePath);
    const extension = path.extname(normalizedPath).toLowerCase();
    const contentType = PLUGIN_ASSET_CONTENT_TYPES[extension];
    if (!contentType) {
      throw new UserPluginActionError(
        415,
        "user_plugin_asset_type_unsupported",
        "插件资源仅支持 webp/png/gif/svg",
      );
    }

    const declaredAssets = new Set(
      loaded.manifest.widgets.flatMap((widget) =>
        Object.values(widget.states).map((state) => state.asset),
      ),
    );
    if (!declaredAssets.has(normalizedPath)) {
      throw new UserPluginActionError(404, "user_plugin_asset_not_found", "插件资源未在清单中声明");
    }

    let assetRealPath: string;
    try {
      assetRealPath = await resolveContainedPath(
        loaded.pluginDir,
        normalizedPath,
        "插件资源",
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("越出插件根目录") || message.includes("禁止使用绝对路径")) {
        throw new UserPluginActionError(400, "user_plugin_asset_path_invalid", message);
      }
      throw new UserPluginActionError(404, "user_plugin_asset_not_found", "插件资源不存在");
    }

    let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
    try {
      handle = await fs.open(assetRealPath, "r");
      const stat = await handle.stat();
      if (!stat.isFile()) {
        throw new UserPluginActionError(404, "user_plugin_asset_not_found", "插件资源不是常规文件");
      }
      if (stat.size > USER_PLUGIN_WIDGET_ASSET_MAX_BYTES) {
        throw new UserPluginActionError(
          413,
          "user_plugin_asset_too_large",
          `${USER_PLUGIN_WIDGET_ASSET_MAX_BYTES} 字节资源上限`,
        );
      }

      // 只按已校验大小加一个哨兵字节读取，文件在检查后增长时也不会绕过 2 MB 上限。
      const readSize = Math.min(USER_PLUGIN_WIDGET_ASSET_MAX_BYTES + 1, stat.size + 1);
      const buffer = Buffer.allocUnsafe(Math.max(1, readSize));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead > USER_PLUGIN_WIDGET_ASSET_MAX_BYTES) {
        throw new UserPluginActionError(
          413,
          "user_plugin_asset_too_large",
          `${USER_PLUGIN_WIDGET_ASSET_MAX_BYTES} 字节资源上限`,
        );
      }
      if (bytesRead === 0) {
        throw new UserPluginActionError(404, "user_plugin_asset_not_found", "插件资源为空");
      }
      const data = Buffer.from(buffer.subarray(0, bytesRead));
      return {
        data,
        contentType,
        etag: `"${createHash("sha256").update(data).digest("hex")}"`,
      };
    } catch (error) {
      if (error instanceof UserPluginActionError) throw error;
      throw new UserPluginActionError(404, "user_plugin_asset_not_found", "插件资源不可读");
    } finally {
      if (handle) await handle.close().catch(() => undefined);
    }
  }

  async getAuditLogs(pluginId: string, limit?: number): Promise<PluginAuditLogEntry[]> {
    await this.ensureInitializedUnlockedIfNeeded();
    this.requireEntry(pluginId);
    return this.auditStore.list(pluginId, limit);
  }

  async listMarketplaces(): Promise<MarketplaceSourceView[]> {
    await this.ensureInitializedUnlockedIfNeeded();
    await this.marketplace.initialize();
    return this.marketplace.listMarketplaces();
  }

  async subscribeMarketplace(input: {
    name?: string;
    url: string;
    ref?: string;
  }): Promise<MarketplaceSourceView> {
    await this.ensureInitializedUnlockedIfNeeded();
    return this.marketplace.subscribe(input);
  }

  async refreshMarketplace(marketId: string): Promise<MarketplaceSourceView> {
    await this.ensureInitializedUnlockedIfNeeded();
    return this.marketplace.refreshMarketplace(marketId);
  }

  async unsubscribeMarketplace(marketId: string): Promise<{ ok: true; marketId: string }> {
    await this.ensureInitializedUnlockedIfNeeded();
    return this.marketplace.unsubscribe(marketId);
  }

  async searchMarketplaceCatalog(query: {
    q?: string;
    category?: string;
    profile?: string;
    marketId?: string;
    page?: number;
    pageSize?: number;
  } = {}) {
    await this.ensureInitializedUnlockedIfNeeded();
    return this.marketplace.searchCatalog(query);
  }

  async installFromGit(input: {
    repoUrl?: string;
    ref?: string;
    marketplaceId?: string;
    pluginId?: string;
  }): Promise<UserPluginView> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      if (Object.keys(this.registry).length >= this.maxPlugins) {
        throw new UserPluginActionError(
          409,
          "plugin_limit_reached",
          `已达到插件数量上限（${this.maxPlugins}）`,
        );
      }

      let catalogEntry: MarketplacePluginEntry | undefined;
      if (input.pluginId) {
        catalogEntry = this.marketplace.findCatalogPlugin(input.pluginId, input.marketplaceId);
        if (!catalogEntry && !input.repoUrl) {
          throw new UserPluginActionError(
            404,
            "marketplace_plugin_not_found",
            `在市场索引中未找到插件 "${input.pluginId}"`,
          );
        }
      }

      const targetRepoUrl = input.repoUrl?.trim() || catalogEntry?.repoUrl || "";
      const targetRef = input.ref?.trim() || catalogEntry?.ref;
      const allowUnverified = this.marketplace.isUnverifiedAllowed();
      const isOfficialVerified = Boolean(
        catalogEntry?.verified && catalogEntry.marketplaceId === OFFICIAL_MARKETPLACE_ID,
      );

      if (!allowUnverified && !catalogEntry?.verified) {
        throw new UserPluginActionError(
          403,
          "plugin_unverified_forbidden",
          "当前实例仅允许安装官方认证或已审核市场插件（RCODEX_PLUGIN_ALLOW_UNVERIFIED=false）",
        );
      }

      const installed = await installPluginFromGit({
        pluginsDir: this.pluginsDir,
        repoUrl: targetRepoUrl,
        ref: targetRef,
        gatewayVersion: this.gatewayVersion,
        trustedOfficialMarketplace: isOfficialVerified,
        allowedHosts: this.marketplace.getAllowedHosts(),
        gitCloneExecutor: this.gitCloneExecutor,
      });

      const trustTier: PluginTrustTier = isOfficialVerified
        ? "verified"
        : catalogEntry?.verified
          ? "verified"
          : "community";
      const nowIso = new Date(this.now()).toISOString();
      this.dismissedBundledIds.delete(installed.id);
      this.registry[installed.id] = {
        id: installed.id,
        source: "git",
        schemaVersion: installed.manifestResult.manifest.schemaVersion,
        trustTier,
        ...(catalogEntry?.marketplaceId
          ? { marketplaceId: catalogEntry.marketplaceId }
          : input.marketplaceId
            ? { marketplaceId: input.marketplaceId }
            : {}),
        repoUrl: installed.repoUrl,
        ...(installed.ref ? { gitRef: installed.ref } : {}),
        ...(installed.sourceCommitSha ? { sourceCommitSha: installed.sourceCommitSha } : {}),
        integritySha256: installed.integritySha256,
        enabled: false,
        settings: {},
        consecutiveFailures: 0,
        circuitOpen: false,
        installedAt: nowIso,
        updatedAt: nowIso,
      };
      this.manifests.set(installed.id, installed.manifestResult);
      this.configuredSecretKeys.set(
        installed.id,
        await this.secretStore.getConfiguredSecretKeys(installed.id),
      );
      this.cachedSecrets.set(installed.id, await this.secretStore.getSecrets(installed.id));
      await this.persistRegistry();
      await this.recordAuditSafe({
        pluginId: installed.id,
        action: "install",
        status: "ok",
        summary: `从 Git 安装 ${installed.manifestResult.manifest.version}（${trustTier}）`,
        details: {
          repoUrl: installed.repoUrl,
          sourceCommitSha: installed.sourceCommitSha,
          integritySha256: installed.integritySha256,
        },
      });
      this.onPluginsChanged?.({ reason: "installed", pluginId: installed.id });
      return this.buildPluginView(installed.id)!;
    });
  }

  async updateGitPlugin(pluginId: string): Promise<UserPluginView> {
    const { plugin } = await this.updateGitPluginWithResult(pluginId);
    return plugin;
  }

  async updateGitPluginWithResult(pluginId: string): Promise<{ plugin: UserPluginView; changed: boolean }> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      const entry = this.requireEntry(pluginId);
      if (entry.source !== "git" || !entry.repoUrl) {
        throw new UserPluginActionError(
          400,
          "plugin_not_git_source",
          "仅支持更新从 Git 安装的插件",
        );
      }

      const prevLoaded = this.manifests.get(pluginId);
      const prevVersion = prevLoaded?.ok ? prevLoaded.manifest.version : "0.0.0";
      const prevPluginDir = path.join(this.pluginsDir, pluginId);
      const prevIntegrity = entry.integritySha256
        ?? (await computeDirectoryIntegritySha256(prevPluginDir).catch(() => undefined));
      const prevCommit = entry.sourceCommitSha;
      const snapshotPluginDir = path.join(this.pluginsDir, SNAPSHOTS_DIRNAME, pluginId);

      const updated = await installPluginFromGit({
        pluginsDir: this.pluginsDir,
        repoUrl: entry.repoUrl,
        ref: entry.gitRef,
        expectedIdForUpdate: pluginId,
        gatewayVersion: this.gatewayVersion,
        trustedOfficialMarketplace: entry.trustTier === "verified",
        allowedHosts: this.marketplace.getAllowedHosts(),
        snapshotPluginDir,
        previousSnapshotMeta: {
          version: prevVersion,
          sourceCommitSha: prevCommit,
        },
        gitCloneExecutor: this.gitCloneExecutor,
      });

      const changed =
        prevCommit !== updated.sourceCommitSha || prevIntegrity !== updated.integritySha256;

      const nowIso = new Date(this.now()).toISOString();
      if (updated.snapshotDirName) {
        entry.previousSnapshot = {
          dirName: updated.snapshotDirName,
          version: prevVersion,
          ...(prevCommit ? { sourceCommitSha: prevCommit } : {}),
          ...(prevIntegrity ? { integritySha256: prevIntegrity } : {}),
          capturedAt: nowIso,
        };
      }

      entry.schemaVersion = updated.manifestResult.manifest.schemaVersion;
      if (updated.sourceCommitSha) {
        entry.sourceCommitSha = updated.sourceCommitSha;
      } else {
        delete entry.sourceCommitSha;
      }
      entry.integritySha256 = updated.integritySha256;
      entry.updatedAt = nowIso;
      entry.updateCheck = {
        checkedAt: nowIso,
        hasUpdate: false,
        latestVersion: updated.manifestResult.manifest.version,
        ...(updated.sourceCommitSha ? { latestCommitSha: updated.sourceCommitSha } : {}),
      };
      this.manifests.set(pluginId, updated.manifestResult);
      this.sandboxBundle.invalidatePlugin(pluginId);

      // 若更新后提权或新增未填必填项，强制降级停用、强杀在途子进程并摘除热注入。
      if (entry.enabled) {
        const view = this.buildPluginView(pluginId)!;
        if (view.needsPermissionConfirm || view.missingRequiredSettings.length > 0) {
          entry.enabled = false;
          this.hookRunner.abortPlugin(pluginId);
          await this.removeSkillSymlinks(pluginId);
        } else {
          await this.syncSkillSymlinks(pluginId, updated.manifestResult);
        }
      }
      await this.persistRegistry();
      await this.recordAuditSafe({
        pluginId,
        action: "update",
        status: "ok",
        summary: `升级插件至 ${updated.manifestResult.manifest.version}${entry.enabled ? "" : "（待确认权限/配置已自动暂停）"}`,
        details: {
          fromVersion: prevVersion,
          toVersion: updated.manifestResult.manifest.version,
          sourceCommitSha: updated.sourceCommitSha,
          changed,
        },
      });
      this.onPluginsChanged?.({ reason: "updated", pluginId });
      return {
        plugin: this.buildPluginView(pluginId)!,
        changed,
      };
    });
  }

  /**
   * 仅在用户主动触发时执行只读远端版本/提交探测（无后台轮询），做 single-flight 去重。
   */
  async checkPluginUpdate(
    pluginId: string,
  ): Promise<{ plugin: UserPluginView; result: PluginUpdateCheckItem }> {
    const existing = this.checkUpdateInFlight.get(pluginId);
    if (existing) return existing;

    const task = this.executeSingleUpdateCheck(pluginId).finally(() => {
      this.checkUpdateInFlight.delete(pluginId);
    });
    this.checkUpdateInFlight.set(pluginId, task);
    return task;
  }

  /**
   * 批量检查所有已安装插件远端更新（固定并发上限 4，single-flight 去重，单条异常不中断整批）。
   */
  async checkAllPluginUpdates(): Promise<PluginBatchUpdateCheckResult> {
    if (this.checkAllUpdatesInFlight) return this.checkAllUpdatesInFlight;

    const task = this.executeBatchUpdateCheck().finally(() => {
      this.checkAllUpdatesInFlight = undefined;
    });
    this.checkAllUpdatesInFlight = task;
    return task;
  }

  private sanitizeUpdateCheckError(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error);
    return raw
      .replace(/(https?:\/\/)([^/@\s]+)@/gi, "$1***@")
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .trim()
      .slice(0, 200) || "远端检查失败";
  }

  private async probeEntrySnapshot(snapshot: {
    pluginId: string;
    source: "local" | "git";
    repoUrl?: string;
    gitRef?: string;
    currentVersion: string;
    currentCommitSha?: string;
  }): Promise<{ item: PluginUpdateCheckItem; persisted?: PersistedPluginUpdateCheck }> {
    const checkedAt = new Date(this.now()).toISOString();
    if (snapshot.source !== "git" || !snapshot.repoUrl) {
      return {
        item: {
          pluginId: snapshot.pluginId,
          status: "skipped",
          hasUpdate: false,
          currentVersion: snapshot.currentVersion,
          ...(snapshot.currentCommitSha ? { currentCommitSha: snapshot.currentCommitSha } : {}),
          checkedAt,
        },
      };
    }

    try {
      const probe = await probeGitPluginRemoteUpdate({
        repoUrl: snapshot.repoUrl,
        ref: snapshot.gitRef,
        currentVersion: snapshot.currentVersion,
        currentCommitSha: snapshot.currentCommitSha,
        allowedHosts: this.marketplace.getAllowedHosts(),
        gitLsRemoteExecutor: this.gitLsRemoteExecutor,
        gitCloneExecutor: this.gitCloneExecutor,
      });
      const item: PluginUpdateCheckItem = {
        pluginId: snapshot.pluginId,
        status: probe.status,
        hasUpdate: probe.hasUpdate,
        currentVersion: snapshot.currentVersion,
        ...(snapshot.currentCommitSha ? { currentCommitSha: snapshot.currentCommitSha } : {}),
        ...(probe.latestVersion ? { latestVersion: probe.latestVersion } : {}),
        ...(probe.latestCommitSha ? { latestCommitSha: probe.latestCommitSha } : {}),
        ...(probe.updateKind ? { updateKind: probe.updateKind } : {}),
        checkedAt,
      };
      const persisted: PersistedPluginUpdateCheck = {
        checkedAt,
        hasUpdate: probe.hasUpdate,
        ...(probe.latestVersion ? { latestVersion: probe.latestVersion } : {}),
        ...(probe.latestCommitSha ? { latestCommitSha: probe.latestCommitSha } : {}),
        ...(probe.updateKind ? { updateKind: probe.updateKind } : {}),
      };
      return { item, persisted };
    } catch (error) {
      const errMsg = this.sanitizeUpdateCheckError(error);
      const item: PluginUpdateCheckItem = {
        pluginId: snapshot.pluginId,
        status: "error",
        hasUpdate: false,
        currentVersion: snapshot.currentVersion,
        ...(snapshot.currentCommitSha ? { currentCommitSha: snapshot.currentCommitSha } : {}),
        checkedAt,
        error: errMsg,
      };
      const persisted: PersistedPluginUpdateCheck = {
        checkedAt,
        hasUpdate: false,
        error: errMsg,
      };
      return { item, persisted };
    }
  }

  private async executeSingleUpdateCheck(
    pluginId: string,
  ): Promise<{ plugin: UserPluginView; result: PluginUpdateCheckItem }> {
    const snapshot = await this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      const entry = this.requireEntry(pluginId);
      const loaded = this.manifests.get(pluginId);
      return {
        pluginId,
        source: entry.source,
        repoUrl: entry.repoUrl,
        gitRef: entry.gitRef,
        currentVersion: loaded?.ok ? loaded.manifest.version : "0.0.0",
        currentCommitSha: entry.sourceCommitSha,
      };
    });

    const outcome = await this.probeEntrySnapshot(snapshot);
    return this.withMutationLock(async () => {
      const entry = this.requireEntry(pluginId);
      if (outcome.persisted && entry.source === "git") {
        entry.updateCheck = outcome.persisted;
        await this.persistRegistry();
      }
      return {
        plugin: this.buildPluginView(pluginId)!,
        result: outcome.item,
      };
    });
  }

  private async executeBatchUpdateCheck(): Promise<PluginBatchUpdateCheckResult> {
    const snapshots = await this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      return Object.keys(this.registry)
        .sort((a, b) => a.localeCompare(b))
        .map((id) => {
          const entry = this.registry[id]!;
          const loaded = this.manifests.get(id);
          return {
            pluginId: id,
            source: entry.source,
            repoUrl: entry.repoUrl,
            gitRef: entry.gitRef,
            currentVersion: loaded?.ok ? loaded.manifest.version : "0.0.0",
            currentCommitSha: entry.sourceCommitSha,
          };
        });
    });

    const outcomes: Array<{
      item: PluginUpdateCheckItem;
      persisted?: PersistedPluginUpdateCheck;
    }> = new Array(snapshots.length);
    let cursor = 0;
    const workerCount = Math.min(UPDATE_CHECK_CONCURRENCY, snapshots.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < snapshots.length) {
          const idx = cursor;
          cursor += 1;
          const snap = snapshots[idx]!;
          outcomes[idx] = await this.probeEntrySnapshot(snap);
        }
      }),
    );

    const checkedAt = new Date(this.now()).toISOString();
    return this.withMutationLock(async () => {
      let mutating = false;
      for (let i = 0; i < snapshots.length; i += 1) {
        const snap = snapshots[i]!;
        const outcome = outcomes[i];
        const entry = this.registry[snap.pluginId];
        if (entry && entry.source === "git" && outcome?.persisted) {
          entry.updateCheck = outcome.persisted;
          mutating = true;
        }
      }
      if (mutating) {
        await this.persistRegistry();
      }

      const results = outcomes.map((o) => o.item);
      let checked = 0;
      let updatable = 0;
      let upToDate = 0;
      let skipped = 0;
      let failed = 0;
      for (const r of results) {
        if (r.status === "skipped") {
          skipped += 1;
        } else {
          checked += 1;
          if (r.status === "update_available") updatable += 1;
          else if (r.status === "up_to_date") upToDate += 1;
          else if (r.status === "error") failed += 1;
        }
      }

      return {
        checkedAt,
        summary: {
          total: results.length,
          checked,
          updatable,
          upToDate,
          skipped,
          failed,
        },
        results,
        plugins: this.buildPluginViews(),
      };
    });
  }

  /**
   * 一键回滚至最近 1 份可用快照，先强杀在途进程并原子交换目录与 SHA-256 校验。
   */
  async rollbackPlugin(pluginId: string): Promise<UserPluginView> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      const entry = this.requireEntry(pluginId);
      const snap = entry.previousSnapshot;
      if (!snap?.dirName) {
        throw new UserPluginActionError(
          404,
          "plugin_snapshot_not_found",
          `插件 "${pluginId}" 没有可回滚的历史快照`,
        );
      }

      const snapshotRoot = path.resolve(this.pluginsDir, SNAPSHOTS_DIRNAME, pluginId);
      const snapshotDir = path.resolve(snapshotRoot, snap.dirName);
      if (!snapshotDir.startsWith(snapshotRoot + path.sep)) {
        throw new UserPluginActionError(400, "plugin_snapshot_invalid", "快照路径非法");
      }
      const snapshotExists = await fs.stat(snapshotDir).then((st) => st.isDirectory()).catch(() => false);
      if (!snapshotExists) {
        throw new UserPluginActionError(
          404,
          "plugin_snapshot_not_found",
          "历史快照目录已丢失，无法回滚",
        );
      }

      this.hookRunner.abortPlugin(pluginId);

      const targetDir = path.join(this.pluginsDir, pluginId);
      const prevLoaded = this.manifests.get(pluginId);
      const currentVersion = prevLoaded?.ok ? prevLoaded.manifest.version : "0.0.0";
      const currentCommit = entry.sourceCommitSha;
      const currentIntegrity = entry.integritySha256
        ?? (await computeDirectoryIntegritySha256(targetDir).catch(() => undefined));

      const stagingDir = path.join(
        this.pluginsDir,
        `.rollback-${pluginId}-${randomBytes(4).toString("hex")}`,
      );
      let swappedCurrent = false;
      try {
        await fs.rename(targetDir, stagingDir);
        swappedCurrent = true;
        await fs.rename(snapshotDir, targetDir);
      } catch (error) {
        if (swappedCurrent) {
          await fs.rename(stagingDir, targetDir).catch(() => undefined);
        }
        throw new UserPluginActionError(
          500,
          "plugin_rollback_swap_failed",
          `回滚交换插件目录失败: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      try {
        const restoredIntegrity = await computeDirectoryIntegritySha256(targetDir);
        if (snap.integritySha256 && restoredIntegrity !== snap.integritySha256) {
          throw new UserPluginActionError(
            500,
            "plugin_rollback_integrity_mismatch",
            "快照目录完整性 SHA-256 校验失败，已撤回回滚操作",
          );
        }

        const reloaded = await loadPluginManifestFromDir(targetDir, pluginId, {
          gatewayVersion: this.gatewayVersion,
        });
        if (!reloaded.ok) {
          throw new UserPluginActionError(400, "plugin_manifest_invalid", reloaded.error);
        }

        // 将当前已淘汰版本作为新快照留下（允许用户再次回切）
        const nextSnapName = `${currentVersion.replace(/[^A-Za-z0-9._-]/g, "_")}-${(currentCommit || "local").slice(0, 8)}`;
        const nextSnapDir = path.join(snapshotRoot, nextSnapName);
        await fs.mkdir(snapshotRoot, { recursive: true });
        await fs.rename(stagingDir, nextSnapDir);

        const nowIso = new Date(this.now()).toISOString();
        entry.previousSnapshot = {
          dirName: nextSnapName,
          version: currentVersion,
          ...(currentCommit ? { sourceCommitSha: currentCommit } : {}),
          ...(currentIntegrity ? { integritySha256: currentIntegrity } : {}),
          capturedAt: nowIso,
        };
        entry.schemaVersion = reloaded.manifest.schemaVersion;
        if (snap.sourceCommitSha) {
          entry.sourceCommitSha = snap.sourceCommitSha;
        } else {
          delete entry.sourceCommitSha;
        }
        entry.integritySha256 = restoredIntegrity;
        entry.updatedAt = nowIso;
        this.manifests.set(pluginId, reloaded);
        this.sandboxBundle.invalidatePlugin(pluginId);

        if (entry.enabled) {
          const view = this.buildPluginView(pluginId)!;
          if (view.needsPermissionConfirm || view.missingRequiredSettings.length > 0) {
            entry.enabled = false;
            await this.removeSkillSymlinks(pluginId);
          } else {
            await this.syncSkillSymlinks(pluginId, reloaded);
          }
        }
        await this.persistRegistry();
        await this.recordAuditSafe({
          pluginId,
          action: "rollback",
          status: "ok",
          summary: `已回滚插件至 ${reloaded.manifest.version}`,
          details: {
            fromVersion: currentVersion,
            toVersion: reloaded.manifest.version,
            integritySha256: restoredIntegrity,
          },
        });
        this.onPluginsChanged?.({ reason: "rollback", pluginId });
        return this.buildPluginView(pluginId)!;
      } catch (error) {
        // 回滚失败，尽最大努力还原目录
        await fs.rename(targetDir, snapshotDir).catch(() => undefined);
        await fs.rename(stagingDir, targetDir).catch(() => undefined);
        throw error;
      }
    });
  }

  async installCommunity(id: string, assetId: string, files: Map<string, Buffer>, upgrade: boolean): Promise<UserPluginView> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      if (!USER_PLUGIN_ID_RE.test(id) || !/^mkt_[0-9a-f]{16}$/.test(assetId)) {
        throw new UserPluginActionError(400, "plugin_manifest_invalid", "插件标识无效");
      }
      const previous = this.registry[id];
      const target = path.join(this.pluginsDir, id);
      const disk = await fs.lstat(target).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "ENOENT") throw e;
        return undefined;
      });
      if (this.knownBundledIds.has(id) || (previous || disk) &&
        (!upgrade || !disk?.isDirectory() || previous?.source !== "local" ||
        previous.trustTier !== "community" || previous.marketplaceId !== assetId)) {
        throw new UserPluginActionError(409, "plugin_id_conflict", "同名插件已存在，仅支持升级同一社区条目");
      }
      if (!previous && Object.keys(this.registry).length >= this.maxPlugins) {
        throw new UserPluginActionError(409, "plugin_limit_reached", "已达到插件数量上限");
      }
      const stage = await fs.mkdtemp(path.join(this.pluginsDir, ".relay-"));
      const backup = stage + "-previous";
      const load = async (dir: string) => {
        const result = await loadPluginManifestFromDir(dir, id, { gatewayVersion: this.gatewayVersion });
        if (!result.ok) throw new UserPluginActionError(400, "plugin_manifest_invalid", "清单与当前运行环境不兼容");
        return result;
      };
      try {
        await materialize(stage, files);
        const checked = await load(stage);
        const integritySha256 = await computeDirectoryIntegritySha256(stage);
        const now = new Date(this.now()).toISOString();
        // 先持久化禁用状态，再换目录。进程中断也不能沿用旧版启用授权。
        if (previous) {
          previous.enabled = false;
          delete previous.approvedPermissionFingerprint;
          this.hookRunner.abortPlugin(id);
          await this.removeSkillSymlinks(id);
          await this.persistRegistry();
          this.onPluginsChanged?.({ reason: "disabled", pluginId: id });
        }
        this.registry[id] = {
          id, source: "local", marketplaceId: assetId, trustTier: "community", enabled: false,
          schemaVersion: checked.manifest.schemaVersion, integritySha256, settings: previous?.settings ?? {},
          consecutiveFailures: 0, circuitOpen: false, installedAt: previous?.installedAt ?? now, updatedAt: now,
        };
        let moved = false, swapped = false;
        try {
          await this.persistRegistry();
          if (previous) {
            await fs.rename(target, backup);
            moved = true;
          }
          await fs.rename(stage, target);
          swapped = true;
          // 运行时清单含绝对路径，切换后按最终目录重新解析。
          const loaded = await load(target);
          this.manifests.set(id, loaded);
          this.sandboxBundle.clear();
        } catch (error) {
          if (swapped) await fs.rename(target, stage);
          if (moved) await fs.rename(backup, target);
          if (previous) this.registry[id] = previous;
          else delete this.registry[id];
          await this.persistRegistry();
          throw error;
        }
        if (moved) await fs.rm(backup, { recursive: true, force: true });
        await this.recordAuditSafe({ pluginId: id, action: "install", status: "ok", summary: "社区插件已安装，等待启用" });
        this.onPluginsChanged?.({ reason: "installed", pluginId: id });
        return this.buildPluginView(id)!;
      } finally {
        await fs.rm(stage, { recursive: true, force: true });
      }
    });
  }

  async scaffold(input: Omit<ScaffoldPluginOptions, "pluginsDir">): Promise<UserPluginView> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      if (Object.keys(this.registry).length >= this.maxPlugins) {
        throw new UserPluginActionError(
          409,
          "plugin_limit_reached",
          `已达到插件数量上限（${this.maxPlugins}）`,
        );
      }
      const loaded = await scaffoldLocalPlugin({
        pluginsDir: this.pluginsDir,
        id: input.id,
        name: input.name,
        description: input.description,
        capabilities: input.capabilities,
      });

      const integritySha256 = await computeDirectoryIntegritySha256(loaded.pluginDir).catch(() => undefined);
      const nowIso = new Date(this.now()).toISOString();
      this.registry[loaded.id] = {
        id: loaded.id,
        source: "local",
        schemaVersion: loaded.manifest.schemaVersion,
        trustTier: "local",
        ...(integritySha256 ? { integritySha256 } : {}),
        enabled: false,
        settings: {},
        consecutiveFailures: 0,
        circuitOpen: false,
        installedAt: nowIso,
        updatedAt: nowIso,
      };
      this.manifests.set(loaded.id, loaded);
      this.configuredSecretKeys.set(loaded.id, []);
      this.cachedSecrets.set(loaded.id, {});
      await this.persistRegistry();
      await this.recordAuditSafe({
        pluginId: loaded.id,
        action: "install",
        status: "ok",
        summary: `创建本地插件脚手架 ${loaded.manifest.version}`,
      });
      this.onPluginsChanged?.({ reason: "installed", pluginId: loaded.id });
      return this.buildPluginView(loaded.id)!;
    });
  }

  async enablePlugin(
    pluginId: string,
    options: { confirmPermissions?: boolean } = {},
  ): Promise<UserPluginView> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      const entry = this.requireEntry(pluginId);
      const loaded = this.manifests.get(pluginId);
      if (!loaded || !loaded.ok) {
        throw new UserPluginActionError(
          400,
          "plugin_manifest_invalid",
          loaded?.error ?? "插件清单无效，无法启用",
        );
      }

      const viewBefore = this.buildPluginView(pluginId)!;
      if (viewBefore.missingRequiredSettings.length > 0) {
        throw new UserPluginActionError(
          400,
          "plugin_missing_required_settings",
          `请先填写必填配置项: ${viewBefore.missingRequiredSettings.join(", ")}`,
          { missingRequiredSettings: viewBefore.missingRequiredSettings },
        );
      }

      const publicSettings = this.effectivePublicSettings(loaded.manifest.settingsSchema, entry.settings);
      const fingerprint = computePermissionFingerprint(loaded.manifest, publicSettings);
      const externalOrigins = extractExternalViewerOrigins(loaded.manifest, publicSettings);

      if (viewBefore.needsPermissionConfirm) {
        if (options.confirmPermissions !== true) {
          throw new UserPluginActionError(
            409,
            "plugin_permission_confirmation_required",
            externalOrigins.length > 0
              ? `该插件将连接外部或内网服务（${externalOrigins.join("、")}），请确认权限后再启用`
              : "该插件包含 Hook、MCP、扩展能力或文件预览权限，请确认后再启用",
            {
              capabilities: viewBefore.capabilities,
              externalOrigins,
              declaredCapabilities: loaded.manifest.capabilities,
              networkEgressAllowlist: loaded.manifest.networkEgressAllowlist,
            },
          );
        }
        if (fingerprint) {
          entry.approvedPermissionFingerprint = fingerprint;
        }
      }

      await this.syncSkillSymlinks(pluginId, loaded);
      entry.enabled = true;
      entry.updatedAt = new Date(this.now()).toISOString();
      await this.persistRegistry();
      await this.recordAuditSafe({
        pluginId,
        action: "enable",
        status: "ok",
        summary: `启用插件${options.confirmPermissions ? "（已确认权限）" : ""}`,
        details: {
          capabilities: loaded.manifest.capabilities,
          externalOrigins,
        },
      });
      this.onPluginsChanged?.({ reason: "enabled", pluginId });
      return this.buildPluginView(pluginId)!;
    });
  }

  async disablePlugin(pluginId: string): Promise<UserPluginView> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      const entry = this.requireEntry(pluginId);
      // 强杀在途 Hook 子进程与请求队列，确保热禁用零残留副作用
      this.hookRunner.abortPlugin(pluginId);
      await this.removeSkillSymlinks(pluginId);
      entry.enabled = false;
      entry.updatedAt = new Date(this.now()).toISOString();
      await this.persistRegistry();
      await this.recordAuditSafe({
        pluginId,
        action: "disable",
        status: "ok",
        summary: "热禁用插件并终止在途 Hook 进程",
      });
      this.onPluginsChanged?.({ reason: "disabled", pluginId });
      return this.buildPluginView(pluginId)!;
    });
  }

  async updateSettings(
    pluginId: string,
    input: {
      values?: Record<string, unknown>;
      clearSecrets?: string[];
      confirmPermissions?: boolean;
      uiOverrides?: Record<string, unknown>;
    },
  ): Promise<UserPluginView> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      const entry = this.requireEntry(pluginId);
      const loaded = this.manifests.get(pluginId);
      if (!loaded || !loaded.ok) {
        throw new UserPluginActionError(
          400,
          "plugin_manifest_invalid",
          loaded?.error ?? "插件清单无效，无法保存配置",
        );
      }

      const values = asRecord(input.values);
      const clearSecrets = Array.isArray(input.clearSecrets)
        ? input.clearSecrets.filter((item): item is string => typeof item === "string")
        : [];
      const schemaByKey = new Map(loaded.manifest.settingsSchema.map((f) => [f.key, f]));

      const secretPatch: Record<string, string | null | undefined> = {};
      const nextSettings: Record<string, string | boolean> = { ...entry.settings };

      for (const [key, rawVal] of Object.entries(values)) {
        const field = schemaByKey.get(key);
        if (!field) {
          throw new UserPluginActionError(400, "plugin_setting_unknown", `未知配置项: ${key}`);
        }
        const isSecret = field.type === "password" || field.secret === true;
        if (isSecret) {
          if (rawVal === null || rawVal === "") {
            secretPatch[key] = null;
          } else if (typeof rawVal === "string") {
            if (rawVal.length > 4096) {
              throw new UserPluginActionError(400, "plugin_setting_too_long", `${field.label} 超出长度限制`);
            }
            secretPatch[key] = rawVal;
          } else if (rawVal !== undefined) {
            throw new UserPluginActionError(400, "plugin_setting_invalid", `${field.label} 必须为字符串`);
          }
          delete nextSettings[key];
          continue;
        }

        if (rawVal === undefined || rawVal === null) {
          delete nextSettings[key];
          continue;
        }
        if (field.type === "boolean") {
          if (typeof rawVal !== "boolean") {
            throw new UserPluginActionError(400, "plugin_setting_invalid", `${field.label} 必须为布尔值`);
          }
          nextSettings[key] = rawVal;
        } else if (field.type === "enum") {
          if (typeof rawVal !== "string" || !field.options?.includes(rawVal)) {
            throw new UserPluginActionError(400, "plugin_setting_invalid", `${field.label} 选项无效`);
          }
          nextSettings[key] = rawVal;
        } else {
          if (typeof rawVal !== "string" || rawVal.length > 4096) {
            throw new UserPluginActionError(400, "plugin_setting_invalid", `${field.label} 必须为字符串`);
          }
          if (rawVal === "") {
            delete nextSettings[key];
          } else {
            nextSettings[key] = rawVal;
          }
        }
      }

      const nextPublicSettings = this.effectivePublicSettings(loaded.manifest.settingsSchema, nextSettings);
      const nextFingerprint = computePermissionFingerprint(loaded.manifest, nextPublicSettings);
      const nextExternalOrigins = extractExternalViewerOrigins(loaded.manifest, nextPublicSettings);

      if (
        entry.enabled
        && nextExternalOrigins.length > 0
        && nextFingerprint
        && nextFingerprint !== entry.approvedPermissionFingerprint
        && input.confirmPermissions !== true
      ) {
        throw new UserPluginActionError(
          409,
          "plugin_permission_confirm_required",
          `启用该配置后打开文件时将把内容发送至 ${nextExternalOrigins.join("、")}，请确认授权后再保存`,
          {
            externalOrigins: nextExternalOrigins,
            needsPermissionConfirm: true,
          },
        );
      }

      const validClearSecrets = clearSecrets.filter((key) => {
        const field = schemaByKey.get(key);
        return Boolean(field && (field.type === "password" || field.secret === true));
      });

      if (Object.keys(secretPatch).length > 0 || validClearSecrets.length > 0) {
        const configuredKeys = await this.secretStore.updateSecrets(
          pluginId,
          secretPatch,
          validClearSecrets,
        );
        this.configuredSecretKeys.set(pluginId, configuredKeys);
        this.cachedSecrets.set(pluginId, await this.secretStore.getSecrets(pluginId));
      }

      entry.settings = nextSettings;
      if (input.uiOverrides !== undefined) {
        const allowedByPanelId = new Map<string, PluginPlacementId[]>();
        for (const panel of loaded.manifest.panels) {
          if (panel.allowedPlacements?.length) {
            allowedByPanelId.set(panel.id, panel.allowedPlacements);
          }
        }
        const cleanedOverrides = sanitizeUiOverrides(input.uiOverrides, {
          strict: true,
          allowedByPanelId,
        });
        if (cleanedOverrides) {
          entry.uiOverrides = cleanedOverrides;
        } else {
          delete entry.uiOverrides;
        }
      }
      if (input.confirmPermissions === true && nextFingerprint) {
        entry.approvedPermissionFingerprint = nextFingerprint;
      } else if (entry.enabled && nextExternalOrigins.length === 0 && nextFingerprint) {
        // 已启用插件切回纯离线模式时，直接刷新为离线指纹避免残留旧外发授权。
        entry.approvedPermissionFingerprint = nextFingerprint;
      }
      entry.updatedAt = new Date(this.now()).toISOString();

      // 若更新配置导致已启用插件缺少必填项，自动停用并清理注入。
      if (entry.enabled) {
        const updatedView = this.buildPluginView(pluginId)!;
        if (updatedView.missingRequiredSettings.length > 0) {
          entry.enabled = false;
          this.hookRunner.abortPlugin(pluginId);
          await this.removeSkillSymlinks(pluginId);
        }
      }

      await this.persistRegistry();
      await this.recordAuditSafe({
        pluginId,
        action: "settings",
        status: "ok",
        summary: "更新插件配置与密钥",
        details: { updatedKeys: Object.keys(values), clearedSecrets: validClearSecrets },
      });
      this.onPluginsChanged?.({ reason: "settings", pluginId });
      return this.buildPluginView(pluginId)!;
    });
  }

  async getViewerBundle(pluginId: string, viewerId: string): Promise<BuiltViewerBundle> {
    await this.ensureInitializedUnlockedIfNeeded();
    const entry = this.requireEntry(pluginId);
    if (!entry.enabled) {
      throw new UserPluginActionError(403, "plugin_disabled", `插件 "${pluginId}" 未启用`);
    }
    const loaded = this.manifests.get(pluginId);
    if (!loaded || !loaded.ok) {
      throw new UserPluginActionError(400, "plugin_manifest_invalid", loaded?.error ?? "插件清单无效");
    }
    const viewer = loaded.manifest.fileViewers.find((item) => item.id === viewerId);
    if (!viewer) {
      throw new UserPluginActionError(404, "file_viewer_not_found", `未找到文件打开器 "${viewerId}"`);
    }
    if (!viewer.entryPath) {
      throw new UserPluginActionError(400, "file_viewer_no_local_bundle", "该打开器没有本地离线资源包");
    }
    return this.sandboxBundle.getSlotBundle({
      pluginId,
      slotType: "file-viewer",
      slotId: viewerId,
      pluginRealRoot: loaded.pluginDir,
      entryPath: viewer.entryPath,
    });
  }

  async getPanelBundle(pluginId: string, panelId: string): Promise<BuiltViewerBundle> {
    await this.ensureInitializedUnlockedIfNeeded();
    const entry = this.requireEntry(pluginId);
    if (!entry.enabled) {
      throw new UserPluginActionError(403, "plugin_disabled", `插件 "${pluginId}" 未启用`);
    }
    const loaded = this.manifests.get(pluginId);
    if (!loaded || !loaded.ok) {
      throw new UserPluginActionError(400, "plugin_manifest_invalid", loaded?.error ?? "插件清单无效");
    }
    const panel = loaded.manifest.panels.find((item) => item.id === panelId);
    if (!panel) {
      throw new UserPluginActionError(404, "panel_not_found", `未找到插件面板 "${panelId}"`);
    }
    return this.sandboxBundle.getSlotBundle({
      pluginId,
      slotType: "panel",
      slotId: panelId,
      pluginRealRoot: loaded.pluginDir,
      entryPath: panel.entryPath,
    });
  }

  /**
   * 供 POST /user-plugins/:id/rpc 在每次调用前二次校验启用态、未熔断、权限快照与完整性，并返回解密凭据。
   */
  async getPluginRpcContext(pluginId: string): Promise<{
    pluginId: string;
    pluginDir: string;
    manifest: UserPluginManifest;
    grantedCapabilities: PluginCapabilityId[];
    publicSettings: Record<string, string | boolean>;
    secrets: Record<string, string>;
  }> {
    await this.ensureInitializedUnlockedIfNeeded();
    const entry = this.requireEntry(pluginId);
    if (!entry.enabled) {
      throw new UserPluginActionError(403, "PLUGIN_DISABLED", `插件 "${pluginId}" 已禁用`);
    }
    if (entry.circuitOpen) {
      throw new UserPluginActionError(403, "PLUGIN_DISABLED", `插件 "${pluginId}" 处于熔断停用状态`);
    }
    const loaded = this.manifests.get(pluginId);
    if (!loaded || !loaded.ok) {
      throw new UserPluginActionError(400, "plugin_manifest_invalid", loaded?.error ?? "插件清单无效");
    }
    const view = this.buildPluginView(pluginId);
    if (!view || view.needsPermissionConfirm) {
      throw new UserPluginActionError(403, "PERMISSION_DENIED", `插件 "${pluginId}" 尚未确认最新权限授权`);
    }
    if (!entry.integritySha256) {
      entry.integritySha256 = await computeDirectoryIntegritySha256(loaded.pluginDir).catch(() => undefined);
    }
    if (!entry.integritySha256) {
      throw new UserPluginActionError(500, "INTERNAL_ERROR", `插件 "${pluginId}" 完整性校验摘要缺失`);
    }
    return {
      pluginId,
      pluginDir: loaded.pluginDir,
      manifest: loaded.manifest,
      grantedCapabilities: [...loaded.manifest.capabilities],
      publicSettings: view.settings,
      secrets: { ...(this.cachedSecrets.get(pluginId) ?? {}) },
    };
  }

  async recordExternalAudit(input: {
    pluginId: string;
    action: PluginAuditAction;
    actor?: string;
    status: "ok" | "denied" | "failed";
    summary: string;
    details?: Record<string, unknown>;
  }): Promise<void> {
    await this.recordAuditSafe(input);
  }

  async resetHooks(pluginId: string): Promise<UserPluginView> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      const entry = this.requireEntry(pluginId);
      entry.consecutiveFailures = 0;
      entry.circuitOpen = false;
      entry.updatedAt = new Date(this.now()).toISOString();
      this.hookRunner.resetCircuit(pluginId);
      await this.persistRegistry();
      await this.recordAuditSafe({
        pluginId,
        action: "hook_reset",
        status: "ok",
        summary: "手动恢复 Hook 熔断器",
      });
      return this.buildPluginView(pluginId)!;
    });
  }

  async clearHookLogs(pluginId: string): Promise<UserPluginView> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      this.requireEntry(pluginId);
      this.hookRunner.clearLogs(pluginId);
      return this.buildPluginView(pluginId)!;
    });
  }

  async deletePlugin(
    pluginId: string,
    options: { deleteFiles?: boolean } = {},
  ): Promise<{ id: string; deletedFiles: boolean }> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      const entry = this.requireEntry(pluginId);
      this.hookRunner.abortPlugin(pluginId);
      await this.removeSkillSymlinks(pluginId);

      const shouldDeleteFiles = typeof options.deleteFiles === "boolean"
        ? options.deleteFiles
        : entry.source === "git";

      await this.recordAuditSafe({
        pluginId,
        action: "delete",
        status: "ok",
        summary: `删除插件${shouldDeleteFiles ? "（含本地目录与快照）" : ""}`,
      });

      if (shouldDeleteFiles) {
        const targetDir = path.resolve(this.pluginsDir, pluginId);
        if (targetDir.startsWith(this.pluginsDir + path.sep)) {
          await fs.rm(targetDir, { recursive: true, force: true });
        }
        const snapDir = path.resolve(this.pluginsDir, SNAPSHOTS_DIRNAME, pluginId);
        if (snapDir.startsWith(path.resolve(this.pluginsDir, SNAPSHOTS_DIRNAME) + path.sep)) {
          await fs.rm(snapDir, { recursive: true, force: true }).catch(() => undefined);
        }
        const kvDataDir = path.resolve(this.stateDir, "data", pluginId);
        if (kvDataDir.startsWith(path.resolve(this.stateDir, "data") + path.sep)) {
          await fs.rm(kvDataDir, { recursive: true, force: true }).catch(() => undefined);
        }
        this.manifests.delete(pluginId);
      }

      this.sandboxBundle.invalidatePlugin(pluginId);
      delete this.registry[pluginId];
      if (this.knownBundledIds.has(pluginId)) {
        this.dismissedBundledIds.add(pluginId);
      }
      this.configuredSecretKeys.delete(pluginId);
      this.cachedSecrets.delete(pluginId);
      this.hookRunner.removePluginState(pluginId);
      await this.secretStore.deleteSecrets(pluginId);
      await this.persistRegistry();
      this.onPluginsChanged?.({ reason: "deleted", pluginId });
      return { id: pluginId, deletedFiles: shouldDeleteFiles };
    });
  }

  /**
   * 供独立技能中心读取可迁移的 V1 插件快照（不改变现有状态，仅校验并解密凭据）。
   */
  async getPluginForMigration(pluginId: string): Promise<UserPluginMigrationSnapshot> {
    return this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      const entry = this.requireEntry(pluginId);
      const loaded = this.manifests.get(pluginId);
      if (!loaded || !loaded.ok) {
        throw new UserPluginActionError(400, "plugin_manifest_invalid", loaded?.error ?? "插件清单无效，无法迁移");
      }
      if (loaded.manifest.schemaVersion !== 1) {
        throw new UserPluginActionError(
          400,
          "plugin_migration_v1_only",
          "仅 schemaVersion=1 的旧插件需要迁移内嵌 Skills/MCP",
        );
      }
      return {
        pluginId,
        pluginDir: loaded.pluginDir,
        schemaVersion: loaded.manifest.schemaVersion,
        skills: loaded.manifest.skills.map((s) => ({ name: s.name, dirPath: s.dirPath })),
        mcpServers: loaded.manifest.mcpServers,
        publicSettings: this.effectivePublicSettings(loaded.manifest.settingsSchema, entry.settings),
        secrets: { ...(this.cachedSecrets.get(pluginId) ?? {}) },
        ...(entry.migratedCapabilities ? { migratedCapabilities: { ...entry.migratedCapabilities } } : {}),
      };
    });
  }

  /**
   * 由 SkillCenterManager 在迁移落盘成功后原子标记，摘除旧软链与重复 MCP。
   */
  async markCapabilitiesMigrated(
    pluginId: string,
    flags: { skills?: boolean; mcpServers?: boolean },
  ): Promise<void> {
    await this.withMutationLock(async () => {
      await this.ensureInitializedUnlocked();
      const entry = this.requireEntry(pluginId);
      const next: PersistedMigratedCapabilities = {
        ...entry.migratedCapabilities,
        ...(flags.skills ? { skills: true } : {}),
        ...(flags.mcpServers ? { mcpServers: true } : {}),
        migratedAt: new Date(this.now()).toISOString(),
      };
      entry.migratedCapabilities = next;
      entry.updatedAt = next.migratedAt!;
      if (flags.skills) {
        await this.removeSkillSymlinks(pluginId);
      }
      await this.persistRegistry();
      await this.recordAuditSafe({
        pluginId,
        action: "migrate",
        status: "ok",
        summary: `已迁移内嵌能力至技能中心（skills=${Boolean(flags.skills)}, mcp=${Boolean(flags.mcpServers)}）`,
      });
      this.onPluginsChanged?.({ reason: "migrated", pluginId });
    });
  }

  /** 返回仍激活、未迁移的 V1 插件托管 Skills（供 SkillCenter 只读视图展示兼容项）。 */
  listLegacyPluginSkills(): Array<{
    pluginId: string;
    pluginName: string;
    skillName: string;
    dirPath: string;
    enabled: boolean;
    migrated: boolean;
  }> {
    const out: Array<{
      pluginId: string;
      pluginName: string;
      skillName: string;
      dirPath: string;
      enabled: boolean;
      migrated: boolean;
    }> = [];
    for (const entry of Object.values(this.registry)) {
      const loaded = this.manifests.get(entry.id);
      if (!loaded || !loaded.ok || loaded.manifest.schemaVersion !== 1) continue;
      if (entry.migratedCapabilities?.skills) continue;
      for (const skill of loaded.manifest.skills) {
        out.push({
          pluginId: entry.id,
          pluginName: loaded.manifest.name,
          skillName: skill.name,
          dirPath: skill.dirPath,
          enabled: entry.enabled,
          migrated: false,
        });
      }
    }
    return out.sort((a, b) => `${a.pluginId}:${a.skillName}`.localeCompare(`${b.pluginId}:${b.skillName}`));
  }

  /** 返回仍激活、未迁移的 V1 插件托管 MCP 原语列表（供聚合器与 SkillCenter 只读视图共用）。 */
  getActiveMcpEntries(): ActivePluginMcpEntry[] {
    const entries: ActivePluginMcpEntry[] = [];
    for (const entry of Object.values(this.registry)) {
      if (!entry.enabled) continue;
      if (entry.migratedCapabilities?.mcpServers) continue;
      const loaded = this.manifests.get(entry.id);
      if (!loaded || !loaded.ok || loaded.manifest.schemaVersion !== 1) continue;

      const publicSettings = this.effectivePublicSettings(loaded.manifest.settingsSchema, entry.settings);
      const secrets = this.cachedSecrets.get(entry.id) ?? {};
      for (const [serverKey, def] of Object.entries(loaded.manifest.mcpServers)) {
        entries.push({
          pluginId: entry.id,
          pluginDir: loaded.pluginDir,
          serverKey,
          prefixedName: `plugin_${entry.id}_${serverKey}`,
          def,
          publicSettings,
          secrets,
        });
      }
    }
    return entries.sort((a, b) => a.prefixedName.localeCompare(b.prefixedName));
  }

  /** 返回所有声明的 V1 未迁移插件 MCP（含停用项，供技能中心只读兼容列表展示）。 */
  listLegacyPluginMcpServers(): Array<{
    pluginId: string;
    pluginName: string;
    serverKey: string;
    prefixedName: string;
    def: UserPluginMcpServerDef;
    enabled: boolean;
    configuredSecrets: string[];
  }> {
    const out: Array<{
      pluginId: string;
      pluginName: string;
      serverKey: string;
      prefixedName: string;
      def: UserPluginMcpServerDef;
      enabled: boolean;
      configuredSecrets: string[];
    }> = [];
    for (const entry of Object.values(this.registry)) {
      if (entry.migratedCapabilities?.mcpServers) continue;
      const loaded = this.manifests.get(entry.id);
      if (!loaded || !loaded.ok || loaded.manifest.schemaVersion !== 1) continue;
      const secretKeys = this.configuredSecretKeys.get(entry.id) ?? [];
      for (const [serverKey, def] of Object.entries(loaded.manifest.mcpServers)) {
        out.push({
          pluginId: entry.id,
          pluginName: loaded.manifest.name,
          serverKey,
          prefixedName: `plugin_${entry.id}_${serverKey}`,
          def,
          enabled: entry.enabled,
          configuredSecrets: secretKeys,
        });
      }
    }
    return out.sort((a, b) => a.prefixedName.localeCompare(b.prefixedName));
  }

  /**
   * 汇总所有已启用且未迁移 V1 插件的 MCP 服务，向后兼容直接调用方。
   */
  getActiveMcpServers(): {
    codexServers: Record<string, Record<string, unknown>>;
    claudeServers: Record<string, { command: string; args: string[]; env?: Record<string, string> }>;
    acpServers: AcpMcpServer[];
  } {
    const codexServers: Record<string, Record<string, unknown>> = {};
    const claudeServers: Record<string, { command: string; args: string[]; env?: Record<string, string> }> = {};
    const acpServers: AcpMcpServer[] = [];

    for (const item of this.getActiveMcpEntries()) {
      const { prefixedName, def, pluginDir, publicSettings, secrets } = item;
      if (def.transport === "stdio") {
        const resolvedArgs = def.args.map((arg) =>
          interpolateSettingsTemplate(arg, publicSettings, secrets),
        );
        const resolvedEnv: Record<string, string> = {};
        if (def.env) {
          for (const [envKey, envVal] of Object.entries(def.env)) {
            resolvedEnv[envKey] = interpolateSettingsTemplate(envVal, publicSettings, secrets);
          }
        }
        const hasEnv = Object.keys(resolvedEnv).length > 0;
        const cwd = def.cwd ?? pluginDir;

        codexServers[prefixedName] = {
          enabled: true,
          command: def.command,
          args: resolvedArgs,
          cwd,
          ...(hasEnv ? { env: resolvedEnv } : {}),
        };
        claudeServers[prefixedName] = {
          command: def.command,
          args: resolvedArgs,
          ...(hasEnv ? { env: resolvedEnv } : {}),
        };
        acpServers.push({
          name: prefixedName,
          command: def.command,
          args: resolvedArgs,
          env: Object.entries(resolvedEnv).map(([name, value]) => ({ name, value })),
        });
      } else {
        const resolvedUrl = interpolateSettingsTemplate(def.url, publicSettings, secrets);
        const resolvedHeaders: Record<string, string> = {};
        if (def.headers) {
          for (const [hKey, hVal] of Object.entries(def.headers)) {
            resolvedHeaders[hKey] = interpolateSettingsTemplate(hVal, publicSettings, secrets);
          }
        }
        const hasHeaders = Object.keys(resolvedHeaders).length > 0;

        codexServers[prefixedName] = {
          enabled: true,
          url: resolvedUrl,
          ...(hasHeaders ? { http_headers: resolvedHeaders } : {}),
        };
        acpServers.push({
          type: def.transport,
          name: prefixedName,
          url: resolvedUrl,
          headers: Object.entries(resolvedHeaders).map(([name, value]) => ({ name, value })),
        });
      }
    }

    return { codexServers, claudeServers, acpServers };
  }

  /** 将已启用插件的 MCP 合并进 Codex thread config.mcp_servers（保留已有配置优先级）。 */
  mergeCodexThreadConfig(baseConfig: Record<string, unknown> = {}): Record<string, unknown> {
    const { codexServers } = this.getActiveMcpServers();
    if (Object.keys(codexServers).length === 0) {
      return baseConfig;
    }
    return {
      ...baseConfig,
      mcp_servers: {
        ...codexServers,
        ...asRecord(baseConfig.mcp_servers),
      },
    };
  }

  /** 异步向所有已启用且订阅该事件的插件派发 Hook，绝不阻塞主链路。 */
  emitEvent(event: UserPluginEventName, payload: Record<string, unknown>): void {
    try {
      const targets: HookDispatchTarget[] = [];
      for (const entry of Object.values(this.registry)) {
        if (!entry.enabled || entry.circuitOpen) continue;
        const loaded = this.manifests.get(entry.id);
        if (!loaded || !loaded.ok || loaded.manifest.hooks.length === 0) continue;
        const hasSubscriber = loaded.manifest.hooks.some((hook) => hook.events.includes(event));
        if (!hasSubscriber) continue;

        targets.push({
          pluginId: entry.id,
          pluginDir: loaded.pluginDir,
          hooks: loaded.manifest.hooks,
          settings: this.effectivePublicSettings(loaded.manifest.settingsSchema, entry.settings),
          secrets: this.cachedSecrets.get(entry.id) ?? {},
          allowPrivateNetwork: loaded.manifest.capabilities.includes("network:private"),
          circuitOpen: entry.circuitOpen,
          consecutiveFailures: entry.consecutiveFailures,
        });
      }
      if (targets.length > 0) {
        this.hookRunner.dispatch(targets, event, payload);
      }
    } catch {
      // 防御性隔离：派发阶段绝不抛错影响调用方
    }
  }

  /** 等待所有异步 Hook 队列排空（用于测试验证或优雅关停）。 */
  async drainHooks(): Promise<void> {
    await this.hookRunner.drain();
  }

  private async ensureInitializedUnlocked(): Promise<void> {
    if (this.initialized) return;
    await fs.mkdir(this.pluginsDir, { recursive: true });
    await fs.mkdir(this.stateDir, { recursive: true, mode: 0o700 });
    await this.loadRegistryFromDisk();
    await this.materializeBundledPluginsUnlocked();
    await this.scanDiskInternal();
    await this.marketplace.initialize();
    this.initialized = true;
  }

  private async ensureInitializedUnlockedIfNeeded(): Promise<void> {
    if (this.initialized) return;
    await this.initialize();
  }

  private async materializeBundledPluginsUnlocked(): Promise<void> {
    if (!this.bundledPluginsDir) return;
    let entries: Dirent[] = [];
    try {
      entries = await fs.readdir(this.bundledPluginsDir, { withFileTypes: true });
    } catch {
      return;
    }
    const nowIso = new Date(this.now()).toISOString();
    let changed = false;

    for (const dirent of entries) {
      if (!dirent.isDirectory() || !USER_PLUGIN_ID_RE.test(dirent.name)) continue;
      const pluginId = dirent.name;
      const sourceDir = path.join(this.bundledPluginsDir, pluginId);

      // 跳过通道插件目录（如 feishu），避免将官方通道包误物化为用户插件
      if (await isChannelPluginDirectory(sourceDir, pluginId)) {
        continue;
      }

      // 先校验源目录清单再加入 knownBundledIds 并拷贝，避免无效目录在 pluginsDir 留下脏目录
      const sourceLoaded = await loadPluginManifestFromDir(sourceDir, pluginId, {
        gatewayVersion: this.gatewayVersion,
      });
      if (!sourceLoaded.ok) {
        continue;
      }

      this.knownBundledIds.add(pluginId);

      if (this.dismissedBundledIds.has(pluginId)) continue;
      const targetDir = path.join(this.pluginsDir, pluginId);
      const alreadyExists = await fs.stat(targetDir).then(() => true).catch(() => false);
      if (alreadyExists) continue;

      await fs.cp(sourceDir, targetDir, { recursive: true });
      const loaded = await loadPluginManifestFromDir(targetDir, pluginId, {
        gatewayVersion: this.gatewayVersion,
      });
      if (!loaded.ok) {
        await fs.rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
        continue;
      }

      const publicSettings = this.effectivePublicSettings(loaded.manifest.settingsSchema, {});
      const externalOrigins = extractExternalViewerOrigins(loaded.manifest, publicSettings);
      const isPureOfflineBundled =
        loaded.manifest.hooks.length === 0
        && Object.keys(loaded.manifest.mcpServers).length === 0
        && externalOrigins.length === 0;

      const fingerprint = computePermissionFingerprint(loaded.manifest, publicSettings);
      const integritySha256 = await computeDirectoryIntegritySha256(targetDir).catch(() => undefined);
      this.registry[pluginId] = {
        id: pluginId,
        source: "local",
        schemaVersion: loaded.manifest.schemaVersion,
        trustTier: "builtin",
        ...(integritySha256 ? { integritySha256 } : {}),
        enabled: isPureOfflineBundled && loaded.manifest.defaultEnabled !== false,
        settings: {},
        ...(isPureOfflineBundled && fingerprint ? { approvedPermissionFingerprint: fingerprint } : {}),
        consecutiveFailures: 0,
        circuitOpen: false,
        installedAt: nowIso,
        updatedAt: nowIso,
      };
      changed = true;
    }

    if (changed) {
      await this.persistRegistry();
    }
  }

  private requireEntry(pluginId: string): PersistedUserPluginEntry {
    if (!USER_PLUGIN_ID_RE.test(pluginId)) {
      throw new UserPluginActionError(400, "plugin_id_invalid", "插件 ID 格式非法");
    }
    const entry = this.registry[pluginId];
    if (!entry) {
      throw new UserPluginActionError(404, "plugin_not_found", `插件 "${pluginId}" 不存在`);
    }
    return entry;
  }

  private async loadRegistryFromDisk(): Promise<void> {
    let raw: string;
    try {
      raw = await fs.readFile(this.registryPath, "utf8");
    } catch {
      this.registry = {};
      return;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<PersistedRegistryFile>;
      if (!parsed || typeof parsed !== "object" || !parsed.plugins || typeof parsed.plugins !== "object") {
        this.registry = {};
        return;
      }
      const next: Record<string, PersistedUserPluginEntry> = {};
      for (const [id, item] of Object.entries(parsed.plugins)) {
        if (!USER_PLUGIN_ID_RE.test(id) || !item || typeof item !== "object") continue;
        const entry = item as Partial<PersistedUserPluginEntry>;
        next[id] = {
          id,
          source: entry.source === "git" ? "git" : "local",
          ...(entry.schemaVersion === 2 || entry.schemaVersion === 1
            ? { schemaVersion: entry.schemaVersion }
            : {}),
          ...(entry.trustTier === "builtin"
            || entry.trustTier === "verified"
            || entry.trustTier === "community"
            || entry.trustTier === "local"
            ? { trustTier: entry.trustTier }
            : {}),
          ...(typeof entry.marketplaceId === "string" ? { marketplaceId: entry.marketplaceId } : {}),
          ...(typeof entry.repoUrl === "string" ? { repoUrl: entry.repoUrl } : {}),
          ...(typeof entry.gitRef === "string" ? { gitRef: entry.gitRef } : {}),
          ...(typeof entry.sourceCommitSha === "string" ? { sourceCommitSha: entry.sourceCommitSha } : {}),
          ...(typeof entry.integritySha256 === "string" ? { integritySha256: entry.integritySha256 } : {}),
          ...(entry.previousSnapshot && typeof entry.previousSnapshot === "object" && typeof entry.previousSnapshot.dirName === "string"
            ? { previousSnapshot: entry.previousSnapshot }
            : {}),
          ...(entry.migratedCapabilities && typeof entry.migratedCapabilities === "object"
            ? { migratedCapabilities: entry.migratedCapabilities }
            : {}),
          ...(() => {
            const uc = entry.updateCheck;
            if (!uc || typeof uc !== "object" || typeof uc.checkedAt !== "string") return {};
            const restored: PersistedPluginUpdateCheck = {
              checkedAt: uc.checkedAt,
              hasUpdate: uc.hasUpdate === true,
              ...(typeof uc.latestVersion === "string" ? { latestVersion: uc.latestVersion } : {}),
              ...(typeof uc.latestCommitSha === "string" ? { latestCommitSha: uc.latestCommitSha } : {}),
              ...(uc.updateKind === "version" || uc.updateKind === "commit" ? { updateKind: uc.updateKind } : {}),
              ...(typeof uc.error === "string" ? { error: uc.error } : {}),
            };
            return { updateCheck: restored };
          })(),
          enabled: entry.enabled === true,
          settings: asRecord(entry.settings) as Record<string, string | boolean>,
          ...(() => {
            const cleanedUi = sanitizeUiOverrides(entry.uiOverrides);
            return cleanedUi ? { uiOverrides: cleanedUi } : {};
          })(),
          ...(typeof entry.approvedPermissionFingerprint === "string"
            ? { approvedPermissionFingerprint: entry.approvedPermissionFingerprint }
            : {}),
          consecutiveFailures: typeof entry.consecutiveFailures === "number" ? entry.consecutiveFailures : 0,
          circuitOpen: entry.circuitOpen === true,
          installedAt: typeof entry.installedAt === "string" ? entry.installedAt : new Date(this.now()).toISOString(),
          updatedAt: typeof entry.updatedAt === "string" ? entry.updatedAt : new Date(this.now()).toISOString(),
        };
        this.hookRunner.syncPersistedCircuitState(
          id,
          next[id]!.consecutiveFailures,
          next[id]!.circuitOpen,
        );
      }
      this.dismissedBundledIds = new Set(
        Array.isArray(parsed.dismissedBundledIds)
          ? parsed.dismissedBundledIds.filter((id): id is string => typeof id === "string" && USER_PLUGIN_ID_RE.test(id))
          : [],
      );
      this.registry = next;
    } catch {
      this.dismissedBundledIds = new Set();
      this.registry = {};
    }
  }

  private async persistRegistry(): Promise<void> {
    const payload: PersistedRegistryFile = {
      version: 1,
      ...(this.dismissedBundledIds.size > 0
        ? { dismissedBundledIds: Array.from(this.dismissedBundledIds).sort() }
        : {}),
      plugins: this.registry,
    };
    await writeJsonAtomic(this.registryPath, payload);
  }

  private async scanDiskInternal(): Promise<void> {
    await fs.mkdir(this.pluginsDir, { recursive: true });
    let entries: Dirent[] = [];
    try {
      entries = await fs.readdir(this.pluginsDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    const discoveredIds = new Set<string>();
    const nextManifests = new Map<string, ManifestLoadResult>();
    const nowIso = new Date(this.now()).toISOString();

    for (const dirent of entries) {
      if (dirent.name.startsWith(".")) continue;
      if (!dirent.isDirectory() && !dirent.isSymbolicLink()) continue;

      const pluginId = dirent.name;
      const pluginDir = path.join(this.pluginsDir, pluginId);
      // 通道插件（如 feishu）与用户插件共用默认目录时，跳过扫描并保留磁盘目录交由 ChannelPluginManager 管理
      if (await isChannelPluginDirectory(pluginDir, pluginId)) {
        continue;
      }
      if (discoveredIds.size >= this.maxPlugins) break;
      discoveredIds.add(pluginId);

      const loaded = await loadPluginManifestFromDir(pluginDir, pluginId, {
        gatewayVersion: this.gatewayVersion,
      });
      nextManifests.set(pluginId, loaded);

      if (!this.registry[pluginId]) {
        this.registry[pluginId] = {
          id: pluginId,
          source: "local",
          ...(loaded.ok ? { schemaVersion: loaded.manifest.schemaVersion } : {}),
          trustTier: this.knownBundledIds.has(pluginId) ? "builtin" : "local",
          enabled: false,
          settings: {},
          consecutiveFailures: 0,
          circuitOpen: false,
          installedAt: nowIso,
          updatedAt: nowIso,
        };
      } else if (loaded.ok) {
        this.registry[pluginId]!.schemaVersion = loaded.manifest.schemaVersion;
      }
      if (loaded.ok && !this.registry[pluginId]!.integritySha256) {
        this.registry[pluginId]!.integritySha256 =
          await computeDirectoryIntegritySha256(loaded.pluginDir).catch(() => undefined);
      }

      const secrets = await this.secretStore.getSecrets(pluginId);
      this.cachedSecrets.set(pluginId, secrets);
      this.configuredSecretKeys.set(pluginId, Object.keys(secrets).sort());
    }

    // 清理磁盘上已消失的插件条目及其热注入软链
    for (const existingId of Object.keys(this.registry)) {
      if (!discoveredIds.has(existingId)) {
        this.hookRunner.abortPlugin(existingId);
        await this.removeSkillSymlinks(existingId);
        delete this.registry[existingId];
        this.configuredSecretKeys.delete(existingId);
        this.cachedSecrets.delete(existingId);
        this.hookRunner.removePluginState(existingId);
      }
    }
    this.manifests = nextManifests;

    // 对所有现存插件同步 Skill 软链与安全降级检查
    for (const id of Object.keys(this.registry)) {
      const entry = this.registry[id]!;
      const loaded = this.manifests.get(id);
      if (!entry.enabled) {
        await this.removeSkillSymlinks(id, { skipCacheInvalidate: true });
        continue;
      }
      const view = this.buildPluginView(id);
      if (
        !loaded
        || !loaded.ok
        || !view
        || view.needsPermissionConfirm
        || view.missingRequiredSettings.length > 0
      ) {
        entry.enabled = false;
        this.hookRunner.abortPlugin(id);
        await this.removeSkillSymlinks(id, { skipCacheInvalidate: true });
      } else {
        await this.syncSkillSymlinks(id, loaded, { skipCacheInvalidate: true });
      }
    }

    // 清理遗留的孤儿托管软链（目录名已被外部手工改名、删掉或已迁移到技能中心的场景）
    await this.pruneOrphanHostedSkillSymlinks(discoveredIds);
    invalidateTaskBotSkillsCache();
    this.onSkillsChanged?.();
    await this.persistRegistry();
  }

  private async syncSkillSymlinks(
    pluginId: string,
    loaded: Extract<ManifestLoadResult, { ok: true }>,
    options: { skipCacheInvalidate?: boolean } = {},
  ): Promise<void> {
    await this.removeSkillSymlinks(pluginId, { skipCacheInvalidate: true });
    const entry = this.registry[pluginId];
    // 仅 V1 未迁移插件创建 legacy 插件 Skill 软链；V2 或已迁移插件完全交给独立技能中心管理
    if (
      loaded.manifest.schemaVersion === 1
      && !entry?.migratedCapabilities?.skills
      && loaded.manifest.skills.length > 0
    ) {
      await fs.mkdir(this.skillsTargetDir, { recursive: true });
      for (const skill of loaded.manifest.skills) {
        const linkPath = path.join(this.skillsTargetDir, hostedSkillName(pluginId, skill.name));
        await fs.rm(linkPath, { recursive: true, force: true }).catch(() => undefined);
        await fs.symlink(
          skill.dirPath,
          linkPath,
          process.platform === "win32" ? "junction" : "dir",
        );
      }
    }
    if (!options.skipCacheInvalidate) {
      invalidateTaskBotSkillsCache();
      this.onSkillsChanged?.();
    }
  }

  private async removeSkillSymlinks(
    pluginId: string,
    options: { skipCacheInvalidate?: boolean } = {},
  ): Promise<void> {
    const prefix = `${HOSTED_SKILL_PREFIX}${pluginId}--`;
    let entries;
    try {
      entries = await fs.readdir(this.skillsTargetDir, { withFileTypes: true });
    } catch {
      return;
    }
    let removed = false;
    for (const entry of entries) {
      if (!entry.name.startsWith(prefix)) continue;
      const target = path.join(this.skillsTargetDir, entry.name);
      await fs.rm(target, { recursive: true, force: true }).catch(() => undefined);
      removed = true;
    }
    if (removed && !options.skipCacheInvalidate) {
      invalidateTaskBotSkillsCache();
      this.onSkillsChanged?.();
    }
  }

  private async pruneOrphanHostedSkillSymlinks(validPluginIds: Set<string>): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(this.skillsTargetDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.name.startsWith(HOSTED_SKILL_PREFIX)) continue;
      const rest = entry.name.slice(HOSTED_SKILL_PREFIX.length);
      const sepIndex = rest.indexOf("--");
      const ownerId = sepIndex > 0 ? rest.slice(0, sepIndex) : "";
      const regEntry = ownerId ? this.registry[ownerId] : undefined;
      if (!ownerId || !validPluginIds.has(ownerId) || !regEntry?.enabled || regEntry.migratedCapabilities?.skills) {
        await fs.rm(path.join(this.skillsTargetDir, entry.name), { recursive: true, force: true })
          .catch(() => undefined);
      }
    }
  }

  private effectivePublicSettings(
    schema: UserPluginSettingField[],
    stored: Record<string, string | boolean>,
  ): Record<string, string | boolean> {
    const result: Record<string, string | boolean> = {};
    for (const field of schema) {
      if (field.type === "password" || field.secret === true) continue;
      if (Object.prototype.hasOwnProperty.call(stored, field.key)) {
        result[field.key] = stored[field.key]!;
      } else if (field.default !== undefined) {
        result[field.key] = field.default;
      }
    }
    return result;
  }

  private computeMissingRequiredSettings(
    schema: UserPluginSettingField[],
    publicSettings: Record<string, string | boolean>,
    configuredSecrets: string[],
  ): string[] {
    const secretSet = new Set(configuredSecrets);
    const missing: string[] = [];
    for (const field of schema) {
      if (!field.required) continue;
      if (field.type === "password" || field.secret === true) {
        if (!secretSet.has(field.key)) {
          missing.push(field.key);
        }
        continue;
      }
      const val = publicSettings[field.key];
      if (val === undefined || val === "") {
        missing.push(field.key);
      }
    }
    return missing;
  }

  private resolveTrustTier(entry: PersistedUserPluginEntry): PluginTrustTier {
    if (entry.trustTier) return entry.trustTier;
    if (this.knownBundledIds.has(entry.id)) return "builtin";
    return entry.source === "git" ? "community" : "local";
  }

  private buildPluginView(pluginId: string): UserPluginView | undefined {
    const entry = this.registry[pluginId];
    if (!entry) return undefined;
    const loaded = this.manifests.get(pluginId);
    const hookSnap = this.hookRunner.getPluginSnapshot(pluginId);
    const configuredSecrets = this.configuredSecretKeys.get(pluginId) ?? [];
    const trustTier = this.resolveTrustTier(entry);
    const rollbackSnapshot = entry.previousSnapshot
      ? {
          version: entry.previousSnapshot.version,
          ...(entry.previousSnapshot.sourceCommitSha
            ? { sourceCommitSha: entry.previousSnapshot.sourceCommitSha }
            : {}),
          capturedAt: entry.previousSnapshot.capturedAt,
        }
      : undefined;

    if (!loaded || !loaded.ok) {
      return {
        id: entry.id,
        name: entry.id,
        version: "0.0.0",
        description: "",
        schemaVersion: entry.schemaVersion ?? 1,
        trustTier,
        ...(entry.marketplaceId ? { marketplaceId: entry.marketplaceId } : {}),
        profile: "data-only",
        source: entry.source,
        ...(entry.repoUrl ? { repoUrl: entry.repoUrl } : {}),
        ...(entry.gitRef ? { gitRef: entry.gitRef } : {}),
        ...(entry.sourceCommitSha ? { sourceCommitSha: entry.sourceCommitSha } : {}),
        ...(entry.integritySha256 ? { integritySha256: entry.integritySha256 } : {}),
        hasRollbackSnapshot: Boolean(rollbackSnapshot),
        ...(rollbackSnapshot ? { rollbackSnapshot } : {}),
        ...(entry.updateCheck
          ? {
              hasUpdate: entry.updateCheck.hasUpdate,
              ...(entry.updateCheck.latestVersion ? { latestVersion: entry.updateCheck.latestVersion } : {}),
              ...(entry.updateCheck.latestCommitSha ? { latestCommitSha: entry.updateCheck.latestCommitSha } : {}),
              ...(entry.updateCheck.updateKind ? { updateKind: entry.updateCheck.updateKind } : {}),
              lastUpdateCheckedAt: entry.updateCheck.checkedAt,
              ...(entry.updateCheck.error ? { updateCheckError: entry.updateCheck.error } : {}),
            }
          : {}),
        ...(entry.migratedCapabilities ? { migratedCapabilities: entry.migratedCapabilities } : {}),
        pluginDir: loaded?.pluginDir ?? path.join(this.pluginsDir, entry.id),
        enabled: false,
        status: "invalid_manifest",
        manifestError: loaded?.error ?? "manifest 不可读",
        capabilities: {
          skills: [],
          mcpServers: [],
          hooks: [],
          fileViewers: [],
          declaredCapabilities: [],
          networkEgressAllowlist: [],
          recommendedSkills: [],
          panels: [],
          commands: [],
          messageActions: [],
        },
        contributes: {
          widgets: [],
        },
        externalOrigins: [],
        settingsSchema: [],
        settings: {},
        configuredSecrets,
        missingRequiredSettings: [],
        needsPermissionConfirm: false,
        circuitOpen: entry.circuitOpen,
        consecutiveFailures: entry.consecutiveFailures,
        ...(hookSnap.recentLogs[0]?.status !== "ok" && hookSnap.recentLogs[0]?.errorSummary
          ? { lastError: hookSnap.recentLogs[0].errorSummary }
          : {}),
        recentLogs: hookSnap.recentLogs,
        installedAt: entry.installedAt,
        updatedAt: entry.updatedAt,
      };
    }

    const { manifest, pluginDir } = loaded;
    const publicSettings = this.effectivePublicSettings(manifest.settingsSchema, entry.settings);
    const missingRequiredSettings = this.computeMissingRequiredSettings(
      manifest.settingsSchema,
      publicSettings,
      configuredSecrets,
    );
    const permissionFingerprint = computePermissionFingerprint(manifest, publicSettings);
    const externalOrigins = extractExternalViewerOrigins(manifest, publicSettings);
    const needsPermissionConfirm = Boolean(
      permissionFingerprint && permissionFingerprint !== entry.approvedPermissionFingerprint,
    );
    const fileViewers = manifest.fileViewers.map((viewer) =>
      resolveEffectiveFileViewer(viewer, publicSettings),
    );
    const mcpNames = Object.keys(manifest.mcpServers).sort();
    const widgets: UserPluginWidgetView[] = manifest.widgets.map((widget) => ({
      ...widget,
      states: Object.fromEntries(
        Object.entries(widget.states).map(([stateId, state]) => [
          stateId,
          {
            ...state,
            ...(state.bubbles ? { bubbles: [...state.bubbles] } : {}),
            assetUrl: buildPluginWidgetAssetUrl(manifest.id, state.asset),
          },
        ]),
      ),
    }));
    const shadowedBySkillCenter =
      this.shadowedMcpResolver && !entry.migratedCapabilities?.mcpServers && mcpNames.length > 0
        ? this.shadowedMcpResolver(manifest.id, mcpNames)
        : [];

    return {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      schemaVersion: manifest.schemaVersion,
      trustTier,
      ...(entry.marketplaceId ? { marketplaceId: entry.marketplaceId } : {}),
      profile: manifest.profile,
      ...(manifest.engines ? { engines: manifest.engines } : {}),
      source: entry.source,
      ...(entry.repoUrl ? { repoUrl: entry.repoUrl } : {}),
      ...(entry.gitRef ? { gitRef: entry.gitRef } : {}),
      ...(entry.sourceCommitSha ? { sourceCommitSha: entry.sourceCommitSha } : {}),
      ...(entry.integritySha256 ? { integritySha256: entry.integritySha256 } : {}),
      hasRollbackSnapshot: Boolean(rollbackSnapshot),
      ...(rollbackSnapshot ? { rollbackSnapshot } : {}),
      ...(entry.updateCheck
        ? {
            hasUpdate: entry.updateCheck.hasUpdate,
            ...(entry.updateCheck.latestVersion ? { latestVersion: entry.updateCheck.latestVersion } : {}),
            ...(entry.updateCheck.latestCommitSha ? { latestCommitSha: entry.updateCheck.latestCommitSha } : {}),
            ...(entry.updateCheck.updateKind ? { updateKind: entry.updateCheck.updateKind } : {}),
            lastUpdateCheckedAt: entry.updateCheck.checkedAt,
            ...(entry.updateCheck.error ? { updateCheckError: entry.updateCheck.error } : {}),
          }
        : {}),
      ...(entry.migratedCapabilities ? { migratedCapabilities: entry.migratedCapabilities } : {}),
      ...(shadowedBySkillCenter.length > 0 ? { shadowedBySkillCenter } : {}),
      pluginDir,
      enabled: entry.enabled,
      status: "ok",
      capabilities: {
        skills: manifest.skills.map((s) => s.name),
        mcpServers: mcpNames,
        hooks: manifest.hooks.map((h) => ({
          id: h.id,
          events: h.events,
          mode: h.mode,
        })),
        fileViewers,
        declaredCapabilities: [...manifest.capabilities],
        networkEgressAllowlist: [...manifest.networkEgressAllowlist],
        recommendedSkills: [...manifest.recommendedSkills],
        panels: manifest.panels.map((p) => ({
          id: p.id,
          title: p.title,
          ...(p.icon ? { icon: p.icon } : {}),
          ...(p.logo ? { logo: p.logo } : {}),
          ...(p.logoDataUri ? { logoDataUri: p.logoDataUri } : {}),
          location: p.location,
          placement: p.placement,
          ...(p.allowedPlacements ? { allowedPlacements: [...p.allowedPlacements] } : {}),
          openMode: p.openMode,
          ...(p.displayMode ? { displayMode: p.displayMode } : {}),
          ...(p.defaultWidth ? { defaultWidth: p.defaultWidth } : {}),
        })),
        commands: [...manifest.commands],
        messageActions: manifest.messageActions.map((a) => ({
          ...a,
          appliesTo: [...a.appliesTo],
        })),
      },
      contributes: {
        widgets,
      },
      externalOrigins,
      settingsSchema: manifest.settingsSchema,
      settings: publicSettings,
      ...(entry.uiOverrides && Object.keys(entry.uiOverrides).length > 0
        ? { uiOverrides: entry.uiOverrides }
        : {}),
      configuredSecrets,
      missingRequiredSettings,
      needsPermissionConfirm,
      circuitOpen: entry.circuitOpen,
      consecutiveFailures: entry.consecutiveFailures,
      ...(hookSnap.recentLogs[0]?.status !== "ok" && hookSnap.recentLogs[0]?.errorSummary
        ? { lastError: hookSnap.recentLogs[0].errorSummary }
        : {}),
      recentLogs: hookSnap.recentLogs,
      installedAt: entry.installedAt,
      updatedAt: entry.updatedAt,
    };
  }

  private buildPluginViews(): UserPluginView[] {
    return Object.keys(this.registry)
      .sort((a, b) => a.localeCompare(b))
      .map((id) => this.buildPluginView(id)!)
      .filter(Boolean);
  }
}
