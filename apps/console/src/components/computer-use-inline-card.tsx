import { MonitorIcon, ShieldAlertIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { ComputerUseCapabilityStatus } from "@/hooks/use-computer-use-capabilities"
import type { ComputerUseSession } from "@/lib/computer-use-protocol"
import { cn } from "@/lib/utils"

export interface ComputerUseInlineCardProps {
  capabilityStatus: ComputerUseCapabilityStatus
  open: boolean
  snapshot: ComputerUseSession | null
  onViewScreen: () => void
  onTakeoverAndOpen: () => void
}

/** 左侧对话流轻量浏览器进度与分级唤醒提示卡（零研发术语文案）。 */
export function ComputerUseInlineCard({
  capabilityStatus,
  open,
  snapshot,
  onViewScreen,
  onTakeoverAndOpen,
}: ComputerUseInlineCardProps) {
  if (capabilityStatus !== "available" || !snapshot) return null
  const { status, reason } = snapshot
  if (
    status === "completed" ||
    status === "stopped" ||
    status === "expired" ||
    (status === "failed" && open)
  ) {
    return null
  }

  if (status === "waiting_user") {
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning-border bg-warning-soft/75 px-3 py-2 text-xs"
      >
        <div className="flex min-w-0 items-center gap-2">
          <ShieldAlertIcon className="size-4 shrink-0 text-warning" />
          <span className="truncate font-medium text-foreground">
            <span>需要人工处理</span>
            {reason && (
              <span data-i18n-ignore="true"> · {reason}</span>
            )}
          </span>
        </div>
        {!open && (
          <Button type="button" size="xs" onClick={onTakeoverAndOpen}>
            打开浏览器接管
          </Button>
        )}
      </div>
    )
  }

  if (status === "failed") {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive-border bg-destructive-soft/70 px-3 py-2 text-xs"
      >
        <div className="flex min-w-0 items-center gap-2">
          <MonitorIcon className="size-4 shrink-0 text-destructive" />
          <span className="truncate font-medium text-destructive-foreground">
            <span>浏览器任务失败</span>
            {reason && (
              <span data-i18n-ignore="true"> · {reason}</span>
            )}
          </span>
        </div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={onViewScreen}
        >
          查看详情
        </Button>
      </div>
    )
  }

  const label =
    status === "created" || status === "starting"
      ? "正在准备浏览器"
      : status === "handoff_back"
        ? "正在交还智能体"
        : status === "user_control"
          ? "正在人工接管浏览器"
          : "正在操作浏览器"

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/45 px-3 py-2 text-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden="true"
          className={cn(
            "size-1.5 shrink-0 rounded-full bg-primary",
            status !== "user_control" && "motion-safe:animate-pulse"
          )}
        />
        <MonitorIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium text-foreground">{label}</span>
      </div>
      {open ? (
        <span className="shrink-0 text-[11px] text-muted-foreground">
          已打开
        </span>
      ) : (
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={onViewScreen}
        >
          查看画面
        </Button>
      )}
    </div>
  )
}
