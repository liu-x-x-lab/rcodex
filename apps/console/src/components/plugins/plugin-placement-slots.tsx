import { useLayoutEffect, useRef, useState } from "react"
import { MoreHorizontalIcon } from "lucide-react"
import { useIsMobile } from "@/hooks/use-mobile"
import { fitStatusBarPanels } from "@/lib/plugin-slot-helpers"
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
import { makePanelSlotKey, usePluginHost, type PluginPanelSlot } from "@/lib/plugin-slot-registry"
import { cn } from "@/lib/utils"

function getSlotLabel(slot: PluginPanelSlot): string {
  return slot.panel.title || slot.plugin.name || slot.plugin.id
}

function isSlotPanelActive(
  slot: PluginPanelSlot,
  host: NonNullable<ReturnType<typeof usePluginHost>>
): boolean {
  const key = makePanelSlotKey(slot.plugin.id, slot.panel.id)
  return (
    (host.drawerOpen && host.activeDrawerKey === key) ||
    host.modalSlotKey === key ||
    host.popoverSlotKey === key
  )
}

interface PlacementOverflowMenuProps {
  overflowPanels: PluginPanelSlot[]
  triggerAriaLabel: string
  triggerLabel?: string
  side?: "top" | "bottom" | "right"
  align?: "start" | "end"
  onTrigger: (slot: PluginPanelSlot) => void
}

