import type {
  DreamConfig,
  DreamOverviewResponse,
  DreamSimilarityBucket,
  MemoryScope,
} from "../../lib/memory-api.ts"

export const DREAM_SCHEDULE_OPTIONS = ["02:00", "03:00", "04:00", "05:00"] as const

export const DREAM_BUDGET_OPTIONS = [60_000, 120_000, 240_000] as const
export const DREAM_RETENTION_OPTIONS = [14, 30, 90] as const
export const DREAM_MAX_CLUSTERS_OPTIONS = [8, 12, 16, 24, 32] as const
export const DREAM_INCREMENTAL_TRIGGER_OPTIONS = [10, 20, 30, 50] as const
export const DREAM_GRAY_ZONE_MIN_BOUND = 0.25
export const DREAM_GRAY_ZONE_MAX_BOUND = 0.35

export const DREAM_DEFAULT_BUCKETS: Array<{ bucket: string; min: number; max: number }> = [
  { bucket: "0.30-0.60", min: 0.3, max: 0.6 },
  { bucket: "0.60-0.75", min: 0.6, max: 0.75 },
  { bucket: "0.75-0.85", min: 0.75, max: 0.85 },
  { bucket: "0.85-1.00", min: 0.85, max: 1.0 },
]

export const DREAM_SCOPE_OPTIONS: Array<{ value: MemoryScope; label: string }> = [
  { value: "project", label: "项目记忆" },
  { value: "group", label: "协作群规范" },
  { value: "bot_project", label: "智能体经验" },
  { value: "user", label: "个人偏好" },
]

export const DEFAULT_DREAM_CONFIG: DreamConfig = {
  autoEnabled: true,
  scheduleTime: "03:00",
  scheduleHour: 3,
  minIncrementalTrigger: 20,
  idleOnly: true,
  grayZoneMin: 0.3,
  autoMergeMin: 0.85,
  maxClustersPerRun: 12,
  model: "",
  dailyTokenBudget: 120_000,
  retentionDays: 30,
  scopes: ["project", "group", "bot_project"],
}

export function createEmptyDreamOverview(): DreamOverviewResponse {
  return {
    config: { ...DEFAULT_DREAM_CONFIG, scopes: [...(DEFAULT_DREAM_CONFIG.scopes ?? [])] },
    runtime: {
      running: false,
      lastRunAt: null,
      lastRunDurationMs: null,
      nextScheduledAt: null,
      lastStatus: "idle",
      todayUsedTokens: 0,
      dailyBudgetTokens: DEFAULT_DREAM_CONFIG.dailyTokenBudget,
    },
    availableModels: [],
    kpi: {
      totalRuns: 0,
      totalMergedClusters: 0,
      totalArchivedSources: 0,
      totalWriteTimeDeduped: 0,
      estimatedTokensSaved: 0,
      avgClusterSimilarity: null,
      conflictBlockedCount: 0,
      rollbackCount30d: 0,
      rollbackRate: null,
    },
    dailyTrend: [],
    similarityHistogram: DREAM_DEFAULT_BUCKETS.map((b) => ({
      bucket: b.bucket,
      min: b.min,
      max: b.max,
      count: 0,
      mergedCount: 0,
    })),
    recentRuns: [],
  }
}

/** 解析相似度区间标签（如 "0.45-0.60"）的上下界。 */
export function parseDreamBucketRange(bucket: DreamSimilarityBucket): { min: number; max: number } {
  if (typeof bucket.min === "number" && typeof bucket.max === "number") {
    return { min: bucket.min, max: bucket.max }
  }
  const match = bucket.bucket.match(/([\d.]+)\s*[-–~]\s*([\d.]+)/)
  if (match) {
    const min = Number(match[1])
    const max = Number(match[2])
    if (Number.isFinite(min) && Number.isFinite(max) && max > min) {
      return { min, max }
    }
  }
  return { min: 0.45, max: 1.0 }
}

/** 夹紧并保持模型复核下限 (0.25~0.35) 与自动合并阈值 (0.75~0.96) 的安全间距。 */
export function clampDreamThresholds(
  changed: "low" | "high",
  nextValue: number,
  currentLow: number,
  currentHigh: number,
): { grayZoneMin: number; autoMergeMin: number } {
  const round2 = (n: number) => Number(n.toFixed(2))
  if (changed === "low") {
    const low = round2(Math.min(DREAM_GRAY_ZONE_MAX_BOUND, Math.max(DREAM_GRAY_ZONE_MIN_BOUND, nextValue)))
    const high =
      low >= currentHigh - 0.05
        ? round2(Math.min(0.96, low + 0.08))
        : round2(currentHigh)
    return { grayZoneMin: low, autoMergeMin: high }
  }
  const high = round2(Math.min(0.96, Math.max(0.75, nextValue)))
  const low = round2(Math.min(DREAM_GRAY_ZONE_MAX_BOUND, Math.max(DREAM_GRAY_ZONE_MIN_BOUND, currentLow)))
  return { grayZoneMin: low, autoMergeMin: high }
}

