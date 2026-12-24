import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import {
  USER_PLUGIN_ID_RE,
  parseSemver,
  type PluginCapabilityId,
  type PluginExecutionProfile,
  PLUGIN_CAPABILITY_IDS,
} from "./manifest.js";
import {
  PluginNetworkGuardError,
  assertSafePluginNetworkUrl,
  parseAllowedPluginHostsFromEnv,
  type NetworkGuardDnsLookup,
} from "./network-guard.js";
import type { GitCloneExecutor } from "./git-installer.js";
import { validateGitRef, validateGitRepoUrl } from "./git-installer.js";

const execFileAsync = promisify(execFile);

export const MARKETPLACE_MAX_SOURCES = 10;
export const MARKETPLACE_MAX_BYTES = 2 * 1024 * 1024;
export const MARKETPLACE_MAX_ENTRIES = 500;
export const MARKETPLACE_CACHE_TTL_MS = 15 * 60 * 1000;
export const MARKETPLACE_FETCH_TIMEOUT_MS = 10_000;
export const OFFICIAL_MARKETPLACE_ID = "rcodex-official";

const OFFICIAL_MARKETPLACE_DEFAULT_URL =
  "https://raw.githubusercontent.com/rcodex-lab/rcodex-plugins/main/marketplace.json";
const MARKETPLACE_FILE_NAME = "marketplaces.json";
const MARKETPLACE_CACHE_DIR = "marketplaces";
const VALID_MARKETPLACE_ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const CAPABILITY_SET = new Set<string>(PLUGIN_CAPABILITY_IDS);

export class MarketplaceError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "MarketplaceError";
  }
}

export interface MarketplacePluginEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  category: string;
  tags: string[];
  profile: PluginExecutionProfile;
  capabilities: PluginCapabilityId[];
  contributesSummary: string[];
  repoUrl: string;
  ref?: string;
  engines?: { gateway?: string };
  verified: boolean;
  minPluginApi?: number;
  marketplaceId: string;
  marketplaceName: string;
}

export interface MarketplaceCatalogDocument {
  schemaVersion: 1;
  id: string;
  name: string;
  description?: string;
  maintainer?: string;
  updatedAt?: string;
  plugins: MarketplacePluginEntry[];
}

export interface MarketplaceSourceView {
  id: string;
  name: string;
  description?: string;
  url: string;
  ref?: string;
  builtin: boolean;
  pluginCount: number;
  cachedAt?: string;
  stale: boolean;
  lastError?: string;
}

interface PersistedMarketplaceSub {
  id: string;
  name: string;
  url: string;
  ref?: string;
  builtin: boolean;
  addedAt: string;
}

interface PersistedMarketplacesFile {
  version: 1;
  subscriptions: PersistedMarketplaceSub[];
}

interface PersistedMarketCacheFile {
  version: 1;
  cachedAt: string;
  lastError?: string;
  catalog: MarketplaceCatalogDocument;
}

