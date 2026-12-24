import {resourceWarning,type AgentSnapshot} from "@/lib/agent-resources"
import * as React from "react"
import { useI18n } from "@/lib/i18n"
import { gatewayApi, type StorageSummaryResponse } from "@/lib/gateway-api"
import { formatDiskBytes } from "@/lib/managed-workspace-root"
import { QuotaDetails, quotaPopoverClass } from "@/components/quota-details"
import { useQuotaSummary } from "@/lib/use-quota-summary"
import {
  deriveGatewayUpdatePresentation,
  refreshGatewayUpdateState,
  updateReminder,
  useGatewayUpdateState,
} from "@/lib/gateway-update-state"
import { ActivityIcon, CircleArrowUpIcon, CoinsIcon, RefreshCwIcon } from "lucide-react"
import { ServerHealthRiskList } from "@/components/server-health-risk-list"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Progress } from "@/components/ui/progress"
import { SidebarMenuButton } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { platformApi, type ServerHealthSnapshot } from "@/lib/platform-api"

export function AgentHealthRow({active,memory,onManage}:{active:boolean;memory?:number;onManage:()=>void}) {
  const {t}=useI18n()
  const [snapshot,setSnapshot]=React.useState<AgentSnapshot>()
  React.useEffect(()=>{
    if (!active) return
    const controller=new AbortController()
    void gatewayApi.getAgentResources(false,controller.signal).then(data=>{
      if (!controller.signal.aborted) setSnapshot(data)
    }).catch(()=>{if (!controller.signal.aborted) setSnapshot(undefined)})
    return ()=>controller.abort()
  },[active])
  if (!active || !snapshot || snapshot.stale || !resourceWarning(snapshot,memory)) return null
  const {runningCount,idleCount,releasableRssBytes}=snapshot.summary
  return <div className="flex items-center justify-between gap-1 text-xs">
    <span className="text-warning-foreground">{t("运行中")} {runningCount} · {t("空闲")} {idleCount} {releasableRssBytes!=null && formatDiskBytes(releasableRssBytes)}</span>
    <a className="font-medium text-primary hover:underline" href="#system/resources" onClick={onManage}>去释放</a>
  </div>
}

export function StorageHealthRow({ active, diskPercent, onManage }: { active: boolean; diskPercent?: number; onManage: () => void }) {
  const { t } = useI18n()
  const [summary, setSummary] = React.useState<StorageSummaryResponse | null>()
  React.useEffect(() => {
    if (!active) return
    let current = true
    // 只在状态页激活时读取缓存，健康快照刷新不触发存储扫描。
    void gatewayApi.getStorageSummary(false).then(
      (value) => { if (current) setSummary(value) },
      () => { if (current) setSummary(null) }
    )
    return () => { current = false }
  }, [active])

  if (!active) return null
  const warning = (summary?.reclaimableBytes ?? 0) >= 1024 ** 3 ||
    Math.max(diskPercent ?? 0, summary?.disk?.usedPercent ?? 0) >= 85
  return (
    <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
      <span className={warning ? "text-warning-foreground" : "text-muted-foreground"}>
        {summary ? <>{t("rCodex 占用")} {formatDiskBytes(summary.rcodexTotalBytes)} · {t("可清理")} {formatDiskBytes(summary.reclaimableBytes)}</> : summary === null ? t("存储信息暂不可用") : t("存储管理")}
      </span>
      <a onClick={onManage} href="#system/storage" className="font-medium text-primary hover:underline">去管理</a>
    </div>
  )
}

