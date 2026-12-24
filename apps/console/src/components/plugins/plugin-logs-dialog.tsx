import * as React from "react"
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { getConsoleDateLocale } from "@/lib/i18n"
import {
  formatPluginEventLabel,
  type PluginHookLogEntry,
  type PluginView,
} from "@/lib/plugins-api"

interface PluginLogsDialogProps {
  plugin: PluginView | null
  refreshing?: boolean
  resetting?: boolean
  onOpenChange: (open: boolean) => void
  onRefresh: () => void
  onResetCircuit: (plugin: PluginView) => void
}

function formatLogTime(raw?: string): string {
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

function isFailedLog(entry: PluginHookLogEntry): boolean {
  return entry.status === "error" || entry.status === "failed" || entry.status === "timeout"
}

function statusBadgeMeta(status: string): {
  label: string
  variant: "secondary" | "destructive" | "outline"
} {
  if (status === "success") return { label: "成功", variant: "secondary" }
  if (status === "timeout") return { label: "超时", variant: "destructive" }
  return { label: "失败", variant: "destructive" }
}

export function PluginLogsDialog({
  plugin,
  refreshing = false,
  resetting = false,
  onOpenChange,
  onRefresh,
  onResetCircuit,
}: PluginLogsDialogProps) {
  const [onlyFailed, setOnlyFailed] = React.useState(false)
  const [clearedKeys, setClearedKeys] = React.useState<Record<string, number>>({})

  React.useEffect(() => {
    if (!plugin) setOnlyFailed(false)
  }, [plugin])

  const allLogs = plugin?.recentLogs ?? []
  const clearedCount = plugin ? (clearedKeys[plugin.id] ?? 0) : 0
  const visibleBase = clearedCount > 0 ? allLogs.slice(0, Math.max(0, allLogs.length - clearedCount)) : allLogs
  const logs = onlyFailed ? visibleBase.filter(isFailedLog) : visibleBase

  return (
    <Dialog
      open={Boolean(plugin)}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false)
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>执行日志 · {plugin?.name || plugin?.id}</DialogTitle>
          <DialogDescription>
            展示最近 20 条 Hook 异步执行记录，密钥字段已自动脱敏。
          </DialogDescription>
        </DialogHeader>

        {plugin?.manifestError && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="font-medium">清单解析异常（rcodex-plugin.json）</div>
              <pre className="font-mono text-[11px] whitespace-pre-wrap break-all">
                {plugin.manifestError}
              </pre>
            </div>
          </div>
        )}

        {plugin?.circuitOpen && !plugin.manifestError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            <div className="flex items-center gap-1.5">
              <AlertTriangleIcon className="size-3.5 shrink-0" />
              <span>
                连续失败 {plugin.consecutiveFailures ?? 5} 次已自动熔断暂停，排查后可手动恢复运行。
              </span>
            </div>
            <Button
              type="button"
              size="xs"
              disabled={resetting}
              onClick={() => onResetCircuit(plugin)}
            >
              {resetting ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <RotateCcwIcon data-icon="inline-start" />
              )}
              恢复运行
            </Button>
          </div>
        )}

        {/* 轻量工具条 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
          <Label className="cursor-pointer text-xs font-normal text-muted-foreground">
            <Switch
              size="sm"
              checked={onlyFailed}
              onCheckedChange={setOnlyFailed}
            />
            <span>仅看失败</span>
          </Label>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={visibleBase.length === 0}
              onClick={() => {
                if (!plugin) return
                setClearedKeys((prev) => ({ ...prev, [plugin.id]: allLogs.length }))
              }}
            >
              <Trash2Icon data-icon="inline-start" />
              清空视图
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={refreshing}
              onClick={onRefresh}
            >
              <RefreshCwIcon
                data-icon="inline-start"
                className={refreshing ? "animate-spin" : undefined}
              />
              刷新
            </Button>
          </div>
        </div>

        <ScrollArea className="max-h-80 pr-2">
          {logs.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              {onlyFailed ? "暂无失败或超时执行记录" : "暂无 Hook 执行记录"}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {logs.map((entry, idx) => {
                const badge = statusBadgeMeta(entry.status)
                const detailText = [entry.error, entry.output].filter(Boolean).join("\n")
                const ts = entry.timestamp || entry.ts
                return (
                  <div
                    key={entry.id || `${ts || "log"}-${idx}`}
                    className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={badge.variant} className="h-4 px-1.5 text-[10px]">
                          {badge.label}
                        </Badge>
                        <span className="font-medium text-foreground">
                          {formatPluginEventLabel(entry.event)}
                        </span>
                        {entry.hookId && (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            #{entry.hookId}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {entry.durationMs !== undefined && <span>{entry.durationMs}ms</span>}
                        <span>{formatLogTime(ts)}</span>
                      </div>
                    </div>

                    {detailText && (
                      <Collapsible className="mt-1.5">
                        <CollapsibleTrigger className="group/collapsible-trigger flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground">
                          <span>查看输出与错误详情</span>
                          <ChevronDownIcon className="size-3 transition-transform duration-150 group-aria-expanded/collapsible-trigger:rotate-180" />
                        </CollapsibleTrigger>
                        <CollapsibleContent className="pt-1.5">
                          <pre className="max-h-36 overflow-auto rounded-md bg-background/80 p-2 font-mono text-[11px] whitespace-pre-wrap break-all text-foreground/85">
                            {detailText}
                          </pre>
                        </CollapsibleContent>
                      </Collapsible>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </ScrollArea>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
