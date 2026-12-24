import * as React from "react"
import { ActivityIcon, RefreshCwIcon } from "lucide-react"
import { ServerHealthRiskList } from "@/components/server-health-risk-list"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Progress } from "@/components/ui/progress"
import { SidebarMenuButton } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { platformApi, type ServerHealthSnapshot } from "@/lib/platform-api"

/** 左侧栏系统状态快捷浮层：无需切页即可查看 CPU / 内存 / 磁盘与 Gateway 版本。 */
export function StatusPopover({ gatewayVersion }: { gatewayVersion?: string }) {
  const [open, setOpen] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [health, setHealth] = React.useState<ServerHealthSnapshot | null>(null)

  const refresh = React.useCallback(async () => {
    setLoading(true)
    try {
      const snap = await platformApi.getServerHealth()
      setHealth(snap)
    } catch {
      // 忽略单次拉取失败
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    if (open) refresh()
  }, [open, refresh])

  const disk0 = health?.disks?.[0]

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <SidebarMenuButton tooltip="系统状态" isActive={open}>
            <ActivityIcon />
            <span>系统状态</span>
          </SidebarMenuButton>
        }
      />
      <PopoverContent side="right" align="end" sideOffset={10} className="w-72 p-0">
        <div className="flex items-center justify-between border-b border-border/60 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold">系统状态</span>
            {gatewayVersion && (
              <Badge variant="secondary" className="h-4 px-1.5 text-[10px] tabular-nums">
                v{gatewayVersion}
              </Badge>
            )}
          </div>
          <Button size="xs" variant="ghost" disabled={loading} onClick={refresh}>
            {loading ? <Spinner className="size-3" /> : <RefreshCwIcon className="size-3" />}
          </Button>
        </div>

        <div className="flex flex-col gap-3 p-3.5">
          {loading && !health ? (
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

              <ServerHealthRiskList risks={health.risks} />
            </>
          ) : (
            <span className="text-xs text-muted-foreground">暂无监控数据</span>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
