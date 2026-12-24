import { Crown, Gem, Shield, Sparkle } from "lucide-react"
import type { AccountTier } from "@/lib/account-tier"
import "./account-tier-badge.css"

const icons = { free: null, plus: Sparkle, team: Shield, pro: Gem, ultra: Crown }

export function AccountTierBadge({ tier, accountId, compact = false, title }: {
  tier: AccountTier | null
  accountId: string
  compact?: boolean
  title?: string
}) {
  if (!tier) return null
  const Icon = icons[tier.level]
  // 只设置负延迟，不为每张卡创建 JS 定时器。
  let phase = 0
  for (const char of accountId) phase = (phase * 31 + char.charCodeAt(0)) % 2801
  return (
    <span className={compact ? "account-tier account-tier-compact" : "account-tier"} data-tier={tier.level} data-i18n-ignore="true"
      title={title || tier.label} style={{ animationDelay: `-${phase}ms` }}>
      {Icon && <Icon size={compact ? 11 : 12} aria-hidden="true" />}
      <span className="truncate">{tier.label}</span>
    </span>
  )
}
