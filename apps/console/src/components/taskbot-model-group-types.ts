import type * as React from "react"
import type {
  ModelCatalogModel,
  ModelCatalogProvider,
  ModelPickerValue,
} from "@/components/model-picker-popover"
import type {
  TaskBot,
  TaskBotModelGroup,
  TaskBotModelGroupSwitchRecord,
  TaskBotModelSpec,
} from "@/lib/gateway-api"
import type { QuotaSummaryItem } from "@/lib/platform-api"

export type ModelGroupView = TaskBotModelGroup & {
  providerDisplayName?: string
  providerType?: string
  providerHealth: "ready" | "disabled" | "missing" | "missing_credentials"
  effectiveModel?: string
  memberBotIds: string[]
  memberCount: number
  runningMemberCount: number
}

export type ModelSpecDraft = ModelPickerValue

export interface ModelGroupDialogProps {
  catalog: ModelCatalogProvider[]
  bots: TaskBot[]
  onRefresh: () => void
  createOpen: boolean
  setCreateOpen: (open: boolean) => void
  createName: string
  setCreateName: (value: string) => void
  createDescription: string
  setCreateDescription: (value: string) => void
  createModel: ModelSpecDraft
  setCreateModel: (value: ModelSpecDraft) => void
  createMembers: string[]
  setCreateMembers: React.Dispatch<React.SetStateAction<string[]>>
  saving: boolean
  deleteOpen: boolean
  setDeleteOpen: (open: boolean) => void
  deleting: boolean
  dialogError: string | null
  clearDialogError: () => void
  onCreate: () => void
  onDelete: () => void
  resetCreate: () => void
}

export function toModelDraft(group?: Partial<TaskBotModelSpec> | ModelGroupView): ModelSpecDraft {
  return {
    provider: group?.provider ?? "",
    providerConfigId: group?.providerConfigId || undefined,
    model: group?.model ?? "",
    reasoningEffort: group?.reasoningEffort ?? "",
  }
}

export function modelLabel(group: ModelGroupView): string {
  return (
    group.effectiveModel ||
    group.model ||
    group.providerDisplayName ||
    group.provider
  )
}

export function healthLabel(health: ModelGroupView["providerHealth"]): string {
  switch (health) {
    case "ready":
      return "可用"
    case "disabled":
      return "已停用"
    case "missing_credentials":
      return "缺少凭据"
    case "missing":
      return "Provider 不存在"
  }
}

export function modelDraftReady(draft: ModelSpecDraft): boolean {
  return Boolean(draft.provider && draft.providerConfigId)
}

export interface ModelGroupPatchPayload {
  name?: string
  description?: string
  expectedRevision: number
  provider?: string
  providerConfigId?: string
  model?: string | null
  reasoningEffort?: string | null
}

export function buildModelGroupPatchPayload(input: {
  metaDraft: { name: string; description: string }
  modelDraft: ModelSpecDraft
  modelChanged: boolean
  expectedRevision: number
}): ModelGroupPatchPayload {
  const payload: ModelGroupPatchPayload = {
    name: input.metaDraft.name.trim(),
    description: input.metaDraft.description.trim(),
    expectedRevision: input.expectedRevision,
  }

  if (input.modelChanged) {
    payload.provider = input.modelDraft.provider
    payload.providerConfigId = input.modelDraft.providerConfigId
    // 同 Provider 切回默认模型或无推理档位时必须显式传 null，防止后端回填旧值
    payload.model = input.modelDraft.model ? input.modelDraft.model : null
    payload.reasoningEffort = input.modelDraft.reasoningEffort
      ? input.modelDraft.reasoningEffort
      : null
  }

  return payload
}

/** 仅构建模型切换 PATCH 载荷（不含 name/description，用于 1-click 即时切档与撤销）。 */
export function buildModelGroupSwitchPayload(input: {
  spec: {
    provider: string
    providerConfigId: string
    model?: string | null
    reasoningEffort?: string | null
  }
  expectedRevision: number
}): ModelGroupPatchPayload {
  return {
    expectedRevision: input.expectedRevision,
    provider: input.spec.provider,
    providerConfigId: input.spec.providerConfigId,
    model: input.spec.model ? input.spec.model : null,
    reasoningEffort: input.spec.reasoningEffort ? input.spec.reasoningEffort : null,
  }
}

