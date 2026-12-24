import {materialize} from "../market/local-files.js"
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { invalidateTaskBotSkillsCache, type TaskBotAvailableSkill } from "../taskbot-skills.js";
import { resolveUserHomeDirectory } from "../user-paths.js";
import {
  cloneSkillFromGitRepo,
  type GitCloneExecutor,
} from "../user-plugins/git-installer.js";
import { type UserPluginMcpServerDef } from "../user-plugins/manifest.js";
import { interpolateSettingsTemplate } from "../user-plugins/hook-runner.js";
import type { UserPluginManager } from "../user-plugins/manager.js";
import {
  parseAllowedPluginHostsFromEnv,
  type NetworkGuardDnsLookup,
} from "../user-plugins/network-guard.js";
import {
  LocalSkillAdoptionService,
  transferLocalSkillWithRollback,
  type LocalSkillCandidate,
  type LocalSkillRoot,
} from "./local-adoption.js";
import {
  interpolateMcpSecrets,
  testMcpConnectivity,
  type McpTestResult,
} from "./mcp-tester.js";
import { SkillProjectionCoordinator } from "./projections/coordinator.js";
import { HOSTED_CENTER_SKILL_PREFIX } from "./projections/symlink-adapter.js";
import type { SkillProjectionSkillInput } from "./projections/types.js";
import {
  SKILL_CENTER_ID_RE,
  SkillCenterSecretStore,
} from "./secret-store.js";
import type { SkillMarketplaceTrustLevel } from "./marketplace-types.js";
import {
  ALL_SKILL_TARGET_RUNTIMES,
  SkillCenterActionError,
  asRecord,
  expandRuntimeAlias,
  mapProviderToSkillTargetRuntime,
  normalizeMcpRuntimes,
  normalizeSkillBindings,
  type SkillBindings,
  type SkillCenterSkillSource,
  type SkillCenterSkillViewSource,
  type SkillProjectionStatusItem,
  type SkillRuntimeName,
  type SkillTargetRuntime,
} from "./types.js";

export {
  ALL_SKILL_TARGET_RUNTIMES,
  HOSTED_CENTER_SKILL_PREFIX,
  SkillCenterActionError,
  type SkillBindings,
  type SkillCenterSkillSource,
  type SkillCenterSkillViewSource,
  type SkillProjectionStatusItem,
  type SkillRuntimeName,
  type SkillTargetRuntime,
};

export const SKILL_CENTER_MAX_SKILLS = 200;
export const SKILL_CENTER_MAX_SKILL_BYTES = 2 * 1024 * 1024;
export const SKILL_CENTER_MAX_MCPS = 64;

const SKILLS_DIRNAME = "skills";
const SKILLS_REGISTRY_FILENAME = "skills-registry.json";
const MCP_REGISTRY_FILENAME = "mcp-registry.json";

export interface PersistedCenterSkillMarketMeta {
  marketId?: string;
  marketSourceId?: string;
  marketRawId?: string;
  marketVersion?: string;
  installedCommitSha?: string;
  marketTrustLevel?: SkillMarketplaceTrustLevel;
  marketUpdatedAt?: string;
}

export interface PersistedCenterSkillEntry extends PersistedCenterSkillMarketMeta {
  id: string;
  name: string;
  description: string;
  source: SkillCenterSkillSource;
  repoUrl?: string;
  gitRef?: string;
  subdir?: string;
  migratedFromPluginId?: string;
  adoptedFromPath?: string;
  enabled: boolean;
  bindings: SkillBindings;
  createdAt: string;
  updatedAt: string;
}

export interface PersistedCenterMcpEntry {
  id: string;
  name: string;
  def: UserPluginMcpServerDef;
  enabled: boolean;
  runtimes: SkillTargetRuntime[];
  migratedFromPluginId?: string;
  migratedFromServerKey?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SkillCenterSkillView extends PersistedCenterSkillMarketMeta {
  id: string;
  name: string;
  description: string;
  origin: "center" | "v1-plugin";
  readonly: boolean;
  source: SkillCenterSkillViewSource;
  pluginId?: string;
  pluginName?: string;
  repoUrl?: string;
  gitRef?: string;
  subdir?: string;
  adoptedFromPath?: string;
  enabled: boolean;
  bindings: SkillBindings;
  projections: SkillProjectionStatusItem[];
  markdown?: string;
  dirPath: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SkillCenterMcpView {
  id: string;
  name: string;
  origin: "center" | "v1-plugin";
  readonly: boolean;
  pluginId?: string;
  pluginName?: string;
  serverKey?: string;
  runtimeName: string;
  transport: "stdio" | "http" | "sse";
  command?: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  configuredSecrets: string[];
  enabled: boolean;
  runtimes: SkillTargetRuntime[];
  shadowedBySkillCenter?: boolean;
  migratedFromPluginId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ActiveCenterMcpEntry {
  id: string;
  runtimeName: string;
  def: UserPluginMcpServerDef;
  secrets: Record<string, string>;
  runtimes: SkillTargetRuntime[];
}

export interface SkillCenterManagerOptions {
  stateDir?: string;
  skillsTargetDir?: string;
  claudeSkillsDir?: string;
  piSkillsDir?: string;
  antigravityProfilesDir?: string;
  isRuntimeEnabled?: (runtime: SkillTargetRuntime) => boolean;
  localCandidateRoots?: LocalSkillRoot[];
  userPluginManager?: UserPluginManager;
  gitCloneExecutor?: GitCloneExecutor;
  fetchImpl?: typeof fetch;
  dnsLookup?: NetworkGuardDnsLookup;
  allowedHosts?: string[];
  gatewayPort?: number;
  mcpTestTimeoutMs?: number;
  now?: () => number;
  onSkillsChanged?: () => void;
  onAfterProjectionSync?: () => void;
}

function normalizeSkillOrMcpId(raw: string, fallbackPrefix = "item"): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 64);
  if (SKILL_CENTER_ID_RE.test(cleaned)) {
    return cleaned;
  }
  const prefixed = `${fallbackPrefix}-${cleaned}`.replace(/[^a-z0-9_-]+/g, "-").slice(0, 64);
  return SKILL_CENTER_ID_RE.test(prefixed) ? prefixed : `${fallbackPrefix}-${randomBytes(3).toString("hex")}`;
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

async function computeDirectoryBytes(rootDir: string, followRootSymlinks = false): Promise<number> {
  let total = 0;
  const visitedDirs = new Set<string>();
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    const real = await fs.realpath(dir).catch(() => path.resolve(dir));
    if (visitedDirs.has(real)) continue;
    visitedDirs.add(real);
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const p = path.join(dir, entry.name);
      const st = followRootSymlinks ? await fs.stat(p) : await fs.lstat(p);
      if (st.isDirectory()) {
        stack.push(p);
      } else if (st.isFile()) {
        total += st.size;
      }
    }
  }
  return total;
}

