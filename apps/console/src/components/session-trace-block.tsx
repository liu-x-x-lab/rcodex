import * as React from "react"
import { AlertCircleIcon, CheckCircle2Icon } from "lucide-react"
import { LiveElapsedText } from "@/components/live-elapsed-text"
import { SessionTraceStepItem } from "@/components/session-trace-step"
import { Spinner } from "@/components/ui/spinner"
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
import { getConsoleDateLocale } from "@/lib/i18n"
import { type TimelineTraceStep } from "@/lib/sessions-api"
import { cn } from "@/lib/utils"

function formatTraceClockTime(iso?: string): string {
  if (!iso) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  try {
    return new Date(ms).toLocaleTimeString(getConsoleDateLocale(), {
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return ""
  }
}

/**
 * 去盒化的执行过程折叠块：
 * - 单行折叠胶囊 + 展开态 1.5px 左侧时间轴导轨；
 * - 默认折叠，展开/收起完全由用户点击控制，不随运行态变化自动弹开或自动收起。
 */
export const SessionTraceBlock = React.memo(function SessionTraceBlock({
  steps,
  startedAt,
  endedAt,
  traceFailed,
}: {
  steps: TimelineTraceStep[]
  startedAt?: string
  endedAt?: string
  traceFailed?: boolean
  nowMs?: number
}) {
  const hasRunning = steps.some((s) => s.status === "running")
  const lastStep = steps[steps.length - 1]
  // 外层仅在整轮失败或最后一步本身为错误时标红，避免中间命令非零退出但后续正常收口时整条误标红。
  const hasError = Boolean(traceFailed || (!hasRunning && lastStep?.status === "error"))

  const [open, setOpen] = React.useState(false)

  const timeLabel = formatTraceClockTime(startedAt || endedAt)
  const summaryPrefix = hasRunning
    ? `执行中（${steps.length} 步）`
    : `已处理 ${steps.length} 步`

  return (
    <Trace className="gap-1.5">
      <TraceCollapsible open={open} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger className="w-full justify-between rounded-full bg-muted/35 px-3 py-1.5 text-xs transition-colors hover:bg-muted/55">
          <TraceLine
            status={hasRunning ? "running" : hasError ? "error" : undefined}
            className="min-w-0 flex-1 text-xs"
          >
            <TraceIcon className="size-3.5 [&_svg:not([class*='size-'])]:size-3.5">
              {hasRunning ? (
                <Spinner />
              ) : hasError ? (
                <AlertCircleIcon className="text-destructive" />
              ) : (
                <CheckCircle2Icon className="text-success" />
              )}
            </TraceIcon>
            {timeLabel && (
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground/75 tabular-nums">
                {timeLabel}
              </span>
            )}
            {!hasRunning && (
              <span
                className={cn(
                  "shrink-0 font-medium",
                  hasError ? "text-destructive" : "text-success"
                )}
              >
                {hasError ? "失败" : "已完成"}
              </span>
            )}
            <TraceTitle className="font-medium text-foreground/85">
              {summaryPrefix}
              {lastStep?.title ? ` · ${lastStep.title.slice(0, 48)}` : ""}
            </TraceTitle>
            {startedAt && (
              <TraceDescription className="ml-auto pl-2 text-[11px] tabular-nums">
                <LiveElapsedText
                  startedAt={startedAt}
                  endedAt={endedAt}
                  running={hasRunning}
                  format="trace"
                />
              </TraceDescription>
            )}
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="flex flex-col gap-1.5 text-xs">
          {open
            ? steps.map((step) => (
                <SessionTraceStepItem
                  key={step.id}
                  step={step}
                />
              ))
            : null}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
})
