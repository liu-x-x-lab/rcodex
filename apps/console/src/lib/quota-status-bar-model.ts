import type { QuotaSummaryItem } from "./platform-api.ts"
import { clampQuotaPercent, getRemainingQuotaVariant } from "./quota-meter.ts"
import {
  buildVisibleQuotaItems,
  formatQuotaMoney,
  formatQuotaResetTime,
  getQuotaAccountId,
  getQuotaCacheState,
  isQuotaAccountActive,
  resolveAntigravityBucketLabel,
  resolveRateLimitWindowLabel,
  quotaItemError,
} from "./quota-summary.ts"

export type QuotaChipLevel = "detailed" | "compact" | "minimal"
export type QuotaChipVariant = "danger" | "warning" | "active" | "normal"

export interface QuotaStatusChip {
  providerId: string
  providerType?: string
  label: string
  count: number
  remaining?: number
  resetText: string
  windows: QuotaStatusWindow[]
  balance?: string
  variant: QuotaChipVariant
  items: QuotaSummaryItem[]
  stale: boolean
  error?: string
}

export interface QuotaStatusWindow {
  label: string
  remaining: number
  resetText: string
}

/** 状态栏进度条对 Gemini 优先呈现周额度，缺失时回退到当前首个窗口。 */
export function quotaChipProgressRemaining(chip: QuotaStatusChip): number | undefined {
  const isGeminiQuota = chip.items.some((item) =>
    item.kind === "antigravity" || /antigravity|gemini/i.test(`${item.providerType ?? ""} ${item.providerId}`)
  )
  const weeklyWindow = isGeminiQuota
    ? chip.windows.find((window) => /^(?:周额度|weekly)$/i.test(window.label.trim()))
    : undefined
  return (weeklyWindow ?? chip.windows[0])?.remaining ?? chip.remaining
}

export function getQuotaChipLevel(width: number): QuotaChipLevel {
  if (width < 260) return "minimal"
  if (width < 520) return "compact"
  return "detailed"
}

const quotaLayouts = [
  { level: "detailed", max: 4 },
  { level: "compact", max: 3 },
  { level: "minimal", max: 2 },
  { level: "minimal", max: 1 },
  { level: "minimal", max: 0 },
] as const

export function quotaRowLayout(width: number, previous?: { width: number; index: number }, required = 0) {
  const initial = getQuotaChipLevel(width)
  const index = previous?.width === width
    ? Math.min(previous.index + Number(required > width), quotaLayouts.length - 1)
    : quotaLayouts.findIndex(({ level }) => level === initial)
  return { width, index, ...quotaLayouts[index]! }
}

// 状态栏的星形图标代表 Gemini。只投影明确标识的模型组，详情仍使用完整账号数据。
function statusBarSource(item: QuotaSummaryItem): QuotaSummaryItem {
  if (item.kind !== "antigravity") return item
  const groups = item.antigravity?.groups?.filter(group => /\bgemini\b/i.test(group.name ?? ""))
  return { ...item, snapshot: undefined, antigravity: { ...item.antigravity, groups } }
}

function itemRemaining(item: QuotaSummaryItem): number | undefined {
  const values: number[] = []
  item.snapshot?.windows?.forEach((quotaWindow) => {
    if (typeof quotaWindow.usedPercent === "number") values.push(100 - quotaWindow.usedPercent)
  })
  item.antigravity?.groups?.forEach((group) =>
    group.buckets?.forEach((bucket) => {
      if (typeof bucket.remainingPercent === "number") values.push(bucket.remainingPercent)
    })
  )
  if (typeof item.snapshot?.remaining === "number" && typeof item.snapshot.limit === "number" && item.snapshot.limit > 0) {
    values.push((item.snapshot.remaining / item.snapshot.limit) * 100)
  }
  return values.length ? clampQuotaPercent(Math.min(...values)) : undefined
}

function itemWindows(item: QuotaSummaryItem, isEnglish: boolean): QuotaStatusWindow[] {
  const windows: QuotaStatusWindow[] = [
    ...(item.snapshot?.windows || []).filter(win => Number.isFinite(win.usedPercent)).map((quotaWindow) => ({
      label: quotaWindow.windowDurationMins || !quotaWindow.period || ["primary", "secondary"].includes(quotaWindow.period)
        ? resolveRateLimitWindowLabel(quotaWindow, isEnglish, item.providerType) : quotaWindow.period,
      remaining: clampQuotaPercent(100 - (quotaWindow.usedPercent || 0)),
      resetText: formatQuotaResetTime(quotaWindow.resetsAt),
    })),
    ...(item.antigravity?.groups || []).flatMap((group) =>
      (group.buckets || []).filter(bucket => Number.isFinite(bucket.remainingPercent)).map((bucket) => ({
        label: resolveAntigravityBucketLabel(bucket, isEnglish),
        remaining: clampQuotaPercent(bucket.remainingPercent),
        resetText: formatQuotaResetTime(bucket.resetTime),
      }))
    ),
  ]
  return windows
}

