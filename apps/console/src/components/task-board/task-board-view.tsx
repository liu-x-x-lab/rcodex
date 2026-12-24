import * as React from "react"
import {
  AlertCircleIcon,
  ChevronDownIcon,
  KanbanIcon,
  RefreshCwIcon,
  WorkflowIcon,
} from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { type TaskBoardRange } from "@/lib/gateway-api"
import {
  readTaskBoardRange,
  readTaskBoardViewMode,
  splitBoardColumns,
  writeTaskBoardRange,
  writeTaskBoardViewMode,
  type TaskBoardViewMode,
} from "@/lib/task-board-model"
import { cn } from "@/lib/utils"
import { TaskBoardMiniCard } from "./task-board-cards"
import { TaskBoardFlowView } from "./task-board-flow"
import {
  IgnoredTasksPopover,
  TaskBoardDetailPopover,
  type TaskBoardPopoverTarget,
} from "./task-board-popover"
import { useTaskBoardData } from "./use-task-board-data"

type MobileColKey = "attention" | "running" | "done"

const MAX_INLINE_GROUPS = 3

/** 工作区主入口：shadcn base-nova 三列任务看板 + 需求维度横向流向图。 */
export function TaskBoardView({
  active = true,
  initialGroupId,
  onConsumeInitialGroupId,
  onJumpToGroupMessage,
  onBadgeSync,
}: {
  active?: boolean
  initialGroupId?: string | null
  onConsumeInitialGroupId?: () => void
  onJumpToGroupMessage: (groupId: string, seq: number) => void
  onBadgeSync?: () => void
}) {
  const [selectedGroupId, setSelectedGroupId] = React.useState<string>(initialGroupId ?? "")
  const [range, setRange] = React.useState<TaskBoardRange>(() => initialGroupId === "" ? "open" : readTaskBoardRange())
  const [viewMode, setViewMode] = React.useState<TaskBoardViewMode>(() =>
    readTaskBoardViewMode()
  )
  const [limitPerColumn, setLimitPerColumn] = React.useState(20)
  const [selectedCol, setMobileCol] = React.useState<MobileColKey | null>(null)
  const [moreGroupsOpen, setMoreGroupsOpen] = React.useState(false)
  const [drillTarget, setDrillTarget] = React.useState<TaskBoardPopoverTarget | null>(null)

  React.useEffect(() => {
    if (initialGroupId === undefined || initialGroupId === null) return
    setSelectedGroupId(initialGroupId)
    if (initialGroupId === "") {
      setRange("open")
      setLimitPerColumn(20)
      setDrillTarget(null)
      setMoreGroupsOpen(false)
      setMobileCol(null)
    }
    onConsumeInitialGroupId?.()
  }, [initialGroupId, onConsumeInitialGroupId])

  const {
    data,
    loading,
    errorText,
    busyTaskId,
    refresh,
    mutateTask,
    mergeTasks,
    unmerge,
  } = useTaskBoardData({
    active,
    groupId: selectedGroupId || undefined,
    range,
    includeIgnored: range !== "open",
    limitPerColumn,
    onBadgeSync,
  })

  const tasks = React.useMemo(() => data?.tasks ?? [], [data?.tasks])
  const columns = React.useMemo(() => splitBoardColumns(tasks), [tasks])
  const mobileCol = selectedCol ?? (columns.attention.length === 0 && columns.running.length > 0 ? "running" : "attention")
  const groups = data?.groups ?? []
  const inlineGroups = groups.slice(0, MAX_INLINE_GROUPS)
  const overflowGroups = groups.slice(MAX_INLINE_GROUPS)
  const activeOverflowGroup = overflowGroups.find((g) => g.groupId === selectedGroupId)

  const summary = data?.summary ?? {
    todayTotal: 0,
    todayDone: 0,
    attentionCount: 0,
    runningCount: 0,
    doneCount: 0,
    ignoredCount: 0,
  }
  const progressRatio =
    summary.todayTotal > 0
      ? Math.min(100, Math.round((summary.todayDone / summary.todayTotal) * 100))
      : 0

  const handleRangeChange = (next: TaskBoardRange) => {
    setRange(next)
    setLimitPerColumn(20)
    writeTaskBoardRange(next)
  }

  const handleViewModeChange = (next: TaskBoardViewMode) => {
    setViewMode(next)
    setDrillTarget(null)
    writeTaskBoardViewMode(next)
  }

  const selectedTaskId =
    drillTarget?.kind === "task" ? drillTarget.task.id : undefined

  const renderColumn = (
    key: MobileColKey,
    title: string,
    dotClass: string,
    items: typeof columns.attention,
    highlightCount: boolean,
    hasMore: boolean
  ) => (
    <section
      key={key}
      className={cn(
        "flex min-h-[320px] min-w-0 flex-col gap-2.5 rounded-xl border border-border/60 bg-muted/30 p-3",
        mobileCol !== key && "hidden md:flex"
      )}
    >
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2">
          <span className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        </div>
        <Badge
          variant={highlightCount && items.length > 0 ? "outline" : "secondary"}
          className={cn(
            "h-5 min-w-5 justify-center px-1.5 text-[11px] font-semibold tabular-nums",
            highlightCount &&
              items.length > 0 &&
              "border-warning-border/80 bg-warning-soft/50 text-warning-foreground"
          )}
        >
          {items.length}
        </Badge>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-10 text-xs text-muted-foreground">
          暂无记录
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {items.map((task) => (
            <TaskBoardMiniCard
              key={task.id}
              task={task}
              selected={selectedTaskId === task.id}
              busy={busyTaskId === task.id}
              onSelect={(anchorEl, item) =>
                setDrillTarget({ kind: "task", anchorEl, task: item })
              }
              onQuickMarkDone={(item) => void mutateTask(item, "mark_done")}
              onJumpToMessage={onJumpToGroupMessage}
            />
          ))}
          {hasMore && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setLimitPerColumn((prev) => prev + 20)}
              className="mt-1 w-full text-xs text-muted-foreground"
            >
              加载更多
            </Button>
          )}
        </div>
      )}
    </section>
  )

  const hasNonIgnoredTasks =
    columns.attention.length > 0 ||
    columns.running.length > 0 ||
    columns.done.length > 0

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background">
      {/* 顶部单行收口栏（无副标题、零噪音） */}
      <header className="flex min-h-[52px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-2 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">
            任务看板
          </h1>
          <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
            {summary.todayTotal > 0 ? (
              <>
                <span>
                  今日 {summary.todayDone}/{summary.todayTotal} 完成
                </span>
                <span className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-muted sm:inline-block">
                  <span
                    className="block h-full rounded-full bg-success transition-all duration-200"
                    style={{ width: `${progressRatio}%` }}
                  />
                </span>
              </>
            ) : (
              <span>今日暂无任务</span>
            )}
          </div>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
          {/* 协作群轻量快筛 Tab（超过 3 个自动折进更多群浮窗） */}
          {(groups.length > 0 || selectedGroupId) && (
            <div role="group" aria-label="协作群" className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-muted/50 p-1">
              <span className="shrink-0 px-1 text-xs text-muted-foreground">协作群</span>
              <button
                type="button"
                aria-pressed={!selectedGroupId}
                onClick={() => setSelectedGroupId("")}
                className={cn(
                  "h-7 shrink-0 rounded-md px-2 text-xs transition-colors",
                  !selectedGroupId
                    ? "bg-secondary font-medium text-foreground"
                    : "bg-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                )}
              >
                全部群
              </button>
              {inlineGroups.map((g) => {
                const selected = selectedGroupId === g.groupId
                return (
                  <button
                    key={g.groupId}
                    aria-pressed={selected}
                    type="button"
                    onClick={() =>
                      setSelectedGroupId((prev) => (prev === g.groupId ? "" : g.groupId))
                    }
                    className={cn(
                      "inline-flex h-7 max-w-[136px] shrink-0 items-center gap-1.5 rounded-md px-2 text-xs transition-colors",
                      selected
                        ? "bg-secondary font-medium text-foreground"
                        : "bg-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    )}
                  >
                    <span data-i18n-ignore="true" className="truncate">
                      {g.name}
                    </span>
                    {g.attentionCount > 0 && !selected && (
                      <span className="size-1.5 shrink-0 rounded-full bg-warning" />
                    )}
                  </button>
                )
              })}
              {overflowGroups.length > 0 && (
                <Popover open={moreGroupsOpen} modal={false} onOpenChange={setMoreGroupsOpen}>
                  <PopoverTrigger
                    render={
                      <button
                        type="button"
                        className={cn(
                          "inline-flex h-7 max-w-36 shrink-0 items-center gap-1 rounded-md px-2 text-xs transition-colors",
                          activeOverflowGroup
                            ? "bg-secondary font-medium text-foreground"
                            : "bg-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                        )}
                      />
                    }
                  >
                    <span className="truncate" data-i18n-ignore={activeOverflowGroup ? "true" : undefined}>
                      {activeOverflowGroup ? activeOverflowGroup.name : "更多群"}
                    </span>
                    <ChevronDownIcon className="size-3.5" />
                  </PopoverTrigger>
                  <PopoverContent
                    align="end"
                    sideOffset={6}
                    showBackdrop={false}
                    className="w-56 gap-1 rounded-xl p-1.5 shadow-md"
                  >
                    {overflowGroups.map((g) => (
                      <button
                        key={g.groupId}
                        type="button"
                        onClick={() => {
                          setSelectedGroupId(g.groupId)
                          setMoreGroupsOpen(false)
                        }}
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted",
                          selectedGroupId === g.groupId && "bg-secondary font-medium"
                        )}
                      >
                        <span data-i18n-ignore="true" className="truncate">
                          {g.name}
                        </span>
                        {g.attentionCount > 0 && (
                          <Badge
                            variant="outline"
                            className="h-4 border-warning-border/80 bg-warning-soft/50 px-1.5 text-[10px] text-warning-foreground tabular-nums"
                          >
                            {g.attentionCount}
                          </Badge>
                        )}
                      </button>
                    ))}
                  </PopoverContent>
                </Popover>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted/50 p-1">
            <span className="px-1 text-xs text-muted-foreground">状态与时间</span>
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              aria-label="状态与时间"
              value={[range]}
              onValueChange={(vals) => {
                const next = vals[0] as TaskBoardRange | undefined
                if (next === "today" || next === "7d" || next === "open") {
                  handleRangeChange(next)
                }
              }}
            >
              <ToggleGroupItem value="today" className="h-7 px-2 text-xs">
                今日
              </ToggleGroupItem>
              <ToggleGroupItem value="7d" className="h-7 px-2 text-xs">
                近 7 天
              </ToggleGroupItem>
              <ToggleGroupItem value="open" className="h-7 px-2 text-xs">
                未闭环
              </ToggleGroupItem>
            </ToggleGroup>

          </div>

          {/* 看板 / 流向双视图切换 */}
          <ToggleGroup
            variant="outline"
            size="sm"
            spacing={0}
            aria-label="视图切换"
            value={[viewMode]}
            onValueChange={(vals) => {
              const next = vals[0] as TaskBoardViewMode | undefined
              if (next === "board" || next === "flow") {
                handleViewModeChange(next)
              }
            }}
          >
            <ToggleGroupItem value="board" className="h-7 gap-1 px-2 text-xs">
              <KanbanIcon className="size-3.5" />
              <span>看板</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="flow" className="h-7 gap-1 px-2 text-xs">
              <WorkflowIcon className="size-3.5" />
              <span>流向</span>
            </ToggleGroupItem>
          </ToggleGroup>

          <IgnoredTasksPopover
            tasks={columns.ignored}
            onRestore={(task) => mutateTask(task, "restore")}
            onJumpToMessage={onJumpToGroupMessage}
          />
        </div>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 p-4 md:p-6">
          {errorText && (
            <Alert variant="destructive" role="alert" className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertCircleIcon className="size-4 shrink-0" />
                <AlertDescription>数据同步失败</AlertDescription>
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void refresh(false)}
              >
                <RefreshCwIcon data-icon="inline-start" className="size-3" />
                重试
              </Button>
            </Alert>
          )}

          {loading && !data ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {[0, 1, 2].map((colIdx) => (
                <div
                  key={colIdx}
                  className="flex flex-col gap-2.5 rounded-xl border border-border/60 bg-muted/30 p-3"
                >
                  <Skeleton className="h-5 w-24" />
                  <Skeleton className="h-20 w-full rounded-xl" />
                  <Skeleton className="h-20 w-full rounded-xl" />
                </div>
              ))}
            </div>
          ) : !hasNonIgnoredTasks ? (
            <Empty className="my-10 border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <KanbanIcon />
                </EmptyMedia>
                <EmptyTitle>今日暂无协作任务</EmptyTitle>
              </EmptyHeader>
              {range === "today" && (
                <EmptyContent>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleRangeChange("7d")}
                  >
                    查看近 7 天
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          ) : viewMode === "flow" ? (
            <TaskBoardFlowView
              tasks={tasks}
              mergeGroups={data?.mergeGroups ?? []}
              activeMembers={data?.activeMembers ?? []}
              hideGroupBadge={Boolean(selectedGroupId)}
              onSelectTarget={(nextTarget) => setDrillTarget(nextTarget)}
            />
          ) : (
            <>
              {/* 375px 窄屏列切签 */}
              <div className="flex items-center gap-1.5 md:hidden">
                {(
                  [
                    { key: "attention", label: "待关注", count: columns.attention.length },
                    { key: "running", label: "进行中", count: columns.running.length },
                    { key: "done", label: "已完成", count: columns.done.length },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setMobileCol(tab.key)}
                    className={cn(
                      "inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border py-1.5 text-xs font-medium transition-colors",
                      mobileCol === tab.key
                        ? "border-border bg-secondary text-foreground"
                        : "border-border/70 bg-transparent text-muted-foreground hover:bg-muted/60"
                    )}
                  >
                    <span>{tab.label}</span>
                    <span className="tabular-nums opacity-85">{tab.count}</span>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {renderColumn(
                  "attention",
                  "待关注",
                  "bg-warning-foreground",
                  columns.attention,
                  true,
                  Boolean(data?.hasMoreByColumn?.attention)
                )}
                {renderColumn(
                  "running",
                  "进行中",
                  "bg-info",
                  columns.running,
                  false,
                  Boolean(data?.hasMoreByColumn?.running)
                )}
                {renderColumn(
                  "done",
                  "已完成",
                  "bg-success",
                  columns.done,
                  false,
                  Boolean(data?.hasMoreByColumn?.done)
                )}
              </div>
            </>
          )}
        </div>
      </ScrollArea>

      <TaskBoardDetailPopover
        target={drillTarget}
        allTasks={tasks}
        hideGroupBadge={Boolean(selectedGroupId)}
        busyTaskId={busyTaskId}
        onOpenChange={(open) => {
          if (!open) setDrillTarget(null)
        }}
        onMutateTask={mutateTask}
        onMergeTasks={mergeTasks}
        onUnmerge={unmerge}
        onJumpToMessage={onJumpToGroupMessage}
      />
    </div>
  )
}
