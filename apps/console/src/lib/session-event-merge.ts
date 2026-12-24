import {
  buildSessionTimeline,
  mergeSubagentLists,
  type RawSessionEventEntry,
  type SessionLiveMetrics,
  type SessionWorkbenchFileChange,
  type TimelineRenderItem,
  type TurnFileChangeSummary,
} from "./sessions-api.ts"

/** 单会话内存保留的事件页上限（首屏 180 + 最多 5 页 240，约 1,380 条）。 */
export const MAX_SESSION_EVENT_PAGES = 6
export const INITIAL_EVENT_PAGE_LIMIT = 180
export const HISTORY_EVENT_PAGE_LIMIT = 240
export const MAX_SESSION_EVENTS_IN_MEMORY =
  INITIAL_EVENT_PAGE_LIMIT + (MAX_SESSION_EVENT_PAGES - 1) * HISTORY_EVENT_PAGE_LIMIT
export const TAB_SNAPSHOT_MAX_PAGES = 2

/**
 * 写入 Tab 快照缓存前裁剪事件页，仅保留最近 2 页事件并重算向后翻页游标，控制多标签常驻内存。
 */
export function trimEventPagesForTabSnapshot(
  pages: readonly SessionEventPage[],
  prevHasMore: boolean,
  prevNextBefore: string | number | null,
  maxPages = TAB_SNAPSHOT_MAX_PAGES
): {
  pages: SessionEventPage[]
  hasMore: boolean
  nextBefore: string | number | null
  trimmed: boolean
} {
  if (pages.length <= maxPages) {
    return {
      pages: [...pages],
      hasMore: prevHasMore,
      nextBefore: prevNextBefore,
      trimmed: false,
    }
  }
  const kept = pages.slice(-Math.max(1, maxPages))
  const firstKept = kept[0]?.events[0]
  const derivedCursor =
    typeof firstKept?.seq === "number" && Number.isFinite(firstKept.seq)
      ? firstKept.seq
      : (firstKept?.message?.timestamp?.trim() || prevNextBefore)
  return {
    pages: kept,
    hasMore: true,
    nextBefore: derivedCursor,
    trimmed: true,
  }
}

export interface SessionEventPage {
  /** 页标识（用于按页缓存时间线投影，历史页冻结后可复用投影结果）。 */
  id: string
  events: RawSessionEventEntry[]
}

export interface MergedSessionEventsResult {
  pages: SessionEventPage[]
  events: RawSessionEventEntry[]
  trimmedOlder: boolean
  /** 向上浏览历史超过内存上限并裁掉尾部较新事件时为 true，说明当前已脱离最新实时尾部。 */
  trimmedNewer: boolean
}

function readString(val: unknown): string {
  return typeof val === "string" ? val : ""
}

/**
 * 为规范会话事件计算确定性去重键：
 * 1. 优先服务端单调序号 `seq`；
 * 2. 其次服务端 `id`；
 * 3. 无序号/ID 时基于消息类型、时间戳与核心载荷构造确定性键（绝不生成随机 ID）。
 */
export function getSessionEventKey(entry: RawSessionEventEntry): string {
  if (typeof entry.seq === "number" && Number.isFinite(entry.seq)) {
    return `seq:${entry.seq}`
  }
  const serverId = typeof entry.id === "string" ? entry.id.trim() : ""
  if (serverId) {
    return `id:${serverId}`
  }
  const msg = entry.message
  if (!msg) return "empty"
  const payload = (msg.payload || {}) as Record<string, unknown>
  const jp = (payload.jsonPayload || {}) as Record<string, unknown>
  const item = (jp.item || {}) as Record<string, unknown>
  const itemId = readString(item.id) || readString(jp.itemId) || readString(payload.requestId)
  const eventType = readString(payload.eventType)
  const turnId = readString(jp.turnId) || readString(payload.turnId)
  const snippet = (
    readString(payload.chunk) ||
    readString(payload.text) ||
    readString(payload.prompt) ||
    readString(item.text)
  ).slice(0, 64)
  return `fp:${readString(msg.type)}|${readString(msg.timestamp)}|${eventType}|${turnId}|${itemId}|${snippet}`
}

function getEventOrderTimestamp(entry: RawSessionEventEntry): number {
  const ts = entry.message?.timestamp
  if (!ts) return Number.NaN
  const parsed = Date.parse(ts)
  return Number.isFinite(parsed) ? parsed : Number.NaN
}

