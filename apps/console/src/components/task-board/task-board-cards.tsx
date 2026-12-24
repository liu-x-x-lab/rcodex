import { CallbackActions } from "@/components/botgroup-callback-dialog"
import { ArrowUpRightIcon, CheckIcon, GitMergeIcon } from "lucide-react"

import { BotAvatar } from "@/components/bot-avatar"
import { Badge } from "@/components/ui/badge"
import { Spinner } from "@/components/ui/spinner"
import { type BotGroupBoardTask } from "@/lib/gateway-api"
import {
  formatShortBotLabel,
  formatTaskBoardRelativeTime,
  getAttentionReasonLabel,
  getTaskLastExecutedAt,
} from "@/lib/task-board-model"
import { cn } from "@/lib/utils"

/** shadcn base-nova 极简任务短卡（全局看板与单群轻抽屉共用，严格 ≤3 处信息，零副标题/日志）。 */
export function TaskBoardMiniCard({
  task,
  hideGroupBadge = false,
  selected = false,
  busy = false,
  onSelect,
  onQuickMarkDone,
  onJumpToMessage,
}: {
  task: BotGroupBoardTask
  hideGroupBadge?: boolean
  selected?: boolean
  busy?: boolean
  onSelect: (anchorEl: HTMLElement, task: BotGroupBoardTask) => void
  onQuickMarkDone?: (task: BotGroupBoardTask) => void
  onJumpToMessage?: (groupId: string, seq: number) => void
}) {
  const isAttention = task.effectiveStatus === "attention"
  const isRunning = task.effectiveStatus === "running"
  const isDone = task.effectiveStatus === "done"
  const isErr = task.attentionReason === "error_interrupted"
  const relTime = formatTaskBoardRelativeTime(getTaskLastExecutedAt(task))

  const ownerDotClass = isRunning
    ? "bg-info animate-pulse motion-reduce:animate-none"
    : isAttention
      ? isErr
        ? "bg-destructive"
        : "bg-warning"
      : "bg-success"

  return (
    <div
      className={cn(
        "group/card relative flex min-h-[76px] w-full min-w-0 flex-col justify-between gap-2 rounded-lg border border-border/75 bg-card px-3 py-2.5 shadow-2xs transition-all duration-150 hover:border-border",
        selected && "border-foreground/45 ring-1 ring-foreground/20",
        busy && "opacity-65"
      )}
    >
      <button
        type="button"
        onClick={(e) => onSelect(e.currentTarget, task)}
        className="flex w-full min-w-0 flex-col gap-2 text-left focus-visible:outline-none"
      >
        <div className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground">
          {task.title}
        </div>

        {(!hideGroupBadge || isAttention || task.mergeGroupId) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {!hideGroupBadge && (
              <Badge variant="secondary" className="h-5 max-w-[140px] truncate px-1.5 text-[11px] font-normal">
                <span data-i18n-ignore="true" className="truncate">
                  {task.groupName}
                </span>
              </Badge>
            )}
            {isAttention && (
              <Badge
                variant="outline"
                className={cn(
                  "h-5 gap-1.5 px-1.5 text-[11px] font-medium",
                  isErr
                    ? "border-destructive-border/70 bg-destructive-soft/35 text-destructive-foreground"
                    : "border-warning-border/80 bg-warning-soft/45 text-warning-foreground"
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    isErr ? "bg-destructive" : "bg-warning"
                  )}
                />
                <span>{getAttentionReasonLabel(task.attentionReason)}</span>
              </Badge>
            )}
            {!isAttention && task.mergeGroupId && (
              <Badge variant="outline" className="h-5 gap-1 px-1.5 text-[11px] text-muted-foreground">
                <GitMergeIcon className="size-3" />
                <span>已合并</span>
              </Badge>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <div className="flex min-w-0 items-center gap-1.5">
            {task.owner ? (
              <>
                <BotAvatar
                  avatar={task.owner.avatar}
                  seed={task.owner.botId || task.owner.name}
                  size="xs"
                  preferStatic
                  className="size-4"
                />
                <span
                  data-i18n-ignore="true"
                  title={task.owner.name}
                  className="truncate"
                >
                  {formatShortBotLabel(task.owner.name)}
                </span>
              </>
            ) : (
              <>
                <span className={cn("size-1.5 shrink-0 rounded-full", ownerDotClass)} />
                <span>{isAttention ? "待认领" : "处理中"}</span>
              </>
            )}
          </div>
          <span className="shrink-0 tabular-nums">{relTime}</span>
        </div>
      </button>

      {task.dispatchedFrom && <div className="pr-14"><CallbackActions task={task} /></div>}
      {/* 悬停淡入轻量 1 键微操作（平时隐藏保洁净） */}
      <div className="absolute right-2 bottom-2 flex items-center gap-1 rounded-md bg-card/95 pl-1 opacity-0 transition-opacity duration-150 group-hover/card:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
        {busy ? (
          <Spinner className="size-3.5 text-muted-foreground" />
        ) : (
          <>
            {!isDone && onQuickMarkDone && (
              <button
                type="button"
                aria-label="标为完成"
                title="标为完成"
                onClick={(e) => {
                  e.stopPropagation()
                  onQuickMarkDone(task)
                }}
                className="inline-flex size-6 items-center justify-center rounded-md border border-border/70 bg-background text-muted-foreground transition-colors hover:border-success-border hover:bg-success-soft hover:text-success-foreground"
              >
                <CheckIcon className="size-3.5" />
              </button>
            )}
            {onJumpToMessage && (
              <button
                type="button"
                aria-label="跳至原消息"
                title="跳至原消息"
                onClick={(e) => {
                  e.stopPropagation()
                  onJumpToMessage(task.groupId, task.rootSeq)
                }}
                className="inline-flex size-6 items-center justify-center rounded-md border border-border/70 bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <ArrowUpRightIcon className="size-3.5" />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
