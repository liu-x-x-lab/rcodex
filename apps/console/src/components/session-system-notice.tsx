import { ArrowLeftRightIcon, Clock3Icon } from "lucide-react"
import { cn } from "@/lib/utils"

/** 对话时间线内轻量无阻断系统提示条（用于账号自动切号与冷却提示）。 */
export function SessionSystemNoticeBar({
  message,
  tone = "info",
  compact = false,
}: {
  message: string
  tone?: "info" | "warning"
  compact?: boolean
}) {
  const isWarning = tone === "warning"
  const Icon = isWarning ? Clock3Icon : ArrowLeftRightIcon

  return (
    <div
      role="status"
      data-i18n-ignore="true"
      className={cn(
        "flex items-center gap-2 border-l-2 py-1 pl-2.5 text-muted-foreground",
        compact ? "text-[11px]" : "text-xs",
        isWarning ? "border-warning-border text-warning-foreground" : "border-border"
      )}
    >
      <Icon className="size-3.5 shrink-0 opacity-80" />
      <span className="min-w-0 leading-relaxed">{message}</span>
    </div>
  )
}
