import { deriveTaskBoardNavIndicator } from "@/lib/nav-activity"
import { DiskStatusProvider, DiskWarning } from "@/components/disk-warning"
import * as React from "react"
import {
  BarChart3Icon,
  BotIcon,
  BrainCircuitIcon,
  CalendarClockIcon,
  KanbanIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PuzzleIcon,
  SearchIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  StoreIcon,
  UsersIcon,
  WrenchIcon,
} from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { AccountUserAvatar } from "@/components/account-user-avatar"
import { HealthQuotaPopover } from "@/components/health-quota-popover"
import { ConsoleErrorBoundary } from "@/components/console-error-boundary"
import { AppStatusBar } from "@/components/quota-status-bar"
import {
  SidebarFooterPluginTriggers,
} from "@/components/plugins/plugin-placement-slots"
import { PluginSlotIcon } from "@/components/plugins/plugin-slot-icon"
import { PreferencesPopover } from "@/components/preferences-popover"
import { RcLogoAvatar } from "@/components/rc-logo-avatar"
import { useAccountProfile } from "@/lib/account-profile-state"
import { ActiveRemoteNodeBanner } from "@/components/remote-node-switcher"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
} from "@/components/ui/sidebar"

export type ConsoleNavView =
  | "sessions"
  | "providers"
  | "usage"
  | "automation"
  | "taskbots"
  | "botgroups"
  | "task-board"
  | "templates"
  | "memory"
  | "skills"
  | "plugins"
  | "plugin-page"
  | "system"

interface NavItem {
  id: ConsoleNavView
  label: string
  icon: React.ComponentType<{ className?: string }>
  badge?: number
  dot?: boolean
  dotTone?: "destructive" | "warning" | "primary" | "info"
  dotPulse?: boolean
  dotAriaLabel?: string
  dotTooltip?: string
}

interface NavGroup {
  id: string
  label: string
  items: NavItem[]
}

const EXPANDED_STORAGE_KEY = "rcodexConsoleNavExpanded"

