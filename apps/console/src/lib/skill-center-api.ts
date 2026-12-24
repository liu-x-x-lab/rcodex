import { requestJson } from "@/lib/gateway-api"
import {
  ALL_SKILL_TARGET_RUNTIMES,
  aggregateSkillProjectionState,
  buildSkillExportMarkdown,
  formatSkillRuntimeLabel,
  normalizeSkillRuntimes,
  redactMcpTarget,
  serializeSelectedSkillRuntimes,
  SKILL_BINDING_MAX_ITEMS,
  SKILL_ID_PATTERN,
  SKILL_RUNTIME_LABELS,
  slugifySkillId,
  summarizeScopedSkillBindings,
  validateLocalSkillNewId,
  type AggregatedProjectionStatus,
  type McpTransportType,
  type SkillRuntimeId,
  type SkillTargetRuntime,
} from "@/lib/skill-center-helpers"

export {
  ALL_SKILL_TARGET_RUNTIMES,
  aggregateSkillProjectionState,
  buildSkillExportMarkdown,
  formatSkillRuntimeLabel,
  normalizeSkillRuntimes,
  redactMcpTarget,
  serializeSelectedSkillRuntimes,
  SKILL_BINDING_MAX_ITEMS,
  SKILL_ID_PATTERN,
  SKILL_RUNTIME_LABELS,
  slugifySkillId,
  summarizeScopedSkillBindings,
  validateLocalSkillNewId,
  type AggregatedProjectionStatus,
  type McpTransportType,
  type SkillRuntimeId,
  type SkillTargetRuntime,
}

export const SKILL_CENTER_CHANGED_EVENT = "rcodex:skill-center-changed"

export function notifySkillCenterChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SKILL_CENTER_CHANGED_EVENT))
  }
}

export const SKILL_RUNTIME_OPTIONS: Array<{ id: SkillTargetRuntime; label: string }> =
  ALL_SKILL_TARGET_RUNTIMES.map((id) => ({
    id,
    label: SKILL_RUNTIME_LABELS[id],
  }))

export type SkillOrigin = "center" | "v1-plugin"
export type SkillSourceKind =
  | "local"
  | "git"
  | "migrated"
  | "adopted"
  | "v1-plugin"
  | "custom"
  | "builtin"

export interface SkillBindings {
  scope: "global" | "scoped"
  runtimes?: SkillTargetRuntime[]
  projectIds?: string[]
  workspacePaths?: string[]
  botIds?: string[]
  groupIds?: string[]
}

export interface SkillProjectionStatusItem {
  runtime: SkillTargetRuntime
  mode: "symlink" | "prompt" | "skipped"
  state: "synced" | "degraded" | "error" | "not_applicable"
  targetCount?: number
  message?: string
}

export interface SkillCenterSkillView {
  id: string
  name: string
  description?: string
  origin: SkillOrigin
  readonly?: boolean
  source?: SkillSourceKind
  pluginId?: string
  pluginName?: string
  enabled: boolean
  markdown?: string
  repoUrl?: string
  gitRef?: string
  ref?: string
  subdir?: string
  adoptedFromPath?: string
  bindings: SkillBindings
  projections?: SkillProjectionStatusItem[]
  createdAt?: string
  updatedAt?: string
}

export interface SkillCenterSkillsResponse {
  ok: boolean
  skillsDir?: string
  maxSkills?: number
  items: SkillCenterSkillView[]
}

export interface CreateSkillRequest {
  id: string
  name: string
  description?: string
  markdown?: string
  repoUrl?: string
  gitRef?: string
  ref?: string
  subdir?: string
  bindings?: SkillBindings
}

export interface UpdateSkillRequest {
  name?: string
  description?: string
  enabled?: boolean
  markdown?: string
  gitRef?: string
  ref?: string
  bindings?: SkillBindings
}

export type LocalSkillCandidateSource = "agents" | "codex" | "claude" | "gemini" | "pi-agent"

export interface LocalSkillCandidate {
  id: string
  suggestedId: string
  name: string
  description: string
  source: LocalSkillCandidateSource
  sourceDir: string
  sourcePath: string
  skillFilePath: string
  isSymlink: boolean
  conflictsWithGatewayId: boolean
  duplicatePaths?: string[]
}

export interface LocalSkillCandidatesResponse {
  ok: boolean
  items: LocalSkillCandidate[]
}

export interface AdoptLocalSkillRequest {
  sourcePath: string
  id?: string
  mode?: "move" | "copy"
  name?: string
  description?: string
  bindings?: SkillBindings
}

export interface AdoptLocalSkillResponse {
  ok: boolean
  mode: "move" | "copy"
  item: SkillCenterSkillView
  removedOriginalPath?: string
}

export interface SyncProjectionsResponse {
  ok: boolean
  syncedAt: string
  skillCount: number
}

export interface McpLastTestResult {
  ok: boolean
  latencyMs?: number
  toolCount?: number
  toolsPreview?: string[]
  error?: string
  testedAt?: string
}

export interface SkillCenterMcpView {
  id: string
  name: string
  origin?: SkillOrigin
  pluginId?: string
  pluginName?: string
  transport: McpTransportType
  enabled: boolean
  command?: string
  args?: string[]
  cwd?: string
  url?: string
  headers?: Record<string, string>
  env?: Record<string, string>
  configuredSecrets: string[]
  runtimes?: SkillRuntimeId[]
  shadowedBySkillCenter?: boolean
  lastTest?: McpLastTestResult
}

