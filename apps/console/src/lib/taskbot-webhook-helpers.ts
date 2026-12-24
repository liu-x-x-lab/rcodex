export const TASKBOT_WEBHOOK_EVENTS = [
  "task.plan_ready",
  "task.waiting_approval",
  "task.completed",
  "task.failed",
  "task.cancelled",
  "taskbot.test",
] as const

export type TaskBotWebhookEventType = (typeof TASKBOT_WEBHOOK_EVENTS)[number]

export interface TaskBotWebhookConfig {
  enabled: boolean
  url?: string
  events: TaskBotWebhookEventType[]
}

export interface TaskBotWebhookDeliveryRecord {
  deliveryId: string
  event: TaskBotWebhookEventType
  url: string
  ok: boolean
  statusCode?: number
  attempts: number
  durationMs: number
  errorMessage?: string
  createdAt: string
}

export const DEFAULT_TASKBOT_WEBHOOK_EVENTS: TaskBotWebhookEventType[] = [
  "task.plan_ready",
  "task.waiting_approval",
  "task.completed",
  "task.failed",
  "task.cancelled",
]

export const TASKBOT_WEBHOOK_EVENT_META: Record<
  TaskBotWebhookEventType,
  { label: string }
> = {
  "task.plan_ready": { label: "方案待确认" },
  "task.waiting_approval": { label: "等待审批" },
  "task.completed": { label: "任务完成" },
  "task.failed": { label: "任务失败" },
  "task.cancelled": { label: "任务取消" },
  "taskbot.test": { label: "测试回调" },
}

export function normalizeTaskBotWebhookEvents(
  events?: TaskBotWebhookEventType[] | null
): TaskBotWebhookEventType[] {
  if (!Array.isArray(events)) {
    return [...DEFAULT_TASKBOT_WEBHOOK_EVENTS]
  }
  const allowed = new Set<string>(TASKBOT_WEBHOOK_EVENTS)
  const seen = new Set<TaskBotWebhookEventType>()
  for (const item of events) {
    if (allowed.has(item)) {
      seen.add(item)
    }
  }
  return [...seen]
}

export function buildHookEndpointUrl(botId: string, origin?: string): string {
  const cleanOrigin = (
    origin ||
    (typeof window !== "undefined" && window.location?.origin) ||
    "http://127.0.0.1:8787"
  ).replace(/\/+$/, "")
  return `${cleanOrigin}/hooks/taskbots/${encodeURIComponent(botId)}`
}

export function buildHookCurlSample(botId: string, origin?: string): string {
  const hookBase = buildHookEndpointUrl(botId, origin)
  return [
    `curl -X POST "${hookBase}/tasks" \\`,
    `  -H "Authorization: Bearer <BOT_HOOK_TOKEN>" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"prompt":"Summarize current progress and pending items"}'`,
  ].join("\n")
}

export interface BuildWebhookPatchInput {
  enabled: boolean
  url: string
  events: TaskBotWebhookEventType[]
  secretDraft: string
  clearExistingSecret: boolean
}

export type BuildWebhookPatchResult =
  | { ok: true; patch: Record<string, unknown> }
  | { ok: false; message: string }

/**
 * 校验并构造 PUT /taskbots/:botId 的 webhook 与 webhookSecret 补丁：
 * - 启用出站 Webhook 时要求填写有效的 http/https 地址；
 * - 未输入新密钥且未点击清空时，不携带 webhookSecret，保留服务端原有 HMAC 密钥；
 * - 显式点击清空且未重输新密钥时，发送空串清除服务端密钥。
 */
export function buildWebhookUpdatePatch(
  input: BuildWebhookPatchInput
): BuildWebhookPatchResult {
  const cleanUrl = input.url.trim()
  if (cleanUrl) {
    try {
      const parsed = new URL(cleanUrl)
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { ok: false, message: "回调地址仅支持 http:// 或 https://" }
      }
    } catch {
      return { ok: false, message: "回调地址格式不正确" }
    }
  } else if (input.enabled) {
    return { ok: false, message: "启用出站 Webhook 前请先填写回调地址" }
  }

  const normalizedEvents = normalizeTaskBotWebhookEvents(input.events)
  const patch: Record<string, unknown> = {
    webhook: {
      enabled: Boolean(input.enabled && cleanUrl),
      url: cleanUrl,
      events: normalizedEvents,
    },
  }

  const trimmedSecret = input.secretDraft.trim()
  if (trimmedSecret) {
    patch.webhookSecret = trimmedSecret.slice(0, 256)
  } else if (input.clearExistingSecret) {
    patch.webhookSecret = ""
  }

  return { ok: true, patch }
}

/**
 * 判断任务是否具备可重放回调的条件：
 * 任务携带 callbackUrl，或智能体已配置出站 Webhook URL（无论开关是否全局开启，单次重放均走后端 force=true）。
 */
export function canReplayTaskWebhook(
  bot?: { webhook?: Pick<TaskBotWebhookConfig, "enabled" | "url"> } | null,
  task?: { callbackUrl?: string; trigger?: "console" | "hook" } | null
): boolean {
  if (!task) return false
  if (task.callbackUrl?.trim()) return true
  if (bot?.webhook?.enabled && bot.webhook.url?.trim()) return true
  if (bot?.webhook?.url?.trim()) return true
  return false
}

export function formatTaskStatusLabel(status: string): string {
  switch (status) {
    case "queued":
      return "排队中"
    case "running":
      return "运行中"
    case "awaiting_confirmation":
      return "待确认"
    case "waiting_approval":
      return "待审批"
    case "completed":
      return "已完成"
    case "failed":
      return "失败"
    case "cancelled":
      return "已取消"
    default:
      return status
  }
}
