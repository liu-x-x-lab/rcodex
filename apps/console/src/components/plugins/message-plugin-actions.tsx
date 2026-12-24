import * as React from "react"
import { MoreHorizontalIcon } from "lucide-react"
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
import { Spinner } from "@/components/ui/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { matchesMessageActionAppliesTo } from "@/lib/plugin-slot-helpers"
import { usePluginHost, type PluginMessageActionSlot } from "@/lib/plugin-slot-registry"
import { cn } from "@/lib/utils"

interface MessagePluginActionsProps {
  scope: "session" | "botgroup"
  targetId?: string
  messageId?: string
  role: "user" | "assistant"
  text: string
  senderName?: string
}

/** 消息悬浮工具栏插件动作（message.actions）：最多直出 1 个动作，默认纯图标，其余进「···」菜单。 */
export function MessagePluginActions({
  scope,
  targetId,
  messageId,
  role,
  text,
  senderName,
}: MessagePluginActionsProps) {
  const host = usePluginHost()
  const [runningKey, setRunningKey] = React.useState<string | null>(null)

  const matchingActions = React.useMemo(() => {
    if (!host) return []
    return host.messageActions.filter((slot) =>
      matchesMessageActionAppliesTo(slot.action.appliesTo, { scope, role })
    )
  }, [host, scope, role])

  if (!host || matchingActions.length === 0) return null

  const primaryAction = matchingActions[0]!
  const overflowActions = matchingActions.slice(1)
  const primaryIconOnly = primaryAction.displayMode === "icon-only"

  const runAction = async (slot: PluginMessageActionSlot) => {
    if (runningKey) return
    setRunningKey(slot.key)
    try {
      await host.executeMessageAction(slot, {
        scope,
        targetId,
        messageId,
        role,
        text,
        senderName,
      })
    } finally {
      setRunningKey(null)
    }
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size={primaryIconOnly ? "icon-xs" : "xs"}
              variant="ghost"
              disabled={Boolean(runningKey)}
              aria-label={primaryAction.action.title}
              className={cn(
                "text-muted-foreground hover:text-foreground",
                primaryIconOnly ? "size-6" : "h-6 gap-1 px-2 text-[11px]"
              )}
              onClick={() => void runAction(primaryAction)}
            />
          }
        >
          {runningKey === primaryAction.key ? (
            <Spinner className="size-3" />
          ) : (
            <PluginSlotIcon
              logo={primaryAction.logoSrc}
              icon={primaryAction.action.icon}
              fallback="action"
              className="size-3"
            />
          )}
          {!primaryIconOnly && <span>{primaryAction.action.title}</span>}
        </TooltipTrigger>
        <TooltipContent side="top">
          {primaryAction.action.title} · {primaryAction.plugin.name || primaryAction.plugin.id}
        </TooltipContent>
      </Tooltip>

      {overflowActions.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={Boolean(runningKey)}
                aria-label="更多插件动作"
                className="size-6 text-muted-foreground hover:text-foreground"
              />
            }
          >
            <MoreHorizontalIcon className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-40">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                插件动作
              </DropdownMenuLabel>
              {overflowActions.map((slot) => (
                <DropdownMenuItem
                  key={slot.key}
                  disabled={Boolean(runningKey)}
                  onClick={() => void runAction(slot)}
                >
                  <PluginSlotIcon
                    logo={slot.logoSrc}
                    icon={slot.action.icon}
                    fallback="action"
                  />
                  <span className="truncate">{slot.action.title}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  )
}
