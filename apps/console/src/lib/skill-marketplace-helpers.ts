import type { MarketConflict, MarketSource } from "./skill-marketplace-sources.ts"
export const SKILL_MARKETPLACE_CATEGORIES = [
  "product",
  "design",
  "frontend",
  "backend",
  "qa",
  "ops",
  "growth",
  "office",
] as const

export type SkillMarketplaceCategory = (typeof SKILL_MARKETPLACE_CATEGORIES)[number]

export const SKILL_MARKETPLACE_CATEGORY_LABELS: Record<SkillMarketplaceCategory, string> = {
  product: "产品",
  design: "设计",
  frontend: "前端",
  backend: "后端",
  qa: "测试",
  ops: "运维",
  growth: "增长",
  office: "办公",
}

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
] as const

export type SkillMarketplaceRole = (typeof SKILL_MARKETPLACE_ROLES)[number]

export type SkillMarketplaceTrustLevel = "verified" | "community" | "custom"
export type SkillMarketplaceSort = "recommended" | "popular" | "latest"
export type SkillMarketplaceTrustFilter = SkillMarketplaceTrustLevel | "all"

export type SkillMarketplaceInstallSpec =
  | {
      type: "git"
      repoUrl: string
      gitRef?: string
      subdir?: string
      commitSha?: string
    }
  | {
      type: "builtin-md"
      markdown: string
    }

export interface SkillMarketplaceSkillView {
  sourceId?: string
  sourceName?: string
  rawId?: string
  sourcePreset?: boolean
  hasScripts?: boolean
  scriptFiles?: string[]
  conflict?: MarketConflict
  id: string
  name: string
  summary: string
  summaryEn?: string
  categories: SkillMarketplaceCategory[]
  roles: SkillMarketplaceRole[]
  keywords: string[]
  trustLevel: SkillMarketplaceTrustLevel
  installSpec: SkillMarketplaceInstallSpec
  requirements?: string[]
  popularity: number
  version?: string
  updatedAt: string
  author?: string
  homepageUrl?: string
  previewMarkdownUrl?: string
  previewExcerpt?: string
  installed?: boolean
  installedSkillId?: string | null
  boundToBot?: boolean
  updateAvailable?: boolean
}

