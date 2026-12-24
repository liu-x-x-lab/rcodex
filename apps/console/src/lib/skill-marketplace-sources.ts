export interface MarketSource {
  id: string
  name: string
  kind: "json_index" | "git_repo"
  url: string
  enabled: boolean
  builtin: boolean
  preset: boolean
  skillCount: number
  lastSyncedAt?: string
  stale: boolean
  syncing: boolean
  truncated?: boolean
  lastError?: string
}

export interface MarketConflict {
  existingSkillId: string
  existingSourceId?: string
  suggestedSkillId: string
}

export type InstallChoice = { conflictStrategy: "rename"; targetSkillId: string } | { conflictStrategy: "overwrite" }

export function conflictFromError(err: unknown): MarketConflict | undefined {
  const e = err as { status?: number; code?: string; details?: Partial<MarketConflict> }
  const d = e?.details
  if (e?.status === 409 && e.code === "skill_id_conflict" && typeof d?.existingSkillId === "string" &&
      typeof d.suggestedSkillId === "string" && d.suggestedSkillId) {
    return { existingSkillId: d.existingSkillId, suggestedSkillId: d.suggestedSkillId, existingSourceId: d.existingSourceId }
  }
}

export function needsSkillReview(skill: { trustLevel: string; hasScripts?: boolean; scriptFiles?: string[] }) {
  return skill.trustLevel === "custom" || Boolean(skill.hasScripts || skill.scriptFiles?.length)
}

// 旧版 offline 只反映官方索引。社区源正在预热或可用时，不能连带禁用。
export function isCatalogOffline(resp: { sourcesSummary?: MarketSource[]; offline?: boolean; stale?: boolean }) {
  const active = resp.sourcesSummary?.filter(source => source.enabled && source.url)
  if (!active?.length) return Boolean(resp.offline || resp.stale)
  return active.every(source => !source.syncing && Boolean(source.lastError))
}

export function sourceProblem(message: string) {
  if (message === "source_empty") return "未找到有效技能"
  if (message.includes("timeout")) return "网络连接超时，请检查网络或代理"
  if (/^[a-z_]+$/i.test(message)) return "无法同步，请检查地址或网络"
  return message
}

export function sourceOptions(sources: MarketSource[]): Record<string, string> {
  return Object.fromEntries([["", "全部市场源"], ...sources.filter(s => s.enabled).map(s => [s.id, s.name] as const)])
}

export function validateSourceUrl(raw: string, sources: MarketSource[]) {
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== "https:" || url.username || url.password) throw new Error()
    const normalized = (value: string) => new URL(value).href.replace(/\/$/, "").replace(/\.git$/i, "")
    if (sources.some(s => s.url && normalized(s.url) === normalized(raw))) return "该市场源已存在"
  } catch {
    return "请输入有效的 HTTPS 地址"
  }
  return ""
}

export interface SourceInput {
  url: string
  name?: string
  gitRef?: string
  scanRoots?: string[]
}

// 注入请求器，沿用 Gateway 鉴权、节点路由与错误处理。
export function createSourceApi(request: <T>(path: string, options?: RequestInit & { timeoutMs?: number }) => Promise<T>) {
  const base = "/skill-center/marketplace/sources"
  const path = (id: string) => base + "/" + encodeURIComponent(id)
  return {
    list: (signal?: AbortSignal) => request<{ items: MarketSource[]; maxSources: number }>(base, { signal }),
    add: (input: SourceInput, signal: AbortSignal) => request<{ source: MarketSource }>(base, {
      method: "POST", body: JSON.stringify({ ...input, kind: "auto" }), signal, timeoutMs: 45000,
    }),
    toggle: (id: string, enabled: boolean) => request<{ source: MarketSource }>(path(id), {
      method: "PATCH", body: JSON.stringify({ enabled }),
    }),
    remove: (id: string) => request<{ sourceId: string }>(path(id), { method: "DELETE" }),
    refresh: async (id: string) => {
      const result = await request<{ source: MarketSource; refreshed: boolean; error?: string }>(
        path(id) + "/refresh", { method: "POST", timeoutMs: 60000 })
      if (!result.refreshed) throw new Error(sourceProblem(result.source?.lastError || result.error || "同步失败"))
      return result.source
    },
    refreshAll: () => request<{ items: MarketSource[]; failed: number }>(base + "/refresh", {
      method: "POST", timeoutMs: 260000,
    }),
  }
}
