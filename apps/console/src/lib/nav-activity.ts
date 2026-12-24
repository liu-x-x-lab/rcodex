import type { ConsoleNavView } from "@/components/app-shell"
import type { ConsoleSessionEventNotice } from "@/lib/console-realtime"
import type { BotGroup, TaskBot } from "@/lib/gateway-api"
import type { SessionSummaryItem } from "@/lib/sessions-api"

const LIVE_SESSION_STATUSES = new Set(["running", "starting", "queued"])
const QUEUED_SESSION_STATUSES = new Set(["starting", "queued"])

function isTrackableRegularSession(item: Partial<SessionSummaryItem> | undefined): boolean {
  if (!item?.id) return false
  if (typeof item.visibleInSessionList === "boolean") return item.visibleInSessionList
  // REST 列表和旧 Gateway 不一定带可见性标记，兼容归档及内部会话元数据。
  return !(
    item.hidden || item.hiddenAt?.trim() || item.internalOrigin ||
    item.scheduleId || item.scheduleRunId || item.approvalDelegationPolicy ||
    item.sessionType === "taskbot" || item.sessionType === "botgroup"
  )
}

interface SessionNavState {
  runningIds: Set<string>
  activeRunningIds: Set<string>
  queuedIds: Set<string>
  knownVisibleIds: Set<string>
  pendingApprovals: Map<string, number>
}

export function createSessionNavState(): SessionNavState {
  return {
    runningIds: new Set(),
    activeRunningIds: new Set(),
    queuedIds: new Set(),
    knownVisibleIds: new Set(),
    pendingApprovals: new Map(),
  }
}

/** 运行点、事件兜底和待审批数字都只记录列表中的活动会话。 */
export function syncSessionNavFromSummary(
  { runningIds, activeRunningIds, queuedIds, knownVisibleIds, pendingApprovals }: SessionNavState,
  items: readonly SessionSummaryItem[],
  replaceAll = false
) {
  if (replaceAll) {
    runningIds.clear()
    activeRunningIds.clear()
    queuedIds.clear()
    knownVisibleIds.clear()
    pendingApprovals.clear()
  }
  for (const item of items) {
    if (!item?.id) continue
    if (!isTrackableRegularSession(item)) {
      runningIds.delete(item.id)
      activeRunningIds.delete(item.id)
      queuedIds.delete(item.id)
      knownVisibleIds.delete(item.id)
      pendingApprovals.delete(item.id)
      continue
    }
    knownVisibleIds.add(item.id)
    if (LIVE_SESSION_STATUSES.has(item.status)) {
      runningIds.add(item.id)
    } else {
      runningIds.delete(item.id)
    }
    if (item.status === "running") {
      activeRunningIds.add(item.id)
    } else {
      activeRunningIds.delete(item.id)
    }
    if (QUEUED_SESSION_STATUSES.has(item.status)) {
      queuedIds.add(item.id)
    } else {
      queuedIds.delete(item.id)
    }
    const hasExplicitCount =
      typeof item.pendingApprovalCount === "number" &&
      Number.isFinite(item.pendingApprovalCount)
    const statusPending = item.status === "waiting-approval" ? 1 : 0
    const count = hasExplicitCount
      ? Math.max(0, item.pendingApprovalCount!, statusPending)
      : statusPending > 0
        ? Math.max(pendingApprovals.get(item.id) ?? 0, 1)
        : 0
    if (count > 0) {
      pendingApprovals.set(item.id, count)
    } else {
      pendingApprovals.delete(item.id)
    }
  }
  let pendingApprovalCount = 0
  for (const count of pendingApprovals.values()) pendingApprovalCount += count
  return { runningCount: runningIds.size, pendingApprovalCount }
}

/** 读取供桌宠消费的普通会话运行中（running）与思考/启动中（starting/queued）计数。 */
export function getSessionPetSignalCounts(state: SessionNavState): {
  runningCount: number
  queuedCount: number
} {
  return {
    runningCount: state.activeRunningIds.size,
    queuedCount: state.queuedIds.size,
  }
}

/**
 * 判断一次 console-sessions-update 是否包含值得在非「会话」页提示的可见会话动态。
 */