export interface MarketplaceServiceOptions {
  stateDir: string;
  officialCatalog?: MarketplaceCatalogDocument;
  officialUrl?: string;
  fetchImpl?: typeof fetch;
  dnsLookup?: NetworkGuardDnsLookup;
  gitCloneExecutor?: GitCloneExecutor;
  allowedHosts?: string[];
  allowUnverified?: boolean;
  cacheTtlMs?: number;
  now?: () => number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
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

async function readResponseWithByteLimit(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new MarketplaceError(413, "marketplace_too_large", "市场索引文件超出 2MB 上限");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

function slugifyMarketId(rawName: string): string {
  const base = rawName
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (base.length >= 2 && VALID_MARKETPLACE_ID_RE.test(base)) {
    return base;
  }
  return `market-${randomBytes(4).toString("hex")}`;
}

function buildDefaultOfficialCatalog(): MarketplaceCatalogDocument {
  return {
    schemaVersion: 1,
    id: OFFICIAL_MARKETPLACE_ID,
    name: "rCodex 官方精选市场",
    description: "官方维护与安全审核的精选插件目录",
    maintainer: "rcodex-lab",
    updatedAt: "2026-12-09T00:00:00Z",
    plugins: [],
  };
}

function parseCatalogDocument(
  raw: unknown,
  marketId: string,
  marketNameFallback: string,
  isOfficialMarket: boolean,
): MarketplaceCatalogDocument {
  if (!isRecord(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.plugins)) {
    throw new MarketplaceError(400, "marketplace_invalid", "marketplace.json 必须包含 schemaVersion: 1 与 plugins 数组");
  }
  if (raw.plugins.length > MARKETPLACE_MAX_ENTRIES) {
    throw new MarketplaceError(
      400,
      "marketplace_too_many_entries",
      `单个市场条目数超出上限（${MARKETPLACE_MAX_ENTRIES}）`,
    );
  }

  const name = typeof raw.name === "string" && raw.name.trim()
    ? raw.name.trim().slice(0, 80)
    : marketNameFallback;
  const description = typeof raw.description === "string" ? raw.description.trim().slice(0, 300) : undefined;
  const maintainer = typeof raw.maintainer === "string" ? raw.maintainer.trim().slice(0, 80) : undefined;
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt.trim().slice(0, 64) : undefined;

  const plugins: MarketplacePluginEntry[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < raw.plugins.length; i += 1) {
    const item = raw.plugins[i];
    if (!isRecord(item)) {
      throw new MarketplaceError(400, "marketplace_entry_invalid", `plugins[${i}] 必须为对象`);
    }
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id || !USER_PLUGIN_ID_RE.test(id)) {
      throw new MarketplaceError(400, "marketplace_entry_invalid", `plugins[${i}].id 格式非法`);
    }
    if (seenIds.has(id)) {
      throw new MarketplaceError(400, "marketplace_entry_duplicate", `市场存在重复插件 ID: ${id}`);
    }
    seenIds.add(id);

    const pName = typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 80) : id;
    const version = typeof item.version === "string" ? item.version.trim() : "";
    if (!version || !parseSemver(version)) {
      throw new MarketplaceError(400, "marketplace_entry_invalid", `plugins[${i}].version 非法`);
    }
    const pDesc = typeof item.description === "string" ? item.description.trim().slice(0, 300) : "";
    const category = typeof item.category === "string" && item.category.trim()
      ? item.category.trim().toLowerCase().slice(0, 40)
      : "general";
    const tags = Array.isArray(item.tags)
      ? item.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0).slice(0, 12).map((t) => t.trim().slice(0, 32))
      : [];
    const profile: PluginExecutionProfile =
      item.profile === "sandboxed-ui" || item.profile === "worker" || item.profile === "data-only"
        ? item.profile
        : "data-only";
    const capabilities = Array.isArray(item.capabilities)
      ? item.capabilities.filter((c): c is PluginCapabilityId => typeof c === "string" && CAPABILITY_SET.has(c))
      : [];
    const contributesSummary = Array.isArray(item.contributesSummary)
      ? item.contributesSummary.filter((s): s is string => typeof s === "string").slice(0, 16)
      : [];

    const rawRepoUrl = typeof item.repoUrl === "string" ? item.repoUrl.trim() : "";
    const repoUrl = validateGitRepoUrl(rawRepoUrl);
    const ref = typeof item.ref === "string" ? validateGitRef(item.ref) : undefined;
    const engines = isRecord(item.engines) && typeof item.engines.gateway === "string"
      ? { gateway: item.engines.gateway.trim() }
      : undefined;

