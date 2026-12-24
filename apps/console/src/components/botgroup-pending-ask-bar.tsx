import { ChevronLeftIcon, ChevronRightIcon, ShieldAlertIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { BotGroupPendingAskItem } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"

/**
 * 协作群输入区正上方的单行「待拍板(N)」定位条：
 * - 无待拍板条目时返回 null，不占空间；
 * - 1 条及以上展示紧凑 1 行（左侧警示徽标、中间提问人·题干点击定位高亮、>=2 条展示 1/N 与 ‹ › 切换）。
 */
export function BotGroupPendingAskBar({
  items,
  focusedSeq,
  onFocusSeq,
  onLocateSeq,
  className,
}: {
  items: BotGroupPendingAskItem[]
  focusedSeq: number | null
  onFocusSeq: (seq: number) => void
  onLocateSeq: (seq: number) => void
  className?: string
}) {
  if (items.length === 0) return null

  const activeIndexRaw =
    focusedSeq !== null ? items.findIndex((item) => item.seq === focusedSeq) : 0
  const activeIndex = activeIndexRaw >= 0 ? activeIndexRaw : 0
  const current = items[activeIndex]!
  const total = items.length
  const senderLabel = current.senderName?.trim()
  const questionLabel = current.question?.trim() || "待你拍板，点击查看"
  const summaryLabel = senderLabel ? `${senderLabel} · ${questionLabel}` : questionLabel

  function handleStep(delta: -1 | 1) {
    if (total <= 1) return
    const nextIdx = (activeIndex + delta + total) % total
    const nextItem = items[nextIdx]
    if (!nextItem) return
    onFocusSeq(nextItem.seq)
  }

  return (
    <div
      data-testid="botgroup-pending-ask-bar"
      className={cn(
        "mb-1.5 flex items-center gap-1.5 rounded-xl border border-warning-border bg-warning-soft/90 px-2.5 py-1.5 text-xs shadow-2xs",
        className
      )}
    >
      <button
        type="button"
        data-testid="botgroup-pending-ask-locate"
        onClick={() => onLocateSeq(current.seq)}
        title="点击定位到该拍板消息"
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Badge
          variant="warning"
          data-testid="botgroup-pending-ask-badge"
          className="h-5 shrink-0 px-1.5 text-[11px] font-semibold tabular-nums"
        >
          <ShieldAlertIcon data-icon="inline-start" aria-hidden="true" />
          {total >= 2 ? `待拍板 (${total})` : "待拍板"}
        </Badge>
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">
          {summaryLabel}
        </span>
      </button>

      {total >= 2 && (
        <div className="flex shrink-0 items-center gap-0.5 pl-1">
          <span
            data-testid="botgroup-pending-ask-counter"
            className="px-1 text-[11px] font-medium text-warning-foreground tabular-nums"
          >
            {activeIndex + 1}/{total}
          </span>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            data-testid="botgroup-pending-ask-prev"
            onClick={() => handleStep(-1)}
            aria-label="上一条待拍板"
            title="上一条待拍板"
            className="size-6 text-warning-foreground hover:bg-warning/15 hover:text-foreground"
          >
            <ChevronLeftIcon className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            data-testid="botgroup-pending-ask-next"
            onClick={() => handleStep(1)}
            aria-label="下一条待拍板"
            title="下一条待拍板"
            className="size-6 text-warning-foreground hover:bg-warning/15 hover:text-foreground"
          >
            <ChevronRightIcon className="size-3.5" />
          </Button>
        </div>
      )}
    </div>
  )
}
