import { randomBytes } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { invalidateTaskBotSkillsCache, type TaskBotSkillBinding } from "../taskbot-skills.js";
import type { TaskBotConfig } from "../taskbot-types.js";
import { MarketplaceSourcesStore } from "./marketplace-sources-store.js";
import { guardUrl, invalid, type SourceOptions } from "./marketplace-source-fetcher.js";
import { marketKey, OFFICIAL, MAX_SOURCES, type SkillMarketplaceSourceView } from "./marketplace-source-types.js";
import { AsyncSemaphore, readResponseTextBounded } from "./marketplace-io.js";
import { SKILL_CENTER_ID_RE } from "./secret-store.js";
import type { PersistedCenterSkillEntry, SkillCenterManager, SkillCenterSkillView } from "./manager.js";
import {
  DEFAULT_SKILL_MARKETPLACE_INDEX_URL,
  parseMarketplaceIndexDocument,
  SKILL_MARKETPLACE_CATEGORIES,
  SKILL_MARKETPLACE_DEFAULT_PAGE_SIZE,
  SKILL_MARKETPLACE_INSTALL_CONCURRENCY,
  SKILL_MARKETPLACE_JOB_MAX_ITEMS,
  SKILL_MARKETPLACE_JOB_TTL_MS,
  SKILL_MARKETPLACE_MAX_PAGE_SIZE,
  SKILL_MARKETPLACE_PREVIEW_LRU_MAX,
  SKILL_MARKETPLACE_PREVIEW_MAX_BYTES,
  SKILL_MARKETPLACE_PREVIEW_TTL_MS,
  SKILL_MARKETPLACE_REMOTE_TIMEOUT_MS,
  type SkillMarketplaceBatchInstallJob,
  type SkillMarketplaceCatalogSource,
  type SkillMarketplaceCategory,
  type SkillMarketplaceIndexDocument,
  type SkillMarketplaceInstallRequest,
  type SkillMarketplaceItem,
  type SkillMarketplaceListQuery,
  type SkillMarketplaceListResponse,
  type SkillMarketplacePreviewResponse,
  type SkillMarketplaceRecommendQuery,
  type SkillMarketplaceRecommendResponse,
  type SkillMarketplaceResolveItem,
  type SkillMarketplaceRole,
  type SkillMarketplaceStarterPackView,
  type SkillMarketplaceUpdateItem,
  type SkillMarketplaceSkillView,
} from "./marketplace-types.js";
import { SkillCenterActionError, normalizeSkillBindings, type SkillBindings } from "./types.js";



export interface MarketplaceTaskBotAccess {
  getBot(botId: string): Promise<Pick<TaskBotConfig, "id" | "name" | "description" | "sourceTemplateId" | "tags" | "skills"> | undefined>;
  updateBotSkills(botId: string, skills: TaskBotSkillBinding[]): Promise<void>;
}

export interface SkillMarketplaceServiceOptions extends SourceOptions {
  manager: SkillCenterManager;
  taskBotAccess?: MarketplaceTaskBotAccess;
  builtinIndexPath?: string;
  remoteIndexUrl?: string;
}

interface ResolvedCatalogState {
  sourcesSummary: SkillMarketplaceSourceView[];
  doc: SkillMarketplaceIndexDocument;
  itemById: ReadonlyMap<string, SkillMarketplaceItem>;
  catalogSource: SkillMarketplaceCatalogSource;
  offline: boolean;
  stale: boolean;
  lastSyncedAt?: string;
}

interface PreviewCacheEntry {
  markdown: string;
  truncated: boolean;
  expiresAt: number;
}

export function resolveBuiltinMarketplacePath(explicitPath?: string): string {
  if (explicitPath?.trim()) return path.resolve(explicitPath.trim());
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(currentDir, "marketplace-builtin.json"),
    path.resolve(currentDir, "..", "..", "src", "skill-center", "marketplace-builtin.json"),
    path.resolve(currentDir, "..", "..", "dist", "skill-center", "marketplace-builtin.json"),
  ];
  for (const candidate of candidates) {
    try {
      if (fsSync.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // 继续尝试下一个候选路径
    }
  }
  return candidates[0]!;
}

const ROLE_TEMPLATE_MAP: Readonly<Record<string, SkillMarketplaceRole>> = {
  "builtin-role-pm": "pm",
  "builtin-role-ux": "ux",
  "builtin-role-ui": "ui",
  "builtin-role-brand": "brand",
  "builtin-role-frontend": "frontend",
  "builtin-role-backend": "backend",
  "builtin-role-architect": "architect",
  "builtin-role-qa": "qa",
  "builtin-role-ops": "ops",
  "builtin-role-writer": "writer",
  "builtin-role-growth": "growth",
};

const ROLE_KEYWORDS: ReadonlyArray<{ role: SkillMarketplaceRole; patterns: string[] }> = [
  { role: "pm", patterns: ["产品", "需求", "prd", "product", "pm", "路线图", "策划"] },
  { role: "ux", patterns: ["交互", "体验", "ux", "信息架构", "原型", "流程"] },
  { role: "ui", patterns: ["视觉", "界面", "设计系统", "ui", "token", "样式"] },
  { role: "brand", patterns: ["品牌", "平面", "海报", "logo", "svg", "brand"] },
  { role: "frontend", patterns: ["前端", "react", "tailwind", "shadcn", "flutter", "css", "frontend", "web"] },
  { role: "backend", patterns: ["后端", "服务端", "api", "rest", "sse", "数据库", "sql", "并发", "backend", "node"] },
  { role: "architect", patterns: ["架构", "契约", "边界", "系统设计", "architect", "tech lead"] },
  { role: "qa", patterns: ["测试", "质量", "回归", "playwright", "e2e", "qa", "单测"] },
  { role: "ops", patterns: ["运维", "发布", "部署", "docker", "nginx", "linux", "systemd", "ops", "ci/cd"] },
  { role: "writer", patterns: ["主笔", "写作", "长文", "文档", "公众号", "润色", "writer", "技术文档"] },
  { role: "growth", patterns: ["增长", "运营", "文案", "小红书", "抖音", "营销", "seo", "growth"] },
];

