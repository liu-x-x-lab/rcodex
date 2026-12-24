/**
 * 智能体与协作群 AI 创建的共享类型、载荷构造与容错校验纯函数。
 * 保持零 UI/DOM 依赖，供 Console 组件与 Node 单元测试共同直接复用。
 */

export const AI_DRAFT_PROMPT_MAX_CHARS = 2000
export const AI_DRAFT_REQUEST_TIMEOUT_MS = 60_000
export const AI_DRAFT_HIGH_REASONING_REQUEST_TIMEOUT_MS = 105_000
export const BOTGROUP_MAX_MEMBERS = 12
export const BOTGROUP_MAX_NEW_BOTS = 6

const HIGH_REASONING_EFFORTS = new Set(["high", "xhigh", "ultra", "max"])

/** 根据推理强度解析前端请求超时时间；高强度预留更长思考窗口，避免长思考被过早掐断。 */
export function resolveAiDraftRequestTimeoutMs(reasoningEffort?: string | null): number {
  const normalized = typeof reasoningEffort === "string" ? reasoningEffort.trim().toLowerCase() : ""
  return HIGH_REASONING_EFFORTS.has(normalized)
    ? AI_DRAFT_HIGH_REASONING_REQUEST_TIMEOUT_MS
    : AI_DRAFT_REQUEST_TIMEOUT_MS
}

export interface AiDraftAvatarLike {
  mascot?: string
  accessory?: string
  palette?: string
  mediaUrl?: string | null
  mediaKind?: "image" | "video" | null
  posterUrl?: string | null
}

export interface AiDraftModelSelection {
  provider: string
  providerConfigId?: string
  model: string
  reasoningEffort?: string
}

export interface AiDraftCatalogModelLike {
  id: string
  supportedReasoningEfforts?: string[]
  reasoning?: {
    status?: string
    defaultEffort?: string
    efforts?: Array<{ id: string; label?: string }>
  }
}

export interface AiDraftCatalogProviderLike {
  provider: string
  providerConfigId?: string
  enabled: boolean
  defaultModel?: string
  models?: AiDraftCatalogModelLike[]
}

export interface AiDraftExistingBotLike {
  id: string
  name: string
  description?: string
}

export interface AiDraftModelPayload {
  provider?: string
  providerConfigId?: string
  model?: string
  reasoningEffort?: string
}

export interface AiDraftMeta {
  providerConfigId?: string
  provider?: string
  model?: string
  channel?: "lightweight" | "session" | string
  durationMs?: number
  usage?: {
    inputTokens?: number
    outputTokens?: number
    totalTokens?: number
  }
}

export interface GenerateTaskBotAiDraftInput extends AiDraftModelPayload {
  prompt: string
  workspacePath?: string
}

export interface TaskBotAiDraft {
  name: string
  description?: string
  identity?: string
  soul?: string
  template?: string
  executionMode?: string
  avatar?: AiDraftAvatarLike
}

export interface TaskBotAiDraftResponse {
  ok?: boolean
  draft: TaskBotAiDraft
  meta?: AiDraftMeta
  warnings?: string[]
}

export interface GenerateBotGroupAiDraftInput extends AiDraftModelPayload {
  prompt: string
  workspacePath?: string
  preferReuseExisting?: boolean
  maxNewBots?: number
}

export interface BotGroupAiDraftMember {
  mode: "reuse" | "create"
  existingBotId?: string
  role: string
  handle: string
  focus: string
  newBotDraft?: TaskBotAiDraft
}

export interface BotGroupAiDraft {
  name: string
  description?: string
  worktreeMode?: "isolated" | "direct" | string
  guidelines?: string
  members: BotGroupAiDraftMember[]
}

export interface BotGroupAiDraftResponse {
  ok?: boolean
  draft: BotGroupAiDraft
  meta?: AiDraftMeta
  warnings?: string[]
}

export interface BotGroupPendingNewBotDraft {
  tempId: string
  included: boolean
  role: string
  handle: string
  focus: string
  preservedWritableRole?: "dev" | "ops"
  modelOverride?: AiDraftModelSelection
  bot: TaskBotAiDraft
}

export interface BotGroupReusedMemberDraft {
  botId: string
  role: string
  handle?: string
  focus: string
  preservedWritableRole?: "dev" | "ops"
}

export interface CreateTaskBotPayloadInput {
  name: string
  description?: string
  workspacePath?: string
  provider?: string
  providerConfigId?: string
  model?: string
  reasoningEffort?: string
  executionMode?: string
  worktreeMode?: string
  permissionMode?: string
  template?: string
  roleTemplateId?: string
  identity?: string
  soul?: string
  avatar?: AiDraftAvatarLike
  tags?: string[]
}

