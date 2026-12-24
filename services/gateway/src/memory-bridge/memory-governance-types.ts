import type {
  MemoryProposalKind,
  MemoryScope,
  MemoryStatus,
  MemoryTier,
} from "./memory-bridge-types.js";

export type LegacyMemoryMode = "readonly" | "disabled" | "legacy";

export type MemoryGovernanceSearchMode = "auto" | "semantic" | "keyword";
export type MemoryGovernanceSortMode = "updated_desc" | "hits_desc" | "reads_desc" | "relevance";
export type MemoryEntryCategoryFilter =
  | "all"
  | "decisions_pitfalls"
  | "digests"
  | "conventions"
  | "experiences"
  | "rules"
  | "preferences";
export type MemoryEntryStatusFilter =
  | "active"
  | "pinned"
  | "stale"
  | "superseded"
  | "forgotten"
  | "trash";

export class MemoryGovernanceError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly statusCode = 400,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "MemoryGovernanceError";
  }
}

export type MemoryRuleTaskType =
  | "git_release"
  | "android_build"
  | "mobile_ui"
  | "console_ui"
  | "ui_copy"
  | "backend"
  | "memory_arch";

export type MemoryRulePlatform = "android" | "ios" | "mobile" | "console" | "gateway";

export interface MemoryRuleApplicability {
  mode: "always" | "conditional";
  /** 任务类型标签（组内 OR） */
  taskTypes?: MemoryRuleTaskType[];
  /** 平台标签（组内 OR） */
  platforms?: MemoryRulePlatform[];
  /** 路径前缀匹配（组内 OR，与 query 提及路径 / changedFiles / relatedPaths 比对） */
  pathPrefixes?: string[];
  /** 确定性触发关键词（不区分大小写，组内 OR） */
  keywords?: string[];
  /** 仅作治理文档与单测反例，不用于负向硬过滤（避免误杀混合任务） */
  antiExamples?: string[];
}

export interface MemoryEntryIndexRecord {
  id: string;
  uri: string;
  version: number;
  title: string;
  scope: MemoryScope;
  kind: MemoryProposalKind;
  tier: MemoryTier;
  status: MemoryStatus;
  pinned: boolean;
  applicability?: MemoryRuleApplicability;
  abstract: string;
  overview?: string;
  relatedPaths: string[];
  sourceCommit?: string;
  staleReason?: string;
  staleVerifiedCommit?: string;
  staleVerifiedAt?: string;
  staleChangedFiles?: string[];
  sourceRef?: string;
  sourceBotId?: string;
  projectId?: string;
  groupId?: string;
  botId?: string;
  hitCount: number;
  lastHitAt?: string;
  /** V2 发送确认后记录的实际注入次数（与历史 hitCount 隔离，不混用两代口径）。 */
  injectedCount?: number;
  lastInjectedAt?: string;
  readCount: number;
  lastReadAt?: string;
  createdAt: string;
  updatedAt: string;
  forgottenAt?: string;
  purgeAt?: string;
  supersededById?: string;
  promotedToUri?: string;
  syncPending?: boolean;
  legacySourceKey?: string;
}

export type MemoryEntrySummary = Omit<MemoryEntryIndexRecord, "overview">;

export interface MemoryEntryListResponse {
  items: MemoryEntrySummary[];
  nextCursor: string | null;
  totalEstimate: number;
  effectiveSearchMode: "semantic" | "keyword";
  degradedReason?: string;
}

export interface MemoryEntryContentResponse {
  id: string;
  uri: string;
  version: number;
  level: "abstract" | "overview" | "full";
  content: string;
  estimatedTokens: number;
  truncated: boolean;
  source: "openviking" | "local_cache";
}

export interface MemoryUsageTotals {
  findCalls: number;
  findCacheHits: number;
  findSkippedLowSignal: number;
  findLocalShortCircuit?: number;
  findRemoteCalled?: number;
  findRemoteEmpty?: number;
  findRemoteSoftTimeout?: number;
  findRemoteErrorFallback?: number;
  findAvgLatencyMs: number;
  writeCalls: number;
  distillCalls: number;
  distillItems: number;
  repoMapSkippedRemote: number;
  savedRequestsTotal: number;
}

export interface MemoryUsageLifetimeStats extends MemoryUsageTotals {
  since: string;
  trackedDays: number;
}

export interface MemoryUsageStats extends MemoryUsageTotals {
  dayKey: string;
  startedAt: string;
  lifetime?: MemoryUsageLifetimeStats;
}