function validateMcpInputDef(input: {
  transport: unknown;
  command?: unknown;
  args?: unknown;
  cwd?: unknown;
  env?: unknown;
  url?: unknown;
  headers?: unknown;
}): UserPluginMcpServerDef {
  if (input.transport === "stdio") {
    const command = typeof input.command === "string" ? input.command.trim() : "";
    if (!command) {
      throw new SkillCenterActionError(400, "mcp_command_required", "stdio 类型 MCP 必须提供 command");
    }
    const args = Array.isArray(input.args)
      ? input.args.filter((item): item is string => typeof item === "string")
      : [];
    const cwd = typeof input.cwd === "string" && input.cwd.trim() ? input.cwd.trim() : undefined;
    const rawEnv = asRecord(input.env);
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawEnv)) {
      if (typeof v === "string") env[k] = v;
    }
    return {
      transport: "stdio",
      command,
      args,
      ...(Object.keys(env).length > 0 ? { env } : {}),
      ...(cwd ? { cwd } : {}),
    };
  }

  if (input.transport === "http" || input.transport === "sse") {
    const rawUrl = typeof input.url === "string" ? input.url.trim() : "";
    if (!rawUrl) {
      throw new SkillCenterActionError(400, "mcp_url_required", `${input.transport} 类型 MCP 必须提供 url`);
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new SkillCenterActionError(400, "mcp_url_invalid", "MCP URL 格式非法");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new SkillCenterActionError(400, "mcp_url_protocol_forbidden", "MCP URL 仅支持 http/https 协议");
    }
    const rawHeaders = asRecord(input.headers);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (typeof v === "string") headers[k] = v;
    }
    return {
      transport: input.transport,
      url: rawUrl,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    };
  }

  throw new SkillCenterActionError(
    400,
    "mcp_transport_invalid",
    "MCP transport 必须为 stdio、http 或 sse",
  );
}

function rewritePluginTemplateToSkillCenter(
  template: string,
  publicSettings: Record<string, string | boolean>,
  secretKeys: Set<string>,
): string {
  return template.replace(/\$\{settings\.([A-Za-z0-9_.-]{1,64})\}/g, (full, key: string) => {
    if (secretKeys.has(key)) {
      return `\${secrets.${key}}`;
    }
    if (Object.prototype.hasOwnProperty.call(publicSettings, key)) {
      return String(publicSettings[key]!);
    }
    return full;
  });
}

function normalizePersistedSkillSource(raw: unknown): SkillCenterSkillSource {
  if (raw === "git" || raw === "migrated" || raw === "adopted") return raw;
  return "local";
}

/**
 * Gateway 级统一技能中心管理器：唯一真相源管理 Skills（≤200 / ≤2MB）与 MCP（≤64）及加密凭据，
 * 协调跨 6 类 Provider 投影同步、本机存量 Skill 纳管（默认 move）以及 V1 插件原子迁移。
 */
export class SkillCenterManager {
  readonly stateDir: string;
  readonly skillsDir: string;
  readonly skillsTargetDir: string;
  readonly projectionCoordinator: SkillProjectionCoordinator;
  readonly localAdoption: LocalSkillAdoptionService;

  private readonly skillsRegistryPath: string;
  private readonly mcpRegistryPath: string;
  private readonly secretStore: SkillCenterSecretStore;
  private readonly userPluginManager?: UserPluginManager;
  private readonly gitCloneExecutor?: GitCloneExecutor;
  private readonly fetchImpl?: typeof fetch;
  private readonly dnsLookup?: NetworkGuardDnsLookup;
  private readonly allowedHosts?: string[];
  private readonly gatewayPort?: number;
  private readonly mcpTestTimeoutMs?: number;
  private readonly now: () => number;
  private readonly onSkillsChanged?: () => void;

  private skillsRegistry: Record<string, PersistedCenterSkillEntry> = {};
  private mcpRegistry: Record<string, PersistedCenterMcpEntry> = {};
  private configuredMcpSecretKeys = new Map<string, string[]>();
  private cachedMcpSecrets = new Map<string, Record<string, string>>();
  private mutationTail: Promise<void> = Promise.resolve();
  private initialized = false;

  constructor(options: SkillCenterManagerOptions = {}) {
    const homeDir = resolveUserHomeDirectory(process.env);
    this.stateDir = path.resolve(
      options.stateDir
      ?? (process.env.RCODEX_SKILL_CENTER_DIR?.trim() || path.join(homeDir, ".rcodex", "gateway", "skill-center")),
    );
    this.skillsDir = path.join(this.stateDir, SKILLS_DIRNAME);
    this.skillsTargetDir = path.resolve(
      options.skillsTargetDir ?? path.join(homeDir, ".agents", "skills"),
    );
    this.skillsRegistryPath = path.join(this.stateDir, SKILLS_REGISTRY_FILENAME);
    this.mcpRegistryPath = path.join(this.stateDir, MCP_REGISTRY_FILENAME);
    this.secretStore = new SkillCenterSecretStore(this.stateDir);
    this.userPluginManager = options.userPluginManager;
    this.gitCloneExecutor = options.gitCloneExecutor;
    this.fetchImpl = options.fetchImpl;
    this.dnsLookup = options.dnsLookup;
    this.allowedHosts = options.allowedHosts;
    this.gatewayPort = options.gatewayPort;
    this.mcpTestTimeoutMs = options.mcpTestTimeoutMs;
    this.now = options.now ?? Date.now;
    this.onSkillsChanged = options.onSkillsChanged;

    this.projectionCoordinator = new SkillProjectionCoordinator({
      homeDir,
      agentsSkillsDir: this.skillsTargetDir,
      claudeSkillsDir: options.claudeSkillsDir,
      piSkillsDir: options.piSkillsDir,
      antigravityProfilesDir: options.antigravityProfilesDir,
      isRuntimeEnabled: options.isRuntimeEnabled,
      onAfterSync: () => {
        options.onAfterProjectionSync?.();
        this.onSkillsChanged?.();
      },
    });
    this.projectionCoordinator.setSkillsProvider(() => this.getSkillProjectionInputs());

    this.localAdoption = new LocalSkillAdoptionService({
      homeDir,
      gatewaySkillsDir: this.skillsDir,
      roots: options.localCandidateRoots,
      now: this.now,
    });
  }

  private withMutationLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.mutationTail.then(fn, fn);
    this.mutationTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async initialize(): Promise<void> {
    return this.withMutationLock(async () => {
      if (this.initialized) return;
      await fs.mkdir(this.stateDir, { recursive: true, mode: 0o700 });
      await fs.mkdir(this.skillsDir, { recursive: true, mode: 0o700 });
      const needsRegistryUpgrade = await this.loadSkillsRegistry();
      await this.loadMcpRegistry();
      for (const mcpId of Object.keys(this.mcpRegistry)) {
        const secrets = await this.secretStore.getSecrets(mcpId);
        this.cachedMcpSecrets.set(mcpId, secrets);
        this.configuredMcpSecretKeys.set(mcpId, Object.keys(secrets).sort());
      }
      if (needsRegistryUpgrade) {
        await this.persistSkillsRegistry();
      }
      await this.projectionCoordinator.syncNow(this.getSkillProjectionInputs(), {
        skipCacheInvalidate: true,
      });
      invalidateTaskBotSkillsCache();
      this.initialized = true;
    });
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    await this.initialize();
  }

  getSkillProjectionInputs(): SkillProjectionSkillInput[] {
    return Object.keys(this.skillsRegistry)
      .sort()
      .map((id) => {
        const entry = this.skillsRegistry[id]!;
        return {
          id: entry.id,
          name: entry.name,
          description: entry.description,
          dirPath: path.join(this.skillsDir, entry.id),
          enabled: entry.enabled,
          bindings: entry.bindings,
        };
      });
  }

  hasManagedSkill(skillId: string): boolean {
    return Boolean(this.skillsRegistry[skillId]);
  }

  // 市场键与本机 ID 各自独立，不能因同名把本地技能认作另一来源的安装实例。
  findByMarketId(id: string): PersistedCenterSkillEntry | undefined {
    return Object.values(this.skillsRegistry).find(entry => entry.marketId === id);
  }

  findByLocalId(id: string): PersistedCenterSkillEntry | undefined {
    return Object.hasOwn(this.skillsRegistry, id) ? this.skillsRegistry[id] : undefined;
  }

