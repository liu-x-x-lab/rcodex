import { requestJson } from "@/lib/gateway-api"
import { subscribeRemoteNodeSelection } from "@/lib/remote-node-selection"

export type MemoryScope = "project" | "group" | "bot_project" | "bot_global" | "user"
export type MemoryProposalKind =
  | "digest"
  | "decision"
  | "pitfall"
  | "convention"
  | "experience"
  | "rule"
  | "preference"
export type MemoryTier = "L1_CACHE" | "L2_EXPERIENCE" | "L3_CONSTITUTION"
export type MemoryStatus = "active" | "stale" | "superseded" | "forgotten" | "pending_approval"
export type ConstitutionTargetType =
  | "bot_soul"
  | "bot_skill"
  | "bot_global_promotion"
  | "pinned_override"
  | "project_constitution"

export type MemoryRuleTaskType =
  | "git_release"
  | "android_build"
  | "mobile_ui"
  | "console_ui"
  | "ui_copy"
  | "backend"
  | "memory_arch"

export type MemoryRulePlatform = "android" | "ios" | "mobile" | "console" | "gateway"

export interface MemoryRuleApplicability {
  mode: "always" | "conditional"
  taskTypes?: MemoryRuleTaskType[]
  platforms?: MemoryRulePlatform[]
  pathPrefixes?: string[]
  keywords?: string[]
  antiExamples?: string[]
}

export const MEMORY_RULE_TASK_TYPE_LABELS: Record<MemoryRuleTaskType, string> = {
  git_release: "Git / 发版",
  android_build: "Android 构建",
  mobile_ui: "移动端 UI",
  console_ui: "Web 控制台",
  ui_copy: "界面文案",
  backend: "服务端后端",
  memory_arch: "记忆架构",
}

export const MEMORY_RULE_PLATFORM_LABELS: Record<MemoryRulePlatform, string> = {
  android: "Android",
  ios: "iOS",
  mobile: "Mobile",
  console: "Console",
  gateway: "Gateway",
}

export interface MemoryUsageTotals {
  findCalls: number
  findCacheHits: number
  findSkippedLowSignal: number
  findAvgLatencyMs: number
  writeCalls: number
  distillCalls: number
  distillItems: number
  repoMapSkippedRemote: number
  savedRequestsTotal: number
}

export interface MemoryUsageLifetimeStats extends MemoryUsageTotals {
  since: string
  trackedDays: number
}

export interface MemoryUsageStats extends MemoryUsageTotals {
  dayKey: string
  startedAt: string
  lifetime?: MemoryUsageLifetimeStats
}

export interface LocalToOvSyncJob {
  id: string
  status: "running" | "completed" | "failed" | "cancelled"
  total: number
  synced: number
  skipped: number
  failed: number
  startedAt: string
  finishedAt?: string
  failedItems: Array<{ uri: string; title: string; error: string }>
}

export interface LocalToOvPreviewResponse {
  eligibleCount: number
  alreadySyncedCount: number
  pendingCount: number
  activeJob: LocalToOvSyncJob | null
}

export interface MemoryGovernanceStatusResponse {
  engineMode: "openviking_native" | "local_managed"
  ovSessionSync?: { syncedSessions: number; lastCommitAt?: string; lastCommitError?: string }
  mode: "openviking" | "fallback" | "disabled"
  health: "healthy" | "degraded" | "disabled"
  degradedReason?: string
  engineVersion?: string
  circuitState: "closed" | "open" | "half_open"
  circuitCooldownRemainingMs: number
  studioUrl: string | null
  counts: {
    active: number
    pinned: number
    pendingApprovals: number
    stale: number
    conflicts: number
    trash: number
    totalHits: number
    totalInjections?: number
    totalReads: number
    adoptionRate: number | null
  }
  facets: {
    projects: Array<{
      projectId: string
      name: string
      canonicalRepoRoot: string
      activeCount: number
      staleCount: number
    }>
    groups: Array<{
      groupId: string
      name: string
      activeCount: number
    }>
    bots: Array<{
      botId: string
      name: string
      projectCount: number
      globalCount: number
    }>
  }
  legacyMigrationAvailable: boolean
  usageStats?: MemoryUsageStats
}

