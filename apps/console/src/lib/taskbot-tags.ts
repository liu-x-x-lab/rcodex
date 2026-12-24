import type { TaskBot } from "./gateway-api"

export const TASKBOT_MAX_TAGS = 5
export const TASKBOT_TAG_MAX_CHARS = 16
export const TASKBOT_UNGROUPED_KEY = "__ungrouped__"
export const TASKBOT_SIDEBAR_VIEW_MODE_STORAGE_KEY =
  "rcodex.console.taskbots.sidebarViewMode"
export const TASKBOT_COLLAPSED_GROUPS_STORAGE_KEY =
  "rcodex.console.taskbots.collapsedGroups"
export const TASKBOT_PRESET_TAGS = [
  "研发",
  "产品设计",
  "内容运营",
  "运维",
  "个人助手",
] as const

export type TaskBotSidebarViewMode = "grouped" | "flat"

export interface TaskBotTagPoolItem {
  tag: string
  count: number
  isPreset: boolean
}

export interface TaskBotTagGroup<T extends TaskBot = TaskBot> {
  key: string
  label: string
  isUngrouped: boolean
  bots: T[]
  waitingCount: number
  runningCount: number
}

export type TaskBotTagAddErrorReason =
  | "empty"
  | "too_long"
  | "duplicate"
  | "limit_exceeded"

// 仅过滤 ASCII 控制字符（C0 和 DEL），保留其余 Unicode 字符。
const CONTROL_CHARS_RE = /(?=\p{ASCII})\p{Cc}/gu

/** 清理单个标签文本：剔除控制字符、折叠连续空白并去首尾空格。 */
export function sanitizeTaskBotTag(raw: string): string {
  return raw.replace(CONTROL_CHARS_RE, "").replace(/\s+/g, " ").trim()
}

/** 宽容归一化读取到的标签数组（大小写不敏感去重保序，截断至 16 字与 5 个上限）。 */
export function normalizeTaskBotTagsLenient(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of raw) {
    if (typeof item !== "string") continue
    const cleaned = sanitizeTaskBotTag(item)
    if (!cleaned) continue
    const chars = [...cleaned]
    const truncated =
      chars.length > TASKBOT_TAG_MAX_CHARS
        ? chars.slice(0, TASKBOT_TAG_MAX_CHARS).join("")
        : cleaned
    const key = truncated.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(truncated)
    if (result.length >= TASKBOT_MAX_TAGS) break
  }
  return result
}

/** 严格校验并追加一个新标签，返回去重保序后的标签列表或明确错误原因。 */
export function validateAndAddTaskBotTag(
  currentTags: readonly string[],
  rawInput: string
): { ok: true; tags: string[] } | { ok: false; reason: TaskBotTagAddErrorReason } {
  const cleaned = sanitizeTaskBotTag(rawInput)
  if (!cleaned) {
    return { ok: false, reason: "empty" }
  }
  if ([...cleaned].length > TASKBOT_TAG_MAX_CHARS) {
    return { ok: false, reason: "too_long" }
  }
  const normalizedCurrent = normalizeTaskBotTagsLenient(currentTags)
  const lower = cleaned.toLowerCase()
  if (normalizedCurrent.some((t) => t.toLowerCase() === lower)) {
    return { ok: false, reason: "duplicate" }
  }
  if (normalizedCurrent.length >= TASKBOT_MAX_TAGS) {
    return { ok: false, reason: "limit_exceeded" }
  }
  return { ok: true, tags: [...normalizedCurrent, cleaned] }
}

/** 将指定标签置顶为 tags[0]（主分组标签），其余标签保持相对顺序。 */
export function pinTaskBotTagAsPrimary(
  tags: readonly string[],
  targetTag: string
): string[] {
  const normalized = normalizeTaskBotTagsLenient(tags)
  const cleanTarget = sanitizeTaskBotTag(targetTag).toLowerCase()
  if (!cleanTarget) return normalized
  const idx = normalized.findIndex((t) => t.toLowerCase() === cleanTarget)
  if (idx <= 0) return normalized
  const pinned = normalized[idx]!
  return [pinned, ...normalized.slice(0, idx), ...normalized.slice(idx + 1)]
}

/** 移除指定标签（大小写不敏感）。 */
export function removeTaskBotTag(
  tags: readonly string[],
  targetTag: string
): string[] {
  const normalized = normalizeTaskBotTagsLenient(tags)
  const cleanTarget = sanitizeTaskBotTag(targetTag).toLowerCase()
  if (!cleanTarget) return normalized
  return normalized.filter((t) => t.toLowerCase() !== cleanTarget)
}

