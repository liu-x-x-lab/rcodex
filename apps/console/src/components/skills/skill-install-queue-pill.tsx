import * as React from "react"
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronUpIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  cancelQueuedSkillInstall,
  clearSettledSkillInstalls,
  dismissSkillInstallTask,
  retryFailedSkillInstall,
  setInstallQueuePillOpen,
  useSkillInstallQueue,
} from "@/lib/skill-install-queue"
import { cn } from "@/lib/utils"

/**
 * 技能市场全局并发安装进度胶囊（右下角浮动，最大并发 2，全部完成后无失败项自动收起）。
 */
export function SkillInstallQueuePill() {
  const snapshot = useSkillInstallQueue()
  const [expanded, setExpanded] = React.useState(false)

  const totalCount = snapshot.tasks.length
  const activeCount = snapshot.runningCount + snapshot.queuedCount
  const doneCount = snapshot.completedCount + snapshot.failedCount
  const hasFailures = snapshot.failedCount > 0

  const shouldRender =
    totalCount > 0 &&
    (snapshot.pillOpen || activeCount > 0 || hasFailures || totalCount >= 2)

  // 全部成功完成（无失败且非主动展开）3 秒后自动收起并清理记录
  React.useEffect(() => {
    if (!shouldRender || activeCount > 0 || hasFailures) return
    const timer = window.setTimeout(() => {
      setExpanded(false)
      clearSettledSkillInstalls()
    }, 3000)
    return () => window.clearTimeout(timer)
  }, [shouldRender, activeCount, hasFailures, snapshot.completedCount])

  if (!shouldRender) return null

  const summaryText =
    activeCount > 0
      ? `正在处理技能 ${Math.min(doneCount + 1, totalCount)}/${totalCount}`
      : hasFailures
        ? `${snapshot.completedCount} 成功 · ${snapshot.failedCount} 失败`
        : `已完成 ${snapshot.completedCount} 项技能`

  return (
    <div
      aria-live="polite"
      className="fixed right-4 bottom-4 z-40 flex w-[calc(100vw-2rem)] max-w-[320px] flex-col items-end gap-2"
    >
      {expanded && (
        <div className="w-full rounded-xl border border-border bg-popover p-2.5 text-popover-foreground shadow-lg">
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/60 pb-1.5">
            <span className="text-xs font-semibold tabular-nums">
              技能队列（{doneCount}/{totalCount}）
            </span>
            <div className="flex items-center gap-1">
              {activeCount === 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setExpanded(false)
                    clearSettledSkillInstalls()
                  }}
                >
                  清空
                </Button>
              )}
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="收起安装队列"
                onClick={() => setExpanded(false)}
              >
                <ChevronDownIcon className="size-3.5" />
              </Button>
            </div>
          </div>

          <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-0.5">
            {snapshot.tasks.map((task) => (
              <div
                key={task.marketId}
                className="flex flex-col gap-1 rounded-lg border border-border/60 bg-card px-2.5 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {task.status === "installing" ? (
                      <Spinner className="size-3.5 shrink-0 text-primary" />
                    ) : task.status === "completed" ? (
                      <CheckCircle2Icon className="size-3.5 shrink-0 text-success-foreground" />
                    ) : task.status === "failed" ? (
                      <AlertCircleIcon className="size-3.5 shrink-0 text-destructive-foreground" />
                    ) : (
                      <span className="size-2 shrink-0 rounded-full bg-muted-foreground/45" />
                    )}
                    <span className="truncate font-medium text-foreground">{task.name}</span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {task.status === "queued" && (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => cancelQueuedSkillInstall(task.marketId)}
                      >
                        取消
                      </Button>
                    )}
                    {task.status === "installing" && (
                      <span className="text-[11px] text-muted-foreground">安装中</span>
                    )}
                    {task.status === "completed" && (
                      <span className="text-[11px] text-success-foreground">已完成</span>
                    )}
                    {task.status === "failed" && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="border-destructive-border bg-destructive-soft text-destructive-foreground"
                        onClick={() => retryFailedSkillInstall(task.marketId)}
                      >
                        <RefreshCwIcon data-icon="inline-start" className="size-3" />
                        重试
                      </Button>
                    )}
                    {(task.status === "completed" || task.status === "failed") && (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={`关闭 ${task.name} 状态`}
                        onClick={() => dismissSkillInstallTask(task.marketId)}
                      >
                        <XIcon className="size-3" />
                      </Button>
                    )}
                  </div>
                </div>

                {task.error && (
                  <p className="text-[11px] leading-snug text-destructive-foreground">
                    {task.error}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div
        className={cn(
          "flex h-10 w-full items-center justify-between gap-2 rounded-full border px-3 shadow-md transition-colors motion-reduce:transition-none",
          hasFailures
            ? "border-destructive-border bg-destructive-soft text-destructive-foreground"
            : "border-border bg-popover text-popover-foreground"
        )}
      >
        <button
          type="button"
          onClick={() => {
            setExpanded((prev) => !prev)
            setInstallQueuePillOpen(true)
          }}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-medium"
        >
          {activeCount > 0 ? (
            <Spinner className="size-3.5 shrink-0 text-primary" />
          ) : hasFailures ? (
            <AlertCircleIcon className="size-3.5 shrink-0" />
          ) : (
            <CheckCircle2Icon className="size-3.5 shrink-0 text-success-foreground" />
          )}
          <span className="truncate tabular-nums">{summaryText}</span>
          {expanded ? (
            <ChevronDownIcon className="ml-auto size-3.5 shrink-0 opacity-70" />
          ) : (
            <ChevronUpIcon className="ml-auto size-3.5 shrink-0 opacity-70" />
          )}
        </button>

        {activeCount === 0 && (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="关闭安装队列提示"
            onClick={() => {
              setExpanded(false)
              clearSettledSkillInstalls()
            }}
          >
            <XIcon className="size-3.5" />
          </Button>
        )}
      </div>
    </div>
  )
}