    plugins.push({
      id,
      name: pName,
      version,
      description: pDesc,
      category,
      tags,
      profile,
      capabilities,
      contributesSummary,
      repoUrl,
      ...(ref ? { ref } : {}),
      ...(engines ? { engines } : {}),
      // 只有官方市场显式 verified: true 才授予 verified 徽标，第三方市场统一降级为 community。
      verified: isOfficialMarket && item.verified === true,
      ...(typeof item.minPluginApi === "number" ? { minPluginApi: item.minPluginApi } : {}),
      marketplaceId: marketId,
      marketplaceName: name,
    });
  }

  return {
    schemaVersion: 1,
    id: marketId,
    name,
    ...(description ? { description } : {}),
    ...(maintainer ? { maintainer } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    plugins,
  };
}

/**
 * Orca 式 Git 社区插件市场管理：
 * 支持内置官方源 + 第三方订阅源、SSRF 校验、15 分钟缓存、Single-Flight 并发刷新、离线降级及跨源分页检索。
 */
export class UserPluginMarketplaceService {
  private readonly registryPath: string;
  private readonly cacheDir: string;
  private readonly officialCatalog: MarketplaceCatalogDocument;
  private readonly officialUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly hasCustomFetch: boolean;
  private readonly dnsLookup?: NetworkGuardDnsLookup;
  private readonly gitCloneExecutor?: GitCloneExecutor;
  private readonly allowedHosts?: string[];
  private readonly allowUnverifiedOverride?: boolean;
  private readonly cacheTtlMs: number;
  private readonly now: () => number;

  private subscriptions = new Map<string, PersistedMarketplaceSub>();
  private caches = new Map<string, PersistedMarketCacheFile>();
  private refreshInFlight = new Map<string, Promise<MarketplaceSourceView>>();
  private initialized = false;

  constructor(options: MarketplaceServiceOptions) {
    this.registryPath = path.join(options.stateDir, MARKETPLACE_FILE_NAME);
    this.cacheDir = path.join(options.stateDir, MARKETPLACE_CACHE_DIR);
    this.officialCatalog = options.officialCatalog ?? buildDefaultOfficialCatalog();
    this.officialUrl = options.officialUrl ?? OFFICIAL_MARKETPLACE_DEFAULT_URL;
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.dnsLookup = options.dnsLookup;
    this.gitCloneExecutor = options.gitCloneExecutor;
    this.allowedHosts = options.allowedHosts;
    this.allowUnverifiedOverride = options.allowUnverified;
    this.cacheTtlMs = options.cacheTtlMs ?? MARKETPLACE_CACHE_TTL_MS;
    this.now = options.now ?? Date.now;
  }

  isUnverifiedAllowed(): boolean {
    if (this.allowUnverifiedOverride !== undefined) {
      return this.allowUnverifiedOverride;
    }
    const envVal = process.env.RCODEX_PLUGIN_ALLOW_UNVERIFIED?.trim().toLowerCase();
    return envVal !== "false" && envVal !== "0";
  }

  getAllowedHosts(): string[] {
    return this.allowedHosts ?? parseAllowedPluginHostsFromEnv();
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    await fs.mkdir(this.cacheDir, { recursive: true, mode: 0o700 });
    await this.loadSubscriptions();

    if (!this.subscriptions.has(OFFICIAL_MARKETPLACE_ID)) {
      this.subscriptions.set(OFFICIAL_MARKETPLACE_ID, {
        id: OFFICIAL_MARKETPLACE_ID,
        name: this.officialCatalog.name,
        url: this.officialUrl,
        builtin: true,
        addedAt: new Date(this.now()).toISOString(),
      });
      await this.persistSubscriptions();
    }

    for (const sub of this.subscriptions.values()) {
      await this.loadCacheFile(sub.id);
    }
    if (!this.caches.has(OFFICIAL_MARKETPLACE_ID)) {
      this.caches.set(OFFICIAL_MARKETPLACE_ID, {
        version: 1,
        cachedAt: new Date(this.now()).toISOString(),
        catalog: this.officialCatalog,
      });
    }
    this.initialized = true;
  }