export interface MemoryEntrySummary {
  id: string
  uri: string
  version: number
  title: string
  scope: MemoryScope
  kind: MemoryProposalKind
  tier: MemoryTier
  status: MemoryStatus
  pinned: boolean
  applicability?: MemoryRuleApplicability
  abstract: string
  relatedPaths: string[]
  sourceCommit?: string
  staleReason?: string
  staleChangedFiles?: string[]
  sourceRef?: string
  sourceBotId?: string
  projectId?: string
  groupId?: string
  botId?: string
  hitCount: number
  lastHitAt?: string
  injectedCount?: number
  lastInjectedAt?: string
  readCount: number
  lastReadAt?: string
  createdAt: string
  updatedAt: string
  forgottenAt?: string
  purgeAt?: string
  supersededById?: string
  promotedToUri?: string
}

export interface MemoryEntryListResponse {
  items: MemoryEntrySummary[]
  nextCursor: string | null
  totalEstimate: number
  effectiveSearchMode: "semantic" | "keyword"
  degradedReason?: string
}

export interface MemoryEntryContentResponse {
  id: string
  uri: string
  version: number
  level: "abstract" | "overview" | "full"
  content: string
  estimatedTokens: number
  truncated: boolean
  source: "openviking" | "local_cache"
}

export interface ConstitutionProposal {
  id: string
  targetType: ConstitutionTargetType
  operation: "create" | "modify" | "promote" | "override_pinned"
  title: string
  kind: MemoryProposalKind
  scopeContext: {
    projectId?: string
    botId?: string
    groupId?: string
  }
  targetUri?: string
  targetFilePath?: string
  sourceEntryId?: string
  diff: {
    beforeText: string
    afterText: string
    beforeHash: string
    patchSummary?: string
  }
  rationale: string
  evidence: {
    hitCount7d?: number
    sourceRef?: string
    sourceMessageExcerpt?: string
    sourceBotId?: string
    sourceGroupId?: string
    relatedPaths?: string[]
  }
  impactScope: {
    affectedBots: string[]
    affectedProjects: string[]
  }
  status: "pending_approval" | "approved" | "rejected" | "reverted"
  createdAt: string
  decidedAt?: string
  decisionNote?: string
  rollbackToken?: string
  rollbackExpiresAt?: string
}

export interface StaleEntryItem extends MemoryEntrySummary {
  baselineCommit?: string
  currentHeadCommit?: string
  moreFilesCount: number
}

export type ConflictAction = "keep_new" | "keep_old" | "keep_both"

type ConflictBatchInput = {
  action: ConflictAction
  projectId?: string
  blockIncomingSimilar?: boolean
  confirmOverridePinned?: boolean
} & (
  | { conflictIds: string[]; applyToAllOpen?: never }
  | { applyToAllOpen: true; conflictIds?: never }
)

export interface MemoryConflict {
  id: string
  scope: MemoryScope
  projectId?: string
  groupId?: string
  botId?: string
  existingEntryId: string
  existingSnapshot: {
    id: string
    uri: string
    version: number
    title: string
    content: string
    pinned: boolean
    hitCount: number
    sourceRef?: string
    updatedAt: string
  }
  incomingDraft: {
    title: string
    kind: MemoryProposalKind
    content: string
    relatedPaths: string[]
    sourceRef?: string
    sourceBotId?: string
    createdAt: string
  }
  conflictReason: string
  overlapPaths: string[]
  status: "open" | "resolved"
  resolution?: ConflictAction | "merge"
  autoDecision?: {
    verdict: "keep_both" | "replace" | "keep_existing"
    confidence: number
    reason: string
    mode: "rule" | "llm"
    decidedAt: string
  }
  createdAt: string
  resolvedAt?: string
}

export interface MemoryRepoMapOverview {
  projectId: string
  canonicalRepoRoot: string
  lastSyncedCommit: string
  currentHeadCommit: string
  behindHead: boolean
  updatedAt: string | null
  syncInProgress: boolean
  cooldownRemainingMs: number
  indexMarkdown: string
  modules: Array<{
    slug: string
    moduleKey: string
    fileCount: number
    uri: string
    sampleFiles: string[]
  }>
}

