import * as React from "react"
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  GitMergeIcon,
  WorkflowIcon,
} from "lucide-react"

import { BotAvatar } from "@/components/bot-avatar"
import { Spinner } from "@/components/ui/spinner"
import {
  type BoardTaskColumnStatus,
  type BoardTaskStep,
  type BotGroupBoardMergeGroup,
  type BotGroupBoardTask,
  type TaskBoardActiveMember,
} from "@/lib/gateway-api"
import {
  buildTaskBoardLaneUnits,
  formatShortBotLabel,
  formatTaskBoardRelativeTime,
  formatTaskBoardStepDuration,
  getAttentionReasonLabel,
  getTaskLastExecutedAt,
  packBoardTaskSteps,
  shouldShedFlowGpuLoad,
  splitFlowVisibilityLanes,
  type FlowTaskLaneUnit,
  type FlowTrackColumnItem,
  type MergedFlowLaneUnit,
} from "@/lib/task-board-model"
import { cn } from "@/lib/utils"
import type { TaskBoardPopoverTarget } from "./task-board-popover"

interface SvgEdgeSegment {
  key: string
  d: string
  tone: "done" | "running" | "waiting" | "error" | "merge" | "pending"
}

function getEdgeStrokeColor(tone: SvgEdgeSegment["tone"]): string {
  switch (tone) {
    case "done":
      return "var(--border)"
    case "running":
      return "var(--info)"
    case "waiting":
      return "var(--warning)"
    case "error":
      return "var(--destructive)"
    case "merge":
      return "var(--muted-foreground)"
    default:
      return "var(--border)"
  }
}

function stepStateToTone(state: BoardTaskStep["state"]): SvgEdgeSegment["tone"] {
  switch (state) {
    case "done":
      return "done"
    case "running":
      return "running"
    case "waiting":
    case "unclaimed":
      return "waiting"
    case "error":
      return "error"
    default:
      return "pending"
  }
}

function laneTerminalMeta(
  status: BoardTaskColumnStatus,
  reason?: BotGroupBoardTask["attentionReason"]
): {
  label: string
  dotClass: string
  textClass?: string
} {
  if (status === "attention") {
    const isErr = reason === "error_interrupted"
    return {
      label: getAttentionReasonLabel(reason),
      dotClass: isErr ? "bg-destructive" : "bg-warning",
      textClass: isErr ? "text-destructive-foreground" : undefined,
    }
  }
  if (status === "running") {
    return {
      label: "进行中",
      dotClass: "bg-info",
    }
  }
  return {
    label: "已完成",
    dotClass: "bg-success",
  }
}

function StepPillButton({
  task,
  step,
  focusedBotId,
  lowPowerFlow,
  nodeKey,
  onSelectStep,
}: {
  task: BotGroupBoardTask
  step: BoardTaskStep
  focusedBotId: string | null
  lowPowerFlow: boolean
  nodeKey: string
  onSelectStep: (anchorEl: HTMLElement, task: BotGroupBoardTask, step: BoardTaskStep) => void
}) {
  const isMemberMatch = Boolean(focusedBotId && step.botId === focusedBotId)
  const duration = formatTaskBoardStepDuration(step.durationMs)
  const rawName = step.name || step.roleLabel
  const shortName = formatShortBotLabel(rawName)
  const stateTone =
    step.state === "running"
      ? "border-info-border/80 bg-info-soft/45 text-foreground hover:bg-info-soft/65"
      : step.state === "error"
        ? "border-destructive-border/70 bg-destructive-soft/40 text-destructive-foreground"
        : step.state === "waiting" || step.state === "unclaimed"
          ? "border-border bg-background text-foreground hover:bg-muted/60"
          : "border-border/80 bg-background text-foreground hover:bg-muted/60"

  return (
    <button
      type="button"
      data-flow-node={nodeKey}
      title={rawName}
      onClick={(e) => onSelectStep(e.currentTarget, task, step)}
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 pl-1.5 text-xs transition-colors",
        stateTone,
        isMemberMatch && "ring-1 ring-foreground/40 border-foreground/45 bg-accent/60"
      )}
    >
      {step.botId ? (
        <BotAvatar
          avatar={step.avatar}
          seed={step.botId || rawName}
          size="xs"
          preferStatic
          className="size-4"
        />
      ) : (
        <span className="size-1.5 rounded-full bg-warning" />
      )}
      <span data-i18n-ignore="true" className="max-w-[88px] truncate font-medium">
        {shortName}
      </span>
      {step.state === "running" ? (
        <Spinner className={cn("size-3 text-info", lowPowerFlow && "animate-none")} />
      ) : step.state === "done" ? (
        <CheckCircle2Icon className="size-3 text-success" />
      ) : step.state === "error" ? (
        <AlertCircleIcon className="size-3 text-destructive" />
      ) : step.state === "waiting" || step.state === "unclaimed" ? (
        <AlertCircleIcon className="size-3 text-warning-foreground" />
      ) : null}
      {duration && (
        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{duration}</span>
      )}
    </button>
  )
}