  listMarketplaces(): MarketplaceSourceView[] {
    const out: MarketplaceSourceView[] = [];
    for (const sub of this.subscriptions.values()) {
      out.push(this.buildSourceView(sub));
    }
    return out.sort((a, b) => (a.builtin === b.builtin ? a.id.localeCompare(b.id) : a.builtin ? -1 : 1));
  }

  async subscribe(input: { name?: string; url: string; ref?: string }): Promise<MarketplaceSourceView> {
    await this.initialize();
    if (this.subscriptions.size >= MARKETPLACE_MAX_SOURCES) {
      throw new MarketplaceError(
        409,
        "marketplace_limit_reached",
        `已达到订阅市场源数量上限（${MARKETPLACE_MAX_SOURCES}）`,
      );
    }

    const rawUrl = typeof input.url === "string" ? input.url.trim() : "";
    if (!rawUrl || rawUrl.length > 512) {
      throw new MarketplaceError(400, "marketplace_url_invalid", "市场地址不能为空且不超过 512 字符");
    }
    const ref = validateGitRef(input.ref);

    // 验证协议（仅 HTTPS，或 .git SSH 仅当 gitCloneExecutor 支持时允许）与主机/SSRF 白名单
    const allowedHosts = this.getAllowedHosts();
    if (rawUrl.endsWith(".git") || rawUrl.startsWith("ssh://") || rawUrl.startsWith("git@")) {
      validateGitRepoUrl(rawUrl, { allowedHosts });
    } else {
      await assertSafePluginNetworkUrl(rawUrl, {
        allowHttp: false,
        allowedHosts,
        dnsLookup: this.dnsLookup,
        skipDnsOnUnresolvedWhenMocked: this.hasCustomFetch && !this.dnsLookup,
      });
    }

    const tempSub: PersistedMarketplaceSub = {
      id: slugifyMarketId(input.name?.trim() || new URL(rawUrl.startsWith("git@") ? `https://${rawUrl.slice(4).replace(":", "/")}` : rawUrl).pathname),
      name: input.name?.trim().slice(0, 80) || "社区插件市场",
      url: rawUrl,
      ...(ref ? { ref } : {}),
      builtin: false,
      addedAt: new Date(this.now()).toISOString(),
    };

    const existingSameUrl = Array.from(this.subscriptions.values()).find((item) => item.url === rawUrl);
    if (existingSameUrl) {
      throw new MarketplaceError(409, "marketplace_already_subscribed", `已订阅市场 "${existingSameUrl.name}"`);
    }

    // 避免 ID 碰撞
    let finalId = tempSub.id;
    let suffix = 2;
    while (this.subscriptions.has(finalId)) {
      finalId = `${tempSub.id.slice(0, 40)}-${suffix++}`;
    }
    tempSub.id = finalId;

    // 首次订阅必须成功拉取并校验 marketplace.json 格式
    const catalog = await this.fetchCatalogStrict(tempSub);
    tempSub.name = input.name?.trim().slice(0, 80) || catalog.name;
    this.subscriptions.set(finalId, tempSub);
    const cacheRecord: PersistedMarketCacheFile = {
      version: 1,
      cachedAt: new Date(this.now()).toISOString(),
      catalog,
    };
    this.caches.set(finalId, cacheRecord);
    await this.persistCacheFile(finalId, cacheRecord);
    await this.persistSubscriptions();
    return this.buildSourceView(tempSub);
  }

