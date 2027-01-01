import * as React from "react"
import {
  CoinsIcon,
  AlertCircleIcon,
  RefreshCwIcon,
} from "lucide-react"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { StatusBarPluginStrip } from "@/components/plugins/plugin-placement-slots"
import { QuotaDetails, quotaPopoverClass } from "@/components/quota-details"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { useQuotaSummary } from "@/lib/use-quota-summary"
import { usePluginHost } from "@/lib/plugin-slot-registry"
import { buildQuotaStatusChips, quotaChipProgressRemaining, quotaRowLayout, prioritizeQuotaChips, quotaChipText, type QuotaChipLevel, type QuotaStatusChip } from "@/lib/quota-status-bar-model"
import { formatQuotaCheckedAgo } from "@/lib/quota-summary"
import { useI18n } from "@/lib/i18n"

function QuotaChipButton({ chip, level, onSelect }: { chip: QuotaStatusChip; level: QuotaChipLevel; onSelect: () => void }) {
  const barRemaining = quotaChipProgressRemaining(chip)
  const tooltipText = chip.windows.length > 0
    ? chip.windows.map((window) => `${window.label}: ${window.remaining}%${window.resetText ? ` · ${window.resetText}` : ""}`).join("\n")
    : chip.balance || "额度窗口"
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className={`h-6 shrink-0 gap-1.5 rounded-[5px] border px-1.5 text-[11px] border-transparent text-muted-foreground hover:bg-accent/70 hover:text-foreground ${chip.stale ? "opacity-80" : ""}`}
              aria-label={`${chip.label} 剩余 ${quotaChipText(chip, "minimal")}，点击查看额度详情`}
              onClick={onSelect}
            />
          }
        >
          <ModelBrandIcon provider={chip.providerId} providerLabel={chip.label} size={14} />
          {level === "detailed" && <span className="sr-only">{chip.label}</span>}
          {level !== "minimal" && barRemaining !== undefined && (
            <span className={`overflow-hidden rounded-full bg-muted-foreground/15 ${level === "detailed" ? "h-[5px] w-9" : "h-1 w-7"}`}>
              <span
                className={`block h-full rounded-full ${chip.variant === "danger" ? "bg-destructive" : chip.variant === "warning" ? "bg-warning" : "bg-current"}`}
                style={{ width: `${barRemaining}%` }}
              />
            </span>
          )}
          <span className="tabular-nums">{quotaChipText(chip, level)}</span>
          {level !== "minimal" && chip.count > 1 && <span className="text-[10px] text-muted-foreground">×{chip.count}</span>}
        </PopoverTrigger>
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="whitespace-pre-line">{chip.label}{tooltipText ? `\n${tooltipText}` : ""}</TooltipContent>
    </Tooltip>
  )
}