export {
  buildDetachMemberModelPatch,
  buildStandaloneBotModelPatch,
  type DetachMemberModelPatchPayload,
  type StandaloneBotModelPatchPayload,
} from "../lib/taskbot-model-group-single-bot.ts"

export function modelDraftEqual(a: ModelSpecDraft, b: ModelSpecDraft): boolean {
  return (
    (a.provider || "") === (b.provider || "") &&
    (a.providerConfigId || "") === (b.providerConfigId || "") &&
    (a.model || "") === (b.model || "") &&
    (a.reasoningEffort || "") === (b.reasoningEffort || "")
  )
}

export function isBotRunning(bot: TaskBot): boolean {
  return Boolean(
    (bot.stats?.runningChatCount ?? 0) > 0 ||
      (bot.stats?.runningScheduleCount ?? 0) > 0 ||
      (bot.scheduleSummary?.runningCount ?? 0) > 0 ||
      bot.heartbeatState?.running
  )
}

// 以目标组的最新成员快照锁定已有成员，跨组权限只由本次新增名单决定。
export function memberSelection(
  bots: TaskBot[],
  ids: string[],
  target?: ModelGroupView
) {
  const locked = new Set(target?.memberBotIds)
  const picked = new Set(ids.filter((id) => !locked.has(id)))
  const selected = bots.filter((bot) => picked.has(bot.id))
  const transfers = selected.filter(
    (bot) => bot.modelGroupId && bot.modelGroupId !== target?.id
  )
  return {
    selected,
    transfers,
    missing: picked.size !== selected.length,
    allowTransfer: transfers.length > 0,
  }
}

/** 收集跨组调入涉及的来源分组版本映射，用于服务端并发归属校验。 */
export function collectExpectedSourceRevisions(
  bots: readonly TaskBot[],
  selectedBotIds: readonly string[],
  groups: readonly ModelGroupView[],
  targetGroupId?: string
): Record<string, number> {
  const groupRevisionById = new Map(groups.map((g) => [g.id, g.revision]))
  const pickedSet = new Set(selectedBotIds)
  const revisions: Record<string, number> = {}
  for (const bot of bots) {
    if (!pickedSet.has(bot.id)) continue
    const sourceId = bot.modelGroupId
    if (!sourceId || sourceId === targetGroupId) continue
    const rev = groupRevisionById.get(sourceId)
    if (typeof rev === "number") {
      revisions[sourceId] = rev
    }
  }
  return revisions
}

export function toggleMembers(current: string[], visible: string[]) {
  const next = new Set(current)
  const clear = visible.every((id) => next.has(id))
  for (const id of visible)
    if (clear) next.delete(id)
    else next.add(id)
  return [...next]
}

export function modelDraftLabel(
  draft: ModelSpecDraft,
  catalog: ModelCatalogProvider[]
): string {
  const provider = findProviderInCatalog(draft, catalog)
  const model = provider?.models?.find((item) => item.id === draft.model)
  return (
    model?.label || draft.model || provider?.defaultModel || provider?.label || draft.provider || "未选择"
  )
}

export function modelDraftProviderLabel(
  draft: ModelSpecDraft,
  catalog: ModelCatalogProvider[]
): string {
  return (
    findProviderInCatalog(draft, catalog)?.label ||
    draft.provider ||
    "未选择"
  )
}

export function findProviderInCatalog(
  spec: { provider?: string; providerConfigId?: string },
  catalog: readonly ModelCatalogProvider[]
): ModelCatalogProvider | undefined {
  return catalog.find(
    (item) =>
      (spec.providerConfigId && item.providerConfigId === spec.providerConfigId) ||
      (!spec.providerConfigId && spec.provider && item.provider === spec.provider)
  )
}