  async refreshMarketplace(marketId: string): Promise<MarketplaceSourceView> {
    await this.initialize();
    const sub = this.subscriptions.get(marketId);
    if (!sub) {
      throw new MarketplaceError(404, "marketplace_not_found", `未找到市场源 "${marketId}"`);
    }

    // 单源 single-flight：并发刷新复用同一个进行中的 Promise
    const existingPromise = this.refreshInFlight.get(marketId);
    if (existingPromise) {
      return existingPromise;
    }

    const task = (async () => {
      try {
        const catalog = await this.fetchCatalogStrict(sub);
        const cacheRecord: PersistedMarketCacheFile = {
          version: 1,
          cachedAt: new Date(this.now()).toISOString(),
          catalog,
        };
        this.caches.set(marketId, cacheRecord);
        await this.persistCacheFile(marketId, cacheRecord);
        return this.buildSourceView(sub);
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        const prevCache = this.caches.get(marketId);
        if (prevCache) {
          const degraded: PersistedMarketCacheFile = {
            ...prevCache,
            lastError: errMsg,
          };
          this.caches.set(marketId, degraded);
          await this.persistCacheFile(marketId, degraded).catch(() => undefined);
          return this.buildSourceView(sub);
        }
        throw error;
      } finally {
        this.refreshInFlight.delete(marketId);
      }
    })();

    this.refreshInFlight.set(marketId, task);
    return task;
  }

  async unsubscribe(marketId: string): Promise<{ ok: true; marketId: string }> {
    await this.initialize();
    const sub = this.subscriptions.get(marketId);
    if (!sub) {
      throw new MarketplaceError(404, "marketplace_not_found", `未找到市场源 "${marketId}"`);
    }
    if (sub.builtin) {
      throw new MarketplaceError(403, "marketplace_builtin_protected", "内置官方市场不允许取消订阅");
    }
    this.subscriptions.delete(marketId);
    this.caches.delete(marketId);
    await fs.rm(this.cachePathFor(marketId), { force: true }).catch(() => undefined);
    await this.persistSubscriptions();
    return { ok: true, marketId };
  }

  async searchCatalog(query: {
    q?: string;
    category?: string;
    profile?: string;
    marketId?: string;
    page?: number;
    pageSize?: number;
  } = {}): Promise<{
    items: MarketplacePluginEntry[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
    markets: MarketplaceSourceView[];
  }> {
    await this.initialize();
    const targetSubs = query.marketId
      ? [this.subscriptions.get(query.marketId)].filter((s): s is PersistedMarketplaceSub => Boolean(s))
      : Array.from(this.subscriptions.values());

    // 若缓存过期（> 15min），最佳努力触发单源去重刷新；若远端不可达自动保留旧缓存并标 stale
    const nowMs = this.now();
    await Promise.all(
      targetSubs.map(async (sub) => {
        const cache = this.caches.get(sub.id);
        const cachedAtMs = cache ? Date.parse(cache.cachedAt) : Number.NaN;
        const expired = !Number.isFinite(cachedAtMs) || nowMs - cachedAtMs >= this.cacheTtlMs;
        if (!expired) return;
        // 内置官方源在无自定义 fetch 且缓存刚由构造器初始化时已刷新过或可按 TTL 尝试刷新
        if (sub.id === OFFICIAL_MARKETPLACE_ID && !this.hasCustomFetch && cache && cache.catalog === this.officialCatalog) {
          return;
        }
        await this.refreshMarketplace(sub.id).catch(() => undefined);
      }),
    );

    const allowUnverified = this.isUnverifiedAllowed();
    const keyword = query.q?.trim().toLowerCase() || "";
    const category = query.category?.trim().toLowerCase() || "";
    const profile = query.profile?.trim() || "";

    const aggregated: MarketplacePluginEntry[] = [];
    for (const sub of targetSubs) {
      const cache = this.caches.get(sub.id);
      if (!cache) continue;
      for (const entry of cache.catalog.plugins) {
        if (!allowUnverified && !entry.verified) continue;
        if (category && entry.category !== category) continue;
        if (profile && entry.profile !== profile) continue;
        if (keyword) {
          const hay = `${entry.id} ${entry.name} ${entry.description} ${entry.tags.join(" ")}`.toLowerCase();
          if (!hay.includes(keyword)) continue;
        }
        aggregated.push(entry);
      }
    }

    const pageSize = Math.max(1, Math.min(100, Math.trunc(query.pageSize ?? 24) || 24));
    const total = aggregated.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Math.trunc(query.page ?? 1) || 1));
    const start = (page - 1) * pageSize;

