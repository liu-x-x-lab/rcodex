import type { TaskBotAvatar } from "./gateway-api"

export type TemplateSource = "builtin" | "custom"
export type TemplateSourceFilter = "all" | TemplateSource
export type TemplateCategory = "engineering" | "product-design" | "content-growth" | "general"
export type TemplateCategoryFilter = "all" | TemplateCategory
export type RoleKind = "lead" | "dev" | "ops" | "reviewer" | "specialist"
export type SanitizationSeverity = "warn" | "block"
export type TemplateLibraryTab = "blueprints" | "roles"

export interface SanitizationFinding {
  ruleId?: string
  severity?: SanitizationSeverity
  field: string
  line?: number
  matchPreview?: string
  snippet?: string
  suggestion: string
}

export interface KnowledgeCandidateFile {
  path: string
  sizeBytes: number
  selectable: boolean
  reason?: string
}

export interface RoleTemplateSummary {
  id: string
  schemaVersion?: number
  source: TemplateSource
  readonly?: boolean
  name: string
  description: string
  category: TemplateCategory
  recommendedRole: RoleKind
  defaultHandle?: string
  defaultFocus?: string
  avatar: TaskBotAvatar
  recommendedSkills: string[]
  knowledgeFileCount: number
  executionMode: "direct" | "plan-then-execute" | string
  permissionMode?: string
  worktreeMode?: "isolated" | "direct"
  modelPreference?: string
  tags: string[]
  createdAt?: string
  updatedAt: string
}

export interface RoleTemplate extends RoleTemplateSummary {
  identity: string
  soul: string
  knowledgeFiles: Array<{ path: string; content: string }>
}

export interface OrgBlueprintMemberPreview {
  memberKey: string
  roleTemplateId?: string
  name: string
  role: RoleKind
  handle: string
  focus: string
  avatar: TaskBotAvatar
}

export interface OrgBlueprintMemberSpec extends OrgBlueprintMemberPreview {
  description?: string
  executionMode?: string
  permissionMode?: string
  worktreeMode?: "isolated" | "direct"
  modelPreference?: string
  recommendedSkills: string[]
  identity: string
  soul: string
  knowledgeFiles?: Array<{ path: string; content: string }>
}

export interface OrgBlueprintSummary {
  id: string
  schemaVersion?: number
  source: TemplateSource
  readonly?: boolean
  name: string
  description: string
  category: TemplateCategory
  memberCount: number
  memberPreviews: OrgBlueprintMemberPreview[]
  requiresWorkspace: boolean
  defaultWorktreeMode: "isolated" | "direct"
  tags: string[]
  createdAt?: string
  updatedAt: string
}

export interface OrgBlueprint extends OrgBlueprintSummary {
  orchestration: {
    autonomousEnabled: boolean
    maxAutonomousHops: number
    guidelines: string
  }
  members: OrgBlueprintMemberSpec[]
}

export interface TemplateCounts {
  all: number
  builtin: number
  custom: number
}

export interface ReusableBotCandidate {
  botId: string
  name: string
  avatar: TaskBotAvatar
}

export interface BlueprintModelSelectionInput {
  provider: string
  providerConfigId?: string
  model?: string
  reasoningEffort?: string | null
}

/** 前端建群表单成员状态（提交时转换为后端 selectedMembers 结构）。 */
export interface ApplyOrgBlueprintMemberOverride {
  memberKey: string
  included: boolean
  mode: "reuse" | "create"
  reuseBotId?: string
  provider?: string
  providerConfigId?: string
  model?: string
  reasoningEffort?: string
}

export interface ApplyOrgBlueprintInput {
  clientRequestId?: string
  groupName: string
  description?: string
  workspacePath?: string
  worktreeMode?: "isolated" | "direct"
  reuseExistingStrategy?: "reuse" | "create_new"
  defaultModelSelection?: BlueprintModelSelectionInput
  selectedMembers?: Array<{
    memberKey: string
    enabled?: boolean
    reuseBotId?: string
    role?: RoleKind
    handle?: string
    modelSelection?: BlueprintModelSelectionInput
  }>
}

export interface BlueprintMissingSkillNotice {
  skillName: string
  memberHandles: string[]
}

export interface ApplyOrgBlueprintResult {
  ok: boolean
  group: import("./gateway-api").BotGroup
  createdBots: import("./gateway-api").TaskBot[]
  reusedBotIds: string[]
  missingSkills: BlueprintMissingSkillNotice[]
  warnings: string[]
}

export interface FromBotOrGroupScanResponse<T> {
  ok: boolean
  dryRun?: boolean
  draft?: T
  findings: SanitizationFinding[]
  strippedFields?: string[]
  availableKnowledgeFiles?: KnowledgeCandidateFile[]
  blocked?: boolean
}

export interface TemplateListQuery {
  source?: TemplateSourceFilter
  category?: TemplateCategoryFilter
  q?: string
}

export const TEMPLATE_SOURCE_OPTIONS: Array<{ id: TemplateSourceFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "builtin", label: "官方内置" },
  { id: "custom", label: "我的自定义" },
]

