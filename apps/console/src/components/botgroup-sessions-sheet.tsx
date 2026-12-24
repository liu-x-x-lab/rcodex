import { ConsoleErrorBoundary } from "@/components/console-error-boundary"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { MetaText, StatusDot } from "@/components/ui/tag-meta"
import * as React from "react"
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  HistoryIcon,
  LayersIcon,
  MessageSquareTextIcon,
  RefreshCwIcon,
  SparklesIcon,
  WrenchIcon,
} from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { MarkdownContent } from "@/components/markdown-content"
import {
  ChatMemoryCaptureCapsule,
  MemoryRecallTraceBar,
} from "@/components/memory-governance/chat-memory-widgets"
import { SessionErrorCard } from "@/components/session-error-card"
import { SessionSystemNoticeBar } from "@/components/session-system-notice"
import { SessionTraceBlock } from "@/components/session-trace-block"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  areSessionEventStreamsEquivalent,
  buildPromptAuditKey,
  isPendingGroupSession,
  type PromptAuditExpandMap,
  type PromptAuditExpandState,
  resolveGroupSessionSelection,
  retainPromptAuditSession,
  sessionStatusLabel,
  setPromptAuditExpandField,
  summarizeBotGroupSessions,
} from "@/lib/botgroup-session-state"
import {
  isAbortError,
  gatewayApi,
  type BotGroupMember,
  type BotGroupSessionAuditSummary,
  type BotGroupSessionItem,
} from "@/lib/gateway-api"
import { getConsoleDateLocale, useI18n } from "@/lib/i18n"
import {
  buildSessionTimeline,
  type RawSessionEventEntry,
  type TimelineRenderItem,
} from "@/lib/sessions-api"
import { cn } from "@/lib/utils"

type TimelineAuditFilter = "all" | "prompts" | "traces" | "replies"

function rebuildReasonMeta(reason?: string): {
  label: string
  tone: "warning" | "info" | "neutral"
} | null {
  switch (reason) {
    case "initial":
      return { label: "首次创建", tone: "neutral" }
    case "continue_failed":
      return { label: "续聊失败降级", tone: "warning" }
    case "session_missing":
      return { label: "原会话缺失", tone: "warning" }
    case "max_turns":
      return { label: "超40轮轮换", tone: "info" }
    case "bootstrap_changed":
      return { label: "配置变更", tone: "neutral" }
    case "provider_changed":
      return { label: "模型/Provider变更", tone: "neutral" }
    case "workspace_changed":
      return { label: "工作区变更", tone: "neutral" }
    case "manual_reset":
      return { label: "手动重置", tone: "neutral" }
    default:
      return reason ? { label: reason, tone: "neutral" } : null
  }
}

  /** 会话列表缓存命中率徽章语义配色 */
function cacheHitRateToneClass(rate: number): string {
  if (rate >= 70) {
    return "text-success-foreground"
  }
  if (rate >= 40) {
    return "text-warning-foreground"
  }
  return "text-destructive"
}

/** 共用输入缓存命中率徽章，统一样式与阈值分级 */
function SessionCacheHitBadge({
  rate,
  compact = false,
}: {
  rate?: number
  compact?: boolean
}) {
  const { t } = useI18n()
  if (typeof rate !== "number" || !Number.isFinite(rate)) return null
  const clamped = Math.max(0, Math.min(100, rate))
  return (
    <MetaText title={t(`输入缓存命中率 ${clamped.toFixed(1)}%`)} className={cn("font-mono", cacheHitRateToneClass(clamped))}>
      {compact
        ? t(`命中 ${Math.round(clamped)}%`)
        : t(`缓存命中 ${clamped.toFixed(1)}%`)}
    </MetaText>
  )
}

/** 详情顶部逐轮输入缓存命中率趋势条带（R1, R2...） */
function TurnCacheTrendStrip({
  points,
  formatTime,
}: {
  points?: BotGroupSessionAuditSummary["turnCacheTrend"]
  formatTime?: (iso?: string) => string
}) {
  if (!Array.isArray(points) || points.length === 0) return null
  const validPoints = points.filter(
    (point) =>
      typeof point.turn === "number" &&
      typeof point.hitRate === "number" &&
      Number.isFinite(point.hitRate)
  )
  if (validPoints.length === 0) return null

  return (
    <div className="flex items-center gap-1.5 text-[10px]">
      <span className="shrink-0 text-muted-foreground">逐轮缓存</span>
      <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-x-auto pb-0.5">
        {validPoints.map((point) => {
          const clamped = Math.max(0, Math.min(100, point.hitRate))
          const formattedTime = point.at && formatTime ? formatTime(point.at) : point.at ?? ""
          const timeSuffix = formattedTime ? ` · ${formattedTime}` : ""
          return (
            <span
              key={`turn-cache-${point.turn}`}
              data-i18n-ignore="true"
              title={`R${point.turn} · ${clamped.toFixed(1)}% (${formatCompactChars(point.cachedInputTokens)} / ${formatCompactChars(point.inputTokens)} tok${timeSuffix})`}
              className={cn(
                "inline-flex shrink-0 items-center gap-1 px-1.5 py-0.5 font-mono tabular-nums",
                cacheHitRateToneClass(clamped)
              )}
            >
              <span className="opacity-75">R{point.turn}</span>
              <span className="font-medium">{Math.round(clamped)}%</span>
            </span>
          )
        })}
      </div>
    </div>
  )
}

