import type { SkillMarketplaceConflictInfo, SkillMarketplaceSourceView } from "./marketplace-source-types.js";
import { SKILL_CENTER_ID_RE } from "./secret-store.js";
import { SkillCenterActionError, type SkillBindings } from "./types.js";

export const SKILL_MARKETPLACE_CATEGORIES = [
  "product",
  "design",
  "frontend",
  "backend",
  "qa",
  "ops",
  "growth",
  "office",
] as const;
export type SkillMarketplaceCategory = (typeof SKILL_MARKETPLACE_CATEGORIES)[number];

export const SKILL_MARKETPLACE_ROLES = [
  "pm",
  "ux",
  "ui",
  "brand",
  "frontend",
  "backend",
  "architect",
  "qa",
  "ops",
  "writer",
  "growth",
] as const;
export type SkillMarketplaceRole = (typeof SKILL_MARKETPLACE_ROLES)[number];

export type SkillMarketplaceTrustLevel = "verified" | "community" | "custom";

export type SkillMarketplaceInstallSpec =
  | {
      type: "git";
      repoUrl: string;
      gitRef?: string;
      subdir?: string;
      commitSha?: string;
    }
  | {
      type: "builtin-md";
      markdown: string;
    };

export interface SkillMarketplaceItem {
  sourceId?: string;
  sourceName?: string;
  sourcePreset?: boolean;
  rawId?: string;
  hasScripts?: boolean;
  scriptFiles?: string[];
  id: string;
  name: string;
  summary: string;
  summaryEn?: string;
  categories: SkillMarketplaceCategory[];
  roles: SkillMarketplaceRole[];
  keywords: string[];
  trustLevel: SkillMarketplaceTrustLevel;
  installSpec: SkillMarketplaceInstallSpec;
  requirements?: string[];
  popularity: number;
  version?: string;
  updatedAt: string;
  author?: string;
  homepageUrl?: string;
  previewMarkdownUrl?: string;
  previewExcerpt?: string;
}

export interface SkillMarketplaceStarterPack {
  id: string;
  category: SkillMarketplaceCategory;
  role: SkillMarketplaceRole;
  name: string;
  summary: string;
  skillIds: string[];
}

export interface SkillMarketplaceIndexDocument {
  schemaVersion: 1;
  generatedAt: string;
  items: SkillMarketplaceItem[];
  starterPacks: SkillMarketplaceStarterPack[];
  shards?: Partial<Record<SkillMarketplaceCategory, string>>;
}

export type SkillMarketplaceCatalogSource = "remote" | "cache_fallback" | "builtin_offline";

export interface SkillMarketplaceSkillView extends SkillMarketplaceItem {
  conflict?: SkillMarketplaceConflictInfo;
  installed: boolean;
  installedSkillId: string | null;
  boundToBot: boolean;
  updateAvailable: boolean;
  installedVersion?: string;
  installedCommitSha?: string;
}

export interface SkillMarketplaceStarterPackSkillStatus {
  id: string;
  name: string;
  summary: string;
  trustLevel: SkillMarketplaceTrustLevel;
  installed: boolean;
  installedSkillId: string | null;
  boundToBot: boolean;
}

export interface SkillMarketplaceStarterPackView extends SkillMarketplaceStarterPack {
  items: SkillMarketplaceStarterPackSkillStatus[];
  installedCount: number;
  boundCount: number;
}

export interface SkillMarketplaceListQuery {
  q?: string;
  category?: SkillMarketplaceCategory;
  role?: SkillMarketplaceRole;
  sourceId?: string;
  trustLevel?: SkillMarketplaceTrustLevel | "all";
  sort?: "recommended" | "popular" | "latest";
  page?: number;
  pageSize?: number;
  botId?: string;
  refresh?: boolean;
}

