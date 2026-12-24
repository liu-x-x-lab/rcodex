import * as React from "react"
import {
  formatShortElapsedLabel,
  formatTraceElapsedLabel,
  shouldEnableLiveTick,
  type LiveElapsedFormat,
} from "../lib/live-elapsed-helpers.ts"

/**
 * 轻量叶子级秒表 Hook：仅在 enabled=true 且页面可见时启动 1s 定时器；
 * 切后台自动停表、回前台立即校准当前时间戳。
 */
export function useLiveTickNow(enabled: boolean): number {
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (!enabled) return
    const syncAndMaybeStart = () => {
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden"
      if (!shouldEnableLiveTick(enabled, hidden)) return null
      setNowMs(Date.now())
      return window.setInterval(() => {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return
        setNowMs(Date.now())
      }, 1000)
    }

    let timer = syncAndMaybeStart()
    const onVisibility = () => {
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden"
      if (hidden) {
        if (timer !== null) {
          window.clearInterval(timer)
          timer = null
        }
        return
      }
      if (timer === null) {
        timer = syncAndMaybeStart()
      } else {
        setNowMs(Date.now())
      }
    }

    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      if (timer !== null) window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [enabled])

  return nowMs
}

export interface LiveElapsedTextProps {
  startedAt?: string
  endedAt?: string
  running: boolean
  format?: LiveElapsedFormat
  formatLabel?: (elapsed: string) => string
  minThresholdMs?: number
  fallback?: string
  className?: string
}

/**
 * 叶子级耗时展示组件：将每秒重渲染严格隔离在当前文本节点内，不触发父级巨型视图重算。
 */
export const LiveElapsedText = React.memo(function LiveElapsedText({
  startedAt,
  endedAt,
  running,
  format = "trace",
  formatLabel,
  minThresholdMs = 0,
  fallback = "",
  className,
}: LiveElapsedTextProps) {
  const nowMs = useLiveTickNow(running)
  const startMs = startedAt ? Date.parse(startedAt) : NaN
  const overThreshold =
    minThresholdMs <= 0 ||
    (Number.isFinite(startMs) && Math.max(0, nowMs - startMs) >= minThresholdMs)

  if (!overThreshold) {
    return fallback ? <span className={className}>{fallback}</span> : null
  }

  const label =
    format === "short"
      ? formatShortElapsedLabel(startedAt, nowMs, running ? undefined : endedAt)
      : formatTraceElapsedLabel(startedAt, endedAt, running, nowMs)

  if (!label) {
    return fallback ? <span className={className}>{fallback}</span> : null
  }

  return <span className={className}>{formatLabel ? formatLabel(label) : label}</span>
})