export function getReasoningOptionsFromModel(
  model?: ModelCatalogModel
): Array<{ value: string; label: string }> {
  if (!model || model.reasoning?.status === "unsupported") return []
  const efforts = model.reasoning?.efforts
  if (Array.isArray(efforts) && efforts.length > 0) {
    return efforts.map((e) => ({
      value: e.id,
      label: e.label || formatShortEffortLabel(e.id),
    }))
  }
  const supported = model.supportedReasoningEfforts
  if (Array.isArray(supported) && supported.length > 0) {
    return supported.map((id) => ({
      value: id,
      label: formatShortEffortLabel(id),
    }))
  }
  return []
}

/**
 * 解析卡片/浮窗推理滑轨对应的生效模型 ID：
 * - 乐观切换态（如切回默认模型或跨 Provider 切默认模型，activeSpec.model 为空）时，
 *   禁止回落旧的 group.effectiveModel，必须仅使用目标 Provider 目录的 defaultModel，
 *   避免连续快切时沿用旧模型档位列表提交 400。
 */
export function resolveActiveModelIdForGroup(input: {
  activeSpec: { providerConfigId: string; model?: string | null }
  group: Pick<ModelGroupView, "providerConfigId" | "effectiveModel">
  activeProvider?: ModelCatalogProvider
  isOptimistic: boolean
}): string {
  if (input.activeSpec.model) return input.activeSpec.model
  const canUseServerEffective =
    !input.isOptimistic &&
    input.activeSpec.providerConfigId === input.group.providerConfigId
  return (
    (canUseServerEffective ? input.group.effectiveModel : undefined) ||
    input.activeProvider?.defaultModel ||
    ""
  )
}

/**
 * 选择具体模型时对齐推理档位：
 * - 不支持推理（status === "unsupported" 或无可选档位）时显式返回 null；
 * - 目标模型支持原档位时保留，否则回落目标模型 defaultEffort（需在可选列表中）或 null。
 */
export function resolveEffortForModelSelection(
  model: ModelCatalogModel,
  preferredEffort?: string | null
): string | null {
  const effortOptions = getReasoningOptionsFromModel(model)
  if (effortOptions.length === 0) return null
  if (
    preferredEffort &&
    effortOptions.some((opt) => opt.value === preferredEffort)
  ) {
    return preferredEffort
  }
  const defaultEffort = model.reasoning?.defaultEffort
  if (
    defaultEffort &&
    effortOptions.some((opt) => opt.value === defaultEffort)
  ) {
    return defaultEffort
  }
  return null
}

const SHORT_EFFORT_MAP: Record<string, string> = {
  minimal: "Min",
  low: "Low",
  medium: "Med",
  high: "High",
  xhigh: "XHigh",
  ultra: "Ultra",
  max: "Max",
}

export function formatShortEffortLabel(effort?: string | null): string {
  const key = typeof effort === "string" ? effort.trim().toLowerCase() : ""
  if (!key || key === "default") return ""
  return SHORT_EFFORT_MAP[key] || effort!.trim()
}

/** 仅在目标目录精确匹配模型 ID，禁止回落取 models[0]。 */
export function matchExactModelInProvider(
  targetProvider: ModelCatalogProvider,
  modelId?: string | null
): ModelCatalogModel | undefined {
  const trimmed = typeof modelId === "string" ? modelId.trim() : ""
  if (!trimmed) return undefined
  return targetProvider.models?.find((m) => m.id === trimmed)
}

/**
 * 同模型直切或切回目标 Provider 默认规则：
 * - 精确命中同名模型：保留目标模型支持的原推理档位，不支持则显式置 null
 * - 未命中同名模型：model 显式返回 null（由 Gateway 走默认规则，不擅自取 models[0]），
 *   推理档位显式返回 null，避免残留旧 Provider 档位触发 400
 */
