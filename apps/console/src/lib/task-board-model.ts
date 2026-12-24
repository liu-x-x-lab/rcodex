import type {
  BoardTaskAttentionReason,
  BoardTaskColumnStatus,
  BoardTaskStep,
  BotGroupBoardMergeGroup,
  BotGroupBoardTask,
  TaskBoardRange,
} from "./gateway-api"

export type TaskBoardViewMode = "board" | "flow"

export const TASK_BOARD_VIEW_MODE_STORAGE_KEY = "rcodex.console.taskBoard.viewMode"
export const TASK_BOARD_RANGE_STORAGE_KEY = "rcodex.console.taskBoard.range"
export const TASK_BOARD_FLOW_MAX_VISIBLE_COLS = 5
export const TASK_BOARD_FLOW_MAX_PARALLEL_PER_COL = 3
export const TASK_BOARD_FLOW_DEFAULT_VISIBLE_LANES = 12
export const TASK_BOARD_FLOW_DEFAULT_DONE_LIMIT = TASK_BOARD_FLOW_DEFAULT_VISIBLE_LANES
export const TASK_BOARD_FLOW_GPU_LOAD_SHEDDING_THRESHOLD = 3

export interface PackedStepColumn {
  kind: "col"
  col: number
  visibleSteps: BoardTaskStep[]
  overflowSteps: BoardTaskStep[]
}

export interface CollapsedStepsColumn {
  kind: "collapsed"
  id: string
  steps: BoardTaskStep[]
}

export type FlowTrackColumnItem = PackedStepColumn | CollapsedStepsColumn

export interface MergedBranchLane {
  task: BotGroupBoardTask
  preSteps: BoardTaskStep[]
  isPrimary: boolean
}

export interface SingleFlowLaneUnit {
  kind: "single"
  id: string
  task: BotGroupBoardTask
  effectiveStatus: BoardTaskColumnStatus
  attentionReason?: BoardTaskAttentionReason
  participantBotIds: string[]
  updatedAt: string
}

export interface MergedFlowLaneUnit {
  kind: "merged"
  id: string
  mergeGroup: BotGroupBoardMergeGroup
  primaryTask: BotGroupBoardTask
  secondaryTasks: BotGroupBoardTask[]
  allTasks: BotGroupBoardTask[]
  branches: MergedBranchLane[]
  postSteps: BoardTaskStep[]
  effectiveStatus: BoardTaskColumnStatus
  attentionReason?: BoardTaskAttentionReason
  participantBotIds: string[]
  updatedAt: string
}

export type FlowTaskLaneUnit = SingleFlowLaneUnit | MergedFlowLaneUnit

const ATTENTION_REASON_ORDER: Record<BoardTaskAttentionReason, number> = {
  waiting_user: 0,
  error_interrupted: 1,
  unclaimed: 2,
}

const COLUMN_STATUS_ORDER: Record<BoardTaskColumnStatus, number> = {
  attention: 0,
  running: 1,
  done: 2,
  ignored: 3,
}

function resolveTaskLastExecuted(task: BotGroupBoardTask): { ms: number; iso: string } {
  let stepMaxMs = 0
  let stepMaxIso = ""
  let hasRunningStep = false
  for (const step of task.steps) {
    if (step.state === "running") {
      hasRunningStep = true
    }
    for (const candidate of [step.at, step.startedAt]) {
      if (!candidate) continue
      const ms = Date.parse(candidate)
      if (Number.isFinite(ms) && ms > stepMaxMs) {
        stepMaxMs = ms
        stepMaxIso = candidate
      }
    }
  }
  const updatedMs = Date.parse(task.updatedAt) || 0
  const createdMs = Date.parse(task.createdAt) || 0
  if (stepMaxMs > 0) {
    if ((hasRunningStep || task.effectiveStatus === "running") && updatedMs > stepMaxMs) {
      return { ms: updatedMs, iso: task.updatedAt || stepMaxIso }
    }
    return { ms: stepMaxMs, iso: stepMaxIso }
  }
  if (updatedMs >= createdMs && updatedMs > 0) {
    return { ms: updatedMs, iso: task.updatedAt || task.createdAt || "" }
  }
  return {
    ms: Math.max(updatedMs, createdMs),
    iso: task.createdAt || task.updatedAt || "",
  }
}