export function AppShell({
  activeView,
  onSelectView,
  onOpenAccount,
  gatewayVersion,
  pendingSessionApprovalCount,
  pendingTaskBotCount,
  taskBoardAttentionCount,
  taskBoardRunningCount,
  pendingMemoryApprovalCount,
  hasPluginIssue,
  pagePanels,
  activePluginPageKey,
  onSelectPluginPage,
  onOpenCommandPalette,
  hasSessionActivity,
  sessionActivityPulse,
  hasTaskBotActivity,
  taskBotActivityPulse,
  hasBotGroupActivity,
  botGroupActivityTone,
  botGroupActivityPulse,
  hasGatewayUpdate,
  gatewayUpdateVersion,
  soundEnabled,
  onToggleSound,
  showQuotaBar,
  onToggleQuotaBar,
  children,
}: {
  activeView: ConsoleNavView
  onSelectView: (view: ConsoleNavView) => void
  onOpenAccount?: () => void
  gatewayVersion?: string
  pendingSessionApprovalCount?: number
  pendingTaskBotCount?: number
  taskBoardAttentionCount?: number
  taskBoardRunningCount?: number
  pendingMemoryApprovalCount?: number
  hasPluginIssue?: boolean
  pagePanels?: Array<{
    key: string
    title: string
    pluginName: string
    icon?: string
    logoSrc?: string | null
    displayMode?: "icon-only" | "icon-label"
  }>
  activePluginPageKey?: string | null
  onSelectPluginPage?: (key: string) => void
  onOpenCommandPalette?: () => void
  hasSessionActivity?: boolean
  sessionActivityPulse?: boolean
  hasTaskBotActivity?: boolean
  taskBotActivityPulse?: boolean
  hasBotGroupActivity?: boolean
  botGroupActivityTone?: "warning" | "primary" | "info"
  botGroupActivityPulse?: boolean
  hasGatewayUpdate?: boolean
  gatewayUpdateVersion?: string
  soundEnabled: boolean
  onToggleSound: () => void
  showQuotaBar?: boolean
  onToggleQuotaBar?: () => void
  children: React.ReactNode
}) {
  const { profile, displayName } = useAccountProfile()
  const [quotaBarVisible, setQuotaBarVisible] = React.useState(() => {
    try {
      return window.localStorage.getItem("rcodexConsoleQuotaBar") !== "0"
    } catch {
      return true
    }
  })
  const isQuotaBarVisible = showQuotaBar ?? quotaBarVisible
  const accountUsername = profile?.username || "admin"
  // 无历史偏好且宽屏 (>=1280px) 时首访默认展开导轨，帮助建立图标-标签映射；手动折叠后持久记忆
  const [sidebarOpen, setSidebarOpen] = React.useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(EXPANDED_STORAGE_KEY)
      if (saved === "1") return true
      if (saved === "0") return false
      return typeof window !== "undefined" ? window.innerWidth >= 1280 : false
    } catch {
      return false
    }
  })

  const handleOpenChange = React.useCallback((next: boolean) => {
    setSidebarOpen(next)
    try {
      window.localStorage.setItem(EXPANDED_STORAGE_KEY, next ? "1" : "0")
    } catch {
      // 忽略存储异常
    }
  }, [])

  const board = deriveTaskBoardNavIndicator({
    attentionCount: taskBoardAttentionCount,
    runningCount: taskBoardRunningCount,
  })
  const navGroups: NavGroup[] = [
    {
      id: "workspace",
      label: "工作区",
      items: [
        {
          id: "sessions",
          label: "会话",
          icon: MessageSquareIcon,
          badge: pendingSessionApprovalCount || undefined,
          dot: !pendingSessionApprovalCount && Boolean(hasSessionActivity),
          dotTone: sessionActivityPulse ? "primary" : "info",
          dotPulse: Boolean(sessionActivityPulse),
          dotAriaLabel: "有新动态",
          dotTooltip: hasSessionActivity ? "会话（有新动态）" : undefined,
        },
        {
          id: "taskbots",
          label: "智能体",
          icon: BotIcon,
          badge: pendingTaskBotCount || undefined,
          dot: !pendingTaskBotCount && Boolean(hasTaskBotActivity),
          dotTone: taskBotActivityPulse ? "primary" : "info",
          dotPulse: Boolean(taskBotActivityPulse),
          dotAriaLabel: "有新动态",
          dotTooltip: hasTaskBotActivity ? "智能体（有新动态）" : undefined,
        },
        {
          id: "botgroups",
          label: "协作群",
          icon: UsersIcon,
          dot: Boolean(hasBotGroupActivity),
          dotTone: botGroupActivityTone ?? (botGroupActivityPulse ? "primary" : "info"),
          dotPulse: Boolean(botGroupActivityPulse),
          dotAriaLabel: "有新动态",
          dotTooltip: hasBotGroupActivity ? "协作群（有新动态）" : undefined,
        },
        {
          id: "task-board",
          label: "任务看板",
          icon: KanbanIcon,
          dot: board.showDot,
          dotTone: board.dotTone,
          dotPulse: board.dotPulse,
          dotAriaLabel: board.dotAriaLabel,
          dotTooltip: board.dotTooltip,
        },
      ],
    },
    {
      id: "capabilities",
      label: "能力配置",
      items: [
        { id: "templates", label: "人才市场", icon: StoreIcon },
        { id: "skills", label: "技能", icon: WrenchIcon },
        {
          id: "plugins",
          label: "插件",
          icon: PuzzleIcon,
          dot: Boolean(hasPluginIssue),
          dotTone: "warning",
          dotTooltip: hasPluginIssue ? "插件（存在待处理项）" : undefined,
          dotAriaLabel: "存在待处理插件",
        },
        { id: "automation", label: "定时任务", icon: CalendarClockIcon },
        {
          id: "memory",
          label: "记忆",
          icon: BrainCircuitIcon,
          badge:
            pendingMemoryApprovalCount && pendingMemoryApprovalCount > 0
              ? pendingMemoryApprovalCount
              : undefined,
        },
        { id: "providers", label: "模型服务", icon: SlidersHorizontalIcon },
      ],
    },
    {
      id: "system",
      label: "监控与管理",
      items: [
        { id: "usage", label: "用量", icon: BarChart3Icon },
        {
          id: "system",
          label: "系统管理",
          icon: SettingsIcon,
          dot: Boolean(hasGatewayUpdate),
          dotTooltip: hasGatewayUpdate
            ? gatewayUpdateVersion
              ? `系统管理（发现新版本 v${gatewayUpdateVersion}）`
              : "系统管理（有可用更新）"
            : undefined,
        },
      ],
    },
  ]

  return (
    <SidebarProvider
      open={sidebarOpen}
      onOpenChange={handleOpenChange}
      style={{ "--sidebar-width": "13rem" } as React.CSSProperties}
      className="relative flex h-full min-h-0 flex-col overflow-hidden"
    >
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <Sidebar collapsible="icon" className="border-r border-sidebar-border/80">
        <SidebarHeader
          data-desktop-sidebar-header="true"
          className="shrink-0 px-2.5 py-2 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:gap-1.5 group-data-[collapsible=icon]:px-2"
        >
          <div
            data-desktop-sidebar-header-row="true"
            className="flex items-center justify-between group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:gap-1.5"
          >
            <div
              data-desktop-hide-brand="true"
              className="flex items-center gap-2.5 overflow-hidden px-0.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
            >
              <RcLogoAvatar size="sm" title="rCodex" className="size-7 rounded-lg" />
              <div className="flex min-w-0 items-center group-data-[collapsible=icon]:hidden">
                <span className="truncate text-sm font-semibold leading-tight">rCodex</span>
              </div>
            </div>
            <SidebarTrigger
              data-desktop-header-trigger="true"
              aria-label={sidebarOpen ? "收起导航栏" : "展开导航栏"}
              title={sidebarOpen ? "收起导航栏" : "展开导航栏"}
              className="size-7 shrink-0 text-sidebar-foreground/75 hover:text-sidebar-foreground"
            />
          </div>
        </SidebarHeader>

        <SidebarContent data-desktop-sidebar-content="true">
          {navGroups.map((group, idx) => (
            <React.Fragment key={group.id}>
              {idx > 0 && (
                <SidebarSeparator className="my-1 hidden group-data-[collapsible=icon]:block" />
              )}
              <SidebarGroup
                data-desktop-first-group={idx === 0 ? "true" : undefined}
                className="px-2 py-1"
              >
                {idx === 0 ? (
                  <div data-desktop-workspace-row="true" className="group-data-[collapsible=icon]:hidden">
                    <SidebarGroupLabel className="h-6 px-2 text-[11px] font-semibold tracking-[0.01em] text-muted-foreground">
                      {group.label}
                    </SidebarGroupLabel>
                    <SidebarTrigger
                      data-desktop-workspace-trigger="true"
                      aria-label={sidebarOpen ? "收起导航栏" : "展开导航栏"}
                      title={sidebarOpen ? "收起导航栏" : "展开导航栏"}
                      className="hidden size-6 shrink-0 text-sidebar-foreground/50 hover:text-sidebar-foreground [&>svg]:size-3.5"
                    />
                  </div>
                ) : (
                  <SidebarGroupLabel className="h-6 px-2 text-[11px] font-semibold tracking-[0.01em] text-muted-foreground">
                    {group.label}
                  </SidebarGroupLabel>
                )}
                <SidebarGroupContent>
                  <SidebarMenu>
                    {group.items.map((item) => {
                      const Icon = item.icon
                      const hasIndicator = Boolean(item.badge || item.dot)
                      const dotColorClass =
                        item.dotTone === "primary"
                          ? "bg-primary"
                          : item.dotTone === "info"
                            ? "bg-info"
                            : item.dotTone === "destructive"
                              ? "bg-destructive"
                              : "bg-warning-foreground"
                      const dotClassName = item.badge
                        ? "bg-warning-foreground"
                        : `${dotColorClass}${item.dotPulse ? " animate-pulse motion-reduce:animate-none" : ""}`
                      const tooltipText = item.badge
                        ? `${item.label}（${item.badge}）`
                        : item.dotTooltip || item.label
                      return (
                        <SidebarMenuItem key={item.id}>
                          <SidebarMenuButton
                            isActive={activeView === item.id}
                            tooltip={tooltipText}
                            title={sidebarOpen && item.dot && item.dotTooltip ? item.dotTooltip : undefined}
                            aria-label={item.dot && item.dotTooltip ? item.dotTooltip : item.label}
                            onClick={() => onSelectView(item.id)}
                            className="relative"
                          >
                            <Icon />
                            <span className="truncate group-data-[collapsible=icon]:hidden">
                              {item.label}
                            </span>
                            {hasIndicator ? (
                              <span
                                aria-hidden="true"
                                className={`pointer-events-none absolute top-1 right-1 hidden size-2 rounded-full ${dotClassName} group-data-[collapsible=icon]:inline-flex`}
                              />
                            ) : null}
                          </SidebarMenuButton>
                          {item.badge ? (
                            <SidebarMenuBadge className="border border-warning-border bg-warning-soft text-warning-foreground tabular-nums">
                              {item.badge}
                            </SidebarMenuBadge>
                          ) : item.dot ? (
                            <SidebarMenuBadge className="bg-transparent px-1.5">
                              <span
                                aria-label={item.dotAriaLabel || "有可用更新"}
                                className={`size-2 rounded-full ${dotColorClass}${item.dotPulse ? " animate-pulse motion-reduce:animate-none" : ""}`}
                              />
                            </SidebarMenuBadge>
                          ) : null}
                        </SidebarMenuItem>
                      )
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            </React.Fragment>
          ))}

          {pagePanels && pagePanels.length > 0 && onSelectPluginPage && (
            <>
              <SidebarSeparator className="my-1 hidden group-data-[collapsible=icon]:block" />
              <SidebarGroup className="px-2 py-1">
                <SidebarGroupLabel className="h-6 px-2 text-[11px] font-semibold tracking-[0.01em] text-muted-foreground">
                  扩展工具
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {pagePanels.slice(0, 3).map((panelItem) => {
                      const iconOnly = panelItem.displayMode === "icon-only"
                      return (
                        <SidebarMenuItem key={panelItem.key}>
                          <SidebarMenuButton
                            isActive={
                              activeView === "plugin-page" &&
                              activePluginPageKey === panelItem.key
                            }
                            tooltip={`${panelItem.title} · ${panelItem.pluginName}`}
                            onClick={() => onSelectPluginPage(panelItem.key)}
                          >
                            <PluginSlotIcon
                              logo={panelItem.logoSrc}
                              icon={panelItem.icon || "app-window"}
                            />
                            {!iconOnly && (
                              <span className="truncate group-data-[collapsible=icon]:hidden">
                                {panelItem.title}
                              </span>
                            )}
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      )
                    })}
                    {pagePanels.length > 3 && (
                      <SidebarMenuItem>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <SidebarMenuButton
                                isActive={
                                  activeView === "plugin-page" &&
                                  pagePanels
                                    .slice(3)
                                    .some((p) => p.key === activePluginPageKey)
                                }
                                tooltip="更多工具"
                              />
                            }
                          >
                            <MoreHorizontalIcon />
                            <span className="truncate group-data-[collapsible=icon]:hidden">
                              更多工具
                            </span>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent side="right" align="end" className="min-w-44">
                            {pagePanels.slice(3).map((panelItem) => (
                              <DropdownMenuItem
                                key={panelItem.key}
                                onClick={() => onSelectPluginPage(panelItem.key)}
                              >
                                <PluginSlotIcon
                                  logo={panelItem.logoSrc}
                                  icon={panelItem.icon || "app-window"}
                                />
                                <span className="truncate">{panelItem.title}</span>
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </SidebarMenuItem>
                    )}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            </>
          )}
        </SidebarContent>

        {/* 底部入口：插件底部快捷栏（sidebar.footer）+ 命令面板快捷搜索 + 个人名片 + 状态与偏好 */}
        <SidebarFooter className="gap-0.5 px-2 py-2.5">
          <SidebarFooterPluginTriggers />
          <SidebarMenu>
            {onOpenCommandPalette && (
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip="搜索页面或命令 (⌘K / Ctrl+K)"
                  onClick={onOpenCommandPalette}
                >
                  <SearchIcon />
                  <span className="flex-1 truncate text-xs group-data-[collapsible=icon]:hidden">
                    快速跳转
                  </span>
                  <kbd className="rounded border border-sidebar-border/80 px-1 py-0.5 font-mono text-[10px] text-sidebar-foreground/60 group-data-[collapsible=icon]:hidden">
                    ⌘K
                  </kbd>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                isActive={activeView === "system"}
                tooltip={`${displayName}（@${accountUsername}）`}
                onClick={() => (onOpenAccount ? onOpenAccount() : onSelectView("system"))}
                className="h-auto py-1.5"
              >
                <AccountUserAvatar size="sm" title={displayName} />
                <div className="flex min-w-0 flex-1 flex-col text-left leading-tight group-data-[collapsible=icon]:hidden">
                  <span className="truncate text-xs font-medium text-sidebar-foreground">
                    {displayName}
                  </span>
                  <span className="truncate font-mono text-[10px] text-sidebar-foreground/60">
                    @{accountUsername}
                  </span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <HealthQuotaPopover gatewayVersion={gatewayVersion} />
            </SidebarMenuItem>
            <SidebarMenuItem>
              <PreferencesPopover
                soundEnabled={soundEnabled}
                onToggleSound={onToggleSound}
                showQuotaBar={isQuotaBarVisible}
                onToggleQuotaBar={() => {
                  const next = !isQuotaBarVisible
                  setQuotaBarVisible(next)
                  onToggleQuotaBar?.()
                  try {
                    window.localStorage.setItem("rcodexConsoleQuotaBar", next ? "1" : "0")
                  } catch {
                    // 忽略存储异常
                  }
                }}
              />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
        <SidebarRail />
        </Sidebar>

        <SidebarInset className="min-h-0 min-w-0 overflow-hidden bg-background">
          <DiskStatusProvider>
          <ActiveRemoteNodeBanner />
          <DiskWarning global />
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
          </DiskStatusProvider>
        </SidebarInset>
      </div>
      <ConsoleErrorBoundary
        scope="chrome"
        variant="compact"
        resetKeys={[activeView]}
        className="flex min-h-7 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 bg-muted/60 px-3 py-1 text-xs text-muted-foreground"
      >
        <AppStatusBar enabled={isQuotaBarVisible} />
      </ConsoleErrorBoundary>
    </SidebarProvider>
  )
}