export interface SkillMarketplaceListResponse {
  sourcesSummary?: SkillMarketplaceSourceView[];
  ok: true;
  items: SkillMarketplaceSkillView[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  categoryCounts: Partial<Record<SkillMarketplaceCategory, number>>;
  catalogSource: SkillMarketplaceCatalogSource;
  offline: boolean;
  stale: boolean;
  lastSyncedAt?: string;
}

export interface SkillMarketplaceRecommendQuery {
  botId?: string;
  name?: string;
  description?: string;
  tags?: string[];
  roleTemplateId?: string;
  recommendedSkills?: string[];
  limit?: number;
}

export interface SkillMarketplaceRecommendResponse {
  ok: true;
  items: SkillMarketplaceSkillView[];
  matchedRoles: SkillMarketplaceRole[];
  templateMissingIds: string[];
  catalogSource: SkillMarketplaceCatalogSource;
  offline: boolean;
}

export interface SkillMarketplacePreviewResponse {
  ok: true;
  id: string;
  markdown: string;
  source: "local_installed" | "builtin" | "remote" | "excerpt_fallback";
  truncated: boolean;
  repoUrl?: string;
}

export interface SkillMarketplaceInstallRequest {
  conflictStrategy?: "reject" | "rename" | "overwrite";
  targetSkillId?: string;
  bindBotIds?: string[];
  bindings?: Partial<SkillBindings>;
}

export interface SkillMarketplaceBatchInstallJobItem {
  skillId: string;
  name: string;
  status: "queued" | "installing" | "installed" | "already_installed" | "failed";
  error?: string;
}

export interface SkillMarketplaceBatchInstallJob {
  id: string;
  packId: string;
  status: "running" | "completed" | "partial_failed" | "failed";
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  items: SkillMarketplaceBatchInstallJobItem[];
  createdAt: string;
  updatedAt: string;
}

export interface SkillMarketplaceUpdateItem {
  skillId: string;
  marketId: string;
  name: string;
  installedVersion?: string;
  latestVersion?: string;
  installedCommitSha?: string;
  latestCommitSha?: string;
  updatedAt: string;
}

export interface SkillMarketplaceResolveItem {
  id: string;
  found: boolean;
  installed: boolean;
  installedSkillId: string | null;
  boundToBot: boolean;
  item?: SkillMarketplaceSkillView;
}

export const SKILL_MARKETPLACE_BUILTIN_MAX_BYTES = 256 * 1024;
export const SKILL_MARKETPLACE_BUILTIN_MIN_ITEMS = 45;
export const SKILL_MARKETPLACE_BUILTIN_MAX_ITEMS = 60;
export const SKILL_MARKETPLACE_BUILTIN_MD_MAX_BYTES = 64 * 1024;
export const SKILL_MARKETPLACE_REMOTE_MAX_BYTES = 8 * 1024 * 1024;
export const SKILL_MARKETPLACE_REMOTE_TIMEOUT_MS = 8_000;
export const SKILL_MARKETPLACE_CACHE_TTL_MS = 60 * 60 * 1000;
export const SKILL_MARKETPLACE_PREVIEW_MAX_BYTES = 256 * 1024;
export const SKILL_MARKETPLACE_PREVIEW_TTL_MS = 15 * 60 * 1000;
export const SKILL_MARKETPLACE_PREVIEW_LRU_MAX = 64;
export const SKILL_MARKETPLACE_INSTALL_CONCURRENCY = 2;
export const SKILL_MARKETPLACE_JOB_MAX_ITEMS = 32;
export const SKILL_MARKETPLACE_JOB_TTL_MS = 15 * 60 * 1000;
export const SKILL_MARKETPLACE_DEFAULT_PAGE_SIZE = 24;
export const SKILL_MARKETPLACE_MAX_PAGE_SIZE = 50;
export const DEFAULT_SKILL_MARKETPLACE_INDEX_URL =
  "https://dl.rcodex.org/rcodex/skill-marketplace/v1/index.json";

const CATEGORY_SET = new Set<string>(SKILL_MARKETPLACE_CATEGORIES);
const ROLE_SET = new Set<string>(SKILL_MARKETPLACE_ROLES);
const TRUST_SET = new Set<string>(["verified", "community", "custom"]);

export function parseMarketplaceCategory(raw: unknown): SkillMarketplaceCategory | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  return CATEGORY_SET.has(trimmed) ? (trimmed as SkillMarketplaceCategory) : undefined;
}

