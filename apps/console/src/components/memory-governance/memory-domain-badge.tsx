import { PinIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import {
  CONSTITUTION_TYPE_LABELS,
  MEMORY_KIND_LABELS,
  MEMORY_SCOPE_LABELS,
  type ConstitutionTargetType,
  type MemoryProposalKind,
  type MemoryRuleApplicability,
  type MemoryScope,
  type MemoryStatus,
} from "@/lib/memory-api"

const SCOPE_STYLE_MAP: Record<MemoryScope, { bg: string; fg: string; border: string; dot: string }> = {
  project: {
    bg: "bg-[var(--memory-domain-project-bg)]",
    fg: "text-[var(--memory-domain-project-fg)]",
    border: "border-[var(--memory-domain-project-border)]",
    dot: "bg-[var(--memory-domain-project-fg)]",
  },
  group: {
    bg: "bg-[var(--memory-domain-group-bg)]",
    fg: "text-[var(--memory-domain-group-fg)]",
    border: "border-[var(--memory-domain-group-border)]",
    dot: "bg-[var(--memory-domain-group-fg)]",
  },
  bot_project: {
    bg: "bg-[var(--memory-domain-bot-bg)]",
    fg: "text-[var(--memory-domain-bot-fg)]",
    border: "border-[var(--memory-domain-bot-border)]",
    dot: "bg-[var(--memory-domain-bot-fg)]",
  },
  bot_global: {
    bg: "bg-[var(--memory-domain-bot-bg)]",
    fg: "text-[var(--memory-domain-bot-fg)]",
    border: "border-[var(--memory-domain-bot-border)]",
    dot: "bg-[var(--memory-domain-bot-fg)]",
  },
  user: {
    bg: "bg-[var(--memory-domain-user-bg)]",
    fg: "text-[var(--memory-domain-user-fg)]",
    border: "border-[var(--memory-domain-user-border)]",
    dot: "bg-[var(--memory-domain-user-fg)]",
  },
}

const STATUS_LABELS: Record<MemoryStatus, string> = {
  active: "已生效",
  stale: "代码已变更",
  superseded: "已被替代",
  forgotten: "已在回收站",
  pending_approval: "待审批",
}

export function MemoryScopeBadge({
  scope,
  className,
}: {
  scope: MemoryScope
  className?: string
}) {
  const style = SCOPE_STYLE_MAP[scope] ?? SCOPE_STYLE_MAP.user
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1.5 font-medium text-[11px] leading-none px-2 py-0.5 rounded-[5px]",
        style.bg,
        style.fg,
        style.border,
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full shrink-0", style.dot)} aria-hidden="true" />
      <span>{MEMORY_SCOPE_LABELS[scope] ?? scope}</span>
    </Badge>
  )
}

export function MemoryKindBadge({
  kind,
  className,
}: {
  kind: MemoryProposalKind
  className?: string
}) {
  return (
    <Badge
      variant="secondary"
      className={cn("text-[11px] font-medium rounded-[5px] px-2 py-0.5", className)}
    >
      {MEMORY_KIND_LABELS[kind] ?? kind}
    </Badge>
  )
}

export function MemoryStatusBadge({
  status,
  className,
}: {
  status: MemoryStatus
  className?: string
}) {
  const label = STATUS_LABELS[status] ?? status
  if (status === "stale") {
    return (
      <Badge variant="warning" className={cn("text-[11px] rounded-[5px]", className)}>
        {label}
      </Badge>
    )
  }
  if (status === "superseded" || status === "forgotten") {
    return (
      <Badge variant="secondary" className={cn("text-[11px] rounded-[5px]", className)}>
        {label}
      </Badge>
    )
  }
  if (status === "pending_approval") {
    return (
      <Badge variant="info" className={cn("text-[11px] rounded-[5px]", className)}>
        {label}
      </Badge>
    )
  }
  return (
    <Badge variant="success" className={cn("text-[11px] rounded-[5px]", className)}>
      {label}
    </Badge>
  )
}

export function MemoryPinnedBadge({
  pinned,
  className,
}: {
  pinned?: boolean
  className?: string
}) {
  if (!pinned) return null
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1 text-[11px] font-medium rounded-[5px] border-[var(--memory-pin-border)] bg-[var(--memory-pin-bg)] text-[var(--memory-pin-fg)]",
        className,
      )}
    >
      <PinIcon className="size-3" />
      <span>已置顶</span>
    </Badge>
  )
}

export function MemoryApplicabilityBadge({
  applicability,
  pinned,
  showUnclassified = false,
  className,
}: {
  applicability?: MemoryRuleApplicability
  pinned?: boolean
  showUnclassified?: boolean
  className?: string
}) {
  if (!applicability) {
    if (!showUnclassified || !pinned) return null
    return (
      <Badge
        variant="outline"
        className={cn("text-[11px] font-normal rounded-[5px] text-muted-foreground", className)}
      >
        待分类
      </Badge>
    )
  }
  if (applicability.mode === "always") {
    return (
      <Badge
        variant="info"
        className={cn("text-[11px] font-medium rounded-[5px]", className)}
      >
        全局生效
      </Badge>
    )
  }
  return (
    <Badge
      variant="secondary"
      className={cn("text-[11px] font-medium rounded-[5px]", className)}
    >
      按需触发
    </Badge>
  )
}

export function MemoryProposalTypeBadge({
  targetType,
  className,
}: {
  targetType: ConstitutionTargetType
  className?: string
}) {
  return (
    <Badge
      variant={targetType === "pinned_override" ? "warning" : "info"}
      className={cn("text-[11px] font-medium rounded-[5px]", className)}
    >
      {CONSTITUTION_TYPE_LABELS[targetType] ?? targetType}
    </Badge>
  )
}

export function formatMemoryRelativeTime(iso?: string | null): string {
  if (!iso) return "—"
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso
  const diffSec = Math.round((Date.now() - ts) / 1000)
  if (diffSec < 60) return "刚刚"
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} 小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 30) return `${diffDay} 天前`
  const date = new Date(ts)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`
}

export function formatMemoryCountdown(iso?: string | null): string {
  if (!iso) return "—"
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso
  const diffDays = Math.ceil((ts - Date.now()) / (24 * 60 * 60 * 1000))
  if (diffDays <= 0) return "即将清理"
  return `剩余 ${diffDays} 天`
}

export function estimateTokenLabel(tokens?: number): string {
  if (!tokens || tokens <= 0) return "约 0 tokens"
  if (tokens >= 1000) return `约 ${(tokens / 1000).toFixed(1)}k tokens`
  return `约 ${tokens} tokens`
}
