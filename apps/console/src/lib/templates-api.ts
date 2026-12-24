import { requestJson } from "@/lib/gateway-api"
import type {
  ApplyOrgBlueprintInput,
  ApplyOrgBlueprintResult,
  FromBotOrGroupScanResponse,
  OrgBlueprint,
  OrgBlueprintSummary,
  RoleTemplate,
  RoleTemplateSummary,
  TemplateCategory,
  TemplateCounts,
  TemplateListQuery,
} from "@/lib/template-library-helpers"

export * from "@/lib/template-library-helpers"

function buildTemplateListQueryString(query?: TemplateListQuery): string {
  if (!query) return ""
  const qs = new URLSearchParams()
  if (query.source && query.source !== "all") {
    qs.set("source", query.source)
  }
  if (query.category && query.category !== "all") {
    qs.set("category", query.category)
  }
  if (query.q && query.q.trim()) {
    qs.set("q", query.q.trim())
  }
  const encoded = qs.toString()
  return encoded ? `?${encoded}` : ""
}

export interface ListRoleTemplatesResponse {
  ok: boolean
  roles: RoleTemplateSummary[]
  counts: TemplateCounts
}

export interface ListOrgBlueprintsResponse {
  ok: boolean
  blueprints: OrgBlueprintSummary[]
  counts: TemplateCounts
}

export interface GetOrgBlueprintDetailResponse {
  ok: boolean
  blueprint: OrgBlueprint
  reusableBots: Record<
    string,
    {
      botId: string
      name: string
      avatar: import("@/lib/gateway-api").TaskBotAvatar
    }
  >
}

export interface CreateOrUpdateRoleTemplateInput {
  name: string
  description?: string
  category?: TemplateCategory
  recommendedRole?: RoleTemplate["recommendedRole"]
  defaultHandle?: string
  defaultFocus?: string
  avatar?: RoleTemplate["avatar"]
  recommendedSkills?: string[]
  executionMode?: "direct" | "plan-then-execute"
  permissionMode?: string
  worktreeMode?: "isolated" | "direct"
  tags?: string[]
  identity?: string
  soul?: string
  knowledgeFiles?: Array<{ path: string; content: string }>
}

export interface CreateOrUpdateOrgBlueprintInput {
  name: string
  description?: string
  category?: TemplateCategory
  requiresWorkspace?: boolean
  defaultWorktreeMode?: "isolated" | "direct"
  orchestration?: {
    autonomousEnabled?: boolean
    maxAutonomousHops?: number
    guidelines?: string
  }
  tags?: string[]
  members: OrgBlueprint["members"]
}

export interface RoleTemplateDraft {
  name: string
  description?: string
  category?: TemplateCategory
  recommendedRole?: RoleTemplate["recommendedRole"]
  defaultHandle?: string
  defaultFocus?: string
  identity?: string
  soul?: string
  recommendedSkills?: string[]
  tags?: string[]
  knowledgeFiles?: Array<{ path: string; content: string }>
}

export interface OrgBlueprintDraft {
  name: string
  description?: string
  category?: TemplateCategory
  requiresWorkspace?: boolean
  defaultWorktreeMode?: "isolated" | "direct"
  orchestration?: {
    autonomousEnabled?: boolean
    maxAutonomousHops?: number
    guidelines?: string
  }
  tags?: string[]
}

export interface SaveRoleFromBotInput {
  botId: string
  dryRun?: boolean
  autoRedact?: boolean
  acknowledgeWarnings?: boolean
  includeKnowledgePaths?: string[]
  overrides?: Partial<RoleTemplateDraft>
}

export interface SaveBlueprintFromGroupInput {
  groupId: string
  dryRun?: boolean
  autoRedact?: boolean
  acknowledgeWarnings?: boolean
  includeKnowledge?: boolean
  overrides?: Partial<OrgBlueprintDraft>
}

export const templatesApi = {
  listRoles: (query?: TemplateListQuery, signal?: AbortSignal) =>
    requestJson<ListRoleTemplatesResponse>(
      `/templates/roles${buildTemplateListQueryString(query)}`,
      { signal }
    ),

  getRole: (id: string, signal?: AbortSignal) =>
    requestJson<{ ok: boolean; role: RoleTemplate }>(
      `/templates/roles/${encodeURIComponent(id)}`,
      { signal }
    ),

  createRole: (input: CreateOrUpdateRoleTemplateInput) =>
    requestJson<{ ok: boolean; role: RoleTemplate }>("/templates/roles", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateRole: (id: string, patch: Partial<CreateOrUpdateRoleTemplateInput>) =>
    requestJson<{ ok: boolean; role: RoleTemplate }>(
      `/templates/roles/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      }
    ),

  deleteRole: (id: string) =>
    requestJson<{ ok: boolean }>(`/templates/roles/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  listBlueprints: (query?: TemplateListQuery, signal?: AbortSignal) =>
    requestJson<ListOrgBlueprintsResponse>(
      `/templates/blueprints${buildTemplateListQueryString(query)}`,
      { signal }
    ),

  getBlueprint: (id: string, signal?: AbortSignal) =>
    requestJson<GetOrgBlueprintDetailResponse>(
      `/templates/blueprints/${encodeURIComponent(id)}`,
      { signal }
    ),

  createBlueprint: (input: CreateOrUpdateOrgBlueprintInput) =>
    requestJson<{ ok: boolean; blueprint: OrgBlueprint }>("/templates/blueprints", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateBlueprint: (id: string, patch: Partial<CreateOrUpdateOrgBlueprintInput>) =>
    requestJson<{ ok: boolean; blueprint: OrgBlueprint }>(
      `/templates/blueprints/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      }
    ),

  deleteBlueprint: (id: string) =>
    requestJson<{ ok: boolean }>(`/templates/blueprints/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  saveRoleFromBot: (input: SaveRoleFromBotInput, signal?: AbortSignal) =>
    requestJson<FromBotOrGroupScanResponse<RoleTemplateDraft> & { role?: RoleTemplate }>(
      "/templates/roles/from-bot",
      {
        method: "POST",
        body: JSON.stringify(input),
        signal,
      }
    ),

  saveBlueprintFromGroup: (input: SaveBlueprintFromGroupInput, signal?: AbortSignal) =>
    requestJson<FromBotOrGroupScanResponse<OrgBlueprintDraft> & { blueprint?: OrgBlueprint }>(
      "/templates/blueprints/from-group",
      {
        method: "POST",
        body: JSON.stringify(input),
        signal,
      }
    ),

  applyBlueprint: (id: string, input: ApplyOrgBlueprintInput) =>
    requestJson<ApplyOrgBlueprintResult>(
      `/templates/blueprints/${encodeURIComponent(id)}/apply`,
      {
        method: "POST",
        body: JSON.stringify(input),
        timeoutMs: 60_000,
      }
    ),
}
