import { UserRoundIcon } from "lucide-react"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { MetaText, StatusDot } from "@/components/ui/tag-meta"
import * as React from "react"
import {
  AlertCircleIcon,
  BotIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  ClockIcon,
  RefreshCwIcon,
  SquareIcon,
  WrenchIcon,
  XCircleIcon,
} from "lucide-react"
import { LiveElapsedText } from "@/components/live-elapsed-text"
import { MarkdownContent } from "@/components/markdown-content"
import { SessionErrorCard } from "@/components/session-error-card"
import { SessionSystemNoticeBar } from "@/components/session-system-notice"
import { SessionTraceStepItem } from "@/components/session-trace-step"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace"
import {
  buildSessionTimeline,
  formatTraceElapsed,
  sessionsApi,
  type RawSessionEventEntry,
  type SessionSubagentItem,
} from "@/lib/sessions-api"
import { cn } from "@/lib/utils"

function subagentStatusMeta(status: SessionSubagentItem["status"]): {
  label: string
  tone: "running" | "warning" | "success" | "error" | "muted"
} {
  if (status === "running") return { label: "执行中", tone: "running" }
  if (status === "waitingApproval") return { label: "等待授权", tone: "warning" }
  if (status === "completed") return { label: "已完成", tone: "success" }
  if (status === "failed") return { label: "失败", tone: "error" }
  if (status === "interrupted") return { label: "已中断", tone: "muted" }
  return { label: "待处理", tone: "muted" }
}

function SubagentStatusIcon({ status }: { status: SessionSubagentItem["status"] }) {
  if (status === "running") return <Spinner className="size-3.5 shrink-0 text-primary" />
  if (status === "waitingApproval") {
    return <AlertCircleIcon className="size-3.5 shrink-0 text-warning" />
  }
  if (status === "completed") {
    return <CheckCircle2Icon className="size-3.5 shrink-0 text-success" />
  }
  if (status === "failed") {
    return <XCircleIcon className="size-3.5 shrink-0 text-destructive" />
  }
  return <ClockIcon className="size-3.5 shrink-0 text-muted-foreground" />
}

/**
 * 会话内协作子 Agent 紧凑面板（位于对话流与输入区之间）：
 * 支持展示 Codex / Claude Code / Antigravity 全协议子 Agent 卡片、实时耗时、停止操作与详情抽屉。
 */
