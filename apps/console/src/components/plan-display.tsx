import * as React from "react"
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleIcon,
  ListChecksIcon,
} from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import type {
  BotGroupLiveActivity,
  BotGroupMember,
  PlanSnapshot,
} from "@/lib/gateway-api"
import {
  filterPlanActivities,
  normalizePlanStepStatus,
  summarizePlanSnapshot,
  type GroupPlanFocusAction,
  type GroupPlanFocusState,
} from "@/lib/plan-display-state"
import { cn } from "@/lib/utils"

export interface PlanStepsListProps {
  plan: PlanSnapshot
  mode: "live" | "archived"
  className?: string
  listClassName?: string
}

/**
 * 共享只读任务步骤列表：
 * - `live` 运行态对进行中步骤使用减弱动效友好的 Spinner；
 * - `archived` 历史留档态绝不渲染转圈动画，保留中断瞬间的真实步骤状态。
 */
export function PlanStepsList({
  plan,
  mode,
  className,
  listClassName,
}: PlanStepsListProps) {
  const explanation = plan.explanation?.trim()
  if (!plan.steps || plan.steps.length === 0) return null

  return (
    <div className={cn("flex min-w-0 flex-col gap-2 text-xs", className)}>
      {explanation && (
        <p className="line-clamp-2 text-xs text-muted-foreground">{explanation}</p>
      )}
      <div className={cn("flex max-h-52 flex-col gap-1.5 overflow-y-auto pr-1", listClassName)}>
        {plan.steps.map((ps, idx) => {
          const status = normalizePlanStepStatus(ps.status)
          return (
            <div key={`${idx}-${ps.step}`} className="flex items-start gap-2">
              {status === "completed" ? (
                <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-success" />
              ) : status === "inProgress" ? (
                mode === "live" ? (
                  <Spinner className="mt-0.5 size-3.5 shrink-0 text-info motion-reduce:animate-none" />
                ) : (
                  <CircleIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/65" />
                )
              ) : (
                <CircleIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/45" />
              )}
              <span
                className={cn(
                  "min-w-0 break-words leading-relaxed",
                  status === "completed" && "text-muted-foreground line-through",
                  status === "inProgress" &&
                    (mode === "live"
                      ? "font-medium text-foreground"
                      : "text-foreground/90"),
                  status === "pending" && "text-muted-foreground"
                )}
              >
                {ps.step}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export interface MessagePlanArchiveBarProps {
  plan?: PlanSnapshot | null
  defaultOpen?: boolean
  className?: string
}

/** 消息气泡顶部默认折叠的任务清单留档条（高度 ≤ 34px，历史态绝不转圈）。 */
export function MessagePlanArchiveBar({
  plan,
  defaultOpen = false,
  className,
}: MessagePlanArchiveBarProps) {
  const [open, setOpen] = React.useState(defaultOpen)
  const panelId = React.useId()

  if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) {
    return null
  }

  const summary = summarizePlanSnapshot(plan)

  return (
    <div
      className={cn("w-full min-w-0 rounded-xl bg-muted/40 px-3 py-1.5", className)}
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.stopPropagation()
          setOpen(false)
        }
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-[22px] w-full cursor-pointer items-center justify-between gap-2 text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded-md"
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {summary.archiveTone === "completed" ? (
            <CheckCircle2Icon className="size-3.5 shrink-0 text-success" />
          ) : summary.archiveTone === "interrupted" ? (
            <ListChecksIcon className="size-3.5 shrink-0 text-warning" />
          ) : (
            <ListChecksIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate font-medium text-foreground/90">
            {summary.archiveLabel}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {summary.doneCount} / {summary.totalCount}
          </span>
          {open ? (
            <ChevronUpIcon className="size-3.5 text-muted-foreground" />
          ) : (
            <ChevronDownIcon className="size-3.5 text-muted-foreground" />
          )}
        </span>
      </button>

      <div id={panelId} className="rc-bg-collapse" data-open={open ? "true" : "false"}>
        <div className="rc-bg-collapse-inner">
          <PlanStepsList
            plan={plan}
            mode="archived"
            className="mt-2 border-t border-border/45 pt-2 pb-1"
          />
        </div>
      </div>
    </div>
  )
}

export interface TaskBotLivePlanDockProps {
  plan?: PlanSnapshot | null
  open: boolean
  onOpenChange: (open: boolean) => void
  className?: string
}

/** 智能体单聊底栏贴合式实时任务清单托盘（默认折叠 ≤ 44px）。 */
export function TaskBotLivePlanDock({
  plan,
  open,
  onOpenChange,
  className,
}: TaskBotLivePlanDockProps) {
  const panelId = React.useId()

  if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) {
    return null
  }

  const summary = summarizePlanSnapshot(plan)

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-border/80 bg-popover shadow-xs",
        className
      )}
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.stopPropagation()
          onOpenChange(false)
        }
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => onOpenChange(!open)}
        className="flex min-h-[36px] w-full cursor-pointer items-center justify-between gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <ListChecksIcon
            className={cn(
              "size-3.5 shrink-0",
              summary.allDone ? "text-success" : "text-info"
            )}
          />
          <span className="shrink-0 text-xs font-medium text-foreground">任务清单</span>
          <span aria-hidden="true" className="shrink-0 text-muted-foreground/50">
            ·
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {summary.focusSummary}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className="text-xs tabular-nums text-muted-foreground">
            {summary.doneCount} / {summary.totalCount}
          </span>
          {open ? (
            <ChevronUpIcon className="size-3.5 text-muted-foreground" />
          ) : (
            <ChevronDownIcon className="size-3.5 text-muted-foreground" />
          )}
        </span>
      </button>

      <Progress
        value={summary.percent}
        size="sm"
        variant={summary.allDone ? "success" : "info"}
        className="gap-0 [&_[data-slot=progress-track]]:h-[2.5px] [&_[data-slot=progress-track]]:rounded-none"
      />

      <div id={panelId} className="rc-bg-collapse" data-open={open ? "true" : "false"}>
        <div className="rc-bg-collapse-inner">
          <PlanStepsList
            plan={plan}
            mode="live"
            className="border-t border-border/50 px-3 py-2.5"
          />
        </div>
      </div>
    </div>
  )
}