function StepColumnsStrip({
  task,
  columns,
  trackPrefix,
  focusedBotId,
  lowPowerFlow,
  onExpandChain,
  onSelectStep,
}: {
  task: BotGroupBoardTask
  columns: readonly FlowTrackColumnItem[]
  trackPrefix: string
  focusedBotId: string | null
  lowPowerFlow: boolean
  onExpandChain: (trackId: string) => void
  onSelectStep: (anchorEl: HTMLElement, task: BotGroupBoardTask, step: BoardTaskStep) => void
}) {
  if (columns.length === 0) return null

  return (
    <div className="relative z-10 flex items-center gap-5 md:gap-7">
      {columns.map((item) => {
        if (item.kind === "collapsed") {
          return (
            <button
              key={item.id}
              type="button"
              data-flow-node={`${trackPrefix}:collapsed`}
              onClick={() => onExpandChain(trackPrefix)}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-dashed border-border bg-muted/60 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground tabular-nums"
            >
              <span>+{item.steps.length}步</span>
            </button>
          )
        }
        return (
          <div key={item.col} className="flex flex-col items-center gap-1.5">
            {item.visibleSteps.map((step) => (
              <StepPillButton
                key={step.id}
                task={task}
                step={step}
                focusedBotId={focusedBotId}
                lowPowerFlow={lowPowerFlow}
                nodeKey={`${trackPrefix}:step:${step.id}`}
                onSelectStep={onSelectStep}
              />
            ))}
            {item.overflowSteps.length > 0 && (
              <button
                type="button"
                data-flow-node={`${trackPrefix}:overflow:${item.col}`}
                onClick={(e) => onSelectStep(e.currentTarget, task, item.overflowSteps[0]!)}
                className="inline-flex h-6 items-center rounded-md border border-dashed border-border bg-muted/50 px-2 text-[11px] text-muted-foreground hover:text-foreground tabular-nums"
              >
                +{item.overflowSteps.length}并行
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

function FlowLaneRow({
  lane,
  hideGroupBadge,
  focusedBotId,
  lowPowerFlow,
  expandedTrackIds,
  onToggleExpandTrack,
  onSelectTarget,
}: {
  lane: FlowTaskLaneUnit
  hideGroupBadge: boolean
  focusedBotId: string | null
  lowPowerFlow: boolean
  expandedTrackIds: ReadonlySet<string>
  onToggleExpandTrack: (trackId: string) => void
  onSelectTarget: (target: TaskBoardPopoverTarget) => void
}) {
  const innerRef = React.useRef<HTMLDivElement | null>(null)
  const [svgEdges, setSvgEdges] = React.useState<SvgEdgeSegment[]>([])

  const isDimmed = Boolean(
    focusedBotId && !lane.participantBotIds.includes(focusedBotId)
  )
  const isHighlighted = Boolean(
    focusedBotId && lane.participantBotIds.includes(focusedBotId)
  )
  const meta = laneTerminalMeta(lane.effectiveStatus, lane.attentionReason)

  const measureEdges = React.useCallback(() => {
    const root = innerRef.current
    if (!root || root.offsetWidth === 0 || window.innerWidth < 768) {
      setSvgEdges([])
      return
    }
    const rootRect = root.getBoundingClientRect()
    const getAnchorBox = (key: string) => {
      const el = root.querySelector<HTMLElement>(`[data-flow-node="${key}"]`)
      if (!el) return null
      const rect = el.getBoundingClientRect()
      return {
        left: rect.left - rootRect.left,
        right: rect.right - rootRect.left,
        cy: rect.top - rootRect.top + rect.height / 2,
      }
    }

    const segments: SvgEdgeSegment[] = []
    const connect = (
      fromKey: string,
      toKey: string,
      tone: SvgEdgeSegment["tone"],
      key: string
    ) => {
      const a = getAnchorBox(fromKey)
      const b = getAnchorBox(toKey)
      if (!a || !b) return
      const x1 = a.right
      const y1 = a.cy
      const x2 = b.left
      const y2 = b.cy
      const dx = Math.max(14, Math.min(36, Math.abs(x2 - x1) * 0.45))
      segments.push({
        key,
        d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
        tone,
      })
    }

    const connectColumns = (
      startKey: string,
      cols: FlowTrackColumnItem[],
      trackPrefix: string,
      endKey: string,
      fallbackTone: SvgEdgeSegment["tone"]
    ) => {
      if (cols.length === 0) {
        connect(startKey, endKey, fallbackTone, `${trackPrefix}:direct`)
        return
      }
      let prevKeys = [startKey]
      for (const col of cols) {
        const curKeys =
          col.kind === "collapsed"
            ? [`${trackPrefix}:collapsed`]
            : col.visibleSteps.map((s) => `${trackPrefix}:step:${s.id}`)
        const colTone =
          col.kind === "collapsed"
            ? "done"
            : stepStateToTone(col.visibleSteps[0]?.state ?? "done")
        if (prevKeys.length === 1) {
          for (const ck of curKeys) {
            connect(prevKeys[0]!, ck, colTone, `${prevKeys[0]}->${ck}`)
          }
        } else if (curKeys.length === 1) {
          for (const pk of prevKeys) {
            connect(pk, curKeys[0]!, colTone, `${pk}->${curKeys[0]}`)
          }
        } else {
          curKeys.forEach((ck, idx) => {
            const pk = prevKeys[Math.min(idx, prevKeys.length - 1)]!
            connect(pk, ck, colTone, `${pk}->${ck}`)
          })
        }
        prevKeys = curKeys
      }
      for (const pk of prevKeys) {
        connect(pk, endKey, fallbackTone, `${pk}->${endKey}`)
      }
    }

    const terminalTone: SvgEdgeSegment["tone"] =
      lane.effectiveStatus === "done"
        ? "done"
        : lane.effectiveStatus === "running"
          ? "running"
          : lane.attentionReason === "error_interrupted"
            ? "error"
            : "waiting"

    if (lane.kind === "single") {
      const cols = packBoardTaskSteps(lane.task.steps, {
        expanded: expandedTrackIds.has(lane.id),
      })
      connectColumns(`origin:${lane.task.id}`, cols, lane.id, `terminal:${lane.id}`, terminalTone)
    } else {
      const mergeKey = `merge:${lane.mergeGroup.id}`
      lane.branches.forEach((branch) => {
        const trackId = `${lane.id}:branch:${branch.task.id}`
        const cols = packBoardTaskSteps(branch.preSteps, {
          expanded: expandedTrackIds.has(trackId),
        })
        connectColumns(`origin:${branch.task.id}`, cols, trackId, mergeKey, "merge")
      })
      const postTrackId = `${lane.id}:post`
      const postCols = packBoardTaskSteps(lane.postSteps, {
        expanded: expandedTrackIds.has(postTrackId),
      })
      connectColumns(mergeKey, postCols, postTrackId, `terminal:${lane.id}`, terminalTone)
    }

    setSvgEdges(segments)
  }, [lane, expandedTrackIds])

  React.useLayoutEffect(() => {
    measureEdges()
    const el = innerRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => measureEdges())
    observer.observe(el)
    return () => observer.disconnect()
  }, [measureEdges])

  const renderOriginCard = (task: BotGroupBoardTask, isPrimary = true) => (
    <button
      key={task.id}
      type="button"
      data-flow-node={`origin:${task.id}`}
      onClick={(e) =>
        onSelectTarget({ kind: "task", anchorEl: e.currentTarget, task })
      }
      className={cn(
        "relative z-10 flex w-full shrink-0 flex-col gap-1 rounded-lg border border-border/80 bg-background px-2.5 py-2 text-left transition-colors hover:border-foreground/30 md:w-[216px]",
        !isPrimary && "border-dashed bg-background/85"
      )}
    >
      <span data-i18n-ignore="true" className="truncate text-xs font-semibold text-foreground">
        {task.title}
      </span>
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        {!hideGroupBadge ? (
          <span data-i18n-ignore="true" className="truncate">
            {task.groupName}
          </span>
        ) : (
          <span className="truncate">#{task.rootSeq}</span>
        )}
        <span className="shrink-0 tabular-nums">
          {formatTaskBoardRelativeTime(getTaskLastExecutedAt(task))}
        </span>
      </div>
    </button>
  )

  return (
    <div
      className={cn(
        "relative overflow-x-auto rounded-lg border border-border/70 bg-card/85 px-3.5 py-2.5 transition-colors duration-150 hover:border-border",
        isDimmed && "opacity-30",
        isHighlighted && "border-foreground/30 bg-card shadow-2xs"
      )}
    >
      <div
        ref={innerRef}
        className="relative flex flex-col items-stretch justify-start gap-3 md:flex-row md:items-center md:gap-6"
      >
        {/* 桌面端 SVG 贝塞尔过程连线层 */}
        {svgEdges.length > 0 && (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0 hidden h-full w-full overflow-visible md:block"
          >
            {svgEdges.map((edge) => {
              const dashed = edge.tone === "waiting" || edge.tone === "error"
              return (
                <path
                  key={edge.key}
                  d={edge.d}
                  fill="none"
                  stroke={getEdgeStrokeColor(edge.tone)}
                  strokeWidth={edge.tone === "merge" ? 1.5 : 1.25}
                  strokeLinecap="round"
                  strokeDasharray={dashed ? "3 5" : undefined}
                  opacity={dashed ? 0.55 : 0.7}
                />
              )
            })}
          </svg>
        )}

        {lane.kind === "single" ? (
          <>
            {renderOriginCard(lane.task)}
            {lane.task.steps.length > 0 && (
              <div className="min-w-0 shrink-0 overflow-x-auto py-0.5">
                <StepColumnsStrip
                  task={lane.task}
                  columns={packBoardTaskSteps(lane.task.steps, {
                    expanded: expandedTrackIds.has(lane.id),
                  })}
                  trackPrefix={lane.id}
                  focusedBotId={focusedBotId}
                  lowPowerFlow={lowPowerFlow}
                  onExpandChain={onToggleExpandTrack}
                  onSelectStep={(anchorEl, task, step) =>
                    onSelectTarget({ kind: "step", anchorEl, task, step })
                  }
                />
              </div>
            )}
          </>
        ) : (
          <MergedLaneInner
            lane={lane}
            renderOriginCard={renderOriginCard}
            focusedBotId={focusedBotId}
            lowPowerFlow={lowPowerFlow}
            expandedTrackIds={expandedTrackIds}
            onToggleExpandTrack={onToggleExpandTrack}
            onSelectTarget={onSelectTarget}
          />
        )}

        <div className="relative z-10 flex shrink-0 items-center">
          <button
            type="button"
            data-flow-node={`terminal:${lane.id}`}
            onClick={(e) => {
              const targetTask = lane.kind === "single" ? lane.task : lane.primaryTask
              onSelectTarget({ kind: "task", anchorEl: e.currentTarget, task: targetTask })
            }}
            className="inline-flex h-6 items-center gap-1.5 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-muted/60"
          >
            <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", meta.dotClass)} />
            <span className={meta.textClass}>{meta.label}</span>
          </button>
        </div>
      </div>
    </div>
  )
}

function MergedLaneInner({
  lane,
  renderOriginCard,
  focusedBotId,
  lowPowerFlow,
  expandedTrackIds,
  onToggleExpandTrack,
  onSelectTarget,
}: {
  lane: MergedFlowLaneUnit
  renderOriginCard: (task: BotGroupBoardTask, isPrimary?: boolean) => React.ReactNode
  focusedBotId: string | null
  lowPowerFlow: boolean
  expandedTrackIds: ReadonlySet<string>
  onToggleExpandTrack: (trackId: string) => void
  onSelectTarget: (target: TaskBoardPopoverTarget) => void
}) {
  const postTrackId = `${lane.id}:post`
  const postCols = packBoardTaskSteps(lane.postSteps, {
    expanded: expandedTrackIds.has(postTrackId),
  })

  return (
    <div className="relative z-10 flex min-w-0 shrink-0 flex-col items-stretch gap-3 md:flex-row md:items-center md:gap-6">
      <div className="flex flex-col gap-2">
        {lane.branches.map((branch) => {
          const trackId = `${lane.id}:branch:${branch.task.id}`
          const preCols = packBoardTaskSteps(branch.preSteps, {
            expanded: expandedTrackIds.has(trackId),
          })
          return (
            <div
              key={branch.task.id}
              className="flex flex-col gap-2 md:flex-row md:items-center md:gap-5"
            >
              {renderOriginCard(branch.task, branch.isPrimary)}
              {preCols.length > 0 && (
                <div className="shrink-0 overflow-x-auto py-0.5">
                  <StepColumnsStrip
                    task={branch.task}
                    columns={preCols}
                    trackPrefix={trackId}
                    focusedBotId={focusedBotId}
                    lowPowerFlow={lowPowerFlow}
                    onExpandChain={onToggleExpandTrack}
                    onSelectStep={(anchorEl, task, step) =>
                      onSelectTarget({ kind: "step", anchorEl, task, step })
                    }
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>

      <button
        type="button"
        data-flow-node={`merge:${lane.mergeGroup.id}`}
        onClick={(e) =>
          onSelectTarget({
            kind: "merge",
            anchorEl: e.currentTarget,
            mergeGroup: lane.mergeGroup,
            allTasks: lane.allTasks,
          })
        }
        className="inline-flex h-7 w-fit shrink-0 items-center gap-1.5 rounded-md border border-border bg-secondary/80 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
      >
        <GitMergeIcon className="size-3.5 text-muted-foreground" />
        <span data-i18n-ignore={lane.mergeGroup.label ? "true" : undefined}>
          {lane.mergeGroup.label || "合并推进"}
        </span>
      </button>

      {postCols.length > 0 && (
        <div className="min-w-0 shrink-0 overflow-x-auto py-0.5">
          <StepColumnsStrip
            task={lane.primaryTask}
            columns={postCols}
            trackPrefix={postTrackId}
            focusedBotId={focusedBotId}
            lowPowerFlow={lowPowerFlow}
            onExpandChain={onToggleExpandTrack}
            onSelectStep={(anchorEl, task, step) =>
              onSelectTarget({ kind: "step", anchorEl, task, step })
            }
          />
        </div>
      )}
    </div>
  )
}

/** 需求维度横向过程流向图（纵轴=需求轨道，横轴=接力过程链，支持合并分支与成员反选高亮）。 */
export function TaskBoardFlowView({
  tasks,
  mergeGroups,
  activeMembers,
  hideGroupBadge = false,
  onSelectTarget,
}: {
  tasks: readonly BotGroupBoardTask[]
  mergeGroups: readonly BotGroupBoardMergeGroup[]
  activeMembers: readonly TaskBoardActiveMember[]
  hideGroupBadge?: boolean
  onSelectTarget: (target: TaskBoardPopoverTarget) => void
}) {
  const [focusedBotId, setFocusedBotId] = React.useState<string | null>(null)
  const [showAllLanes, setShowAllLanes] = React.useState(false)
  const [expandedTrackIds, setExpandedTrackIds] = React.useState<Set<string>>(() => new Set())

  const lanes = React.useMemo(
    () => buildTaskBoardLaneUnits(tasks, mergeGroups),
    [tasks, mergeGroups]
  )
  const { visibleLanes, collapsedLanes } = React.useMemo(
    () => splitFlowVisibilityLanes(lanes, { focusedBotId, showAllLanes }),
    [lanes, focusedBotId, showAllLanes]
  )
  const lowPowerFlow = React.useMemo(
    () => shouldShedFlowGpuLoad(visibleLanes),
    [visibleLanes]
  )

  const sortedMembers = React.useMemo(
    () =>
      [...activeMembers].sort((a, b) => {
        if (a.busy !== b.busy) return a.busy ? -1 : 1
        return b.laneCount - a.laneCount || a.name.localeCompare(b.name, "zh-CN")
      }),
    [activeMembers]
  )

  React.useEffect(() => {
    if (!focusedBotId) return
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFocusedBotId(null)
    }
    window.addEventListener("keydown", handleEsc)
    return () => window.removeEventListener("keydown", handleEsc)
  }, [focusedBotId])

  const handleToggleExpandTrack = React.useCallback((trackId: string) => {
    setExpandedTrackIds((prev) => {
      const next = new Set(prev)
      if (next.has(trackId)) next.delete(trackId)
      else next.add(trackId)
      return next
    })
  }, [])

  return (
    <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border/60 bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <WorkflowIcon className="size-3.5 text-muted-foreground" />
          <span>需求流向</span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3.5 rounded bg-border" />
            <span>已交棒</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3.5 rounded bg-info" />
            <span>进行中</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0 w-3.5 border-t border-dashed border-warning/80" />
            <span>待拍板</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <GitMergeIcon className="size-3 text-muted-foreground" />
            <span>合并分支</span>
          </span>
        </div>
      </div>

      {sortedMembers.length > 0 && (
        <div className="relative border-b border-border/50 pb-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pr-6">
            {sortedMembers.map((member) => {
              const active = focusedBotId === member.botId
              const shortName = formatShortBotLabel(member.name)
              return (
                <button
                  key={member.botId}
                  type="button"
                  title={member.name}
                  aria-pressed={active}
                  onClick={() =>
                    setFocusedBotId((prev) => (prev === member.botId ? null : member.botId))
                  }
                  className={cn(
                    "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11.5px] transition-colors",
                    active
                      ? "border-border bg-card font-medium text-foreground shadow-2xs"
                      : "border-transparent bg-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      member.busy
                        ? "bg-success animate-pulse motion-reduce:animate-none"
                        : "bg-muted-foreground/45"
                    )}
                  />
                  <span data-i18n-ignore="true" className="max-w-[92px] truncate">
                    {shortName}
                  </span>
                  <span className="text-[11px] text-muted-foreground/75 tabular-nums">
                    {member.laneCount}
                  </span>
                </button>
              )
            })}
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 right-0 bottom-2 w-6 bg-gradient-to-l from-muted/35 to-transparent"
          />
        </div>
      )}

      <div className="flex flex-col gap-2">
        {visibleLanes.map((lane) => (
          <FlowLaneRow
            key={lane.id}
            lane={lane}
            hideGroupBadge={hideGroupBadge}
            focusedBotId={focusedBotId}
            lowPowerFlow={lowPowerFlow}
            expandedTrackIds={expandedTrackIds}
            onToggleExpandTrack={handleToggleExpandTrack}
            onSelectTarget={onSelectTarget}
          />
        ))}
      </div>

      {collapsedLanes.length > 0 && (
        <button
          type="button"
          onClick={() => setShowAllLanes((prev) => !prev)}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-border/70 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground tabular-nums"
        >
          <span>已折叠 {collapsedLanes.length} 条更早需求</span>
          <ChevronDownIcon className="size-3.5" />
        </button>
      )}
    </div>
  )
}
