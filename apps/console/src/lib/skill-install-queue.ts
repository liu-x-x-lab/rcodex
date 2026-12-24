import * as React from "react"
import { notifySkillCenterChanged } from "@/lib/skill-center-api"
import {
  skillMarketplaceApi,
  type SkillMarketplacePackJob,
} from "@/lib/skill-marketplace-api"
import { toast } from "@/components/ui/toast"
import {
  createSkillInstallQueue,
  type EnqueueSkillInstallInput,
  type SkillInstallQueueSnapshot,
  type SkillInstallTaskItem,
} from "./skill-install-queue-core.ts"

export * from "./skill-install-queue-core.ts"

export const defaultSkillInstallQueue = createSkillInstallQueue({
  executeInstall: ({ marketId, bindBotIds, bindings, choice }) =>
    skillMarketplaceApi.installSkill(marketId, {
      ...choice,
      ...(bindBotIds.length > 0 ? { bindBotIds } : {}),
      ...(bindings ? { bindings } : {}),
    }),
  executeUpdate: ({ marketId }) => skillMarketplaceApi.updateSkill(marketId),
})

export function enqueueSkillInstall(input: EnqueueSkillInstallInput): SkillInstallTaskItem {
  return defaultSkillInstallQueue.enqueue(input)
}

export function enqueueSkillInstallBatch(
  inputs: EnqueueSkillInstallInput[]
): SkillInstallTaskItem[] {
  return defaultSkillInstallQueue.enqueueMany(inputs)
}

export function cancelQueuedSkillInstall(marketId: string): boolean {
  return defaultSkillInstallQueue.cancelQueued(marketId)
}

export function retryFailedSkillInstall(marketId: string): SkillInstallTaskItem | null {
  return defaultSkillInstallQueue.retryFailed(marketId)
}

export function dismissSkillInstallTask(marketId: string): void {
  defaultSkillInstallQueue.dismissTask(marketId)
}

export function clearSettledSkillInstalls(): void {
  defaultSkillInstallQueue.clearSettled()
}

export function setInstallQueuePillOpen(open: boolean): void {
  defaultSkillInstallQueue.setPillOpen(open)
}

export function useSkillInstallQueue(): SkillInstallQueueSnapshot {
  return React.useSyncExternalStore(
    defaultSkillInstallQueue.subscribe,
    defaultSkillInstallQueue.getSnapshot,
    defaultSkillInstallQueue.getSnapshot
  )
}

export function useSkillInstallTask(marketId: string): SkillInstallTaskItem | undefined {
  const snapshot = useSkillInstallQueue()
  return React.useMemo(
    () => snapshot.tasks.find((item) => item.marketId === marketId),
    [snapshot.tasks, marketId]
  )
}

// ===== 职能技能包后端 Job 跨视图保活与恢复（支撑 SkillsView 切走卸载后切回恢复进度） =====

interface TrackedPackEntry {
  packName: string
  job: SkillMarketplacePackJob
}

const trackedPackMap = new Map<string, TrackedPackEntry>()
const packListeners = new Set<() => void>()
const packPollTimers = new Map<string, number>()
let trackedPackSnapshot: Record<string, SkillMarketplacePackJob> = {}

function emitTrackedPackUpdate() {
  const next: Record<string, SkillMarketplacePackJob> = {}
  for (const [packId, entry] of trackedPackMap.entries()) {
    next[packId] = entry.job
  }
  trackedPackSnapshot = next
  packListeners.forEach((fn) => fn())
}

function stopPackJobPolling(packId: string) {
  const timer = packPollTimers.get(packId)
  if (timer !== undefined) {
    window.clearInterval(timer)
    packPollTimers.delete(packId)
  }
}

function ensurePackJobPolling(packId: string, jobId: string) {
  if (typeof window === "undefined" || packPollTimers.has(packId)) return
  const timer = window.setInterval(() => {
    const current = trackedPackMap.get(packId)
    if (!current || current.job.id !== jobId || current.job.status !== "running") {
      stopPackJobPolling(packId)
      return
    }
    void skillMarketplaceApi
      .getPackJob(jobId)
      .then((resp) => {
        if (!resp?.job) return
        const latestEntry = trackedPackMap.get(packId)
        if (!latestEntry) return
        trackedPackMap.set(packId, { ...latestEntry, job: resp.job })
        emitTrackedPackUpdate()
        if (resp.job.status !== "running") {
          stopPackJobPolling(packId)
          notifySkillCenterChanged()
          if (resp.job.status === "completed") {
            toast.add({
              title: `已安装「${latestEntry.packName}」全部所选技能`,
              type: "success",
            })
          } else if (resp.job.status === "partial_failed") {
            toast.add({
              title: `「${latestEntry.packName}」部分技能安装失败`,
              description: `成功 ${resp.job.succeeded} 项，失败 ${resp.job.failed} 项`,
              type: "warning",
            })
          }
        }
      })
      .catch(() => {})
  }, 800)
  packPollTimers.set(packId, timer)
}

export function trackPackInstallJob(
  packId: string,
  packName: string,
  job: SkillMarketplacePackJob
): void {
  trackedPackMap.set(packId, { packName, job })
  emitTrackedPackUpdate()
  if (job.status === "running") {
    ensurePackJobPolling(packId, job.id)
  } else {
    stopPackJobPolling(packId)
    notifySkillCenterChanged()
  }
}

export function clearTrackedPackInstallJob(packId: string): void {
  stopPackJobPolling(packId)
  if (trackedPackMap.delete(packId)) {
    emitTrackedPackUpdate()
  }
}

export function refreshTrackedPackJobs(): void {
  for (const [packId, entry] of trackedPackMap.entries()) {
    if (entry.job.status !== "running") continue
    void skillMarketplaceApi
      .getPackJob(entry.job.id)
      .then((resp) => {
        if (!resp?.job) return
        const cur = trackedPackMap.get(packId)
        if (!cur) return
        trackedPackMap.set(packId, { ...cur, job: resp.job })
        emitTrackedPackUpdate()
        if (resp.job.status !== "running") {
          stopPackJobPolling(packId)
          notifySkillCenterChanged()
        } else {
          ensurePackJobPolling(packId, resp.job.id)
        }
      })
      .catch(() => {})
  }
}

function subscribeTrackedPackJobs(listener: () => void): () => void {
  packListeners.add(listener)
  return () => packListeners.delete(listener)
}

export function useTrackedPackJobs(): Record<string, SkillMarketplacePackJob> {
  return React.useSyncExternalStore(
    subscribeTrackedPackJobs,
    () => trackedPackSnapshot,
    () => trackedPackSnapshot
  )
}

export function useTrackedPackJob(packId?: string | null): SkillMarketplacePackJob | null {
  const all = useTrackedPackJobs()
  return packId ? (all[packId] ?? null) : null
}
