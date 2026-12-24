import type { BotGroupAttachment } from "./gateway-api"
export const states = [
  "interrupted",
  "in_progress",
  "ready",
  "note",
  "done",
] as const
export type Status = (typeof states)[number]
export type Draft = {
  attachments?: { id: string }[]
  title: string
  description: string
  category: "idea" | "bug"
  priority: "P0" | "P1" | "P2"
}
export type Todo = Omit<Draft, "description" | "attachments"> & {
  attachments?: BotGroupAttachment[]
  description?: string
  id: string
  status: Status
  createdAt: string
  linkedMessageSeq?: number
  queuedForDispatch?: boolean
  lastRunSummary?: string
}
export type Config = {
  enabled: boolean
  idleThresholdMinutes: 5 | 10 | 30
  dailyLimit: number
  mode: "plan_only" | "standard_flow"
}
export type Change = {
  groupId: string
  revision: number
  autoSchedule?: Schedule
  counts: { ready: number; interrupted: number; done: number }
}
export type Snapshot = Change & {
  items: Todo[]
  autoConfig: Config
  dailyQuota: { usedCount: number }
  hasValidLead: boolean
  autoSchedule: Schedule
}
type Schedule = {
  state:
    | "disabled"
    | "no_lead"
    | "empty_ready"
    | "quota_reached"
    | "paused_pending_ask"
    | "waiting_busy"
    | "counting_down"
    | "running"
  remainingMinutes?: number
}
export function orderTodos(items: Todo[]) {
  return [...items].sort(
    (a, b) =>
      states.indexOf(a.status) - states.indexOf(b.status) ||
      (a.status === "ready"
        ? a.priority.localeCompare(b.priority) ||
          a.createdAt.localeCompare(b.createdAt)
        : b.createdAt.localeCompare(a.createdAt)) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  )
}

// Gateway 按 UTF-16 长度校验。标题超长时完整首行进入说明，摘要不拆开代理对。
export function splitTodoText(text: string) {
  const [first = "", ...rest] = text
    .replace(/\r\n?/g, "\n")
    .trimStart()
    .split("\n")
  const title = first.trim()
  if (title.length <= 120) return { title, description: rest.join("\n") }
  return {
    title: title
      .slice(0, 120)
      .replace(/[\uD800-\uDBFF]$/, "")
      .trimEnd(),
    description: [first, ...rest].join("\n"),
  }
}