function itemBalance(item: QuotaSummaryItem): string | undefined {
  const snapshot = item.snapshot
  if (!snapshot || typeof snapshot.remaining !== "number") return undefined
  if (item.kind !== "balance" && typeof snapshot.limit !== "number") return undefined
  return formatQuotaMoney(snapshot.remaining, snapshot.unit, snapshot.unitSymbol)
}

export function buildQuotaStatusChips(items: QuotaSummaryItem[] | null, isEnglish = false): QuotaStatusChip[] {
  const groups = new Map<string, QuotaSummaryItem[]>()
  for (const item of buildVisibleQuotaItems(items)) {
    const group = groups.get(item.providerId) || []
    group.push(item)
    groups.set(item.providerId, group)
  }
  return [...groups.entries()].map(([providerId, grouped]) => {
    const active = grouped.find(isQuotaAccountActive)
    // 生效账号即使暂时没有读数，也不能借用备用账号的额度或告警。
    const sources = (active ? [active] : grouped).map(statusBarSource)
    const windows = sources
      .flatMap(item => itemWindows(item, isEnglish))
      .sort((left, right) => {
        if (sources.some((item) => item.kind === "antigravity")) {
          const leftFiveHour = left.label === "5h" ? 0 : 1
          const rightFiveHour = right.label === "5h" ? 0 : 1
          if (leftFiveHour !== rightFiveHour) return leftFiveHour - rightFiveHour
        }
        return left.remaining - right.remaining
      })
      .filter((window, index, all) => all.findIndex((candidate) => candidate.label === window.label && candidate.remaining === window.remaining && candidate.resetText === window.resetText) === index)
      .slice(0, 2)
    const readings = sources.map(itemRemaining).filter((value): value is number => value !== undefined)
    const remaining = readings.length ? Math.min(...readings) : undefined
    const representative = sources[0]!
    const providerType = representative.providerType || grouped.find((item) => item.providerType)?.providerType
    const label = representative.providerName || representative.providerId
    const stale = sources.some((item) => getQuotaCacheState(item).stale)
    const error = sources.map(quotaItemError).find(Boolean)
    const balance = sources.map(itemBalance).find(Boolean)
    const variant: QuotaChipVariant = remaining === undefined
        ? "normal"
        : getRemainingQuotaVariant(remaining) === "danger"
          ? "danger"
          : getRemainingQuotaVariant(remaining) === "warning"
            ? "warning"
            : active
              ? "active"
              : "normal"
    return {
      providerId,
      providerType,
      label,
      count: grouped.length,
      remaining,
      resetText: windows.map((window) => window.resetText).filter(Boolean).join(" · "),
      windows,
      balance,
      variant,
      items: grouped,
      stale,
      error,
    }
  })
}

export function prioritizeQuotaChips(chips: QuotaStatusChip[], max: number): { visible: QuotaStatusChip[]; hidden: QuotaStatusChip[] } {
  if (chips.length <= max) return { visible: chips, hidden: [] }
  const rank = (chip: QuotaStatusChip) => ({ danger: 0, warning: 1, active: 2, normal: 3 }[chip.variant])
  const keep = new Set(chips.map((chip, index) => ({ chip, index })).sort((a, b) => rank(a.chip) - rank(b.chip) || a.index - b.index).slice(0, max).map(({ chip }) => chip.providerId))
  return { visible: chips.filter((chip) => keep.has(chip.providerId)), hidden: chips.filter((chip) => !keep.has(chip.providerId)) }
}

export function quotaChipText(chip: QuotaStatusChip, level: QuotaChipLevel): string {
  if (chip.error && chip.remaining === undefined && !chip.balance) return "额度暂不可用"
  if (chip.balance && chip.remaining === undefined) return chip.balance
  if (level === "detailed" && chip.windows.length > 0) {
    return chip.windows.map((window) => `${window.remaining}%${window.resetText ? ` ${window.resetText}` : ""}`).join(" · ")
  }
  const primaryWindow = chip.windows[0]
  const remaining = primaryWindow?.remaining ?? chip.remaining
  return `${remaining ?? "--"}%${level === "compact" && primaryWindow?.resetText ? ` ${primaryWindow.resetText}` : ""}`
}

export function quotaChipMiniBars(chip: QuotaStatusChip): number[] {
  const values = chip.windows.map(window => window.remaining)
  return values.slice(0, 3).concat(Array(3).fill(chip.remaining ?? 0)).slice(0, 3)
}

export function quotaChipIconProvider(
  chip: Pick<QuotaStatusChip, "providerId" | "providerType">
): string {
  const providerType = chip.providerType?.trim()
  return providerType && providerType !== "openai-compatible"
    ? providerType
    : chip.providerId
}

export function quotaChipTooltipText(
  chip: QuotaStatusChip,
  translate: (source: string) => string = (source) => source
): string {
  if (chip.windows.length > 0) {
    return chip.windows
      .map((window) => `${window.label}: ${window.remaining}%${window.resetText ? ` · ${window.resetText}` : ""}`)
      .join("\n")
  }
  if (chip.balance) return chip.balance
  const error = chip.error?.trim()
  return error ? translate(error) : translate("额度窗口")
}

export function quotaChipAccountCount(chip: QuotaStatusChip): number {
  return chip.items.filter((item) => getQuotaAccountId(item)).length
}
