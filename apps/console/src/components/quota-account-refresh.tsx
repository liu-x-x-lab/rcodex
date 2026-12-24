import * as React from "react"
import { RefreshCwIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"
import type { QuotaSummaryItem } from "@/lib/platform-api"
import { canRefreshAccount } from "@/lib/quota-controller"
import {
  getQuotaCacheState,
  getQuotaItemKey,
  quotaItemError,
  resolveQuotaAccountDisplay,
} from "@/lib/quota-summary"

interface Props {
  item?: QuotaSummaryItem
  deadlines: ReadonlyMap<string, number>
  refreshAccount: (item: QuotaSummaryItem) => void
  starting: boolean
}

export function QuotaAccountRefresh({
  item,
  deadlines,
  refreshAccount,
  starting,
}: Props) {
  if (!item || !canRefreshAccount(item)) return null
  return (
    <RefreshButton
      key={getQuotaItemKey(item) + ":" + deadlines.get(getQuotaItemKey(item))}
      item={item}
      deadline={deadlines.get(getQuotaItemKey(item)) ?? 0}
      onRefresh={refreshAccount}
      starting={starting}
    />
  )
}

function RefreshButton({
  item,
  deadline,
  onRefresh,
  starting,
}: {
  item: QuotaSummaryItem
  deadline: number
  onRefresh: Props["refreshAccount"]
  starting: boolean
}) {
  const { t } = useI18n()
  const [now, setNow] = React.useState(Date.now)
  React.useEffect(() => {
    if (!deadline) return
    const id = window.setInterval(() => {
      const time = Date.now()
      setNow(time)
      if (time >= deadline) window.clearInterval(id)
    }, 1000)
    return () => window.clearInterval(id)
  }, [deadline])
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000))
  const loading = getQuotaCacheState(item).refreshing
  const action = t(
    loading ? "刷新中" : quotaItemError(item) ? "重试" : "刷新额度"
  )
  const label =
    action + " · " + resolveQuotaAccountDisplay(item, 0).accountLabel
  return (
    <Button
      type="button"
      variant="ghost"
      size={seconds ? "xs" : "icon-xs"}
      aria-label={seconds ? label + " · " + seconds + "s" : label}
      title={label}
      disabled={starting || loading || seconds > 0}
      onClick={() => onRefresh(item)}
    >
      {seconds ? (
        <span className="tabular-nums">{seconds}s</span>
      ) : (
        <RefreshCwIcon className={loading ? "size-3 animate-spin" : "size-3"} />
      )}
    </Button>
  )
}