export interface SkillMarketplaceListResponse {
  sourcesSummary?: MarketSource[]
  ok: boolean
  items: SkillMarketplaceSkillView[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
  categoryCounts?: Partial<Record<SkillMarketplaceCategory, number>>
  catalogSource?: string
  offline?: boolean
  stale?: boolean
  lastSyncedAt?: string
}

export interface SkillMarketplaceRecommendResponse {
  ok: boolean
  items: SkillMarketplaceSkillView[]
  matchedRoles?: string[]
  templateMissingIds?: string[]
  catalogSource?: string
  offline?: boolean
}

export interface SkillMarketplacePreviewResponse {
  ok: boolean
  markdown: string
  source?: string
  truncated?: boolean
  repoUrl?: string
}

export interface SkillMarketplaceStarterPackSkillStatus {
  id: string
  name: string
  summary?: string
  installed: boolean
  boundToBot?: boolean
  trustLevel?: SkillMarketplaceTrustLevel
}

export interface SkillMarketplaceStarterPackView {
  id: string
  category: SkillMarketplaceCategory
  role: SkillMarketplaceRole
  name: string
  summary: string
  skillIds: string[]
  skills?: SkillMarketplaceStarterPackSkillStatus[]
  installedCount?: number
  totalCount?: number
}

export interface SkillMarketplacePacksResponse {
  ok: boolean
  packs?: SkillMarketplaceStarterPackView[]
  items?: SkillMarketplaceStarterPackView[]
  catalogSource?: string
  offline?: boolean
}

export type SkillMarketplacePackJobItemStatus =
  | "queued"
  | "installing"
  | "installed"
  | "already_installed"
  | "failed"

export interface SkillMarketplacePackJobItem {
  skillId: string
  name: string
  status: SkillMarketplacePackJobItemStatus
  error?: string
}

export interface SkillMarketplacePackJob {
  id: string
  packId: string
  status: "running" | "completed" | "partial_failed" | "failed"
  total: number
  completed: number
  succeeded: number
  failed: number
  items: SkillMarketplacePackJobItem[]
  createdAt?: string
  updatedAt?: string
}

export interface SkillMarketplaceUpdateItem {
  skillId: string
  marketId: string
  name: string
  installedVersion?: string
  latestVersion?: string
  installedCommitSha?: string
  latestCommitSha?: string
  updatedAt?: string
}

export interface SkillMarketplaceUpdatesResponse {
  ok: boolean
  items: SkillMarketplaceUpdateItem[]
  count?: number
}

export interface SkillMarketplaceResolveItem {
  id: string
  found: boolean
  installed: boolean
  installedSkillId?: string | null
  installable: boolean
  name?: string
  summary?: string
  trustLevel?: SkillMarketplaceTrustLevel
}

export interface SkillMarketplaceResolveResponse {
  ok: boolean
  items: SkillMarketplaceResolveItem[]
}

export type MissingSkillResolutionStatus = "ready" | "installable" | "unavailable"

export interface ResolvedMissingSkillItem {
  id: string
  label: string
  status: MissingSkillResolutionStatus
  memberHandles?: string[]
  summary?: string
}

const DISMISSED_MISSING_SKILLS_PREFIX = "rcodex:dismissed-missing-skills"

/** 仅放行安全公网 HTTPS/HTTP 链接，拦截 javascript:/data:/file: 等非法协议。 */
export function safeExternalHttpsUrl(raw?: string | null): string | null {
  const trimmed = typeof raw === "string" ? raw.trim() : ""
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

/** 从 Git 仓库地址提取紧凑展示名（例如 owner/repo）。 */
export function formatCompactRepoLabel(repoUrl?: string | null): string {
  const safe = safeExternalHttpsUrl(repoUrl)
  if (!safe) return ""
  try {
    const parsed = new URL(safe)
    const segments = parsed.pathname
      .replace(/\.git$/i, "")
      .split("/")
      .filter(Boolean)
    if (segments.length >= 2) {
      return `${segments[0]}/${segments[1]}`
    }
    return parsed.hostname
  } catch {
    return ""
  }
}

/** 将底层网络/进程异常转换为面向用户的简短中文说明，避免透出 git stderr 等内部术语。 */
export function formatSkillMarketplaceError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : ""
  const lower = raw.toLowerCase()
  if (!raw.trim()) return "安装失败，请稍后重试"
  if (lower.includes("timeout") || lower.includes("aborted") || lower.includes("timed out")) {
    return "网络连接超时，请检查网络或代理"
  }
  if (
    lower.includes("offline") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("network") ||
    lower.includes("failed to fetch")
  ) {
    return "当前网络暂不可用，请恢复后重试"
  }
  if (
    lower.includes("symlink") ||
    lower.includes("ssrf") ||
    lower.includes("private") ||
    lower.includes("unsafe") ||
    lower.includes("exceeds") ||
    lower.includes("too large") ||
    lower.includes("security")
  ) {
    return "技能未通过安全或大小校验，暂不可安装"
  }
  if (lower.includes("404") || lower.includes("not found") || lower.includes("enoent")) {
    return "来源仓库或技能内容暂不可访问"
  }
  if (
    /git\s+clone|stderr|enoent|econn|etag|subdir|r2|stack/i.test(raw) ||
    raw.length > 90
  ) {
    return "安装失败，请检查网络后重试"
  }
  return raw
}

export function formatMarketplaceSyncTime(iso?: string | null, nowMs = Date.now()): string {
  if (!iso) return "尚未同步"
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return "尚未同步"
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000))
  if (diffSec < 60) return "已同步 · 刚刚"
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `已同步 · ${diffMin} 分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `已同步 · ${diffHour} 小时前`
  return `已同步 · ${Math.floor(diffHour / 24)} 天前`
}

/**
 * 计算模板推荐技能的真实缺失清单：
 * 仅在 skillsLoaded === false 时返回空（未加载完成），当本机已装为 0 项时必须正常返回缺失项。
 */
export function computeUninstalledRecommendedSkills(
  recommendedSkills: readonly string[] | null | undefined,
  installedSkills: ReadonlySet<string>,
  skillsLoaded: boolean
): string[] {
  if (!skillsLoaded || !Array.isArray(recommendedSkills) || recommendedSkills.length === 0) {
    return []
  }
  const missing: string[] = []
  const seen = new Set<string>()
  for (const raw of recommendedSkills) {
    const trimmed = typeof raw === "string" ? raw.trim() : ""
    const key = trimmed.toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    if (!installedSkills.has(key)) {
      missing.push(trimmed)
    }
  }
  return missing
}

/** 计算组织蓝图所选成员的全部未安装推荐技能（含本机 0 技能空环境）。 */
export function computeBlueprintMissingSkills(
  members: ReadonlyArray<{
    memberKey: string
    recommendedSkills?: readonly string[]
  }> | null | undefined,
  includedMemberKeys: ReadonlySet<string> | null,
  installedSkills: ReadonlySet<string>,
  skillsLoaded: boolean
): string[] {
  if (!skillsLoaded || !Array.isArray(members)) return []
  const missing: string[] = []
  const seen = new Set<string>()
  for (const member of members) {
    if (includedMemberKeys && !includedMemberKeys.has(member.memberKey)) continue
    for (const raw of member.recommendedSkills ?? []) {
      const trimmed = typeof raw === "string" ? raw.trim() : ""
      const key = trimmed.toLowerCase()
      if (!key || seen.has(key)) continue
      seen.add(key)
      if (!installedSkills.has(key)) {
        missing.push(trimmed)
      }
    }
  }
  return missing
}

/** 结合市场 /resolve 接口结果输出三态：ready / installable / unavailable。 */
export function classifyRecommendedSkillsState(
  recommendedSkills: readonly string[] | null | undefined,
  installedSkills: ReadonlySet<string>,
  resolvedById: ReadonlyMap<string, SkillMarketplaceResolveItem>,
  skillsLoaded: boolean
): ResolvedMissingSkillItem[] {
  if (!skillsLoaded || !Array.isArray(recommendedSkills) || recommendedSkills.length === 0) {
    return []
  }
  const result: ResolvedMissingSkillItem[] = []
  const seen = new Set<string>()
  for (const raw of recommendedSkills) {
    const trimmed = typeof raw === "string" ? raw.trim() : ""
    const key = trimmed.toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    const resolved = resolvedById.get(key)
    if (installedSkills.has(key) || resolved?.installed) {
      result.push({
        id: trimmed,
        label: resolved?.name || trimmed,
        status: "ready",
        summary: resolved?.summary,
      })
    } else if (resolved?.found && resolved.installable) {
      result.push({
        id: trimmed,
        label: resolved.name || trimmed,
        status: "installable",
        summary: resolved.summary,
      })
    } else {
      result.push({
        id: trimmed,
        label: resolved?.name || trimmed,
        status: "unavailable",
        summary: resolved?.summary,
      })
    }
  }
  return result
}

export function buildMissingSkillsDismissKey(
  scope: "bot" | "group",
  targetId: string,
  skillIds: readonly string[]
): string {
  const sig = [...skillIds]
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join(",")
  return `${DISMISSED_MISSING_SKILLS_PREFIX}:${scope}:${targetId}:${sig}`
}

export function isMissingSkillsBannerDismissed(
  scope: "bot" | "group",
  targetId: string,
  skillIds: readonly string[],
  storage?: Pick<Storage, "getItem"> | null
): boolean {
  if (!targetId || skillIds.length === 0) return false
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.localStorage
        : null
  if (!targetStorage) return false
  try {
    return targetStorage.getItem(buildMissingSkillsDismissKey(scope, targetId, skillIds)) === "1"
  } catch {
    return false
  }
}

export function markMissingSkillsBannerDismissed(
  scope: "bot" | "group",
  targetId: string,
  skillIds: readonly string[],
  storage?: Pick<Storage, "setItem"> | null
): void {
  if (!targetId || skillIds.length === 0) return
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.localStorage
        : null
  if (!targetStorage) return
  try {
    targetStorage.setItem(buildMissingSkillsDismissKey(scope, targetId, skillIds), "1")
  } catch {
    // 忽略隐私模式下 localStorage 写入失败
  }
}