function PlacementOverflowMenu({
  overflowPanels,
  triggerAriaLabel,
  triggerLabel,
  side = "top",
  align = "end",
  onTrigger,
}: PlacementOverflowMenuProps) {
  if (overflowPanels.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size={triggerLabel ? "xs" : "icon-xs"}
            variant="ghost"
            aria-label={triggerAriaLabel}
            className={cn(
              "text-muted-foreground hover:text-foreground",
              triggerLabel ? "h-6 gap-1 px-1.5 text-[11px]" : "size-7"
            )}
          />
        }
      >
        <MoreHorizontalIcon className="size-3.5" />
        {triggerLabel && <span>{triggerLabel}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className="min-w-44">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
            {triggerAriaLabel}
          </DropdownMenuLabel>
          {overflowPanels.map((slot) => {
            const label = getSlotLabel(slot)
            return (
              <DropdownMenuItem key={slot.key} onClick={() => onTrigger(slot)}>
                <PluginSlotIcon logo={slot.logoSrc} icon={slot.panel.icon} />
                <span className="truncate">{label}</span>
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** 左导轨底部插件工具条（sidebar.footer）：最多直露 3 个，默认仅图标，支持收起态居中对齐。 */
export function SidebarFooterPluginTriggers() {
  const host = usePluginHost()
  if (!host || host.sidebarFooterPanels.length === 0) return null

  const direct = host.sidebarFooterPanels.slice(0, 3)
  const overflow = host.sidebarFooterPanels.slice(3)

  const handleTrigger = (slot: PluginPanelSlot) => {
    host.openPanel(slot.plugin.id, slot.panel.id, { openMode: slot.openMode })
  }

  return (
    <div className="flex flex-wrap items-center gap-1 px-1 pb-1 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:px-0">
      {direct.map((slot) => {
        const label = getSlotLabel(slot)
        const active = isSlotPanelActive(slot, host)
        const showLabel = slot.displayMode === "icon-label"
        return (
          <Tooltip key={slot.key}>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size={showLabel ? "xs" : "icon-xs"}
                  variant={active ? "secondary" : "ghost"}
                  aria-label={label}
                  onClick={() => handleTrigger(slot)}
                  className={cn(
                    "text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-foreground",
                    showLabel
                      ? "h-7 gap-1.5 px-2 text-xs group-data-[collapsible=icon]:size-7 group-data-[collapsible=icon]:px-0"
                      : "size-7"
                  )}
                />
              }
            >
              <PluginSlotIcon logo={slot.logoSrc} icon={slot.panel.icon} />
              {showLabel && (
                <span className="max-w-24 truncate group-data-[collapsible=icon]:hidden">
                  {label}
                </span>
              )}
            </TooltipTrigger>
            <TooltipContent side="right">{label}</TooltipContent>
          </Tooltip>
        )
      })}
      <PlacementOverflowMenu
        overflowPanels={overflow}
        triggerAriaLabel="更多底部工具"
        side="right"
        align="end"
        onTrigger={handleTrigger}
      />
    </div>
  )
}

/** 输入框工具栏插件入口（composer.toolbar）：最多直露 3 个，默认仅图标（hover 展示名称）。 */
export function ComposerToolbarPluginTriggers({
  disabled = false,
}: {
  disabled?: boolean
}) {
  const host = usePluginHost()
  if (!host || host.composerToolbarPanels.length === 0) return null

  const direct = host.composerToolbarPanels.slice(0, 3)
  const overflow = host.composerToolbarPanels.slice(3)

  const handleTrigger = (slot: PluginPanelSlot) => {
    host.openPanel(slot.plugin.id, slot.panel.id, { openMode: slot.openMode })
  }

  return (
    <div className="flex items-center gap-0.5">
      {direct.map((slot) => {
        const label = getSlotLabel(slot)
        const active = isSlotPanelActive(slot, host)
        const showLabel = slot.displayMode === "icon-label"
        return (
          <Tooltip key={slot.key}>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size={showLabel ? "xs" : "icon-xs"}
                  variant={active ? "secondary" : "ghost"}
                  disabled={disabled}
                  aria-label={label}
                  onClick={() => handleTrigger(slot)}
                  className={cn(
                    "text-muted-foreground hover:text-foreground",
                    showLabel ? "h-6 gap-1 px-1.5 text-[11px]" : "size-6"
                  )}
                />
              }
            >
              <PluginSlotIcon logo={slot.logoSrc} icon={slot.panel.icon} />
              {showLabel && <span className="max-w-20 truncate">{label}</span>}
            </TooltipTrigger>
            <TooltipContent side="top">{label}</TooltipContent>
          </Tooltip>
        )
      })}
      <PlacementOverflowMenu
        overflowPanels={overflow}
        triggerAriaLabel="更多输入工具"
        side="top"
        align="start"
        onTrigger={handleTrigger}
      />
    </div>
  )
}

/** 底部全局轻状态栏（status.bar）：桌面最多直露 4 个，窄屏直露 1 个并将其余项收入菜单。 */
export function StatusBarPluginStrip() {
  const host = usePluginHost()
  const panels = host?.statusBarPanels
  const limit = useIsMobile() ? 1 : 4
  const strip = useRef<HTMLDivElement>(null)
  const probe = useRef<HTMLDivElement>(null)
  const [count, setCount] = useState(0)
  useLayoutEffect(() => {
    const container = strip.current
    const row = probe.current
    if (!container || !row || !panels) return
    let rafId: number | null = null
    const measure = () => {
      const widths = Array.from(row.children, (child) => child.getBoundingClientRect().width)
      const menu = widths.pop() ?? 0
      const parsedGap = Number.parseFloat(getComputedStyle(row).columnGap)
      const gap = Number.isFinite(parsedGap) ? parsedGap : 0
      const next = fitStatusBarPanels(container.getBoundingClientRect().width, widths, panels.length, menu, gap)
      setCount((prev) => (prev === next ? prev : next))
    }
    const scheduleMeasure = () => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        measure()
      })
    }
    scheduleMeasure()
    if (typeof ResizeObserver !== "function") {
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId)
      }
    }
    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(container)
    observer.observe(row)
    return () => {
      observer.disconnect()
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [panels, limit])
  if (!host || !panels?.length) return null
  const candidates = panels.slice(0, limit)
  const direct = candidates.slice(0, count)
  const overflow = panels.slice(direct.length)

  const handleTrigger = (slot: PluginPanelSlot) => {
    host.openPanel(slot.plugin.id, slot.panel.id, { openMode: slot.openMode })
  }

  const panelButton = (slot: PluginPanelSlot) => {
    const iconOnly = slot.displayMode === "icon-only"
    const label = getSlotLabel(slot)
    return (
      <Button key={slot.key} type="button" size="xs" aria-label={label}
        variant={isSlotPanelActive(slot, host) ? "secondary" : "ghost"}
        onClick={() => handleTrigger(slot)}
        className={cn("h-5 max-w-32 rounded-full text-[11px] text-muted-foreground hover:text-foreground",
          iconOnly ? "w-5 px-0" : "gap-1 px-2")}
      >
        <PluginSlotIcon logo={slot.logoSrc} icon={slot.panel.icon} className="size-3" />
        {!iconOnly && <span className="max-w-32 truncate">{label}</span>}
      </Button>
    )
  }
  return (
    <div ref={strip} data-slot="status-bar-plugin-slot" className="grid min-w-7 max-w-full grid-cols-1 items-center">
      <div inert aria-hidden="true" className="invisible col-start-1 row-start-1 overflow-hidden">
        <div ref={probe} className="flex w-max gap-1.5">
          {candidates.map(panelButton)}
          <span className="size-7" />
        </div>
      </div>
      <div className="col-start-1 row-start-1 flex items-center justify-end gap-1.5">
        {direct.map(slot => (
          <Tooltip key={slot.key}>
            <TooltipTrigger render={panelButton(slot)} />
            <TooltipContent side="top">{getSlotLabel(slot)}</TooltipContent>
          </Tooltip>
        ))}
        <PlacementOverflowMenu overflowPanels={overflow} triggerAriaLabel="更多状态胶囊" onTrigger={handleTrigger} />
      </div>
    </div>
  )
}