export function parseMarketplaceRole(raw: unknown): SkillMarketplaceRole | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  return ROLE_SET.has(trimmed) ? (trimmed as SkillMarketplaceRole) : undefined;
}

function normalizeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return undefined;
    return trimmed;
  } catch {
    return undefined;
  }
}

function normalizeInstallSpec(
  raw: unknown,
  allowBuiltinMd: boolean,
): SkillMarketplaceInstallSpec | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  if (obj.type === "builtin-md") {
    if (!allowBuiltinMd) return undefined;
    const markdown = typeof obj.markdown === "string" ? obj.markdown.trim() : "";
    if (!markdown || Buffer.byteLength(markdown, "utf8") > SKILL_MARKETPLACE_BUILTIN_MD_MAX_BYTES) {
      return undefined;
    }
    return { type: "builtin-md", markdown };
  }
  if (obj.type === "git") {
    const repoUrl = normalizeHttpUrl(obj.repoUrl);
    if (!repoUrl) return undefined;
    const gitRef = typeof obj.gitRef === "string" && obj.gitRef.trim() ? obj.gitRef.trim().slice(0, 128) : undefined;
    const rawSubdir = typeof obj.subdir === "string" ? obj.subdir.trim().replace(/^\.\//, "").replace(/\/+$/, "") : "";
    if (rawSubdir && (rawSubdir.startsWith("/") || rawSubdir.includes("..") || /[\\:\x00-\x1f]/.test(rawSubdir))) {
      return undefined;
    }
    const commitSha =
      typeof obj.commitSha === "string" && /^[a-f0-9]{7,64}$/i.test(obj.commitSha.trim())
        ? obj.commitSha.trim().toLowerCase()
        : undefined;
    return {
      type: "git",
      repoUrl,
      ...(gitRef ? { gitRef } : {}),
      ...(rawSubdir ? { subdir: rawSubdir } : {}),
      ...(commitSha ? { commitSha } : {}),
    };
  }
  return undefined;
}

