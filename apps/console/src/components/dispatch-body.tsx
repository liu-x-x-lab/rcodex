import * as React from "react"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"

export function DispatchBody({ children }: { children: React.ReactNode }) {
  const { t } = useI18n()
  const body = React.useRef<HTMLDivElement>(null)
  const [long, setLong] = React.useState(false)
  const longRef = React.useRef(false)
  const [expanded, setExpanded] = React.useState(false)
  React.useLayoutEffect(() => {
    const node = body.current
    if (!node) return
    let rafId: number | null = null
    // 观察未裁切的正文，图片异步加载和窗口变宽后都能恢复正确高度，并留 8px 滞后区间防临界震荡。
    const measure = () => {
      const height = node.getBoundingClientRect().height
      const prev = longRef.current
      const next = prev ? height > 316 : height > 324
      if (prev === next) return
      longRef.current = next
      setLong(next)
      if (!next) setExpanded(false)
    }
    const scheduleMeasure = () => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        measure()
      })
    }
    scheduleMeasure()
    if (typeof ResizeObserver !== "function") {
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId)
      }
    }
    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(node)
    return () => {
      observer.disconnect()
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [])
  return (
    <div className="min-w-0">
      <div
        className={
          long && !expanded ? "relative max-h-80 overflow-clip" : undefined
        }
      >
        <div
          ref={body}
          className="flow-root min-w-0 wrap-anywhere"
          data-i18n-ignore="true"
        >
          {children}
        </div>
        {long && !expanded && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-linear-to-b from-transparent to-card to-82%" />
        )}
      </div>
      {long && (
        <Button
          variant="ghost"
          size="xs"
          className="w-full"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(!expanded)
            if (expanded)
              body.current?.parentElement?.parentElement?.scrollIntoView({
                block: "nearest",
              })
          }}
        >
          {t(expanded ? "收起" : "展开全文")}
        </Button>
      )}
    </div>
  )
}
