import type {
  TaskBotChatInterruptResponse,
  TaskBotChatResponse,
  TaskBotChatSendResponse,
} from "./gateway-api"

export type TaskBotDeliveryTone = "info" | "warning"

export interface TaskBotDeliveryReceipt {
  mode: "steered" | "queued" | "queued_waiting_approval"
  text: string
  tone: TaskBotDeliveryTone
  queuedCount?: number
}

/**
 * 解析小助手消息投递回执：
 * - 命中实时插话 -> 「已实时引导」
 * - 审批等待期间或服务端明确返回审批排队 -> 「已排队，处理当前审批后继续」
 * - 运行中不支持实时插话而回退排队 -> 「已排队，当前任务完成后继续」
 */
export function resolveTaskBotDeliveryReceipt(
  resp:
    | Pick<
        TaskBotChatSendResponse,
        | "deliveryMode"
        | "deliveredMode"
        | "steered"
        | "queued"
        | "queuedCount"
        | "pendingQueueCount"
        | "reason"
        | "queueReason"
        | "thread"
      >
    | null
    | undefined,
  options?: { threadStatus?: string; hasPendingApproval?: boolean }
): TaskBotDeliveryReceipt | null {
  if (!resp) return null
  const modeRaw = (
    resp.deliveryMode ||
    resp.deliveredMode ||
    resp.thread?.deliveryMode ||
    resp.thread?.deliveredMode ||
    ""
  )
    .trim()
    .toLowerCase()
  const reasonRaw = (resp.reason || resp.queueReason || "").trim().toLowerCase()
  const queuedCount = resp.queuedCount ?? resp.pendingQueueCount ?? resp.thread?.queuedCount

  if (modeRaw === "steered" || resp.steered === true) {
    return {
      mode: "steered",
      text: "已实时引导",
      tone: "info",
      queuedCount,
    }
  }

  const isWaitingApprovalQueue =
    modeRaw === "queued_approval" ||
    modeRaw === "queued_waiting_approval" ||
    reasonRaw === "waiting_approval" ||
    (modeRaw.startsWith("queued") &&
      (options?.threadStatus === "waiting_approval" || Boolean(options?.hasPendingApproval)))

  if (isWaitingApprovalQueue) {
    return {
      mode: "queued_waiting_approval",
      text: "已排队，处理当前审批后继续",
      tone: "warning",
      queuedCount,
    }
  }

  if (
    modeRaw === "queued" ||
    modeRaw === "queued_busy" ||
    modeRaw.startsWith("queued") ||
    resp.queued === true
  ) {
    return {
      mode: "queued",
      text: "已排队，当前任务完成后继续",
      tone: "warning",
      queuedCount,
    }
  }

  return null
}

/** 判断异常是否属于队列已满限制，便于保留用户输入草稿并展示温和提示。 */
export function isTaskBotQueueFullError(error: unknown): boolean {
  const err = error as { status?: unknown; code?: unknown; message?: unknown } | null
  const status = typeof err?.status === "number" ? err.status : undefined
  const code = typeof err?.code === "string" ? err.code.toLowerCase() : ""
  const msg = (
    error instanceof Error
      ? error.message
      : typeof err?.message === "string"
        ? err.message
        : String(error ?? "")
  ).toLowerCase()

  if (
    code.includes("queue_full") ||
    msg.includes("queue_full") ||
    msg.includes("queue is full") ||
    /(?:队列已满|排队已满)/.test(msg)
  ) {
    return true
  }
  if ((status === 409 || status === 429) && (msg.includes("queue") || /队列/.test(msg))) {
    return true
  }
  return false
}

/** 判断小助手当前是否处于可中止的运行期（聊天、审批、自主任务、心跳或定时调度）。 */
export function isTaskBotInterruptible(
  chatData: TaskBotChatResponse | null | undefined,
  runningHeartbeatQuick = false
): boolean {
  if (!chatData && !runningHeartbeatQuick) return false
  const status = chatData?.thread?.status
  if (status === "running" || status === "waiting_approval" || status === "waiting_input") {
    return true
  }
  if (
    (chatData?.activeTasks ?? []).some(
      (task) =>
        task.status === "running" ||
        task.status === "waiting_approval" ||
        task.status === "waiting_input"
    )
  ) {
    return true
  }
  if (chatData?.liveActivity) return true
  if (chatData?.heartbeatState?.running || runningHeartbeatQuick) return true
  if ((chatData?.scheduleSummary?.runningCount ?? 0) > 0) return true
  return false
}

/** 计算中止操作后的收口提示文案，明确保留定时规则启用状态。 */
export function resolveTaskBotInterruptNotice(
  resp: TaskBotChatInterruptResponse | null | undefined,
  wasAutomationOrTaskActive: boolean
): string {
  const stoppedAutomation =
    Boolean(resp?.stoppedHeartbeat) ||
    (resp?.stoppedSchedules ?? 0) > 0 ||
    (resp?.stoppedTasks ?? 0) > 0 ||
    Boolean(resp?.schedulePreserved) ||
    wasAutomationOrTaskActive
  return stoppedAutomation ? "已停止本次运行（定时规则保持启用）" : "已停止本次回复"
}

export interface TaskBotModelSelectionLike {
  provider?: string | null
  providerConfigId?: string | null
  model?: string | null
  reasoningEffort?: string | null
}

export interface TaskBotChatRuntimePayload {
  provider?: string
  providerConfigId?: string | null
  model?: string | null
  reasoningEffort?: string | null
}

function trimOptionalText(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

function trimNullableText(value: string | null | undefined): string | null {
  return trimOptionalText(value) ?? null
}

/** 归一化发送智能体单聊消息时携带的运行时模型覆写参数。 */
export function normalizeTaskBotChatRuntime(
  runtime: TaskBotModelSelectionLike | null | undefined
): TaskBotChatRuntimePayload {
  if (!runtime) return {}
  const payload: TaskBotChatRuntimePayload = {}
  const provider = trimOptionalText(runtime.provider)
  if (provider) {
    payload.provider = provider
  }
  if (runtime.providerConfigId !== undefined) {
    payload.providerConfigId = trimNullableText(runtime.providerConfigId)
  }
  if (runtime.model !== undefined) {
    payload.model = trimNullableText(runtime.model)
  }
  if (runtime.reasoningEffort !== undefined) {
    payload.reasoningEffort = trimNullableText(runtime.reasoningEffort)
  }
  return payload
}

/** 解析发送智能体单聊消息时应透传的最新生效模型，避免闭包读到切换前的旧配置。 */
export function resolveTaskBotSendRuntime(
  selection: TaskBotModelSelectionLike | null | undefined,
  fallbackBot?: TaskBotModelSelectionLike | null
): TaskBotChatRuntimePayload {
  const source = selection ?? fallbackBot
  if (!source) return {}
  const provider = trimOptionalText(source.provider) || trimOptionalText(fallbackBot?.provider)
  return {
    ...(provider ? { provider } : {}),
    providerConfigId: trimNullableText(source.providerConfigId),
    model: trimNullableText(source.model),
    reasoningEffort: trimNullableText(source.reasoningEffort),
  }
}