function compareEntries(
  a: { entry: RawSessionEventEntry; order: number },
  b: { entry: RawSessionEventEntry; order: number }
): number {
  const aSeq = typeof a.entry.seq === "number" && Number.isFinite(a.entry.seq) ? a.entry.seq : null
  const bSeq = typeof b.entry.seq === "number" && Number.isFinite(b.entry.seq) ? b.entry.seq : null
  if (aSeq !== null && bSeq !== null && aSeq !== bSeq) {
    return aSeq - bSeq
  }
  const aTs = getEventOrderTimestamp(a.entry)
  const bTs = getEventOrderTimestamp(b.entry)
  if (!Number.isNaN(aTs) && !Number.isNaN(bTs) && aTs !== bTs) {
    return aTs - bTs
  }
  return a.order - b.order
}

/**
 * 合并单会话事件列表（支持 replace / prepend / append 三种语义）：
 * - 严格按服务端 seq -> id -> 确定性指纹去重；
 * - 保持时间线升序，增量对账不会覆盖或丢失已加载的更早历史；
 * - 实现有界滚动事件窗口（MAX_SESSION_EVENT_PAGES = 6 页 / 约 1,380 条）：
 *   - replace / append 保留最新尾部并淘汰最旧头部（trimmedOlder）；
 *   - prepend 向上翻阅更早历史时保留新拉取的头部并淘汰远端最新尾部（trimmedNewer），
 *     确保超过 2,340 条历史时仍可持续向前翻页而不丢弃刚拉取的历史记录。
 */
export function mergeSessionEventPages(
  existingPages: SessionEventPage[],
  incoming: RawSessionEventEntry[],
  mode: "replace" | "prepend" | "append",
  pageIdPrefix = "page"
): MergedSessionEventsResult {
  const validIncoming = incoming.filter((e) => Boolean(e && e.message))

  if (mode === "replace") {
    const deduped = dedupeAndSort(validIncoming)
    const trimmed = trimToWindow(deduped, "newest")
    const pages = chunkEventsIntoPages(trimmed.events, pageIdPrefix, "newest")
    return {
      pages,
      events: trimmed.events,
      trimmedOlder: trimmed.trimmedOlder,
      trimmedNewer: trimmed.trimmedNewer,
    }
  }

  const existingFlat = existingPages.flatMap((p) => p.events)
  if (validIncoming.length === 0) {
    return {
      pages: existingPages,
      events: existingFlat,
      trimmedOlder: false,
      trimmedNewer: false,
    }
  }

  const combined =
    mode === "prepend" ? [...validIncoming, ...existingFlat] : [...existingFlat, ...validIncoming]
  const deduped = dedupeAndSort(combined)

  if (mode === "prepend") {
    // 向上浏览历史超过内存窗口上限时，保留新拉取的更早历史并淘汰远端最新事件，形成有界滚动窗口
    const trimmed = trimToWindow(deduped, "oldest")
    const pages = chunkEventsIntoPages(trimmed.events, pageIdPrefix, "oldest")
    return {
      pages,
      events: trimmed.events,
      trimmedOlder: trimmed.trimmedOlder,
      trimmedNewer: trimmed.trimmedNewer,
    }
  }

  // 增量追加：保留现有历史页引用不变，仅更新/追加尾页，便于按页缓存时间线投影
  const existingKeys = new Set(existingFlat.map(getSessionEventKey))
  const brandNew = validIncoming.filter((e) => !existingKeys.has(getSessionEventKey(e)))
  if (brandNew.length === 0) {
    // 若仅更新了已存在事件的更完整状态，用去重排序后的集合更新尾页
    const trimmed = trimToWindow(deduped, "newest")
    const pages = chunkEventsIntoPages(trimmed.events, pageIdPrefix, "newest")
    return {
      pages,
      events: trimmed.events,
      trimmedOlder: trimmed.trimmedOlder,
      trimmedNewer: trimmed.trimmedNewer,
    }
  }

  const nextPages = existingPages.map((p) => p)
  const lastPage = nextPages[nextPages.length - 1]
  if (lastPage && lastPage.events.length + brandNew.length <= HISTORY_EVENT_PAGE_LIMIT) {
    const mergedTail = dedupeAndSort([...lastPage.events, ...brandNew])
    nextPages[nextPages.length - 1] = {
      id: `${lastPage.id.split("#")[0]}#${mergedTail.length}:${getSessionEventKey(mergedTail[mergedTail.length - 1])}`,
      events: mergedTail,
    }
  } else {
    const sortedNew = dedupeAndSort(brandNew)
    const tailKey = getSessionEventKey(sortedNew[sortedNew.length - 1])
    nextPages.push({
      id: `${pageIdPrefix}-tail-${nextPages.length}#${sortedNew.length}:${tailKey}`,
      events: sortedNew,
    })
  }

  let trimmedOlder = false
  while (nextPages.length > MAX_SESSION_EVENT_PAGES) {
    nextPages.shift()
    trimmedOlder = true
  }
  let flat = nextPages.flatMap((p) => p.events)
  if (flat.length > MAX_SESSION_EVENTS_IN_MEMORY) {
    const trimmed = trimToWindow(flat, "newest")
    flat = trimmed.events
    trimmedOlder = trimmedOlder || trimmed.trimmedOlder
    return {
      pages: chunkEventsIntoPages(flat, pageIdPrefix, "newest"),
      events: flat,
      trimmedOlder,
      trimmedNewer: false,
    }
  }

  return { pages: nextPages, events: flat, trimmedOlder, trimmedNewer: false }
}

