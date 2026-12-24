import { CallbackActions } from "@/components/botgroup-callback-dialog"
import * as React from "react"
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  EyeOffIcon,
  GitMergeIcon,
  RotateCcwIcon,
  SplitIcon,
} from "lucide-react"

import { BotAvatar } from "@/components/bot-avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import {
  type BoardTaskStep,
  type BotGroupBoardMergeGroup,
  type BotGroupBoardTask,
  type TaskBoardMutateAction,
} from "@/lib/gateway-api"
import {
  formatShortBotLabel,
  formatTaskBoardRelativeTime,
  formatTaskBoardStepDuration,
  getAttentionReasonLabel,
  getMergeablePrimaryTargets,
  getTaskLastExecutedAt,
} from "@/lib/task-board-model"

export type TaskBoardPopoverTarget =
  | {
      kind: "task"
      anchorEl: HTMLElement | null
      task: BotGroupBoardTask
    }
  | {
      kind: "step"
      anchorEl: HTMLElement | null
      task: BotGroupBoardTask
      step: BoardTaskStep
    }
  | {
      kind: "merge"
      anchorEl: HTMLElement | null
      mergeGroup: BotGroupBoardMergeGroup
      allTasks: BotGroupBoardTask[]
    }

function getStatusBadgeProps(task: BotGroupBoardTask): {
  label: string
  variant: "warning" | "destructive" | "info" | "success" | "secondary"
} {
  if (task.effectiveStatus === "attention") {
    return {
      label: getAttentionReasonLabel(task.attentionReason),
      variant: task.attentionReason === "error_interrupted" ? "destructive" : "warning",
    }
  }
  if (task.effectiveStatus === "running") {
    return { label: "进行中", variant: "info" }
  }
  if (task.effectiveStatus === "done") {
    return { label: "已完成", variant: "success" }
  }
  return { label: "已忽略", variant: "secondary" }
}

function getStepStateLabel(state: BoardTaskStep["state"]): {
  label: string
  variant: "info" | "success" | "warning" | "destructive" | "secondary"
} {
  switch (state) {
    case "running":
      return { label: "执行中", variant: "info" }
    case "done":
      return { label: "已完成", variant: "success" }
    case "waiting":
      return { label: "待拍板", variant: "warning" }
    case "error":
      return { label: "已中断", variant: "destructive" }
    case "unclaimed":
      return { label: "无人认领", variant: "warning" }
    default:
      return { label: "排队中", variant: "secondary" }
  }
}