/** 统一渲染底层会话的重建原因与上轮工作现场胶囊体积徽章。 */
function SessionRebuildBadges({
  item,
  compact = false,
}: {
  item: BotGroupSessionItem
  compact?: boolean
}) {
  const { t } = useI18n()
  const reasonMeta = rebuildReasonMeta(item.rebuildReason)
  const capsuleChars =
    typeof item.handoverCapsuleChars === "number" && item.handoverCapsuleChars > 0
      ? item.handoverCapsuleChars
      : 0

  if (!reasonMeta && capsuleChars === 0) return null

  return (
    <>
      {reasonMeta && (
        <MetaText title={item.rebuildDetail || t(reasonMeta.label)} className={cn(reasonMeta.tone === "warning" && "text-warning-foreground", reasonMeta.tone === "info" && "text-primary")}>
          {reasonMeta.tone === "warning" && <AlertTriangleIcon className="size-2.5 shrink-0" />}
          {t(reasonMeta.label)}
        </MetaText>
      )}
      {capsuleChars > 0 && (
        <MetaText className={compact ? "text-[11px]" : undefined}>
          <LayersIcon className="size-2.5 shrink-0" />
          {t(`现场胶囊 ${formatCompactChars(capsuleChars)} 字`)}
        </MetaText>
      )}
    </>
  )
}

function formatCompactChars(chars: number): string {
  if (chars >= 10_000) return `${(chars / 1000).toFixed(1)}k`
  return chars.toLocaleString()
}

function estimateTokensFromText(text: string): number {
  const len = text.trim().length
  if (len === 0) return 0
  return Math.max(1, Math.ceil(len / 3))
}

interface ParsedPromptAudit {
  totalChars: number
  estimatedTokens: number
  memoryText: string
  memoryChars: number
  handoverCapsuleText: string
  handoverCapsuleChars: number
  backgroundChars: number
  taskText: string
}