export function normalizeMarketplaceItem(
  raw: unknown,
  options: { allowBuiltinMd?: boolean } = {},
): SkillMarketplaceItem | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim().toLowerCase() : "";
  if (!SKILL_CENTER_ID_RE.test(id)) return undefined;
  const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 64) : "";
  const summary = typeof obj.summary === "string" ? obj.summary.trim().slice(0, 120) : "";
  if (!name || !summary) return undefined;

  const categories = Array.isArray(obj.categories)
    ? [...new Set(obj.categories.map(parseMarketplaceCategory).filter((v): v is SkillMarketplaceCategory => Boolean(v)))]
    : [];
  if (categories.length === 0) return undefined;

  const roles = Array.isArray(obj.roles)
    ? [...new Set(obj.roles.map(parseMarketplaceRole).filter((v): v is SkillMarketplaceRole => Boolean(v)))]
    : [];
  const keywords = Array.isArray(obj.keywords)
    ? [
        ...new Set(
          obj.keywords
            .filter((k): k is string => typeof k === "string")
            .map((k) => k.trim())
            .filter(Boolean),
        ),
      ].slice(0, 20)
    : [];

  const rawTrust = typeof obj.trustLevel === "string" ? obj.trustLevel.trim().toLowerCase() : "community";
  const trustLevel: SkillMarketplaceTrustLevel = TRUST_SET.has(rawTrust)
    ? (rawTrust as SkillMarketplaceTrustLevel)
    : "community";
  const allowBuiltinMd = options.allowBuiltinMd ?? trustLevel === "verified";
  const installSpec = normalizeInstallSpec(obj.installSpec, allowBuiltinMd);
  if (!installSpec) return undefined;

  const requirements = Array.isArray(obj.requirements)
    ? obj.requirements
        .filter((r): r is string => typeof r === "string")
        .map((r) => r.trim())
        .filter(Boolean)
        .slice(0, 10)
    : undefined;
  const popularity =
    typeof obj.popularity === "number" && Number.isFinite(obj.popularity)
      ? Math.max(0, Math.min(10_000, Math.round(obj.popularity)))
      : 0;
  const updatedAt =
    typeof obj.updatedAt === "string" && Number.isFinite(Date.parse(obj.updatedAt))
      ? obj.updatedAt
      : new Date(0).toISOString();
  const summaryEn = typeof obj.summaryEn === "string" && obj.summaryEn.trim()
    ? obj.summaryEn.trim().slice(0, 160)
    : undefined;
  const version = typeof obj.version === "string" && obj.version.trim()
    ? obj.version.trim().slice(0, 32)
    : undefined;
  const author = typeof obj.author === "string" && obj.author.trim()
    ? obj.author.trim().slice(0, 64)
    : undefined;
  const homepageUrl = normalizeHttpUrl(obj.homepageUrl);
  const previewMarkdownUrl = normalizeHttpUrl(obj.previewMarkdownUrl);
  const previewExcerpt = typeof obj.previewExcerpt === "string" && obj.previewExcerpt.trim()
    ? obj.previewExcerpt.trim().slice(0, 600)
    : undefined;

  return {
    id,
    name,
    summary,
    ...(summaryEn ? { summaryEn } : {}),
    categories,
    roles,
    keywords,
    trustLevel,
    installSpec,
    ...(requirements && requirements.length > 0 ? { requirements } : {}),
    popularity,
    ...(version ? { version } : {}),
    updatedAt,
    ...(author ? { author } : {}),
    ...(homepageUrl ? { homepageUrl } : {}),
    ...(previewMarkdownUrl ? { previewMarkdownUrl } : {}),
    ...(previewExcerpt ? { previewExcerpt } : {}),
  };
}

export function normalizeStarterPack(raw: unknown): SkillMarketplaceStarterPack | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim().toLowerCase() : "";
  const category = parseMarketplaceCategory(obj.category);
  const role = parseMarketplaceRole(obj.role);
  const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 64) : "";
  const summary = typeof obj.summary === "string" ? obj.summary.trim().slice(0, 160) : "";
  if (!SKILL_CENTER_ID_RE.test(id) || !category || !role || !name || !summary) {
    return undefined;
  }
  const skillIds = Array.isArray(obj.skillIds)
    ? [
        ...new Set(
          obj.skillIds
            .filter((s): s is string => typeof s === "string")
            .map((s) => s.trim().toLowerCase())
            .filter((s) => SKILL_CENTER_ID_RE.test(s)),
        ),
      ]
    : [];
  if (skillIds.length === 0) return undefined;
  return { id, category, role, name, summary, skillIds };
}