  /** 按 skillId 或 marketId 查找已纳管的中心技能元数据（不区分大小写）。 */
  findManagedSkillEntry(idOrMarketId: string): PersistedCenterSkillEntry | undefined {
    const target = idOrMarketId.trim().toLowerCase();
    if (!target) return undefined;
    if (this.skillsRegistry[target]) return this.skillsRegistry[target];
    for (const entry of Object.values(this.skillsRegistry)) {
      if (entry.id.toLowerCase() === target || entry.marketId?.toLowerCase() === target) {
        return entry;
      }
    }
    return undefined;
  }

  /** 为 TaskBot 技能目录提供 GW 统一托管的 Skill 清单（带 origin="gateway" 标注）。 */
  listManagedTaskBotSkills(): TaskBotAvailableSkill[] {
    const out: TaskBotAvailableSkill[] = [];
    for (const id of Object.keys(this.skillsRegistry).sort()) {
      const entry = this.skillsRegistry[id]!;
      if (!entry.enabled) continue;
      out.push({
        id: entry.id,
        name: entry.name,
        description: entry.description,
        path: path.join(this.skillsDir, entry.id, "SKILL.md"),
        source: "gateway",
        origin: "gateway",
      });
    }
    return out;
  }

  async listSkills(): Promise<SkillCenterSkillView[]> {
    await this.ensureInitialized();
    const out: SkillCenterSkillView[] = [];
    for (const id of Object.keys(this.skillsRegistry).sort()) {
      const entry = this.skillsRegistry[id]!;
      const dirPath = path.join(this.skillsDir, entry.id);
      const markdown = await fs.readFile(path.join(dirPath, "SKILL.md"), "utf8").catch(() => undefined);
      out.push({
        id: entry.id,
        name: entry.name,
        description: entry.description,
        origin: "center",
        readonly: false,
        source: entry.source,
        ...(entry.migratedFromPluginId ? { pluginId: entry.migratedFromPluginId } : {}),
        ...(entry.repoUrl ? { repoUrl: entry.repoUrl } : {}),
        ...(entry.gitRef ? { gitRef: entry.gitRef } : {}),
        ...(entry.subdir ? { subdir: entry.subdir } : {}),
        ...(entry.adoptedFromPath ? { adoptedFromPath: entry.adoptedFromPath } : {}),
        ...(entry.marketSourceId ? { marketSourceId: entry.marketSourceId } : {}),
        ...(entry.marketRawId ? { marketRawId: entry.marketRawId } : {}),
        ...(entry.marketId ? { marketId: entry.marketId } : {}),
        ...(entry.marketVersion ? { marketVersion: entry.marketVersion } : {}),
        ...(entry.installedCommitSha ? { installedCommitSha: entry.installedCommitSha } : {}),
        ...(entry.marketTrustLevel ? { marketTrustLevel: entry.marketTrustLevel } : {}),
        ...(entry.marketUpdatedAt ? { marketUpdatedAt: entry.marketUpdatedAt } : {}),
        enabled: entry.enabled,
        bindings: entry.bindings,
        projections: this.projectionCoordinator.getSkillProjections(entry.id),
        ...(markdown !== undefined ? { markdown } : {}),
        dirPath,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      });
    }

    if (this.userPluginManager) {
      for (const legacy of this.userPluginManager.listLegacyPluginSkills()) {
        const markdown = await fs.readFile(path.join(legacy.dirPath, "SKILL.md"), "utf8").catch(() => undefined);
        out.push({
          id: `${legacy.pluginId}:${legacy.skillName}`,
          name: legacy.skillName,
          description: `来自旧版插件 ${legacy.pluginName}`,
          origin: "v1-plugin",
          readonly: true,
          source: "v1-plugin",
          pluginId: legacy.pluginId,
          pluginName: legacy.pluginName,
          enabled: legacy.enabled,
          bindings: { scope: "global" },
          projections: [],
          ...(markdown !== undefined ? { markdown } : {}),
          dirPath: legacy.dirPath,
        });
      }
    }
    return out;
  }

