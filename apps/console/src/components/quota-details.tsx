import * as React from "react"
import { CoinsIcon } from "lucide-react"
import { QuotaItemCooldownRow } from "@/components/account-cooldown-controls"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { QuotaAccountRefresh } from "@/components/quota-account-refresh"
import { AccountTierBadge } from "@/components/account-tier-badge"
import { SubscriptionExpiryLabel } from "@/components/subscription-expiry-label"
import { formatSubscriptionExpiry } from "@/lib/subscription-expiry"
import { resolveAccountTier } from "@/lib/account-tier"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { useI18n } from "@/lib/i18n"
import type { QuotaSummaryItem } from "@/lib/platform-api"
import { clampQuotaPercent, getRemainingQuotaVariant } from "@/lib/quota-meter"
import {
  activeFirstQuotaItems, formatQuotaCheckedAgo, formatQuotaMoney, formatQuotaResetTime,
  getQuotaCacheState, getQuotaItemKey, quotaItemError, resolveAntigravityBucketLabel, resolveQuotaAccountDisplay,
  resolveQuotaEntitlementBadge, resolveRateLimitWindowLabel, sortAntigravityQuotaBuckets,
} from "@/lib/quota-summary"
import type { useQuotaSummary } from "@/lib/use-quota-summary"
import { cn } from "@/lib/utils"

export const quotaPopoverClass = "w-88 max-w-[calc(100vw-16px)] rounded-xl border border-border/80 bg-popover p-0 shadow-lg ring-0"

// 非会员计费方式和服务元数据不能触发套餐特效。
const nonTier = /^(unknown|none|n\/a|unset|api|payg|codex|agy|balance|余额|未就绪|v?\d+\.\d+(?:\.\d+)?(?:[-+].*)?)$/i

function quotaPlan(item: QuotaSummaryItem) {
  if (item.kind !== "antigravity" && item.kind !== "rate-limits") return
  const tier = item.kind === "antigravity" ? item.antigravity?.tierName?.trim() : undefined
  return [tier, item.snapshot?.planType?.trim()].find(value => value && !nonTier.test(value))
}

function QuotaMeter({ label, value, resetAt }: { label: string; value?: number; resetAt?: string | number }) {
  if (value === undefined || !Number.isFinite(value)) return null
  const remaining = clampQuotaPercent(value)
  const reset = formatQuotaResetTime(resetAt)
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-[11px]">
        <span className="truncate text-muted-foreground">{label}</span>
        <span className={cn("shrink-0 font-medium tabular-nums", remaining <= 10
          ? "font-semibold text-destructive-foreground" : remaining <= 30 ? "text-warning-foreground" : "text-foreground")}>
          {remaining}%
        </span>
        <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
          {reset ? `重置 ${reset}` : remaining === 100 ? "满额" : ""}
        </span>
      </div>
      <Progress aria-label={label} value={remaining} variant={getRemainingQuotaVariant(remaining)}
        className="[&_[data-slot=progress-track]]:bg-foreground/10" />
    </div>
  )
}

function QuotaReadings({ item }: { item: QuotaSummaryItem }) {
  const { isEnglish } = useI18n()
  const { snapshot, antigravity } = item
  if (item.kind === "balance" && snapshot) {
    const money = (value?: number) => formatQuotaMoney(value, snapshot.unit, snapshot.unitSymbol)
    return <div className="text-xs font-medium tabular-nums">
      <span>余额</span> {money(snapshot.remaining)}{snapshot.limit != null && ` / ${money(snapshot.limit)}`}
    </div>
  }
  if (item.kind === "antigravity") {
    const groups = antigravity?.groups || []
    if (groups.length) return groups.map((group, index) => (
      <div key={index} className={cn("flex flex-col gap-1.5", index > 0 && "border-t border-border/45 pt-2")}>
        {groups.length > 1 && group.name && (
          <span className="truncate text-[11px] font-medium text-muted-foreground/90">{group.name}</span>
        )}
        {sortAntigravityQuotaBuckets(group.buckets || []).map((bucket, position) => (
          <QuotaMeter key={position} label={resolveAntigravityBucketLabel(bucket, isEnglish)}
            value={bucket.remainingPercent} resetAt={bucket.resetTime} />
        ))}
      </div>
    ))
  } else if (snapshot?.windows?.length) {
    return snapshot.windows.map((win, index) => (
      <QuotaMeter key={index} label={resolveRateLimitWindowLabel(win, isEnglish, item.providerType)}
        value={win.usedPercent == null ? undefined : 100 - win.usedPercent} resetAt={win.resetsAt} />
    ))
  }
  if (getQuotaCacheState(item).refreshing || quotaItemError(item)) return null
  return <span className="text-[11px] text-muted-foreground">{antigravity?.note || "已登录，暂无窗口限额数据"}</span>
}