export function resolveSameModelOrDefaultForProvider(
  targetProvider: ModelCatalogProvider,
  preferredModelId?: string | null,
  preferredEffort?: string | null
): {
  provider: string
  providerConfigId: string
  model: string | null
  reasoningEffort: string | null
  matchedSameModel: boolean
} {
  const exact = matchExactModelInProvider(targetProvider, preferredModelId)
  if (exact) {
    const options = getReasoningOptionsFromModel(exact)
    const keepEffort =
      preferredEffort && options.some((opt) => opt.value === preferredEffort)
        ? preferredEffort
        : null
    return {
      provider: targetProvider.provider,
      providerConfigId: targetProvider.providerConfigId || targetProvider.provider,
      model: exact.id,
      reasoningEffort: options.length > 0 ? keepEffort : null,
      matchedSameModel: true,
    }
  }
  return {
    provider: targetProvider.provider,
    providerConfigId: targetProvider.providerConfigId || targetProvider.provider,
    model: null,
    reasoningEffort: null,
    matchedSameModel: false,
  }
}

/** 按 from 四元组去重，返回最近 N 条可回切配置（排除与当前配置完全相同的项）。 */
export function dedupeRecentSwitches(
  records: readonly TaskBotModelGroupSwitchRecord[] | undefined,
  current?: TaskBotModelSpec,
  limit = 5
): TaskBotModelGroupSwitchRecord[] {
  if (!Array.isArray(records) || records.length === 0) return []
  const currentKey = current ? modelSpecKey(current) : ""
  const seen = new Set<string>()
  const out: TaskBotModelGroupSwitchRecord[] = []
  const sorted = [...records].sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0))
  for (const record of sorted) {
    if (!record?.from?.provider || !record.from.providerConfigId) continue
    const key = modelSpecKey(record.from)
    if (key === currentKey || seen.has(key)) continue
    seen.add(key)
    out.push(record)
    if (out.length >= limit) break
  }
  return out
}

export function modelSpecKey(spec: {
  provider?: string
  providerConfigId?: string
  model?: string | null
  reasoningEffort?: string | null
}): string {
  return [
    spec.provider || "",
    spec.providerConfigId || "",
    spec.model || "",
    spec.reasoningEffort || "",
  ].join("|")
}

export function isSpecAvailableInCatalog(
  spec: { provider: string; providerConfigId: string; model?: string | null },
  catalog: readonly ModelCatalogProvider[]
): boolean {
  const provider = catalog.find(
    (item) => item.enabled && item.providerConfigId === spec.providerConfigId
  )
  if (!provider) return false
  if (!spec.model) return true
  if (!Array.isArray(provider.models) || provider.models.length === 0) return true
  return provider.models.some((m) => m.id === spec.model)
}

/** O(B) 一次性预分组，避免每张分组卡片重复 filter 全量 bots。 */
export function groupBotsByModelGroup(
  bots: readonly TaskBot[],
  groups: readonly ModelGroupView[]
): {
  botsByGroupId: Map<string, TaskBot[]>
  ungroupedBots: TaskBot[]
  ownerByBotId: Map<string, ModelGroupView>
} {
  const botsByGroupId = new Map<string, TaskBot[]>()
  const ownerByBotId = new Map<string, ModelGroupView>()
  const groupById = new Map<string, ModelGroupView>()
  for (const group of groups) {
    botsByGroupId.set(group.id, [])
    groupById.set(group.id, group)
    for (const botId of group.memberBotIds) {
      ownerByBotId.set(botId, group)
    }
  }
  const ungroupedBots: TaskBot[] = []
  for (const bot of bots) {
    const owner =
      ownerByBotId.get(bot.id) ??
      (bot.modelGroupId ? groupById.get(bot.modelGroupId) : undefined)
    if (owner) {
      const bucket = botsByGroupId.get(owner.id)
      if (bucket) bucket.push(bot)
      else botsByGroupId.set(owner.id, [bot])
      if (!ownerByBotId.has(bot.id)) ownerByBotId.set(bot.id, owner)
    } else {
      ungroupedBots.push(bot)
    }
  }
  return { botsByGroupId, ungroupedBots, ownerByBotId }
}

