import { AlertCircleIcon, CheckCircle2Icon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { TraceIcon, TraceLine } from "@/components/ui/trace"
import { getConsoleDateLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export type NormalizedTraceStepStatus = "running" | "error" | "done"

const MAX_LIVE_STEP_CLOCK_ENTRIES = 400
const liveStepClockCache = new Map<string, string>()

/** 归一化各端步骤状态（Session 用 done/error，BotGroup/TaskBot Live 用 completed/failed）。 */
export function normalizeTraceStepStatus(status?: string): NormalizedTraceStepStatus {
  if (status === "running") return "running"
  if (
    status === "error" ||
    status === "failed" ||
    status === "declined" ||
    status === "cancelled"
  ) {
    return "error"
  }
  return "done"
}

/** 格式化单步执行流水前置时钟（HH:mm:ss），兼容既有时钟字符串与 ISO 时间戳。 */
export function formatTraceStepClock(raw?: string): string {
  const text = raw?.trim() ?? ""
  if (!text) return ""
  if (/^\d{2}:\d{2}(?::\d{2})?$/.test(text)) {
    return text
  }
  const ms = Date.parse(text)
  if (!Number.isFinite(ms)) return ""
  try {
    return new Date(ms).toLocaleTimeString(getConsoleDateLocale(), {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    })
  } catch {
    return ""
  }
}

/**
 * 为尚未自带单步时间戳的实时协作步骤提供稳定的前置时间（HH:mm:ss）：
 * 优先使用步骤显式时间戳，缺失时在首次出现时记录并缓存（有上限 LRU 防泄漏）。
 */
export function resolveLiveStepClock(
  cacheKey: string,
  explicitTime?: string,
  fallbackIso?: string
): string {
  const direct = formatTraceStepClock(explicitTime)
  if (direct) return direct

  const cached = liveStepClockCache.get(cacheKey)
  if (cached) return cached

  const resolved =
    formatTraceStepClock(fallbackIso) || formatTraceStepClock(new Date().toISOString())
  if (!resolved) return ""

  if (liveStepClockCache.size >= MAX_LIVE_STEP_CLOCK_ENTRIES) {
    const oldestKey = liveStepClockCache.keys().next().value
    if (oldestKey !== undefined) {
      liveStepClockCache.delete(oldestKey)
    }
  }
  liveStepClockCache.set(cacheKey, resolved)
  return resolved
}

export function TraceStepStatusIcon({
  status,
  className,
}: {
  status?: string
  className?: string
}) {
  const normalized = normalizeTraceStepStatus(status)
  return (
    <TraceIcon className={cn("size-3.5 [&_svg:not([class*='size-'])]:size-3.5", className)}>
      {normalized === "running" ? (
        <Spinner className="text-primary" />
      ) : normalized === "error" ? (
        <AlertCircleIcon className="text-destructive" />
      ) : (
        <CheckCircle2Icon className="text-success" />
      )}
    </TraceIcon>
  )
}

export function TraceStepClockText({
  time,
  className,
}: {
  time?: string
  className?: string
}) {
  if (!time) return null
  return (
    <span
      className={cn(
        "shrink-0 font-mono text-[11px] text-muted-foreground/75 tabular-nums",
        className
      )}
    >
      {time}
    </span>
  )
}

/** 实时协作/智能体单步流水统一行：前置完成标记 + 前置时间（HH:mm:ss）+ 标题。 */
export function TraceLiveStepRow({
  wrap = false,
  cacheKey,
  title,
  status,
  explicitTime,
  fallbackIso,
}: {
  wrap?: boolean
  cacheKey: string
  title: string
  status?: string
  explicitTime?: string
  fallbackIso?: string
}) {
  const normalizedStatus = normalizeTraceStepStatus(status)
  const stepTime = resolveLiveStepClock(cacheKey, explicitTime, fallbackIso)
  return (
    <TraceLine
      status={
        normalizedStatus === "running"
          ? "running"
          : normalizedStatus === "error"
            ? "error"
            : undefined
      }
      className={wrap ? "items-start text-sm" : "w-full items-start text-xs"}
    >
      <TraceStepStatusIcon status={normalizedStatus} />
      <TraceStepClockText time={stepTime} />
      <span
        data-slot={wrap ? undefined : "trace-title"}
        data-i18n-ignore={wrap ? undefined : "true"}
        className={cn(
          "min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]",
          !wrap && "flex-1 break-all",
          normalizedStatus !== "done" && "font-medium"
        )}
      >
        {title}
      </span>
    </TraceLine>
  )
}