export function QuotaDetails({ quota, selectedProviderId }: {
  quota: ReturnType<typeof useQuotaSummary>
  selectedProviderId?: string
}) {
  const { items, loading, error, load } = quota
  const { isEnglish } = useI18n()
  const visible = React.useMemo(() => activeFirstQuotaItems(items), [items])
  const counts = {
    antigravityCount: visible.filter(item => item.kind === "antigravity").length,
    codexCount: visible.filter(item => item.kind === "rate-limits").length,
  }
  const target = visible.length > 1 ? visible.find(item => item.providerId === selectedProviderId) : undefined
  const selected = React.useRef<HTMLDivElement>(null)
  const targetKey = target && getQuotaItemKey(target)
  React.useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" })
  }, [targetKey])
  return (
    <ScrollArea className="max-h-[min(420px,65vh)]" viewportClassName="p-2.5">
      <div className="flex min-w-0 flex-col gap-2.5">
        {error && visible.length > 0 && (
          <div role="alert" className="rounded-md border border-warning-border bg-warning-soft px-2.5 py-1.5 text-[11px] text-warning-foreground">
            刷新失败，当前展示缓存数据
          </div>
        )}
        {loading && !visible.length ? (
          <><Skeleton className="h-24 w-full rounded-lg" /><Skeleton className="h-24 w-full rounded-lg" /></>
        ) : !visible.length ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-muted-foreground">
            <CoinsIcon className="size-5" /><span>{error || "当前没有可展示的模型额度"}</span>
            <Button size="xs" variant="outline" onClick={() => load(true)}>{error ? "重新获取" : "刷新"}</Button>
          </div>
        ) : visible.map(item => {
          const { itemKey, accountLabel, isActive } = resolveQuotaAccountDisplay(item, counts)
          const rawPlan = quotaPlan(item)
          const tier = resolveAccountTier(rawPlan)
          const neutral = item.kind === "balance"
            ? resolveQuotaEntitlementBadge({ providerId: item.providerId, kind: "balance" }, isEnglish)
            : item.kind === "rate-limits" && /^(api|payg)$/i.test(item.snapshot?.planType?.trim() ?? "")
              ? resolveQuotaEntitlementBadge(item, isEnglish)
              : null
          const cache = getQuotaCacheState(item)
          const ago = formatQuotaCheckedAgo(cache.checkedAt)
          const failure = quotaItemError(item)
          const expiry =
            item.kind === "rate-limits"
              ? formatSubscriptionExpiry(item.snapshot?.subscriptionActiveUntil, { isEnglish })
              : null
          return (
            <div key={itemKey} ref={target === item ? selected : null} data-quota-provider={item.providerId}
              className={cn("flex min-w-0 scroll-my-2.5 flex-col gap-2 rounded-lg border p-3 transition-colors",
                isActive && tier?.level === "ultra" && "overflow-hidden account-tier-active",
                target === item ? "border-primary/40 bg-muted/65 dark:bg-card/85" : "border-border/60 bg-muted/45")}>
              <div className="flex items-center gap-1.5">
                <ModelBrandIcon provider={item.providerType || item.kind} providerLabel={item.providerName || item.providerId} size={15} />
                <span className="min-w-0 flex-1 truncate text-xs font-semibold">{item.providerName || item.providerId}</span>
                {tier && <AccountTierBadge compact tier={tier} title={rawPlan} accountId={itemKey} />}
                {neutral && <span title={neutral.fullLabel} data-i18n-ignore={neutral.i18nIgnore || undefined}
                  className="max-w-24 shrink-0 truncate rounded-full bg-secondary px-2 text-xs font-medium leading-5 text-secondary-foreground">
                  {neutral.label}
                </span>}
                <QuotaAccountRefresh item={item} {...quota} />
              </div>
              {(accountLabel || isActive || expiry) && <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
                {accountLabel && <span className="truncate" title={accountLabel}>{accountLabel}</span>}
                {expiry && (
                  <>
                    {accountLabel && expiry.tone === "normal" && <span aria-hidden="true">·</span>}
                    <SubscriptionExpiryLabel
                      iso={item.snapshot?.subscriptionActiveUntil}
                      isEnglish={isEnglish}
                      className="text-[11px]"
                    />
                  </>
                )}
                {isActive && <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-success-foreground">
                  <span className="size-1.5 rounded-full bg-success" />当前生效
                </span>}
              </div>}
              <QuotaItemCooldownRow item={item} onCleared={() => load(false)} />
              {failure && <p className="text-[11px] break-words text-destructive-foreground">{failure}</p>}
              <QuotaReadings item={item} />
              {(ago || cache.refreshing || cache.stale) && (
                <div className="flex justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
                  <span>{ago ? <><span>更新于 </span>{ago}</> : cache.stale ? "缓存快照" : ""}</span>
                  <span>{cache.refreshing ? "刷新中" : cache.stale ? "待刷新" : ""}</span>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </ScrollArea>
  )
}