/** 看板/流向图共用非模态轻钻取浮窗（零暗幕遮罩，支持 1 键校准、合并分支与跨群直达原消息）。 */
export function TaskBoardDetailPopover({
  target,
  allTasks,
  hideGroupBadge = false,
  busyTaskId,
  onOpenChange,
  onMutateTask,
  onMergeTasks,
  onUnmerge,
  onJumpToMessage,
}: {
  target: TaskBoardPopoverTarget | null
  allTasks: readonly BotGroupBoardTask[]
  hideGroupBadge?: boolean
  busyTaskId?: string | null
  onOpenChange: (open: boolean) => void
  onMutateTask: (task: BotGroupBoardTask, action: TaskBoardMutateAction) => Promise<void>
  onMergeTasks: (groupId: string, primaryTaskId: string, secondaryTaskId: string) => Promise<void>
  onUnmerge: (groupId: string, mergeId: string, taskId?: string) => Promise<void>
  onJumpToMessage: (groupId: string, seq: number) => void
}) {
  const [mergePickerOpen, setMergePickerOpen] = React.useState(false)
  const [mergingTargetId, setMergingTargetId] = React.useState<string | null>(null)
  const [unmergingId, setUnmergingId] = React.useState<string | null>(null)

  React.useEffect(() => {
    setMergePickerOpen(false)
    setMergingTargetId(null)
    setUnmergingId(null)
  }, [target])

  if (!target) return null

  return (
    <Popover open={Boolean(target)} modal={false} onOpenChange={onOpenChange}>
      <PopoverContent
        anchor={target.anchorEl ?? undefined}
        side="bottom"
        align="start"
        sideOffset={8}
        showBackdrop={false}
        onClick={(e) => e.stopPropagation()}
        className="w-[min(340px,calc(100vw-24px))] gap-2.5 rounded-xl bg-popover p-3 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-150 motion-reduce:duration-0"
      >
        {target.kind === "task" && (() => {
          const { task } = target
          const statusBadge = getStatusBadgeProps(task)
          const mergeCandidates = getMergeablePrimaryTargets(task, allTasks)
          const busy = busyTaskId === task.id || mergingTargetId !== null
          const relaySteps = task.steps.slice(0, 6)
          const relTime = formatTaskBoardRelativeTime(getTaskLastExecutedAt(task))

          return (
            <>
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={statusBadge.variant} className="h-5 px-2 text-[11px]">
                    {statusBadge.label}
                  </Badge>
                  {!hideGroupBadge && (
                    <Badge variant="secondary" className="h-5 px-2 text-[11px] font-normal">
                      <span data-i18n-ignore="true">{task.groupName}</span>
                    </Badge>
                  )}
                </div>
                <span className="text-[11px] text-muted-foreground tabular-nums">{relTime}</span>
              </div>

              <p
                data-i18n-ignore="true"
                className="text-sm font-medium leading-snug text-foreground"
              >
                {task.fullTitle || task.title}
              </p>

              {relaySteps.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                  {relaySteps.map((step, idx) => (
                    <React.Fragment key={step.id}>
                      {idx > 0 && <ArrowRightIcon className="size-3 shrink-0 opacity-50" />}
                      <span
                        data-i18n-ignore="true"
                        title={step.name || step.roleLabel}
                        className="rounded bg-muted/60 px-1.5 py-0.5 text-foreground/85"
                      >
                        {formatShortBotLabel(step.name || step.roleLabel)}
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              )}

              {task.dispatchedFrom && <CallbackActions task={task} />}
              {(task.summary || task.artifact) && (
                <div className="flex flex-col gap-1.5 rounded-lg bg-muted/45 px-2.5 py-2 text-xs">
                  {task.summary && (
                    <p data-i18n-ignore="true" className="leading-relaxed text-foreground/90">
                      {task.summary}
                    </p>
                  )}
                  {task.artifact && (
                    <span
                      data-i18n-ignore="true"
                      className="inline-flex w-fit rounded bg-background/90 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
                    >
                      {task.artifact}
                    </span>
                  )}
                </div>
              )}

              {mergePickerOpen && mergeCandidates.length > 0 && (
                <div className="flex flex-col gap-1 rounded-lg border border-border/70 bg-muted/35 p-2">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    选择要并入的主线需求
                  </span>
                  <div className="flex max-h-36 flex-col gap-1 overflow-y-auto">
                    {mergeCandidates.map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setMergingTargetId(cand.id)
                          void onMergeTasks(task.groupId, cand.id, task.id)
                            .then(() => onOpenChange(false))
                            .finally(() => setMergingTargetId(null))
                        }}
                        className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-background disabled:opacity-60"
                      >
                        <span data-i18n-ignore="true" className="min-w-0 flex-1 truncate text-foreground">
                          {cand.title}
                        </span>
                        {mergingTargetId === cand.id ? (
                          <Spinner className="size-3.5 shrink-0" />
                        ) : (
                          <GitMergeIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <Separator />

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  {task.effectiveStatus !== "done" && task.effectiveStatus !== "ignored" && (
                    <Button
                      type="button"
                      size="xs"
                      disabled={busy}
                      onClick={() => {
                        void onMutateTask(task, "mark_done").then(() => onOpenChange(false))
                      }}
                    >
                      {busyTaskId === task.id ? (
                        <Spinner className="size-3" />
                      ) : (
                        <CheckIcon data-icon="inline-start" className="size-3" />
                      )}
                      标为完成
                    </Button>
                  )}
                  {task.effectiveStatus === "done" && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        void onMutateTask(task, "reopen").then(() => onOpenChange(false))
                      }}
                    >
                      <RotateCcwIcon data-icon="inline-start" className="size-3" />
                      重新打开
                    </Button>
                  )}
                  {task.effectiveStatus !== "ignored" && (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        void onMutateTask(task, "ignore").then(() => onOpenChange(false))
                      }}
                    >
                      <EyeOffIcon data-icon="inline-start" className="size-3" />
                      忽略
                    </Button>
                  )}
                  {mergeCandidates.length > 0 && (
                    <Button
                      type="button"
                      size="xs"
                      variant={mergePickerOpen ? "secondary" : "ghost"}
                      disabled={busy}
                      onClick={() => setMergePickerOpen((prev) => !prev)}
                    >
                      <GitMergeIcon data-icon="inline-start" className="size-3" />
                      合并
                    </Button>
                  )}
                </div>

                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    onJumpToMessage(task.groupId, task.rootSeq)
                    onOpenChange(false)
                  }}
                >
                  跳至原消息
                  <ArrowUpRightIcon data-icon="inline-end" className="size-3" />
                </Button>
              </div>
            </>
          )
        })()}

        {target.kind === "step" && (() => {
          const { task, step } = target
          const stateMeta = getStepStateLabel(step.state)
          const duration = formatTaskBoardStepDuration(step.durationMs)
          const targetSeq = step.seq ?? task.rootSeq
          return (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <BotAvatar
                    avatar={step.avatar}
                    seed={step.botId || step.name}
                    size="xs"
                    preferStatic
                  />
                  <span data-i18n-ignore="true" className="truncate font-medium text-foreground">
                    {step.name}
                  </span>
                  {step.roleLabel && (
                    <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                      <span data-i18n-ignore="true">{step.roleLabel}</span>
                    </Badge>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {duration && (
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {duration}
                    </span>
                  )}
                  <Badge variant={stateMeta.variant} className="h-5 px-1.5 text-[11px]">
                    {stateMeta.label}
                  </Badge>
                </div>
              </div>

              <div className="rounded-lg bg-muted/45 px-2.5 py-2 text-xs">
                <p data-i18n-ignore="true" className="leading-relaxed text-foreground/90">
                  {step.summary || task.title}
                </p>
                {step.artifact && (
                  <span
                    data-i18n-ignore="true"
                    className="mt-1.5 inline-flex rounded bg-background/90 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
                  >
                    {step.artifact}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    onJumpToMessage(task.groupId, targetSeq)
                    onOpenChange(false)
                  }}
                >
                  {step.seq ? "跳至该步发言" : "跳至原消息"}
                  <ArrowUpRightIcon data-icon="inline-end" className="size-3" />
                </Button>
              </div>
            </>
          )
        })()}

        {target.kind === "merge" && (() => {
          const { mergeGroup, allTasks: mergedList } = target
          const busy = unmergingId !== null
          return (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <GitMergeIcon className="size-4 text-primary" />
                  <span data-i18n-ignore={mergeGroup.label ? "true" : undefined}>
                    {mergeGroup.label || "合并推进"}
                  </span>
                </div>
                <Badge variant="secondary" className="h-5 px-2 text-[11px] tabular-nums">
                  {mergedList.length} 条分支
                </Badge>
              </div>

              {mergeGroup.summary && (
                <p data-i18n-ignore="true" className="text-xs text-muted-foreground">
                  {mergeGroup.summary}
                </p>
              )}

              <div className="flex flex-col gap-1.5">
                {mergedList.map((branchTask) => {
                  const isPrimary = branchTask.id === mergeGroup.primaryTaskId
                  return (
                    <div
                      key={branchTask.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-muted/45 px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        {isPrimary && (
                          <Badge variant="info" className="h-4 shrink-0 px-1 text-[10px]">
                            主线
                          </Badge>
                        )}
                        <span data-i18n-ignore="true" className="truncate font-medium text-foreground">
                          {branchTask.title}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          aria-label="跳至原消息"
                          onClick={() => {
                            onJumpToMessage(branchTask.groupId, branchTask.rootSeq)
                            onOpenChange(false)
                          }}
                          className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                        >
                          <ArrowUpRightIcon className="size-3.5" />
                        </button>
                        {!isPrimary && (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => {
                              setUnmergingId(branchTask.id)
                              void onUnmerge(mergeGroup.groupId, mergeGroup.id, branchTask.id)
                                .then(() => onOpenChange(false))
                                .finally(() => setUnmergingId(null))
                            }}
                          >
                            {unmergingId === branchTask.id ? <Spinner className="size-3" /> : "拆出"}
                          </Button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="flex items-center justify-end">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setUnmergingId("all")
                    void onUnmerge(mergeGroup.groupId, mergeGroup.id)
                      .then(() => onOpenChange(false))
                      .finally(() => setUnmergingId(null))
                  }}
                >
                  {unmergingId === "all" ? (
                    <Spinner className="size-3" />
                  ) : (
                    <SplitIcon data-icon="inline-start" className="size-3" />
                  )}
                  全部拆回
                </Button>
              </div>
            </>
          )
        })()}
      </PopoverContent>
    </Popover>
  )
}

/** 顶栏右上角「已忽略 N」非模态浮窗（不占第 4 列）。 */
export function IgnoredTasksPopover({
  tasks,
  onRestore,
  onJumpToMessage,
}: {
  tasks: readonly BotGroupBoardTask[]
  onRestore: (task: BotGroupBoardTask) => Promise<void>
  onJumpToMessage: (groupId: string, seq: number) => void
}) {
  const [open, setOpen] = React.useState(false)
  const [restoringId, setRestoringId] = React.useState<string | null>(null)

  if (tasks.length === 0) return null

  return (
    <Popover open={open} modal={false} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground tabular-nums"
          />
        }
      >
        <EyeOffIcon className="size-3.5" />
        <span>已忽略 {tasks.length}</span>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="bottom"
        sideOffset={6}
        showBackdrop={false}
        className="w-[min(320px,calc(100vw-24px))] max-h-[320px] gap-2 overflow-y-auto rounded-xl bg-popover p-2.5 shadow-md ring-1 ring-foreground/10 duration-150"
      >
        <div className="flex flex-col gap-1.5">
          {tasks.map((task) => (
            <div
              key={task.id}
              className="flex items-center justify-between gap-2 rounded-lg bg-muted/45 px-2.5 py-2 text-xs"
            >
              <button
                type="button"
                onClick={() => {
                  onJumpToMessage(task.groupId, task.rootSeq)
                  setOpen(false)
                }}
                className="min-w-0 flex-1 text-left"
              >
                <p data-i18n-ignore="true" className="truncate font-medium text-foreground">
                  {task.title}
                </p>
                <span data-i18n-ignore="true" className="text-[11px] text-muted-foreground">
                  {task.groupName}
                </span>
              </button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={restoringId === task.id}
                onClick={() => {
                  setRestoringId(task.id)
                  void onRestore(task).finally(() => setRestoringId(null))
                }}
              >
                {restoringId === task.id ? <Spinner className="size-3" /> : "恢复追踪"}
              </Button>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