/** 获取任务最后一步执行毫秒时间戳（优先取 steps 最大有效 at/startedAt，无步骤时间回退 updatedAt || createdAt，绝不被旧 completedAt 拉偏）。 */
export function getTaskLastExecutedTimeMs(task: BotGroupBoardTask): number {
  return resolveTaskLastExecuted(task).ms
}

/** 获取任务最后一步执行 ISO 时间（与 `getTaskLastExecutedTimeMs` 严格同源）。 */
export function getTaskLastExecutedAt(task: BotGroupBoardTask): string {
  return resolveTaskLastExecuted(task).iso
}

function getBoardTaskSortSeq(task: BotGroupBoardTask): number {
  return Math.max(task.latestSeq || 0, task.rootSeq || 0)
}

/** 列表统一排序器：严格按最后一步执行时间倒序排列（同毫秒时按 latestSeq 倒序）。 */
export function compareBoardTasks(a: BotGroupBoardTask, b: BotGroupBoardTask): number {
  const timeDiff = getTaskLastExecutedTimeMs(b) - getTaskLastExecutedTimeMs(a)
  if (timeDiff !== 0) return timeDiff
  return getBoardTaskSortSeq(b) - getBoardTaskSortSeq(a)
}

function compareUrgencyForAggregate(a: BotGroupBoardTask, b: BotGroupBoardTask): number {
  const statusDiff =
    (COLUMN_STATUS_ORDER[a.effectiveStatus] ?? 9) -
    (COLUMN_STATUS_ORDER[b.effectiveStatus] ?? 9)
  if (statusDiff !== 0) return statusDiff
  if (a.effectiveStatus === "attention" && b.effectiveStatus === "attention") {
    const rA = a.attentionReason ? (ATTENTION_REASON_ORDER[a.attentionReason] ?? 9) : 9
    const rB = b.attentionReason ? (ATTENTION_REASON_ORDER[b.attentionReason] ?? 9) : 9
    if (rA !== rB) return rA - rB
  }
  return compareBoardTasks(a, b)
}

export function splitBoardColumns(tasks: readonly BotGroupBoardTask[]): {
  attention: BotGroupBoardTask[]
  running: BotGroupBoardTask[]
  done: BotGroupBoardTask[]
  ignored: BotGroupBoardTask[]
} {
  const attention: BotGroupBoardTask[] = []
  const running: BotGroupBoardTask[] = []
  const done: BotGroupBoardTask[] = []
  const ignored: BotGroupBoardTask[] = []

  for (const task of tasks) {
    if (task.effectiveStatus === "attention") attention.push(task)
    else if (task.effectiveStatus === "running") running.push(task)
    else if (task.effectiveStatus === "done") done.push(task)
    else if (task.effectiveStatus === "ignored") ignored.push(task)
  }

  attention.sort(compareBoardTasks)
  running.sort(compareBoardTasks)
  done.sort(compareBoardTasks)
  ignored.sort(compareBoardTasks)

  return { attention, running, done, ignored }
}

function collectParticipantBotIds(tasks: readonly BotGroupBoardTask[]): string[] {
  const set = new Set<string>()
  for (const task of tasks) {
    if (task.owner?.botId) set.add(task.owner.botId)
    for (const step of task.steps) {
      if (step.botId) set.add(step.botId)
    }
  }
  return Array.from(set)
}

function aggregateEffectiveStatus(tasks: readonly BotGroupBoardTask[]): {
  effectiveStatus: BoardTaskColumnStatus
  attentionReason?: BoardTaskAttentionReason
} {
  const activeTasks = tasks.filter((t) => t.effectiveStatus !== "ignored")
  if (activeTasks.length === 0) {
    return { effectiveStatus: "ignored" }
  }
  const sorted = [...activeTasks].sort(compareUrgencyForAggregate)
  return {
    effectiveStatus: sorted[0]!.effectiveStatus,
    attentionReason: sorted[0]!.attentionReason,
  }
}

function splitStepsAtMergedAt(
  steps: readonly BoardTaskStep[],
  mergedAtMs: number
): { preSteps: BoardTaskStep[]; postSteps: BoardTaskStep[] } {
  if (!Number.isFinite(mergedAtMs)) {
    return { preSteps: [...steps], postSteps: [] }
  }
  const preSteps: BoardTaskStep[] = []
  const postSteps: BoardTaskStep[] = []
  for (const step of steps) {
    const stepRef = step.startedAt || step.at
    const startedMs = stepRef ? Date.parse(stepRef) : NaN
    if (Number.isFinite(startedMs) && startedMs > mergedAtMs) {
      postSteps.push(step)
    } else {
      preSteps.push(step)
    }
  }
  return { preSteps, postSteps }
}

