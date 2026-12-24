import { ItemGroup, Item, ItemSeparator } from "@/components/ui/item"
import { Empty } from "@/components/ui/empty"
import * as React from "react"
import { RefreshCwIcon, ShieldCheckIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { getConsoleDateLocale } from "@/lib/i18n"
import {
  formatPluginCapabilityLabel,
  isHighRiskPluginCapability,
  pluginsApi,
  type PluginAuditEntry,
  type PluginView,
} from "@/lib/plugins-api"

interface PluginAuditDialogProps {
  plugin: PluginView | null
  onOpenChange: (open: boolean) => void
}

function formatAuditTime(raw?: string): string {
  if (!raw) return "—"
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return raw
  return d.toLocaleString(getConsoleDateLocale(), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

function statusBadge(status?: string): { label: string; variant: "secondary" | "destructive" | "warning" } {
  if (status === "denied") return { label: "已拒绝", variant: "warning" }
  if (status === "error") return { label: "异常", variant: "destructive" }
  return { label: "通过", variant: "secondary" }
}

/** 插件权限与审计抽屉：展示声明权限清单与近期敏感能力调用记录。 */
export function PluginAuditDialog({ plugin, onOpenChange }: PluginAuditDialogProps) {
  const [loading, setLoading] = React.useState(false)
  const [entries, setEntries] = React.useState<PluginAuditEntry[]>([])
  const [error, setError] = React.useState("")

  const loadAudit = React.useCallback(async (pluginId: string) => {
    setLoading(true)
    setError("")
    try {
      const resp = await pluginsApi.getAuditLogs(pluginId)
      setEntries(Array.isArray(resp.entries) ? resp.entries : [])
    } catch (err) {
      setEntries([])
      setError(err instanceof Error ? err.message : "暂无法读取审计记录")
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    if (!plugin) {
      setEntries([])
      setError("")
      return
    }
    void loadAudit(plugin.id)
  }, [plugin, loadAudit])

  const caps = plugin?.declaredCapabilities ?? []
  const allowlist = plugin?.networkEgressAllowlist

  return (
    <Sheet
      open={Boolean(plugin)}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false)
      }}
    >
      <SheetContent className="tonal-form bg-background flex w-full flex-col sm:max-w-[440px]">
        <SheetHeader className="border-b border-border/60 pb-3">
          <SheetTitle className="flex items-center gap-2 text-base">
            <ShieldCheckIcon className="size-4 text-primary" />
            <span>权限与审计 · {plugin?.name || plugin?.id}</span>
          </SheetTitle>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden px-4 py-4">
          <div className="flex flex-col gap-2">
            <div className="text-xs font-medium text-foreground">已声明访问权限</div>
            {caps.length === 0 ? (
              <div className="rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                未声明敏感系统权限（仅包含只读界面或说明内容）。
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {caps.map((cap) => (
                  <Badge
                    key={cap}
                    variant={isHighRiskPluginCapability(cap) ? "warning" : "secondary"}
                    className="h-5 px-2 text-[11px] font-normal"
                  >
                    {formatPluginCapabilityLabel(cap, allowlist)}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">近期审计记录</span>
              {plugin && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={loading}
                  onClick={() => void loadAudit(plugin.id)}
                >
                  <RefreshCwIcon data-icon="inline-start" />
                  刷新
                </Button>
              )}
            </div>

            {loading ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-12 w-full rounded-lg" />
                <Skeleton className="h-12 w-full rounded-lg" />
              </div>
            ) : error ? (
              <div className="rounded-lg bg-muted/60 px-3 py-4 text-center text-xs text-muted-foreground">
                {error}
              </div>
            ) : entries.length === 0 ? (
              <Empty className="tonal-surface border-0 rounded-lg px-3 py-8 text-center text-xs text-muted-foreground">
                暂无敏感操作审计记录
              </Empty>
            ) : (
              <ScrollArea className="min-h-0 flex-1 pr-2">
                <ItemGroup className="tonal-surface gap-0 rounded-xl px-4">
                  {entries.slice(0, 100).map((entry, idx) => {
                    const badge = statusBadge(entry.status)
                    return (
                      <div role="listitem" key={entry.id || `${entry.timestamp}-${idx}`}>
                        {idx > 0 && <ItemSeparator className="my-0 bg-border/45" />}
                        <Item className="flex-col items-stretch gap-1 border-0 px-0 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">{entry.action}</span>
                            <div className="flex items-center gap-1.5">
                              <Badge variant={badge.variant} className="h-4 px-1.5 text-[10px]">
                                {badge.label}
                              </Badge>
                              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                                {formatAuditTime(entry.timestamp)}
                              </span>
                            </div>
                          </div>
                          {entry.capability && (
                            <div className="text-[11px] text-muted-foreground">
                              涉及权限：{formatPluginCapabilityLabel(entry.capability, allowlist)}
                            </div>
                          )}
                          {entry.detail && (
                            <div className="break-all text-[11px] text-muted-foreground">
                              {entry.detail}
                            </div>
                          )}
                        </Item>
                      </div>
                    )
                  })}
                </ItemGroup>
              </ScrollArea>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
