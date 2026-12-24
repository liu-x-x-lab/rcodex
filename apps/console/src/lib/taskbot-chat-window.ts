import type { TaskBotChatMessage, TaskBotChatResponse } from "./gateway-api"
import { isMessageUsageEqual } from "./message-usage.ts"
import { arePlanSnapshotsEqual } from "./plan-display-state.ts"

export const TASKBOT_CHAT_PAGE_LIMIT = 15

/** 轻量比较两条小助手消息是否完全一致，用于静默轮询无变化时复用旧对象引用。 */
function isTaskBotMessageEqual(
  a: TaskBotChatMessage,
  b: TaskBotChatMessage
): boolean {
  const aAtts = a.attachments ?? []
  const bAtts = b.attachments ?? []
  if (aAtts.length !== bAtts.length) return false
  for (let i = 0; i < aAtts.length; i += 1) {
    if (aAtts[i]?.id !== bAtts[i]?.id) return false
  }
  return (
    a.id === b.id &&
    a.processTurnId === b.processTurnId &&
    a.role === b.role &&
    a.content === b.content &&
    a.createdAt === b.createdAt &&
    a.sourceLabel === b.sourceLabel &&
    a.taskId === b.taskId &&
    a.taskEvent === b.taskEvent &&
    a.provider === b.provider &&
    a.model === b.model &&
    a.reasoningEffort === b.reasoningEffort &&
    isMessageUsageEqual(a.usage, b.usage) &&
    arePlanSnapshotsEqual(a.plan, b.plan) &&
    JSON.stringify(a.memoryTrace ?? null) === JSON.stringify(b.memoryTrace ?? null) &&
    JSON.stringify(a.groupCallback ?? null) === JSON.stringify(b.groupCallback ?? null) &&
    JSON.stringify(a.groupDispatches ?? null) === JSON.stringify(b.groupDispatches ?? null)
  )
}

/** 计算聊天响应元信息签名（不含消息正文），用于静默轮询无变化时跳过 setChatData 重渲染。 */
function buildTaskBotChatMetaSignature(
  resp: TaskBotChatResponse | null
): string {
  if (!resp) return ""
  const tasksSig = (resp.activeTasks ?? [])
    .map(
      (t) =>
        `${t.id}:${t.status}:${t.stage ?? ""}:${t.pendingApproval?.approvalId ?? ""}:${t.pendingInput?.id ?? ""}:${t.updatedAt ?? ""}:${t.title}`
    )
    .join("|")
  const hb = resp.heartbeatState
  const hbSig = hb
    ? `${hb.running ? 1 : 0}:${hb.lastRunAt ?? ""}:${hb.lastStatus ?? ""}:${hb.consecutiveFailures ?? 0}`
    : ""
  const sched = resp.scheduleSummary
  const schedSig = sched
    ? `${sched.activeCount}:${sched.runningCount}:${sched.nextRunAt ?? ""}`
    : ""
  const emp = resp.thread?.effectiveMemoryProject
  return [
    resp.thread?.id ?? "",
    resp.thread?.status ?? "",
    resp.thread?.boundProjectId ?? "",
    emp?.status ?? "",
    emp?.source ?? "",
    emp?.projectId ?? "",
    emp?.invalidReason ?? "",
    resp.thread?.contextEpoch ?? 0,
    resp.thread?.contextResetBeforeMessageId ?? "",
    resp.thread?.pendingApproval?.approvalId ?? "",
    resp.thread?.pendingInput?.id ?? "",
    resp.messagePage?.totalCount ?? "",
    tasksSig,
    hbSig,
    schedSig,
  ].join("||")
}

/** 将最新尾部消息无损合并进已展开的历史窗口，避免轮询冲掉用户向上翻出的旧消息；内容无变化时直接复用原数组引用。 */
export function mergeTaskBotTailMessages(
  prev: TaskBotChatMessage[],
  incoming: TaskBotChatMessage[],
  totalCount?: number
): TaskBotChatMessage[] {
  if (totalCount === 0) return prev.length === 0 ? prev : []
  if (incoming.length === 0) return prev
  const incomingById = new Map(incoming.map((msg) => [msg.id, msg]))
  if (prev.length === 0) return Array.from(incomingById.values())
  const existingIds = new Set<string>()
  let changed = false
  const merged = prev.map((msg) => {
    existingIds.add(msg.id)
    const next = incomingById.get(msg.id)
    if (!next || isTaskBotMessageEqual(msg, next)) return msg
    changed = true
    return next
  })
  for (const msg of incomingById.values()) {
    if (!existingIds.has(msg.id)) {
      changed = true
      merged.push(msg)
    }
  }
  return changed ? merged : prev
}

/** 同长预览、同名末步也可能属于不同轮次。只比较实时快照，不序列化历史正文。 */
export function sameTaskBotChatMeta(
  a: TaskBotChatResponse,
  b: TaskBotChatResponse
): boolean {
  if (buildTaskBotChatMetaSignature(a) !== buildTaskBotChatMetaSignature(b))
    return false
  const left = a.liveActivity
  const right = b.liveActivity
  if (!left || !right) return !left && !right
  const steps = left.steps ?? []
  const nextSteps = right.steps ?? []
  return (
    left.kind === right.kind &&
    left.processTurnId === right.processTurnId &&
    left.taskId === right.taskId &&
    left.status === right.status &&
    left.label === right.label &&
    left.reasoning === right.reasoning &&
    left.preview === right.preview &&
    arePlanSnapshotsEqual(left.plan, right.plan) &&
    steps.length === nextSteps.length &&
    steps.every((step, i) => {
      const next = nextSteps[i]
      return (
        step.id === next.id &&
        step.kind === next.kind &&
        step.title === next.title &&
        step.status === next.status &&
        step.at === next.at &&
        step.time === next.time &&
        step.timestamp === next.timestamp
      )
    })
  )
}

/** 历史响应只补缺失消息，不用旧页覆盖同时到达的尾页或实时快照。 */
export function prependTaskBotHistory(
  prev: TaskBotChatMessage[],
  older: TaskBotChatMessage[]
) {
  const seen = new Set(prev.map((message) => message.id))
  const prefix = older.filter(({ id }) => {
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
  return prefix.length ? [...prefix, ...prev] : prev
}
