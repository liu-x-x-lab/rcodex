import type { ScheduleItem, ScheduleMutationInput } from "./platform-api"

export type TargetScheduleKind = "taskbot" | "botgroup"
export type TargetScheduleTriggerType = "cron" | "once" | "interval"

export interface TargetScheduleFormValues {
  name: string
  prompt: string
  triggerType: TargetScheduleTriggerType
  expression: string
  runAtLocal: string
  intervalMinutes: number
  timezone: string
  deliveryMode: "source_session" | "isolated"
  selectedMentions: string[]
  selectedChannelIds: string[]
}

function padTimePart(value: number): string {
  return String(value).padStart(2, "0")
}

function localDateTimeValue(date: Date): string {
  return `${date.getFullYear()}-${padTimePart(date.getMonth() + 1)}-${padTimePart(date.getDate())}T${padTimePart(date.getHours())}:${padTimePart(date.getMinutes())}`
}

export function defaultOnceLocalValue(now = Date.now()): string {
  return localDateTimeValue(new Date(now + 30 * 60_000))
}

export function toDateTimeLocalValue(iso?: string, now = Date.now()): string {
  if (!iso) return defaultOnceLocalValue(now)
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? defaultOnceLocalValue(now)
    : localDateTimeValue(date)
}

export function scheduleFormValuesFromItem(
  item: ScheduleItem
): TargetScheduleFormValues {
  const triggerType =
    item.trigger?.type === "once" || item.trigger?.type === "interval"
      ? item.trigger.type
      : "cron"
  const intervalSeconds = item.trigger?.intervalSeconds
  return {
    name: item.name,
    prompt: item.prompt,
    triggerType,
    expression: item.trigger?.expression || "0 9 * * *",
    runAtLocal: toDateTimeLocalValue(item.trigger?.runAt),
    intervalMinutes:
      intervalSeconds && intervalSeconds > 0
        ? Math.max(5, Math.round(intervalSeconds / 60))
        : 60,
    timezone: item.trigger?.timezone || "Asia/Shanghai",
    deliveryMode:
      item.deliveryMode === "isolated" ? "isolated" : "source_session",
    selectedMentions: [...(item.targetMentions || [])],
    selectedChannelIds: [...(item.notificationChannelIds || [])],
  }
}

export function buildTargetScheduleMutation({
  targetKind,
  targetId,
  values,
}: {
  targetKind: TargetScheduleKind
  targetId: string
  values: TargetScheduleFormValues
}): ScheduleMutationInput {
  const expression = values.expression.trim()
  return {
    name: values.name.trim(),
    prompt: values.prompt.trim(),
    executionMode: targetKind,
    ...(targetKind === "taskbot"
      ? { targetBotId: targetId, deliveryMode: values.deliveryMode }
      : {
          targetGroupId: targetId,
          ...(values.selectedMentions.length > 0
            ? { targetMentions: [...values.selectedMentions] }
            : {}),
        }),
    triggerType: values.triggerType,
    timezone: values.timezone,
    ...(values.triggerType === "cron" ? { expression } : {}),
    ...(values.triggerType === "once"
      ? { runAt: new Date(values.runAtLocal).toISOString() }
      : {}),
    ...(values.triggerType === "interval"
      ? {
          intervalSeconds: Math.max(
            300,
            Math.round(values.intervalMinutes) * 60
          ),
        }
      : {}),
    notificationChannelIds: [...values.selectedChannelIds],
  }
}