export const TEMPLATE_CATEGORY_OPTIONS: Array<{ id: TemplateCategoryFilter; label: string }> = [
  { id: "all", label: "全部分类" },
  { id: "engineering", label: "研发工程" },
  { id: "product-design", label: "产品设计" },
  { id: "content-growth", label: "内容增长" },
  { id: "general", label: "通用协作" },
]

export const TEMPLATE_EDIT_CATEGORY_OPTIONS: Array<{ id: TemplateCategory; label: string }> = [
  { id: "engineering", label: "研发工程" },
  { id: "product-design", label: "产品设计" },
  { id: "content-growth", label: "内容增长" },
  { id: "general", label: "通用协作" },
]

export const TEMPLATE_CATEGORY_FILTER_ITEMS: Record<TemplateCategoryFilter, string> = {
  all: "全部分类",
  engineering: "研发工程",
  "product-design": "产品设计",
  "content-growth": "内容增长",
  general: "通用协作",
}

export const TEMPLATE_EDIT_CATEGORY_ITEMS: Record<TemplateCategory, string> = {
  engineering: "研发工程",
  "product-design": "产品设计",
  "content-growth": "内容增长",
  general: "通用协作",
}

export function getTemplateCategoryLabel(category: TemplateCategory | string | undefined): string {
  switch (category) {
    case "engineering":
      return "研发工程"
    case "product-design":
      return "产品设计"
    case "content-growth":
      return "内容增长"
    case "general":
    default:
      return "通用协作"
  }
}

export function getRoleKindLabel(roleKind: RoleKind | string | undefined): string {
  switch (roleKind) {
    case "lead":
      return "负责人"
    case "dev":
      return "研发"
    case "ops":
      return "运维"
    case "reviewer":
      return "评审"
    case "specialist":
    default:
      return "专家"
  }
}

/** 根据 UI 视觉标尺返回成员角色徽章语义类名，严禁手写裸色值。 */
export function getRoleKindBadgeClass(roleKind: RoleKind | string | undefined): string {
  switch (roleKind) {
    case "lead":
      return "border-primary/25 bg-primary/10 text-primary"
    case "dev":
      return "border-info-border bg-info-soft text-info-foreground"
    case "ops":
      return "border-warning-border bg-warning-soft text-warning-foreground"
    case "reviewer":
      return "border-success-border bg-success-soft text-success-foreground"
    case "specialist":
    default:
      return "border-border bg-muted text-muted-foreground"
  }
}

export function getExecutionModeLabel(mode: string | undefined): string {
  switch (mode) {
    case "direct":
      return "直接执行"
    case "plan-then-execute":
      return "先规划后执行"
    case "autonomous":
      return "自主协作"
    case "supervised":
    default:
      return "先规划后执行"
  }
}

export function getWorktreeModeLabel(mode: string | undefined): string {
  return mode === "isolated" ? "独立工作副本" : "当前目录"
}

export function getWorkspaceRequirementLabel(
  req: boolean | "required" | "optional" | undefined
): string {
  return req === true || req === "required" ? "建议绑定目录" : "目录可选"
}

export function normalizeInstalledSkillNames(
  skills: Array<{ id?: string; name?: string }> | null | undefined
): Set<string> {
  const set = new Set<string>()
  if (!Array.isArray(skills)) return set
  for (const item of skills) {
    const id = typeof item?.id === "string" ? item.id.trim().toLowerCase() : ""
    const name = typeof item?.name === "string" ? item.name.trim().toLowerCase() : ""
    if (id) set.add(id)
    if (name) set.add(name)
  }
  return set
}

export function isRecommendedSkillInstalled(
  skillName: string,
  installedSet: Set<string>
): boolean {
  const normalized = skillName.trim().toLowerCase()
  if (!normalized) return false
  return installedSet.has(normalized)
}

export function buildBlueprintMemberOverrides(
  members: OrgBlueprintMemberSpec[],
  reusableBots: Record<string, ReusableBotCandidate>,
  reuseExistingBots: boolean,
  existing?: Map<string, ApplyOrgBlueprintMemberOverride>
): ApplyOrgBlueprintMemberOverride[] {
  return (members ?? []).map((member) => {
    const prev = existing?.get(member.memberKey)
    const candidate = reusableBots[member.memberKey]
    const defaultMode: "reuse" | "create" = reuseExistingBots && candidate ? "reuse" : "create"
    if (prev) {
      const canReuse = prev.mode === "reuse" && Boolean(candidate)
      return {
        ...prev,
        mode: canReuse ? "reuse" : "create",
        reuseBotId: canReuse ? candidate?.botId : undefined,
      }
    }
    return {
      memberKey: member.memberKey,
      included: true,
      mode: defaultMode,
      reuseBotId: defaultMode === "reuse" ? candidate?.botId : undefined,
    }
  })
}

export interface BlueprintSelectionSummary {
  includedCount: number
  createCount: number
  reuseCount: number
  hasReusableCandidates: boolean
}

