import type { BotGroupLiveActivity, PlanSnapshot, PlanStep } from "./gateway-api"

export type NormalizedPlanStepStatus = "completed" | "inProgress" | "pending"

export interface PlanSnapshotSummary {
  totalCount: number
  doneCount: number
  percent: number
  allDone: boolean
  focusSummary: string
  archiveLabel: string
  archiveTone: "completed" | "interrupted" | "incomplete"
}

export function normalizePlanStepStatus(status?: string): NormalizedPlanStepStatus {
  if (status === "completed") return "completed"
  if (status === "inProgress" || status === "in_progress") return "inProgress"
  return "pending"
}

/** 提炼任务清单进度统计与单行摘要（严格纯中文，无技术术语）。 */
export function summarizePlanSnapshot(plan?: PlanSnapshot | null): PlanSnapshotSummary {
  const steps: PlanStep[] = Array.isArray(plan?.steps) ? plan.steps : []
  const totalCount = steps.length
  const doneCount = steps.filter((s) => normalizePlanStepStatus(s.status) === "completed").length
  const percent = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0
  const allDone = totalCount > 0 && doneCount === totalCount

  const activeStep = steps.find((s) => normalizePlanStepStatus(s.status) === "inProgress")
  const pendingStep = steps.find((s) => normalizePlanStepStatus(s.status) === "pending")
  const focusSummary = allDone
    ? "已全部完成"
    : activeStep?.step || pendingStep?.step || "已全部完成"

  if (allDone) {
    return {
      totalCount,
      doneCount,
      percent,
      allDone,
      focusSummary,
      archiveLabel: "任务清单 · 已完成",
      archiveTone: "completed",
    }
  }
  if (plan?.interrupted) {
    return {
      totalCount,
      doneCount,
      percent,
      allDone,
      focusSummary,
      archiveLabel: "任务清单 · 已中断",
      archiveTone: "interrupted",
    }
  }
  return {
    totalCount,
    doneCount,
    percent,
    allDone,
    focusSummary,
    archiveLabel: "任务清单 · 未全部完成",
    archiveTone: "incomplete",
  }
}

/** 精确比对两份 PlanSnapshot 是否等价，避免静默轮询复用旧消息对象时遗漏留档或实时刷新。 */
export function arePlanSnapshotsEqual(
  a?: PlanSnapshot | null,
  b?: PlanSnapshot | null
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (
    a.updatedAt !== b.updatedAt ||
    Boolean(a.interrupted) !== Boolean(b.interrupted) ||
    (a.explanation ?? "") !== (b.explanation ?? "") ||
    a.steps.length !== b.steps.length
  ) {
    return false
  }
  for (let i = 0; i < a.steps.length; i += 1) {
    const sa = a.steps[i]
    const sb = b.steps[i]
    if (!sa || !sb || sa.step !== sb.step || sa.status !== sb.status) {
      return false
    }
  }
  return true
}

/** 计算 PlanSnapshot 轻量签名，供轮询元信息去重比较使用。 */
export function buildPlanSignature(plan?: PlanSnapshot | null): string {
  if (!plan || plan.steps.length === 0) return ""
  const stepsSig = plan.steps
    .map((s) => `${normalizePlanStepStatus(s.status)}:${s.step}`)
    .join(";")
  return `${plan.updatedAt}:${plan.interrupted ? 1 : 0}:${plan.explanation ?? ""}:${stepsSig}`
}

export type GroupPlanFocusMode = "auto" | "reading" | "locked"

export interface GroupPlanFocusState {
  expanded: boolean
  focusMode: GroupPlanFocusMode
  focusedBotId: string | null
  /** 审批条出现时已执行过一次自动让位折叠；待审批持续期间不再反复强行收起用户的手动查阅 */
  yieldedForApproval: boolean
}

export const INITIAL_GROUP_PLAN_FOCUS_STATE: GroupPlanFocusState = {
  expanded: false,
  focusMode: "auto",
  focusedBotId: null,
  yieldedForApproval: false,
}

export type GroupPlanFocusAction =
  | {
      type: "sync"
      activities: BotGroupLiveActivity[]
      hasWaitingApproval: boolean
    }
  | {
      type: "toggle_expand"
      activities: BotGroupLiveActivity[]
    }
  | {
      type: "collapse"
    }
  | {
      type: "select_bot"
      botId: string
      activities: BotGroupLiveActivity[]
    }
  | {
      type: "reset"
    }