function inferMatchedRoles(input: {
  roleTemplateId?: string;
  textCorpus: string;
}): SkillMarketplaceRole[] {
  const matched = new Set<SkillMarketplaceRole>();
  const tplKey = input.roleTemplateId?.trim().toLowerCase();
  if (tplKey) {
    if (ROLE_TEMPLATE_MAP[tplKey]) {
      matched.add(ROLE_TEMPLATE_MAP[tplKey]!);
    } else {
      for (const [k, role] of Object.entries(ROLE_TEMPLATE_MAP)) {
        const suffix = k.replace("builtin-role-", "");
        if (tplKey.includes(suffix)) matched.add(role);
      }
    }
  }
  const lower = input.textCorpus.toLowerCase();
  for (const entry of ROLE_KEYWORDS) {
    if (entry.patterns.some((p) => lower.includes(p))) {
      matched.add(entry.role);
    }
  }
  return [...matched];
}

function tokenizeRecommendCorpus(text: string): string[] {
  const rawTokens = text
    .toLowerCase()
    .split(/[\s,，。、:：;；/\\|()（）[\]{}<>'"`!！?？\n\r\t]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  return [...new Set(rawTokens)].slice(0, 64);
}

function isMarketUpdateAvailable(
  item: SkillMarketplaceItem,
  installed: PersistedCenterSkillEntry | undefined,
): boolean {
  if (!installed) return false;
  if (item.installSpec.type === "git") {
    if (item.installSpec.commitSha && installed.installedCommitSha) {
      return item.installSpec.commitSha.toLowerCase() !== installed.installedCommitSha.toLowerCase();
    }
    if (item.version && installed.marketVersion) {
      return item.version !== installed.marketVersion;
    }
    if (item.updatedAt && installed.marketUpdatedAt) {
      return Date.parse(item.updatedAt) > Date.parse(installed.marketUpdatedAt);
    }
    return false;
  }
  if (item.version && installed.marketVersion) {
    return item.version !== installed.marketVersion;
  }
  return false;
}

/**
 * rCodex 技能市场核心编排服务：
 * - L1 内置精选库 + L2 云端聚合索引（ETag + 1h 本地文件缓存 + 离线降级）；
 * - 0ms 内存职能打分推荐、预览 LRU（15m / 64 条）、并发 <= 2 信号量与有界批量安装 Job；
 * - 原子安装/更新并幂等绑定 TaskBot.skills，严格执行 SSRF 与路径边界护栏。
 */
export class SkillMarketplaceService {
  readonly manager: SkillCenterManager;
  private readonly taskBotAccess?: MarketplaceTaskBotAccess;
  private readonly builtinIndexPath: string;
  private readonly remoteIndexUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sources: MarketplaceSourcesStore;
  private readonly network: SourceOptions;
  private readonly now: () => number;

  private readonly installSemaphore = new AsyncSemaphore(SKILL_MARKETPLACE_INSTALL_CONCURRENCY);
  private readonly inFlightInstalls = new Map<
    string,
    Promise<{ skill: SkillCenterSkillView; alreadyInstalled: boolean }>
  >();
  private readonly previewCache = new Map<string, PreviewCacheEntry>();
  private readonly jobs = new Map<string, SkillMarketplaceBatchInstallJob>();

  private cachedBuiltinDoc: SkillMarketplaceIndexDocument | undefined;
  constructor(options: SkillMarketplaceServiceOptions) {
    this.manager = options.manager;
    this.taskBotAccess = options.taskBotAccess;
    this.builtinIndexPath = resolveBuiltinMarketplacePath(options.builtinIndexPath);
    this.remoteIndexUrl =
      options.remoteIndexUrl !== undefined
        ? options.remoteIndexUrl.trim()
        : (process.env.RCODEX_SKILL_MARKETPLACE_INDEX_URL?.trim() || DEFAULT_SKILL_MARKETPLACE_INDEX_URL);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.network = options;
    this.now = options.now ?? Date.now;
    this.sources = new MarketplaceSourcesStore(this.manager.stateDir, this.remoteIndexUrl, options);
  }

  private async loadBuiltinDoc(): Promise<SkillMarketplaceIndexDocument> {
    if (this.cachedBuiltinDoc) return this.cachedBuiltinDoc;
    const raw = await fs.readFile(this.builtinIndexPath, "utf8");
    const parsed = parseMarketplaceIndexDocument(JSON.parse(raw), { strictBuiltin: true });
    this.cachedBuiltinDoc = parsed;
    return parsed;
  }

  private mergeCatalog(
    builtin: SkillMarketplaceIndexDocument,
    remote?: SkillMarketplaceIndexDocument,
  ): { doc: SkillMarketplaceIndexDocument; itemById: Map<string, SkillMarketplaceItem> } {
    const itemById = new Map<string, SkillMarketplaceItem>();
    for (const item of builtin.items) {
      itemById.set(item.id, item);
    }
    if (remote) {
      for (const item of remote.items) {
        // L1 官方精选条目拥有绝对优先级，阻止云端社区条目劫持内置 ID。
        if (itemById.has(item.id)) continue;
        itemById.set(item.id, item);
      }
    }

    const packs = [...builtin.starterPacks];
    const packIds = new Set(packs.map((p) => p.id));
    if (remote) {
      for (const pack of remote.starterPacks) {
        if (packIds.has(pack.id)) continue;
        if (pack.skillIds.every((sid) => itemById.has(sid))) {
          packIds.add(pack.id);
          packs.push(pack);
        }
      }
    }

    return {
      doc: {
        schemaVersion: 1,
        generatedAt: remote?.generatedAt ?? builtin.generatedAt,
        items: [...itemById.values()],
        starterPacks: packs,
        ...(remote?.shards ? { shards: remote.shards } : {}),
      },
      itemById,
    };
  }

  private async resolveCatalog(forceRefresh = false, browse = false): Promise<ResolvedCatalogState> {
    const [builtin] = await Promise.all([this.loadBuiltinDoc(), this.sources.ready()]);
    if (forceRefresh) await this.sources.refreshAll();
    else if (browse) this.sources.warm();
    else if (!this.sources.cached(OFFICIAL) && this.remoteIndexUrl && !this.sources.views(0)[0].lastError) {
      // 兼容旧客户端直接用官方远程 ID 安装、预览或查询职能包。
      await this.sources.refresh(OFFICIAL);
    }
    const remote = this.sources.cached(OFFICIAL);
    const { doc, itemById } = this.mergeCatalog(builtin, remote?.index);
    const sourcesSummary = this.sources.views(itemById.size);
    const official = sourcesSummary[0];
    for (const [id, item] of itemById) {
      itemById.set(id, { ...item, rawId: id, sourceId: OFFICIAL, sourceName: official.name, sourcePreset: false });
    }
    for (const source of sourcesSummary) {
      if (!source.enabled || source.builtin) continue;
      for (const item of this.sources.cached(source.id)?.index.items ?? []) {
        if (item.installSpec.type !== "git") continue;
        const id = marketKey(source.id, item.id);
        if (!itemById.has(id)) itemById.set(id, { ...item, id, rawId: item.id, sourceId: source.id,
          sourceName: source.name, sourcePreset: source.preset, trustLevel: source.trustLevel });
      }
    }
    doc.items = [...itemById.values()];
    return { doc, itemById, sourcesSummary, offline: !remote || !!official.lastError,
      stale: sourcesSummary.some(source => source.enabled && source.stale),
      catalogSource: !remote ? "builtin_offline" : official.lastError ? "cache_fallback" : "remote",
      lastSyncedAt: official.lastSyncedAt };
  }

  async listSources() {
    const [builtin] = await Promise.all([this.loadBuiltinDoc(), this.sources.ready()]);
    const count = this.mergeCatalog(builtin, this.sources.cached(OFFICIAL)?.index).itemById.size;
    return { ok: true, maxSources: MAX_SOURCES, items: this.sources.views(count) };
  }

  async addSource(input: Record<string, unknown>) {
    await this.sources.ready();
    const id = await this.sources.add(input);
    return { ok: true, source: (await this.listSources()).items.find(c => c.id === id)! };
  }

  async changeSource(id: string, body?: Record<string, unknown>) {
    await this.sources.ready();
    await this.sources.change(id, body);
    for (const key of this.previewCache.keys()) if (key.startsWith(id + "--")) this.previewCache.delete(key);
    return body ? { ok: true, source: (await this.listSources()).items.find(c => c.id === id) } : { ok: true, sourceId: id };
  }

  async refreshSources(id?: string, strict = false) {
    await this.sources.ready();
    if (id) {
      const refreshed = await this.sources.refresh(id);
      const source = (await this.listSources()).items.find(c => c.id === id);
      const error = source?.lastError ?? "source_disabled";
      if (!refreshed && strict) throw new SkillCenterActionError(502, error, "来源刷新失败");
      return { ok: true, refreshed, source, ...(!refreshed ? { error } : {}) };
    }
    const results = await this.sources.refreshAll();
    const succeeded = results.filter(Boolean).length;
    return { ok: true, succeeded, failed: results.length - succeeded, items: (await this.listSources()).items };
  }

  private async getBotBoundSkillIdSet(botId?: string): Promise<{
    bot?: Awaited<ReturnType<MarketplaceTaskBotAccess["getBot"]>>;
    boundIds: Set<string>;
  }> {
    const trimmed = botId?.trim();
    if (!trimmed || !this.taskBotAccess) {
      return { boundIds: new Set() };
    }
    const bot = await this.taskBotAccess.getBot(trimmed);
    const boundIds = new Set<string>();
    for (const s of bot?.skills ?? []) {
      if (s.id) boundIds.add(s.id.trim().toLowerCase());
    }
    return { bot, boundIds };
  }

  private installed(item: SkillMarketplaceItem) {
    const match = this.manager.findByMarketId(item.id);
    if (match && (match.marketSourceId ?? OFFICIAL) === item.sourceId) return match;
    const local = this.manager.findByLocalId(item.rawId ?? item.id);
    if (local && item.installSpec.type === "git" && local.repoUrl === item.installSpec.repoUrl
      && (local.subdir ?? "") === (item.installSpec.subdir ?? "")) return local;
    return undefined;
  }

  private conflict(item: SkillMarketplaceItem, existing: PersistedCenterSkillEntry) {
    const suggested = item.id === existing.id ? marketKey(item.sourceId ?? OFFICIAL, item.rawId ?? item.id) : item.id;
    return { kind: "id_conflict" as const, existingSkillId: existing.id, existingOrigin: "center",
      existingSourceId: existing.marketSourceId ?? (existing.marketId ? OFFICIAL : undefined), suggestedSkillId: suggested };
  }

  private toSkillView(
    item: SkillMarketplaceItem,
    boundIds: ReadonlySet<string>,
  ): SkillMarketplaceSkillView {
    const installedEntry = this.installed(item);
    const collision = !installedEntry && this.manager.findByLocalId(item.rawId ?? item.id);
    const installedSkillId = installedEntry ? installedEntry.id : null;
    const boundToBot = Boolean(
      installedSkillId && boundIds.has(installedSkillId.toLowerCase()),
    );
    return {
      ...item,
      ...(collision ? { conflict: this.conflict(item, collision) } : {}),
      installed: Boolean(installedEntry),
      installedSkillId,
      boundToBot,
      updateAvailable: isMarketUpdateAvailable(item, installedEntry),
      ...(installedEntry?.marketVersion ? { installedVersion: installedEntry.marketVersion } : {}),
      ...(installedEntry?.installedCommitSha
        ? { installedCommitSha: installedEntry.installedCommitSha }
        : {}),
    };
  }

  /** 分页检索与浏览市场技能。 */
  async listSkills(query: SkillMarketplaceListQuery = {}): Promise<SkillMarketplaceListResponse> {
    await this.manager.initialize();
    const catalog = await this.resolveCatalog(query.refresh === true, true);
    const { boundIds } = await this.getBotBoundSkillIdSet(query.botId);

    const q = query.q?.trim().toLowerCase() ?? "";
    const trustFilter = query.trustLevel && query.trustLevel !== "all" ? query.trustLevel : undefined;

    const preCategoryItems = catalog.doc.items.filter((item) => {
      if (query.sourceId && query.sourceId !== "all" && item.sourceId !== query.sourceId) return false;
      if (trustFilter && item.trustLevel !== trustFilter) return false;
      if (query.role && !item.roles.includes(query.role)) return false;
      if (q) {
        const hay = `${item.id} ${item.name} ${item.summary} ${item.summaryEn ?? ""} ${item.keywords.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const categoryCounts: Partial<Record<SkillMarketplaceCategory, number>> = {};
    for (const cat of SKILL_MARKETPLACE_CATEGORIES) {
      categoryCounts[cat] = 0;
    }
    for (const item of preCategoryItems) {
      for (const cat of item.categories) {
        categoryCounts[cat] = (categoryCounts[cat] ?? 0) + 1;
      }
    }

    const filtered = query.category
      ? preCategoryItems.filter((item) => item.categories.includes(query.category!))
      : preCategoryItems;

    const sortMode = query.sort ?? "recommended";
    const sorted = [...filtered].sort((a, b) => {
      if (sortMode === "popular") {
        return b.popularity - a.popularity || a.name.localeCompare(b.name);
      }
      if (sortMode === "latest") {
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || b.popularity - a.popularity;
      }
      const scoreA = (a.trustLevel === "verified" ? 1_500 : 0) + a.popularity;
      const scoreB = (b.trustLevel === "verified" ? 1_500 : 0) + b.popularity;
      return scoreB - scoreA || Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    });

    const pageSize = Math.max(
      1,
      Math.min(
        SKILL_MARKETPLACE_MAX_PAGE_SIZE,
        Number.isFinite(query.pageSize) ? Math.floor(query.pageSize!) : SKILL_MARKETPLACE_DEFAULT_PAGE_SIZE,
      ),
    );
    const page = Math.max(1, Number.isFinite(query.page) ? Math.floor(query.page!) : 1);
    const offset = (page - 1) * pageSize;
    const paged = sorted.slice(offset, offset + pageSize);

    return {
      ok: true,
      items: paged.map((item) => this.toSkillView(item, boundIds)),
      total: sorted.length,
      page,
      pageSize,
      hasMore: offset + paged.length < sorted.length,
      categoryCounts,
      catalogSource: catalog.catalogSource,
      offline: catalog.offline,
      stale: catalog.stale,
      sourcesSummary: catalog.sourcesSummary,
      ...(catalog.lastSyncedAt ? { lastSyncedAt: catalog.lastSyncedAt } : {}),
    };
  }

  /** 按智能体职能/人设/模板 0ms 纯内存打分推荐技能。 */
  async recommendSkills(query: SkillMarketplaceRecommendQuery = {}): Promise<SkillMarketplaceRecommendResponse> {
    await this.manager.initialize();
    const catalog = await this.resolveCatalog(false);
    const { bot, boundIds } = await this.getBotBoundSkillIdSet(query.botId);

    const recommendedSkillIds = [
      ...(query.recommendedSkills ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean),
    ];
    const recommendedSet = new Set(recommendedSkillIds);

    const textCorpus = [
      bot?.name ?? "",
      bot?.description ?? "",
      bot?.sourceTemplateId ?? "",
      ...(bot?.tags ?? []),
      query.name ?? "",
      query.description ?? "",
      ...(query.tags ?? []),
    ]
      .filter(Boolean)
      .join(" ");

    const matchedRoles = inferMatchedRoles({
      roleTemplateId: query.roleTemplateId ?? bot?.sourceTemplateId,
      textCorpus,
    });
    const matchedRoleSet = new Set(matchedRoles);
    const tokens = tokenizeRecommendCorpus(textCorpus);
    const corpusLower = textCorpus.toLowerCase();

    const maxPop = Math.max(
      1000,
      ...catalog.doc.items.map((item) => item.popularity),
    );

    const scored = catalog.doc.items.map((item) => {
      let score = 0;
      if (recommendedSet.has(item.id.toLowerCase())) {
        score += 100;
      }
      if (item.roles.some((role) => matchedRoleSet.has(role))) {
        score += 40;
      }
      const itemText = `${item.id} ${item.name} ${item.summary} ${item.keywords.join(" ")}`.toLowerCase();
      let keywordHits = 0;
      for (const kw of item.keywords) {
        const kwLower = kw.toLowerCase();
        if (kwLower.length >= 2 && corpusLower.includes(kwLower)) {
          keywordHits += 1;
        }
      }
      for (const token of tokens) {
        if (itemText.includes(token)) {
          keywordHits += 1;
        }
      }
      score += Math.min(40, keywordHits * 10);
      if (item.trustLevel === "verified") {
        score += 15;
      }
      score += Math.min(10, (item.popularity / maxPop) * 10);

      const view = this.toSkillView(item, boundIds);
      const bucket = !view.installed ? 0 : !view.boundToBot ? 1 : 2;
      return { view, score, bucket };
    });

    scored.sort((a, b) => {
      if (a.bucket !== b.bucket) return a.bucket - b.bucket;
      if (Math.abs(b.score - a.score) > 0.001) return b.score - a.score;
      return b.view.popularity - a.view.popularity;
    });

    const limit = Math.max(
      1,
      Math.min(20, Number.isFinite(query.limit) ? Math.floor(query.limit!) : 8),
    );

    const templateMissingIds = recommendedSkillIds.filter((id) => {
      const foundItem = catalog.itemById.get(id);
      const installedEntry = foundItem ? this.installed(foundItem) : this.manager.findManagedSkillEntry(id);
      const isInstalled = Boolean(installedEntry);
      const isBound = Boolean(
        boundIds.has(id)
        || (installedEntry && boundIds.has(installedEntry.id.toLowerCase())),
      );
      if (!isInstalled) return true;
      if (bot && !isBound && foundItem) return true;
      return false;
    });

    return {
      ok: true,
      items: scored.slice(0, limit).map((entry) => entry.view),
      matchedRoles,
      templateMissingIds,
      catalogSource: catalog.catalogSource,
      offline: catalog.offline,
    };
  }

  /** 懒加载预览技能 SKILL.md（本地已安装 -> L1 builtin -> 远程 LRU 拉取 -> 兜底摘要，永不抛 500）。 */
  async previewSkill(rawId: string): Promise<SkillMarketplacePreviewResponse> {
    await this.manager.initialize();
    const id = rawId.trim().toLowerCase();
    if (!id) {
      throw new SkillCenterActionError(400, "skill_id_invalid", "Skill ID 不能为空");
    }

    const installed = this.manager.findByMarketId(id);
    if (installed) {
      const localMd = await fs
        .readFile(path.join(this.manager.skillsDir, installed.id, "SKILL.md"), "utf8")
        .catch(() => undefined);
      if (localMd !== undefined) {
        return {
          ok: true,
          id,
          markdown: localMd,
          source: "local_installed",
          truncated: false,
          ...(installed.repoUrl ? { repoUrl: installed.repoUrl } : {}),
        };
      }
    }

    const catalog = await this.resolveCatalog(false);
    const item = catalog.itemById.get(id);
    if (!item) {
      throw new SkillCenterActionError(404, "skill_market_not_found", `未找到技能 "${rawId}"`);
    }

    const repoUrl = item.installSpec.type === "git" ? item.installSpec.repoUrl : item.homepageUrl;
    if (item.installSpec.type === "builtin-md") {
      return {
        ok: true,
        id: item.id,
        markdown: item.installSpec.markdown,
        source: "builtin",
        truncated: false,
        ...(repoUrl ? { repoUrl } : {}),
      };
    }

    if (item.previewMarkdownUrl) {
      const nowMs = this.now();
      const cached = this.previewCache.get(item.id);
      if (cached && cached.expiresAt > nowMs) {
        // 刷新 LRU 位置
        this.previewCache.delete(item.id);
        this.previewCache.set(item.id, cached);
        return {
          ok: true,
          id: item.id,
          markdown: cached.markdown,
          source: "remote",
          truncated: cached.truncated,
          ...(repoUrl ? { repoUrl } : {}),
        };
      }

      try {
        await guardUrl(item.previewMarkdownUrl, this.network);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), SKILL_MARKETPLACE_REMOTE_TIMEOUT_MS);
        timer.unref?.();
        try {
          const response = await this.fetchImpl(item.previewMarkdownUrl, {
            method: "GET", redirect: "manual",
            signal: controller.signal,
          });
          if (response.ok) {
            const { text: rawText } = await readResponseTextBounded(response, SKILL_MARKETPLACE_PREVIEW_MAX_BYTES, true);
            const buf = Buffer.from(rawText, "utf8");
            const truncated = buf.byteLength > SKILL_MARKETPLACE_PREVIEW_MAX_BYTES;
            const markdown = truncated
              ? buf.subarray(0, SKILL_MARKETPLACE_PREVIEW_MAX_BYTES).toString("utf8")
              : rawText;
            this.previewCache.delete(item.id);
            this.previewCache.set(item.id, {
              markdown,
              truncated,
              expiresAt: nowMs + SKILL_MARKETPLACE_PREVIEW_TTL_MS,
            });
            if (this.previewCache.size > SKILL_MARKETPLACE_PREVIEW_LRU_MAX) {
              const oldest = this.previewCache.keys().next().value;
              if (oldest) this.previewCache.delete(oldest);
            }
            return {
              ok: true,
              id: item.id,
              markdown,
              source: "remote",
              truncated,
              ...(repoUrl ? { repoUrl } : {}),
            };
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // 拉取失败静默降级至离线摘要
      }
    }

    return {
      ok: true,
      id: item.id,
      markdown: item.previewExcerpt || item.summary,
      source: "excerpt_fallback",
      truncated: false,
      ...(repoUrl ? { repoUrl } : {}),
    };
  }

  private async ensureSkillInstalledSingleFlight(
    item: SkillMarketplaceItem,
    requestedBindings?: Partial<SkillBindings>,
    bindBotIds: string[] = [],
    input: SkillMarketplaceInstallRequest = {},
  ): Promise<{ skill: SkillCenterSkillView; alreadyInstalled: boolean }> {
    const strategy = input.conflictStrategy ?? "reject";
    const targetId = strategy === "rename" ? input.targetSkillId?.trim() ?? item.id : item.rawId ?? item.id;
    if (!SKILL_CENTER_ID_RE.test(targetId)) invalid("技能名称无效");
    const existing = this.installed(item);
    if (existing) {
      const views = await this.manager.listSkills();
      const view = views.find((v) => v.origin === "center" && v.id === existing.id)!;
      return { skill: view, alreadyInstalled: true };
    }

    const existingFlight = this.inFlightInstalls.get(item.id);
    if (existingFlight) {
      const res = await existingFlight;
      return { skill: res.skill, alreadyInstalled: true };
    }

    const flight = this.installSemaphore.run(async () => {
      const doubleCheck = this.installed(item);
      if (doubleCheck) {
        const views = await this.manager.listSkills();
        const view = views.find((v) => v.origin === "center" && v.id === doubleCheck.id)!;
        return { skill: view, alreadyInstalled: true };
      }

      const collision = this.manager.findByLocalId(targetId);
      if (collision && strategy !== "overwrite") {
        throw new SkillCenterActionError(409, "skill_id_conflict", "本机已有同名技能，请选择并存或覆盖", this.conflict(item, collision));
      }
      if (item.installSpec.type === "git") await guardUrl(item.installSpec.repoUrl, this.network, true);
      const normalizedBindings = normalizeSkillBindings({
        ...(requestedBindings ?? {}),
        ...(requestedBindings?.scope === "scoped" && bindBotIds.length > 0
          ? { botIds: [...(requestedBindings.botIds ?? []), ...bindBotIds] }
          : {}),
      });

      const marketMeta = {
        marketId: item.id,
        marketSourceId: item.sourceId,
        marketRawId: item.rawId,
        ...(item.version ? { marketVersion: item.version } : {}),
        ...(item.installSpec.type === "git" && item.installSpec.commitSha
          ? { installedCommitSha: item.installSpec.commitSha }
          : {}),
        marketTrustLevel: item.trustLevel,
        marketUpdatedAt: item.updatedAt,
      };

      const payload = {
        id: targetId,
        name: item.name,
        description: item.summary,
        ...(item.installSpec.type === "git"
          ? {
              repoUrl: item.installSpec.repoUrl,
              gitRef: item.installSpec.gitRef,
              subdir: item.installSpec.subdir,
            }
          : {
              markdown: item.installSpec.markdown,
            }),
        enabled: true,
        bindings: normalizedBindings,
        marketMeta,
      };
      const created = collision
        ? await this.manager.replaceSkillFromMarketUpdate(targetId, { ...payload, expectedEntry: collision })
        : await this.manager.createSkill(payload);
      return { skill: created, alreadyInstalled: false };
    });

    this.inFlightInstalls.set(item.id, flight);
    try {
      return await flight;
    } finally {
      if (this.inFlightInstalls.get(item.id) === flight) {
        this.inFlightInstalls.delete(item.id);
      }
    }
  }

  private async bindSkillToBots(
    skill: SkillCenterSkillView,
    bindBotIds: string[],
  ): Promise<{
    skill: SkillCenterSkillView;
    boundBotIds: string[];
    failedBotIds: Array<{ botId: string; message: string }>;
  }> {
    let latestSkill = skill;
    if (bindBotIds.length === 0) {
      return { skill: latestSkill, boundBotIds: [], failedBotIds: [] };
    }

    if (latestSkill.bindings.scope === "scoped") {
      const mergedBotIds = [...new Set([...(latestSkill.bindings.botIds ?? []), ...bindBotIds])];
      latestSkill = await this.manager.updateSkill(latestSkill.id, {
        bindings: {
          ...latestSkill.bindings,
          scope: "scoped",
          botIds: mergedBotIds,
        },
      });
    }

    const boundBotIds: string[] = [];
    const failedBotIds: Array<{ botId: string; message: string }> = [];
    const skillMdPath = path.join(latestSkill.dirPath, "SKILL.md");

    for (const botId of bindBotIds) {
      if (!this.taskBotAccess) {
        failedBotIds.push({ botId, message: "未配置智能体绑定存储服务" });
        continue;
      }
      try {
        const bot = await this.taskBotAccess.getBot(botId);
        if (!bot) {
          failedBotIds.push({ botId, message: `未找到智能体 ${botId}` });
          continue;
        }
        const existingSkills = Array.isArray(bot.skills) ? [...bot.skills] : [];
        const targetLower = latestSkill.id.toLowerCase();
        const nextEntry: TaskBotSkillBinding = {
          id: latestSkill.id,
          name: latestSkill.name,
          ...(latestSkill.description ? { description: latestSkill.description } : {}),
          path: skillMdPath,
        };
        const existingIdx = existingSkills.findIndex((s) => s.id.toLowerCase() === targetLower);
        if (existingIdx >= 0) {
          existingSkills[existingIdx] = { ...existingSkills[existingIdx]!, ...nextEntry };
        } else {
          existingSkills.push(nextEntry);
        }
        await this.taskBotAccess.updateBotSkills(botId, nextEntry ? existingSkills : existingSkills);
        boundBotIds.push(botId);
      } catch (error) {
        failedBotIds.push({
          botId,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    invalidateTaskBotSkillsCache();
    return { skill: latestSkill, boundBotIds, failedBotIds };
  }

  /** 一键安装（幂等复用）并可选原子绑定到指定智能体集合。 */
  async installSkill(
    rawId: string,
    input: SkillMarketplaceInstallRequest = {},
  ): Promise<{
    ok: true;
    alreadyInstalled: boolean;
    item: SkillCenterSkillView;
    boundBotIds: string[];
    failedBotIds?: Array<{ botId: string; message: string }>;
  }> {
    await this.manager.initialize();
    const id = rawId.trim().toLowerCase();
    const catalog = await this.resolveCatalog(false);
    const marketItem = catalog.itemById.get(id);
    if (!marketItem) {
      throw new SkillCenterActionError(404, "skill_market_not_found", `未在技能市场找到 "${rawId}"`);
    }

    const bindBotIds = Array.isArray(input.bindBotIds)
      ? [...new Set(input.bindBotIds.map((b) => String(b).trim()).filter(Boolean))].slice(0, 32)
      : [];

    const { skill, alreadyInstalled } = await this.ensureSkillInstalledSingleFlight(
      marketItem,
      input.bindings,
      bindBotIds,
      input,
    );
    const bound = await this.bindSkillToBots(skill, bindBotIds);

    return {
      ok: true,
      alreadyInstalled,
      item: bound.skill,
      boundBotIds: bound.boundBotIds,
      ...(bound.failedBotIds.length > 0 ? { failedBotIds: bound.failedBotIds } : {}),
    };
  }

  /** 浏览 8 大职能 Starter Packs 及每包技能安装/绑定态明细。 */
  async listPacks(botId?: string): Promise<{
    ok: true;
    packs: SkillMarketplaceStarterPackView[];
    catalogSource: SkillMarketplaceCatalogSource;
    offline: boolean;
  }> {
    await this.manager.initialize();
    const catalog = await this.resolveCatalog(false);
    const { boundIds } = await this.getBotBoundSkillIdSet(botId);

    const packs: SkillMarketplaceStarterPackView[] = catalog.doc.starterPacks.map((pack) => {
      const items = pack.skillIds
        .map((sid) => catalog.itemById.get(sid))
        .filter((item): item is SkillMarketplaceItem => Boolean(item))
        .map((item) => {
          const view = this.toSkillView(item, boundIds);
          return {
            id: view.id,
            name: view.name,
            summary: view.summary,
            trustLevel: view.trustLevel,
            installed: view.installed,
            installedSkillId: view.installedSkillId,
            boundToBot: view.boundToBot,
          };
        });
      return {
        ...pack,
        items,
        installedCount: items.filter((i) => i.installed).length,
        boundCount: items.filter((i) => i.boundToBot).length,
      };
    });

    return {
      ok: true,
      packs,
      catalogSource: catalog.catalogSource,
      offline: catalog.offline,
    };
  }

  private pruneJobs(): void {
    const nowMs = this.now();
    for (const [jobId, job] of this.jobs.entries()) {
      if (job.status !== "running" && nowMs - Date.parse(job.updatedAt) > SKILL_MARKETPLACE_JOB_TTL_MS) {
        this.jobs.delete(jobId);
      }
    }
    while (this.jobs.size > SKILL_MARKETPLACE_JOB_MAX_ITEMS) {
      const oldestKey = this.jobs.keys().next().value;
      if (!oldestKey) break;
      this.jobs.delete(oldestKey);
    }
  }

  /** 启动 Starter Pack 批量安装后台作业（立即返回 202 job，内部并发 <= 2 队列逐项安装绑定）。 */
  async startPackInstall(
    rawPackId: string,
    input: { bindBotIds?: string[]; skillIds?: string[] } = {},
  ): Promise<{ ok: true; job: SkillMarketplaceBatchInstallJob }> {
    await this.manager.initialize();
    const packId = rawPackId.trim().toLowerCase();
    const catalog = await this.resolveCatalog(false);
    const pack = catalog.doc.starterPacks.find((p) => p.id === packId);
    if (!pack) {
      throw new SkillCenterActionError(404, "skill_pack_not_found", `未找到职能技能包 "${rawPackId}"`);
    }

    const packSkillSet = new Set(pack.skillIds);
    const requestedIds = Array.isArray(input.skillIds)
      ? [
          ...new Set(
            input.skillIds
              .map((s) => String(s).trim().toLowerCase())
              .filter((sid) => packSkillSet.has(sid) && catalog.itemById.has(sid)),
          ),
        ]
      : pack.skillIds.filter((sid) => catalog.itemById.has(sid));

    if (requestedIds.length === 0) {
      throw new SkillCenterActionError(400, "skill_pack_empty_selection", "请至少选择 1 个要安装的技能");
    }

    const bindBotIds = Array.isArray(input.bindBotIds)
      ? [...new Set(input.bindBotIds.map((b) => String(b).trim()).filter(Boolean))].slice(0, 32)
      : [];

    const nowIso = new Date(this.now()).toISOString();
    const job: SkillMarketplaceBatchInstallJob = {
      id: `job-${randomBytes(6).toString("hex")}`,
      packId: pack.id,
      status: "running",
      total: requestedIds.length,
      completed: 0,
      succeeded: 0,
      failed: 0,
      items: requestedIds.map((sid) => ({
        skillId: sid,
        name: catalog.itemById.get(sid)?.name ?? sid,
        status: "queued",
      })),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.jobs.set(job.id, job);
    this.pruneJobs();

    void Promise.all(
      job.items.map(async (itemState) => {
        itemState.status = "installing";
        job.updatedAt = new Date(this.now()).toISOString();
        try {
          const res = await this.installSkill(itemState.skillId, { bindBotIds });
          itemState.status = res.alreadyInstalled ? "already_installed" : "installed";
          job.succeeded += 1;
        } catch (error) {
          itemState.status = "failed";
          itemState.error = error instanceof Error ? error.message : String(error);
          job.failed += 1;
        } finally {
          job.completed += 1;
          if (job.completed >= job.total) {
            job.status =
              job.failed === 0
                ? "completed"
                : job.succeeded === 0
                  ? "failed"
                  : "partial_failed";
          }
          job.updatedAt = new Date(this.now()).toISOString();
        }
      }),
    );

    return { ok: true, job: { ...job, items: job.items.map((i) => ({ ...i })) } };
  }

  async getJob(jobId: string): Promise<{ ok: true; job: SkillMarketplaceBatchInstallJob }> {
    this.pruneJobs();
    const job = this.jobs.get(jobId.trim());
    if (!job) {
      throw new SkillCenterActionError(404, "skill_market_job_not_found", `未找到安装作业 "${jobId}"`);
    }
    return { ok: true, job: { ...job, items: job.items.map((i) => ({ ...i })) } };
  }

  /** 检查本机已安装市场技能的可更新清单。 */
  async checkUpdates(refresh = false): Promise<{
    ok: true;
    items: SkillMarketplaceUpdateItem[];
    count: number;
    catalogSource: SkillMarketplaceCatalogSource;
    offline: boolean;
  }> {
    await this.manager.initialize();
    const catalog = await this.resolveCatalog(refresh);
    const installedList = await this.manager.listSkills();
    const updates: SkillMarketplaceUpdateItem[] = [];

    for (const installed of installedList) {
      if (installed.origin !== "center") continue;
      if (!installed.marketId) continue;
      const marketId = installed.marketId.toLowerCase();
      const marketItem = catalog.itemById.get(marketId);
      if (!marketItem || marketItem.sourceId !== (installed.marketSourceId ?? OFFICIAL)) continue;
      const persisted = this.manager.findManagedSkillEntry(installed.id);
      if (!isMarketUpdateAvailable(marketItem, persisted)) continue;
      updates.push({
        skillId: installed.id,
        marketId: marketItem.id,
        name: marketItem.name,
        ...(installed.marketVersion ? { installedVersion: installed.marketVersion } : {}),
        ...(marketItem.version ? { latestVersion: marketItem.version } : {}),
        ...(installed.installedCommitSha ? { installedCommitSha: installed.installedCommitSha } : {}),
        ...(marketItem.installSpec.type === "git" && marketItem.installSpec.commitSha
          ? { latestCommitSha: marketItem.installSpec.commitSha }
          : {}),
        updatedAt: marketItem.updatedAt,
      });
    }

    return {
      ok: true,
      items: updates,
      count: updates.length,
      catalogSource: catalog.catalogSource,
      offline: catalog.offline,
    };
  }

  /** 原子更新已安装的市场技能（保留 enabled、bindings 与 TaskBot.skills）。 */
  async updateSkill(rawId: string): Promise<{ ok: true; item: SkillCenterSkillView }> {
    await this.manager.initialize();
    const target = rawId.trim().toLowerCase();
    const existing = this.manager.findByMarketId(target) ?? this.manager.findByLocalId(target);
    if (!existing) {
      throw new SkillCenterActionError(404, "skill_not_found", `本机未安装技能 "${rawId}"`);
    }
    const marketId = existing.marketId?.toLowerCase() ?? "";
    const catalog = await this.resolveCatalog(false);
    const marketItem = catalog.itemById.get(marketId);
    if (!marketItem || marketItem.sourceId !== (existing.marketSourceId ?? OFFICIAL)) {
      throw new SkillCenterActionError(404, "skill_market_not_found", `未在技能市场找到 "${marketId}"`);
    }

    if (marketItem.installSpec.type === "git") await guardUrl(marketItem.installSpec.repoUrl, this.network, true);
    const updated = await this.installSemaphore.run(() =>
      this.manager.replaceSkillFromMarketUpdate(existing.id, {
        expectedEntry: existing,
        name: marketItem.name,
        description: marketItem.summary,
        ...(marketItem.installSpec.type === "git"
          ? {
              repoUrl: marketItem.installSpec.repoUrl,
              gitRef: marketItem.installSpec.gitRef,
              subdir: marketItem.installSpec.subdir,
            }
          : {
              markdown: marketItem.installSpec.markdown,
            }),
        marketMeta: {
          marketId: marketItem.id,
          marketSourceId: marketItem.sourceId,
          marketRawId: marketItem.rawId,
          ...(marketItem.version ? { marketVersion: marketItem.version } : {}),
          ...(marketItem.installSpec.type === "git" && marketItem.installSpec.commitSha
            ? { installedCommitSha: marketItem.installSpec.commitSha }
            : {}),
          marketTrustLevel: marketItem.trustLevel,
          marketUpdatedAt: marketItem.updatedAt,
        },
      }),
    );

    return { ok: true, item: updated };
  }

  /** 0ms 批量解析缺失推荐技能 ID 的市场元数据与本机安装态。 */
  async resolveSkills(
    ids: readonly string[],
    botId?: string,
  ): Promise<{
    ok: true;
    items: SkillMarketplaceResolveItem[];
    catalogSource: SkillMarketplaceCatalogSource;
    offline: boolean;
  }> {
    await this.manager.initialize();
    const catalog = await this.resolveCatalog(false);
    const { boundIds } = await this.getBotBoundSkillIdSet(botId);

    const uniqueIds = [...new Set(ids.map((s) => s.trim().toLowerCase()).filter(Boolean))].slice(0, 50);
    const items: SkillMarketplaceResolveItem[] = uniqueIds.map((id) => {
      const marketItem = catalog.itemById.get(id);
      if (marketItem) {
        const view = this.toSkillView(marketItem, boundIds);
        return {
          id,
          found: true,
          installed: view.installed,
          installedSkillId: view.installedSkillId,
          boundToBot: view.boundToBot,
          item: view,
        };
      }
      const installedEntry = this.manager.findManagedSkillEntry(id);
      const installedSkillId = installedEntry ? installedEntry.id : null;
      const boundToBot = Boolean(
        boundIds.has(id) || (installedSkillId && boundIds.has(installedSkillId.toLowerCase())),
      );
      return {
        id,
        found: false,
        installed: Boolean(installedEntry),
        installedSkillId,
        boundToBot,
      };
    });

    return {
      ok: true,
      items,
      catalogSource: catalog.catalogSource,
      offline: catalog.offline,
    };
  }
}
