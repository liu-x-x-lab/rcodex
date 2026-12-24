import { conflictFromError, type InstallChoice, type MarketConflict } from "./skill-marketplace-sources.ts"
import { formatSkillMarketplaceError } from "./skill-marketplace-helpers.ts"

export type SkillInstallTaskMode = "install" | "update"
export type SkillInstallTaskStatus = "queued" | "installing" | "completed" | "failed"

export interface SkillInstallTaskItem {
  choice?: InstallChoice
  conflict?: MarketConflict
  marketId: string
  name: string
  mode: SkillInstallTaskMode
  status: SkillInstallTaskStatus
  bindBotIds: string[]
  error?: string
  installedSkillId?: string
  alreadyInstalled?: boolean
  updatedAt: number
}

export interface SkillInstallQueueSnapshot {
  tasks: SkillInstallTaskItem[]
  runningCount: number
  queuedCount: number
  completedCount: number
  failedCount: number
  pillOpen: boolean
}

export interface EnqueueSkillInstallInput {
  choice?: InstallChoice
  marketId: string
  name: string
  mode?: SkillInstallTaskMode
  bindBotIds?: readonly string[]
  bindings?: { scope: "global" | "scoped" }
  openPill?: boolean
}

export interface SkillInstallQueueDeps {
  maxConcurrency?: number
  now?: () => number
  executeInstall: (input: {
    choice?: InstallChoice
    marketId: string
    bindBotIds: string[]
    bindings?: { scope: "global" | "scoped" }
  }) => Promise<{ alreadyInstalled?: boolean; item?: { id: string } }>
  executeUpdate: (input: { marketId: string }) => Promise<unknown>
  onSettledSuccess?: (task: SkillInstallTaskItem) => void
}

const DEFAULT_MAX_CONCURRENCY = 2
const MAX_TASK_HISTORY = 32

function normalizeBotIds(ids?: readonly string[]): string[] {
  if (!Array.isArray(ids)) return []
  const seen = new Set<string>()
  const next: string[] = []
  for (const id of ids) {
    const trimmed = typeof id === "string" ? id.trim() : ""
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    next.push(trimmed)
  }
  return next
}

function mergeBotIds(prev: readonly string[], extra: readonly string[]): string[] {
  return normalizeBotIds([...prev, ...extra])
}

