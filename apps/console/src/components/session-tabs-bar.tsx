import * as React from "react"
import { MoreHorizontalIcon, PenLineIcon, PlusIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export const SESSION_TABS_STORAGE_KEY = "rcodexConsoleSessionTabs"
export const CREATE_SESSION_DRAFT_TAB_ID = "__create_session_draft__"

export interface SessionTabItemView {
  id: string
  title: string
  status?: string
  pendingApprovalCount?: number
  unread?: boolean
  isDraft?: boolean
}

/** 读取上次打开的会话选项卡顺序与激活标签（兼容 Console V1 存储键）。 */
export function readSessionTabsPreference(): { order: string[]; activeId: string } {
  try {
    const raw = window.sessionStorage.getItem(SESSION_TABS_STORAGE_KEY)
    if (!raw) return { order: [], activeId: "" }
    const parsed = JSON.parse(raw) as { order?: unknown; activeId?: unknown }
    if (!parsed || !Array.isArray(parsed.order)) return { order: [], activeId: "" }
    const seen = new Set<string>()
    const order: string[] = []
    for (const item of parsed.order) {
      const id = typeof item === "string" ? item.trim() : ""
      if (!id || id === CREATE_SESSION_DRAFT_TAB_ID || seen.has(id)) continue
      seen.add(id)
      order.push(id)
    }
    const rawActive = typeof parsed.activeId === "string" ? parsed.activeId.trim() : ""
    const activeId = order.includes(rawActive) ? rawActive : order[0] || ""
    return { order, activeId }
  } catch {
    return { order: [], activeId: "" }
  }
}

export function writeSessionTabsPreference(order: string[], activeId: string): void {
  try {
    const seen = new Set<string>()
    const cleanOrder = order.filter((id) => {
      const clean = id.trim()
      if (!clean || clean === CREATE_SESSION_DRAFT_TAB_ID || seen.has(clean)) return false
      seen.add(clean)
      return true
    })
    const resolvedActive = cleanOrder.includes(activeId) ? activeId : cleanOrder[0] || ""
    window.sessionStorage.setItem(
      SESSION_TABS_STORAGE_KEY,
      JSON.stringify({ order: cleanOrder, activeId: resolvedActive })
    )
  } catch {
    // 隐私模式或存储受限时忽略持久化
  }
}

/** 会话主工作区顶部的多会话选项卡栏：支持多会话并行切换、状态/未读提醒、中键关闭与快捷批量关闭。 */
export function SessionTabsBar({
  tabs,
  activeId,
  onSelect,
  onClose,
  onCloseOthers,
  onCloseAll,
  onNewSession,
}: {
  tabs: SessionTabItemView[]
  activeId: string
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onCloseOthers: (keepId: string) => void
  onCloseAll: () => void
  onNewSession: () => void
}) {
  const scrollerRef = React.useRef<HTMLDivElement | null>(null)
  const activeTabRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    activeTabRef.current?.scrollIntoView({
      inline: "nearest",
      block: "nearest",
      behavior: "smooth",
    })
  }, [activeId, tabs.length])

  if (tabs.length === 0) return null

  return (
    <div
      data-slot="session-tabs-bar"
      className="flex h-10 shrink-0 items-center gap-1 border-b border-border/60 bg-muted/25 px-2"
    >
      <div
        ref={scrollerRef}
        role="tablist"
        aria-label="已打开的会话选项卡"
        onWheel={(e) => {
          const el = scrollerRef.current
          if (!el || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
          if (el.scrollWidth > el.clientWidth) {
            el.scrollLeft += e.deltaY
          }
        }}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden py-1"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeId
          const isRunning = tab.status === "running" || tab.status === "starting"
          const isWaiting =
            tab.status === "waiting-approval" || (tab.pendingApprovalCount ?? 0) > 0
          const isFailed = tab.status === "failed"

          return (
            <div
              key={tab.id}
              ref={isActive ? activeTabRef : undefined}
              role="tab"
              aria-selected={isActive}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  onClose(tab.id)
                }
              }}
              className={cn(
                "group relative flex h-7 max-w-48 shrink-0 items-center gap-1.5 rounded-md pl-2.5 pr-1 text-xs transition-colors select-none",
                isActive
                  ? "bg-background font-medium text-foreground shadow-xs ring-1 ring-border/70"
                  : "text-muted-foreground hover:bg-background/60 hover:text-foreground"
              )}
            >
              <button
                type="button"
                title={tab.title}
                onClick={() => onSelect(tab.id)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none"
              >
                {tab.isDraft ? (
                  <PenLineIcon className="size-3 shrink-0 text-muted-foreground" />
                ) : isRunning ? (
                  <Spinner className="size-3 shrink-0 text-primary" />
                ) : isWaiting ? (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-warning"
                    title="等待审批"
                  />
                ) : isFailed ? (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-destructive"
                    title="执行失败"
                  />
                ) : tab.unread ? (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-primary"
                    title="有新动态"
                  />
                ) : null}
                <span className="truncate">{tab.title}</span>
              </button>
              <button
                type="button"
                aria-label={`关闭选项卡：${tab.title}`}
                onClick={(e) => {
                  e.stopPropagation()
                  onClose(tab.id)
                }}
                className={cn(
                  "flex size-4.5 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground",
                  isActive ? "opacity-75 hover:opacity-100" : "opacity-0 group-hover:opacity-100"
                )}
              >
                <XIcon className="size-3" />
              </button>
            </div>
          )
        })}
      </div>

      <div className="flex shrink-0 items-center gap-0.5 pl-1">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="新建会话"
                onClick={onNewSession}
              />
            }
          >
            <PlusIcon className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent side="bottom">新建会话</TooltipContent>
        </Tooltip>

        {tabs.length > 1 && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="选项卡操作"
                />
              }
            >
              <MoreHorizontalIcon className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuGroup>
                {activeId && (
                  <DropdownMenuItem onClick={() => onCloseOthers(activeId)}>
                    关闭其他选项卡
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={onCloseAll}>关闭全部选项卡</DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  )
}