/**
 * 构建过程流向图轨道渲染单元（`single | merged`）：
 * - 忽略态任务不进入流向轨道；
 * - 命中同群 `mergeGroup` 且主线与至少 1 条并入分支均存在时，按 `mergedAt` 切分入支与共享 `postSteps`；
 * - 保证每条任务严格仅出现在 1 条轨道中。
 */
export function buildTaskBoardLaneUnits(
  tasks: readonly BotGroupBoardTask[],
  mergeGroups: readonly BotGroupBoardMergeGroup[]
): FlowTaskLaneUnit[] {
  const activeTasks = tasks.filter((t) => t.effectiveStatus !== "ignored")
  const byId = new Map(activeTasks.map((t) => [t.id, t]))
  const consumedTaskIds = new Set<string>()
  const lanes: FlowTaskLaneUnit[] = []

  for (const mg of mergeGroups) {
    const primary = byId.get(mg.primaryTaskId)
    if (!primary || consumedTaskIds.has(primary.id)) continue
    const secondaries = mg.secondaryTaskIds
      .map((id) => byId.get(id))
      .filter((item): item is BotGroupBoardTask => Boolean(item) && !consumedTaskIds.has(item!.id))
    if (secondaries.length === 0) continue

    const sortedSecondaries = [...secondaries].sort(compareBoardTasks)
    const allTasks = [primary, ...sortedSecondaries]
    allTasks.forEach((item) => consumedTaskIds.add(item.id))

    const mergedAtMs = Date.parse(mg.mergedAt)
    const primarySplit = splitStepsAtMergedAt(primary.steps, mergedAtMs)
    const branches: MergedBranchLane[] = [
      { task: primary, preSteps: primarySplit.preSteps, isPrimary: true },
      ...sortedSecondaries.map((sec) => ({
        task: sec,
        preSteps: splitStepsAtMergedAt(sec.steps, mergedAtMs).preSteps,
        isPrimary: false,
      })),
    ]

    const { effectiveStatus, attentionReason } = aggregateEffectiveStatus(allTasks)
    const latestTask = [...allTasks].sort(compareBoardTasks)[0] ?? primary
    const latestUpdatedAt = getTaskLastExecutedAt(latestTask)

    lanes.push({
      kind: "merged",
      id: `merge:${mg.id}`,
      mergeGroup: mg,
      primaryTask: primary,
      secondaryTasks: secondaries,
      allTasks,
      branches,
      postSteps: primarySplit.postSteps,
      effectiveStatus,
      attentionReason,
      participantBotIds: collectParticipantBotIds(allTasks),
      updatedAt: latestUpdatedAt,
    })
  }

  for (const task of activeTasks) {
    if (consumedTaskIds.has(task.id)) continue
    lanes.push({
      kind: "single",
      id: task.id,
      task,
      effectiveStatus: task.effectiveStatus,
      attentionReason: task.attentionReason,
      participantBotIds: collectParticipantBotIds([task]),
      updatedAt: getTaskLastExecutedAt(task),
    })
  }

  return lanes.sort((a, b) => {
    const timeA =
      a.kind === "single"
        ? getTaskLastExecutedTimeMs(a.task)
        : Math.max(...a.allTasks.map(getTaskLastExecutedTimeMs))
    const timeB =
      b.kind === "single"
        ? getTaskLastExecutedTimeMs(b.task)
        : Math.max(...b.allTasks.map(getTaskLastExecutedTimeMs))
    if (timeB !== timeA) return timeB - timeA
    const seqA =
      a.kind === "single"
        ? getBoardTaskSortSeq(a.task)
        : Math.max(...a.allTasks.map(getBoardTaskSortSeq))
    const seqB =
      b.kind === "single"
        ? getBoardTaskSortSeq(b.task)
        : Math.max(...b.allTasks.map(getBoardTaskSortSeq))
    return seqB - seqA
  })
}

/**
 * 将同列步骤打包为横轴列序列：
 * - 单列并行超出 3 支自动收拢为 `overflowSteps`（`+N并行`）；
 * - 未手动展开且列数 `> 5` 时保留首列 + `+N步` 折叠胶囊 + 最近 2 列。
 */
