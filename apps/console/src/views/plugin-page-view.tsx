import * as React from "react"
import { PuzzleIcon, RefreshCwIcon } from "lucide-react"
import { PluginAuditDialog } from "@/components/plugins/plugin-audit-dialog"
import { PluginRollbackAlertDialog } from "@/components/plugins/plugin-confirm-dialogs"
import { PluginLogsDialog } from "@/components/plugins/plugin-logs-dialog"
import { PluginPanelSandbox } from "@/components/plugins/plugin-panel-sandbox"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { toast } from "@/components/ui/toast"
import { usePluginHost } from "@/lib/plugin-slot-registry"
import { pluginsApi, type PluginView } from "@/lib/plugins-api"

interface PluginPageViewProps {
  active?: boolean
  activePageKey: string | null
  onOpenPlugins: () => void
}

/** 独立扩展页面视图：承载声明 location === "page" 的插件主界面，受全局 4-iframe 并发上限约束。 */
export function PluginPageView({
  active = false,
  activePageKey,
  onOpenPlugins,
}: PluginPageViewProps) {
  const host = usePluginHost()
  const [reloadNonce, setReloadNonce] = React.useState(0)
  const [auditPlugin, setAuditPlugin] = React.useState<PluginView | null>(null)
  const [logsPlugin, setLogsPlugin] = React.useState<PluginView | null>(null)
  const [rollbackPlugin, setRollbackPlugin] = React.useState<PluginView | null>(null)
  const [rollingBack, setRollingBack] = React.useState(false)

  const slot = React.useMemo(() => {
    if (!host || !activePageKey) return null
    return host.pagePanels.find((p) => p.key === activePageKey) ?? null
  }, [host, activePageKey])

  if (!slot) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-background">
        <div className="flex min-h-[52px] shrink-0 items-center gap-3 border-b border-border/60 px-4 py-2 md:px-6">
          <SidebarTrigger className="md:hidden" />
          <h1 className="text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">扩展工具</h1>
        </div>
        <div className="flex flex-1 items-center justify-center p-6">
          <Empty className="max-w-md border border-dashed border-border/80 bg-muted/15 py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <PuzzleIcon />
              </EmptyMedia>
              <EmptyTitle>当前扩展页面不可用</EmptyTitle>
              <EmptyDescription>
                对应插件可能已停用、卸载或正在等待权限确认。
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button type="button" size="sm" onClick={onOpenPlugins}>
                前往插件管理
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      </div>
    )
  }

  // 切换主菜单失活时仅隐藏保活 iframe（避免切回整页闪烁重载），仅在全局弹窗占用第 4 个配额时暂停挂载
  const shouldKeepMounted = Boolean(host && !host.modalSlotKey)

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* 桌面端由左侧栏与插件自身顶栏承担导航与操作，避免双层重复标题条；仅窄屏保留抽屉触发栏 */}
      <div className="flex min-h-[52px] shrink-0 items-center justify-between gap-3 border-b border-border/60 px-4 py-2 md:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <SidebarTrigger />
          <h1 className="truncate text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">
            {slot.panel.title || slot.plugin.name}
          </h1>
          <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
            {slot.plugin.name || slot.plugin.id}
          </Badge>
        </div>

        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => setReloadNonce((n) => n + 1)}
        >
          <RefreshCwIcon data-icon="inline-start" />
          刷新
        </Button>
      </div>

      <div
        className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}
        aria-hidden={!active}
      >
        {shouldKeepMounted && host && (
          <PluginPanelSandbox
            plugin={slot.plugin}
            panel={slot.panel}
            initialPayload={host.slotPayloads[slot.key]}
            activeWorkspaceId={host.workspaceContext.workspaceId}
            reloadSignal={reloadNonce}
            onOpenFile={host.workspaceContext.onOpenFile}
            onOpenPanel={(panelId, payload) =>
              host.openPanel(slot.plugin.id, panelId, { payload })
            }
            onRunCommand={async (cmdId, args) => {
              const matched = host.commands.find(
                (c) => c.plugin.id === slot.plugin.id && c.command.id === cmdId
              )
              if (matched) await host.executeCommand(matched, args)
            }}
            onConfirmRequest={(input) => host.requestConfirm(input)}
            onOpenAudit={setAuditPlugin}
            onOpenLogs={setLogsPlugin}
            onRequestRollback={setRollbackPlugin}
          />
        )}
      </div>

      <PluginAuditDialog
        plugin={auditPlugin}
        onOpenChange={(next) => {
          if (!next) setAuditPlugin(null)
        }}
      />
      <PluginLogsDialog
        plugin={logsPlugin}
        onOpenChange={(next) => {
          if (!next) setLogsPlugin(null)
        }}
        onRefresh={() => void pluginsApi.list()}
        onResetCircuit={async (target) => {
          await pluginsApi.resetHooks(target.id)
        }}
      />
      <PluginRollbackAlertDialog
        plugin={rollbackPlugin}
        pending={rollingBack}
        onOpenChange={(next) => {
          if (!next) setRollbackPlugin(null)
        }}
        onConfirm={async (plugin) => {
          setRollingBack(true)
          try {
            await pluginsApi.rollbackPlugin(plugin.id)
            setRollbackPlugin(null)
            toast.add({ title: `已将「${plugin.name || plugin.id}」回滚至上一版本`, type: "success" })
          } catch (err) {
            toast.add({
              title: "回滚失败",
              description: err instanceof Error ? err.message : "请稍后重试",
              type: "error",
            })
          } finally {
            setRollingBack(false)
          }
        }}
      />
    </div>
  )
}
