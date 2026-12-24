import { ChevronDownIcon } from "lucide-react"
import { PluginSlotIcon } from "@/components/plugins/plugin-slot-icon"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  makePanelSlotKey,
  usePluginHost,
  type PluginPanelSlot,
} from "@/lib/plugin-slot-registry"
import { cn } from "@/lib/utils"

interface WorkspacePluginPanelTriggersProps {
  onBeforeOpen?: () => void
}

/** 工作区顶栏右侧插件面板入口（workspace.header）：最多直出 3 个，其余收纳进「更多面板」，尊重 icon-only / icon-label 样式。 */
export function WorkspacePluginPanelTriggers({
  onBeforeOpen,
}: WorkspacePluginPanelTriggersProps) {
  const host = usePluginHost()
  if (!host) return null

  const {
    workspaceHeaderPanels,
    drawerOpen,
    activeDrawerKey,
    modalSlotKey,
    popoverSlotKey,
    openPanel,
  } = host
  if (workspaceHeaderPanels.length === 0) return null

  const directPanels = workspaceHeaderPanels.slice(0, 3)
  const overflowPanels = workspaceHeaderPanels.slice(3)

  const handleTrigger = (slot: PluginPanelSlot) => {
    onBeforeOpen?.()
    openPanel(slot.plugin.id, slot.panel.id, { openMode: slot.openMode })
  }

  return (
    <div className="flex items-center gap-0.5">
      {directPanels.map((slot) => {
        const key = makePanelSlotKey(slot.plugin.id, slot.panel.id)
        const isActive =
          (drawerOpen && activeDrawerKey === key) ||
          modalSlotKey === key ||
          popoverSlotKey === key
        const label = slot.panel.title || slot.plugin.name || slot.plugin.id
        const iconOnly = slot.displayMode === "icon-only"
        return (
          <Tooltip key={slot.key}>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size={iconOnly ? "icon-xs" : "xs"}
                  variant={isActive ? "secondary" : "ghost"}
                  aria-label={label}
                  className={cn(
                    "text-muted-foreground hover:text-foreground",
                    iconOnly ? "size-7" : "h-7 gap-1 px-2 text-xs"
                  )}
                  onClick={() => handleTrigger(slot)}
                />
              }
            >
              <PluginSlotIcon logo={slot.logoSrc} icon={slot.panel.icon} />
              {!iconOnly && <span className="hidden max-w-28 truncate xl:inline">{label}</span>}
            </TooltipTrigger>
            <TooltipContent side="bottom">{label}</TooltipContent>
          </Tooltip>
        )
      })}

      {overflowPanels.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                size="xs"
                variant="ghost"
                aria-label="更多面板"
                className="gap-1 px-1.5 text-xs text-muted-foreground hover:text-foreground"
              />
            }
          >
            <span className="hidden xl:inline">更多面板</span>
            <ChevronDownIcon className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                工作台工具
              </DropdownMenuLabel>
              {overflowPanels.map((slot) => (
                <DropdownMenuItem key={slot.key} onClick={() => handleTrigger(slot)}>
                  <PluginSlotIcon logo={slot.logoSrc} icon={slot.panel.icon} />
                  <span className="truncate">{slot.panel.title || slot.plugin.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
