import * as React from "react"
import {
  ActivityIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  FileTextIcon,
  MessageSquareIcon,
  RefreshCwIcon,
  UsersIcon,
  WrenchIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import {
  gatewayApi,
  isAbortError,
  type TaskBot,
  type TaskBotActivitySource,
  type TaskBotActivitySummary,
  type TaskBotLoadLevel,
  type TaskBotWorklogEntry,
  type TaskBotWorklogStatus,
} from "@/lib/gateway-api"
import { getConsoleDateLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export type WorklogSourceFilter = "all" | TaskBotActivitySource

export function getLocalDateYmd(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function shiftDateYmd(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number)
  if (!y || !m || !d) return getLocalDateYmd()
  const dt = new Date(y, m - 1, d + deltaDays)
  return getLocalDateYmd(dt)
}

export function formatRelativeActiveTime(iso?: string, nowMs = Date.now()): string {
  if (!iso) return "未活跃"
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return "未活跃"
  const diffMs = Math.max(0, nowMs - ts)
  const diffMin = Math.floor(diffMs / 60_000)
  if (diffMin < 1) return "刚刚"
  if (diffMin < 60) return `${diffMin}分钟前`

  const target = new Date(ts)
  const today = new Date(nowMs)
  const targetDay = getLocalDateYmd(target)
  const todayDay = getLocalDateYmd(today)
  if (targetDay === todayDay) {
    const diffHours = Math.floor(diffMin / 60)
    return `${diffHours}小时前`
  }
  const yesterdayDay = shiftDateYmd(todayDay, -1)
  if (targetDay === yesterdayDay) return "昨天"
  const mm = String(target.getMonth() + 1).padStart(2, "0")
  const dd = String(target.getDate()).padStart(2, "0")
  return `${mm}-${dd}`
}

export function formatDurationCompact(durationMs?: number): string {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    return "0m"
  }
  const totalSec = Math.round(durationMs / 1000)
  if (totalSec < 1) return "<1s"
  if (totalSec < 60) return `${totalSec}s`
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`
}

export function formatDurationShortMinutes(durationMs?: number): string {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    return "0m"
  }
  const mins = Math.round(durationMs / 60_000)
  if (mins < 1) return "<1m"
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  const rem = mins % 60
  return rem > 0 ? `${hours}h${rem}m` : `${hours}h`
}

export function getLoadLevelMeta(level: TaskBotLoadLevel): {
  label: string
  dotClass: string
  textClass: string
} {
  switch (level) {
    case "heavy":
      return {
        label: "高负荷",
        dotClass: "bg-warning",
        textClass: "text-warning-foreground",
      }
    case "busy":
      return {
        label: "忙碌",
        dotClass: "bg-info",
        textClass: "text-info-foreground",
      }
    case "normal":
      return {
        label: "正常",
        dotClass: "bg-success",
        textClass: "text-foreground",
      }
    default:
      return {
        label: "空闲",
        dotClass: "bg-muted-foreground/45",
        textClass: "text-muted-foreground",
      }
  }
}

export function getActivitySourceMeta(source: TaskBotActivitySource): {
  label: string
  barClass: string
  pillClass: string
} {
  switch (source) {
    case "group":
      return {
        label: "协作群",
        barClass: "bg-primary",
        pillClass: "border-border bg-secondary text-secondary-foreground",
      }
    case "chat":
      return {
        label: "私聊",
        barClass: "bg-info",
        pillClass: "border-info-border bg-info-soft text-info-foreground",
      }
    case "task":
      return {
        label: "后台任务",
        barClass: "bg-warning",
        pillClass: "border-warning-border bg-warning-soft text-warning-foreground",
      }
    case "heartbeat":
      return {
        label: "巡检",
        barClass: "bg-success",
        pillClass: "border-success-border bg-success-soft text-success-foreground",
      }
  }
}

function getWorklogStatusMeta(status: TaskBotWorklogStatus): {
  label: string
  variant: "success" | "destructive" | "warning" | "secondary" | "outline"
} {
  switch (status) {
    case "completed":
      return { label: "已完成", variant: "success" }
    case "failed":
      return { label: "异常失败", variant: "destructive" }
    case "cancelled":
      return { label: "已取消", variant: "secondary" }
    case "alerted":
      return { label: "已汇报提醒", variant: "warning" }
    case "ok_silent":
      return { label: "正常静默", variant: "outline" }
  }
}

function SourceIcon({ source, className }: { source: TaskBotActivitySource; className?: string }) {
  switch (source) {
    case "group":
      return <UsersIcon className={className} />
    case "chat":
      return <MessageSquareIcon className={className} />
    case "task":
      return <WrenchIcon className={className} />
    case "heartbeat":
      return <ActivityIcon className={className} />
  }
}

function formatEntryTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString(getConsoleDateLocale(), {
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return "--:--"
  }
}

function formatDateTimeFull(iso?: string): string {
  if (!iso) return ""
  try {
    return new Date(iso).toLocaleString(getConsoleDateLocale(), {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return ""
  }
}

export function TaskBotWorklogPanel({
  bot,
  isBusy,
}: {
  bot: TaskBot
  isBusy: boolean
}) {
  const todayStr = getLocalDateYmd()
  const [selectedDate, setSelectedDate] = React.useState(todayStr)
  const [sourceFilter, setSourceFilter] = React.useState<WorklogSourceFilter>("all")
  const [loading, setLoading] = React.useState(true)
  const [refreshing, setRefreshing] = React.useState(false)

  const [summary, setSummary] = React.useState<TaskBotActivitySummary | null>(
    bot.activitySummary ?? null
  )
  const [entries, setEntries] = React.useState<TaskBotWorklogEntry[]>([])

  const reqEpoch = useRequestEpoch()

  const readSummary = React.useEffectEvent(() => bot.activitySummary ?? null)
  // 切换小助手时回到今日全部视图
  React.useEffect(() => {
    setSelectedDate(getLocalDateYmd())
    setSourceFilter("all")
    setEntries([])
    setSummary(readSummary())
  }, [bot.id])

  const loadWorklogs = React.useCallback(
    async (opts?: { silent?: boolean }) => {
      const req = reqEpoch.begin()
      if (opts?.silent) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      try {
        const resp = await gatewayApi.getTaskBotWorklogs(bot.id, {
          date: selectedDate,
          source: sourceFilter,
          limit: 150,
          signal: req.signal,
        })
        if (!req.isCurrent()) return
        setSummary(resp.summary)
        setEntries(resp.entries ?? [])
      } catch (err) {
        if (isAbortError(err) || !req.isCurrent()) return
        if (!opts?.silent) {
          toast.add({
            title: "加载工作流水失败",
            description: err instanceof Error ? err.message : "请稍后重试",
            type: "error",
          })
        }
      } finally {
        if (req.isCurrent()) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [bot.id, reqEpoch, selectedDate, sourceFilter]
  )

  React.useEffect(() => {
    void loadWorklogs()
  }, [loadWorklogs])

  // 当小助手主状态活动计数或活跃时间变化时，若当前在看今天，静默同步流水与负荷
  const activeKey = `${bot.activitySummary?.lastActiveAt ?? ""}:${bot.activitySummary?.todayTotal ?? 0}`
  const prevActiveKeyRef = React.useRef(activeKey)
  React.useEffect(() => {
    if (prevActiveKeyRef.current === activeKey) return
    prevActiveKeyRef.current = activeKey
    if (selectedDate === getLocalDateYmd()) {
      void loadWorklogs({ silent: true })
    }
  }, [activeKey, loadWorklogs, selectedDate])

  const currentToday = getLocalDateYmd()
  const isToday = selectedDate === currentToday
  const effectiveSummary: TaskBotActivitySummary = summary ?? {
    todayDate: selectedDate,
    todayTotal: 0,
    todayFailed: 0,
    todayDurationMs: 0,
    bySource: { group: 0, chat: 0, task: 0, heartbeat: 0 },
    loadLevel: "idle",
  }
  const loadMeta = getLoadLevelMeta(effectiveSummary.loadLevel)
  const bySource = effectiveSummary.bySource
  const totalCountAllSources = effectiveSummary.todayTotal

  const filterOptions: Array<{ value: WorklogSourceFilter; label: string; count: number }> = [
    { value: "all", label: "全部", count: totalCountAllSources },
    { value: "group", label: "协作群", count: bySource.group },
    { value: "chat", label: "私聊", count: bySource.chat },
    { value: "task", label: "后台任务", count: bySource.task },
    { value: "heartbeat", label: "巡检", count: bySource.heartbeat },
  ]

  const distributionSources: TaskBotActivitySource[] = ["group", "chat", "task", "heartbeat"]

  return (
    <ScrollArea className="min-h-0 flex-1 px-4 py-4 md:px-5 md:py-5">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 pb-8">
        {/* 顶栏：日期切换 + 渠道筛选 */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label="前一天"
              onClick={() => setSelectedDate((prev) => shiftDateYmd(prev, -1))}
            >
              <ChevronLeftIcon className="size-4" />
            </Button>
            <Input
              type="date"
              aria-label="选择日期"
              max={currentToday}
              value={selectedDate}
              onChange={(e) => {
                const next = e.target.value
                if (next && next <= currentToday) {
                  setSelectedDate(next)
                }
              }}
              className="h-8 w-auto text-xs font-medium tabular-nums"
            />
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label="后一天"
              disabled={isToday}
              onClick={() => {
                setSelectedDate((prev) => {
                  const next = shiftDateYmd(prev, 1)
                  return next <= currentToday ? next : prev
                })
              }}
            >
              <ChevronRightIcon className="size-4" />
            </Button>
            {!isToday && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setSelectedDate(currentToday)}
              >
                回到今天
              </Button>
            )}
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="刷新工作流水"
              disabled={refreshing || loading}
              onClick={() => void loadWorklogs({ silent: true })}
              title="刷新"
            >
              <RefreshCwIcon className={cn("size-3.5", refreshing && "animate-spin")} />
            </Button>
          </div>

          <ToggleGroup
            variant="outline"
            size="sm"
            spacing={0}
            aria-label="来源筛选"
            className="max-w-full flex-wrap"
            value={[sourceFilter]}
            onValueChange={(nextValues) => {
              const next = nextValues[0] as WorklogSourceFilter | undefined
              if (next) setSourceFilter(next)
            }}
          >
            {filterOptions.map((opt) => (
              <ToggleGroupItem
                key={opt.value}
                value={opt.value}
                className="gap-1 whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
              >
                <span>{opt.label}</span>
                <span className="text-[11px] opacity-75 tabular-nums">{opt.count}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>

        {/* 当日负荷概览卡：桌面 4 列 / 窄屏 2×2 */}
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <Card size="sm" className="gap-1.5">
            <CardHeader className="pb-0">
              <CardTitle className="text-xs font-normal text-muted-foreground">
                {isToday ? "今日工作负荷" : "当日工作负荷"}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex items-baseline justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <span className={cn("size-2 shrink-0 rounded-full", loadMeta.dotClass)} />
                <span className={cn("text-lg leading-none font-semibold tracking-tight", loadMeta.textClass)}>
                  {loadMeta.label}
                </span>
              </span>
              {isToday && (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      isBusy ? "animate-pulse bg-success" : "bg-muted-foreground/40"
                    )}
                  />
                  {isBusy ? "工作中" : "待命中"}
                </span>
              )}
            </CardContent>
          </Card>

          <Card size="sm" className="gap-1.5">
            <CardHeader className="pb-0">
              <CardTitle className="text-xs font-normal text-muted-foreground">
                总处理次数
              </CardTitle>
            </CardHeader>
            <CardContent className="flex items-baseline justify-between gap-2">
              <span className="text-xl font-semibold tracking-tight tabular-nums">
                {totalCountAllSources}
              </span>
              {effectiveSummary.todayFailed > 0 ? (
                <span className="text-xs font-medium text-destructive tabular-nums">
                  {effectiveSummary.todayFailed} 次异常
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">
                  {totalCountAllSources > 0 ? "全部正常" : "暂无记录"}
                </span>
              )}
            </CardContent>
          </Card>

          <Card size="sm" className="gap-1.5">
            <CardHeader className="pb-0">
              <CardTitle className="text-xs font-normal text-muted-foreground">
                渠道产出分布
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1.5">
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
                {totalCountAllSources > 0 ? (
                  distributionSources.map((src) => {
                    const count = bySource[src]
                    if (count <= 0) return null
                    const pct = (count / totalCountAllSources) * 100
                    const meta = getActivitySourceMeta(src)
                    return (
                      <div
                        key={src}
                        style={{ width: `${pct}%` }}
                        title={`${meta.label} ${count} 次 (${Math.round(pct)}%)`}
                        className={cn("h-full transition-all", meta.barClass)}
                      />
                    )
                  })
                ) : (
                  <div className="h-full w-full bg-muted" />
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
                <span className={cn(bySource.group > 0 && "font-medium text-foreground")}>
                  群 {bySource.group}
                </span>
                <span>聊 {bySource.chat}</span>
                <span>任务 {bySource.task}</span>
                <span>巡检 {bySource.heartbeat}</span>
              </div>
            </CardContent>
          </Card>

          <Card size="sm" className="gap-1.5">
            <CardHeader className="pb-0">
              <CardTitle className="text-xs font-normal text-muted-foreground">
                累计投入时长
              </CardTitle>
            </CardHeader>
            <CardContent className="flex items-baseline justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xl font-semibold tracking-tight tabular-nums">
                <ClockIcon className="size-4 text-muted-foreground" />
                {formatDurationCompact(effectiveSummary.todayDurationMs)}
              </span>
              {effectiveSummary.lastActiveAt && isToday && (
                <span
                  className="truncate text-[11px] text-muted-foreground"
                  title={formatDateTimeFull(effectiveSummary.lastActiveAt)}
                >
                  {formatRelativeActiveTime(effectiveSummary.lastActiveAt)}
                </span>
              )}
            </CardContent>
          </Card>
        </div>

        {/* 工作流水时间线 */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between px-0.5">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <FileTextIcon className="size-3.5" />
              工作流水明细
              <span className="font-normal tabular-nums">({entries.length})</span>
            </h3>
            <span className="text-[11px] text-muted-foreground">按发生时间倒序</span>
          </div>

          {loading ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-16 w-full rounded-xl" />
            </div>
          ) : entries.length === 0 ? (
            <Card size="sm">
              <Empty className="border-0 py-8">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FileTextIcon />
                  </EmptyMedia>
                  <EmptyTitle className="text-sm">
                    {sourceFilter === "all" ? "当天暂无工作流水" : "该渠道当天暂无记录"}
                  </EmptyTitle>
                  <EmptyDescription className="text-xs">
                    智能体在协作群发言、私聊回复、处理后台任务或执行巡检后，会自动沉淀于此。
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </Card>
          ) : (
            <div className="flex flex-col gap-2">
              {entries.map((entry) => {
                const srcMeta = getActivitySourceMeta(entry.source)
                const stMeta = getWorklogStatusMeta(entry.status)
                return (
                  <div
                    key={entry.id}
                    className="flex flex-col gap-1.5 rounded-xl border border-border/60 bg-card px-3.5 py-2.5 transition-colors hover:border-border"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span
                          className="text-xs font-medium text-muted-foreground tabular-nums"
                          title={formatDateTimeFull(entry.createdAt)}
                        >
                          {formatEntryTime(entry.createdAt)}
                        </span>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium",
                            srcMeta.pillClass
                          )}
                        >
                          <SourceIcon source={entry.source} className="size-3" />
                          {srcMeta.label}
                        </span>
                        {entry.sourceTitle && entry.sourceTitle !== srcMeta.label && (
                          <span className="max-w-52 truncate text-xs font-medium text-foreground/85">
                            {entry.sourceTitle}
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {typeof entry.durationMs === "number" && entry.durationMs > 0 && (
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {formatDurationCompact(entry.durationMs)}
                          </span>
                        )}
                        <Badge variant={stMeta.variant} className="h-4.5 px-1.5 text-[10px]">
                          {stMeta.label}
                        </Badge>
                      </div>
                    </div>

                    <p className="text-xs leading-relaxed break-words text-foreground/90">
                      {entry.summary}
                    </p>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </ScrollArea>
  )
}