export interface MemoryTurnCapturedEvent {
  eventType: "memory.turn_captured"
  turnId: string
  channel: "botgroup" | "session"
  groupId?: string
  sessionId?: string
  botId?: string
  capturedEntries: Array<{
    id: string
    uri: string
    version: number
    title: string
    scope: MemoryScope
    abstract: string
    relatedPathsCount: number
    pinned: boolean
  }>
  pendingProposals: Array<{
    id: string
    targetType: ConstitutionTargetType
    title: string
  }>
  redactedSecretCount: number
  undoWindowSec: 8
  at: string
}

export interface MemoryRecallToolCall {
  tool: string
  query?: string
  uri?: string
  title?: string
  summary?: string
  scope?: MemoryScope | string
  level?: "abstract" | "overview" | "full" | string
  hitCount?: number
  count?: number
  status?: "ok" | "error" | "forbidden" | string
  ok?: boolean
  latencyMs?: number
  durationMs?: number
  error?: string
  at?: string
}

export type MemoryPromptRepresentation = "full_abstract" | "short_abstract" | "pointer"

export type MemoryTraceDeliveryStatus = "accepted" | "failed" | "unknown"

export interface MemoryTraceOmittedCounts {
  budget: number
  duplicate: number
  stale: number
  superseded: number
  inapplicable: number
  [key: string]: number
}

export interface MemoryRecallTrace {
  schemaVersion?: 1 | 2
  mode: "openviking" | "fallback" | "disabled"
  repoMapIncluded: boolean
  repoMapCommit?: string
  estimatedTokens: number
  estimator?: string
  budgetUsed?: number
  budgetUnit?: "chars"
  candidateCount?: number
  omittedCounts?: MemoryTraceOmittedCounts
  delivery?: MemoryTraceDeliveryStatus
  pauseRequired?: boolean
  missingMandatoryRuleUris?: string[]
  latencyMs: number
  recalledEntries: Array<{
    id?: string
    uri: string
    version?: number
    title: string
    scope: MemoryScope
    status: "active" | "stale" | "superseded"
    pinned: boolean
    representation?: MemoryPromptRepresentation
    abstract: string
    staleReason?: string
  }>
  /** 助手在回合中主动触发的记忆 MCP 工具调用记录（检索/读取/提案/结构地图）。 */
  toolCalls?: MemoryRecallToolCall[]
}

export interface LegacyMigrationPreview {
  sqliteEntryCount: number
  botMemoryFilesCount: number
  alreadyMigratedCount: number
  pendingCount: number
}

export interface LegacyMigrationResult {
  importedCount: number
  skippedDuplicateCount: number
  redactedSecretCount: number
  failedCount: number
}

export const MEMORY_SCOPE_LABELS: Record<MemoryScope, string> = {
  project: "项目共享",
  group: "协作群",
  bot_project: "智能体 × 项目",
  bot_global: "智能体通用",
  user: "用户全局",
}

export const MEMORY_KIND_LABELS: Record<MemoryProposalKind, string> = {
  digest: "模块摘要",
  decision: "架构决策",
  pitfall: "避坑指南",
  convention: "群约定",
  experience: "执行经验",
  rule: "规范规则",
  preference: "个人偏好",
}

export const CONSTITUTION_TYPE_LABELS: Record<ConstitutionTargetType, string> = {
  bot_soul: "修改智能体人设",
  bot_skill: "更新智能体知识规范",
  bot_global_promotion: "晋升跨项目通用规则",
  pinned_override: "修改置顶记忆",
  project_constitution: "新增项目规范",
}

/** 计算记忆条目或全库采纳率（0 曝光返回 null）。 */
export function computeMemoryAdoptionRate(
  hitCount?: number,
  readCount?: number,
): number | null {
  const hits = typeof hitCount === "number" && Number.isFinite(hitCount) ? hitCount : 0
  const reads = typeof readCount === "number" && Number.isFinite(readCount) ? readCount : 0
  if (hits <= 0) return null
  return Math.min(100, Math.round((reads / hits) * 100))
}

/** 格式化单条记忆的「曝光 · 采纳 · 采纳率」文案。 */
export function formatMemoryExposureAdoption(
  hitCount?: number,
  readCount?: number,
): string {
  const hits = typeof hitCount === "number" && Number.isFinite(hitCount) ? hitCount : 0
  const reads = typeof readCount === "number" && Number.isFinite(readCount) ? readCount : 0
  const rate = computeMemoryAdoptionRate(hits, reads)
  return rate !== null
    ? `曝光 ${hits} · 采纳 ${reads} · 采纳率 ${rate}%`
    : `曝光 ${hits} · 采纳 ${reads}`
}