function dedupeAndSort(entries: RawSessionEventEntry[]): RawSessionEventEntry[] {
  const byKey = new Map<string, { entry: RawSessionEventEntry; order: number }>()
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const key = getSessionEventKey(entry)
    const prev = byKey.get(key)
    if (!prev) {
      byKey.set(key, { entry, order: i })
    } else {
      // 后到的规范事件更新同 key 记录但保持原顺序，避免抖动
      byKey.set(key, { entry, order: prev.order })
    }
  }
  return Array.from(byKey.values())
    .sort(compareEntries)
    .map((x) => x.entry)
}

function trimToWindow(
  events: RawSessionEventEntry[],
  keepSide: "newest" | "oldest" = "newest"
): {
  events: RawSessionEventEntry[]
  trimmedOlder: boolean
  trimmedNewer: boolean
} {
  if (events.length <= MAX_SESSION_EVENTS_IN_MEMORY) {
    return { events, trimmedOlder: false, trimmedNewer: false }
  }
  if (keepSide === "oldest") {
    return {
      events: events.slice(0, MAX_SESSION_EVENTS_IN_MEMORY),
      trimmedOlder: false,
      trimmedNewer: true,
    }
  }
  return {
    events: events.slice(events.length - MAX_SESSION_EVENTS_IN_MEMORY),
    trimmedOlder: true,
    trimmedNewer: false,
  }
}

function chunkEventsIntoPages(
  events: RawSessionEventEntry[],
  pageIdPrefix: string,
  keepSide: "newest" | "oldest" = "newest"
): SessionEventPage[] {
  if (events.length === 0) return []
  const pages: SessionEventPage[] = []
  let idx = 0
  let pageIndex = 0
  while (idx < events.length) {
    const chunkSize = pageIndex === 0 && events.length <= INITIAL_EVENT_PAGE_LIMIT
      ? INITIAL_EVENT_PAGE_LIMIT
      : HISTORY_EVENT_PAGE_LIMIT
    const slice = events.slice(idx, idx + chunkSize)
    const firstKey = getSessionEventKey(slice[0])
    const lastKey = getSessionEventKey(slice[slice.length - 1])
    pages.push({
      id: `${pageIdPrefix}-${pageIndex}:${firstKey}:${lastKey}:${slice.length}`,
      events: slice,
    })
    idx += chunkSize
    pageIndex += 1
  }
  while (pages.length > MAX_SESSION_EVENT_PAGES) {
    if (keepSide === "oldest") {
      pages.pop()
    } else {
      pages.shift()
    }
  }
  return pages
}

/**
 * 根据服务端返回的精确游标 nextAfterCursor（优先）或 nextAfter 与当前事件列表计算下一次增量同步游标。
 * 复合游标格式 `<ISO时间戳>|<同毫秒条数>` 可避免同一毫秒内晚于游标的事件漏读。
 */
export function resolveNextAfterCursor(
  events: RawSessionEventEntry[],
  serverNextAfter?: string | number | null,
  currentCursor?: string | null,
  serverNextAfterCursor?: string | null
): string | null {
  if (typeof serverNextAfterCursor === "string" && serverNextAfterCursor.trim()) {
    return serverNextAfterCursor.trim()
  }
  if (serverNextAfter !== undefined && serverNextAfter !== null && String(serverNextAfter).trim()) {
    return String(serverNextAfter).trim()
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const ts = events[i]?.message?.timestamp?.trim()
    if (ts) return ts
  }
  return currentCursor || null
}