export function summarizeBlueprintMemberSelection(
  members: OrgBlueprintMemberSpec[],
  overrides: ApplyOrgBlueprintMemberOverride[],
  reusableBots: Record<string, ReusableBotCandidate>
): BlueprintSelectionSummary {
  const overrideMap = new Map(overrides.map((item) => [item.memberKey, item]))
  let includedCount = 0
  let createCount = 0
  let reuseCount = 0
  let hasReusableCandidates = false

  for (const member of members ?? []) {
    if (reusableBots[member.memberKey]) {
      hasReusableCandidates = true
    }
    const item = overrideMap.get(member.memberKey)
    const included = item ? item.included : true
    if (!included) continue
    includedCount += 1
    if (item?.mode === "reuse" && (item.reuseBotId || reusableBots[member.memberKey]?.botId)) {
      reuseCount += 1
    } else {
      createCount += 1
    }
  }

  return {
    includedCount,
    createCount,
    reuseCount,
    hasReusableCandidates,
  }
}

export function collectBlueprintKnowledgeFiles(
  blueprint: OrgBlueprint | null | undefined
): Array<{ memberName: string; path: string }> {
  if (!blueprint || !Array.isArray(blueprint.members)) return []
  const items: Array<{ memberName: string; path: string }> = []
  for (const member of blueprint.members) {
    if (!Array.isArray(member.knowledgeFiles)) continue
    for (const file of member.knowledgeFiles) {
      if (file?.path) {
        items.push({ memberName: member.name, path: file.path })
      }
    }
  }
  return items
}

export function toBlueprintModelSelection(value?: {
  provider?: string
  providerConfigId?: string
  model?: string
  reasoningEffort?: string | null
}): BlueprintModelSelectionInput | undefined {
  const provider = value?.provider?.trim()
  if (!provider) return undefined
  return {
    provider,
    ...(value?.providerConfigId?.trim() ? { providerConfigId: value.providerConfigId.trim() } : {}),
    ...(value?.model?.trim() ? { model: value.model.trim() } : {}),
    ...(value?.reasoningEffort?.trim() ? { reasoningEffort: value.reasoningEffort.trim() } : {}),
  }
}

export function hasBlockingSanitizationFindings(findings: SanitizationFinding[]): boolean {
  return findings.some((item) => item.severity === "block")
}

export function formatSanitizationFieldLabel(field: string): string {
  switch (field) {
    case "identity":
      return "角色身份"
    case "soul":
      return "协作准则"
    case "guidelines":
    case "orchestration.guidelines":
      return "群协作规约"
    case "description":
      return "描述"
    case "name":
      return "名称"
    case "focus":
    case "defaultFocus":
      return "分工说明"
    default: {
      if (field.startsWith("knowledge:")) {
        return `知识文档（${field.slice("knowledge:".length)}）`
      }
      if (field.startsWith("knowledgeFiles[")) {
        return "知识文档"
      }
      const memberMatch = field.match(/^members\[([^\]]+)\](?:\.(.+))?$/)
      if (memberMatch) {
        const sub = memberMatch[2]
        if (sub === "identity") return `成员 ${memberMatch[1]} · 角色身份`
        if (sub === "soul") return `成员 ${memberMatch[1]} · 协作准则`
        if (sub === "focus") return `成员 ${memberMatch[1]} · 分工`
        return `成员 ${memberMatch[1]}`
      }
      if (field.startsWith("member:")) {
        return "成员配置"
      }
      if (field.startsWith("tags[")) {
        return "标签"
      }
      return field
    }
  }
}

export function filterRoleTemplatesClientSide(
  roles: RoleTemplateSummary[],
  opts: {
    source?: TemplateSourceFilter
    category?: TemplateCategoryFilter
    q?: string
  }
): RoleTemplateSummary[] {
  const q = opts.q?.trim().toLowerCase() ?? ""
  return roles.filter((role) => {
    if (opts.source && opts.source !== "all" && role.source !== opts.source) {
      return false
    }
    if (opts.category && opts.category !== "all" && role.category !== opts.category) {
      return false
    }
    if (!q) return true
    const haystack = [role.name, role.description, role.defaultHandle ?? "", ...(role.tags ?? [])]
      .join(" ")
      .toLowerCase()
    return haystack.includes(q)
  })
}

export function buildDuplicateSafeDisplayMessage(groupName: string, existingNames: string[]): boolean {
  const normalized = groupName.trim().toLowerCase()
  if (!normalized) return false
  return existingNames.some((name) => name.trim().toLowerCase() === normalized)
}

export function createClientRequestId(prefix = "tpl"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export const TEMPLATES_CHANGED_EVENT = "rcodex:templates-changed"

export function notifyTemplatesChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(TEMPLATES_CHANGED_EVENT))
  }
}

export interface TemplatesViewFocusRequest {
  tab?: TemplateLibraryTab
  source?: TemplateSourceFilter
  selectedId?: string
  nonce: number
}