export function filterPlanActivities(
  activities: BotGroupLiveActivity[]
): BotGroupLiveActivity[] {
  return activities.filter((act) => (act.plan?.steps?.length ?? 0) > 0)
}

function getActivityPlanTimestampMs(act: BotGroupLiveActivity): number {
  const raw = act.plan?.updatedAt || act.updatedAt || ""
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : 0
}

function pickLatestPlanActivity(
  planActivities: BotGroupLiveActivity[]
): BotGroupLiveActivity | undefined {
  if (planActivities.length === 0) return undefined
  let best = planActivities[0]!
  let bestMs = getActivityPlanTimestampMs(best)
  for (let i = 1; i < planActivities.length; i += 1) {
    const candidate = planActivities[i]!
    const candidateMs = getActivityPlanTimestampMs(candidate)
    if (candidateMs > bestMs) {
      best = candidate
      bestMs = candidateMs
    }
  }
  return best
}

/**
 * 协作群底栏任务清单多成员「防乱跳」焦点锁定状态机：
 * - 0 位成员带 Plan 时完全归零隐藏；
 * - 展开态（无论自动阅读锁还是手动胶囊锁）绝不因其他成员推进而切走当前焦点；
 * - 聚焦成员离场时，若仍有剩余带 Plan 成员则平滑回退至最新更新者继续阅读；
 * - 待审批操作从无到有时自动折叠让位，审批结束后保持折叠不自动弹开。
 */
export function resolveGroupPlanFocusState(
  prev: GroupPlanFocusState,
  action: GroupPlanFocusAction
): GroupPlanFocusState {
  if (action.type === "reset") {
    return INITIAL_GROUP_PLAN_FOCUS_STATE
  }

  if (action.type === "collapse") {
    if (!prev.expanded) return prev
    return {
      ...prev,
      expanded: false,
      focusMode: prev.focusMode === "locked" ? "locked" : "auto",
    }
  }

  const planActivities = filterPlanActivities(action.activities)

  if (planActivities.length === 0) {
    if (
      !prev.expanded &&
      prev.focusMode === "auto" &&
      prev.focusedBotId === null &&
      !prev.yieldedForApproval
    ) {
      return prev
    }
    return INITIAL_GROUP_PLAN_FOCUS_STATE
  }

  const latest = pickLatestPlanActivity(planActivities)!
  const hasPrevFocus =
    prev.focusedBotId !== null &&
    planActivities.some((act) => act.botId === prev.focusedBotId)

  if (action.type === "toggle_expand") {
    if (prev.expanded) {
      return {
        ...prev,
        expanded: false,
        focusMode: prev.focusMode === "locked" ? "locked" : "auto",
      }
    }
    const nextFocusedBotId = hasPrevFocus ? prev.focusedBotId : latest.botId
    return {
      ...prev,
      expanded: true,
      focusMode: prev.focusMode === "locked" && hasPrevFocus ? "locked" : "reading",
      focusedBotId: nextFocusedBotId,
    }
  }

  if (action.type === "select_bot") {
    const exists = planActivities.some((act) => act.botId === action.botId)
    if (!exists) return prev
    if (prev.expanded && prev.focusedBotId === action.botId) {
      return {
        ...prev,
        expanded: false,
        focusMode: "locked",
      }
    }
    return {
      ...prev,
      expanded: true,
      focusMode: "locked",
      focusedBotId: action.botId,
    }
  }

  // action.type === "sync"
  let expanded = prev.expanded
  let focusMode = prev.focusMode
  let focusedBotId = prev.focusedBotId
  let yieldedForApproval = prev.yieldedForApproval

  if (action.hasWaitingApproval) {
    if (!yieldedForApproval) {
      yieldedForApproval = true
      if (expanded) {
        expanded = false
        if (focusMode === "reading") {
          focusMode = "auto"
        }
      }
    }
  } else if (yieldedForApproval) {
    yieldedForApproval = false
  }

  if (!hasPrevFocus) {
    focusedBotId = latest.botId
    focusMode = expanded ? "reading" : "auto"
  } else if (focusMode === "auto" && !expanded) {
    focusedBotId = latest.botId
  }

  if (
    expanded === prev.expanded &&
    focusMode === prev.focusMode &&
    focusedBotId === prev.focusedBotId &&
    yieldedForApproval === prev.yieldedForApproval
  ) {
    return prev
  }

  return {
    expanded,
    focusMode,
    focusedBotId,
    yieldedForApproval,
  }
}
