import * as React from "react"
import { Clock3Icon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import {
  platformApi,
  type AccountCooldownView,
  type FailoverSelectionStrategy,
  type QuotaSummaryItem,
} from "@/lib/platform-api"
import {
  formatAccountCooldownBadge,
  getQuotaAccountId,
  resolveQuotaCooldowns,
} from "@/lib/quota-summary"
import { cn } from "@/lib/utils"

const FAILOVER_STRATEGY_OPTIONS: ReadonlyArray<{ value: FailoverSelectionStrategy; label: string }> = [
  { value: "most-remaining", label: "剩余最多" },
  { value: "earliest-reset", label: "最快重置" },
]

/**
 * 面板顶部开关：仅在多账号已登录时显示，严禁叠加冗余过程性副标题。
 * 传入 `onStrategyChange` 且开关开启时，追加一行选号策略（后端未回显策略的旧版本不显示）。
 */
export function AutoFailoverToggleRow({
  enabled,
  busy = false,
  disabled = false,
  onToggle,
  strategy,
  onStrategyChange,
}: {
  enabled: boolean
  busy?: boolean
  disabled?: boolean
  onToggle: (nextEnabled: boolean) => void
  strategy?: FailoverSelectionStrategy
  onStrategyChange?: (nextStrategy: FailoverSelectionStrategy) => void
}) {
  const layoutId = React.useId()
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/85 bg-background/60 px-3 py-2">
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="text-xs font-medium text-foreground">额度受限自动切号</span>
        <div className="flex items-center gap-2">
          {busy && <Spinner className="size-3 text-muted-foreground" />}
          <Switch
            size="sm"
            checked={enabled}
            disabled={disabled || busy}
            onCheckedChange={(checked) => onToggle(checked === true)}
            aria-label="额度受限自动切号"
          />
        </div>
      </label>
      {enabled && strategy && onStrategyChange && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">切号时优先</span>
          <SegmentedControl
            aria-label="切号时优先"
            size="xs"
            layoutId={`failover-strategy-${layoutId}`}
            value={strategy}
            disabled={disabled || busy}
            onValueChange={onStrategyChange}
            options={FAILOVER_STRATEGY_OPTIONS}
          />
        </div>
      )}
    </div>
  )
}

/** 轻量冷却倒计时徽标与「解除冷却」快捷操作（供账号槽位与额度浮层复用）。 */
export function AccountCooldownBadges({
  cooldowns,
  clearingScopeKey,
  disabled = false,
  compact = false,
  onClearCooldown,
}: {
  cooldowns: AccountCooldownView[]
  clearingScopeKey?: string | null
  disabled?: boolean
  compact?: boolean
  onClearCooldown: (scopeKey: string) => void
}) {
  const { isEnglish } = useI18n()
  if (cooldowns.length === 0) return null

  return (
    <div className={cn("flex flex-col gap-1.5", compact ? "mt-0.5" : "mt-2")}>
      {cooldowns.map((cooldown) => {
        const scopeKey = cooldown.scopeKey?.trim() || "*"
        const clearing = clearingScopeKey === scopeKey || clearingScopeKey === "__any__"
        const label = formatAccountCooldownBadge(cooldown, { isEnglish })

        return (
          <div
            key={scopeKey}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning-border/75 bg-warning-soft/70 px-2.5 py-1 text-[11px] text-warning-foreground"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5 tabular-nums">
              <Clock3Icon className="size-3 shrink-0" />
              <span className="whitespace-normal break-words font-medium" data-i18n-ignore="true">
                {label}
              </span>
            </span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={disabled || clearing}
              onClick={() => onClearCooldown(scopeKey)}
              className="h-5.5 px-1.5 text-[11px] font-medium text-warning-foreground hover:bg-warning-soft hover:text-warning-foreground"
            >
              {clearing && <Spinner className="size-2.5" />}
              <span>解除冷却</span>
            </Button>
          </div>
        )
      })}
    </div>
  )
}

/** 顶栏/侧栏额度浮层共用的单卡冷却提示与「解除冷却」操作条。 */
export function QuotaItemCooldownRow({
  item,
  onCleared,
}: {
  item: QuotaSummaryItem
  onCleared?: () => void
}) {
  const [clearingScopeKey, setClearingScopeKey] = React.useState<string | null>(null)
  const cooldowns = resolveQuotaCooldowns(item)
  if (cooldowns.length === 0) return null

  const accountId = getQuotaAccountId(item) || "default"
  const isAntigravity = item.kind === "antigravity" || item.providerType === "antigravity"

  async function handleClear(scopeKey: string) {
    if (clearingScopeKey) return
    setClearingScopeKey(scopeKey)
    try {
      if (isAntigravity) {
        await platformApi.clearAntigravityCooldown(item.providerId, accountId, scopeKey)
      } else {
        await platformApi.clearCodexCooldown(item.providerId, accountId, scopeKey)
      }
      toast.add({ title: "已解除该账号冷却状态", type: "success" })
      onCleared?.()
    } catch (err) {
      toast.add({
        title: "解除冷却失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setClearingScopeKey(null)
    }
  }

  return (
    <AccountCooldownBadges
      cooldowns={cooldowns}
      clearingScopeKey={clearingScopeKey}
      compact
      onClearCooldown={(scopeKey) => void handleClear(scopeKey)}
    />
  )
}
