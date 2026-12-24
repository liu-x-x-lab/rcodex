import * as React from "react"
import { CheckIcon, Trash2Icon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { ComputerUseCommand } from "@/hooks/use-computer-use-session"
import { computerUseErrorMessage } from "@/lib/computer-use-api"
import { GatewayApiError } from "@/lib/gateway-api"
import {
  isTerminalComputerUseStatus,
  type ComputerUseSession,
  type ComputerUseStatus,
} from "@/lib/computer-use-protocol"
import { Badge } from "@/components/ui/badge"
import type { ComputerUseConnection } from "@/lib/computer-use-stream"
import { cn } from "@/lib/utils"

const STATUS_META: Record<
  ComputerUseStatus,
  {
    label: string
    dotClass: string
    variant: "secondary" | "warning" | "destructive" | "outline"
    extraClass?: string
  }
> = {
  created: {
    label: "准备中",
    dotClass: "bg-primary motion-safe:animate-pulse",
    variant: "secondary",
  },
  starting: {
    label: "准备中",
    dotClass: "bg-primary motion-safe:animate-pulse",
    variant: "secondary",
  },
  agent_running: {
    label: "智能体操作中",
    dotClass: "bg-primary motion-safe:animate-pulse",
    variant: "secondary",
  },
  waiting_user: {
    label: "待接管",
    dotClass: "bg-warning motion-safe:animate-pulse",
    variant: "warning",
  },
  user_control: {
    label: "接管中",
    dotClass: "bg-primary",
    variant: "secondary",
    extraClass: "border border-primary/30 bg-primary/12 text-foreground",
  },
  handoff_back: {
    label: "交还中",
    dotClass: "bg-primary motion-safe:animate-pulse",
    variant: "secondary",
  },
  failed: {
    label: "异常中断",
    dotClass: "bg-destructive",
    variant: "destructive",
  },
  stopped: {
    label: "已结束",
    dotClass: "bg-muted-foreground/50",
    variant: "outline",
  },
  completed: {
    label: "已结束",
    dotClass: "bg-muted-foreground/50",
    variant: "outline",
  },
  expired: {
    label: "已结束",
    dotClass: "bg-muted-foreground/50",
    variant: "outline",
  },
}

export function ComputerUseStatusPill({
  status,
}: {
  status?: ComputerUseStatus | null
}) {
  if (!status) return null
  const meta = STATUS_META[status]
  return (
    <Badge
      variant={meta.variant}
      className={cn(
        "inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium",
        meta.extraClass
      )}
    >
      <span
        aria-hidden="true"
        className={cn("size-1.5 shrink-0 rounded-full", meta.dotClass)}
      />
      <span>{meta.label}</span>
    </Badge>
  )
}

export function ComputerUseConnectionIndicator({
  connection,
}: {
  connection: ComputerUseConnection
}) {
  return (
    <span
      role="status"
      className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          connection === "connected"
            ? "bg-success"
            : connection === "connecting"
              ? "bg-muted-foreground/60 motion-safe:animate-pulse"
              : "bg-destructive"
        )}
      />
      <span className="truncate">
        {connection === "connecting"
          ? "连接中"
          : connection === "connected"
            ? "已连接"
            : "已断开"}
      </span>
    </span>
  )
}