export function hasMeaningfulSessionUpdate(
  sessions: readonly SessionSummaryItem[],
  events: readonly ConsoleSessionEventNotice[],
  knownVisibleIds: ReadonlySet<string>
): boolean {
  const excludedIds = new Set<string>()
  for (const item of sessions) {
    if (isTrackableRegularSession(item)) return true
    if (item?.id) excludedIds.add(item.id)
  }

  for (const notice of events) {
    if (!notice?.sessionId || excludedIds.has(notice.sessionId)) continue
    if (notice.visibleInSessionList ?? knownVisibleIds.has(notice.sessionId)) return true
  }
  return false
}

export interface WorkspaceNavDots {
  hasSessionActivity: boolean
  sessionActivityPulse: boolean
  hasTaskBotActivity: boolean
  taskBotActivityPulse: boolean
  hasBotGroupActivity: boolean
  botGroupActivityTone: "warning" | "primary" | "info"
  botGroupActivityPulse: boolean
}

/** 计算侧栏一级「会话 / 智能体 / 协作群」的动态小点提醒态（当前页自动收起未读提醒）。 */
export function deriveWorkspaceNavDots(
  activeView: ConsoleNavView,
  state: {
    runningSessionsCount: number
    unreadSessionActivity: boolean
    bots: readonly TaskBot[]
    unreadTaskBotActivity: boolean
    groups: readonly BotGroup[]
    unreadBotGroupActivity: boolean
  }
): WorkspaceNavDots {
  const sessionRunning = state.runningSessionsCount > 0
  const hasSessionActivity =
    activeView !== "sessions" && (sessionRunning || state.unreadSessionActivity)

  const taskBotRunning = state.bots.some(
    (bot) => (bot.stats?.activeTasks ?? 0) > 0 || (bot.scheduleSummary?.runningCount ?? 0) > 0
  )
  const hasTaskBotActivity =
    activeView !== "taskbots" && (taskBotRunning || state.unreadTaskBotActivity)

  const groupPendingAttention = state.groups.some(
    (group) =>
      (group.stats?.pendingApprovalCount ?? 0) > 0 ||
      (group.stats?.pendingInputCount ?? 0) > 0 ||
      (group.stats?.pendingAskCount ?? 0) > 0 ||
      Boolean(group.stats?.pendingAsk)
  )
  const groupRunning = state.groups.some(
    (group) =>
      (group.stats?.activeWorkerCount ?? 0) > 0 ||
      (group.stats?.runningWorkerCount ?? 0) > 0 ||
      (group.stats?.queuedWorkerCount ?? 0) > 0 ||
      (group.scheduleSummary?.runningCount ?? 0) > 0
  )
  const hasBotGroupActivity =
    activeView !== "botgroups" &&
    (groupPendingAttention || groupRunning || state.unreadBotGroupActivity)
  const botGroupActivityTone: "warning" | "primary" | "info" = groupPendingAttention
    ? "warning"
    : groupRunning
      ? "primary"
      : "info"

  return {
    hasSessionActivity,
    sessionActivityPulse: hasSessionActivity && sessionRunning,
    hasTaskBotActivity,
    taskBotActivityPulse: hasTaskBotActivity && taskBotRunning,
    hasBotGroupActivity,
    botGroupActivityTone,
    botGroupActivityPulse: hasBotGroupActivity && groupRunning,
  }
}

export function deriveTaskBoardNavIndicator({
  attentionCount = 0, runningCount = 0,
}: { attentionCount?: number; runningCount?: number }) {
  const normalize = (n: number) => Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0
  const attention = normalize(attentionCount)
  const running = normalize(runningCount)
  const hasOpenTasks = attention + running > 0
  const label = [
    attention && `${attention} 项待关注`,
    running && `${running} 项进行中`,
  ].filter(Boolean).join("，")
  // 混合状态只显示待关注点，提示仍保留两类计数。
  return {
    hasOpenTasks,
    showDot: hasOpenTasks,
    dotTone: attention ? "warning" as const : running ? "info" as const : undefined,
    dotPulse: !attention && running > 0,
    dotAriaLabel: label || undefined,
    dotTooltip: label ? `任务看板（${label}）` : undefined,
  }
}
