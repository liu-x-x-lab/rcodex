import { createSourceApi } from "./skill-marketplace-sources.ts"
import { requestJson } from "@/lib/gateway-api"
import {
  notifySkillCenterChanged,
  type SkillBindings,
  type SkillCenterSkillView,
} from "@/lib/skill-center-api"
import {
  type SkillMarketplaceListResponse,
  type SkillMarketplacePackJob,
  type SkillMarketplacePacksResponse,
  type SkillMarketplacePreviewResponse,
  type SkillMarketplaceRecommendResponse,
  type SkillMarketplaceResolveResponse,
  type SkillMarketplaceSort,
  type SkillMarketplaceStarterPackView,
  type SkillMarketplaceTrustFilter,
  type SkillMarketplaceUpdatesResponse,
} from "./skill-marketplace-helpers.ts"

export * from "./skill-marketplace-helpers.ts"

export interface MarketplaceListQuery {
  sourceId?: string
  q?: string
  category?: string
  role?: string
  trustLevel?: SkillMarketplaceTrustFilter
  sort?: SkillMarketplaceSort
  page?: number
  pageSize?: number
  botId?: string
  refresh?: boolean
}

export interface MarketplaceRecommendQuery {
  botId?: string
  name?: string
  description?: string
  tags?: string[]
  roleTemplateId?: string
  recommendedSkills?: string[]
  limit?: number
}

export interface InstallMarketplaceSkillRequest {
  conflictStrategy?: "reject" | "overwrite" | "rename"
  targetSkillId?: string
  bindBotIds?: string[]
  bindings?: Partial<SkillBindings>
}

export interface InstallMarketplaceSkillResponse {
  ok: boolean
  alreadyInstalled: boolean
  item: SkillCenterSkillView
  boundBotIds: string[]
  failedBotIds?: Array<{ botId: string; message: string }>
}

export interface InstallMarketplacePackRequest {
  bindBotIds?: string[]
  skillIds?: string[]
}

export interface InstallMarketplacePackResponse {
  ok: boolean
  job: SkillMarketplacePackJob
}

function buildQuery(entries: Array<[string, string | number | boolean | undefined]>): string {
  const params = new URLSearchParams()
  for (const [key, val] of entries) {
    if (val === undefined || val === "") continue
    params.set(key, String(val))
  }
  const encoded = params.toString()
  return encoded ? `?${encoded}` : ""
}

export const skillMarketplaceApi = {
  sources: createSourceApi(requestJson),
  listSkills(
    query: MarketplaceListQuery = {},
    signal?: AbortSignal
  ): Promise<SkillMarketplaceListResponse> {
    const qs = buildQuery([
      ["sourceId", query.sourceId],
      ["q", query.q?.trim() || undefined],
      ["category", query.category && query.category !== "all" ? query.category : undefined],
      ["role", query.role || undefined],
      ["trustLevel", query.trustLevel || undefined],
      ["sort", query.sort || undefined],
      ["page", query.page],
      ["pageSize", query.pageSize],
      ["botId", query.botId || undefined],
      ["refresh", query.refresh ? "1" : undefined],
    ])
    return requestJson<SkillMarketplaceListResponse>(`/skill-center/marketplace/skills${qs}`, {
      signal,
    })
  },

  recommend(
    query: MarketplaceRecommendQuery = {},
    signal?: AbortSignal
  ): Promise<SkillMarketplaceRecommendResponse> {
    const qs = buildQuery([
      ["botId", query.botId || undefined],
      ["name", query.name || undefined],
      ["description", query.description || undefined],
      ["tags", query.tags && query.tags.length > 0 ? query.tags.join(",") : undefined],
      ["roleTemplateId", query.roleTemplateId || undefined],
      [
        "recommendedSkills",
        query.recommendedSkills && query.recommendedSkills.length > 0
          ? query.recommendedSkills.join(",")
          : undefined,
      ],
      ["limit", query.limit],
    ])
    return requestJson<SkillMarketplaceRecommendResponse>(
      `/skill-center/marketplace/recommend${qs}`,
      { signal }
    )
  },

  previewSkill(id: string, signal?: AbortSignal): Promise<SkillMarketplacePreviewResponse> {
    return requestJson<SkillMarketplacePreviewResponse>(
      `/skill-center/marketplace/skills/${encodeURIComponent(id)}/preview`,
      { signal }
    )
  },

  async installSkill(
    id: string,
    body: InstallMarketplaceSkillRequest = {}
  ): Promise<InstallMarketplaceSkillResponse> {
    const resp = await requestJson<InstallMarketplaceSkillResponse>(
      `/skill-center/marketplace/skills/${encodeURIComponent(id)}/install`,
      {
        method: "POST",
        body: JSON.stringify(body),
        timeoutMs: 40_000,
      }
    )
    notifySkillCenterChanged()
    return resp
  },

  async listPacks(
    botId?: string,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; packs: SkillMarketplaceStarterPackView[]; offline?: boolean }> {
    const qs = buildQuery([["botId", botId || undefined]])
    const resp = await requestJson<SkillMarketplacePacksResponse>(
      `/skill-center/marketplace/packs${qs}`,
      { signal }
    )
    const packs = Array.isArray(resp.packs)
      ? resp.packs
      : Array.isArray(resp.items)
        ? resp.items
        : []
    return {
      ok: Boolean(resp.ok),
      packs,
      offline: resp.offline,
    }
  },

  async installPack(
    packId: string,
    body: InstallMarketplacePackRequest = {}
  ): Promise<InstallMarketplacePackResponse> {
    return requestJson<InstallMarketplacePackResponse>(
      `/skill-center/marketplace/packs/${encodeURIComponent(packId)}/install`,
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    )
  },

  getPackJob(jobId: string, signal?: AbortSignal): Promise<{ ok: boolean; job: SkillMarketplacePackJob }> {
    return requestJson<{ ok: boolean; job: SkillMarketplacePackJob }>(
      `/skill-center/marketplace/jobs/${encodeURIComponent(jobId)}`,
      { signal }
    )
  },

  listUpdates(
    refresh = false,
    signal?: AbortSignal
  ): Promise<SkillMarketplaceUpdatesResponse> {
    const qs = buildQuery([["refresh", refresh ? "1" : undefined]])
    return requestJson<SkillMarketplaceUpdatesResponse>(
      `/skill-center/marketplace/updates${qs}`,
      { signal }
    )
  },

  async updateSkill(id: string): Promise<{ ok: boolean; item: SkillCenterSkillView }> {
    const resp = await requestJson<{ ok: boolean; item: SkillCenterSkillView }>(
      `/skill-center/marketplace/skills/${encodeURIComponent(id)}/update`,
      {
        method: "POST",
        timeoutMs: 40_000,
      }
    )
    notifySkillCenterChanged()
    return resp
  },

  resolveIds(ids: readonly string[], signal?: AbortSignal): Promise<SkillMarketplaceResolveResponse> {
    const normalized = ids.map((s) => s.trim()).filter(Boolean)
    if (normalized.length === 0) {
      return Promise.resolve({ ok: true, items: [] })
    }
    const qs = buildQuery([["ids", normalized.join(",")]])
    return requestJson<SkillMarketplaceResolveResponse>(
      `/skill-center/marketplace/resolve${qs}`,
      { signal }
    )
  },
}
