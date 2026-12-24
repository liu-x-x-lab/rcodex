export type PluginPetState =
  | "failed"
  | "approval"
  | "completed"
  | "burst"
  | "running"
  | "thinking"
  | "sleep"
  | "idle"

export interface PluginPetSignals {
  /** 实时连接已确认断开或正在重连。首次连接中不算失败，避免桌宠闪一下哭脸。 */
  disconnected: boolean
  pendingApprovalCount: number
  runningCount: number
  queuedCount: number
  /** 每次检测到新的失败会话时递增，由宿主转换为 6 秒瞬态状态。 */
  failurePulse: number
  approvalTargetView?: string
  failureTargetView?: string
}

export const EMPTY_PLUGIN_PET_SIGNALS: PluginPetSignals = {
  disconnected: false,
  pendingApprovalCount: 0,
  runningCount: 0,
  queuedCount: 0,
  failurePulse: 0,
}

const ACTIVE_STATES = new Set<PluginPetState>(["burst", "running", "thinking"])
const URGENT_STATES = new Set<PluginPetState>(["failed", "approval"])

export const PET_IDLE_FREEZE_MS = 60_000

/**
 * 判定桌宠是否应冻结为静态首帧：
 * - 开启减弱动效、页面不可见/窗口失焦、处于 sleep 状态，或 idle 空闲超过 60s 时冻结；
 * - running/burst/thinking/approval/completed/failed 等活跃与瞬态在窗口活跃时正常播放。
 */
export function shouldFreezePetAnimation(input: {
  windowActive: boolean
  displayState: string
  idleFreezeReady: boolean
  reducedMotion: boolean
}): boolean {
  if (input.reducedMotion || !input.windowActive) return true
  if (input.displayState === "sleep") return true
  if (input.displayState === "idle" && input.idleFreezeReady) return true
  return false
}