/** 切换选中/取消标签：已存在则移除，不存在则按上限校验后追加。 */
export function toggleTaskBotTag(
  tags: readonly string[],
  targetTag: string
): { ok: true; tags: string[] } | { ok: false; reason: TaskBotTagAddErrorReason } {
  const normalized = normalizeTaskBotTagsLenient(tags)
  const cleanTarget = sanitizeTaskBotTag(targetTag)
  if (!cleanTarget) return { ok: false, reason: "empty" }
  const lower = cleanTarget.toLowerCase()
  if (normalized.some((t) => t.toLowerCase() === lower)) {
    return {
      ok: true,
      tags: normalized.filter((t) => t.toLowerCase() !== lower),
    }
  }
  return validateAndAddTaskBotTag(normalized, cleanTarget)
}

export function formatTaskBotTagValidationMessage(
  reason: TaskBotTagAddErrorReason
): string {
  switch (reason) {
    case "empty":
      return "请输入标签内容"
    case "too_long":
      return `单个标签最多 ${TASKBOT_TAG_MAX_CHARS} 个字符`
    case "duplicate":
      return "已存在相同标签"
    case "limit_exceeded":
      return `每个智能体最多配置 ${TASKBOT_MAX_TAGS} 个标签`
  }
}

export function formatTaskBotTagError(error: unknown): string {
  const err = error as { code?: unknown; message?: unknown } | null
  const code = typeof err?.code === "string" ? err.code.trim() : ""
  if (code === "taskbot_invalid_tag_empty") {
    return formatTaskBotTagValidationMessage("empty")
  }
  if (code === "taskbot_invalid_tag_too_long") {
    return formatTaskBotTagValidationMessage("too_long")
  }
  if (code === "taskbot_tags_limit_exceeded") {
    return formatTaskBotTagValidationMessage("limit_exceeded")
  }
  if (code === "taskbot_invalid_tags") {
    return "标签格式无效，请检查后重试"
  }
  const msg = error instanceof Error ? error.message.trim() : ""
  if (msg && !/taskbot_invalid_tag|taskbot_tags_limit/i.test(msg)) {
    return msg
  }
  return "保存标签失败，请稍后重试"
}

export function hasAnyTaskBotTags(
  bots: readonly Pick<TaskBot, "tags">[]
): boolean {
  return bots.some(
    (bot) => Array.isArray(bot.tags) && normalizeTaskBotTagsLenient(bot.tags).length > 0
  )
}

/**
 * 动态聚合当前全量智能体的标签池，并按需合并轻量推荐标签：
 * - 已有标签按使用频次降序、同频按名称排序；
 * - 推荐标签去重后排在已有标签之后（或仅包含已有标签时传 presets = []）。
 */
export function collectTaskBotTagPool(
  bots: readonly Pick<TaskBot, "tags">[],
  presets: readonly string[] = TASKBOT_PRESET_TAGS
): TaskBotTagPoolItem[] {
  const presetKeys = new Set(TASKBOT_PRESET_TAGS.map((t) => t.toLowerCase()))
  const counts = new Map<string, { tag: string; count: number }>()

  for (const bot of bots) {
    const tags = normalizeTaskBotTagsLenient(bot.tags)
    for (const tag of tags) {
      const key = tag.toLowerCase()
      const existing = counts.get(key)
      if (existing) {
        existing.count += 1
      } else {
        counts.set(key, { tag, count: 1 })
      }
    }
  }

  const existingItems: TaskBotTagPoolItem[] = Array.from(counts.values())
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-CN"))
    .map((item) => ({
      tag: item.tag,
      count: item.count,
      isPreset: presetKeys.has(item.tag.toLowerCase()),
    }))

  for (const preset of presets) {
    const cleaned = sanitizeTaskBotTag(preset)
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (counts.has(key)) continue
    counts.set(key, { tag: cleaned, count: 0 })
    existingItems.push({
      tag: cleaned,
      count: 0,
      isPreset: true,
    })
  }

  return existingItems
}

export function matchesTaskBotTagFilter(
  bot: Pick<TaskBot, "tags">,
  activeTag: string
): boolean {
  const cleanFilter = activeTag.trim()
  if (!cleanFilter || cleanFilter === "all") return true
  const tags = normalizeTaskBotTagsLenient(bot.tags)
  if (cleanFilter === TASKBOT_UNGROUPED_KEY) {
    return tags.length === 0
  }
  const lower = cleanFilter.toLowerCase()
  return tags.some((tag) => tag.toLowerCase() === lower)
}