export interface BotGroupLivePlanDockProps {
  activities: BotGroupLiveActivity[]
  members: BotGroupMember[]
  state: GroupPlanFocusState
  onDispatch: (action: GroupPlanFocusAction) => void
  className?: string
}

/**
 * 协作群底栏实时任务清单托盘：
 * - 单成员模式：紧凑单行（头像 + 成员名 + 任务清单 + 焦点步骤 + 计数 + 细进度条），总高 ≤ 44px；
 * - 多成员并发模式：横向单行胶囊 tablist + 单焦点展开锁，绝不因其他成员刷新而跳动。
 */
export function BotGroupLivePlanDock({
  activities,
  members,
  state,
  onDispatch,
  className,
}: BotGroupLivePlanDockProps) {
  const panelId = React.useId()
  const tabRefs = React.useRef<Record<string, HTMLButtonElement | null>>({})
  const prevSigRef = React.useRef<Record<string, string>>({})
  const [pulsingBotIds, setPulsingBotIds] = React.useState<Record<string, boolean>>({})

  const planActivities = React.useMemo(
    () => filterPlanActivities(activities),
    [activities]
  )
  const memberById = React.useMemo(
    () => new Map(members.map((m) => [m.botId, m])),
    [members]
  )

  // 非聚焦成员进度更新时，给对应胶囊施加 600ms 轻柔高亮反馈
  React.useEffect(() => {
    const nextSig: Record<string, string> = {}
    const updatedIds: string[] = []
    for (const act of planActivities) {
      const s = summarizePlanSnapshot(act.plan)
      const sig = `${s.doneCount}/${s.totalCount}:${act.plan?.updatedAt ?? ""}`
      nextSig[act.botId] = sig
      const prev = prevSigRef.current[act.botId]
      if (prev && prev !== sig && act.botId !== state.focusedBotId) {
        updatedIds.push(act.botId)
      }
    }
    prevSigRef.current = nextSig
    if (updatedIds.length === 0) return

    setPulsingBotIds((prev) => {
      const next = { ...prev }
      for (const id of updatedIds) next[id] = true
      return next
    })
    const timer = window.setTimeout(() => {
      setPulsingBotIds((prev) => {
        const next = { ...prev }
        for (const id of updatedIds) delete next[id]
        return next
      })
    }, 600)
    return () => window.clearTimeout(timer)
  }, [planActivities, state.focusedBotId])

  if (planActivities.length === 0) {
    return null
  }

  // 形态 A：仅 1 位活跃成员拥有 Plan
  if (planActivities.length === 1) {
    const act = planActivities[0]!
    const plan = act.plan!
    const member = memberById.get(act.botId)
    const summary = summarizePlanSnapshot(plan)

    return (
      <div
        className={cn(
          "overflow-hidden rounded-xl border border-border/80 bg-popover shadow-xs",
          className
        )}
        onKeyDown={(e) => {
          if (state.expanded && e.key === "Escape") {
            e.stopPropagation()
            onDispatch({ type: "collapse" })
          }
        }}
      >
        <button
          type="button"
          aria-expanded={state.expanded}
          aria-controls={panelId}
          onClick={() => onDispatch({ type: "toggle_expand", activities })}
          className="flex min-h-[36px] w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <BotAvatar
              avatar={act.avatar ?? member?.avatar}
              seed={act.botId}
              size="xs"
              preferStatic
              className="size-4.5 rounded-sm"
            />
            <span className="max-w-28 shrink-0 truncate text-xs font-medium text-foreground">
              {act.botName}
            </span>
            <span aria-hidden="true" className="shrink-0 text-muted-foreground/50">
              ·
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">任务清单</span>
            <span aria-hidden="true" className="shrink-0 text-muted-foreground/50">
              ·
            </span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {summary.focusSummary}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            <span className="text-xs tabular-nums text-muted-foreground">
              {summary.doneCount} / {summary.totalCount}
            </span>
            {state.expanded ? (
              <ChevronUpIcon className="size-3.5 text-muted-foreground" />
            ) : (
              <ChevronDownIcon className="size-3.5 text-muted-foreground" />
            )}
          </span>
        </button>

        <Progress
          value={summary.percent}
          size="sm"
          variant={summary.allDone ? "success" : "info"}
          className="gap-0 [&_[data-slot=progress-track]]:h-[2.5px] [&_[data-slot=progress-track]]:rounded-none"
        />

        <div id={panelId} className="rc-bg-collapse" data-open={state.expanded ? "true" : "false"}>
          <div className="rc-bg-collapse-inner">
            <PlanStepsList
              plan={plan}
              mode="live"
              className="border-t border-border/50 px-3 py-2.5"
            />
          </div>
        </div>
      </div>
    )
  }

  // 形态 B：≥2 位活跃成员同时拥有 Plan（横向胶囊条 + 单焦点展开）
  const focusedActivity =
    planActivities.find((a) => a.botId === state.focusedBotId) ?? planActivities[0]!
  const focusedMember = memberById.get(focusedActivity.botId)
  const focusedPlan = focusedActivity.plan!
  const focusedSummary = summarizePlanSnapshot(focusedPlan)

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-border/80 bg-popover shadow-xs",
        className
      )}
      onKeyDown={(e) => {
        if (state.expanded && e.key === "Escape") {
          e.stopPropagation()
          onDispatch({ type: "collapse" })
        }
      }}
    >
      <div className="flex h-[40px] items-center gap-2 px-3">
        <ListChecksIcon className="size-3.5 shrink-0 text-muted-foreground" />

        <div className="relative min-w-0 flex-1">
          <div
            role="tablist"
            aria-label="成员任务清单"
            className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pr-5"
          >
            {planActivities.map((act, idx) => {
              const m = memberById.get(act.botId)
              const s = summarizePlanSnapshot(act.plan)
              const isFocused = act.botId === focusedActivity.botId
              const isPulsing = Boolean(pulsingBotIds[act.botId])
              return (
                <button
                  key={act.botId}
                  ref={(el) => {
                    tabRefs.current[act.botId] = el
                  }}
                  type="button"
                  role="tab"
                  aria-selected={isFocused}
                  aria-controls={panelId}
                  tabIndex={isFocused ? 0 : -1}
                  onClick={() =>
                    onDispatch({ type: "select_bot", botId: act.botId, activities })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                      e.preventDefault()
                      const delta = e.key === "ArrowRight" ? 1 : -1
                      const nextIdx =
                        (idx + delta + planActivities.length) % planActivities.length
                      const target = planActivities[nextIdx]
                      if (target) {
                        tabRefs.current[target.botId]?.focus()
                        if (state.expanded) {
                          onDispatch({
                            type: "select_bot",
                            botId: target.botId,
                            activities,
                          })
                        }
                      }
                    }
                  }}
                  className={cn(
                    "inline-flex max-w-[144px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition-colors duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none",
                    isFocused
                      ? "border-primary/40 bg-primary/10 font-medium text-foreground"
                      : isPulsing
                        ? "border-primary/30 bg-primary/15 text-foreground"
                        : "border-border/60 bg-muted/40 text-muted-foreground hover:bg-muted/75 hover:text-foreground"
                  )}
                >
                  <BotAvatar
                    avatar={act.avatar ?? m?.avatar}
                    seed={act.botId}
                    size="xs"
                    preferStatic
                    className="size-4 rounded-sm"
                  />
                  <span className="max-w-[96px] truncate">{act.botName}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {s.doneCount}/{s.totalCount}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      s.allDone
                        ? "bg-success"
                        : "animate-pulse bg-primary motion-reduce:animate-none"
                    )}
                  />
                </button>
              )
            })}
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-popover to-transparent"
          />
        </div>

        <button
          type="button"
          aria-expanded={state.expanded}
          aria-controls={panelId}
          aria-label={state.expanded ? "收起任务清单" : "展开任务清单"}
          onClick={() => onDispatch({ type: "toggle_expand", activities })}
          className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {state.expanded ? (
            <ChevronUpIcon className="size-3.5" />
          ) : (
            <ChevronDownIcon className="size-3.5" />
          )}
        </button>
      </div>

      <div id={panelId} className="rc-bg-collapse" data-open={state.expanded ? "true" : "false"}>
        <div className="rc-bg-collapse-inner">
          <div className="border-t border-border/50 px-3 pt-2 pb-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <BotAvatar
                  avatar={focusedActivity.avatar ?? focusedMember?.avatar}
                  seed={focusedActivity.botId}
                  size="xs"
                  preferStatic
                  className="size-4 rounded-sm"
                />
                <span className="truncate text-xs font-medium text-foreground">
                  {focusedActivity.botName}
                </span>
              </div>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {focusedSummary.doneCount} / {focusedSummary.totalCount}
              </span>
            </div>

            <Progress
              value={focusedSummary.percent}
              size="sm"
              variant={focusedSummary.allDone ? "success" : "info"}
              className="mb-2"
            />

            <PlanStepsList plan={focusedPlan} mode="live" />
          </div>
        </div>
      </div>
    </div>
  )
}
