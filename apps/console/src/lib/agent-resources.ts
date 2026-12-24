export interface AgentInstance {
  instanceId: string
  provider: string
  kind: "session_runtime" | "shared_runtime" | "warm_standby" | "in_process"
  status: "running" | "idle" | "waiting_approval"
  releasable: boolean
  blockedReason?: string
  botName?: string
  groupName?: string
  title?: string
  idleMs: number
  uptimeMs?: number
  lastActivityAt?: string
  cpuPercent: number | null
  totalRssBytes: number | null
  mcpRssBytes: number | null
  mcpCount: number
  childCount: number
  mcpServers?: { name: string; rssBytes: number | null }[]
}

export interface AgentSnapshot {
  sampledAt: string
  stale: boolean
  metricsMode: "full" | "degraded"
  summary: {
    totalInstances: number
    runningCount: number
    idleCount: number
    totalRssBytes: number | null
    totalCpuPercent: number | null
    mcpProcessCount: number
    releasableRssBytes: number | null
  }
  items: AgentInstance[]
}

export type ReleaseRequest = {
  mode: "execute"
  scope: "instance" | "all_idle"
  instanceIds?: string[]
}
export interface ReleaseResult {
  released: { instanceId: string }[]
  skipped: { instanceId: string; reason: string }[]
  errors: { instanceId: string; message: string }[]
  estimatedReclaimBytes: number | null
}

export function canRelease(item: AgentInstance, bulk = false) {
  return (
    item.status === "idle" &&
    item.releasable &&
    !item.blockedReason &&
    item.kind !== "in_process" &&
    !(bulk && item.kind === "shared_runtime")
  )
}

// 全部空闲由服务端执行时重新判断，禁止同时传入实例列表。
export function releasePlan(snapshot: AgentSnapshot, id?: string) {
  const items = snapshot.items.filter(
    (i) =>
      !snapshot.stale &&
      (id === undefined || i.instanceId === id) &&
      canRelease(i, id === undefined)
  )
  if (!items.length) return null
  const body: ReleaseRequest = {
    mode: "execute",
    ...(id === undefined
      ? { scope: "all_idle" as const }
      : { scope: "instance" as const, instanceIds: [id] }),
  }
  return { body, items, bytes: sumMemory(items.map((i) => i.totalRssBytes)) }
}

export function sumMemory(values: (number | null)[]) {
  return values.some((v) => v == null)
    ? null
    : values.reduce<number>((sum, v) => sum + (v ?? 0), 0)
}
export function resourceWarning(snapshot: AgentSnapshot, memory = 0) {
  return (
    snapshot.summary.idleCount > 0 &&
    ((snapshot.summary.releasableRssBytes ?? 0) >= 1024 ** 3 || memory >= 80)
  )
}
export function agentName(item: AgentInstance) {
  return item.botName || item.groupName || item.title || item.provider
}
export function duration(ms: number | null | undefined) {
  if (ms == null || !Number.isFinite(ms)) return "—"
  const s = Math.floor(Math.max(0, ms) / 1000)
  return s >= 3600
    ? Math.floor(s / 3600) + "h " + (Math.floor(s / 60) % 60) + "m"
    : s >= 60
      ? Math.floor(s / 60) + "m " + (s % 60) + "s"
      : s + "s"
}