export function packBoardTaskSteps(
  steps: readonly BoardTaskStep[],
  options?: {
    expanded?: boolean
    maxVisibleCols?: number
    maxParallelPerCol?: number
  }
): FlowTrackColumnItem[] {
  if (!Array.isArray(steps) || steps.length === 0) return []
  const maxVisibleCols = options?.maxVisibleCols ?? TASK_BOARD_FLOW_MAX_VISIBLE_COLS
  const maxParallel = options?.maxParallelPerCol ?? TASK_BOARD_FLOW_MAX_PARALLEL_PER_COL

  const byCol = new Map<number, BoardTaskStep[]>()
  for (const step of steps) {
    const col = Number.isFinite(step.col) ? step.col : 0
    const bucket = byCol.get(col)
    if (bucket) bucket.push(step)
    else byCol.set(col, [step])
  }

  const columns: PackedStepColumn[] = Array.from(byCol.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([col, colSteps]) => ({
      kind: "col",
      col,
      visibleSteps: colSteps.slice(0, maxParallel),
      overflowSteps: colSteps.slice(maxParallel),
    }))

  if (options?.expanded || columns.length <= maxVisibleCols) {
    return columns
  }

  const first = columns[0]!
  const hiddenCols = columns.slice(1, columns.length - 2)
  const tailCols = columns.slice(columns.length - 2)
  const hiddenSteps = hiddenCols.flatMap((c) => [...c.visibleSteps, ...c.overflowSteps])

  return [
    first,
    {
      kind: "collapsed",
      id: `collapsed:${first.col}:${tailCols[0]!.col}`,
      steps: hiddenSteps,
    },
    ...tailCols,
  ]
}

/** 折叠防爆炸拆分（严格保序）：按已排好序的 `lanes` 默认展示最新前 12 条轨道（成员反选命中更早轨道时自动展开），更早轨道统一折入底部 `collapsedLanes`。 */
export function splitFlowVisibilityLanes(
  lanes: readonly FlowTaskLaneUnit[],
  options?: {
    focusedBotId?: string | null
    showAllLanes?: boolean
    showAllDone?: boolean
    defaultVisibleLimit?: number
  }
): {
  visibleLanes: FlowTaskLaneUnit[]
  collapsedLanes: FlowTaskLaneUnit[]
} {
  const limit = options?.defaultVisibleLimit ?? TASK_BOARD_FLOW_DEFAULT_VISIBLE_LANES
  const focusedBotId = options?.focusedBotId?.trim() || null
  const showAll = Boolean(options?.showAllLanes ?? options?.showAllDone)

  const visibleLanes: FlowTaskLaneUnit[] = []
  const collapsedLanes: FlowTaskLaneUnit[] = []

  lanes.forEach((lane, idx) => {
    const matchesFocusedMember = Boolean(
      focusedBotId && lane.participantBotIds.includes(focusedBotId)
    )
    if (showAll || idx < limit || matchesFocusedMember) {
      visibleLanes.push(lane)
    } else {
      collapsedLanes.push(lane)
    }
  })

  return { visibleLanes, collapsedLanes }
}

/** 计算当前画布中并发活跃轨道数，达阈值（≥3）时触发 GPU 光晕降载。 */
export function shouldShedFlowGpuLoad(lanes: readonly FlowTaskLaneUnit[]): boolean {
  let runningCount = 0
  for (const lane of lanes) {
    if (lane.effectiveStatus === "running") {
      runningCount += 1
      if (runningCount >= TASK_BOARD_FLOW_GPU_LOAD_SHEDDING_THRESHOLD) return true
    }
  }
  return false
}

/** 严格按契约校验某条任务可并入的主线候选（同群、非自身、非忽略、双方均未处于合并组内）。 */
export function getMergeablePrimaryTargets(
  sourceTask: BotGroupBoardTask,
  allTasks: readonly BotGroupBoardTask[]
): BotGroupBoardTask[] {
  if (sourceTask.effectiveStatus === "ignored" || sourceTask.mergeGroupId) {
    return []
  }
  return allTasks
    .filter(
      (candidate) =>
        candidate.id !== sourceTask.id &&
        candidate.groupId === sourceTask.groupId &&
        candidate.effectiveStatus !== "ignored" &&
        !candidate.mergeGroupId
    )
    .sort(compareBoardTasks)
}