/** 提取发给模型的 Prompt 中记忆召回/工作现场胶囊/群背景/核心任务分块，便于快速审视召回是否合理与上下文是否过载。 */
function parsePromptAuditBlocks(rawPrompt: string): ParsedPromptAudit {
  const totalChars = rawPrompt.length
  const estimatedTokens = estimateTokensFromText(rawPrompt)
  const memoryMatches: string[] = []

  const xmlMemoryRe = /<memory_context>[\s\S]*?<\/memory_context>/gi
  let m: RegExpExecArray | null
  while ((m = xmlMemoryRe.exec(rawPrompt)) !== null) {
    memoryMatches.push(m[0])
  }

  const mdMemorySectionRe =
    /(?:^|\n)(##\s*(?:记忆与项目索引|记忆召回|Memory[^\n]*)[\s\S]*?)(?=\n##\s+[^\n]+|$)/gi
  while ((m = mdMemorySectionRe.exec(rawPrompt)) !== null) {
    if (!memoryMatches.some((chunk) => chunk.includes(m![1].trim()))) {
      memoryMatches.push(m[1].trim())
    }
  }

  const capsuleMatch = rawPrompt.match(
    /(?:^|\n)(##\s*上轮工作现场交接[\s\S]*?)(?=\n##\s+[^\n]+|$)/i
  )
  const bgMatch = rawPrompt.match(
    /(?:^|\n)(##\s*近期群消息背景[\s\S]*?)(?=\n##\s+[^\n]+|$)/i
  )
  const taskMatch = rawPrompt.match(
    /(?:^|\n)(##\s*本轮触发你的协作任务[\s\S]*?)(?=\n##\s+[^\n]+|$)/i
  )

  const memoryText = memoryMatches.join("\n\n").trim()
  const handoverCapsuleText = capsuleMatch ? capsuleMatch[1].trim() : ""
  return {
    totalChars,
    estimatedTokens,
    memoryText,
    memoryChars: memoryText.length,
    handoverCapsuleText,
    handoverCapsuleChars: handoverCapsuleText.length,
    backgroundChars: bgMatch ? bgMatch[1].length : 0,
    taskText: taskMatch ? taskMatch[1].trim() : "",
  }
}

function PromptAuditCard({
  item,
  index,
  expandState,
  onToggleExpandField,
}: {
  item: TimelineRenderItem
  index: number
  expandState?: PromptAuditExpandState
  onToggleExpandField?: (
    itemId: string,
    field: keyof PromptAuditExpandState,
    nextValue: boolean
  ) => void
}) {
  const { isEnglish, t } = useI18n()
  const parsed = React.useMemo(() => parsePromptAuditBlocks(item.content), [item.content])
  const [localExpand, setLocalExpand] = React.useState<PromptAuditExpandState>({})
  const expanded = expandState?.expanded ?? localExpand.expanded ?? parsed.totalChars <= 500
  const memoryExpanded = expandState?.memoryExpanded ?? localExpand.memoryExpanded ?? false
  const capsuleExpanded = expandState?.capsuleExpanded ?? localExpand.capsuleExpanded ?? false
  const [copied, setCopied] = React.useState(false)

  const toggleField = React.useCallback(
    (field: keyof PromptAuditExpandState, currentValue: boolean) => {
      const nextValue = !currentValue
      if (onToggleExpandField) {
        onToggleExpandField(item.id, field, nextValue)
      } else {
        setLocalExpand((prev) => ({ ...prev, [field]: nextValue }))
      }
    },
    [item.id, onToggleExpandField]
  )

  const handleCopy = React.useCallback(async () => {
    try {
      await copyTextToClipboard(item.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // 忽略无剪贴板权限时的报错
    }
  }, [item.content])

  const isHeavyPrompt = parsed.totalChars >= 12_000
  const hasAnyManualExpand =
    expandState?.expanded === true || memoryExpanded || capsuleExpanded

  return (
    <div
      data-timeline-item-id={item.id}
      data-prompt-expanded={hasAnyManualExpand ? "true" : undefined}
      className="rounded-xl border border-border/70 bg-muted/25 p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <MetaText>
            <MessageSquareTextIcon aria-hidden />
            Prompt #{index + 1}
          </MetaText>
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {formatCompactChars(parsed.totalChars)} {isEnglish ? "chars" : "字"} · ~
            {formatCompactChars(parsed.estimatedTokens)} tok
          </span>
          {parsed.memoryChars > 0 && (
            <MetaText>
              <BrainIcon aria-hidden />
              {t(`记忆注入 ${formatCompactChars(parsed.memoryChars)} 字`)}
            </MetaText>
          )}
          {parsed.handoverCapsuleChars > 0 && (
            <MetaText>
              <LayersIcon aria-hidden />
              {t(`现场胶囊 ${formatCompactChars(parsed.handoverCapsuleChars)} 字`)}
            </MetaText>
          )}
          {parsed.backgroundChars > 0 && (
            <MetaText>{t(`群背景 ${formatCompactChars(parsed.backgroundChars)} 字`)}</MetaText>
          )}
          {isHeavyPrompt && (
            <Badge variant="warning">上下文偏大</Badge>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => void handleCopy()}
            className="h-6 gap-1 px-1.5 text-[11px]"
          >
            {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
            {copied ? "已复制" : "复制"}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => toggleField("expanded", expanded)}
            className="h-6 gap-1 px-1.5 text-[11px]"
          >
            {expanded ? (
              <>
                <ChevronDownIcon className="size-3" />
                收起全文
              </>
            ) : (
              <>
                <ChevronRightIcon className="size-3" />
                展开完整 Prompt
              </>
            )}
          </Button>
        </div>
      </div>

      {parsed.handoverCapsuleText && (
        <div className="mt-2 rounded-lg border border-primary/30 bg-primary/5 p-2">
          <button
            type="button"
            onClick={() => toggleField("capsuleExpanded", capsuleExpanded)}
            className="flex w-full items-center justify-between text-left text-[11px] font-medium text-primary"
          >
            <span className="inline-flex items-center gap-1">
              <LayersIcon className="size-3" />
              上轮工作现场交接
            </span>
            <span className="text-[10px] text-primary/80">
              {capsuleExpanded ? "收起" : "查看胶囊明细"}
            </span>
          </button>
          {capsuleExpanded && (
            <pre className="mt-1.5 max-h-60 overflow-auto rounded bg-background/80 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-foreground/85">
              {parsed.handoverCapsuleText}
            </pre>
          )}
        </div>
      )}

      {parsed.memoryText && (
        <div className="mt-2 rounded-lg border border-border/50 bg-background/60 p-2">
          <button
            type="button"
            onClick={() => toggleField("memoryExpanded", memoryExpanded)}
            className="flex w-full items-center justify-between text-left text-[11px] font-medium text-foreground/85"
          >
            <span className="inline-flex items-center gap-1">
              <SparklesIcon className="size-3 text-primary" />
              记忆召回注入内容
            </span>
            <span className="text-[10px] text-muted-foreground">
              {memoryExpanded ? "收起" : "查看召回片段"}
            </span>
          </button>
          {memoryExpanded && (
            <pre className="mt-1.5 max-h-60 overflow-auto rounded bg-muted/40 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-foreground/85">
              {parsed.memoryText}
            </pre>
          )}
        </div>
      )}

      {!expanded ? (
        <p className="mt-2 line-clamp-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-muted-foreground">
          {parsed.taskText || item.content}
        </p>
      ) : (
        <pre className="mt-2 max-h-96 overflow-auto rounded-lg border border-border/50 bg-background/70 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-foreground/90">
          {item.content}
        </pre>
      )}
    </div>
  )
}

/** 群内「会话集合」审计抽屉：集中查看本群成员绑定的全部底层会话及原始 Prompt/记忆/思考/工具流水。 */
export function BotGroupSessionsSheet({
  open,
  onOpenChange,
  groupId,
  groupName,
  members,
  initialSessionId,
  hasLiveActivity = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  groupId: string
  groupName: string
  members: BotGroupMember[]
  initialSessionId?: string | null
  hasLiveActivity?: boolean
}) {
  const { t } = useI18n()
  const [sessions, setSessions] = React.useState<BotGroupSessionItem[]>([])
  const [loadingSessions, setLoadingSessions] = React.useState(false)
  const [sessionsError, setSessionsError] = React.useState("")
  const [selectedBotFilter, setSelectedBotFilter] = React.useState<string>("all")
  const [selectedSessionId, setSelectedSessionId] = React.useState<string>("")
  const [mobileShowDetail, setMobileShowDetail] = React.useState(false)

  const [sessionMeta, setSessionMeta] = React.useState<BotGroupSessionItem | null>(null)
  const [events, setEvents] = React.useState<RawSessionEventEntry[]>([])
  const [auditSummary, setAuditSummary] = React.useState<BotGroupSessionAuditSummary | null>(null)
  const [loadingEvents, setLoadingEvents] = React.useState(false)
  const [eventsError, setEventsError] = React.useState("")
  const [auditFilter, setAuditFilter] = React.useState<TimelineAuditFilter>("all")
  const [promptExpandByKey, setPromptExpandByKey] = React.useState<PromptAuditExpandMap>({})
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  const sessionsAbortRef = React.useRef<AbortController | null>(null)
  const eventsAbortRef = React.useRef<AbortController | null>(null)
  const eventsRef = React.useRef<RawSessionEventEntry[]>([])
  const timelineViewportRef = React.useRef<HTMLDivElement | null>(null)
  const pendingScrollAnchorRef = React.useRef<
    { itemId: string; topOffset: number } | { stickToBottom: true } | null
  >(null)
  const userScrolledUpRef = React.useRef(false)

  React.useEffect(() => {
    eventsRef.current = events
  }, [events])

  const memberByBotId = React.useMemo(() => {
    const map = new Map<string, BotGroupMember>()
    for (const m of members) map.set(m.botId, m)
    return map
  }, [members])

  const selectedSessionSummary = sessions.find((item) => item.sessionId === selectedSessionId)
    ?? (sessionMeta?.sessionId === selectedSessionId ? sessionMeta : null)
  const pendingSelection = isPendingGroupSession(selectedSessionId, selectedSessionSummary?.isPendingSession)
  const eventSessionId = pendingSelection ? "" : selectedSessionId
  const { runningCount, queuedCount } = React.useMemo(() => summarizeBotGroupSessions(sessions), [sessions])
  const shouldPoll = hasLiveActivity || runningCount > 0 || queuedCount > 0

  const fetchSessions = React.useCallback(
    async (silent = false) => {
      if (!groupId || (silent && sessionsAbortRef.current)) return
      sessionsAbortRef.current?.abort()
      const ac = new AbortController()
      sessionsAbortRef.current = ac
      if (!silent) {
        setLoadingSessions(true)
        setSessionsError("")
      }
      try {
        const resp = await gatewayApi.listBotGroupSessions(groupId, {
          limit: 50,
          signal: ac.signal,
        })
        if (ac.signal.aborted) return
        const nextList = Array.isArray(resp.sessions) ? resp.sessions : []
        setSessions(nextList)
        setSelectedSessionId((previousId) => resolveGroupSessionSelection(nextList, previousId))
      } catch (err) {
        if (isAbortError(err) || ac.signal.aborted) return
        if (!silent) {
          setSessionsError(err instanceof Error ? err.message : "加载群会话列表失败")
        }
      } finally {
        if (sessionsAbortRef.current === ac) sessionsAbortRef.current = null
        if (!ac.signal.aborted && !silent) {
          setLoadingSessions(false)
        }
      }
    },
    [groupId]
  )

  const captureTimelineAnchorBeforeUpdate = React.useCallback(() => {
    const vp = timelineViewportRef.current
    if (!vp || eventsRef.current.length === 0) return
    const vpRect = vp.getBoundingClientRect()
    const isNearBottom = vp.scrollHeight - vp.scrollTop - vp.clientHeight <= 48
    const items = vp.querySelectorAll<HTMLElement>("[data-timeline-item-id]")

    // 若用户正在查看已展开的 Prompt 卡片，优先锚定该卡片位置，防止新事件推入导致画面弹跳
    for (const el of items) {
      if (el.dataset.promptExpanded !== "true") continue
      const rect = el.getBoundingClientRect()
      if (rect.bottom > vpRect.top + 8 && rect.top < vpRect.bottom - 8) {
        const itemId = el.dataset.timelineItemId
        if (itemId) {
          pendingScrollAnchorRef.current = { itemId, topOffset: rect.top - vpRect.top }
          return
        }
      }
    }

    if (isNearBottom && !userScrolledUpRef.current) {
      pendingScrollAnchorRef.current = { stickToBottom: true }
      return
    }

    for (const el of items) {
      const rect = el.getBoundingClientRect()
      if (rect.bottom > vpRect.top + 8) {
        const itemId = el.dataset.timelineItemId
        if (itemId) {
          pendingScrollAnchorRef.current = { itemId, topOffset: rect.top - vpRect.top }
          return
        }
      }
    }
  }, [])

  const fetchSessionEvents = React.useCallback(
    async (sessionId: string, silent = false) => {
      if (!groupId || !sessionId || (silent && eventsAbortRef.current)) return
      eventsAbortRef.current?.abort()
      const ac = new AbortController()
      eventsAbortRef.current = ac
      if (!silent) {
        setLoadingEvents(true)
        setEventsError("")
      }
      try {
        const resp = await gatewayApi.getBotGroupSessionEvents(groupId, sessionId, {
          limit: 200,
          signal: ac.signal,
        })
        if (ac.signal.aborted) return
        const nextEvents = Array.isArray(resp.events) ? resp.events : []
        const eventsChanged = !areSessionEventStreamsEquivalent(eventsRef.current, nextEvents)
        if (eventsChanged) {
          captureTimelineAnchorBeforeUpdate()
          eventsRef.current = nextEvents
          setEvents(nextEvents)
        }
        const nextSession = resp.session ?? null
        setSessionMeta((prev) =>
          JSON.stringify(prev) === JSON.stringify(nextSession) ? prev : nextSession
        )
        const nextAudit = resp.auditSummary ?? null
        setAuditSummary((prev) =>
          JSON.stringify(prev) === JSON.stringify(nextAudit) ? prev : nextAudit
        )
      } catch (err) {
        if (isAbortError(err) || ac.signal.aborted) return
        if (!silent) {
          setEventsError(err instanceof Error ? err.message : "读取会话原始流水失败")
        }
      } finally {
        if (eventsAbortRef.current === ac) eventsAbortRef.current = null
        if (!ac.signal.aborted && !silent) {
          setLoadingEvents(false)
        }
      }
    },
    [groupId, captureTimelineAnchorBeforeUpdate]
  )

  // 每次切换群或打开抽屉时重置并拉取最新列表
  React.useEffect(() => {
    if (!open) {
      sessionsAbortRef.current?.abort()
      eventsAbortRef.current?.abort()
      setPromptExpandByKey({})
      pendingScrollAnchorRef.current = null
      userScrolledUpRef.current = false
      return
    }
    setSelectedBotFilter("all")
    setAuditFilter("all")
    setPromptExpandByKey({})
    pendingScrollAnchorRef.current = null
    userScrolledUpRef.current = false
    setSelectedSessionId(initialSessionId ?? "")
    setMobileShowDetail(Boolean(initialSessionId))
    void fetchSessions(false)
    return () => {
      sessionsAbortRef.current?.abort()
    }
  }, [open, groupId, initialSessionId, fetchSessions])

  // 选中会话变更时清理旧会话展开态并加载详情事件
  React.useEffect(() => {
    pendingScrollAnchorRef.current = null
    userScrolledUpRef.current = false
    setPromptExpandByKey((prev) => retainPromptAuditSession(prev, eventSessionId))
    if (!open || !eventSessionId) {
      eventsRef.current = []
      setEvents([])
      setSessionMeta(null)
      setAuditSummary(null)
      setEventsError("")
      setLoadingEvents(false)
      return
    }
    void fetchSessionEvents(eventSessionId, false)
    return () => {
      eventsAbortRef.current?.abort()
    }
  }, [open, eventSessionId, fetchSessionEvents])

  const timelineResult = React.useMemo(
    () =>
      buildSessionTimeline(events, {
        sessionStatus: selectedSessionSummary?.status || "completed",
      }),
    [events, selectedSessionSummary?.status]
  )

  const hasRunningTrace = React.useMemo(
    () =>
      timelineResult.items.some(
        (item) => item.kind === "trace" && item.steps?.some((step) => step.status === "running")
      ),
    [timelineResult.items]
  )

  // 有运行或排队活动时沿用 3 秒轮询；占位会话只刷列表。
  React.useEffect(() => {
    if (!open || !shouldPoll) return
    const timer = window.setInterval(() => {
      if (hasRunningTrace) setNowMs(Date.now())
      void fetchSessions(true)
      if (eventSessionId) {
        void fetchSessionEvents(eventSessionId, true)
      }
    }, 3000)
    return () => window.clearInterval(timer)
  }, [open, shouldPoll, hasRunningTrace, eventSessionId, fetchSessions, fetchSessionEvents])

  const filteredSessions = React.useMemo(() => {
    if (selectedBotFilter === "all") return sessions
    return sessions.filter((s) => s.botId === selectedBotFilter)
  }, [sessions, selectedBotFilter])

  const filteredTimelineItems = React.useMemo(() => {
    const all = timelineResult.items
    if (auditFilter === "all") return all
    if (auditFilter === "prompts") return all.filter((item) => item.kind === "user")
    if (auditFilter === "traces") {
      return all.filter((item) => item.kind === "trace" || item.kind === "error")
    }
    return all.filter((item) => item.kind === "assistant" || item.kind === "plan")
  }, [timelineResult.items, auditFilter])

  // 在新流水提交 DOM 后同步恢复阅读锚点，避免滑窗淘汰或增量内容引发列表弹跳
  React.useLayoutEffect(() => {
    const anchor = pendingScrollAnchorRef.current
    if (!anchor) return
    pendingScrollAnchorRef.current = null
    const vp = timelineViewportRef.current
    if (!vp) return
    if ("stickToBottom" in anchor) {
      vp.scrollTop = vp.scrollHeight
      return
    }
    const items = vp.querySelectorAll<HTMLElement>("[data-timeline-item-id]")
    for (const el of items) {
      if (el.dataset.timelineItemId === anchor.itemId) {
        const nextTop = el.getBoundingClientRect().top - vp.getBoundingClientRect().top
        const delta = nextTop - anchor.topOffset
        if (Math.abs(delta) > 0.5) {
          vp.scrollTop += delta
        }
        break
      }
    }
  }, [filteredTimelineItems])

  const handleTogglePromptExpand = React.useCallback(
    (itemId: string, field: keyof PromptAuditExpandState, nextValue: boolean) => {
      if (!eventSessionId) return
      setPromptExpandByKey((prev) =>
        setPromptAuditExpandField(prev, eventSessionId, itemId, field, nextValue)
      )
    },
    [eventSessionId]
  )

  const handleTimelineScroll = React.useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const vp = e.currentTarget
    const distanceToBottom = vp.scrollHeight - vp.scrollTop - vp.clientHeight
    userScrolledUpRef.current = distanceToBottom > 48
  }, [])

  const formatShortTime = React.useCallback(
    (iso?: string) => {
      if (!iso) return ""
      const ms = Date.parse(iso)
      if (!Number.isFinite(ms)) return ""
      return new Intl.DateTimeFormat(getConsoleDateLocale(), {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(ms)
    },
    []
  )

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton
        className="flex w-full flex-col gap-0 p-0 sm:max-w-[min(94vw,76rem)]"
      >
        <SheetHeader className="shrink-0 gap-1.5 border-b border-border/60 px-4 py-3 pr-12">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {mobileShowDetail && (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="md:hidden"
                  onClick={() => setMobileShowDetail(false)}
                  aria-label="返回会话列表"
                >
                  <ArrowLeftIcon />
                </Button>
              )}
              <SheetTitle className="truncate text-sm">群会话审计</SheetTitle>
              <MetaText className="block max-w-44 truncate">{groupName}</MetaText>
              {runningCount > 0 && (
                <StatusDot tone="success">{t(`运行中 ${runningCount}`)}</StatusDot>
              )}
              {queuedCount > 0 && (
                <StatusDot tone="warning">{t(`排队中 ${queuedCount}`)}</StatusDot>
              )}
            </div>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={loadingSessions || loadingEvents}
              onClick={() => {
                void fetchSessions(false)
                if (eventSessionId) {
                  void fetchSessionEvents(eventSessionId, false)
                }
              }}
              className="gap-1"
            >
              {loadingSessions || loadingEvents ? (
                <Spinner className="size-3" />
              ) : (
                <RefreshCwIcon className="size-3" />
              )}
              刷新
            </Button>
          </div>
          <SheetDescription className="text-xs">
            查看本群关联底层会话的完整 Prompt、记忆召回注入、思考过程与工具调用明细
          </SheetDescription>
        </SheetHeader>

        <ConsoleErrorBoundary
          scope="panel"
          variant="panel"
          resetKeys={[open, groupId, initialSessionId ?? ""]}
          fallbackActionLabel="关闭"
          onFallbackAction={() => onOpenChange(false)}
        >
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* 左侧会话列表 */}
          <aside
            className={cn(
              "flex w-full shrink-0 flex-col border-r border-border/60 bg-muted/15 md:w-80",
              mobileShowDetail ? "hidden md:flex" : "flex"
            )}
          >
            {/* 按成员过滤 */}
            <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border/50 px-2.5 py-2">
              <button
                type="button"
                onClick={() => setSelectedBotFilter("all")}
                className={cn(
                  "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                  selectedBotFilter === "all"
                    ? "bg-primary/12 text-primary"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                )}
              >
                全部 ({sessions.length})
              </button>
              {members.map((member) => {
                const count = sessions.filter((s) => s.botId === member.botId).length
                if (count === 0) return null
                const activeFilter = selectedBotFilter === member.botId
                return (
                  <button
                    key={member.botId}
                    type="button"
                    onClick={() => setSelectedBotFilter(member.botId)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                      activeFilter
                        ? "bg-primary/12 text-primary"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    )}
                  >
                    <BotAvatar
                      avatar={member.avatar}
                      seed={member.botId}
                      size="xs"
                      preferStatic
                    />
                    <span className="max-w-20 truncate">{member.name}</span>
                    <span className="tabular-nums opacity-70">{count}</span>
                  </button>
                )
              })}
            </div>

            <ScrollArea className="min-h-0 flex-1">
              {loadingSessions && sessions.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                  <Spinner className="size-4" />
                  正在加载群关联会话…
                </div>
              ) : sessionsError ? (
                <div className="p-3 text-xs text-destructive">{sessionsError}</div>
              ) : filteredSessions.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-muted-foreground">
                  <HistoryIcon className="mx-auto mb-2 size-6 opacity-40" />
                  当前暂无可审计的底层会话记录。
                </div>
              ) : (
                <div className="flex flex-col gap-1 p-2">
                  {filteredSessions.map((item) => {
                    const selected = item.sessionId === selectedSessionId
                    const member = memberByBotId.get(item.botId)
                    const st = sessionStatusLabel(item.status)
                    return (
                      <button
                        key={item.sessionId}
                        type="button"
                        onClick={() => {
                          setSelectedSessionId(item.sessionId)
                          setMobileShowDetail(true)
                        }}
                        className={cn(
                          "flex flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-left transition-colors",
                          selected
                            ? "border-primary/40 bg-primary/8"
                            : "border-transparent hover:bg-muted/50"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <BotAvatar
                              avatar={member?.avatar}
                              seed={item.botId || item.botName}
                              size="xs"
                              preferStatic
                            />
                            <span className="truncate text-xs font-medium text-foreground">
                              {item.botName || member?.name || item.botId}
                            </span>
                            {item.isCurrentBinding && !isPendingGroupSession(item.sessionId, item.isPendingSession) && (
                              <MetaText>当前绑定</MetaText>
                            )}
                          </div>
                          {st.variant === "warning" ? (
                            <Badge variant="warning">{t(st.label)}</Badge>
                          ) : (
                            <StatusDot tone={st.variant === "info" || item.status === "completed" ? "success" : st.variant === "destructive" ? "error" : item.status === "queued" ? "warning" : "muted"}>
                              {t(st.label)}
                            </StatusDot>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                          {item.model && (
                            <span data-i18n-ignore="true" className="max-w-36 truncate font-mono">
                              {item.model}
                            </span>
                          )}
                          <span className="tabular-nums">{t(`${item.turnCount} 轮`)}</span>
                          {item.status !== "queued" && (item.queuedTaskCount ?? 0) > 0 && (
                            <MetaText>{t(`+${item.queuedTaskCount} 排队`)}</MetaText>
                          )}
                          {typeof item.estimatedPromptTokens === "number" &&
                            item.estimatedPromptTokens > 0 && (
                              <span className="font-mono tabular-nums">
                                ~{formatCompactChars(item.estimatedPromptTokens)} tok
                              </span>
                            )}
                          <SessionCacheHitBadge rate={item.cacheHitRate} compact />
                          {item.updatedAt && (
                            <span className="ml-auto tabular-nums opacity-75">
                              {formatShortTime(item.updatedAt)}
                            </span>
                          )}
                        </div>
                        {(item.rebuildReason ||
                          (typeof item.handoverCapsuleChars === "number" &&
                            item.handoverCapsuleChars > 0)) && (
                          <div className="flex flex-wrap items-center gap-1">
                            <SessionRebuildBadges item={item} compact />
                          </div>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
            </ScrollArea>
          </aside>

          {/* 右侧详情与审计区 */}
          <div
            className={cn(
              "flex min-w-0 flex-1 flex-col bg-background",
              !mobileShowDetail ? "hidden md:flex" : "flex"
            )}
          >
            {!selectedSessionId ? (
              <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
                请从左侧选择一个底层会话查看详细执行流水与记忆召回审计。
              </div>
            ) : pendingSelection ? (
              <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
                {t(selectedSessionSummary?.status === "starting"
                  ? "正在启动会话，稍后将自动显示执行流水。"
                  : "任务正在排队，启动后将自动显示执行流水。")}
              </div>
            ) : (
              <>
                {/* 顶部审计指标条 */}
                <div className="flex shrink-0 flex-col gap-2 border-b border-border/60 bg-muted/15 px-4 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-foreground">
                        {selectedSessionSummary?.botName || "成员会话"}
                      </span>
                      {selectedSessionSummary?.model && (
                        <MetaText className="font-mono">{selectedSessionSummary.model}</MetaText>
                      )}
                      <span
                        data-i18n-ignore="true"
                        className="font-mono text-[11px] text-muted-foreground"
                      >
                        {selectedSessionId.slice(0, 14)}
                      </span>
                      {selectedSessionSummary && (
                        <SessionRebuildBadges item={selectedSessionSummary} />
                      )}
                    </div>

                    <ToggleGroup
                      variant="outline"
                      size="sm"
                      spacing={0}
                      value={[auditFilter]}
                      onValueChange={(values) => {
                        const next = values[0] as TimelineAuditFilter | undefined
                        if (next) setAuditFilter(next)
                      }}
                    >
                      <ToggleGroupItem value="all" className="h-6 px-2 text-[11px]">
                        全部
                      </ToggleGroupItem>
                      <ToggleGroupItem value="prompts" className="h-6 px-2 text-[11px]">
                        Prompt/记忆
                      </ToggleGroupItem>
                      <ToggleGroupItem value="traces" className="h-6 px-2 text-[11px]">
                        思考/工具
                      </ToggleGroupItem>
                      <ToggleGroupItem value="replies" className="h-6 px-2 text-[11px]">
                        输出
                      </ToggleGroupItem>
                    </ToggleGroup>
                  </div>

                  {auditSummary && (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                        <span className="tabular-nums">{t(`回合 ${auditSummary.turnCount}`)}</span>
                        <span className="font-mono tabular-nums">
                          {t(
                            `Prompt 总量 ${formatCompactChars(auditSummary.totalPromptChars)} 字 (~${formatCompactChars(auditSummary.estimatedPromptTokens)} tok)`
                          )}
                        </span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <BrainIcon className="size-3" />
                          {t(
                            `记忆召回 ${auditSummary.memoryBlocksCount} 块 (${formatCompactChars(auditSummary.memoryChars)} 字)`
                          )}
                        </span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <WrenchIcon className="size-3" />
                          {t(`工具调用 ${auditSummary.toolCallCount} 次`)}
                        </span>
                        <SessionCacheHitBadge rate={auditSummary.cacheHitRate} />
                        {auditSummary.truncated && (
                          <MetaText>仅展示最近 200 条事件</MetaText>
                        )}
                      </div>
                      <TurnCacheTrendStrip
                        points={auditSummary.turnCacheTrend}
                        formatTime={formatShortTime}
                      />
                    </div>
                  )}
                </div>

                <ScrollArea
                  viewportRef={timelineViewportRef}
                  viewportClassName="[overflow-anchor:none]"
                  onViewportScroll={handleTimelineScroll}
                  className="min-h-0 flex-1 px-4 py-3"
                >
                  {loadingEvents && events.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                      <Spinner className="size-4" />
                      正在加载完整会话原始事件流…
                    </div>
                  ) : eventsError ? (
                    <div className="rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
                      {eventsError}
                    </div>
                  ) : filteredTimelineItems.length === 0 ? (
                    <div className="py-10 text-center text-xs text-muted-foreground">
                      当前筛选条件下暂无事件记录。
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3">
                      {(() => {
                        let promptIdx = -1
                        return filteredTimelineItems.map((item) => {
                          if (item.kind === "user") {
                            promptIdx += 1
                            const promptKey = eventSessionId
                              ? buildPromptAuditKey(eventSessionId, item.id)
                              : ""
                            return (
                              <PromptAuditCard
                                key={item.id}
                                item={item}
                                index={promptIdx}
                                expandState={promptKey ? promptExpandByKey[promptKey] : undefined}
                                onToggleExpandField={handleTogglePromptExpand}
                              />
                            )
                          }
                          if (item.kind === "system") {
                            return (
                              <div key={item.id} data-timeline-item-id={item.id}>
                                <SessionSystemNoticeBar
                                  message={item.content}
                                  tone={item.systemTone}
                                  compact
                                />
                              </div>
                            )
                          }
                          if (item.kind === "error") {
                            return (
                              <div key={item.id} data-timeline-item-id={item.id}>
                                <SessionErrorCard
                                  message={item.content}
                                  code={item.errorCode}
                                  detail={item.errorDetail}
                                  compact
                                />
                              </div>
                            )
                          }
                          if (item.kind === "trace" && item.steps) {
                            return (
                              <div
                                key={item.id}
                                data-timeline-item-id={item.id}
                                className="flex flex-col gap-2"
                              >
                                <SessionTraceBlock
                                  steps={item.steps}
                                  startedAt={item.startedAt || item.timestamp}
                                  endedAt={item.endedAt}
                                  traceFailed={item.traceFailed}
                                  nowMs={nowMs}
                                />
                                {item.memoryTrace && (
                                  <MemoryRecallTraceBar trace={item.memoryTrace} />
                                )}
                                {item.memoryCapture && (
                                  <ChatMemoryCaptureCapsule event={item.memoryCapture} />
                                )}
                              </div>
                            )
                          }
                          return (
                            <div
                              key={item.id}
                              data-timeline-item-id={item.id}
                              className="flex flex-col gap-1.5 rounded-xl border border-border/50 bg-background p-3 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                                <span className="font-medium text-foreground/85">模型输出</span>
                                {item.timestamp && (
                                  <span className="tabular-nums">
                                    {formatShortTime(item.timestamp)}
                                  </span>
                                )}
                              </div>
                              <MarkdownContent content={item.content} />
                              {item.memoryTrace && (
                                <MemoryRecallTraceBar trace={item.memoryTrace} />
                              )}
                              {item.memoryCapture && (
                                <ChatMemoryCaptureCapsule event={item.memoryCapture} />
                              )}
                            </div>
                          )
                        })
                      })()}
                    </div>
                  )}
                </ScrollArea>
              </>
            )}
          </div>
        </div>
        </ConsoleErrorBoundary>
      </SheetContent>
    </Sheet>
  )
}