export function StatusBarUsageArea({ enabled = true, quota, refreshRef }: { enabled?: boolean; quota: ReturnType<typeof useQuotaSummary>; refreshRef?: React.MutableRefObject<(() => void) | null> }) {
  const [open, setOpen] = React.useState(false)
  const [layout, setLayout] = React.useState(() => quotaRowLayout(0))
  const layoutRef = React.useRef(layout)
  const stepCountRef = React.useRef(0)
  const rafRef = React.useRef<number | null>(null)
  const { level, max } = layout
  const containerRef = React.useRef<HTMLDivElement>(null)
  const rowRef = React.useRef<HTMLDivElement>(null)
  const { items, loading, starting, error, load } = quota
  const [selectedProviderId, setSelectedProviderId] = React.useState<string>()
  const { isEnglish } = useI18n()
  const chips = React.useMemo(() => buildQuotaStatusChips(items, isEnglish), [items, isEnglish])
  const visible = React.useMemo(() => prioritizeQuotaChips(chips, max), [chips, max])
  const selectedChip = selectedProviderId ? chips.find(chip => chip.providerId === selectedProviderId) : undefined
  React.useLayoutEffect(() => {
    layoutRef.current = layout
  }, [layout])
  React.useLayoutEffect(() => {
    if (!enabled || !containerRef.current) return
    const next = quotaRowLayout(containerRef.current.getBoundingClientRect().width)
    layoutRef.current = next
    setLayout((prev) => (prev.width === next.width && prev.index === next.index ? prev : next))
  }, [enabled, chips])
  React.useLayoutEffect(() => {
    const container = containerRef.current
    const row = rowRef.current
    if (!enabled || !container || !row || !chips.length) return
    // 单帧内档位收敛最多步进 2 次，避免临界宽度反复切档击穿全局 root 边界。
    const MAX_QUOTA_LAYOUT_STEPS_PER_FRAME = 2
    const measure = () => {
      if (stepCountRef.current >= MAX_QUOTA_LAYOUT_STEPS_PER_FRAME) return
      const available = container.getBoundingClientRect().width
      const required = row.getBoundingClientRect().width
      const current = layoutRef.current
      const next = quotaRowLayout(available, current, required)
      if (current.width !== next.width || current.index !== next.index) {
        stepCountRef.current += 1
        layoutRef.current = next
        setLayout((prev) => (prev.width === next.width && prev.index === next.index ? prev : next))
      }
    }
    const scheduleMeasure = () => {
      if (rafRef.current !== null) return
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null
        stepCountRef.current = 0
        measure()
      })
    }
    scheduleMeasure()
    if (typeof ResizeObserver !== "function") {
      return () => {
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current)
          rafRef.current = null
        }
        stepCountRef.current = 0
      }
    }
    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(container)
    observer.observe(row)
    return () => {
      observer.disconnect()
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
      stepCountRef.current = 0
    }
  }, [enabled, chips])
  React.useEffect(() => {
    if (!refreshRef) return
    refreshRef.current = () => load(true)
    return () => { refreshRef.current = null }
  }, [load, refreshRef])
  if (!enabled) return null
  return <Popover open={open} onOpenChange={setOpen}>
    <div ref={containerRef} className="min-w-0 flex-1 overflow-hidden">
      <div ref={rowRef} className="flex w-max items-center gap-1">
      {starting && chips.length === 0 ? (
        <><Skeleton className="h-4 w-20 rounded-[5px]" /><Skeleton className="h-4 w-16 rounded-[5px]" /></>
      ) : error && !items?.length ? (
        <PopoverTrigger render={<Button type="button" size="xs" variant="ghost" className="h-5 shrink-0 gap-1 rounded-[5px] px-1.5 text-[11px] text-muted-foreground" aria-label="额度暂不可用"><AlertCircleIcon className="size-3" />额度暂不可用</Button>} />
      ) : chips.length === 0 ? (
        <PopoverTrigger render={<Button type="button" size="xs" variant="ghost" className="h-5 shrink-0 gap-1 rounded-[5px] px-1.5 text-[11px] text-muted-foreground" aria-label="模型额度"><CoinsIcon className="size-3" />模型额度</Button>} />
      ) : (
        <>
          {visible.visible.map((chip) => {
            return <QuotaChipButton key={chip.providerId} chip={chip} level={level} onSelect={() => setSelectedProviderId(chip.providerId)} />
          })}
          {visible.hidden.length > 0 && <PopoverTrigger render={<Button type="button" size="xs" variant="ghost" className="h-5 shrink-0 rounded-[5px] px-1.5 text-[11px] text-muted-foreground" onClick={() => setSelectedProviderId(undefined)} aria-label={`还有 ${visible.hidden.length} 个模型额度`}>+{visible.hidden.length}</Button>} />}
        </>
      )}
      <Tooltip><TooltipTrigger render={<Button type="button" size="icon-xs" variant="ghost" className="size-5 shrink-0 rounded-[5px]" aria-label="刷新额度" aria-busy={loading} disabled={loading} onClick={() => load(true)}><RefreshCwIcon className={`size-3 ${loading ? "animate-spin" : ""}`} /></Button>} /><TooltipContent>更新于 {items?.[0]?.checkedAt ? formatQuotaCheckedAgo(items[0].checkedAt) : "暂无更新时间"}</TooltipContent></Tooltip>
      </div>
    </div>
    <PopoverContent side="top" align="start" sideOffset={6} className={quotaPopoverClass}>
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5"><div className="flex min-w-0 items-center gap-2 text-xs font-semibold"><span className="truncate">{selectedChip ? selectedChip.label : "模型额度"}</span>{selectedChip && <Button size="xs" variant="ghost" className="h-5 px-1.5 text-[11px] font-normal text-muted-foreground" onClick={() => setSelectedProviderId(undefined)}>显示全部渠道</Button>} {loading && <><Spinner className="size-2.5" /><span className="text-[11px] font-normal text-muted-foreground">同步中</span></>}</div><Button size="xs" variant="ghost" disabled={loading} onClick={() => load(true)} className="gap-1"><RefreshCwIcon className={loading ? "size-3 animate-spin" : "size-3"} />刷新</Button></div>
      <QuotaDetails quota={quota} selectedProviderId={selectedProviderId} />
      <span className="sr-only" aria-live="polite">{loading ? "正在同步额度" : "额度已更新"}</span>
    </PopoverContent>
  </Popover>
}

export function AppStatusBar({ enabled = true, rightSlot }: { enabled?: boolean; rightSlot?: React.ReactNode }) {
  const host = usePluginHost()
  const hasPlugins = Boolean(host?.statusBarPanels.length)
  const refreshRef = React.useRef<(() => void) | null>(null)
  const quota = useQuotaSummary(enabled)
  if (!enabled && !hasPlugins && !rightSlot) return null
  const plugins = <>{hasPlugins && <StatusBarPluginStrip />}{rightSlot}</>
  return <div role="region" aria-label="状态栏" className="flex h-7 w-full shrink-0 items-center gap-2 bg-sidebar/75 px-2.5 text-[11px] leading-none text-muted-foreground select-none whitespace-nowrap"><div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden"><StatusBarUsageArea enabled={enabled} quota={quota} refreshRef={refreshRef} /></div><div className="flex min-w-0 max-w-[40%] shrink-0 items-center gap-1">{enabled && (hasPlugins || rightSlot) && <span aria-hidden="true" className="mx-0.5 h-3 w-px shrink-0 bg-border/80" />}{plugins}</div></div>
}