/** 提取只读展示的所用模型名称，未解析到具体模型时回退「跟随群模型」。 */
export function resolveDreamDisplayModel(overview: DreamOverviewResponse): string {
  const candidates = [
    overview.resolvedModel,
    overview.runtime.resolvedModel,
    overview.runtime.effectiveModel,
    overview.config.resolvedModel,
    overview.config.model,
  ]
  for (const raw of candidates) {
    const trimmed = raw?.trim()
    if (trimmed && trimmed.toLowerCase() !== "auto") {
      return trimmed
    }
  }
  return "跟随群模型"
}

/** 将 Token 数量格式化为紧凑可读字符串（例如 18.4k / 120k）。 */
export function formatDreamTokenCompact(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0"
  if (tokens < 1000) return String(Math.round(tokens))
  const k = tokens / 1000
  if (k >= 100 || Math.abs(k - Math.round(k)) < 0.05) {
    return `${Math.round(k)}k`
  }
  return `${k.toFixed(1)}k`
}

/** 格式化整理执行耗时（毫秒 -> 42s / 2.4s / 1m 12s）。 */
export function formatDreamDurationMs(durationMs?: number | null): string {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    return ""
  }
  if (durationMs < 10_000) {
    return `${(durationMs / 1000).toFixed(1)}s`
  }
  const totalSec = Math.round(durationMs / 1000)
  if (totalSec < 60) {
    return `${totalSec}s`
  }
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`
}

/** 将 ISO 时间格式化为短日期时间（例如 12-07 03:00）。 */
export function formatDreamShortTime(iso?: string | null): string {
  if (!iso) return "-"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const mm = String(date.getMonth() + 1).padStart(2, "0")
  const dd = String(date.getDate()).padStart(2, "0")
  const hh = String(date.getHours()).padStart(2, "0")
  const min = String(date.getMinutes()).padStart(2, "0")
  return `${mm}-${dd} ${hh}:${min}`
}

/** 将趋势图日期字符串简化为 MM/DD。 */
export function formatDreamTrendDateLabel(raw: string): string {
  if (!raw) return ""
  if (/^\d{2}\/\d{2}$/.test(raw)) return raw
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (isoMatch) return `${isoMatch[2]}/${isoMatch[3]}`
  return raw
}

/** 从 config 提取 HH:mm 调度时间（兼容 scheduleHour 与 scheduleTime）。 */
export function resolveDreamScheduleTime(config: DreamConfig): string {
  if (config.scheduleTime && /^\d{2}:\d{2}$/.test(config.scheduleTime)) {
    return config.scheduleTime
  }
  if (typeof config.scheduleHour === "number" && Number.isFinite(config.scheduleHour)) {
    const h = Math.max(0, Math.min(23, Math.round(config.scheduleHour)))
    return `${String(h).padStart(2, "0")}:00`
  }
  return "03:00"
}

/** 判定相似度值所属的决策区间。 */
export function classifyDreamSimilarityZone(
  mid: number,
  grayZoneMin: number,
  autoMergeMin: number,
): "idle" | "gray" | "high" {
  if (mid >= autoMergeMin) return "high"
  if (mid >= grayZoneMin) return "gray"
  return "idle"
}

/** 判断整览或运行列表是否已经产生真实历史数据。 */
export function hasDreamOverviewActivity(overview: DreamOverviewResponse): boolean {
  const { kpi, dailyTrend, similarityHistogram, recentRuns } = overview
  if (recentRuns.length > 0) return true
  if (kpi.totalRuns > 0 || kpi.totalMergedClusters > 0 || kpi.totalWriteTimeDeduped > 0) {
    return true
  }
  if (dailyTrend.some((d) => d.runs > 0 || d.archivedSources > 0 || d.mergedClusters > 0 || d.writeTimeDeduped > 0)) {
    return true
  }
  if (similarityHistogram.some((b) => b.count > 0 || b.mergedCount > 0)) {
    return true
  }
  return false
}
