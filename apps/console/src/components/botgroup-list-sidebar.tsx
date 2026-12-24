import { ListLoadError } from "@/components/list-load-error"
import * as React from "react"
import {
  CalendarClockIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  ClockIcon,
  PlusIcon,
  ShieldAlertIcon,
  StoreIcon,
  UsersIcon,
} from "lucide-react"
import { BotGroupAvatarStack } from "@/components/botgroup-avatar-stack"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { ScrollArea } from "@/components/ui/scroll-area"
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  extractBotGroupMessagePreview,
  readBotGroupListCollapsed,
  resolveBotGroupRailBadge,
  resolveEffectiveBotGroupRailCollapsed,
  summarizeBotGroupLiveWorkers,
  writeBotGroupListCollapsed,
  type BotGroupAskUserSummary,
} from "@/lib/botgroup-list-rail"
import type { BotGroup, BotGroupLiveActivity, BotGroupMessage } from "@/lib/gateway-api"
import { getConsoleDateLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"

function formatGroupListClock(iso?: string): string {
  if (!iso) return ""
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return ""
  const now = new Date()
  if (
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate()
  ) {
    return dt.toLocaleTimeString(getConsoleDateLocale(), { hour: "2-digit", minute: "2-digit" })
  }
  const month = String(dt.getMonth() + 1).padStart(2, "0")
  const day = String(dt.getDate()).padStart(2, "0")
  if (dt.getFullYear() === now.getFullYear()) {
    return `${month}/${day}`
  }
  return `${String(dt.getFullYear()).slice(-2)}/${month}/${day}`
}

export interface BotGroupListSidebarProps {
  groups: BotGroup[]
  loadingGroups: boolean
  groupError: string
  retryGroups: () => void
  selectedGroupId: string | null
  activeFeedLoaded?: boolean
  mobileShowDetail: boolean
  hasActiveGroup: boolean
  liveActivities: BotGroupLiveActivity[]
  activeLatestMsg?: BotGroupMessage
  activeAskUserSummary: BotGroupAskUserSummary
  onSelectGroup: (groupId: string) => void
  onOpenCreateGroup: () => void
  onOpenTemplateLibrary?: () => void
}

export function BotGroupListSidebar({
  groups,
  loadingGroups,
  groupError,
  retryGroups,
  selectedGroupId,
  activeFeedLoaded = true,
  mobileShowDetail,
  hasActiveGroup,
  liveActivities,
  activeLatestMsg,
  activeAskUserSummary,
  onSelectGroup,
  onOpenCreateGroup,
  onOpenTemplateLibrary,
}: BotGroupListSidebarProps) {
  const { isMobile } = useSidebar()
  const [groupsCollapsed, setGroupsCollapsed] = React.useState<boolean>(() =>
    readBotGroupListCollapsed()
  )

  const toggleGroupsCollapsed = React.useCallback(() => {
    setGroupsCollapsed((prev) => {
      const next = !prev
      writeBotGroupListCollapsed(next)
      return next
    })
  }, [])

  const isEmpty = !loadingGroups && groups.length === 0
  const railCollapsed = !groupError && resolveEffectiveBotGroupRailCollapsed({
    isMobile,
    collapsedPreference: groupsCollapsed,
    loadingGroups,
    groupCount: groups.length,
  })

  return (
    <TooltipProvider delay={150}>
      {/* 二级群列表栏：桌面端支持展开(256px)↔窄轨(64px)切换，移动端保持全宽切换 */}
      <aside
        data-rail-collapsed={railCollapsed ? "true" : "false"}
        className={cn(
          "flex w-full shrink-0 flex-col border-r border-border/60 bg-sidebar/80 transition-[width] duration-200 ease-[var(--handoff-ease-out)] motion-reduce:transition-none dark:bg-sidebar/40",
          railCollapsed ? "md:w-16" : "md:w-64",
          mobileShowDetail && hasActiveGroup ? "hidden md:flex" : "flex"
        )}
      >
        {railCollapsed ? (
          <div className="flex shrink-0 flex-col items-center gap-1 border-b border-border/60 py-2">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    onClick={toggleGroupsCollapsed}
                    aria-label="展开协作群列表"
                    aria-expanded={false}
                    className="size-10 rounded-xl text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronsRightIcon className="size-4" />
                  </Button>
                }
              />
              <TooltipContent side="right" sideOffset={8}>
                展开协作群列表
              </TooltipContent>
            </Tooltip>
            {onOpenTemplateLibrary && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      onClick={onOpenTemplateLibrary}
                      aria-label="人才市场"
                      className="size-10 rounded-xl text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <StoreIcon className="size-4" />
                    </Button>
                  }
                />
                <TooltipContent side="right" sideOffset={8}>
                  人才市场
                </TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    onClick={onOpenCreateGroup}
                    aria-label="新建协作群"
                    className="size-10 rounded-xl text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <PlusIcon className="size-4" />
                  </Button>
                }
              />
              <TooltipContent side="right" sideOffset={8}>
                新建协作群
              </TooltipContent>
            </Tooltip>
          </div>
        ) : (
          <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-border/60 px-3">
            <div className="flex items-center gap-1.5">
              <SidebarTrigger className="-ml-1 md:hidden" />
              <h1 className="text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">协作群</h1>
            </div>
            <div className="flex items-center gap-1">
              {!isMobile && !isEmpty && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        onClick={toggleGroupsCollapsed}
                        aria-label="收起协作群列表"
                        aria-expanded={true}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <ChevronsLeftIcon className="size-4" />
                      </Button>
                    }
                  />
                  <TooltipContent side="right" sideOffset={8}>
                    收起协作群列表
                  </TooltipContent>
                </Tooltip>
              )}
              {onOpenTemplateLibrary && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        onClick={onOpenTemplateLibrary}
                        aria-label="人才市场"
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <StoreIcon className="size-4" />
                      </Button>
                    }
                  />
                  <TooltipContent side="bottom" sideOffset={6}>
                    人才市场
                  </TooltipContent>
                </Tooltip>
              )}
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                onClick={onOpenCreateGroup}
                aria-label="新建协作群"
              >
                <PlusIcon />
              </Button>
            </div>
          </div>
        )}

        <ScrollArea
          viewportClassName="[overflow-anchor:none]"
          className={cn(
            "min-h-0 flex-1 pb-3",
            railCollapsed ? "px-2 pt-2" : "px-2"
          )}
        >
          <ListLoadError message={groupError} cached={groups.length > 0} loading={loadingGroups} retry={retryGroups} />
          {groupError && !groups.length ? null : loadingGroups && groups.length === 0 ? (
            railCollapsed ? (
              <div className="flex flex-col items-center gap-2 py-1">
                <Skeleton className="size-10 rounded-xl" />
                <Skeleton className="size-10 rounded-xl" />
                <Skeleton className="size-10 rounded-xl" />
                <Skeleton className="size-10 rounded-xl" />
              </div>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                <Skeleton className="h-14 w-full rounded-lg" />
                <Skeleton className="h-14 w-full rounded-lg" />
                <Skeleton className="h-14 w-full rounded-lg" />
              </div>
            )
          ) : groups.length === 0 ? (
            <Empty className="border-0 py-10">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UsersIcon />
                </EmptyMedia>
                <EmptyTitle className="text-sm">还没有协作群</EmptyTitle>
                <EmptyDescription className="text-xs">
                  将不同职能与模型的智能体拉进同一个群，只需描述需求，成员会按各自专长自主分工、互相接力完成任务。
                </EmptyDescription>
              </EmptyHeader>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {onOpenTemplateLibrary && (
                  <Button size="sm" onClick={onOpenTemplateLibrary}>
                    <StoreIcon data-icon="inline-start" />
                    人才市场
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={onOpenTemplateLibrary ? "outline" : "default"}
                  onClick={onOpenCreateGroup}
                >
                  <PlusIcon data-icon="inline-start" />
                  空白新建
                </Button>
              </div>
            </Empty>
          ) : (
            <div className="flex flex-col gap-1">
              {groups.map((group) => {
                const active = group.id === selectedGroupId
                const useLiveFeed = active && activeFeedLoaded
                const schedRunning = (group.scheduleSummary?.runningCount ?? 0) > 0
                const schedActive = group.scheduleSummary?.activeCount ?? 0
                const liveStats = useLiveFeed
                  ? summarizeBotGroupLiveWorkers(liveActivities, group.members)
                  : group.stats
                const liveCount = liveStats?.activeWorkerCount ?? 0
                const runningCount = liveStats?.runningWorkerCount
                const queuedCount = liveStats?.queuedWorkerCount
                const waitingApprovalCount = liveStats?.pendingApprovalCount ?? 0
                const waitingInputCount = liveStats?.pendingInputCount ?? 0
                const statsAskCount =
                  group.stats?.pendingAskCount ??
                  (Array.isArray(group.stats?.pendingAsks)
                    ? group.stats.pendingAsks.length
                    : undefined) ??
                  (group.stats?.pendingAsk ? 1 : 0)
                const statsAskQuestion = (
                  group.stats?.pendingAskQuestion ??
                  group.stats?.pendingAsks?.at(-1)?.question ??
                  ""
                ).trim()
                const useLiveAsk = useLiveFeed && Boolean(activeLatestMsg)
                const askUserCount = useLiveAsk ? activeAskUserSummary.count : statsAskCount
                const askUserQuestion = useLiveAsk
                  ? activeAskUserSummary.latestQuestion
                  : statsAskQuestion
                const railBadge = resolveBotGroupRailBadge({
                  askUserCount,
                  waitingApprovalCount,
                  waitingInputCount,
                  liveCount,
                  runningCount,
                  queuedCount,
                  schedRunning,
                })
                const hasAttention = railBadge.kind === "attention"
                const isRunning = railBadge.kind === "running"
                const isQueued = railBadge.kind === "queued"
                const hasRunningWorkers = (runningCount ?? liveCount) > 0
                const runningLabel = hasRunningWorkers ? "协作中" : "运行中"
                // 选中态与运行态正交分层：由卡片表面/左锚条专职表达选中，内部角标/胶囊/副文案表达运行状态
                const itemSurfaceRing = active ? "ring-card dark:ring-sidebar-accent" : "ring-sidebar"

                const liveText = liveStats?.activeWorkerSummary
                const currentLatestMsg = useLiveFeed ? activeLatestMsg : undefined
                const lastSender =
                  currentLatestMsg?.senderName || group.stats?.lastMessageSenderName || ""
                const lastPreview =
                  (currentLatestMsg
                    ? extractBotGroupMessagePreview(currentLatestMsg)
                    : group.stats?.lastMessagePreview) || ""
                const lastAt = currentLatestMsg?.createdAt || group.stats?.lastMessageAt
                const timeText = formatGroupListClock(lastAt)
                const fallbackMemberText = `${group.members?.length || 0} 位成员待命`
                const askUserSummaryText =
                  askUserCount > 0
                    ? askUserQuestion
                      ? `待拍板：${askUserQuestion}`
                      : "待你拍板，点击查看"
                    : ""
                const approvalFallbackText =
                  waitingApprovalCount > 0
                    ? liveText || `待你审批（${waitingApprovalCount} 项）`
                    : ""
                const inputFallbackText =
                  waitingInputCount > 0
                    ? liveText || `待你回答（${waitingInputCount} 项）`
                    : ""
                const scheduleText = queuedCount && queuedCount > 0
                  ? `定时任务运行中（另有 ${queuedCount} 项排队）`
                  : "定时任务运行中"
                const subtitleText =
                  askUserCount > 0
                    ? askUserSummaryText
                    : waitingApprovalCount > 0
                      ? approvalFallbackText
                      : waitingInputCount > 0
                        ? inputFallbackText
                      : isRunning
                        ? hasRunningWorkers
                          ? liveText || runningLabel
                          : scheduleText
                        : isQueued
                          ? liveText || railBadge.label
                          : lastPreview
                            ? `${lastSender ? `${lastSender}：` : ""}${lastPreview}`
                            : group.description?.trim() || fallbackMemberText

                if (railCollapsed) {
                  return (
                    <div key={group.id} className="group/rail relative flex justify-center">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "pointer-events-none absolute top-1/2 left-0 -translate-y-1/2 rounded-r-full transition-all",
                          active
                            ? "h-5 w-[3px] bg-primary"
                            : "h-2.5 w-[3px] bg-foreground/25 opacity-0 group-hover/rail:opacity-100"
                        )}
                      />
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <button
                              type="button"
                              onClick={() => onSelectGroup(group.id)}
                              aria-label={[group.name, subtitleText].filter(Boolean).join(" · ")}
                              aria-current={active ? "true" : undefined}
                              className={cn(
                                "relative flex size-12 items-center justify-center rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                active
                                  ? "border-foreground/12 bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:border-foreground/[0.17] dark:bg-sidebar-accent dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.32)]"
                                  : "border-transparent bg-transparent text-foreground/80 hover:bg-foreground/[0.05] hover:text-foreground dark:hover:bg-foreground/[0.07]"
                              )}
                            >
                              <div className="relative shrink-0">
                                <BotGroupAvatarStack
                                  members={group.members || []}
                                  busy={isRunning}
                                  queued={isQueued}
                                  frameless
                                  dotRingClassName={itemSurfaceRing}
                                />
                                {hasAttention && (
                                  <span
                                    className={cn(
                                      "pointer-events-none absolute -top-1 -right-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-warning px-1 text-[10px] leading-none font-bold text-foreground ring-2 tabular-nums dark:text-background",
                                      itemSurfaceRing
                                    )}
                                    aria-hidden="true"
                                  >
                                    {railBadge.label}
                                  </span>
                                )}
                              </div>
                            </button>
                          }
                        />
                        <TooltipContent
                          side="right"
                          sideOffset={8}
                          className="max-w-[240px] flex-col items-start gap-0.5 px-3 py-2"
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="truncate font-semibold text-background">
                              {group.name}
                            </span>
                            {timeText && (
                              <span className="shrink-0 text-[11px] text-background/70 tabular-nums">
                                {timeText}
                              </span>
                            )}
                          </div>
                          <p
                            className={cn(
                              "line-clamp-2 w-full text-[11px] leading-snug",
                              hasAttention
                                ? "font-medium text-warning dark:text-amber-700"
                                : isRunning
                                  ? "font-medium text-background/95"
                                  : "text-background/75"
                            )}
                          >
                            {subtitleText}
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  )
                }

                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => onSelectGroup(group.id)}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "relative flex w-full items-center gap-2.5 rounded-xl border py-2 pr-2.5 pl-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      active
                        ? "border-foreground/12 bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:border-foreground/[0.18] dark:bg-sidebar-accent dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_3px_rgba(0,0,0,0.34)]"
                        : "border-transparent bg-transparent text-foreground/80 hover:bg-foreground/[0.045] hover:text-foreground dark:hover:bg-foreground/[0.06]"
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "pointer-events-none absolute top-1/2 left-1 h-6 w-[3px] -translate-y-1/2 rounded-full bg-primary transition-all duration-150 motion-reduce:transition-none",
                        active ? "scale-y-100 opacity-100" : "scale-y-50 opacity-0"
                      )}
                    />
                    <div className="relative shrink-0">
                      <BotGroupAvatarStack
                        members={group.members || []}
                        busy={isRunning}
                        queued={isQueued}
                        dotRingClassName={itemSurfaceRing}
                        className={active ? "border-foreground/12 bg-muted/75 dark:bg-background/55" : undefined}
                      />
                      {hasAttention && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            "pointer-events-none absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-warning ring-2",
                            itemSurfaceRing
                          )}
                        />
                      )}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            "truncate text-sm",
                            active ? "font-semibold text-foreground" : "font-medium text-foreground/80"
                          )}
                        >
                          {group.name}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {askUserCount > 0 ? (
                            <Badge
                              variant="warning"
                              data-testid={`sidebar-botgroup-pending-ask-${group.id}`}
                              className="h-4 px-1.5 text-[10px] font-semibold [&>svg]:size-2.5!"
                            >
                              <ShieldAlertIcon aria-hidden="true" />
                              待拍板{askUserCount > 1 ? ` (${askUserCount})` : ""}
                            </Badge>
                          ) : waitingApprovalCount > 0 ? (
                            <Badge
                              variant="warning"
                              className="h-4 px-1.5 text-[10px] font-semibold [&>svg]:size-2.5!"
                            >
                              <ShieldAlertIcon aria-hidden="true" />
                              待审批
                            </Badge>
                          ) : waitingInputCount > 0 ? (
                            <Badge
                              variant="warning"
                              data-testid={`sidebar-botgroup-pending-input-${group.id}`}
                              className="h-4 px-1.5 text-[10px] font-semibold [&>svg]:size-2.5!"
                            >
                              <ShieldAlertIcon aria-hidden="true" />
                              待回答
                            </Badge>
                          ) : isRunning ? (
                            <Badge
                              variant="outline"
                              data-testid={`sidebar-botgroup-running-${group.id}`}
                              className="h-4 border-primary/30 bg-primary/10 px-1.5 text-[10px] font-semibold text-primary dark-graphite:border-info-border dark-graphite:bg-info-soft dark-graphite:text-info-foreground"
                            >
                              {runningLabel}
                            </Badge>
                          ) : isQueued ? (
                            <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-semibold [&>svg]:size-2.5!">
                              <ClockIcon aria-hidden="true" />
                              {railBadge.label}
                            </Badge>
                          ) : null}
                          {schedActive > 0 && !schedRunning && (
                            <CalendarClockIcon
                              className="size-3 text-muted-foreground/75"
                              aria-label={`${schedActive} 项定时调度中`}
                            />
                          )}
                          {timeText && (
                            <span
                              className={cn(
                                "text-[11px] tabular-nums",
                                active ? "text-foreground/65" : "text-muted-foreground"
                              )}
                            >
                              {timeText}
                            </span>
                          )}
                        </div>
                      </div>
                      <div
                        className={cn(
                          "truncate text-xs",
                          hasAttention
                            ? "font-semibold text-warning"
                            : isRunning
                              ? "font-medium text-primary dark-graphite:text-info-foreground"
                              : "text-muted-foreground"
                        )}
                      >
                        {subtitleText}
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </ScrollArea>
      </aside>
    </TooltipProvider>
  )
}
