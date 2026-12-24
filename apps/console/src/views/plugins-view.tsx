import { BundleProvider } from "@/components/market/community"
import { ScrollArea } from "@/components/ui/scroll-area"
import { catalogHeader, catalogBody } from "@/components/catalog-controls"
import * as React from "react"
import { PuzzleIcon, StoreIcon } from "lucide-react"
import { PluginMarketplacePanel } from "@/components/plugins/plugin-marketplace-panel"
import { SystemPluginsPanel } from "@/components/system-plugins-panel"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { PluginView } from "@/lib/plugins-api"

type PluginsTab = "installed" | "market"

interface PluginsViewProps {
  active?: boolean
  onIssueChange?: (hasIssue: boolean) => void
  onOpenSkills?: () => void
}

/** 一级「插件」视图：承接已安装插件管控与社区插件市场发现。 */
export function PluginsView({
  active = false,
  onIssueChange,
  onOpenSkills,
}: PluginsViewProps) {
  const [tab, setTab] = React.useState<PluginsTab>("installed")
  const [hasIssue, setHasIssue] = React.useState(false)
  const [installedPlugins, setInstalledPlugins] = React.useState<PluginView[]>([])
  const [refreshSignal, setRefreshSignal] = React.useState(0)
  const [highlightPluginId, setHighlightPluginId] = React.useState("")

  React.useEffect(() => {
    if (active) {
      setRefreshSignal((n) => n + 1)
    }
  }, [active])

  const handleIssueChange = React.useCallback(
    (next: boolean) => {
      setHasIssue(next)
      onIssueChange?.(next)
    },
    [onIssueChange]
  )

  return (
    <BundleProvider active={active} kind="plugin"><div className="flex h-full min-h-0 flex-col bg-background tonal-form">
      <header className={catalogHeader}>
        <div className="flex items-center gap-3">
          <SidebarTrigger className="md:hidden" />
          <h1 className="text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">插件</h1>
        </div>

        <Tabs
          value={tab}
          onValueChange={(next) => {
            if (next === "installed" || next === "market") setTab(next)
          }}
        >
          <TabsList className="h-8">
            <TabsTrigger value="installed" className="gap-1.5 px-2 text-xs sm:px-3">
              <PuzzleIcon className="size-3.5" />
              <span>已安装</span>
              {hasIssue && (
                <span
                  aria-label="存在需处理的插件状态"
                  className="size-1.5 rounded-full bg-destructive"
                />
              )}
            </TabsTrigger>
            <TabsTrigger value="market" className="gap-1.5 px-2 text-xs sm:px-3">
              <StoreIcon className="size-3.5" />
              <span>插件市场</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </header>
      <ScrollArea className="min-h-0 flex-1">
        <div className={catalogBody}>
          {tab === "installed" ? (
            <SystemPluginsPanel
              embedded
              refreshSignal={refreshSignal}
              highlightPluginId={highlightPluginId}
              onPluginsLoaded={setInstalledPlugins}
              onIssueChange={handleIssueChange}
              onOpenSkills={onOpenSkills}
              onSwitchToMarket={() => setTab("market")}
            />
          ) : (
            <PluginMarketplacePanel
              installedPlugins={installedPlugins}
              onInstalledPlugin={() => setRefreshSignal((n) => n + 1)}
              onSwitchToInstalled={(pluginId) => {
                if (pluginId) setHighlightPluginId(pluginId)
                setRefreshSignal((n) => n + 1)
                setTab("installed")
              }}
            />
          )}
        </div>
      </ScrollArea>
    </div>
  </BundleProvider>
  )
}