export interface MemoryGovernanceStatusResponse {
  engineMode: "openviking_native" | "local_managed";
  bufferedTurns?: number;
  commitCooldownSec?: number;
  ovSessionSync?: { bufferedTurns?: number; commitCooldownSec?: number; syncedSessions: number; lastCommitAt?: string; lastCommitError?: string };
  mode: "openviking" | "fallback" | "disabled";
  health: "healthy" | "degraded" | "disabled";
  degradedReason?: string;
  engineVersion?: string;
  circuitState: "closed" | "open" | "half_open";
  circuitCooldownRemainingMs: number;
  studioUrl: string | null;
  counts: {
    active: number;
    pinned: number;
    pendingApprovals: number;
    stale: number;
    conflicts: number;
    trash: number;
    totalHits: number;
    totalInjections?: number;
    totalReads: number;
    adoptionRate: number | null;
  };
  facets: {
    projects: Array<{
      projectId: string;
      name: string;
      canonicalRepoRoot: string;
      activeCount: number;
      staleCount: number;
    }>;
    groups: Array<{
      groupId: string;
      name: string;
      activeCount: number;
    }>;
    bots: Array<{
      botId: string;
      name: string;
      projectCount: number;
      globalCount: number;
    }>;
  };
  legacyMigrationAvailable: boolean;
  usageStats?: MemoryUsageStats;
}

export interface RejectionFingerprint {
  id: string;
  scope: MemoryScope;
  projectId?: string;
  groupId?: string;
  botId?: string;
  sourceEntryId?: string;
  sourceProposalId?: string;
  normalizedHash: string;
  simhash64: string;
  topTokens: string[];
  sampleTitle: string;
  reason?: string;
  createdAt: string;
  expiresAt: string;
}

export type ConstitutionTargetType =
  | "bot_soul"
  | "bot_skill"
  | "bot_global_promotion"
  | "pinned_override"
  | "project_constitution";

export interface ConstitutionProposal {
  id: string;
  targetType: ConstitutionTargetType;
  operation: "create" | "modify" | "promote" | "override_pinned";
  title: string;
  kind: MemoryProposalKind;
  scopeContext: {
    projectId?: string;
    botId?: string;
    groupId?: string;
  };
  targetUri?: string;
  targetFilePath?: string;
  sourceEntryId?: string;
  diff: {
    beforeText: string;
    afterText: string;
    beforeHash: string;
    patchSummary?: string;
  };
  rationale: string;
  evidence: {
    hitCount7d?: number;
    sourceRef?: string;
    sourceMessageExcerpt?: string;
    sourceBotId?: string;
    sourceGroupId?: string;
    relatedPaths?: string[];
  };
  impactScope: {
    affectedBots: string[];
    affectedProjects: string[];
  };
  status: "pending_approval" | "approved" | "rejected" | "reverted";
  createdAt: string;
  decidedAt?: string;
  decisionNote?: string;
  rollbackToken?: string;
  rollbackExpiresAt?: string;
}

export interface ApprovalRollbackSnapshot {
  proposalId: string;
  targetType: ConstitutionTargetType;
  rollbackToken: string;
  createdAt: string;
  expiresAt: string;
  targetUri?: string;
  targetFilePath?: string;
  botId?: string;
  projectId?: string;
  groupId?: string;
  sourceEntryId?: string;
  previousExists: boolean;
  previousContent: string;
  previousEntryRecord?: MemoryEntryIndexRecord;
  previousSourceEntryStatus?: MemoryStatus;
  createdEntryId?: string;
  createdEntryUri?: string;
  appliedHash: string;
}

export interface MemoryConflictAutoDecision {
  verdict: "keep_both" | "replace" | "keep_existing";
  confidence: number;
  reason: string;
  mode: "rule" | "llm";
  decidedAt: string;
}

export interface MemoryConflict {
  id: string;
  scope: MemoryScope;
  projectId?: string;
  groupId?: string;
  botId?: string;
  existingEntryId: string;
  existingSnapshot: {
    id: string;
    uri: string;
    version: number;
    title: string;
    content: string;
    pinned: boolean;
    hitCount: number;
    sourceRef?: string;
    updatedAt: string;
  };
  incomingDraft: {
    title: string;
    kind: MemoryProposalKind;
    content: string;
    relatedPaths: string[];
    sourceRef?: string;
    sourceBotId?: string;
    createdAt: string;
  };
  conflictReason: string;
  overlapPaths: string[];
  status: "open" | "resolved";
  resolution?: "keep_new" | "keep_old" | "merge" | "keep_both";
  autoResolved?: boolean;
  autoDecision?: MemoryConflictAutoDecision;
  updatedAt?: string;
  createdAt: string;
  resolvedAt?: string;
}

