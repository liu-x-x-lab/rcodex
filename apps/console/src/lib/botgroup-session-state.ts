import type { BotGroupSessionItem } from "./gateway-api"
import type { RawSessionEventEntry } from "./sessions-api"

const PENDING_SESSION_PREFIX = "queued:"
const RUNNING_STATUSES = new Set(["running", "starting", "waiting_approval", "waiting-approval"])

export interface PromptAuditExpandState {
  expanded?: boolean
  memoryExpanded?: boolean
  capsuleExpanded?: boolean
}

export type PromptAuditExpandMap = Record<string, PromptAuditExpandState>

export function buildPromptAuditKey(sessionId: string, itemId: string): string {
  return `${sessionId}:${itemId}`
}

export function setPromptAuditExpandField(
  prev: PromptAuditExpandMap,
  sessionId: string,
  itemId: string,
  field: keyof PromptAuditExpandState,
  value: boolean
): PromptAuditExpandMap {
  if (!sessionId || !itemId) return prev
  const key = buildPromptAuditKey(sessionId, itemId)
  const current = prev[key]
  if (current?.[field] === value) return prev
  return {
    ...prev,
    [key]: {
      ...current,
      [field]: value,
    },
  }
}

export function retainPromptAuditSession(
  prev: PromptAuditExpandMap,
  sessionId: string
): PromptAuditExpandMap {
  if (!sessionId) return {}
  const prefix = `${sessionId}:`
  const entries = Object.entries(prev)
  if (entries.length === 0) return prev
  const filtered = entries.filter(([key]) => key.startsWith(prefix))
  if (filtered.length === entries.length) return prev
  return Object.fromEntries(filtered)
}

/** 比对两次轮询返回的原始事件流是否等价，避免无新增内容时重渲染与时间轴抖动。 */
export function areSessionEventStreamsEquivalent(
  prev: readonly RawSessionEventEntry[],
  next: readonly RawSessionEventEntry[]
): boolean {
  if (prev === next) return true
  if (prev.length !== next.length) return false
  for (let i = prev.length - 1; i >= 0; i--) {
    const a = prev[i]
    const b = next[i]
    if (a === b) continue
    if (!a || !b) return false
    if (a.id !== b.id || a.seq !== b.seq || a.sequence !== b.sequence) return false
    const ma = a.message
    const mb = b.message
    if (ma !== mb) {
      if (!ma || !mb) return false
      if (ma.type !== mb.type || ma.timestamp !== mb.timestamp || ma.sessionId !== mb.sessionId) {
        return false
      }
      if (JSON.stringify(ma.payload ?? null) !== JSON.stringify(mb.payload ?? null)) {
        return false
      }
    }
  }
  return true
}

export function isSessionLive(status: string): boolean {
  return status === "queued" || RUNNING_STATUSES.has(status)
}

export function sessionStatusLabel(status: string): {
  label: string
  variant: "info" | "warning" | "secondary" | "destructive" | "outline"
} {
  switch (status) {
    case "running":
    case "starting":
      return { label: "运行中", variant: "info" }
    case "queued":
      return { label: "排队中", variant: "secondary" }
    case "waiting_approval":
    case "waiting-approval":
      return { label: "待审批", variant: "warning" }
    case "failed":
    case "error":
      return { label: "失败", variant: "destructive" }
    case "cancelled":
    case "interrupted":
      return { label: "已中断", variant: "outline" }
    case "completed":
      return { label: "已完成", variant: "secondary" }
    default:
      return { label: "未知状态", variant: "outline" }
  }
}

export function summarizeBotGroupSessions(sessions: readonly BotGroupSessionItem[]) {
  let runningCount = 0
  let queuedCount = 0
  for (const item of sessions) {
    if (RUNNING_STATUSES.has(item.status)) runningCount += 1
    queuedCount += Math.max(item.status === "queued" ? 1 : 0, item.queuedTaskCount ?? 0)
  }
  return { runningCount, queuedCount }
}

export function isPendingGroupSession(sessionId: string, isPendingSession?: boolean): boolean {
  return isPendingSession === true || sessionId.startsWith(PENDING_SESSION_PREFIX)
}

export function resolveGroupSessionSelection(
  sessions: readonly BotGroupSessionItem[],
  selectedId: string
): string {
  if (sessions.some((session) => session.sessionId === selectedId)) return selectedId
  if (selectedId.startsWith(PENDING_SESSION_PREFIX)) {
    const botId = selectedId.slice(PENDING_SESSION_PREFIX.length)
    // 占位被真实会话替换后，仍保持审计抽屉选中同一位成员。
    const replacement = sessions.find((session) =>
      session.botId === botId &&
      !isPendingGroupSession(session.sessionId, session.isPendingSession) &&
      (isSessionLive(session.status) || session.isCurrentBinding)
    )
    if (replacement) return replacement.sessionId
  }
  return sessions[0]?.sessionId ?? ""
}
