import * as React from "react"
import { QuotaDetails, quotaPopoverClass } from "@/components/quota-details"
import { useQuotaSummary } from "@/lib/use-quota-summary"
import { CoinsIcon, RefreshCwIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { SidebarMenuButton } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"

/** 左侧栏模型额度浮层：自动过滤未登录与无限额度账户，每次打开同步最新状态。 */
export function QuotaPopover() {
  const [open, setOpen] = React.useState(false)
  const quota = useQuotaSummary(open)
  const { loading, load: loadQuota } = quota

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <SidebarMenuButton tooltip="模型额度" isActive={open}>
            <CoinsIcon />
            <span>模型额度</span>
          </SidebarMenuButton>
        }
      />
      <PopoverContent side="right" align="end" sideOffset={10} className={quotaPopoverClass}>
        <div className="flex items-center justify-between border-b border-border/60 px-3.5 py-2.5">
          <span className="text-xs font-semibold">模型额度</span>
          <Button
            size="xs"
            variant="ghost"
            aria-label="刷新"
            disabled={loading}
            onClick={() => loadQuota(true)}
            className="gap-1"
          >
            {loading ? <Spinner className="size-3" /> : <RefreshCwIcon className="size-3" />}
            刷新
          </Button>
        </div>

        <QuotaDetails quota={quota} />
      </PopoverContent>
    </Popover>
  )
}
