import type { BotGroupLiveActivity, BotGroupMessage } from "./gateway-api"

export const BOTGROUP_FEED_CACHE_MAX_GROUPS = 5
export const BOTGROUP_FEED_CACHE_MAX_MESSAGES_PER_GROUP = 100

export interface BotGroupCachedFeed {
  groupId: string
  messages: BotGroupMessage[]
  liveActivities: BotGroupLiveActivity[]
  latestSeq: number
  initialMaxSeq: number | null
  hasMoreMessages: boolean
  loadedOlderMessages: boolean
  updatedAtMs: number
}

export type BotGroupReturnSyncMode = "full" | "incremental" | "cache-hit"

/**
 * 协作群聊天多群 LRU 内存缓存：
 * - 控制最多缓存 5 个群、单群最多保留 100 条最新消息，防止切群保活导致内存膨胀；
 * - 配合 dirty 标记与 latestSeq 游标，在切回群或切回菜单时仅拉取 afterSeq 增量或零请求秒开。
 */
export class BotGroupFeedCache {
  private readonly maxEntries: number
  private readonly maxMessagesPerGroup: number
  private readonly entries = new Map<string, BotGroupCachedFeed>()
  private readonly dirtyIds = new Set<string>()

  constructor(
    maxEntries = BOTGROUP_FEED_CACHE_MAX_GROUPS,
    maxMessagesPerGroup = BOTGROUP_FEED_CACHE_MAX_MESSAGES_PER_GROUP
  ) {
    this.maxEntries = Math.max(1, maxEntries)
    this.maxMessagesPerGroup = Math.max(1, maxMessagesPerGroup)
  }

  get(groupId: string): BotGroupCachedFeed | undefined {
    const existing = this.entries.get(groupId)
    if (!existing) return undefined
    if (existing.groupId !== groupId) {
      this.entries.delete(groupId)
      this.dirtyIds.delete(groupId)
      return undefined
    }
    // 命中时刷新 LRU 访问序
    this.entries.delete(groupId)
    this.entries.set(groupId, existing)
    return existing
  }

  peek(groupId: string): BotGroupCachedFeed | undefined {
    const existing = this.entries.get(groupId)
    if (!existing) return undefined
    if (existing.groupId !== groupId) {
      this.entries.delete(groupId)
      this.dirtyIds.delete(groupId)
      return undefined
    }
    return existing
  }

  set(groupId: string, entry: BotGroupCachedFeed): void {
    if (!groupId) return
    if (entry.groupId && entry.groupId !== groupId) return
    const trimmed = trimMessagesForCache(entry.messages, this.maxMessagesPerGroup)
    const normalized: BotGroupCachedFeed = {
      ...entry,
      groupId,
      messages: trimmed.messages,
      hasMoreMessages: entry.hasMoreMessages || trimmed.truncatedHead,
    }
    if (this.entries.has(groupId)) {
      this.entries.delete(groupId)
    }
    this.entries.set(groupId, normalized)
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value
      if (!oldestKey) break
      this.entries.delete(oldestKey)
      this.dirtyIds.delete(oldestKey)
    }
  }

  markDirty(groupId: string): void {
    if (!groupId) return
    if (this.entries.has(groupId)) {
      this.dirtyIds.add(groupId)
    }
  }

  markAllDirty(): void {
    for (const key of this.entries.keys()) {
      this.dirtyIds.add(key)
    }
  }

  isDirty(groupId: string): boolean {
    return this.dirtyIds.has(groupId)
  }

  consumeDirty(groupId: string): boolean {
    return this.dirtyIds.delete(groupId)
  }

  delete(groupId: string): void {
    this.entries.delete(groupId)
    this.dirtyIds.delete(groupId)
  }

  clear(): void {
    this.entries.clear()
    this.dirtyIds.clear()
  }

  get size(): number {
    return this.entries.size
  }

  keys(): string[] {
    return [...this.entries.keys()]
  }
}

export function trimMessagesForCache(
  messages: BotGroupMessage[],
  maxMessages = BOTGROUP_FEED_CACHE_MAX_MESSAGES_PER_GROUP
): { messages: BotGroupMessage[]; truncatedHead: boolean } {
  if (messages.length <= maxMessages) {
    return { messages, truncatedHead: false }
  }
  return {
    messages: messages.slice(messages.length - maxMessages),
    truncatedHead: true,
  }
}

/**
 * 决策切回某群或切回协作群视图时的同步策略：
 * - 无缓存或 latestSeq <= 0 -> full（首次全量拉取最近分页）
 * - 有 dirty 标记 / 已知服务端 latestSeq 超前 / 无 SSE 兜底 -> incremental（走 afterSeq 增量）
 * - 否则 -> cache-hit（零请求直接恢复并由 SSE 接管）
 */
export function resolveBotGroupReturnSyncMode(input: {
  cached: BotGroupCachedFeed | undefined
  isDirty: boolean
  summaryLatestSeq?: number
  sseDisabled?: boolean
}): BotGroupReturnSyncMode {
  const { cached, isDirty, summaryLatestSeq, sseDisabled = false } = input
  if (!cached || cached.latestSeq <= 0) {
    return "full"
  }
  const hasNewerSummary =
    typeof summaryLatestSeq === "number" &&
    Number.isFinite(summaryLatestSeq) &&
    summaryLatestSeq > cached.latestSeq
  if (isDirty || hasNewerSummary || sseDisabled) {
    return "incremental"
  }
  return "cache-hit"
}