export function matchesTaskBotSearchQuery(
  bot: Pick<TaskBot, "name" | "description" | "tags">,
  query: string
): boolean {
  const cleanQuery = query.trim().toLowerCase()
  if (!cleanQuery) return true
  if (bot.name.toLowerCase().includes(cleanQuery)) return true
  if ((bot.description || "").toLowerCase().includes(cleanQuery)) return true
  const tags = normalizeTaskBotTagsLenient(bot.tags)
  return tags.some((tag) => tag.toLowerCase().includes(cleanQuery))
}

export function isTaskBotWaitingAttention(
  bot: Pick<TaskBot, "stats">
): boolean {
  return (
    (bot.stats?.pendingInputCount ?? 0) > 0 ||
    (bot.stats?.pendingApprovalCount ?? 0) > 0
  )
}

export function isTaskBotRunning(
  bot: Pick<TaskBot, "stats" | "scheduleSummary" | "heartbeatState">
): boolean {
  return (
    (bot.stats?.runningChatCount ?? 0) > 0 ||
    (bot.stats?.runningScheduleCount ?? 0) > 0 ||
    (bot.scheduleSummary?.runningCount ?? 0) > 0 ||
    Boolean(bot.heartbeatState?.running)
  )
}

/**
 * 按主标签 `tags[0]` 对智能体进行无重复分组：
 * - 每个智能体严格仅出现在 1 个分组中；
 * - 无标签智能体归入末尾「未分类」分组；
 * - 实时聚合每组待回答/待审批与运行中数量，便于折叠态提醒。
 */
export function groupTaskBotsByPrimaryTag<T extends TaskBot>(
  bots: readonly T[],
  tagPool?: readonly TaskBotTagPoolItem[]
): TaskBotTagGroup<T>[] {
  const buckets = new Map<string, TaskBotTagGroup<T>>()

  for (const bot of bots) {
    const tags = normalizeTaskBotTagsLenient(bot.tags)
    const primary = tags[0]
    const key = primary ? primary.toLowerCase() : TASKBOT_UNGROUPED_KEY
    let group = buckets.get(key)
    if (!group) {
      group = {
        key,
        label: primary ?? "未分类",
        isUngrouped: !primary,
        bots: [],
        waitingCount: 0,
        runningCount: 0,
      }
      buckets.set(key, group)
    }
    group.bots.push(bot)
    if (isTaskBotWaitingAttention(bot)) {
      group.waitingCount += 1
    }
    if (isTaskBotRunning(bot)) {
      group.runningCount += 1
    }
  }

  const poolOrder = new Map<string, number>()
  if (tagPool) {
    tagPool.forEach((item, index) => {
      const key = item.tag.toLowerCase()
      if (!poolOrder.has(key)) poolOrder.set(key, index)
    })
  }

  return Array.from(buckets.values()).sort((a, b) => {
    if (a.isUngrouped !== b.isUngrouped) return a.isUngrouped ? 1 : -1
    const orderA = poolOrder.get(a.key)
    const orderB = poolOrder.get(b.key)
    if (orderA !== undefined && orderB !== undefined) {
      return orderA - orderB
    }
    if (orderA !== undefined) return -1
    if (orderB !== undefined) return 1
    return b.bots.length - a.bots.length || a.label.localeCompare(b.label, "zh-CN")
  })
}

export function readTaskBotSidebarViewMode(): TaskBotSidebarViewMode {
  try {
    const raw = globalThis.localStorage?.getItem(TASKBOT_SIDEBAR_VIEW_MODE_STORAGE_KEY)
    return raw === "flat" ? "flat" : "grouped"
  } catch {
    return "grouped"
  }
}

export function writeTaskBotSidebarViewMode(mode: TaskBotSidebarViewMode): void {
  try {
    globalThis.localStorage?.setItem(TASKBOT_SIDEBAR_VIEW_MODE_STORAGE_KEY, mode)
  } catch {
    // 隐私模式或无 DOM 环境忽略
  }
}

export function readTaskBotCollapsedGroups(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(TASKBOT_COLLAPSED_GROUPS_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((item): item is string => typeof item === "string"))
  } catch {
    return new Set()
  }
}

export function writeTaskBotCollapsedGroups(keys: ReadonlySet<string>): void {
  try {
    globalThis.localStorage?.setItem(
      TASKBOT_COLLAPSED_GROUPS_STORAGE_KEY,
      JSON.stringify(Array.from(keys))
    )
  } catch {
    // 隐私模式或无 DOM 环境忽略
  }
}