// ── 按页缓存时间线投影：历史页不变时复用投影结果，流式更新仅重算尾页与当前轮次 ──

interface CachedPageProjection {
  items: TimelineRenderItem[]
  metrics: SessionLiveMetrics
}

const MAX_PAGE_PROJECTION_CACHE = 32

export class SessionTimelineProjector {
  private readonly pageCache = new Map<string, CachedPageProjection>()

  clear(): void {
    this.pageCache.clear()
  }

  project(
    pages: SessionEventPage[],
    extras: {
      turnFileChanges?: Record<string, TurnFileChangeSummary | SessionWorkbenchFileChange[]>
      turnFileCounts?: Record<string, number>
      sessionStatus?: string
    } = {}
  ): {
    items: TimelineRenderItem[]
    metrics: SessionLiveMetrics
  } {
    if (pages.length === 0) {
      return {
        items: [],
        metrics: {
          contextUsedTokens: 0,
          contextWindow: 0,
          totalTokens: 0,
          planSteps: [],
          planExplanation: "",
          planActive: false,
          subagents: [],
        },
      }
    }

    // 仅单页或总数较小时直接构建；多页时按页缓存历史页投影并合并跨页同 ID 项
    if (pages.length === 1) {
      return buildSessionTimeline(pages[0].events, extras)
    }

    const mergedItems: TimelineRenderItem[] = []
    const itemIndexById = new Map<string, number>()
    const mergedMetrics: SessionLiveMetrics = {
      contextUsedTokens: 0,
      contextWindow: 0,
      totalTokens: 0,
      planSteps: [],
      planExplanation: "",
      planActive: false,
      subagents: [],
    }

    for (let p = 0; p < pages.length; p++) {
      const page = pages[p]
      const isTail = p === pages.length - 1
      let projected: CachedPageProjection | undefined
      if (!isTail) {
        projected = this.pageCache.get(page.id)
      }
      if (!projected) {
        projected = buildSessionTimeline(page.events, {})
        if (!isTail) {
          this.pageCache.set(page.id, projected)
          if (this.pageCache.size > MAX_PAGE_PROJECTION_CACHE) {
            const oldest = this.pageCache.keys().next().value
            if (oldest) this.pageCache.delete(oldest)
          }
        }
      }

      for (const node of projected.items) {
        const existingIdx = itemIndexById.get(node.id)
        if (existingIdx !== undefined) {
          // 同 ID 跨页更新（例如开始在上一页、结束在下一页的流式消息或 Trace）：原地更新而不重复插入
          const prev = mergedItems[existingIdx]
          if (prev.kind === "trace" && node.kind === "trace" && prev.steps && node.steps) {
            const stepMap = new Map(prev.steps.map((s) => [s.id, s]))
            for (const step of node.steps) {
              stepMap.set(step.id, step)
            }
            mergedItems[existingIdx] = {
              ...prev,
              ...node,
              startedAt: prev.startedAt || node.startedAt,
              endedAt: node.endedAt || prev.endedAt,
              traceFailed: Boolean(prev.traceFailed || node.traceFailed),
              steps: Array.from(stepMap.values()),
            }
          } else {
            mergedItems[existingIdx] = {
              ...prev,
              ...node,
              attachments:
                node.attachments && node.attachments.length > 0
                  ? node.attachments
                  : prev.attachments,
            }
          }
        } else {
          itemIndexById.set(node.id, mergedItems.length)
          mergedItems.push(
            node.steps ? { ...node, steps: node.steps.map((s) => ({ ...s })) } : { ...node }
          )
        }
      }

      if (projected.metrics.totalTokens > 0) {
        mergedMetrics.totalTokens = projected.metrics.totalTokens
      }
      if (projected.metrics.contextUsedTokens > 0) {
        mergedMetrics.contextUsedTokens = projected.metrics.contextUsedTokens
      }
      if (projected.metrics.contextWindow > 0) {
        mergedMetrics.contextWindow = projected.metrics.contextWindow
      }
      if (projected.metrics.planSteps.length > 0) {
        mergedMetrics.planSteps = projected.metrics.planSteps
        mergedMetrics.planExplanation = projected.metrics.planExplanation
        mergedMetrics.planActive = projected.metrics.planActive
        mergedMetrics.activePlanId = projected.metrics.activePlanId
      } else if (projected.items.some((it) => it.kind === "user")) {
        // 后续页开启了新提问但未再更新任务清单时，不再继续挂着上一轮的底栏清单
        mergedMetrics.planActive = false
        mergedMetrics.activePlanId = undefined
      }
      if (projected.metrics.subagents.length > 0) {
        mergedMetrics.subagents = mergeSubagentLists(
          mergedMetrics.subagents,
          projected.metrics.subagents
        )
      }
    }

    // 跨页归并完成后，将已位于后续消息之前的历史 Trace，或在非运行态下的全部 Trace/流式消息统一收口，防止分页边界残留 running 转圈。
    const sessionStillActive =
      !extras.sessionStatus ||
      extras.sessionStatus === "running" ||
      extras.sessionStatus === "starting" ||
      extras.sessionStatus === "waiting-approval"
    for (let i = 0; i < mergedItems.length; i++) {
      const node = mergedItems[i]
      if (node.kind === "trace" && node.steps) {
        const hasLaterNode = i < mergedItems.length - 1
        if (hasLaterNode || !sessionStillActive) {
          let changed = false
          const settledSteps = node.steps.map((step) => {
            if (step.status === "running") {
              changed = true
              return { ...step, status: "done" as const }
            }
            return step
          })
          const nextEndedAt =
            node.endedAt ||
            (hasLaterNode ? mergedItems[i + 1]?.timestamp : undefined) ||
            settledSteps[settledSteps.length - 1]?.timestamp ||
            node.startedAt
          if (changed || nextEndedAt !== node.endedAt) {
            mergedItems[i] = {
              ...node,
              steps: settledSteps,
              endedAt: nextEndedAt,
            }
          }
        }
      } else if (node.kind === "assistant" && node.streaming && !sessionStillActive) {
        mergedItems[i] = { ...node, streaming: false }
      }
    }
    if (!sessionStillActive) {
      mergedMetrics.planActive = false
      mergedMetrics.activePlanId = undefined
    }
    if (!sessionStillActive && mergedMetrics.subagents.length > 0) {
      const terminalStatus =
        extras.sessionStatus === "failed"
          ? "failed"
          : extras.sessionStatus === "cancelled"
            ? "interrupted"
            : "completed"
      mergedMetrics.subagents = mergedMetrics.subagents.map((ag) =>
        ag.status === "running" || ag.status === "pending" || ag.status === "waitingApproval"
          ? { ...ag, status: terminalStatus }
          : ag
      )
    }

    // 附着服务端逐轮改动文件摘要
    if (extras.turnFileChanges || extras.turnFileCounts) {
      const lastAssistantByTurn = new Map<string, TimelineRenderItem>()
      const lastTraceByTurn = new Map<string, TimelineRenderItem>()
      for (const node of mergedItems) {
        if (!node.turnId) continue
        if (node.kind === "assistant") lastAssistantByTurn.set(node.turnId, node)
        else if (node.kind === "trace") lastTraceByTurn.set(node.turnId, node)
      }
      for (const tid of new Set([...lastAssistantByTurn.keys(), ...lastTraceByTurn.keys()])) {
        const target = lastAssistantByTurn.get(tid) ?? lastTraceByTurn.get(tid)
        if (!target) continue
        const rawSummary = extras.turnFileChanges?.[tid]
        if (rawSummary) {
          if (Array.isArray(rawSummary)) {
            if (rawSummary.length > 0) {
              target.turnFileChanges = { totalCount: rawSummary.length, files: rawSummary }
            }
          } else {
            const files = Array.isArray(rawSummary.files) ? rawSummary.files : []
            const totalCount = Math.max(files.length, Number(rawSummary.totalCount) || 0)
            if (totalCount > 0) {
              target.turnFileChanges = { totalCount, truncated: rawSummary.truncated, files }
            }
          }
        } else if (
          extras.turnFileCounts &&
          typeof extras.turnFileCounts[tid] === "number" &&
          extras.turnFileCounts[tid] > 0 &&
          !target.turnFileChanges
        ) {
          target.turnFileCount = extras.turnFileCounts[tid]
        }
      }
    }

    return { items: mergedItems, metrics: mergedMetrics }
  }
}
