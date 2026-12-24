import type { ComponentProps, ReactNode } from "react"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

const dots = {
  info: "bg-info",
  success: "bg-success",
  warning: "bg-warning-foreground",
  error: "bg-destructive",
  muted: "bg-muted-foreground",
}

export function StatusDot({ tone = "muted", children }: {
  tone?: keyof typeof dots
  children: ReactNode
}) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", dots[tone])} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </span>
  )
}

export function MetaText({ className, ...props }: ComponentProps<"span">) {
  return <span className={cn("inline-flex min-w-0 max-w-full items-center gap-1 text-[11.5px] text-muted-foreground tabular-nums wrap-anywhere [&>svg]:size-3.5 [&>svg]:shrink-0", className)} {...props} />
}

export function IconMeta({ label, children, tone = "muted" }: {
  label: string
  children: ReactNode
  tone?: "muted" | "warning" | "success"
}) {
  const { t } = useI18n()
  const text = t(label)
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span role="img" tabIndex={0} />}
        aria-label={text}
        className={cn(
          "inline-flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&>svg]:size-3.5",
          tone === "warning" ? "text-warning-foreground" : tone === "success" ? "text-success-foreground" : "text-muted-foreground"
        )}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent className="max-w-[min(20rem,85vw)] wrap-anywhere">{text}</TooltipContent>
    </Tooltip>
  )
}