  async createSkill(input: {
    id: string;
    name: string;
    description?: string;
    markdown?: string;
    bundle?: Map<string,Buffer>;
    repoUrl?: string;
    ref?: string;
    gitRef?: string;
    subdir?: string;
    enabled?: boolean;
    bindings?: SkillBindings;
    marketMeta?: PersistedCenterSkillMarketMeta;
  }): Promise<SkillCenterSkillView> {
    return this.withMutationLock(async () => {
      await this.ensureInitialized();
      const id = typeof input.id === "string" ? input.id.trim() : "";
      if (!SKILL_CENTER_ID_RE.test(id)) {
        throw new SkillCenterActionError(
          400,
          "skill_id_invalid",
          "Skill ID 仅允许小写字母、数字、中划线与下划线（最长 64 字符）",
        );
      }
      if (this.skillsRegistry[id]) {
        throw new SkillCenterActionError(409, "skill_already_exists", `Skill "${id}" 已存在`);
      }
      if (Object.keys(this.skillsRegistry).length >= SKILL_CENTER_MAX_SKILLS) {
        throw new SkillCenterActionError(
          409,
          "skill_limit_reached",
          `已达到独立 Skill 数量上限（${SKILL_CENTER_MAX_SKILLS}）`,
        );
      }

      const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
      if (!name) {
        throw new SkillCenterActionError(400, "skill_name_required", "请提供 Skill 名称");
      }
      const description = typeof input.description === "string" ? input.description.trim().slice(0, 300) : "";
      const targetDir = path.join(this.skillsDir, id);

      let source: "local" | "git" = "local";
      let repoUrl: string | undefined;
      let gitRef: string | undefined;
      let subdir: string | undefined;
      let clonedCommitSha: string | undefined;
      const requestedRef = input.gitRef ?? input.ref;

      if (typeof input.repoUrl === "string" && input.repoUrl.trim()) {
        source = "git";
        const cloned = await cloneSkillFromGitRepo({
          repoUrl: input.repoUrl,
          ref: requestedRef,
          subdir: input.subdir,
          targetSkillDir: targetDir,
          maxBytes: SKILL_CENTER_MAX_SKILL_BYTES,
          gitCloneExecutor: this.gitCloneExecutor,
          allowedHosts: this.allowedHosts ?? parseAllowedPluginHostsFromEnv(),
        });
        repoUrl = cloned.repoUrl;
        gitRef = cloned.ref;
        subdir = cloned.subdir;
        clonedCommitSha = cloned.commitSha;
      } else {
        const markdown = typeof input.markdown === "string" ? input.markdown : "";
        if (!markdown.trim()) {
          throw new SkillCenterActionError(400, "skill_markdown_required", "请提供 SKILL.md 正文内容");
        }
        if (Buffer.byteLength(markdown, "utf8") > SKILL_CENTER_MAX_SKILL_BYTES) {
          throw new SkillCenterActionError(413, "skill_too_large", "Skill 内容超出 2MB 上限");
        }
        if(input.bundle){
          const stage=await fs.mkdtemp(path.join(this.skillsDir,".relay-"))
          try{
            await materialize(stage,input.bundle)
            if(await fs.lstat(targetDir).then(()=>true,(e:NodeJS.ErrnoException)=>{if(e.code==="ENOENT")return false;throw e}))throw new SkillCenterActionError(409,"skill_id_conflict","技能目录已存在")
            await fs.rename(stage,targetDir)
          }finally{await fs.rm(stage,{recursive:true,force:true})}
        }else{
        await fs.mkdir(targetDir, { recursive: true, mode: 0o700 });
        await fs.writeFile(path.join(targetDir, "SKILL.md"), markdown, { encoding: "utf8", mode: 0o600 });
        }
      }

      const resolvedCommitSha = clonedCommitSha ?? input.marketMeta?.installedCommitSha;
      const nowIso = new Date(this.now()).toISOString();
      const entry: PersistedCenterSkillEntry = {
        id,
        name,
        description,
        source,
        ...(repoUrl ? { repoUrl } : {}),
        ...(gitRef ? { gitRef } : {}),
        ...(subdir ? { subdir } : {}),
        ...(input.marketMeta?.marketSourceId ? { marketSourceId: input.marketMeta.marketSourceId } : {}),
        ...(input.marketMeta?.marketRawId ? { marketRawId: input.marketMeta.marketRawId } : {}),
        ...(input.marketMeta?.marketId ? { marketId: input.marketMeta.marketId } : {}),
        ...(input.marketMeta?.marketVersion ? { marketVersion: input.marketMeta.marketVersion } : {}),
        ...(resolvedCommitSha ? { installedCommitSha: resolvedCommitSha } : {}),
        ...(input.marketMeta?.marketTrustLevel ? { marketTrustLevel: input.marketMeta.marketTrustLevel } : {}),
        ...(input.marketMeta?.marketUpdatedAt ? { marketUpdatedAt: input.marketMeta.marketUpdatedAt } : {}),
        enabled: input.enabled !== false,
        bindings: normalizeSkillBindings(input.bindings),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.skillsRegistry[id] = entry;
      try{
        await this.syncAllProjectionsUnlocked();
        await this.persistSkillsRegistry();
      }catch(error){
        if(input.bundle){
          delete this.skillsRegistry[id]
          await fs.rm(targetDir,{recursive:true,force:true})
          await this.syncAllProjectionsUnlocked()
        }
        throw error
      }
      const views = await this.listSkills();
      return views.find((item) => item.origin === "center" && item.id === id)!;
    });
  }

  /**
   * 原子替换更新已安装的市场技能：先拉取/写入临时目录并完成校验，再带备份回滚原子切换，保留原 enabled 与 bindings。
   */
  async replaceSkillFromMarketUpdate(
    skillId: string,
    input: {
      name?: string;
      description?: string;
      markdown?: string;
      bundle?: Map<string,Buffer>;
      repoUrl?: string;
      ref?: string;
      gitRef?: string;
      subdir?: string;
      marketMeta?: PersistedCenterSkillMarketMeta;
      expectedEntry?: PersistedCenterSkillEntry;
    },
  ): Promise<SkillCenterSkillView> {
    return this.withMutationLock(async () => {
      await this.ensureInitialized();
      const existing = this.skillsRegistry[skillId];
      if (input.expectedEntry && existing !== input.expectedEntry) {
        throw new SkillCenterActionError(409, "skill_changed", "技能已变更，请刷新后重试");
      }
      if (!existing) {
        throw new SkillCenterActionError(404, "skill_not_found", `未找到独立 Skill "${skillId}"`);
      }

      const targetDir = path.join(this.skillsDir, skillId);
      const stagingRoot = path.join(
        this.skillsDir,
        `.update-stage-${skillId}-${randomBytes(4).toString("hex")}`,
      );
      const stagingSkillDir = path.join(stagingRoot, "next");
      const backupDir = path.join(
        this.skillsDir,
        `.update-backup-${skillId}-${randomBytes(4).toString("hex")}`,
      );

      let nextSource: "local" | "git" = existing.source === "git" ? "git" : "local";
      let nextRepoUrl = existing.repoUrl;
      let nextGitRef = existing.gitRef;
      let nextSubdir = existing.subdir;
      let clonedCommitSha: string | undefined;
      const requestedRef = input.gitRef ?? input.ref;

      try {
        await fs.mkdir(stagingRoot, { recursive: true, mode: 0o700 });
        if (typeof input.repoUrl === "string" && input.repoUrl.trim()) {
          nextSource = "git";
          const cloned = await cloneSkillFromGitRepo({
            repoUrl: input.repoUrl,
            ref: requestedRef,
            subdir: input.subdir,
            targetSkillDir: stagingSkillDir,
            maxBytes: SKILL_CENTER_MAX_SKILL_BYTES,
            gitCloneExecutor: this.gitCloneExecutor,
            allowedHosts: this.allowedHosts ?? parseAllowedPluginHostsFromEnv(),
          });
          nextRepoUrl = cloned.repoUrl;
          nextGitRef = cloned.ref;
          nextSubdir = cloned.subdir;
          clonedCommitSha = cloned.commitSha;
        } else {
          const markdown = typeof input.markdown === "string" ? input.markdown : "";
          if (!markdown.trim()) {
            throw new SkillCenterActionError(400, "skill_markdown_required", "更新缺少有效 SKILL.md 正文");
          }
          if (Buffer.byteLength(markdown, "utf8") > SKILL_CENTER_MAX_SKILL_BYTES) {
            throw new SkillCenterActionError(413, "skill_too_large", "Skill 内容超出 2MB 上限");
          }
          nextSource = "local";
          nextRepoUrl = undefined;
          nextGitRef = undefined;
          nextSubdir = undefined;
          await fs.mkdir(stagingSkillDir, { recursive: true, mode: 0o700 });
          if(input.bundle)await materialize(stagingSkillDir,input.bundle)
          else await fs.writeFile(path.join(stagingSkillDir, "SKILL.md"), markdown, {
            encoding: "utf8",
            mode: 0o600,
          });
        }

        const prevEntrySnapshot: PersistedCenterSkillEntry = { ...existing };
        const hadTarget = await fs.stat(targetDir).then(() => true).catch(() => false);
        if (hadTarget) {
          await fs.rename(targetDir, backupDir);
        }
        try {
          await fs.rename(stagingSkillDir, targetDir);
          const nextCommitSha = clonedCommitSha ?? input.marketMeta?.installedCommitSha;
          const nowIso = new Date(this.now()).toISOString();
          const nextEntry: PersistedCenterSkillEntry = {
            ...existing,
            ...(typeof input.name === "string" && input.name.trim()
              ? { name: input.name.trim().slice(0, 80) }
              : {}),
            ...(typeof input.description === "string"
              ? { description: input.description.trim().slice(0, 300) }
              : {}),
            source: nextSource,
            repoUrl: nextRepoUrl,
            gitRef: nextGitRef,
            subdir: nextSubdir,
            marketId: input.marketMeta?.marketId ?? existing.marketId,
            marketSourceId: input.marketMeta?.marketSourceId,
            marketRawId: input.marketMeta?.marketRawId,
            marketVersion: input.marketMeta?.marketVersion,
            installedCommitSha: nextCommitSha,
            marketTrustLevel: input.marketMeta?.marketTrustLevel,
            marketUpdatedAt: input.marketMeta?.marketUpdatedAt,
            enabled: input.bundle?false:existing.enabled,
            bindings: existing.bindings,
            updatedAt: nowIso,
          };
          if (!nextRepoUrl) delete nextEntry.repoUrl;
          if (!nextGitRef) delete nextEntry.gitRef;
          if (!nextSubdir) delete nextEntry.subdir;
          if (!nextCommitSha) delete nextEntry.installedCommitSha;
          this.skillsRegistry[skillId] = nextEntry;
          await this.syncAllProjectionsUnlocked();
          await this.persistSkillsRegistry();
        } catch (swapError) {
          this.skillsRegistry[skillId] = prevEntrySnapshot;
          await fs.rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
          if (hadTarget) {
            await fs.rename(backupDir, targetDir).catch(() => undefined);
          }
          await this.syncAllProjectionsUnlocked().catch(() => undefined);
          throw swapError;
        }
        await fs.rm(backupDir, { recursive: true, force: true }).catch(() => undefined);
        const views = await this.listSkills();
        return views.find((item) => item.origin === "center" && item.id === skillId)!;
      } finally {
        await fs.rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined);
      }
    });
  }