/** 创建并发受限（默认最大并发 2）的技能安装/更新全局队列，支持同 ID 去重与跨视图订阅。 */
export function createSkillInstallQueue(deps: SkillInstallQueueDeps) {
  const maxConcurrency = deps.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY
  const now = deps.now ?? (() => Date.now())
  const tasksById = new Map<string, SkillInstallTaskItem>()
  const pendingOrder: string[] = []
  const pendingBindings = new Map<string, { scope: "global" | "scoped" } | undefined>()
  const listeners = new Set<() => void>()
  let runningCount = 0
  let pillOpen = false

  let snapshot: SkillInstallQueueSnapshot = {
    tasks: [],
    runningCount: 0,
    queuedCount: 0,
    completedCount: 0,
    failedCount: 0,
    pillOpen: false,
  }

  function rebuildSnapshot() {
    const tasks = Array.from(tasksById.values()).sort((a, b) => b.updatedAt - a.updatedAt)
    let queuedCount = 0
    let completedCount = 0
    let failedCount = 0
    for (const item of tasks) {
      if (item.status === "queued") queuedCount += 1
      else if (item.status === "completed") completedCount += 1
      else if (item.status === "failed") failedCount += 1
    }
    snapshot = {
      tasks,
      runningCount,
      queuedCount,
      completedCount,
      failedCount,
      pillOpen,
    }
    listeners.forEach((listener) => listener())
  }

  function trimCompletedHistory() {
    if (tasksById.size <= MAX_TASK_HISTORY) return
    const removable = Array.from(tasksById.values())
      .filter((t) => t.status === "completed")
      .sort((a, b) => a.updatedAt - b.updatedAt)
    for (const item of removable) {
      if (tasksById.size <= MAX_TASK_HISTORY) break
      tasksById.delete(item.marketId)
    }
  }

  function pumpQueue() {
    while (runningCount < maxConcurrency && pendingOrder.length > 0) {
      const nextId = pendingOrder.shift()!
      const task = tasksById.get(nextId)
      if (!task || task.status !== "queued") continue
      runningCount += 1
      const runningTask: SkillInstallTaskItem = {
        ...task,
        status: "installing",
        error: undefined,
        updatedAt: now(),
      }
      tasksById.set(nextId, runningTask)
      rebuildSnapshot()

      const bindings = pendingBindings.get(nextId)
      const promise =
        runningTask.mode === "update"
          ? deps.executeUpdate({ marketId: runningTask.marketId }).then(() => ({
              alreadyInstalled: false,
            }))
          : deps.executeInstall({
              marketId: runningTask.marketId,
              bindBotIds: runningTask.bindBotIds,
              bindings,
              choice: runningTask.choice,
            })

      void promise
        .then((res) => {
          const latest = tasksById.get(nextId)
          if (!latest) return
          const doneTask: SkillInstallTaskItem = {
            ...latest,
            status: "completed",
            error: undefined,
            alreadyInstalled: Boolean(res?.alreadyInstalled),
            installedSkillId: res && "item" in res ? res.item?.id : undefined,
            updatedAt: now(),
          }
          tasksById.set(nextId, doneTask)
          trimCompletedHistory()
          deps.onSettledSuccess?.(doneTask)
        })
        .catch((err) => {
          const latest = tasksById.get(nextId)
          if (!latest) return
          tasksById.set(nextId, {
            ...latest,
            status: "failed",
            conflict: conflictFromError(err),
            error: formatSkillMarketplaceError(err),
            updatedAt: now(),
          })
        })
        .finally(() => {
          runningCount = Math.max(0, runningCount - 1)
          pendingBindings.delete(nextId)
          rebuildSnapshot()
          pumpQueue()
        })
    }
  }

  function enqueue(input: EnqueueSkillInstallInput): SkillInstallTaskItem {
    const marketId = input.marketId.trim()
    const bindBotIds = normalizeBotIds(input.bindBotIds)
    const mode: SkillInstallTaskMode = input.mode ?? "install"
    const existing = tasksById.get(marketId)

    if (input.openPill) {
      pillOpen = true
    }

    if (existing && (existing.status === "queued" || existing.status === "installing")) {
      const merged: SkillInstallTaskItem = {
        ...existing,
        bindBotIds: mergeBotIds(existing.bindBotIds, bindBotIds),
      }
      tasksById.set(marketId, merged)
      rebuildSnapshot()
      return merged
    }

    const nextTask: SkillInstallTaskItem = {
      marketId,
      name: input.name || marketId,
      choice: input.choice,
      mode,
      status: "queued",
      bindBotIds,
      error: undefined,
      updatedAt: now(),
    }
    tasksById.set(marketId, nextTask)
    pendingBindings.set(marketId, input.bindings)
    if (!pendingOrder.includes(marketId)) {
      pendingOrder.push(marketId)
    }
    rebuildSnapshot()
    pumpQueue()
    return tasksById.get(marketId) ?? nextTask
  }

  function enqueueMany(inputs: EnqueueSkillInstallInput[]): SkillInstallTaskItem[] {
    if (inputs.length >= 2) {
      pillOpen = true
    }
    return inputs.map((item) => enqueue(item))
  }

  function cancelQueued(marketId: string): boolean {
    const item = tasksById.get(marketId)
    if (!item || item.status !== "queued") return false
    const idx = pendingOrder.indexOf(marketId)
    if (idx !== -1) pendingOrder.splice(idx, 1)
    pendingBindings.delete(marketId)
    tasksById.delete(marketId)
    rebuildSnapshot()
    return true
  }

  function retryFailed(marketId: string): SkillInstallTaskItem | null {
    const item = tasksById.get(marketId)
    if (!item || item.status !== "failed") return null
    return enqueue({
      marketId: item.marketId,
      name: item.name,
      mode: item.mode,
      bindBotIds: item.bindBotIds,
    })
  }

  function dismissTask(marketId: string): void {
    const item = tasksById.get(marketId)
    if (!item || item.status === "installing" || item.status === "queued") return
    tasksById.delete(marketId)
    rebuildSnapshot()
  }

  function clearSettled(): void {
    for (const [id, task] of tasksById.entries()) {
      if (task.status === "completed" || task.status === "failed") {
        tasksById.delete(id)
      }
    }
    pillOpen = false
    rebuildSnapshot()
  }

  function setPillOpen(nextOpen: boolean): void {
    if (pillOpen === nextOpen) return
    pillOpen = nextOpen
    rebuildSnapshot()
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  return {
    enqueue,
    enqueueMany,
    cancelQueued,
    retryFailed,
    dismissTask,
    clearSettled,
    setPillOpen,
    getSnapshot: () => snapshot,
    getTask: (marketId: string) => tasksById.get(marketId),
    subscribe,
  }
}
