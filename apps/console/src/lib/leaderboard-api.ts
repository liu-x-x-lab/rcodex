import type {
  ReportInterval,
  ReportPatch,
  UsageReport,
} from "./leaderboard-settings.ts"
import { requestJson } from "./gateway-api.ts"

export type Period = "today" | "week" | "all"
export type RankTierId =
  | "tier_origin"
  | "tier_craftsman_ti"
  | "tier_artisan_bronze"
  | "tier_chief_obsidian"
  | "tier_grandmaster_vermilion"
  | "tier_singularity_gold"

export type CrownId =
  | "crown_daily_sovereign"
  | "crown_weekly_consul"
  | "crown_efficiency_apex"
  | "crown_eternal_torch"

export interface RankStatusSummary {
  tierId: RankTierId
  tierName: string
  rolling7dTokens: number
  percentileTop: number | null // 如 3.8 表示前 3.8%
  nextTierId: RankTierId | null
  nextTierName: string | null
  nextTierGapTokens: number | null
  warning: {
    active: boolean
    remainingMs: number
    gapTokens: number
    reason: string
  } | null
  freeze: {
    active: boolean
    frozenUntil: string | null
    remainingMs: number
    quotaRemaining: number // 0..2
    quotaTotal: 2
  }
  seasonHistory: Array<{
    month: string
    peakTierId: RankTierId
    peakTierName: string
  }>
}

export interface CrownStripItem {
  id: CrownId
  name: string
  seats: 1 | 3
  ruleText: string
  holders: Array<{
    slot: number
    displayName: string
    isMe: boolean
    metricValue: number
    metricLabel: string
    avatarMode: "default" | "preset" | "custom"
    avatarPresetId: string | null
    avatarHash: string | null
    avatarUrl?: string | null // Gateway 代理补全
  }>
  myHistory: {
    holding: boolean
    heldCount: number
    bestDays: number
    gapToSeatLabel: string | null // 未持有时展示距入席差额
  } | null
}

export interface LostCrownEvent {
  crownId: CrownId
  crownName: string
  takenByName: string
  gapLabel: string
  lostAt: string
}
type BadgeSummary = { id: string; name: string; stage?: number }
export type Showcase = {
  version: 3
  unlockedCount: number
  equippedIds: string[] // 最多 3 枚（可从已解锁进化主章或复合挑战章中任选）
  masteryTotalStages: 25
  masteryUnlockedStages: number
  challengeTotal: 6
  challengeUnlocked: number
  rankStatus: RankStatusSummary
  masteryBadges: Array<{
    id: string // mastery_*
    name: string
    description: string
    ruleHint: string // 如 "有效连胜日需当日 ≥ 100M Token"
    stage: number // 0..5（0 未解锁，1..5 对应 I..V）
    maxStage: 5
    equipped: boolean
    unlockedAt: string | null
    unlockRate: number // 当前阶全网达成率 0..100
    currentValue: number
    nextStageTarget: number | null
    progressRatio: number // 0..1（距下一阶进度，满阶为 1）
    progressLabel: string // 如 "68.4B / 150B → IV"
    stages: Array<{
      stage: 1 | 2 | 3 | 4 | 5
      numeral: "I" | "II" | "III" | "IV" | "V"
      target: number
      targetLabel: string
      materialName: string
      reached: boolean
    }>
  }>
  challengeBadges: Array<{
    id: string // challenge_*
    name: string
    description: string
    ruleHint: string
    unlocked: boolean
    equipped: boolean
    unlockedAt: string | null
    unlockRate: number
    progress: { current: number; target: number; ratio: number; label: string }
  }>
}
export type Medal =
  Showcase["masteryBadges"][number] | Showcase["challengeBadges"][number]
export type LeaderboardIdentity = {
  displayName: string
  avatarMode: "default" | "preset" | "custom"
  avatarPresetId: string | null
  avatarHash: string | null
  avatarUrl: string | null
}
export type Stats = LeaderboardIdentity & {
  heldCrownIds: CrownId[]
  totalTokens: number
  cacheHitRate: number | null
  streakDays: number
  equippedBadges: BadgeSummary[]
}
export type RankRow = Stats & {
  rankTierId: RankTierId
  rankTierName: string
  rankWarning: boolean
  rank: number
  isMe: boolean
}
export type Board = {
  crowns: CrownStripItem[]
  lostCrowns: LostCrownEvent[]
  period: Period
  windowLabel: string
  updatedAt: string
  totalParticipants: number
  publicCount: number
  maxTokensInBoard: number
  page: number
  pageSize: number
  items: RankRow[]
  me:
    | (Stats & {
        rankStatus: RankStatusSummary
        publicOptIn: boolean
        rank: number | null
        simulatedRank: number | null
        beatPercent: number | null
        gapToAbove: number | null
      })
    | null
  tokenReportIntervalMinutes: ReportInterval
  telemetryEnabled: boolean
  lockedByEnv: boolean
  lastSyncedAt: string | null
  syncCooldownRemainingSec: number
}
export type ProfilePatch = {
  enableTelemetry?: boolean
  publicOptIn?: boolean
  syncFromAccountProfile?: boolean
  displayName?: string
  equippedBadgeIds?: string[]
}
const root = "/console-api/leaderboard"
export const leaderboardApi = {
  report: (signal?: AbortSignal) =>
    requestJson<UsageReport>("/console-api/usage-report", { signal }),
  setReport: (patch: ReportPatch) =>
    requestJson<UsageReport>("/console-api/usage-report", {
      method: "POST",
      body: JSON.stringify(patch),
      timeoutMs: 15000,
    }),
  avatar: (thumbnail: Blob) =>
    requestJson<{ ok: true; avatarHash: string }>(root + "/avatar", {
      method: "PUT",
      headers: { "Content-Type": thumbnail.type },
      body: thumbnail,
      timeoutMs: 20000,
    }),
  board: (period: Period, page: number, signal: AbortSignal) =>
    requestJson<Board>(root + `?period=${period}&page=${page}&pageSize=20`, {
      signal,
    }),
  badges: (signal: AbortSignal) =>
    requestJson<Showcase>(root + "/badges", { signal }),
  profile: (input: ProfilePatch) =>
    requestJson<{
      ok: true
      profile: {
        publicOptIn: boolean
        displayName: string
        equippedBadgeIds: string[]
      }
    }>(root + "/profile", {
      method: "PATCH",
      body: JSON.stringify(input),
      timeoutMs: 20000,
    }),
  freeze: () =>
    requestJson<{ ok: true; rank: RankStatusSummary }>(root + "/freeze", {
      method: "POST",
      timeoutMs: 20000,
    }),
  sync: () =>
    requestJson<{
      ok: true
      syncedAt: string | null
      lostCrowns: LostCrownEvent[]
      newlyUnlockedBadges: BadgeSummary[]
    }>(root + "/sync", { method: "POST", timeoutMs: 30000 }),
}