export type DreamRunTrigger = "scheduled" | "manual" | "threshold"
export type DreamRunStatus = "running" | "completed" | "failed" | "partial"
export type DreamRunFilter = "all" | "active" | "merged" | "reverted"

export interface DreamConfig {
  autoEnabled: boolean
  scheduleTime?: string
  scheduleHour?: number
  minIncrementalTrigger?: number
  idleOnly?: boolean
  grayZoneMin: number
  autoMergeMin: number
  maxClustersPerRun: number
  model?: string
  resolvedModel?: string | null
  dailyTokenBudget?: number
  retentionDays?: number
  scopes?: MemoryScope[]
}

export interface DreamRuntimeState {
  running: boolean
  runningStage?: string
  resolvedModel?: string | null
  effectiveModel?: string | null
  lastRunAt: string | null
  lastRunDurationMs?: number | null
  nextScheduledAt: string | null
  lastStatus?: string | null
  lastError?: string
  todayUsedTokens?: number
  dailyBudgetTokens?: number
}

export interface DreamKpiOverview {
  totalRuns: number
  totalMergedClusters: number
  totalArchivedSources: number
  totalWriteTimeDeduped: number
  estimatedTokensSaved: number
  avgClusterSimilarity: number | null
  conflictBlockedCount?: number
  rollbackCount30d?: number
  rollbackRate?: number | null
}

export interface DreamDailyTrendItem {
  date: string
  runs: number
  mergedClusters: number
  archivedSources: number
  writeTimeDeduped: number
  tokensSaved: number
  tokensUsed?: number
}

export interface DreamSimilarityBucket {
  bucket: string
  min?: number
  max?: number
  count: number
  mergedCount: number
}

export interface DreamMergeEntrySnapshot {
  id: string
  uri?: string
  title: string
  scope?: MemoryScope
  kind?: MemoryProposalKind
  similarity?: number
  abstract?: string
  body?: string
  relatedPaths?: string[]
  createdAt?: string
  syncPending?: boolean
}

export interface DreamMergeRecord {
  mergeId: string
  scope: MemoryScope
  kind?: MemoryProposalKind
  avgSimilarity: number
  maxSimilarity: number
  sourceEntries: DreamMergeEntrySnapshot[]
  targetEntry: DreamMergeEntrySnapshot
  savedTokensEstimate: number
  reason: string
  rolledBack: boolean
  rolledBackAt?: string
  syncPending?: boolean
}

export interface DreamRunRecord {
  runId: string
  trigger?: DreamRunTrigger | string
  status: DreamRunStatus | string
  dryRun?: boolean
  startedAt: string
  finishedAt?: string | null
  durationMs?: number | null
  model?: string
  scannedCount: number
  clusterCount?: number
  mergedClusters: number
  archivedSources: number
  writeTimeDeduped?: number
  estimatedTokensSaved: number
  tokensUsed?: number
  avgSimilarity?: number | null
  rolledBack?: boolean
  rolledBackAt?: string
  syncPending?: boolean
  merges?: DreamMergeRecord[]
  error?: string
}

export interface DreamOverviewResponse {
  config: DreamConfig
  runtime: DreamRuntimeState
  resolvedModel?: string | null
  effectiveModel?: string | null
  availableModels?: string[]
  kpi: DreamKpiOverview
  dailyTrend: DreamDailyTrendItem[]
  similarityHistogram: DreamSimilarityBucket[]
  recentRuns: DreamRunRecord[]
}

export interface DreamRunsListResponse {
  items: DreamRunRecord[]
  total: number
  limit: number
  offset: number
}

export interface DreamRollbackResponse {
  ok: boolean
  restoredCount: number
}

export interface MemoryJumpIntent {
  tab?: "inbox" | "stale_conflicts" | "entries" | "dream" | "trash"
  entryId?: string
  proposalId?: string
}

const MEMORY_JUMP_EVENT = "rcodex:memory-jump"
let pendingMemoryJump: MemoryJumpIntent | null = null
subscribeRemoteNodeSelection(() => { pendingMemoryJump = null })