  async updateSkill(
    skillId: string,
    input: {
      name?: string;
      description?: string;
      enabled?: boolean;
      markdown?: string;
      bindings?: SkillBindings;
      gitRef?: string;
      ref?: string;
    },
  ): Promise<SkillCenterSkillView> {
    return this.withMutationLock(async () => {
      await this.ensureInitialized();
      const entry = this.skillsRegistry[skillId];
      if (!entry) {
        throw new SkillCenterActionError(404, "skill_not_found", `未找到独立 Skill "${skillId}"`);
      }

      if (typeof input.name === "string" && input.name.trim()) {
        entry.name = input.name.trim().slice(0, 80);
      }
      if (typeof input.description === "string") {
        entry.description = input.description.trim().slice(0, 300);
      }
      if (typeof input.markdown === "string") {
        if (!input.markdown.trim()) {
          throw new SkillCenterActionError(400, "skill_markdown_required", "SKILL.md 内容不能为空");
        }
        if (Buffer.byteLength(input.markdown, "utf8") > SKILL_CENTER_MAX_SKILL_BYTES) {
          throw new SkillCenterActionError(413, "skill_too_large", "Skill 内容超出 2MB 上限");
        }
        await fs.writeFile(path.join(this.skillsDir, skillId, "SKILL.md"), input.markdown, {
          encoding: "utf8",
          mode: 0o600,
        });
      }
      if (input.bindings !== undefined) {
        entry.bindings = normalizeSkillBindings(input.bindings);
      }
      const nextRef = input.gitRef ?? input.ref;
      if (typeof nextRef === "string") {
        entry.gitRef = nextRef.trim() || undefined;
      }
      if (typeof input.enabled === "boolean") {
        entry.enabled = input.enabled;
      }

      entry.updatedAt = new Date(this.now()).toISOString();
      await this.syncAllProjectionsUnlocked();
      await this.persistSkillsRegistry();
      const views = await this.listSkills();
      return views.find((item) => item.origin === "center" && item.id === skillId)!;
    });
  }

  async deleteSkill(skillId: string): Promise<{ ok: true; id: string }> {
    return this.withMutationLock(async () => {
      await this.ensureInitialized();
      if (!this.skillsRegistry[skillId]) {
        throw new SkillCenterActionError(404, "skill_not_found", `未找到独立 Skill "${skillId}"`);
      }
      delete this.skillsRegistry[skillId];
      await this.syncAllProjectionsUnlocked();
      const targetDir = path.resolve(this.skillsDir, skillId);
      if (targetDir.startsWith(this.skillsDir + path.sep)) {
        await fs.rm(targetDir, { recursive: true, force: true });
      }
      await this.persistSkillsRegistry();
      return { ok: true, id: skillId };
    });
  }

  /** 扫描本机未纳管目录中的存量 Skill 候选清单（30s TTL 缓存 + 并发合并）。 */
  async listLocalCandidates(options: { forceRefresh?: boolean } = {}): Promise<LocalSkillCandidate[]> {
    await this.ensureInitialized();
    const existingIds = new Set(Object.keys(this.skillsRegistry));
    return this.localAdoption.listCandidates(existingIds, options);
  }

