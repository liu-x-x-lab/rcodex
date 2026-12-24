import * as React from "react"
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  KanbanIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { type TaskBoardRange } from "@/lib/gateway-api"
import { splitBoardColumns } from "@/lib/task-board-model"
import { TaskBoardMiniCard } from "./task-board-cards"
import {
  TaskBoardDetailPopover,
  type TaskBoardPopoverTarget,
} from "./task-board-popover"
import { useTaskBoardData } from "./use-task-board-data"

/** 协作群顶栏非模态轻抽屉（无全屏暗幕，复用同一任务卡与校准/合并逻辑，支持跳回本群原消息）。 */
export function TaskBoardGroupDrawer({
  open,
  groupId,
  refreshSignal = 0,
  onClose,
  onOpenGlobalBoard,
  onJumpToMessage,
  onBadgeSync,
}: {
  open: boolean
  groupId: string
  refreshSignal?: number
  onClose: () => void
  onOpenGlobalBoard?: (groupId: string) => void
  onJumpToMessage: (seq: number) => void
  onBadgeSync?: () => void
}) {
  const [range, setRange] = React.useState<Exclude<TaskBoardRange, "open">>("today")
  const [collapsedSections, setCollapsedSections] = React.useState<Set<string>>(
    () => new Set()
  )
  const [drillTarget, setDrillTarget] = React.useState<TaskBoardPopoverTarget | null>(null)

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
    active: open && Boolean(groupId),
    groupId,
    range,
    includeIgnored: false,
    limitPerColumn: 30,
    onBadgeSync,
  })

  React.useEffect(() => {
    if (!open || refreshSignal === 0) return
    void refresh(true)
  }, [open, refreshSignal, refresh])

  React.useEffect(() => {
    if (!open) return
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !drillTarget) {
        onClose()
      }
    }
    window.addEventListener("keydown", handleEsc)
    return () => window.removeEventListener("keydown", handleEsc)
  }, [open, drillTarget, onClose])

  if (!open) return null

  const tasks = data?.tasks ?? []
  const columns = splitBoardColumns(tasks)
  const hasAny =
    columns.attention.length > 0 ||
    columns.running.length > 0 ||
    columns.done.length > 0

  const toggleSection = (key: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const sections = [
    {
      key: "attention",
      title: "待关注",
      items: columns.attention,
      dotClass: "bg-warning-foreground",
      highlightCount: true,
    },
    {
      key: "running",
      title: "进行中",
      items: columns.running,
      dotClass: "bg-info",
      highlightCount: false,
    },
    {
      key: "done",
      title: "已完成",
      items: columns.done,
      dotClass: "bg-success",
      highlightCount: false,
    },
  ]

  const handleDrawerJump = (_targetGroupId: string, seq: number) => {
    onJumpToMessage(seq)
    if (window.innerWidth < 1280) {
      onClose()
    }
  }

  return (
    <aside
      aria-label="本群任务看板"
      className="flex h-full w-[min(380px,100vw)] shrink-0 flex-col border-l border-border/70 bg-background max-xl:fixed max-xl:inset-y-0 max-xl:right-0 max-xl:z-40 max-xl:shadow-xl"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <KanbanIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-sm font-semibold text-foreground">任务看板</span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <ToggleGroup
            variant="outline"
            size="sm"
            spacing={0}
            aria-label="时间范围"
            value={[range]}
            onValueChange={(vals) => {
              const next = vals[0]
              if (next === "today" || next === "7d") setRange(next)
            }}
          >
            <ToggleGroupItem value="today" className="h-6 px-2 text-[11px]">
              今日
            </ToggleGroupItem>
            <ToggleGroupItem value="7d" className="h-6 px-2 text-[11px]">
              近 7 天
            </ToggleGroupItem>
          </ToggleGroup>

          {onOpenGlobalBoard && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => onOpenGlobalBoard(groupId)}
              aria-label="全局看板"
              title="打开全局任务看板"
            >
              <ArrowUpRightIcon className="size-3.5" />
            </Button>
          )}

          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            onClick={onClose}
            aria-label="关闭任务看板"
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 p-3">
          {errorText && (
            <Alert variant="destructive" role="alert" className="flex items-center justify-between gap-2">
              <AlertDescription className="text-xs">数据同步失败</AlertDescription>
              <Button type="button" size="xs" variant="outline" onClick={() => void refresh(false)}>
                <RefreshCwIcon data-icon="inline-start" className="size-3" />
                重试
              </Button>
            </Alert>
          )}

          {loading && !data ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-18 w-full rounded-xl" />
              <Skeleton className="h-18 w-full rounded-xl" />
            </div>
          ) : !hasAny ? (
            <Empty className="my-8 border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <KanbanIcon />
                </EmptyMedia>
                <EmptyTitle className="text-sm">今日暂无协作任务</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            sections.map((section) => {
              if (section.items.length === 0) return null
              const collapsed = collapsedSections.has(section.key)
              return (
                <div key={section.key} className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    aria-expanded={!collapsed}
                    onClick={() => toggleSection(section.key)}
                    className="flex items-center justify-between gap-2 rounded-md px-1 py-1 text-left text-xs font-semibold text-foreground hover:bg-muted/50"
                  >
                    <span className="flex items-center gap-1.5">
                      {collapsed ? (
                        <ChevronRightIcon className="size-3.5 text-muted-foreground" />
                      ) : (
                        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
                      )}
                      <span className={`size-1.5 shrink-0 rounded-full ${section.dotClass}`} />
                      <span>{section.title}</span>
                    </span>
                    <Badge
                      variant={section.highlightCount ? "outline" : "secondary"}
                      className={
                        section.highlightCount
                          ? "h-4.5 border-warning-border/80 bg-warning-soft/50 px-1.5 text-[11px] text-warning-foreground tabular-nums"
                          : "h-4.5 px-1.5 text-[11px] tabular-nums"
                      }
                    >
                      {section.items.length}
                    </Badge>
                  </button>
                  {!collapsed && (
                    <div className="flex flex-col gap-2">
                      {section.items.map((task) => (
                        <TaskBoardMiniCard
                          key={task.id}
                          task={task}
                          hideGroupBadge
                          selected={drillTarget?.kind === "task" && drillTarget.task.id === task.id}
                          busy={busyTaskId === task.id}
                          onSelect={(anchorEl, item) =>
                            setDrillTarget({ kind: "task", anchorEl, task: item })
                          }
                          onQuickMarkDone={(item) => void mutateTask(item, "mark_done")}
                          onJumpToMessage={handleDrawerJump}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </ScrollArea>

      <TaskBoardDetailPopover
        target={drillTarget}
        allTasks={tasks}
        hideGroupBadge
        busyTaskId={busyTaskId}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDrillTarget(null)
        }}
        onMutateTask={mutateTask}
        onMergeTasks={mergeTasks}
        onUnmerge={unmerge}
        onJumpToMessage={handleDrawerJump}
      />
    </aside>
  )
}