export function emitMemoryJumpIntent(intent: MemoryJumpIntent): void {
  pendingMemoryJump = intent
  window.dispatchEvent(new CustomEvent(MEMORY_JUMP_EVENT, { detail: intent }))
}

export function consumePendingMemoryJump(): MemoryJumpIntent | null {
  const next = pendingMemoryJump
  pendingMemoryJump = null
  return next
}

export function subscribeMemoryJump(listener: (intent: MemoryJumpIntent) => void): () => void {
  const handler = (ev: Event) => {
    const custom = ev as CustomEvent<MemoryJumpIntent>
    if (custom.detail) {
      pendingMemoryJump = null
      listener(custom.detail)
    }
  }
  window.addEventListener(MEMORY_JUMP_EVENT, handler)
  return () => window.removeEventListener(MEMORY_JUMP_EVENT, handler)
}

const MEMORY_BADGE_EVENT = "rcodex:memory-badge-sync"

export function notifyMemoryBadgeSync(pendingApprovals?: number): void {
  window.dispatchEvent(new CustomEvent(MEMORY_BADGE_EVENT, { detail: { pendingApprovals } }))
}

export function subscribeMemoryBadgeSync(
  listener: (pendingApprovals?: number) => void,
): () => void {
  const handler = (ev: Event) => {
    const custom = ev as CustomEvent<{ pendingApprovals?: number }>
    listener(custom.detail?.pendingApprovals)
  }
  window.addEventListener(MEMORY_BADGE_EVENT, handler)
  return () => window.removeEventListener(MEMORY_BADGE_EVENT, handler)
}