export function SessionSubagentsPanel({
  sessionId,
  provider,
  subagents,
  onSelectAgent,
  onStopped,
}: {
  sessionId: string
  provider?: string
  subagents: SessionSubagentItem[]
  nowMs?: number
  collapsedByPriority?: boolean
  onSelectAgent: (agent: SessionSubagentItem) => void
  onStopped?: () => void
}) {
  const runningCount = subagents.filter(
    (a) => a.status === "running" || a.status === "waitingApproval"
  ).length
  const [expanded, setExpanded] = React.useState(false)
  const [stoppingIds, setStoppingIds] = React.useState<Set<string>>(() => new Set())

  if (subagents.length === 0) return null

  const canStop = provider === "claude-code"

  async function handleStop(e: React.MouseEvent, agent: SessionSubagentItem) {
    e.stopPropagation()
    const tid = agent.threadId || agent.id
    if (!tid || stoppingIds.has(tid)) return
    setStoppingIds((prev) => new Set(prev).add(tid))
    try {
      await sessionsApi.stopSubagent(sessionId, tid)
      toast.add({ title: `已请求停止子 Agent：${agent.name}`, type: "info" })
      onStopped?.()
    } catch (err) {
      toast.add({
        title: "停止子 Agent 失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setStoppingIds((prev) => {
        const next = new Set(prev)
        next.delete(tid)
        return next
      })
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-5 pb-2">
      <div className="rounded-xl bg-muted/45 px-3.5 py-2.5">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-2 text-left text-xs font-medium text-foreground/90 outline-none"
        >
          <span className="flex items-center gap-2">
            {runningCount > 0 ? (
              <Spinner className="size-3.5 text-primary" />
            ) : (
              <BotIcon className="size-3.5 text-primary" />
            )}
            <span>
              协作子 Agent（{runningCount > 0 ? `运行中 ${runningCount} / ` : ""}共{" "}
              {subagents.length}）
            </span>
          </span>
          <ChevronRightIcon
            className={cn(
              "size-3.5 text-muted-foreground transition-transform",
              expanded && "rotate-90"
            )}
          />
        </button>

        {expanded && (
          <div className="mt-2.5 grid max-h-48 grid-cols-1 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-2 lg:grid-cols-3">
            {subagents.map((agent) => {
              const meta = subagentStatusMeta(agent.status)
              const isLive = agent.status === "running" || agent.status === "waitingApproval"
              const elapsedStartedAt = agent.turnStartedAt || agent.updatedAt
              const preview = agent.activitySummary || agent.summary || agent.task || agent.error
              const stopKey = agent.threadId || agent.id
              const stopping = stoppingIds.has(stopKey)

              return (
                <div
                  key={agent.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectAgent(agent)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      onSelectAgent(agent)
                    }
                  }}
                  className={cn(
                    "group flex cursor-pointer flex-col gap-1.5 rounded-lg bg-background/75 p-2.5 text-left transition-colors hover:bg-background",
                    isLive && "ring-1 ring-primary/30"
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <SubagentStatusIcon status={agent.status} />
                      <span
                        className="truncate text-xs font-medium text-foreground"
                        title={agent.name}
                      >
                        {agent.name}
                      </span>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 text-[10px] font-medium",
                        meta.tone === "running" && "text-primary",
                        meta.tone === "warning" && "text-warning-foreground",
                        meta.tone === "success" && "text-success",
                        meta.tone === "error" && "text-destructive",
                        meta.tone === "muted" && "text-muted-foreground"
                      )}
                    >
                      {meta.label}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                    {agent.model && (
                      <MetaText className="font-mono"><ModelBrandIcon modelId={agent.model} size={14} />{agent.model}</MetaText>
                    )}
                    {agent.role && agent.role !== agent.name && (
                      <MetaText><UserRoundIcon aria-hidden />{agent.role}</MetaText>
                    )}
                    {typeof agent.toolCallCount === "number" && agent.toolCallCount > 0 && (
                      <span className="inline-flex items-center gap-0.5 tabular-nums">
                        <WrenchIcon className="size-2.5" />
                        {agent.toolCallCount}
                      </span>
                    )}
                    {elapsedStartedAt && (
                      <LiveElapsedText
                        startedAt={elapsedStartedAt}
                        endedAt={agent.updatedAt}
                        running={isLive}
                        format="trace"
                        className="tabular-nums"
                      />
                    )}
                    {canStop && isLive && agent.threadId && (
                      <button
                        type="button"
                        disabled={stopping}
                        onClick={(e) => void handleStop(e, agent)}
                        className="ml-auto inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] text-destructive hover:bg-destructive/10"
                      >
                        <SquareIcon className="size-2.5" />
                        {stopping ? "停止中" : "停止"}
                      </button>
                    )}
                  </div>

                  {preview && (
                    <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                      {preview}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

/** 子 Agent 详情抽屉：展示任务指令、状态摘要、结果，并按需拉取独立子线程流水。 */
export function SessionSubagentDetailSheet({
  sessionId,
  agent,
  onOpenChange,
}: {
  sessionId: string
  agent: SessionSubagentItem | null
  onOpenChange: (open: boolean) => void
}) {
  const [events, setEvents] = React.useState<RawSessionEventEntry[]>([])
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState("")

  const threadId = agent?.threadId || ""

  const fetchSubagentEvents = React.useCallback(
    async (silent = false) => {
      if (!sessionId || !threadId) return
      if (!silent) setLoading(true)
      setError("")
      try {
        const resp = await sessionsApi.subagentEvents(sessionId, threadId, 120)
        setEvents(Array.isArray(resp.events) ? resp.events : [])
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : "暂无法读取该子 Agent 独立流水")
        }
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [sessionId, threadId]
  )

  React.useEffect(() => {
    setEvents([])
    setError("")
    if (!agent || !threadId) return
    void fetchSubagentEvents(false)
    const isLive = agent.status === "running" || agent.status === "waitingApproval"
    if (!isLive) return
    const timer = window.setInterval(() => void fetchSubagentEvents(true), 3000)
    return () => window.clearInterval(timer)
  }, [agent, threadId, fetchSubagentEvents])

  const subTimeline = React.useMemo(
    () =>
      buildSessionTimeline(events, {
        sessionStatus:
          agent?.status === "running" || agent?.status === "waitingApproval"
            ? "running"
            : "completed",
      }).items,
    [events, agent?.status]
  )

  const meta = agent ? subagentStatusMeta(agent.status) : null

  return (
    <Sheet open={Boolean(agent)} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-xl">
        <SheetHeader className="shrink-0 border-b border-border/70 px-5 pt-5 pb-3.5 pr-12">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SheetTitle className="flex min-w-0 items-center gap-2 text-sm">
              {agent && <SubagentStatusIcon status={agent.status} />}
              <span className="truncate">{agent?.name || "子 Agent 详情"}</span>
            </SheetTitle>
            {threadId && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={loading}
                onClick={() => void fetchSubagentEvents(false)}
                className="gap-1"
              >
                {loading ? <Spinner className="size-3" /> : <RefreshCwIcon className="size-3" />}
                刷新
              </Button>
            )}
          </div>
          <SheetDescription className="flex flex-wrap items-center gap-1.5 text-xs">
            {meta && <StatusDot tone={meta.tone === "running" ? "success" : meta.tone}>{meta.label}</StatusDot>}
            {agent?.model && (
              <MetaText className="font-mono"><ModelBrandIcon modelId={agent.model} size={14} />{agent.model}</MetaText>
            )}
            {agent?.role && agent.role !== agent.name && (
              <MetaText><UserRoundIcon aria-hidden />{agent.role}</MetaText>
            )}
            {agent?.id && (
              <span className="font-mono text-[11px] text-muted-foreground">
                ID: {agent.id.slice(0, 14)}
              </span>
            )}
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="flex flex-col gap-3">
            {agent?.task && (
              <div className="rounded-lg bg-muted/45 p-3">
                <div className="mb-1 text-[11px] font-medium text-muted-foreground">任务指令</div>
                <p className="text-xs leading-relaxed whitespace-pre-wrap text-foreground/90">
                  {agent.task}
                </p>
              </div>
            )}

            {agent?.result && (
              <div className="rounded-lg bg-muted/35 p-3">
                <div className="mb-1 text-[11px] font-medium text-muted-foreground">执行结果</div>
                <MarkdownContent content={agent.result} />
              </div>
            )}

            {agent?.error && (
              <div className="rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
                {agent.error}
              </div>
            )}

            {threadId && (
              <div className="flex flex-col gap-2">
                <div className="text-[11px] font-medium text-muted-foreground">
                  子线程执行流水（{subTimeline.length} 项）
                </div>
                {loading && subTimeline.length === 0 ? (
                  <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
                    <Spinner className="size-3.5" />
                    正在加载子 Agent 执行流水…
                  </div>
                ) : error ? (
                  <div className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
                    {error}
                  </div>
                ) : subTimeline.length === 0 ? (
                  <div className="rounded-lg bg-muted/30 p-3 text-xs text-muted-foreground">
                    暂无子线程独立事件记录。
                  </div>
                ) : (
                  subTimeline.map((item) => {
                    if (item.kind === "system") {
                      return (
                        <SessionSystemNoticeBar
                          key={item.id}
                          message={item.content}
                          tone={item.systemTone}
                          compact
                        />
                      )
                    }
                    if (item.kind === "error") {
                      return (
                        <SessionErrorCard
                          key={item.id}
                          message={item.content}
                          code={item.errorCode}
                          detail={item.errorDetail}
                          compact
                        />
                      )
                    }
                    if (item.kind === "trace" && item.steps) {
                      const running = item.steps.some((s) => s.status === "running")
                      const last = item.steps[item.steps.length - 1]
                      return (
                        <Trace key={item.id} className="rounded-lg bg-muted/40 px-3 py-2">
                          <TraceCollapsible defaultOpen={running}>
                            <TraceCollapsibleTrigger>
                              <TraceLine status={running ? "running" : undefined}>
                                <TraceIcon>
                                  {running ? (
                                    <Spinner className="size-3" />
                                  ) : (
                                    <WrenchIcon className="size-3" />
                                  )}
                                </TraceIcon>
                                <TraceTitle className="text-xs">
                                  执行步骤（{item.steps.length}）
                                  {last?.title ? ` · ${last.title.slice(0, 36)}` : ""}
                                </TraceTitle>
                                <TraceDescription className="text-[11px]">
                                  {formatTraceElapsed(item.startedAt || item.timestamp, item.endedAt, running)}
                                </TraceDescription>
                              </TraceLine>
                            </TraceCollapsibleTrigger>
                            <TraceCollapsibleContent className="flex flex-col gap-1.5 text-xs">
                              {item.steps.map((step) => (
                                <SessionTraceStepItem key={step.id} step={step} compact />
                              ))}
                            </TraceCollapsibleContent>
                          </TraceCollapsible>
                        </Trace>
                      )
                    }
                    return (
                      <div
                        key={item.id}
                        className={cn(
                          "rounded-lg p-3 text-xs",
                          item.kind === "user" ? "bg-secondary/60" : "bg-muted/30"
                        )}
                      >
                        <div className="mb-1 text-[10px] font-medium text-muted-foreground">
                          {item.kind === "user" ? "派发任务" : "子 Agent 输出"}
                        </div>
                        <MarkdownContent content={item.content} />
                      </div>
                    )
                  })
                )}
              </div>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