export interface StaleEntryItem extends MemoryEntrySummary {
  baselineCommit?: string;
  currentHeadCommit?: string;
  moreFilesCount: number;
}

export interface MemoryRepoMapOverview {
  projectId: string;
  canonicalRepoRoot: string;
  lastSyncedCommit: string;
  currentHeadCommit: string;
  behindHead: boolean;
  updatedAt: string | null;
  syncInProgress: boolean;
  cooldownRemainingMs: number;
  indexMarkdown: string;
  modules: Array<{
    slug: string;
    moduleKey: string;
    fileCount: number;
    uri: string;
    sampleFiles: string[];
  }>;
}

export type MemoryToolCallName = "memory_search" | "memory_read" | "memory_propose" | "repo_map";

export type MemoryToolCallStatus = "ok" | "error" | "forbidden";

/** 记忆工具单次调用的精简审计轨迹（严禁保存正文内容或敏感凭据）。 */
export interface MemoryToolCallTrace {
  tool: MemoryToolCallName;
  query?: string;
  uri?: string;
  title?: string;
  hitCount?: number;
  status: MemoryToolCallStatus;
  latencyMs: number;
  at: string;
}

export type MemoryPromptRepresentation = "full_abstract" | "short_abstract" | "pointer";

export type MemoryPromptItemCategory =
  | "mandatory_rule"
  | "relevant_conclusion"
  | "member_experience";

export type MemoryTraceDeliveryStatus = "accepted" | "failed" | "unknown";

export interface MemoryTraceOmittedCounts {
  budget: number;
  duplicate: number;
  stale: number;
  superseded: number;
  inapplicable: number;
}

export type MemorySearchRoute =
  | "skipped"
  | "local_short_circuit"
  | "remote_merged"
  | "remote_timeout_fallback"
  | "local_fallback";

export interface MemoryRecallTrace {
  schemaVersion?: 1 | 2;
  mode: "openviking" | "fallback" | "disabled";
  searchRoute?: MemorySearchRoute;
  repoMapIncluded: boolean;
  repoMapCommit?: string;
  estimatedTokens: number;
  estimator?: string;
  budgetUsed?: number;
  budgetUnit?: "chars";
  candidateCount?: number;
  omittedCounts?: MemoryTraceOmittedCounts;
  delivery?: MemoryTraceDeliveryStatus;
  pauseRequired?: boolean;
  missingMandatoryRuleUris?: string[];
  p1Shadow?: {
    baselineEstimatedTokens: number;
    candidateEstimatedTokens: number;
    savedTokens: number;
    duplicateOmitted: number;
    searchRoute?: MemorySearchRoute;
  };
  latencyMs: number;
  recalledEntries: Array<{
    id?: string;
    uri: string;
    version?: number;
    title: string;
    scope: MemoryScope;
    status: "active" | "stale" | "superseded";
    pinned: boolean;
    category?: MemoryPromptItemCategory;
    mandatory?: boolean;
    representation?: MemoryPromptRepresentation;
    abstract: string;
    staleReason?: string;
  }>;
  /** 本回合中主动调用记忆工具的精简审计轨迹（单条消息最多保留 20 条，字符串字段不超过 120 字）。 */
  toolCalls?: MemoryToolCallTrace[];
}

export interface MemoryTurnCapturedEvent {
  eventType: "memory.turn_captured";
  turnId: string;
  channel: "botgroup" | "session";
  groupId?: string;
  sessionId?: string;
  botId?: string;
  capturedEntries: Array<{
    id: string;
    uri: string;
    version: number;
    title: string;
    scope: MemoryScope;
    abstract: string;
    relatedPathsCount: number;
    pinned: boolean;
  }>;
  pendingProposals: Array<{
    id: string;
    targetType: ConstitutionTargetType;
    title: string;
  }>;
  redactedSecretCount: number;
  undoWindowSec: 8;
  at: string;
}

export interface LegacyMigrationPreview {
  sqliteEntryCount: number;
  botMemoryFilesCount: number;
  alreadyMigratedCount: number;
  pendingCount: number;
}

export interface LegacyMigrationResult {
  importedCount: number;
  skippedDuplicateCount: number;
  redactedSecretCount: number;
  failedCount: number;
}

export interface LocalToOvSyncJob {
  id: string;
  status: "running" | "completed" | "failed" | "cancelled";
  total: number;
  synced: number;
  skipped: number;
  failed: number;
  startedAt: string;
  finishedAt?: string;
  failedItems: Array<{ uri: string; title: string; error: string }>;
}

export interface LocalToOvPreviewResponse {
  eligibleCount: number;
  alreadySyncedCount: number;
  pendingCount: number;
  activeJob: LocalToOvSyncJob | null;
}