/** 提取紧凑可读成员短昵称（如 `产品经理 · PM` -> `产品经理`、`资深前端研发工程师 · Frontend` -> `资深前端`、`架构师 Lead-nmb` -> `架构师`）。 */
export function formatShortBotLabel(rawName?: string): string {
  const trimmed = rawName?.trim()
  if (!trimmed) return ""
  let label = trimmed.split(/\s*·\s*/)[0]?.trim() || trimmed
  const cjkPrefixMatch = label.match(/^(.+?[\u4e00-\u9fff])\s*[-]\s*[A-Za-z][A-Za-z0-9_-]*$/)
  if (cjkPrefixMatch?.[1]) {
    label = cjkPrefixMatch[1].trim()
  }
  const cjkSpaceLatinMatch = label.match(/^(.+?[\u4e00-\u9fff])\s+[A-Za-z][A-Za-z0-9_-]*$/)
  if (cjkSpaceLatinMatch?.[1]) {
    label = cjkSpaceLatinMatch[1].trim()
  }
  if (/^.+?(?:研发|开发)工程师$/.test(label)) {
    const shortened = label.replace(/(?:研发|开发)工程师$/, "").trim()
    if (shortened.length >= 2) {
      label = shortened
    }
  }
  return label
}

export function formatTaskBoardRelativeTime(iso?: string, nowMs = Date.now()): string {
  if (!iso) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000))
  if (diffSec < 60) return "刚刚"
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour}h`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay === 1) return "昨天"
  const dt = new Date(ms)
  return `${dt.getMonth() + 1}/${dt.getDate()}`
}

export function formatTaskBoardStepDuration(durationMs?: number): string {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    return ""
  }
  const sec = Math.max(1, Math.round(durationMs / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m`
  const hr = Math.floor(min / 60)
  const remMin = min % 60
  return remMin > 0 ? `${hr}h${remMin}m` : `${hr}h`
}

export function getAttentionReasonLabel(reason?: BoardTaskAttentionReason): string {
  switch (reason) {
    case "waiting_user":
      return "待拍板"
    case "error_interrupted":
      return "已中断"
    case "unclaimed":
      return "无人认领"
    default:
      return "待关注"
  }
}

export function formatTaskBoardError(error: unknown): string {
  const err = error as { code?: unknown; status?: unknown; message?: unknown } | null
  const code = typeof err?.code === "string" ? err.code.trim() : ""
  if (code === "botgroup_task_merge_conflict") {
    return "两条需求当前不可合并，请确认同群且未已合并或忽略"
  }
  if (code === "botgroup_task_merge_invalid") {
    return "合并参数无效，请重新选择目标需求"
  }
  if (code === "botgroup_task_not_found" || code === "botgroup_task_merge_not_found") {
    return "目标需求或合并分支不存在，请刷新后重试"
  }
  if (code === "botgroup_not_found") {
    return "协作群不存在或已移除"
  }
  const status = typeof err?.status === "number" ? err.status : undefined
  if (status === 403) return "无权访问该协作群"
  if (status === 404) return "目标记录不存在"
  const raw = error instanceof Error ? error.message.trim() : ""
  if (
    raw &&
    !/botgroup_task_|botgroup_not_found/i.test(raw) &&
    !/^(?:HTTP\s+\d+|Request\s+failed)/i.test(raw)
  ) {
    return raw
  }
  return "操作失败，请重试"
}

export function readTaskBoardViewMode(): TaskBoardViewMode {
  try {
    return globalThis.localStorage?.getItem(TASK_BOARD_VIEW_MODE_STORAGE_KEY) === "flow"
      ? "flow"
      : "board"
  } catch {
    return "board"
  }
}

export function writeTaskBoardViewMode(mode: TaskBoardViewMode): void {
  try {
    globalThis.localStorage?.setItem(TASK_BOARD_VIEW_MODE_STORAGE_KEY, mode)
  } catch {
    // ignore storage failures
  }
}

export function readTaskBoardRange(): TaskBoardRange {
  try {
    const raw = globalThis.localStorage?.getItem(TASK_BOARD_RANGE_STORAGE_KEY)
    return raw === "7d" || raw === "open" ? raw : "today"
  } catch {
    return "today"
  }
}

export function writeTaskBoardRange(range: TaskBoardRange): void {
  try {
    globalThis.localStorage?.setItem(TASK_BOARD_RANGE_STORAGE_KEY, range)
  } catch {
    // ignore storage failures
  }
}