export function ClearBrowserStateControl({
  label = "清空已保存登录态",
  disabled = false,
  compact = false,
  onClear,
}: {
  label?: string
  disabled?: boolean
  compact?: boolean
  onClear: () => Promise<void>
}) {
  const [confirming, setConfirming] = React.useState(false)
  const [clearing, setClearing] = React.useState(false)
  const [cleared, setCleared] = React.useState(false)
  const [error, setError] = React.useState("")

  React.useEffect(() => {
    if (!cleared) return
    const timer = setTimeout(() => setCleared(false), 2_500)
    return () => clearTimeout(timer)
  }, [cleared])

  const handleConfirm = async () => {
    if (clearing) return
    setClearing(true)
    setError("")
    try {
      await onClear()
      setConfirming(false)
      setCleared(true)
    } catch (cause) {
      setConfirming(false)
      setError(
        cause instanceof GatewayApiError && cause.code === "COMPUTER_USE_BUSY"
          ? "请先终止当前浏览器，再清空登录态"
          : computerUseErrorMessage(cause, "清空登录态失败，请稍后重试")
      )
    } finally {
      setClearing(false)
    }
  }

  return (
    <div className="inline-flex flex-wrap items-center justify-center gap-1.5">
      {cleared ? (
        <span
          role="status"
          className="inline-flex items-center gap-1 text-xs text-success-foreground"
        >
          <CheckIcon className="size-3.5 text-success" />
          <span>已清空登录态</span>
        </span>
      ) : confirming ? (
        <div className="inline-flex items-center gap-1.5 rounded-full border border-destructive-border bg-destructive-soft px-2.5 py-0.5 text-xs">
          <span className="text-destructive-foreground">清空登录态？</span>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="h-5.5 px-2"
            disabled={clearing}
            onClick={() => setConfirming(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            size="xs"
            variant="destructive"
            className="h-5.5 px-2"
            disabled={clearing}
            onClick={() => void handleConfirm()}
          >
            确认清空
          </Button>
        </div>
      ) : compact ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-muted-foreground hover:bg-destructive-soft/60 hover:text-destructive"
          disabled={disabled || clearing}
          onClick={() => {
            setError("")
            setConfirming(true)
          }}
        >
          {label}
        </Button>
      ) : (
        <button
          type="button"
          disabled={disabled || clearing}
          onClick={() => {
            setError("")
            setConfirming(true)
          }}
          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-destructive-soft/60 hover:text-destructive disabled:opacity-50"
        >
          <Trash2Icon className="size-3" />
          <span>{label}</span>
        </button>
      )}
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}

export function ComputerUseActionButtons({
  session,
  connection,
  hasLease,
  pending,
  inputPending,
  isTaskBot = false,
  onCommand,
  onNewTask,
  onClearBrowserState,
}: {
  session: ComputerUseSession | null
  connection: ComputerUseConnection
  hasLease: boolean
  inputPending: boolean
  pending: ComputerUseCommand | null
  isTaskBot?: boolean
  onCommand(command: ComputerUseCommand): void
  onNewTask?: () => void
  onClearBrowserState?: () => Promise<void>
}) {
  const [confirmingStop, setConfirmingStop] = React.useState(false)
  const terminal = Boolean(session && isTerminalComputerUseStatus(session.status))
  const disabled = pending !== null || connection !== "connected"

  React.useEffect(() => {
    if (!confirmingStop) return
    if (terminal || pending === "stop") {
      setConfirmingStop(false)
      return
    }
    const timer = setTimeout(() => setConfirmingStop(false), 3_000)
    return () => clearTimeout(timer)
  }, [confirmingStop, terminal, pending])

  if (session && terminal) {
    return (
      <div className="flex shrink-0 items-center gap-1.5">
        {isTaskBot && onClearBrowserState && (
          <ClearBrowserStateControl
            label="清空登录态"
            compact
            disabled={pending !== null}
            onClear={onClearBrowserState}
          />
        )}
        {onNewTask && (
          <Button type="button" size="sm" className="h-7" onClick={onNewTask}>
            重新打开
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {session && !terminal && (
        confirmingStop ? (
          <div className="flex items-center gap-1.5 rounded-full border border-destructive-border bg-destructive-soft px-2.5 py-0.5">
            <span className="text-xs text-destructive-foreground">确认终止？</span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="h-5.5 px-2"
              disabled={pending !== null}
              onClick={() => setConfirmingStop(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              size="xs"
              variant="destructive"
              className="h-5.5 px-2"
              disabled={pending !== null}
              onClick={() => {
                setConfirmingStop(false)
                onCommand("stop")
              }}
            >
              确认终止
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
            disabled={pending !== null}
            onClick={() => setConfirmingStop(true)}
          >
            终止
          </Button>
        )
      )}
      {!confirmingStop && session?.status === "created" && (
        <Button
          type="button"
          size="sm"
          className="h-7"
          disabled={disabled}
          onClick={() => onCommand("start")}
        >
          开始
        </Button>
      )}
      {!confirmingStop && session?.status === "agent_running" && (
        <Button
          type="button"
          size="sm"
          className="h-7"
          disabled={disabled}
          onClick={() => onCommand("takeover")}
        >
          暂停并接管
        </Button>
      )}
      {!confirmingStop && session?.status === "waiting_user" && (
        <Button
          type="button"
          size="sm"
          className="h-7"
          disabled={disabled}
          onClick={() => onCommand("takeover")}
        >
          开始接管
        </Button>
      )}
      {!confirmingStop && hasLease && (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7"
            disabled={disabled}
            onClick={() => onCommand("renew")}
          >
            延长
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7"
            disabled={disabled || inputPending}
            onClick={() => onCommand("release")}
          >
            交还智能体
          </Button>
        </>
      )}
    </div>
  )
}

export function ComputerUseControlBar({
  session,
  connection,
  hasLease,
  pending,
  inputPending,
  isTaskBot = false,
  onCommand,
  onNewTask,
  onClearBrowserState,
}: {
  session: ComputerUseSession | null
  connection: ComputerUseConnection
  hasLease: boolean
  inputPending: boolean
  pending: ComputerUseCommand | null
  isTaskBot?: boolean
  onCommand(command: ComputerUseCommand): void
  onNewTask?: () => void
  onClearBrowserState?: () => Promise<void>
}) {
  return (
    <div
      className="flex h-11 shrink-0 items-center justify-between gap-2 border-t border-border/60 bg-background/95 px-3"
      aria-busy={pending !== null}
    >
      <ComputerUseConnectionIndicator connection={connection} />
      <ComputerUseActionButtons
        session={session}
        connection={connection}
        hasLease={hasLease}
        pending={pending}
        inputPending={inputPending}
        isTaskBot={isTaskBot}
        onCommand={onCommand}
        onNewTask={onNewTask}
        onClearBrowserState={onClearBrowserState}
      />
    </div>
  )
}