export interface SkillCenterMcpListResponse {
  ok: boolean
  items: SkillCenterMcpView[]
}

export interface CreateMcpServerRequest {
  id: string
  name: string
  transport: McpTransportType
  command?: string
  args?: string[]
  cwd?: string
  url?: string
  headers?: Record<string, string>
  env?: Record<string, string>
  secrets?: Record<string, string>
  enabled?: boolean
  runtimes?: SkillRuntimeId[]
}

export interface UpdateMcpServerRequest {
  name?: string
  transport?: McpTransportType
  command?: string
  args?: string[]
  cwd?: string
  url?: string
  headers?: Record<string, string>
  env?: Record<string, string>
  secrets?: Record<string, string>
  clearSecrets?: string[]
  enabled?: boolean
  runtimes?: SkillRuntimeId[]
}

export interface McpTestResponse {
  ok: boolean
  latencyMs?: number
  toolCount?: number
  toolsPreview?: string[]
  error?: string
}

export type MigrateConflictStrategy = "skip" | "rename" | "overwrite"

export interface MigrateFromPluginRequest {
  skills?: boolean
  mcpServers?: boolean
  conflictStrategy?: MigrateConflictStrategy
}

export interface MigrateFromPluginResponse {
  ok: boolean
  migratedSkills: number
  migratedMcpServers: number
  skipped?: string[]
}

export const skillCenterApi = {
  listSkills(): Promise<SkillCenterSkillsResponse> {
    return requestJson<SkillCenterSkillsResponse>("/skill-center/skills")
  },

  async createSkill(body: CreateSkillRequest): Promise<{ ok: boolean; item: SkillCenterSkillView }> {
    const resp = await requestJson<{ ok: boolean; item: SkillCenterSkillView }>("/skill-center/skills", {
      method: "POST",
      body: JSON.stringify(body),
      timeoutMs: body.repoUrl ? 35_000 : undefined,
    })
    notifySkillCenterChanged()
    return resp
  },

  async updateSkill(
    id: string,
    body: UpdateSkillRequest,
  ): Promise<{ ok: boolean; item: SkillCenterSkillView }> {
    const resp = await requestJson<{ ok: boolean; item: SkillCenterSkillView }>(
      `/skill-center/skills/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: JSON.stringify(body),
      },
    )
    notifySkillCenterChanged()
    return resp
  },

  async deleteSkill(id: string): Promise<{ ok: boolean; id: string }> {
    const resp = await requestJson<{ ok: boolean; id: string }>(
      `/skill-center/skills/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
      },
    )
    notifySkillCenterChanged()
    return resp
  },

  listLocalCandidates(forceRefresh = false): Promise<LocalSkillCandidatesResponse> {
    return requestJson<LocalSkillCandidatesResponse>(
      `/skill-center/local-candidates${forceRefresh ? "?refresh=1" : ""}`,
    )
  },

  async adoptLocalSkill(body: AdoptLocalSkillRequest): Promise<AdoptLocalSkillResponse> {
    const resp = await requestJson<AdoptLocalSkillResponse>("/skill-center/adopt", {
      method: "POST",
      body: JSON.stringify({
        ...body,
        mode: body.mode ?? "move",
      }),
    })
    notifySkillCenterChanged()
    return resp
  },

  async syncProjections(runtime?: SkillTargetRuntime): Promise<SyncProjectionsResponse> {
    const resp = await requestJson<SyncProjectionsResponse>("/skill-center/projections/sync", {
      method: "POST",
      body: JSON.stringify(runtime ? { runtime } : {}),
    })
    notifySkillCenterChanged()
    return resp
  },

  listMcpServers(): Promise<SkillCenterMcpListResponse> {
    return requestJson<SkillCenterMcpListResponse>("/skill-center/mcp-servers")
  },

  async createMcpServer(
    body: CreateMcpServerRequest,
  ): Promise<{ ok: boolean; item: SkillCenterMcpView }> {
    const resp = await requestJson<{ ok: boolean; item: SkillCenterMcpView }>(
      "/skill-center/mcp-servers",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    )
    notifySkillCenterChanged()
    return resp
  },

  async updateMcpServer(
    id: string,
    body: UpdateMcpServerRequest,
  ): Promise<{ ok: boolean; item: SkillCenterMcpView }> {
    const resp = await requestJson<{ ok: boolean; item: SkillCenterMcpView }>(
      `/skill-center/mcp-servers/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: JSON.stringify(body),
      },
    )
    notifySkillCenterChanged()
    return resp
  },

  testMcpServer(id: string): Promise<McpTestResponse> {
    return requestJson<McpTestResponse>(
      `/skill-center/mcp-servers/${encodeURIComponent(id)}/test`,
      {
        method: "POST",
        timeoutMs: 12_000,
      },
    )
  },

  async deleteMcpServer(id: string): Promise<{ ok: boolean; id: string }> {
    const resp = await requestJson<{ ok: boolean; id: string }>(
      `/skill-center/mcp-servers/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
      },
    )
    notifySkillCenterChanged()
    return resp
  },

  async migrateFromPlugin(
    pluginId: string,
    body: MigrateFromPluginRequest,
  ): Promise<MigrateFromPluginResponse> {
    const resp = await requestJson<MigrateFromPluginResponse>(
      `/skill-center/migrate-from-plugin/${encodeURIComponent(pluginId)}`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    )
    notifySkillCenterChanged()
    return resp
  },
}