export type CommitBotGroupAiMember =
  | {
      mode: "reuse"
      botId: string
      role: string
      handle?: string
      focus?: string
    }
  | {
      mode: "create"
      role: string
      handle?: string
      focus?: string
      bot: CreateTaskBotPayloadInput
    }

export interface CommitBotGroupAiInput {
  clientRequestId: string
  group: {
    name: string
    description?: string
    workspacePath?: string
    worktreeMode?: "isolated" | "direct"
    orchestration?: {
      autonomousEnabled?: boolean
      maxAutonomousHops?: number
      guidelines?: string
      autoRouteProviderConfigId?: string
      autoRouteModel?: string
    }
  }
  members: CommitBotGroupAiMember[]
}

export interface BotGroupAiCommitErrorInfo {
  message: string
  code: string
  rolledBack?: boolean
  partialCreatedBotIds: string[]
  rollbackWarnings: string[]
}

/** 生成 5 分钟幂等键，供协作群联动创建在断网重试时防止重复创建。 */
export function createAiCommitRequestId(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.()
  if (randomUuid) return randomUuid
  return `ai-commit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** 挑选首个可用的已启用模型默认值，并同步对齐所选模型的默认推理强度。 */
export function pickDefaultAiModelValue(
  catalog: ReadonlyArray<AiDraftCatalogProviderLike>
): AiDraftModelSelection {
  const enabled = catalog.filter((p) => p.enabled)
  const first =
    enabled.find((p) => Boolean(p.defaultModel || (p.models && p.models.length > 0))) ??
    enabled[0] ??
    catalog[0]
  if (!first) {
    return { provider: "", model: "", reasoningEffort: "" }
  }
  const model = first.defaultModel || first.models?.[0]?.id || ""
  const matchedModel = model ? first.models?.find((m) => m.id === model) : undefined
  const rawDefaultEffort = matchedModel?.reasoning?.defaultEffort?.trim() || ""
  const defaultEffort =
    rawDefaultEffort && rawDefaultEffort.toLowerCase() !== "default" ? rawDefaultEffort : ""
  return {
    provider: first.provider,
    providerConfigId: first.providerConfigId,
    model,
    reasoningEffort: defaultEffort,
  }
}

export function buildAiDraftModelPayload(
  value?: Partial<AiDraftModelSelection> | null
): AiDraftModelPayload {
  if (!value) return {}
  const payload: AiDraftModelPayload = {}
  if (value.provider?.trim()) payload.provider = value.provider.trim()
  if (value.providerConfigId?.trim()) payload.providerConfigId = value.providerConfigId.trim()
  if (value.model?.trim()) payload.model = value.model.trim()
  if (value.reasoningEffort?.trim()) payload.reasoningEffort = value.reasoningEffort.trim()
  return payload
}

/** 解析 AI 草稿生成错误，给出对用户友好的退路提示。 */
export function formatAiDraftErrorMessage(err: unknown): string {
  if (!err || typeof err !== "object") return "生成失败，请重试或手动填写"
  const rec = err as { status?: number; code?: string; message?: string }
  if (rec.code === "ai_draft_provider_unavailable" || rec.status === 422) {
    return rec.message || "当前所选模型源暂不可用于草稿生成，请切换其他模型或改为手动填写"
  }
  if (rec.code === "ai_draft_parse_failed" || rec.status === 502) {
    return rec.message || "模型未能生成有效方案格式，请重试或补充描述"
  }
  if (rec.status === 429) {
    return rec.message || "请求过于频繁，请稍后再试"
  }
  if (
    rec.code === "timeout" ||
    rec.code === "ai_draft_timeout" ||
    rec.status === 408 ||
    rec.status === 504
  ) {
    return "生成超时，请重试、降低推理强度、精简描述或改用其他模型"
  }
  return rec.message || "生成失败，请重试或手动填写"
}

/** 解析协作群联动建群提交错误，提取后端 Saga 回滚结果与残留警告。 */
export function parseBotGroupAiCommitError(err: unknown): BotGroupAiCommitErrorInfo {
  const fallbackMsg = err instanceof Error ? err.message : "创建群失败，请检查成员配置后重试"
  if (!err || typeof err !== "object") {
    return { message: fallbackMsg, code: "", partialCreatedBotIds: [], rollbackWarnings: [] }
  }
  const rec = err as {
    code?: string
    message?: string
    details?: Record<string, unknown>
  }
  const details = rec.details && typeof rec.details === "object" ? rec.details : undefined
  const code =
    (typeof details?.code === "string" && details.code) ||
    (typeof rec.code === "string" ? rec.code : "")
  const rolledBack = typeof details?.rolledBack === "boolean" ? details.rolledBack : undefined
  const partialCreatedBotIds = Array.isArray(details?.partialCreatedBotIds)
    ? details.partialCreatedBotIds.filter((id): id is string => typeof id === "string" && Boolean(id))
    : []
  const rollbackWarnings = Array.isArray(details?.rollbackWarnings)
    ? details.rollbackWarnings.filter((w): w is string => typeof w === "string" && Boolean(w.trim()))
    : []
  const rawMessage =
    (typeof details?.message === "string" && details.message.trim()) ||
    (typeof rec.message === "string" && rec.message.trim()) ||
    (typeof details?.error === "string" && details.error.trim()) ||
    fallbackMsg

  let message = rawMessage
  if (rolledBack === true && rollbackWarnings.length === 0) {
    message = `${rawMessage}（已自动回滚本批新建成员，可调整后重试）`
  } else if (rolledBack === false || rollbackWarnings.length > 0) {
    const suffix = rollbackWarnings.length > 0 ? `：${rollbackWarnings.join("；")}` : ""
    message = `${rawMessage}（部分新建成员未能自动回滚${suffix}）`
  }

  return {
    message,
    code,
    rolledBack,
    partialCreatedBotIds,
    rollbackWarnings,
  }
}

function normalizeDraftHandle(raw: string, usedHandles: Set<string>, fallbackPrefix: string): string {
  const sanitized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
  const candidate = sanitized && /^[a-z0-9]/.test(sanitized) ? sanitized : fallbackPrefix
  if (!usedHandles.has(candidate)) {
    usedHandles.add(candidate)
    return candidate
  }
  for (let i = 2; i < 99; i += 1) {
    const suffix = `-${i}`
    const next = `${candidate.slice(0, Math.max(1, 24 - suffix.length))}${suffix}`
    if (!usedHandles.has(next)) {
      usedHandles.add(next)
      return next
    }
  }
  usedHandles.add(candidate)
  return candidate
}

function normalizeAiMemberRole(rawRole: string, hasWorkspace: boolean, hasLeadAlready: boolean): {
  role: string
  hasLead: boolean
  preservedWritableRole?: "dev" | "ops"
} {
  const lower = rawRole.trim().toLowerCase()
  if (lower === "lead" && !hasLeadAlready) {
    return { role: "lead", hasLead: true }
  }
  if (lower === "ops") {
    return {
      role: hasWorkspace ? "ops" : "specialist",
      hasLead: hasLeadAlready,
      preservedWritableRole: "ops",
    }
  }
  if (lower === "dev" || lower === "developer") {
    return {
      role: hasWorkspace ? "dev" : "specialist",
      hasLead: hasLeadAlready,
      preservedWritableRole: "dev",
    }
  }
  return { role: "specialist", hasLead: hasLeadAlready }
}

/**
 * 将 AI 生成的协作群草案安全转换为前端草稿状态：
 * - 校验复用成员 ID 必须真实存在于已有智能体列表中，防止 AI 幻觉 ID；
 * - 确保群负责人（lead）唯一、成员 handle 去重且总成员数不超过 12 位。
 */
export function hydrateBotGroupAiDraft(
  draft: BotGroupAiDraft,
  existingBots: ReadonlyArray<AiDraftExistingBotLike>,
  workspacePath: string
): {
  name: string
  description: string
  worktreeMode: "isolated" | "direct"
  guidelines: string
  reusedMembers: BotGroupReusedMemberDraft[]
  pendingNewBots: BotGroupPendingNewBotDraft[]
  localWarnings: string[]
} {
  const botsById = new Map(existingBots.map((b) => [b.id, b]))
  const hasWorkspace = Boolean(workspacePath.trim())
  const usedReusedBotIds = new Set<string>()
  const usedHandles = new Set<string>()
  const reusedMembers: BotGroupReusedMemberDraft[] = []
  const pendingNewBots: BotGroupPendingNewBotDraft[] = []
  const localWarnings: string[] = []
  let hasLead = false

  const rawMembers = Array.isArray(draft.members) ? draft.members : []
  for (let idx = 0; idx < rawMembers.length; idx += 1) {
    if (reusedMembers.length + pendingNewBots.length >= BOTGROUP_MAX_MEMBERS) {
      localWarnings.push(`成员数量已超过上限（${BOTGROUP_MAX_MEMBERS} 位），超出部分已略过`)
      break
    }
    const item = rawMembers[idx]
    if (!item) continue

    if (item.mode === "reuse") {
      const botId = (item.existingBotId || "").trim()
      const matched = botsById.get(botId)
      if (!matched) {
        if (botId) {
          localWarnings.push(`已过滤不存在的推荐成员标识（${botId}）`)
        }
        continue
      }
      if (usedReusedBotIds.has(botId)) continue
      usedReusedBotIds.add(botId)
      const normalized = normalizeAiMemberRole(item.role || "specialist", hasWorkspace, hasLead)
      hasLead = normalized.hasLead
      const handle = normalizeDraftHandle(item.handle || botId, usedHandles, `member-${idx + 1}`)
      reusedMembers.push({
        botId,
        role: normalized.role,
        handle,
        focus: (item.focus || matched.description || "").trim().slice(0, 300),
        ...(normalized.preservedWritableRole
          ? { preservedWritableRole: normalized.preservedWritableRole }
          : {}),
      })
      continue
    }

    if (item.mode === "create" && item.newBotDraft?.name?.trim()) {
      const normalized = normalizeAiMemberRole(item.role || "specialist", hasWorkspace, hasLead)
      hasLead = normalized.hasLead
      const handle = normalizeDraftHandle(
        item.handle || `agent-${idx + 1}`,
        usedHandles,
        `agent-${idx + 1}`
      )
      pendingNewBots.push({
        tempId: `new-bot-${Date.now().toString(36)}-${idx}`,
        included: true,
        role: normalized.role,
        handle,
        focus: (item.focus || item.newBotDraft.description || "").trim().slice(0, 300),
        ...(normalized.preservedWritableRole
          ? { preservedWritableRole: normalized.preservedWritableRole }
          : {}),
        bot: {
          name: item.newBotDraft.name.trim().slice(0, 80),
          description: item.newBotDraft.description?.trim() || "",
          identity: item.newBotDraft.identity?.trim() || "",
          soul: item.newBotDraft.soul?.trim() || "",
          template: item.newBotDraft.template?.trim() || undefined,
          executionMode: item.newBotDraft.executionMode?.trim() || undefined,
          avatar: item.newBotDraft.avatar,
        },
      })
    }
  }

  // 若整个团队没有负责人，默认提升首位复用或新建成员为 lead
  if (!hasLead) {
    if (reusedMembers.length > 0) {
      reusedMembers[0] = { ...reusedMembers[0], role: "lead" }
    } else if (pendingNewBots.length > 0) {
      pendingNewBots[0] = { ...pendingNewBots[0], role: "lead" }
    }
  }

  return {
    name: (draft.name || "").trim().slice(0, 80),
    description: (draft.description || "").trim().slice(0, 300),
    worktreeMode: draft.worktreeMode === "direct" ? "direct" : "isolated",
    guidelines: (draft.guidelines || "").trim().slice(0, 6000),
    reusedMembers,
    pendingNewBots,
    localWarnings,
  }
}

/** 构造 `POST /botgroups/ai-commit` 成员数组，严格遵循统一默认执行模型 + 单人覆写规则。 */
export function buildCommitBotGroupAiMembersPayload(params: {
  reusedMembers: ReadonlyArray<BotGroupReusedMemberDraft>
  pendingNewBots: ReadonlyArray<BotGroupPendingNewBotDraft>
  defaultNewBotModel?: AiDraftModelSelection | null
  workspacePath?: string
}): CommitBotGroupAiMember[] {
  const ws = params.workspacePath?.trim() || undefined
  const members: CommitBotGroupAiMember[] = []

  for (const m of params.reusedMembers) {
    members.push({
      mode: "reuse",
      botId: m.botId,
      role: m.role,
      ...(m.handle ? { handle: m.handle } : {}),
      focus: m.focus.trim(),
    })
  }

  for (const item of params.pendingNewBots) {
    if (!item.included) continue
    const effectiveModel =
      item.modelOverride && (item.modelOverride.provider || item.modelOverride.model)
        ? item.modelOverride
        : params.defaultNewBotModel
    const modelFields = buildAiDraftModelPayload(effectiveModel)
    members.push({
      mode: "create",
      role: item.role,
      ...(item.handle ? { handle: item.handle } : {}),
      focus: item.focus.trim(),
      bot: {
        name: item.bot.name.trim(),
        ...(item.bot.description?.trim() ? { description: item.bot.description.trim() } : {}),
        ...(item.bot.identity?.trim() ? { identity: item.bot.identity.trim() } : {}),
        ...(item.bot.soul?.trim() ? { soul: item.bot.soul.trim() } : {}),
        ...(item.bot.template?.trim() ? { template: item.bot.template.trim() } : {}),
        ...(item.bot.executionMode?.trim() ? { executionMode: item.bot.executionMode.trim() } : {}),
        ...(item.bot.avatar ? { avatar: item.bot.avatar } : {}),
        ...(ws ? { workspacePath: ws } : {}),
        ...modelFields,
      },
    })
  }

  return members
}
