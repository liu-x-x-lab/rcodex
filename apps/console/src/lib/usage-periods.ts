import type { UsagePeriod } from "./platform-api"

export const DEFAULT_USAGE_PERIOD: UsagePeriod = "today"

export const PERIOD_OPTIONS: Array<{ value: UsagePeriod; label: string }> = [
  { value: "today", label: "今天" },
  { value: "yesterday", label: "昨天" },
  { value: "this_week", label: "本周" },
  { value: "this_month", label: "本月" },
  { value: "7d", label: "7 天" },
  { value: "14d", label: "14 天" },
  { value: "30d", label: "30 天" },
  { value: "all", label: "全部" },
]

const CACHE_TTL_MS = 30_000

function pad(value: number) {
  return String(value).padStart(2, "0")
}

export function usageDayKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function isUsageCacheFresh(entry: { at: number; dayKey: string }, now: Date) {
  const age = now.getTime() - entry.at
  return age >= 0 && age < CACHE_TTL_MS && entry.dayKey === usageDayKey(now)
}

export function formatUsageTrendKey(key: string) {
  // 日桶已经是自然日，直接解析为 UTC 会导致部分时区显示前一天。
  if (!key.includes("T")) return key
  const date = new Date(key)
  if (Number.isNaN(date.getTime())) return key
  return `${usageDayKey(date)} ${pad(date.getHours())}:00`
}