/**
 * 调度台排序：
 * 1. 优先置顶指定协作群涉及的分组（若传入）
 * 2. providerHealth !== "ready" 异常组置顶
 * 3. 其余保持后端原始顺序
 */
export function sortModelGroupsForDeck(
  groups: readonly ModelGroupView[],
  prioritizedGroupIds?: ReadonlySet<string>
): ModelGroupView[] {
  return [...groups].sort((a, b) => {
    const ap = prioritizedGroupIds?.has(a.id) ? 0 : 1
    const bp = prioritizedGroupIds?.has(b.id) ? 0 : 1
    if (ap !== bp) return ap - bp
    const ah = a.providerHealth !== "ready" ? 0 : 1
    const bh = b.providerHealth !== "ready" ? 0 : 1
    return ah - bh
  })
}

export interface MatchedProviderQuota {
  remaining?: number
  variant: "danger" | "warning" | "normal"
  stale: boolean
  label?: string
}

/**
 * 仅按 providerConfigId（或官方单例源）精确匹配额度汇总；
 * 禁止按展示名模糊匹配或把 A 源额度错挂到 B 源。
 */
export function matchQuotaForProvider(
  items: readonly QuotaSummaryItem[] | null | undefined,
  provider: ModelCatalogProvider,
  catalog: readonly ModelCatalogProvider[]
): MatchedProviderQuota | null {
  if (!Array.isArray(items) || items.length === 0) return null
  const configId = provider.providerConfigId?.trim() || ""
  const sameTypeCount = catalog.filter(
    (item) => item.enabled && (item.providerType || item.provider) === (provider.providerType || provider.provider)
  ).length
  const matched = items.filter((item) => {
    if (configId && item.providerId === configId) return true
    if (sameTypeCount === 1 && item.providerId === provider.provider) return true
    return false
  })
  if (matched.length === 0) return null
  const active = matched.find((item) => item.isActive) ?? matched[0]!
  const percentages: number[] = []
  active.snapshot?.windows?.forEach((w: { usedPercent?: number }) => {
    if (typeof w.usedPercent === "number" && Number.isFinite(w.usedPercent)) {
      percentages.push(Math.max(0, Math.min(100, Math.round(100 - w.usedPercent))))
    }
  })
  active.antigravity?.groups?.forEach((g: { buckets?: Array<{ remainingPercent?: number }> }) =>
    g.buckets?.forEach((b: { remainingPercent?: number }) => {
      if (typeof b.remainingPercent === "number" && Number.isFinite(b.remainingPercent)) {
        percentages.push(Math.max(0, Math.min(100, Math.round(b.remainingPercent))))
      }
    })
  )
  if (
    typeof active.snapshot?.remaining === "number" &&
    typeof active.snapshot?.limit === "number" &&
    active.snapshot.limit > 0
  ) {
    percentages.push(
      Math.max(0, Math.min(100, Math.round((active.snapshot.remaining / active.snapshot.limit) * 100)))
    )
  }
  const remaining = percentages.length > 0 ? Math.min(...percentages) : undefined
  if (remaining === undefined) {
    return {
      variant: active.error ? "warning" : "normal",
      stale: Boolean(active.stale || active.snapshot?.stale),
    }
  }
  return {
    remaining,
    variant: remaining <= 15 ? "danger" : remaining <= 35 ? "warning" : "normal",
    stale: Boolean(active.stale || active.snapshot?.stale),
    label: `${remaining}%`,
  }
}

export function generateBatchClientRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID()
  }
  return `mg-batch-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function filterModelGroupsByQuery(
  groups: readonly ModelGroupView[],
  query: string
): ModelGroupView[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...groups]
  return groups.filter((group) =>
    [
      group.name,
      group.description,
      group.provider,
      group.providerDisplayName || "",
      group.model || "",
      group.effectiveModel || "",
    ]
      .join(" ")
      .toLowerCase()
      .includes(q)
  )
}