/** 左侧栏合并入口：收纳系统健康状态（CPU/内存/磁盘）与模型额度，异常时亮起警告提示点。 */
export function HealthQuotaPopover({ gatewayVersion }: { gatewayVersion?: string }) {
  const [open, setOpen] = React.useState(false)
  const [tab, setTab] = React.useState<"status" | "quota">("status")

  const [healthLoading, setHealthLoading] = React.useState(false)
  const [health, setHealth] = React.useState<ServerHealthSnapshot | null>(null)

  const quota = useQuotaSummary(open && tab === "quota")
  const { loading: quotaLoading, load: loadQuota } = quota

  const refreshHealth = React.useCallback(async () => {
    setHealthLoading(true)
    try {
      const snap = await platformApi.getServerHealth()
      setHealth(snap)
    } catch {
      // 忽略单次健康拉取失败
    } finally {
      setHealthLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void refreshHealth()
  }, [refreshHealth])

  React.useEffect(() => {
    if (open && tab === "status") void refreshHealth()
  }, [open, tab, refreshHealth])

  const hasRisk = Boolean(health?.risks && health.risks.length > 0)
  const disk0 = health?.disks?.[0]
  const { t, locale } = useI18n()
  const update = useGatewayUpdateState()
  const presentation = deriveGatewayUpdatePresentation({ ...update, fallbackVersion: gatewayVersion })
  const reminder = updateReminder(presentation)
  const notices = [hasRisk && t("存在系统告警"), reminder && t(reminder.title)].filter(Boolean).join(" · ")
  const label = t("状态与额度") + (notices ? locale === "en" ? ` (${notices})` : `（${notices}）` : "")
  const busy = tab === "status" ? healthLoading || update.loading : quotaLoading

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <SidebarMenuButton
            tooltip={label}
            aria-label={label}
            isActive={open}
            className="relative"
          >
            <ActivityIcon />
            <span className="mr-auto truncate group-data-[collapsible=icon]:hidden">状态与额度</span>
            {reminder && (
              <span aria-hidden="true" className="shrink-0 text-primary group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-0 group-data-[collapsible=icon]:right-0 group-data-[collapsible=icon]:rounded-full group-data-[collapsible=icon]:bg-sidebar">
                <CircleArrowUpIcon className="size-3.5!" />
              </span>
            )}
            {hasRisk && (
              <span
                aria-hidden="true"
                className="pointer-events-none size-2 shrink-0 rounded-full bg-warning group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:right-1 group-data-[collapsible=icon]:bottom-1"
              />
            )}
          </SidebarMenuButton>
        }
      />
      <PopoverContent side="right" align="end" sideOffset={10} className={`${quotaPopoverClass} max-h-[min(85dvh,var(--available-height))] overflow-y-auto`}>
        <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
          <Tabs
            value={tab}
            onValueChange={(next) => {
              if (next === "status" || next === "quota") setTab(next)
            }}
          >
            <TabsList className="h-7">
              <TabsTrigger value="status" className="gap-1 px-2 text-xs">
                <ActivityIcon className="size-3" />
                <span>系统状态</span>
                {reminder && tab === "quota" && <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />}
                {hasRisk && <span className="size-1.5 rounded-full bg-warning" />}
              </TabsTrigger>
              <TabsTrigger value="quota" className="gap-1 px-2 text-xs">
                <CoinsIcon className="size-3" />
                <span>模型额度</span>
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex items-center gap-1.5">
            {gatewayVersion && (
              <Badge variant="secondary" className="h-4 px-1.5 text-[10px] tabular-nums">
                v{gatewayVersion}
              </Badge>
            )}
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                if (tab === "quota") return void loadQuota(true)
                void refreshHealth()
                void refreshGatewayUpdateState({ silent: true })
              }}
              aria-label="刷新"
            >
              {busy ? <Spinner className="size-3" /> : <RefreshCwIcon className="size-3" />}
            </Button>
          </div>
        </div>

        {tab === "status" ? (
          <div className="flex flex-col gap-3 p-3.5">
            {reminder && (
              <section className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-primary/20 bg-primary/5 p-2.5">
                <div className="flex items-center gap-1.5 text-xs font-medium">
                  <CircleArrowUpIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                  <span className="truncate">{t(reminder.title)}</span>
                  <a href="#system/runtime" onClick={() => setOpen(false)}
                    className="ml-auto shrink-0 rounded-sm text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                    {t(reminder.link)}
                  </a>
                </div>
                {reminder.highlights.length ? (
                  <ul className="flex list-disc flex-col gap-0.5 pl-4 text-[11px] leading-relaxed text-muted-foreground">
                    {reminder.highlights.map((item, index) => (
                      <li key={index}><span className="line-clamp-2 wrap-anywhere">{item}</span></li>
                    ))}
                  </ul>
                ) : reminder.title !== presentation.statusText && (
                  <p className="line-clamp-2 text-[11px] text-muted-foreground">{t(presentation.statusText)}</p>
                )}
              </section>
            )}
            {healthLoading && !health ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : health ? (
              <>
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">CPU</span>
                    <span className="tabular-nums">
                      {(health.cpu?.usagePercent ?? 0).toFixed(1)}%
                    </span>
                  </div>
                  <Progress value={Math.min(100, health.cpu?.usagePercent ?? 0)} />
                </div>

                {health.memory && (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">内存</span>
                      <span className="tabular-nums">{health.memory.usedPercent.toFixed(1)}%</span>
                    </div>
                    <Progress value={Math.min(100, health.memory.usedPercent)} />
                  </div>
                )}

                {disk0 && (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">磁盘</span>
                      <span className="tabular-nums">{disk0.usedPercent.toFixed(1)}%</span>
                    </div>
                    <Progress value={Math.min(100, disk0.usedPercent)} />
                  </div>
                )}
              </>
            ) : (
              <span className="text-xs text-muted-foreground">暂无监控数据</span>
            )}
            <AgentHealthRow active={open && tab === "status"} memory={health?.memory?.usedPercent} onManage={() => setOpen(false)} />
            <StorageHealthRow active={open && tab === "status"} diskPercent={disk0?.usedPercent} onManage={() => setOpen(false)} />
            {health && <ServerHealthRiskList risks={health.risks} />}
          </div>
        ) : (
          <QuotaDetails quota={quota} />
        )}
      </PopoverContent>
    </Popover>
  )
}