function count(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

export function resolvePluginPetState(input: {
  disconnected: boolean
  pendingApprovalCount: number
  runningCount: number
  queuedCount: number
  failureActive: boolean
  completionActive: boolean
  sleepReady: boolean
}): PluginPetState {
  if (input.disconnected || input.failureActive) return "failed"
  if (count(input.pendingApprovalCount) > 0) return "approval"
  if (count(input.runningCount) >= 2) return "burst"
  if (count(input.runningCount) === 1) return "running"
  if (count(input.queuedCount) > 0) return "thinking"
  if (input.completionActive) return "completed"
  if (input.sleepReady) return "sleep"
  return "idle"
}

export function isPluginPetActiveState(state: PluginPetState): boolean {
  return ACTIVE_STATES.has(state)
}

export function isPluginPetUrgentState(state: PluginPetState): boolean {
  return URGENT_STATES.has(state)
}

export function pluginPetTransitionDelayMs(
  current: PluginPetState,
  next: PluginPetState,
  currentEnteredAt: number,
  now = Date.now()
): number {
  if (current === next) return Number.POSITIVE_INFINITY
  if (isPluginPetUrgentState(next)) return 0
  if (current === "sleep" && isPluginPetActiveState(next)) return 0

  let delay = 0
  if (isPluginPetActiveState(next) || next === "completed") {
    delay = 300
  }

  if (isPluginPetActiveState(current) && !isPluginPetUrgentState(next)) {
    delay = Math.max(delay, 1_500 - Math.max(0, now - currentEnteredAt))
  }
  return Math.max(0, delay)
}

export function pluginPetStatusSummary(signals: PluginPetSignals): string {
  const approvals = count(signals.pendingApprovalCount)
  const running = count(signals.runningCount)
  const queued = count(signals.queuedCount)
  if (signals.disconnected) return "连接暂时断开"
  if (approvals > 0) return `${approvals} 项待确认`
  if (running > 0) return `${running} 个任务进行中`
  if (queued > 0) return `${queued} 项正在排队`
  return "安静待命中"
}

export function pluginPetAriaLabel(state: PluginPetState, signals: PluginPetSignals): string {
  const summary = pluginPetStatusSummary(signals)
  if (state === "approval") return `小牛娘桌宠，${summary}，按回车查看`
  if (state === "failed") return `小牛娘桌宠，${summary}，按回车查看`
  if (state === "sleep") return "小牛娘桌宠，正在小憩，按回车唤醒"
  return `小牛娘桌宠，${summary}`
}

export interface PetSignalBotSummary {
  activeSummary?: string
  heartbeatState?: {
    running?: boolean
  }
  stats?: {
    activeTasks?: number
    awaitingConfirmation?: number
    runningChatCount?: number
    runningScheduleCount?: number
    pendingApprovalCount?: number
    pendingInputCount?: number
  }
  scheduleSummary?: {
    runningCount?: number
  }
}

export interface PetSignalGroupSummary {
  stats?: {
    activeWorkerCount?: number
    runningWorkerCount?: number
    queuedWorkerCount?: number
    pendingApprovalCount?: number
    pendingInputCount?: number
    pendingAsk?: boolean
    pendingAskCount?: number
  }
  scheduleSummary?: {
    runningCount?: number
  }
}

export interface TaskBotLiveStatsPatch {
  activeSummary?: string
  heartbeatRunning?: boolean
  runningScheduleCount?: number
  stats: {
    activeTasks: number
    awaitingConfirmation: number
    runningChatCount: number
    runningScheduleCount: number
    pendingApprovalCount: number
    pendingInputCount: number
  }
}

const ACTIVE_TASKBOT_TASK_STATUSES = new Set([
  "queued",
  "analyzing",
  "queued_execute",
  "running",
  "executing",
  "waiting_approval",
  "waiting_input",
])

const WAITING_APPROVAL_SUMMARY_RE =
  /等待(?:权限)?(?:审批|确认)|等待你回答|waiting[_\s-]?(?:approval|input)/i

function resolveBotRunningChatCount(
  bot: PetSignalBotSummary,
  activeTasks: number,
  heartbeatRunning: boolean,
  scheduleRunning: number
): number {
  if (typeof bot.stats?.runningChatCount === "number") {
    return count(bot.stats.runningChatCount)
  }
  const summary = bot.activeSummary?.trim() ?? ""
  if (!summary || WAITING_APPROVAL_SUMMARY_RE.test(summary)) {
    return 0
  }
  if (summary === "正在思考与回复…") {
    return 1
  }
  // 兼容旧后端：无 runningChatCount 时，仅在无其他运行来源且非排队描述时将非等待审批的 activeSummary 视作对话运行态。
  if (
    activeTasks === 0 &&
    !heartbeatRunning &&
    scheduleRunning === 0 &&
    !/^排队/.test(summary)
  ) {
    return 1
  }
  return 0
}

/** 从智能体聊天页的实时对话与任务详情提取全局列表 stats 补丁，驱动桌宠即时响应。 */
export function buildTaskBotLiveStatsPatch(input: {
  chatData?: {
    thread?: { status?: string; pendingInput?: { status?: string } } | null
    activeTasks?: ReadonlyArray<{ status?: string; pendingInput?: { status?: string } }> | null
    liveActivity?: { kind?: string; status?: string; label?: string } | null
    heartbeatState?: { running?: boolean } | null
    scheduleSummary?: { runningCount?: number } | null
  } | null
  sending?: boolean
  runningHeartbeatQuick?: boolean
  waitingApprovalsCount?: number
  waitingInputsCount?: number
}): TaskBotLiveStatsPatch {
  const chatData = input.chatData
  const tasks = chatData?.activeTasks ?? []
  const activeTasks = tasks.filter((t) => ACTIVE_TASKBOT_TASK_STATUSES.has(t.status ?? "")).length
  const awaitingConfirmation = tasks.filter((t) => t.status === "awaiting_confirmation").length
  const threadOrTaskWaitingInput =
    chatData?.thread?.status === "waiting_input" ||
    chatData?.thread?.pendingInput?.status === "pending" ||
    tasks.some((t) => t.status === "waiting_input" || t.pendingInput?.status === "pending")
  const pendingInputCount = Math.max(
    count(input.waitingInputsCount ?? 0),
    threadOrTaskWaitingInput ? 1 : 0
  )
  const isChatRunning = Boolean(
    input.sending ||
      chatData?.thread?.status === "running" ||
      (chatData?.liveActivity?.kind === "chat" &&
        chatData?.liveActivity?.status !== "waiting_approval" &&
        chatData?.liveActivity?.status !== "waiting_input")
  )
  const runningChatCount = isChatRunning ? 1 : 0
  const heartbeatRunning = Boolean(chatData?.heartbeatState?.running || input.runningHeartbeatQuick)
  const runningScheduleCount = count(chatData?.scheduleSummary?.runningCount ?? 0)
  const threadOrTaskWaitingApproval =
    chatData?.thread?.status === "waiting_approval" ||
    tasks.some((t) => t.status === "waiting_approval")
  const pendingApprovalCount = Math.max(
    count(input.waitingApprovalsCount ?? 0),
    threadOrTaskWaitingApproval ? 1 : 0
  )

  let activeSummary: string | undefined
  if (isChatRunning) {
    activeSummary = chatData?.liveActivity?.label?.trim() || "正在思考与回复…"
  } else if (pendingApprovalCount > 0) {
    activeSummary = "等待权限审批…"
  } else if (pendingInputCount > 0) {
    activeSummary = "等待你回答问题…"
  } else if (heartbeatRunning) {
    activeSummary = "正在执行主动巡检…"
  } else if (runningScheduleCount > 0) {
    activeSummary = "正在执行定时任务…"
  } else if (activeTasks > 0) {
    activeSummary = chatData?.liveActivity?.label?.trim() || "正在执行任务…"
  }

  return {
    activeSummary,
    heartbeatRunning,
    runningScheduleCount,
    stats: {
      activeTasks,
      awaitingConfirmation,
      runningChatCount,
      runningScheduleCount,
      pendingApprovalCount,
      pendingInputCount,
    },
  }
}

/** 聚合普通会话、协作群、智能体与记忆治理的实时状态，驱动桌宠动作与跳转目标。 */
export function deriveConsolePetSignals(input: {
  disconnected: boolean
  sessionRunningCount: number
  sessionQueuedCount: number
  pendingSessionApprovalCount: number
  pendingMemoryApprovalCount: number
  bots: readonly PetSignalBotSummary[]
  groups: readonly PetSignalGroupSummary[]
  failurePulse: number
}): PluginPetSignals {
  let botRunningCount = 0
  let pendingTaskBotCount = 0
  for (const bot of input.bots) {
    const activeTasks = count(bot.stats?.activeTasks ?? 0)
    const heartbeatRunning = Boolean(bot.heartbeatState?.running)
    const scheduleRunning = Math.max(
      count(bot.scheduleSummary?.runningCount ?? 0),
      count(bot.stats?.runningScheduleCount ?? 0)
    )
    const chatRunning = resolveBotRunningChatCount(
      bot,
      activeTasks,
      heartbeatRunning,
      scheduleRunning
    )
    botRunningCount += activeTasks + chatRunning + (heartbeatRunning ? 1 : 0) + scheduleRunning
    pendingTaskBotCount +=
      count(bot.stats?.awaitingConfirmation ?? 0) +
      count(bot.stats?.pendingApprovalCount ?? 0) +
      count(bot.stats?.pendingInputCount ?? 0)
  }

  let groupRunningCount = 0
  let groupQueuedCount = 0
  let groupPendingApprovalCount = 0
  for (const group of input.groups) {
    const workerRunning =
      typeof group.stats?.runningWorkerCount === "number"
        ? count(group.stats.runningWorkerCount)
        : count(group.stats?.activeWorkerCount ?? 0)
    groupRunningCount += workerRunning + count(group.scheduleSummary?.runningCount ?? 0)
    groupQueuedCount += count(group.stats?.queuedWorkerCount ?? 0)
    groupPendingApprovalCount +=
      count(group.stats?.pendingApprovalCount ?? 0) +
      count(group.stats?.pendingInputCount ?? 0) +
      Math.max(count(group.stats?.pendingAskCount ?? 0), group.stats?.pendingAsk ? 1 : 0)
  }

  const sessionPending = count(input.pendingSessionApprovalCount)
  const memoryPending = count(input.pendingMemoryApprovalCount)
  const pendingApprovalCount =
    sessionPending + memoryPending + pendingTaskBotCount + groupPendingApprovalCount

  const approvalTargetView =
    sessionPending > 0
      ? "sessions"
      : groupPendingApprovalCount > 0
        ? "botgroups"
        : pendingTaskBotCount > 0
          ? "taskbots"
          : memoryPending > 0
            ? "memory"
            : "sessions"

  return {
    disconnected: input.disconnected,
    pendingApprovalCount,
    runningCount: count(input.sessionRunningCount) + groupRunningCount + botRunningCount,
    queuedCount: count(input.sessionQueuedCount) + groupQueuedCount,
    failurePulse: count(input.failurePulse),
    approvalTargetView,
    failureTargetView: "sessions",
  }
}