    return {
      items: aggregated.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      totalPages,
      markets: this.listMarketplaces(),
    };
  }

  findCatalogPlugin(
    pluginId: string,
    marketplaceId?: string,
  ): MarketplacePluginEntry | undefined {
    const subs = marketplaceId
      ? [this.subscriptions.get(marketplaceId)].filter((s): s is PersistedMarketplaceSub => Boolean(s))
      : Array.from(this.subscriptions.values());
    for (const sub of subs) {
      const cache = this.caches.get(sub.id);
      if (!cache) continue;
      const found = cache.catalog.plugins.find((item) => item.id === pluginId);
      if (found) return found;
    }
    return undefined;
  }

  private buildSourceView(sub: PersistedMarketplaceSub): MarketplaceSourceView {
    const cache = this.caches.get(sub.id);
    const cachedAtMs = cache ? Date.parse(cache.cachedAt) : Number.NaN;
    const expired = !Number.isFinite(cachedAtMs) || this.now() - cachedAtMs >= this.cacheTtlMs;
    const stale = Boolean(cache?.lastError || (expired && cache && cache.catalog !== this.officialCatalog));
    return {
      id: sub.id,
      name: sub.name,
      ...(cache?.catalog.description ? { description: cache.catalog.description } : {}),
      url: sub.url,
      ...(sub.ref ? { ref: sub.ref } : {}),
      builtin: sub.builtin,
      pluginCount: cache?.catalog.plugins.length ?? 0,
      ...(cache?.cachedAt ? { cachedAt: cache.cachedAt } : {}),
      stale,
      ...(cache?.lastError ? { lastError: cache.lastError } : {}),
    };
  }

  private async fetchCatalogStrict(sub: PersistedMarketplaceSub): Promise<MarketplaceCatalogDocument> {
    const allowedHosts = this.getAllowedHosts();

    if (sub.url.endsWith(".git") || sub.url.startsWith("ssh://") || sub.url.startsWith("git@")) {
      const text = await this.cloneCatalogViaGit(sub.url, sub.ref, allowedHosts);
      return parseCatalogDocument(JSON.parse(text), sub.id, sub.name, sub.builtin);
    }

    const fetchUrl = this.resolveRawCatalogUrl(sub.url, sub.ref);
    await assertSafePluginNetworkUrl(fetchUrl, {
      allowHttp: false,
      allowedHosts,
      dnsLookup: this.dnsLookup,
      skipDnsOnUnresolvedWhenMocked: this.hasCustomFetch && !this.dnsLookup,
    });

    let response: Response;
    try {
      response = await this.fetchImpl(fetchUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(MARKETPLACE_FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof PluginNetworkGuardError || error instanceof MarketplaceError) throw error;
      throw new MarketplaceError(
        502,
        "marketplace_fetch_failed",
        `拉取市场索引失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (response.status >= 300 && response.status < 400) {
      throw new MarketplaceError(403, "marketplace_redirect_blocked", "安全策略禁止市场请求跨源重定向");
    }
    if (!response.ok) {
      throw new MarketplaceError(502, "marketplace_http_error", `市场返回异常状态: HTTP ${response.status}`);
    }

    const text = await readResponseWithByteLimit(response, MARKETPLACE_MAX_BYTES);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch (error) {
      throw new MarketplaceError(
        400,
        "marketplace_json_invalid",
        `marketplace.json 解析失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return parseCatalogDocument(parsedJson, sub.id, sub.name, sub.builtin);
  }

  private resolveRawCatalogUrl(rawUrl: string, ref?: string): string {
    if (rawUrl.endsWith(".json")) return rawUrl;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.hostname.toLowerCase() === "github.com") {
        const parts = parsed.pathname.split("/").filter(Boolean);
        if (parts.length >= 2) {
          const owner = parts[0]!;
          const repo = parts[1]!.replace(/\.git$/, "");
          const branch = ref || "main";
          return `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/marketplace.json`;
        }
      }
      return `${rawUrl.replace(/\/+$/, "")}/marketplace.json`;
    } catch {
      return rawUrl;
    }
  }

  private async cloneCatalogViaGit(
    repoUrl: string,
    ref: string | undefined,
    allowedHosts: string[],
  ): Promise<string> {
    validateGitRepoUrl(repoUrl, { allowedHosts });
    const staging = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-market-git-"));
    const cloneDir = path.join(staging, "repo");
    const executeGit = this.gitCloneExecutor ?? (async (args: string[], timeoutMs: number) => {
      await execFileAsync("git", args, {
        timeout: timeoutMs,
        maxBuffer: 512 * 1024,
        env: {
          PATH: process.env.PATH ?? "",
          HOME: process.env.HOME ?? "",
          GIT_TERMINAL_PROMPT: "0",
          GIT_ASKPASS: "echo",
        },
      });
    });

    try {
      await executeGit(
        [
          "-c",
          "core.hooksPath=/dev/null",
          "clone",
          "--depth",
          "1",
          "--single-branch",
          "--no-recurse-submodules",
          ...(ref ? ["--branch", ref] : []),
          "--",
          repoUrl,
          cloneDir,
        ],
        MARKETPLACE_FETCH_TIMEOUT_MS,
      );
      const rootReal = await fs.realpath(cloneDir);
      const fileReal = await fs.realpath(path.join(rootReal, "marketplace.json")).catch(() => {
        throw new MarketplaceError(400, "marketplace_missing", "仓库根目录缺少 marketplace.json");
      });
      if (!fileReal.startsWith(rootReal + path.sep)) {
        throw new MarketplaceError(403, "marketplace_symlink_escape", "marketplace.json 禁止越出仓库目录");
      }
      const st = await fs.stat(fileReal);
      if (st.size > MARKETPLACE_MAX_BYTES) {
        throw new MarketplaceError(413, "marketplace_too_large", "marketplace.json 超出 2MB 上限");
      }
      return await fs.readFile(fileReal, "utf8");
    } finally {
      await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private cachePathFor(marketId: string): string {
    return path.join(this.cacheDir, `${marketId}.cache.json`);
  }

  private async loadSubscriptions(): Promise<void> {
    this.subscriptions.clear();
    try {
      const raw = await fs.readFile(this.registryPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedMarketplacesFile>;
      if (!Array.isArray(parsed.subscriptions)) return;
      for (const item of parsed.subscriptions) {
        if (!item || !VALID_MARKETPLACE_ID_RE.test(item.id) || typeof item.url !== "string") continue;
        this.subscriptions.set(item.id, {
          id: item.id,
          name: String(item.name || item.id).slice(0, 80),
          url: item.url,
          ...(typeof item.ref === "string" ? { ref: item.ref } : {}),
          builtin: item.builtin === true,
          addedAt: typeof item.addedAt === "string" ? item.addedAt : new Date(this.now()).toISOString(),
        });
      }
    } catch {
      // 首次初始化无订阅文件
    }
  }

  private async persistSubscriptions(): Promise<void> {
    const payload: PersistedMarketplacesFile = {
      version: 1,
      subscriptions: Array.from(this.subscriptions.values()),
    };
    await writeJsonAtomic(this.registryPath, payload);
  }

  private async loadCacheFile(marketId: string): Promise<void> {
    try {
      const raw = await fs.readFile(this.cachePathFor(marketId), "utf8");
      const parsed = JSON.parse(raw) as PersistedMarketCacheFile;
      if (parsed?.version === 1 && parsed.catalog && Array.isArray(parsed.catalog.plugins)) {
        this.caches.set(marketId, parsed);
      }
    } catch {
      // 缓存未落盘
    }
  }

  private async persistCacheFile(marketId: string, record: PersistedMarketCacheFile): Promise<void> {
    await writeJsonAtomic(this.cachePathFor(marketId), record);
  }
}
