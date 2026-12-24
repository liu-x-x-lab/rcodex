import * as React from "react"
import { HourglassIcon, ZapIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import type { BotGroupMember } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"

function memberDisplayName(botId: string, members: BotGroupMember[]): string {
  const hit = members.find((m) => m.botId === botId)
  return hit?.name || hit?.handle || botId
}

/**
 * 输入框顶嵌单行实时预告条：
 * 仅在草稿显式 @ 到当前正在执行中的群成员时浮现，预览本次发送将走「中途追加」还是「排队」。
 */
export function BotGroupSteerPreviewBar({
  busyMentionedMembers,
  preferQueue,
  onTogglePreferQueue,
}: {
  busyMentionedMembers: BotGroupMember[]
  preferQueue: boolean
  onTogglePreferQueue: () => void
}) {
  if (busyMentionedMembers.length === 0) return null

  const steerable = busyMentionedMembers.filter((m) => m.canSteer === true)
  const queueOnly = busyMentionedMembers.filter((m) => m.canSteer !== true)
  const hasSteerable = steerable.length > 0

  const formatNames = (list: BotGroupMember[], max = 2) => {
    const shown = list.slice(0, max).map((m) => `@${m.name}`)
    return list.length > max ? `${shown.join("、")} 等 ${list.length} 位` : shown.join("、")
  }

  let icon: React.ReactNode
  let summaryText: string
  let barClass: string

  if (hasSteerable && preferQueue) {
    icon = <HourglassIcon className="size-3.5 shrink-0 text-muted-foreground" />
    summaryText = `已改为排队，发送后将在 ${formatNames(busyMentionedMembers)} 本轮完成后处理`
    barClass = "border-border/70 bg-muted/60 text-muted-foreground"
  } else if (hasSteerable && queueOnly.length === 0) {
    icon = <ZapIcon className="size-3.5 shrink-0 text-primary" />
    summaryText = `将向 ${formatNames(steerable)} 中途追加要求（不中断当前工作）`
    barClass = "border-primary/25 bg-primary/8 text-foreground"
  } else if (!hasSteerable && queueOnly.length > 0) {
    icon = <HourglassIcon className="size-3.5 shrink-0 text-muted-foreground" />
    summaryText = `${formatNames(queueOnly)} 暂不支持中途追加，发送后将排队等本轮完成`
    barClass = "border-border/70 bg-muted/60 text-muted-foreground"
  } else {
    icon = <ZapIcon className="size-3.5 shrink-0 text-primary" />
    summaryText = `中途追加 ${formatNames(steerable, 1)} · 排队 ${formatNames(queueOnly, 1)}`
    barClass = "border-primary/25 bg-primary/8 text-foreground"
  }

  return (
    <div
      className={cn(
        "mb-1.5 flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs transition-colors",
        barClass
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {icon}
        <span className="truncate">{summaryText}</span>
      </div>
      {hasSteerable && (
        <button
          type="button"
          onClick={onTogglePreferQueue}
          className="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10"
        >
          {preferQueue ? "恢复中途追加" : "改为本轮后排队"}
        </button>
      )}
    </div>
  )
}

interface DeliveryChip {
  key: string
  kind: "steered" | "fallback" | "queued"
  shortText: string
  fullText: string
  tooltip: string
}

/**
 * 管理员消息气泡下方的持久化投递状态微胶囊：
 * 区分「已中途追加」「正常排队」与「竞态降级自动排队」，混合多成员时最多并排显示 2 组并折叠其余。
 */
export function BotGroupMessageDeliveryBadges({
  meta,
  members,
}: {
  meta?: Record<string, unknown>
  members: BotGroupMember[]
}) {
  if (!meta) return null
  const steeredIds = Array.isArray(meta.steeredBotIds)
    ? meta.steeredBotIds.map(String).filter(Boolean)
    : []
  const busyDeferredIds = Array.isArray(meta.busyDeferredBotIds)
    ? meta.busyDeferredBotIds.map(String).filter(Boolean)
    : []
  const fallbackIds = Array.isArray(meta.steerFallbackBotIds)
    ? meta.steerFallbackBotIds.map(String).filter(Boolean)
    : []
  const fallbackSet = new Set(fallbackIds)
  const normalQueuedIds = busyDeferredIds.filter((id) => !fallbackSet.has(id))

  const chips: DeliveryChip[] = []
  for (const botId of steeredIds) {
    const name = memberDisplayName(botId, members)
    chips.push({
      key: `steer-${botId}`,
      kind: "steered",
      shortText: `追加 @${name}`,
      fullText: `已中途追加给 @${name}`,
      tooltip: "已补充至当前进行中的任务，不会重复执行",
    })
  }
  for (const botId of fallbackIds) {
    const name = memberDisplayName(botId, members)
    chips.push({
      key: `fb-${botId}`,
      kind: "fallback",
      shortText: `自动排队 @${name}`,
      fullText: `未能中途接入，已自动为 @${name} 排队`,
      tooltip: "发送瞬间对方刚好完成本轮或暂无法接入，已自动排入下一轮",
    })
  }
  for (const botId of normalQueuedIds) {
    const name = memberDisplayName(botId, members)
    chips.push({
      key: `q-${botId}`,
      kind: "queued",
      shortText: `排队 @${name}`,
      fullText: `已为 @${name} 排队`,
      tooltip: "将在对方完成本轮后按序处理",
    })
  }

  if (chips.length === 0) return null

  const singleMode = chips.length === 1
  const visibleChips = chips.slice(0, 2)
  const hiddenChips = chips.slice(2)

  const chipVariant = (kind: DeliveryChip["kind"]) => {
    if (kind === "steered") return "info" as const
    if (kind === "fallback") return "warning" as const
    return "secondary" as const
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
      {visibleChips.map((chip) => (
        <Badge
          key={chip.key}
          variant={chipVariant(chip.kind)}
          title={chip.tooltip}
          className="h-5 gap-1 px-2 text-[11px]"
        >
          {chip.kind === "steered" ? (
            <ZapIcon className="size-3 shrink-0" />
          ) : (
            <HourglassIcon className="size-3 shrink-0" />
          )}
          <span>{singleMode ? chip.fullText : chip.shortText}</span>
        </Badge>
      ))}
      {hiddenChips.length > 0 && (
        <Badge
          variant="outline"
          title={hiddenChips.map((c) => c.fullText).join("；")}
          className="h-5 px-2 text-[11px] text-muted-foreground tabular-nums"
        >
          +{hiddenChips.length}
        </Badge>
      )}
    </div>
  )
}