  /**
   * 将本机各 Provider 目录下的存量 Skill 一键收归 Gateway 统一托管（默认 mode = "move"）。
   * move 模式以可回滚方式将原目录移入 Gateway 仓库并触发投影同步，杜绝多份副本并存。
   */
  async adoptLocalSkill(input: {
    sourcePath: string;
    id?: string;
    mode?: "move" | "copy";
    name?: string;
    description?: string;
    bindings?: SkillBindings;
  }): Promise<{
    ok: true;
    mode: "move" | "copy";
    item: SkillCenterSkillView;
    removedOriginalPath?: string;
  }> {
    return this.withMutationLock(async () => {
      await this.ensureInitialized();
      if (Object.keys(this.skillsRegistry).length >= SKILL_CENTER_MAX_SKILLS) {
        throw new SkillCenterActionError(
          409,
          "skill_limit_reached",
          `已达到独立 Skill 数量上限（${SKILL_CENTER_MAX_SKILLS}）`,
        );
      }

      const mode: "move" | "copy" = input.mode === undefined ? "move" : input.mode;
      if (mode !== "move" && mode !== "copy") {
        throw new SkillCenterActionError(400, "adopt_mode_invalid", "纳管模式仅支持 move 或 copy");
      }

      const validated = await this.localAdoption.validateAdoptSource(input.sourcePath);
      const id = typeof input.id === "string" && input.id.trim()
        ? input.id.trim()
        : normalizeSkillOrMcpId(validated.dirName, "skill");
      if (!SKILL_CENTER_ID_RE.test(id)) {
        throw new SkillCenterActionError(
          400,
          "skill_id_invalid",
          "Skill ID 仅允许小写字母、数字、中划线与下划线（最长 64 字符）",
        );
      }
      if (this.skillsRegistry[id]) {
        throw new SkillCenterActionError(409, "skill_already_exists", `Skill "${id}" 已存在`);
      }

      const bytes = await computeDirectoryBytes(validated.resolvedSourcePath, validated.isSymlink);
      if (bytes > SKILL_CENTER_MAX_SKILL_BYTES) {
        throw new SkillCenterActionError(413, "skill_too_large", "Skill 内容超出 2MB 上限");
      }

      const name = typeof input.name === "string" && input.name.trim()
        ? input.name.trim().slice(0, 80)
        : validated.name.slice(0, 80);
      const description = typeof input.description === "string"
        ? input.description.trim().slice(0, 300)
        : validated.description.slice(0, 300);

      const targetDir = path.join(this.skillsDir, id);
      const nowIso = new Date(this.now()).toISOString();
      const entry: PersistedCenterSkillEntry = {
        id,
        name,
        description,
        source: "adopted",
        adoptedFromPath: validated.resolvedSourcePath,
        enabled: true,
        bindings: normalizeSkillBindings(input.bindings),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const transfer = await transferLocalSkillWithRollback({
        sourcePath: validated.resolvedSourcePath,
        targetDir,
        isSymlink: validated.isSymlink,
        mode,
        commit: async () => {
          this.skillsRegistry[id] = entry;
          try {
            await this.syncAllProjectionsUnlocked();
            await this.persistSkillsRegistry();
          } catch (error) {
            delete this.skillsRegistry[id];
            await this.syncAllProjectionsUnlocked().catch(() => undefined);
            throw error;
          }
          return true;
        },
      });

      const views = await this.listSkills();
      const item = views.find((v) => v.origin === "center" && v.id === id)!;
      return {
        ok: true,
        mode,
        item,
        ...(transfer.removedOriginalPath ? { removedOriginalPath: transfer.removedOriginalPath } : {}),
      };
    });
  }

  /** 手动或事件驱动触发一次跨引擎投影对账。 */
  async syncProjections(options: { runtime?: SkillTargetRuntime | string } = {}): Promise<{
    ok: true;
    syncedAt: string;
    skillCount: number;
  }> {
    return this.withMutationLock(async () => {
      await this.ensureInitialized();
      const targetRuntime = options.runtime
        ? mapProviderToSkillTargetRuntime(options.runtime)
        : undefined;
      const res = await this.syncAllProjectionsUnlocked(targetRuntime);
      return { ok: true, ...res };
    });
  }

  // 仅在内存中用于进程归类，避免以 node 等通用解释器单独匹配。
  mcpCommandPatterns(): string[] {
    return Object.values(this.mcpRegistry).flatMap(({ enabled, def }) => {
      if (!enabled || !("command" in def) || !def.command) return [];
      if (!def.args?.length && /(?:^|[/\\])(?:node|python3?|npx|sh|bash)$/i.test(def.command)) return [];
      return [[def.command, ...(def.args ?? [])].join(" ")];
    });
  }

  async listMcpServers(): Promise<SkillCenterMcpView[]> {
    await this.ensureInitialized();
    const out: SkillCenterMcpView[] = [];
    const activeCenterNames = new Set<string>();

    for (const id of Object.keys(this.mcpRegistry).sort()) {
      const entry = this.mcpRegistry[id]!;
      if (entry.enabled) {
        activeCenterNames.add(entry.id.toLowerCase());
      }
      const secrets = this.configuredMcpSecretKeys.get(id) ?? [];
      out.push({
        id: entry.id,
        name: entry.name,
        origin: "center",
        readonly: false,
        runtimeName: `mcp_${entry.id}`,
        transport: entry.def.transport,
        ...(entry.def.transport === "stdio"
          ? {
              command: entry.def.command,
              args: entry.def.args,
              ...(entry.def.cwd ? { cwd: entry.def.cwd } : {}),
              ...(entry.def.env ? { env: entry.def.env } : {}),
            }
          : {
              url: entry.def.url,
              ...(entry.def.headers ? { headers: entry.def.headers } : {}),
            }),
        configuredSecrets: secrets,
        enabled: entry.enabled,
        runtimes: entry.runtimes,
        ...(entry.migratedFromPluginId ? { migratedFromPluginId: entry.migratedFromPluginId } : {}),
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      });
    }

    if (this.userPluginManager) {
      for (const legacy of this.userPluginManager.listLegacyPluginMcpServers()) {
        const shadowed = activeCenterNames.has(legacy.serverKey.toLowerCase())
          || activeCenterNames.has(`${legacy.pluginId}-${legacy.serverKey}`.toLowerCase());
        out.push({
          id: `${legacy.pluginId}:${legacy.serverKey}`,
          name: `${legacy.pluginName} · ${legacy.serverKey}`,
          origin: "v1-plugin",
          readonly: true,
          pluginId: legacy.pluginId,
          pluginName: legacy.pluginName,
          serverKey: legacy.serverKey,
          runtimeName: legacy.prefixedName,
          transport: legacy.def.transport,
          ...(legacy.def.transport === "stdio"
            ? {
                command: legacy.def.command,
                args: legacy.def.args,
                ...(legacy.def.cwd ? { cwd: legacy.def.cwd } : {}),
                ...(legacy.def.env ? { env: legacy.def.env } : {}),
              }
            : {
                url: legacy.def.url,
                ...(legacy.def.headers ? { headers: legacy.def.headers } : {}),
              }),
          configuredSecrets: legacy.configuredSecrets,
          enabled: legacy.enabled,
          runtimes: [...ALL_SKILL_TARGET_RUNTIMES],
          ...(shadowed ? { shadowedBySkillCenter: true } : {}),
        });
      }
    }
    return out;
  }

  async createMcpServer(input: {
    id: string;
    name: string;
    transport: unknown;
    command?: unknown;
    args?: unknown;
    cwd?: unknown;
    env?: unknown;
    url?: unknown;
    headers?: unknown;
    secrets?: Record<string, unknown>;
    enabled?: boolean;
    runtimes?: unknown;
  }): Promise<SkillCenterMcpView> {
    return this.withMutationLock(async () => {
      await this.ensureInitialized();
      const id = typeof input.id === "string" ? input.id.trim() : "";
      if (!SKILL_CENTER_ID_RE.test(id)) {
        throw new SkillCenterActionError(
          400,
          "mcp_id_invalid",
          "MCP ID 仅允许小写字母、数字、中划线与下划线（最长 64 字符）",
        );
      }
      if (this.mcpRegistry[id]) {
        throw new SkillCenterActionError(409, "mcp_already_exists", `MCP "${id}" 已存在`);
      }
      if (Object.keys(this.mcpRegistry).length >= SKILL_CENTER_MAX_MCPS) {
        throw new SkillCenterActionError(
          409,
          "mcp_limit_reached",
          `已达到独立 MCP 数量上限（${SKILL_CENTER_MAX_MCPS}）`,
        );
      }
      const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
      if (!name) {
        throw new SkillCenterActionError(400, "mcp_name_required", "请提供 MCP 服务名称");
      }

      const def = validateMcpInputDef(input);
      const secretPatch: Record<string, string | null> = {};
      for (const [k, v] of Object.entries(asRecord(input.secrets))) {
        if (typeof v === "string" && v !== "") {
          if (v.length > 4096) {
            throw new SkillCenterActionError(400, "mcp_secret_too_long", `凭据 ${k} 超出长度限制`);
          }
          secretPatch[k] = v;
        }
      }
      if (Object.keys(secretPatch).length > 0) {
        const keys = await this.secretStore.updateSecrets(id, secretPatch, []);
        this.configuredMcpSecretKeys.set(id, keys);
        this.cachedMcpSecrets.set(id, await this.secretStore.getSecrets(id));
      } else {
        this.configuredMcpSecretKeys.set(id, []);
        this.cachedMcpSecrets.set(id, {});
      }

      const nowIso = new Date(this.now()).toISOString();
      this.mcpRegistry[id] = {
        id,
        name,
        def,
        enabled: input.enabled !== false,
        runtimes: normalizeMcpRuntimes(input.runtimes),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await this.persistMcpRegistry();
      const views = await this.listMcpServers();
      return views.find((item) => item.origin === "center" && item.id === id)!;
    });
  }

  async updateMcpServer(
    mcpId: string,
    input: {
      name?: string;
      transport?: unknown;
      command?: unknown;
      args?: unknown;
      cwd?: unknown;
      env?: unknown;
      url?: unknown;
      headers?: unknown;
      secrets?: Record<string, unknown>;
      clearSecrets?: string[];
      enabled?: boolean;
      runtimes?: unknown;
    },
  ): Promise<SkillCenterMcpView> {
    return this.withMutationLock(async () => {
      await this.ensureInitialized();
      const entry = this.mcpRegistry[mcpId];
      if (!entry) {
        throw new SkillCenterActionError(404, "mcp_not_found", `未找到独立 MCP "${mcpId}"`);
      }

      if (typeof input.name === "string" && input.name.trim()) {
        entry.name = input.name.trim().slice(0, 80);
      }

      const hasDefFields =
        input.transport !== undefined
        || input.command !== undefined
        || input.args !== undefined
        || input.cwd !== undefined
        || input.env !== undefined
        || input.url !== undefined
        || input.headers !== undefined;

      if (hasDefFields) {
        const mergedInput = {
          transport: input.transport ?? entry.def.transport,
          command: input.command ?? (entry.def.transport === "stdio" ? entry.def.command : undefined),
          args: input.args ?? (entry.def.transport === "stdio" ? entry.def.args : undefined),
          cwd: input.cwd ?? (entry.def.transport === "stdio" ? entry.def.cwd : undefined),
          env: input.env ?? (entry.def.transport === "stdio" ? entry.def.env : undefined),
          url: input.url ?? (entry.def.transport !== "stdio" ? entry.def.url : undefined),
          headers: input.headers ?? (entry.def.transport !== "stdio" ? entry.def.headers : undefined),
        };
        entry.def = validateMcpInputDef(mergedInput);
      }

      const secretPatch: Record<string, string | null> = {};
      for (const [k, v] of Object.entries(asRecord(input.secrets))) {
        if (v === null || v === "") {
          secretPatch[k] = null;
        } else if (typeof v === "string") {
          if (v.length > 4096) {
            throw new SkillCenterActionError(400, "mcp_secret_too_long", `凭据 ${k} 超出长度限制`);
          }
          secretPatch[k] = v;
        }
      }
      const clearKeys = Array.isArray(input.clearSecrets)
        ? input.clearSecrets.filter((k): k is string => typeof k === "string")
        : [];
      if (Object.keys(secretPatch).length > 0 || clearKeys.length > 0) {
        const keys = await this.secretStore.updateSecrets(mcpId, secretPatch, clearKeys);
        this.configuredMcpSecretKeys.set(mcpId, keys);
        this.cachedMcpSecrets.set(mcpId, await this.secretStore.getSecrets(mcpId));
      }

      if (typeof input.enabled === "boolean") {
        entry.enabled = input.enabled;
      }
      if (input.runtimes !== undefined) {
        entry.runtimes = normalizeMcpRuntimes(input.runtimes);
      }
      entry.updatedAt = new Date(this.now()).toISOString();
      await this.persistMcpRegistry();
      const views = await this.listMcpServers();
      return views.find((item) => item.origin === "center" && item.id === mcpId)!;
    });
  }

  async testMcpServer(mcpId: string): Promise<McpTestResult> {
    await this.ensureInitialized();
    const entry = this.mcpRegistry[mcpId];
    if (!entry) {
      throw new SkillCenterActionError(404, "mcp_not_found", `未找到独立 MCP "${mcpId}"`);
    }
    const secrets = this.cachedMcpSecrets.get(mcpId) ?? {};
    return testMcpConnectivity(entry.def, secrets, {
      gatewayPort: this.gatewayPort,
      timeoutMs: this.mcpTestTimeoutMs,
      fetchImpl: this.fetchImpl,
      dnsLookup: this.dnsLookup,
      now: this.now,
    });
  }

  async deleteMcpServer(mcpId: string): Promise<{ ok: true; id: string }> {
    return this.withMutationLock(async () => {
      await this.ensureInitialized();
      if (!this.mcpRegistry[mcpId]) {
        throw new SkillCenterActionError(404, "mcp_not_found", `未找到独立 MCP "${mcpId}"`);
      }
      delete this.mcpRegistry[mcpId];
      this.configuredMcpSecretKeys.delete(mcpId);
      this.cachedMcpSecrets.delete(mcpId);
      await this.secretStore.deleteSecrets(mcpId);
      await this.persistMcpRegistry();
      return { ok: true, id: mcpId };
    });
  }

  /**
   * 原子将 V1 插件内嵌 Skills / MCP 迁移到独立技能中心（任一步失败完整回滚目标文件，保留原插件状态）。
   */
  async migrateFromPlugin(
    pluginId: string,
    options: { skills?: boolean; mcpServers?: boolean } = {},
  ): Promise<{
    ok: true;
    pluginId: string;
    migratedSkills: string[];
    migratedMcpServers: string[];
  }> {
    if (!this.userPluginManager) {
      throw new SkillCenterActionError(500, "plugin_manager_unavailable", "未绑定插件管理器，无法迁移");
    }

    return this.withMutationLock(async () => {
      await this.ensureInitialized();
      const snap = await this.userPluginManager!.getPluginForMigration(pluginId);

      const shouldMigrateSkills =
        options.skills !== false && !snap.migratedCapabilities?.skills && snap.skills.length > 0;
      const shouldMigrateMcps =
        options.mcpServers !== false
        && !snap.migratedCapabilities?.mcpServers
        && Object.keys(snap.mcpServers).length > 0;

      if (!shouldMigrateSkills && !shouldMigrateMcps) {
        return {
          ok: true,
          pluginId,
          migratedSkills: [],
          migratedMcpServers: [],
        };
      }

      if (shouldMigrateSkills && Object.keys(this.skillsRegistry).length + snap.skills.length > SKILL_CENTER_MAX_SKILLS) {
        throw new SkillCenterActionError(409, "skill_limit_reached", "迁移后独立 Skill 数量将超过上限（200）");
      }
      const mcpKeys = Object.keys(snap.mcpServers);
      if (shouldMigrateMcps && Object.keys(this.mcpRegistry).length + mcpKeys.length > SKILL_CENTER_MAX_MCPS) {
        throw new SkillCenterActionError(409, "mcp_limit_reached", "迁移后独立 MCP 数量将超过上限（64）");
      }

      const createdSkillIds: string[] = [];
      const createdSkillDirs: string[] = [];
      const createdMcpIds: string[] = [];
      const secretKeys = new Set(Object.keys(snap.secrets));
      const nowIso = new Date(this.now()).toISOString();

      try {
        if (shouldMigrateSkills) {
          for (const skill of snap.skills) {
            const bytes = await computeDirectoryBytes(skill.dirPath);
            if (bytes > SKILL_CENTER_MAX_SKILL_BYTES) {
              throw new SkillCenterActionError(
                413,
                "skill_too_large",
                `插件 Skill "${skill.name}" 体积超出 2MB 上限`,
              );
            }
            const baseId = normalizeSkillOrMcpId(`${pluginId}-${skill.name}`, "skill");
            let skillId = baseId;
            let suffix = 2;
            while (this.skillsRegistry[skillId]) {
              skillId = normalizeSkillOrMcpId(`${baseId.slice(0, 56)}-${suffix++}`, "skill");
            }
            const targetDir = path.join(this.skillsDir, skillId);
            await fs.cp(skill.dirPath, targetDir, { recursive: true, verbatimSymlinks: true });
            createdSkillDirs.push(targetDir);
            this.skillsRegistry[skillId] = {
              id: skillId,
              name: skill.name,
              description: `从插件 ${pluginId} 迁移`,
              source: "migrated",
              migratedFromPluginId: pluginId,
              enabled: true,
              bindings: { scope: "global" },
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            createdSkillIds.push(skillId);
          }
        }

        if (shouldMigrateMcps) {
          for (const [serverKey, def] of Object.entries(snap.mcpServers)) {
            const baseMcpId = normalizeSkillOrMcpId(`${pluginId}-${serverKey}`, "mcp");
            let mcpId = baseMcpId;
            let suffix = 2;
            while (this.mcpRegistry[mcpId]) {
              mcpId = normalizeSkillOrMcpId(`${baseMcpId.slice(0, 56)}-${suffix++}`, "mcp");
            }

            let convertedDef: UserPluginMcpServerDef;
            if (def.transport === "stdio") {
              const args = def.args.map((a) => rewritePluginTemplateToSkillCenter(a, snap.publicSettings, secretKeys));
              const env: Record<string, string> = {};
              if (def.env) {
                for (const [ek, ev] of Object.entries(def.env)) {
                  env[ek] = rewritePluginTemplateToSkillCenter(ev, snap.publicSettings, secretKeys);
                }
              }
              convertedDef = {
                transport: "stdio",
                command: def.command,
                args,
                ...(Object.keys(env).length > 0 ? { env } : {}),
                ...(def.cwd ? { cwd: def.cwd } : {}),
              };
            } else {
              const url = rewritePluginTemplateToSkillCenter(def.url, snap.publicSettings, secretKeys);
              const headers: Record<string, string> = {};
              if (def.headers) {
                for (const [hk, hv] of Object.entries(def.headers)) {
                  headers[hk] = rewritePluginTemplateToSkillCenter(hv, snap.publicSettings, secretKeys);
                }
              }
              convertedDef = {
                transport: def.transport,
                url,
                ...(Object.keys(headers).length > 0 ? { headers } : {}),
              };
            }

            createdMcpIds.push(mcpId);
            if (Object.keys(snap.secrets).length > 0) {
              const keys = await this.secretStore.updateSecrets(mcpId, snap.secrets, []);
              this.configuredMcpSecretKeys.set(mcpId, keys);
              this.cachedMcpSecrets.set(mcpId, await this.secretStore.getSecrets(mcpId));
            } else {
              this.configuredMcpSecretKeys.set(mcpId, []);
              this.cachedMcpSecrets.set(mcpId, {});
            }

            this.mcpRegistry[mcpId] = {
              id: mcpId,
              name: `${pluginId} · ${serverKey}`,
              def: convertedDef,
              enabled: true,
              runtimes: [...ALL_SKILL_TARGET_RUNTIMES],
              migratedFromPluginId: pluginId,
              migratedFromServerKey: serverKey,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
          }
        }

        await this.syncAllProjectionsUnlocked();
        await this.persistSkillsRegistry();
        await this.persistMcpRegistry();
        await this.userPluginManager!.markCapabilitiesMigrated(pluginId, {
          ...(shouldMigrateSkills ? { skills: true } : {}),
          ...(shouldMigrateMcps ? { mcpServers: true } : {}),
        });

        return {
          ok: true,
          pluginId,
          migratedSkills: createdSkillIds,
          migratedMcpServers: createdMcpIds,
        };
      } catch (error) {
        // 原子回滚：任何一步失败都清除已创建的技能目录、配置、投影软链及独立密文
        for (const id of createdSkillIds) {
          delete this.skillsRegistry[id];
        }
        await this.syncAllProjectionsUnlocked().catch(() => undefined);
        for (const dir of createdSkillDirs) {
          await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
        }
        for (const mcpId of createdMcpIds) {
          delete this.mcpRegistry[mcpId];
          this.configuredMcpSecretKeys.delete(mcpId);
          this.cachedMcpSecrets.delete(mcpId);
          await this.secretStore.deleteSecrets(mcpId).catch(() => undefined);
        }
        await this.persistSkillsRegistry().catch(() => undefined);
        await this.persistMcpRegistry().catch(() => undefined);
        invalidateTaskBotSkillsCache();
        throw error;
      }
    });
  }

  /** 返回所有已启用的独立 MCP 原始定义（供 RuntimeCapabilityAggregator 汇总注入，支持新旧 runtime 别名）。 */
  getActiveMcpEntries(runtime?: SkillRuntimeName): ActiveCenterMcpEntry[] {
    const requestedRuntimes = runtime ? expandRuntimeAlias(runtime) : [];
    const out: ActiveCenterMcpEntry[] = [];
    for (const id of Object.keys(this.mcpRegistry).sort()) {
      const entry = this.mcpRegistry[id]!;
      if (!entry.enabled) continue;
      if (
        requestedRuntimes.length > 0
        && !requestedRuntimes.some((r) => entry.runtimes.includes(r))
      ) {
        continue;
      }
      out.push({
        id: entry.id,
        runtimeName: `mcp_${entry.id}`,
        def: entry.def,
        secrets: this.cachedMcpSecrets.get(entry.id) ?? {},
        runtimes: entry.runtimes,
      });
    }
    return out;
  }

  /** 返回当前激活的独立 MCP ID 集合（小写，用于检测是否遮蔽旧插件 MCP）。 */
  getActiveMcpIdSet(): Set<string> {
    const set = new Set<string>();
    for (const entry of Object.values(this.mcpRegistry)) {
      if (entry.enabled) {
        set.add(entry.id.toLowerCase());
      }
    }
    return set;
  }

  /** 返回匹配指定过滤条件的独立技能清单（供聚合器查询）。 */
  getActiveSkillsForFilter(
    filter: {
      runtime?: SkillRuntimeName;
      botId?: string;
      groupId?: string;
      projectId?: string;
    } = {},
  ): PersistedCenterSkillEntry[] {
    const requestedRuntimes = filter.runtime ? expandRuntimeAlias(filter.runtime) : [];
    const out: PersistedCenterSkillEntry[] = [];
    for (const id of Object.keys(this.skillsRegistry).sort()) {
      const entry = this.skillsRegistry[id]!;
      if (!entry.enabled) continue;
      if (
        requestedRuntimes.length > 0
        && entry.bindings.runtimes
        && entry.bindings.runtimes.length > 0
        && !requestedRuntimes.some((r) => entry.bindings.runtimes!.includes(r))
      ) {
        continue;
      }
      if (entry.bindings.scope === "scoped") {
        if (filter.botId && entry.bindings.botIds?.length && !entry.bindings.botIds.includes(filter.botId)) {
          continue;
        }
        if (filter.groupId && entry.bindings.groupIds?.length && !entry.bindings.groupIds.includes(filter.groupId)) {
          continue;
        }
        if (filter.projectId && entry.bindings.projectIds?.length && !entry.bindings.projectIds.includes(filter.projectId)) {
          continue;
        }
      }
      out.push(entry);
    }
    return out;
  }

  /** 将用户配置中的 `${secrets.*}` 替换为真实凭据，兼容 `${settings.*}` 为空保护。 */
  resolveTemplate(template: string, secrets: Record<string, string>): string {
    return interpolateMcpSecrets(interpolateSettingsTemplate(template, {}, secrets), secrets);
  }

  private async syncAllProjectionsUnlocked(runtime?: SkillTargetRuntime): Promise<{
    syncedAt: string;
    skillCount: number;
  }> {
    this.localAdoption.invalidateCache();
    return this.projectionCoordinator.syncNow(this.getSkillProjectionInputs(), {
      runtime,
    });
  }

  private async loadSkillsRegistry(): Promise<boolean> {
    let needsUpgrade = false;
    try {
      const raw = await fs.readFile(this.skillsRegistryPath, "utf8");
      const parsed = JSON.parse(raw) as {
        version?: number;
        skills?: Record<string, PersistedCenterSkillEntry>;
      };
      if (parsed?.version !== 2) {
        needsUpgrade = true;
      }
      const next: Record<string, PersistedCenterSkillEntry> = {};
      if (parsed?.skills && typeof parsed.skills === "object") {
        for (const [id, entry] of Object.entries(parsed.skills)) {
          if (!SKILL_CENTER_ID_RE.test(id) || !entry || typeof entry !== "object") continue;
          next[id] = {
            ...entry,
            id,
            source: normalizePersistedSkillSource(entry.source),
            bindings: normalizeSkillBindings(entry.bindings),
          };
        }
      }
      this.skillsRegistry = next;
    } catch {
      this.skillsRegistry = {};
    }
    return needsUpgrade;
  }

  private async persistSkillsRegistry(): Promise<void> {
    await writeJsonAtomic(this.skillsRegistryPath, {
      version: 2,
      skills: this.skillsRegistry,
    });
  }

  private async loadMcpRegistry(): Promise<void> {
    try {
      const raw = await fs.readFile(this.mcpRegistryPath, "utf8");
      const parsed = JSON.parse(raw) as { servers?: Record<string, PersistedCenterMcpEntry> };
      const next: Record<string, PersistedCenterMcpEntry> = {};
      if (parsed?.servers && typeof parsed.servers === "object") {
        for (const [id, entry] of Object.entries(parsed.servers)) {
          if (!SKILL_CENTER_ID_RE.test(id) || !entry || typeof entry !== "object" || !entry.def) continue;
          next[id] = {
            ...entry,
            id,
            runtimes: normalizeMcpRuntimes(entry.runtimes),
          };
        }
      }
      this.mcpRegistry = next;
    } catch {
      this.mcpRegistry = {};
    }
  }

  private async persistMcpRegistry(): Promise<void> {
    await writeJsonAtomic(this.mcpRegistryPath, {
      version: 1,
      servers: this.mcpRegistry,
    });
  }
}