/** 校验并归一化技能市场索引文档（L2 远程解析或 L1 内置加载共用）。 */
export function parseMarketplaceIndexDocument(
  raw: unknown,
  options: { strictBuiltin?: boolean } = {},
): SkillMarketplaceIndexDocument {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new SkillCenterActionError(502, "skill_marketplace_index_invalid", "技能市场索引根对象无效");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    throw new SkillCenterActionError(
      502,
      "skill_marketplace_schema_unsupported",
      `不支持的技能市场索引版本: ${String(obj.schemaVersion)}`,
    );
  }
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const rawPacks = Array.isArray(obj.starterPacks) ? obj.starterPacks : [];

  const items: SkillMarketplaceItem[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = normalizeMarketplaceItem(rawItems[i], {
      allowBuiltinMd: options.strictBuiltin === true,
    });
    if (!item) {
      if (options.strictBuiltin) {
        throw new SkillCenterActionError(
          500,
          "skill_marketplace_builtin_invalid",
          `内置技能市场条目 #${i} 校验失败`,
        );
      }
      continue;
    }
    if (seenIds.has(item.id)) {
      if (options.strictBuiltin) {
        throw new SkillCenterActionError(
          500,
          "skill_marketplace_builtin_duplicate",
          `内置技能市场存在重复 ID: ${item.id}`,
        );
      }
      continue;
    }
    seenIds.add(item.id);
    items.push(item);
  }

  const starterPacks: SkillMarketplaceStarterPack[] = [];
  const seenPackIds = new Set<string>();
  for (let i = 0; i < rawPacks.length; i += 1) {
    const pack = normalizeStarterPack(rawPacks[i]);
    if (!pack || seenPackIds.has(pack.id)) {
      if (options.strictBuiltin) {
        throw new SkillCenterActionError(
          500,
          "skill_marketplace_builtin_pack_invalid",
          `内置职能包 #${i} 校验失败`,
        );
      }
      continue;
    }
    if (options.strictBuiltin) {
      for (const sid of pack.skillIds) {
        if (!seenIds.has(sid)) {
          throw new SkillCenterActionError(
            500,
            "skill_marketplace_builtin_pack_missing_skill",
            `内置职能包 ${pack.id} 引用了不存在的技能 ${sid}`,
          );
        }
      }
    }
    seenPackIds.add(pack.id);
    starterPacks.push(pack);
  }

  let shards: Partial<Record<SkillMarketplaceCategory, string>> | undefined;
  if (obj.shards && typeof obj.shards === "object" && !Array.isArray(obj.shards)) {
    const nextShards: Partial<Record<SkillMarketplaceCategory, string>> = {};
    for (const [k, v] of Object.entries(obj.shards as Record<string, unknown>)) {
      const cat = parseMarketplaceCategory(k);
      const url = normalizeHttpUrl(v);
      if (cat && url) nextShards[cat] = url;
    }
    if (Object.keys(nextShards).length > 0) shards = nextShards;
  }

  return {
    schemaVersion: 1,
    generatedAt:
      typeof obj.generatedAt === "string" && Number.isFinite(Date.parse(obj.generatedAt))
        ? obj.generatedAt
        : new Date().toISOString(),
    items,
    starterPacks,
    ...(shards ? { shards } : {}),
  };
}

/** 校验 L1 内置精选库满足条目数量、体积上限与全部内置角色模板 recommendedSkills 100% 覆盖门禁。 */
export function assertBuiltinMarketplaceValid(
  doc: SkillMarketplaceIndexDocument,
  byteLength: number,
  requiredTemplateSkillIds: readonly string[],
): void {
  if (byteLength > SKILL_MARKETPLACE_BUILTIN_MAX_BYTES) {
    throw new Error(
      `marketplace-builtin.json 体积超限 (${byteLength} > ${SKILL_MARKETPLACE_BUILTIN_MAX_BYTES})`,
    );
  }
  if (
    doc.items.length < SKILL_MARKETPLACE_BUILTIN_MIN_ITEMS
    || doc.items.length > SKILL_MARKETPLACE_BUILTIN_MAX_ITEMS
  ) {
    throw new Error(
      `marketplace-builtin.json 精选技能数必须位于 ${SKILL_MARKETPLACE_BUILTIN_MIN_ITEMS}~${SKILL_MARKETPLACE_BUILTIN_MAX_ITEMS} 之间，当前为 ${doc.items.length}`,
    );
  }
  if (doc.starterPacks.length !== SKILL_MARKETPLACE_CATEGORIES.length) {
    throw new Error(
      `marketplace-builtin.json 必须包含 ${SKILL_MARKETPLACE_CATEGORIES.length} 套职能 Starter Packs，当前为 ${doc.starterPacks.length}`,
    );
  }
  const itemIds = new Set(doc.items.map((item) => item.id.toLowerCase()));
  const missing = requiredTemplateSkillIds
    .map((id) => id.trim().toLowerCase())
    .filter((id) => id && !itemIds.has(id));
  if (missing.length > 0) {
    throw new Error(
      `marketplace-builtin.json 缺失内置角色模板 recommendedSkills: ${missing.join(", ")}`,
    );
  }
}