export const memoryV2Api = {
  previewLocalToOvSync: (signal?: AbortSignal) =>
    requestJson<LocalToOvPreviewResponse>("/memory/v2/local-to-ov/preview", { signal }),
  startLocalToOvSync: (opts: { retryFailedOnly?: boolean } = {}) =>
    requestJson<{ job: LocalToOvSyncJob }>("/memory/v2/local-to-ov/start", {
      method: "POST", body: JSON.stringify(opts),
    }),
  cancelLocalToOvSync: () =>
    requestJson<{ job: LocalToOvSyncJob | null }>("/memory/v2/local-to-ov/cancel", {
      method: "POST", body: "{}",
    }),
  getStatus: (signal?: AbortSignal) =>
    requestJson<MemoryGovernanceStatusResponse>("/memory/v2/status", { signal }),
  probeHealth: () =>
    requestJson<MemoryGovernanceStatusResponse>("/memory/v2/health/probe", {
      method: "POST",
      body: "{}",
    }),
  listEntries: (
    params: {
      scope?: MemoryScope | "all"
      projectId?: string
      groupId?: string
      botId?: string
      botSubScope?: "project" | "global"
      category?: string
      status?: string
      query?: string
      searchMode?: "auto" | "semantic" | "keyword"
      sort?: "updated_desc" | "hits_desc" | "reads_desc" | "relevance"
      cursor?: string
      limit?: number
    },
    signal?: AbortSignal,
  ) => {
    const qs = new URLSearchParams()
    if (params.scope) qs.set("scope", params.scope)
    if (params.projectId) qs.set("projectId", params.projectId)
    if (params.groupId) qs.set("groupId", params.groupId)
    if (params.botId) qs.set("botId", params.botId)
    if (params.botSubScope) qs.set("botSubScope", params.botSubScope)
    if (params.category) qs.set("category", params.category)
    if (params.status) qs.set("status", params.status)
    if (params.query) qs.set("query", params.query)
    if (params.searchMode) qs.set("searchMode", params.searchMode)
    if (params.sort) qs.set("sort", params.sort)
    if (params.cursor) qs.set("cursor", params.cursor)
    if (params.limit) qs.set("limit", String(params.limit))
    return requestJson<MemoryEntryListResponse>(`/memory/v2/entries?${qs.toString()}`, { signal })
  },
  getEntryContent: (id: string, level: "abstract" | "overview" | "full" = "overview", signal?: AbortSignal) =>
    requestJson<MemoryEntryContentResponse>(
      `/memory/v2/entries/${encodeURIComponent(id)}/content?level=${level}`,
      { signal },
    ),
  createEntry: (body: {
    title: string
    content: string
    scope: MemoryScope
    kind?: MemoryProposalKind
    projectId?: string
    groupId?: string
    botId?: string
    pinned?: boolean
    relatedPaths?: string[]
    forceCreate?: boolean
  }) =>
    requestJson<{
      status: string
      entry?: MemoryEntrySummary
      redactedSecretCount: number
      conflictId?: string
    }>("/memory/v2/entries", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  patchEntry: (
    id: string,
    body: {
      version: number
      title?: string
      content?: string
      relatedPaths?: string[]
      refreshBaseline?: boolean
      targetScope?: MemoryScope
      targetProjectId?: string
      targetGroupId?: string
      targetBotId?: string
      confirmPinned?: boolean
    },
  ) =>
    requestJson<{
      entry: MemoryEntrySummary
      migratedFromUri?: string
      redactedSecretCount: number
    }>(`/memory/v2/entries/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  pinEntry: (id: string, pinned: boolean, version: number) =>
    requestJson<{ entry: MemoryEntrySummary }>(
      `/memory/v2/entries/${encodeURIComponent(id)}/pin`,
      { method: "POST", body: JSON.stringify({ pinned, version }) },
    ),
  updateApplicability: (
    id: string,
    body: { applicability: MemoryRuleApplicability | null; version: number },
  ) =>
    requestJson<{ entry: MemoryEntrySummary }>(
      `/memory/v2/entries/${encodeURIComponent(id)}/applicability`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  forgetEntry: (
    id: string,
    body: { version: number; reason?: string; confirmPinned?: boolean; recordFingerprint?: boolean },
  ) =>
    requestJson<{ entry: MemoryEntrySummary }>(
      `/memory/v2/entries/${encodeURIComponent(id)}/forget`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  batchForget: (body: { entryIds: string[]; reason?: string; confirmPinned?: boolean }) =>
    requestJson<{ succeededIds: string[]; failed: Array<{ id: string; error: string }> }>(
      "/memory/v2/entries/batch-forget",
      { method: "POST", body: JSON.stringify(body) },
    ),
  restoreEntry: (id: string) =>
    requestJson<{ entry: MemoryEntrySummary }>(
      `/memory/v2/entries/${encodeURIComponent(id)}/restore`,
      { method: "POST", body: "{}" },
    ),
  batchRestore: (entryIds: string[]) =>
    requestJson<{ succeededIds: string[]; failed: Array<{ id: string; error: string }> }>(
      "/memory/v2/entries/batch-restore",
      { method: "POST", body: JSON.stringify({ entryIds }) },
    ),
  permanentDeleteEntry: (id: string, clearFingerprint = false) =>
    requestJson<{ ok: boolean }>(
      `/memory/v2/entries/${encodeURIComponent(id)}?permanent=true`,
      { method: "DELETE", body: JSON.stringify({ confirmed: true, clearFingerprint }) },
    ),
  purgeTrash: (mode: "expired_only" | "all", confirmed = false) =>
    requestJson<{ purgedIds: string[] }>("/memory/v2/trash/purge", {
      method: "POST",
      body: JSON.stringify({ mode, confirmed }),
    }),
  markStale: (input: { id?: string; uri?: string; reason?: string; version?: number }) =>
    requestJson<{ entry: MemoryEntrySummary }>(
      input.id
        ? `/memory/v2/entries/${encodeURIComponent(input.id)}/mark-stale`
        : "/memory/v2/entries/by-uri/mark-stale",
      { method: "POST", body: JSON.stringify(input) },
    ),
  listProposals: (
    params: { status?: string; targetType?: string; cursor?: string; limit?: number },
    signal?: AbortSignal,
  ) => {
    const qs = new URLSearchParams()
    if (params.status) qs.set("status", params.status)
    if (params.targetType) qs.set("targetType", params.targetType)
    if (params.cursor) qs.set("cursor", params.cursor)
    if (params.limit) qs.set("limit", String(params.limit))
    return requestJson<{ items: ConstitutionProposal[]; nextCursor: string | null; total: number }>(
      `/memory/v2/proposals?${qs.toString()}`,
      { signal },
    )
  },
  createProposal: (body: {
    targetType: ConstitutionTargetType
    title: string
    content?: string
    sourceEntryId?: string
    scopeContext?: { projectId?: string; botId?: string; groupId?: string }
    rationale?: string
  }) =>
    requestJson<{ proposal: ConstitutionProposal }>("/memory/v2/proposals", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  decideProposal: (
    id: string,
    body: {
      decision: "approve" | "edit_approve" | "reject"
      editedTitle?: string
      editedContent?: string
      expectedBeforeHash?: string
      blockSimilar?: boolean
      rejectReason?: string
    },
  ) =>
    requestJson<{ proposal: ConstitutionProposal; appliedEntry?: MemoryEntrySummary }>(
      `/memory/v2/proposals/${encodeURIComponent(id)}/decision`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  revertProposal: (id: string, rollbackToken: string) =>
    requestJson<{ proposal: ConstitutionProposal }>(
      `/memory/v2/proposals/${encodeURIComponent(id)}/revert`,
      { method: "POST", body: JSON.stringify({ rollbackToken }) },
    ),
  listStale: (params: { projectId?: string; cursor?: string; limit?: number }, signal?: AbortSignal) => {
    const qs = new URLSearchParams()
    if (params.projectId) qs.set("projectId", params.projectId)
    if (params.cursor) qs.set("cursor", params.cursor)
    if (params.limit) qs.set("limit", String(params.limit))
    return requestJson<{ items: StaleEntryItem[]; nextCursor: string | null; total: number }>(
      `/memory/v2/stale?${qs.toString()}`,
      { signal },
    )
  },
  refreshBaseline: (id: string, version: number) =>
    requestJson<{ entry: MemoryEntrySummary }>(
      `/memory/v2/entries/${encodeURIComponent(id)}/refresh-baseline`,
      { method: "POST", body: JSON.stringify({ version }) },
    ),
  batchStale: (body: {
    action: "refresh_baseline" | "forget"
    entryIds: string[]
    confirmPinned?: boolean
  }) =>
    requestJson<{ succeededIds: string[]; failed: Array<{ id: string; error: string }> }>(
      "/memory/v2/stale/batch",
      { method: "POST", body: JSON.stringify(body) },
    ),
  listConflicts: (
    params: { status?: string; projectId?: string; cursor?: string; limit?: number },
    signal?: AbortSignal,
  ) => {
    const qs = new URLSearchParams()
    if (params.status) qs.set("status", params.status)
    if (params.projectId) qs.set("projectId", params.projectId)
    if (params.cursor) qs.set("cursor", params.cursor)
    if (params.limit) qs.set("limit", String(params.limit))
    return requestJson<{ items: MemoryConflict[]; nextCursor: string | null; total: number }>(
      `/memory/v2/conflicts?${qs.toString()}`,
      { signal },
    )
  },
  runMemoryAutoGovern: (opts: {
    projectId?: string
    cleanupOnly?: boolean
    maxConflictLlm?: number
    maxStaleLlm?: number
  } = {}) =>
    requestJson<{
      conflicts: {
        processed: number
        keepBoth: number
        replaced: number
        keptExisting: number
        deduped?: number
        skippedReviewed?: number
        leftOpen: number
      }
      stale: {
        processed: number
        refreshed: number
        archived: number
        skippedReviewed?: number
        leftStale: number
      }
      skippedReason?: string
    }>("/memory/v2/auto-govern", { method: "POST", body: JSON.stringify(opts) }),
  batchResolveMemoryConflicts: (input: ConflictBatchInput) =>
    requestJson<{
      action: ConflictAction
      processed: number
      succeeded: number
      skippedPinned: number
      failed: Array<{ conflictId: string; reason: string }>
    }>("/memory/v2/conflicts/batch", { method: "POST", body: JSON.stringify(input) }),
  resolveConflict: (
    id: string,
    body: {
      strategy: ConflictAction | "merge"
      expectedExistingVersion: number
      mergedTitle?: string
      mergedContent?: string
      blockIncomingSimilar?: boolean
      confirmOverridePinned?: boolean
    },
  ) =>
    requestJson<{ conflict: MemoryConflict; entry?: MemoryEntrySummary }>(
      `/memory/v2/conflicts/${encodeURIComponent(id)}/resolve`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  getRepoMap: (projectId: string, moduleSlug?: string, signal?: AbortSignal) => {
    const qs = moduleSlug ? `?moduleSlug=${encodeURIComponent(moduleSlug)}` : ""
    return requestJson<
      MemoryRepoMapOverview | { projectId: string; moduleSlug: string; uri: string; content: string }
    >(`/memory/v2/repo-map/${encodeURIComponent(projectId)}${qs}`, { signal })
  },
  syncRepoMap: (projectId: string, forceFull = false) =>
    requestJson<{ completed?: boolean; accepted?: boolean; syncInProgress?: boolean; alreadyRunning?: boolean }>(
      `/memory/v2/repo-map/${encodeURIComponent(projectId)}/sync`,
      { method: "POST", body: JSON.stringify({ forceFull }) },
    ),
  chatRemember: (body: {
    channel: "botgroup" | "session"
    groupId?: string
    sessionId?: string
    messageId?: string
    botId?: string
    projectId?: string
    rawText: string
    title?: string
    scope?: MemoryScope
    pinned?: boolean
  }) =>
    requestJson<{ entry?: MemoryEntrySummary; redactedSecretCount: number; conflictId?: string }>(
      "/memory/v2/chat/remember",
      { method: "POST", body: JSON.stringify(body) },
    ),
  chatForgetCandidates: (body: {
    channel: "botgroup" | "session"
    groupId?: string
    sessionId?: string
    botId?: string
    projectId?: string
    query: string
    limit?: number
  }) =>
    requestJson<{
      candidates: Array<{
        id: string
        version: number
        uri: string
        title: string
        scope: MemoryScope
        pinned: boolean
        abstract: string
        score: number
      }>
      effectiveSearchMode: "semantic" | "keyword"
    }>("/memory/v2/chat/forget-candidates", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  previewLegacyMigration: () =>
    requestJson<LegacyMigrationPreview>("/memory/v2/legacy-migration/preview"),
  runLegacyMigration: () =>
    requestJson<LegacyMigrationResult>("/memory/v2/legacy-migration/run", {
      method: "POST",
      body: "{}",
    }),
  getDreamOverview: (days = 14, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ days: String(days) })
    return requestJson<DreamOverviewResponse>(`/memory/v2/dream/overview?${qs.toString()}`, {
      signal,
    })
  },
  listDreamRuns: (params?: { limit?: number; offset?: number }, signal?: AbortSignal) => {
    const qs = new URLSearchParams()
    if (typeof params?.limit === "number") qs.set("limit", String(params.limit))
    if (typeof params?.offset === "number") qs.set("offset", String(params.offset))
    const queryStr = qs.toString()
    return requestJson<DreamRunsListResponse>(
      `/memory/v2/dream/runs${queryStr ? `?${queryStr}` : ""}`,
      { signal },
    )
  },
  getDreamRun: async (runId: string, signal?: AbortSignal): Promise<DreamRunRecord> => {
    const res = await requestJson<DreamRunRecord | { run: DreamRunRecord }>(
      `/memory/v2/dream/runs/${encodeURIComponent(runId)}`,
      { signal },
    )
    return "run" in res && res.run ? res.run : (res as DreamRunRecord)
  },
  triggerDreamRun: (body?: { dryRun?: boolean; maxClusters?: number; scope?: MemoryScope }) =>
    requestJson<{ run: DreamRunRecord }>("/memory/v2/dream/run", {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  updateDreamConfig: async (body: Partial<DreamConfig>): Promise<DreamConfig> => {
    const res = await requestJson<DreamConfig | { config: DreamConfig }>("/memory/v2/dream/config", {
      method: "PATCH",
      body: JSON.stringify(body),
    })
    return "config" in res && res.config ? res.config : (res as DreamConfig)
  },
  rollbackDreamMerge: (mergeId: string) =>
    requestJson<DreamRollbackResponse>(
      `/memory/v2/dream/merges/${encodeURIComponent(mergeId)}/rollback`,
      { method: "POST", body: "{}" },
    ),
  rollbackDreamRun: (runId: string) =>
    requestJson<DreamRollbackResponse>(
      `/memory/v2/dream/runs/${encodeURIComponent(runId)}/rollback`,
      { method: "POST", body: "{}" },
    ),
}
