import type { MemoryProposalKind, MemoryScope } from "./memory-bridge-types.js";

export type DreamRunTrigger = "scheduled" | "manual" | "threshold";
export type DreamRunStatus = "running" | "completed" | "failed" | "partial";

export interface DreamConfig {
  autoEnabled: boolean;
  scheduleTime: string;
  scheduleHour: number;
  minIncrementalTrigger: number;
  idleOnly: boolean;
  grayZoneMin: number;
  autoMergeMin: number;
  maxClustersPerRun: number;
  model: string;
  dailyTokenBudget: number;
  retentionDays: number;
  scopes: MemoryScope[];
}

export interface DreamRuntimeState {
  running: boolean;
  runningStage?: string;
  resolvedModel?: string;
  lastRunAt: string | null;
  lastRunDurationMs?: number | null;
  nextScheduledAt: string | null;
  lastStatus?: string | null;
  lastError?: string;
  todayUsedTokens: number;
  dailyBudgetTokens: number;
}

export interface DreamKpiOverview {
  totalRuns: number;
  totalMergedClusters: number;
  totalArchivedSources: number;
  totalWriteTimeDeduped: number;
  estimatedTokensSaved: number;
  avgClusterSimilarity: number | null;
  conflictBlockedCount: number;
  rollbackCount30d: number;
  rollbackRate: number | null;
}

export interface DreamDailyTrendItem {
  date: string;
  runs: number;
  mergedClusters: number;
  archivedSources: number;
  writeTimeDeduped: number;
  tokensSaved: number;
  tokensUsed: number;
}

export interface DreamDailyBucketInternal extends DreamDailyTrendItem {
  rollbacks?: number;
  conflictBlocked?: number;
}

export interface DreamSimilarityBucket {
  bucket: string;
  min: number;
  max: number;
  count: number;
  mergedCount: number;
}

export interface DreamMergeEntrySnapshot {
  id: string;
  uri?: string;
  title: string;
  scope?: MemoryScope;
  kind?: MemoryProposalKind;
  similarity?: number;
  abstract?: string;
  body?: string;
  relatedPaths?: string[];
  createdAt?: string;
  syncPending?: boolean;
}

export interface DreamMergeRecord {
  mergeId: string;
  scope: MemoryScope;
  kind?: MemoryProposalKind;
  avgSimilarity: number;
  maxSimilarity: number;
  sourceEntries: DreamMergeEntrySnapshot[];
  targetEntry: DreamMergeEntrySnapshot;
  savedTokensEstimate: number;
  reason: string;
  rolledBack: boolean;
  rolledBackAt?: string;
  syncPending?: boolean;
}

export interface DreamRunRecord {
  runId: string;
  trigger: DreamRunTrigger | string;
  status: DreamRunStatus | string;
  dryRun?: boolean;
  startedAt: string;
  finishedAt?: string | null;
  durationMs?: number | null;
  model?: string;
  scannedCount: number;
  clusterCount?: number;
  mergedClusters: number;
  archivedSources: number;
  writeTimeDeduped?: number;
  estimatedTokensSaved: number;
  tokensUsed?: number;
  avgSimilarity?: number | null;
  rolledBack?: boolean;
  rolledBackAt?: string;
  merges?: DreamMergeRecord[];
  error?: string;
}

export interface DreamOverviewResponse {
  config: DreamConfig;
  runtime: DreamRuntimeState;
  availableModels: string[];
  kpi: DreamKpiOverview;
  dailyTrend: DreamDailyTrendItem[];
  similarityHistogram: DreamSimilarityBucket[];
  recentRuns: DreamRunRecord[];
}

export interface DreamRunsListResponse {
  items: DreamRunRecord[];
  total: number;
  limit: number;
  offset: number;
}

export interface DreamRollbackResponse {
  ok: boolean;
  restoredCount: number;
}

export const DREAM_RETENTION_MAX_DAYS = 90;
export const DREAM_RUNS_MAX_COUNT = 180;
export const DREAM_MAX_SCAN_ENTRIES = 500;
export const DREAM_MAX_CLUSTERS_HARD_CAP = 32;
export const DREAM_CLUSTER_MIN_SIZE = 2;
export const DREAM_CLUSTER_MAX_SIZE = 8;
export const DREAM_RUN_TIMEOUT_MS = 120_000;
export const DREAM_WRITE_LLM_TIMEOUT_MS = 10_000;
export const DREAM_SCHEDULER_CHECK_INTERVAL_MS = 30 * 60 * 1_000;

export const DREAM_VALID_SCOPES: readonly MemoryScope[] = [
  "project",
  "group",
  "bot_project",
  "bot_global",
  "user",
];

export const DREAM_SIMILARITY_BUCKETS: ReadonlyArray<{
  bucket: string;
  min: number;
  max: number;
}> = [
  { bucket: "0.45-0.60", min: 0.45, max: 0.6 },
  { bucket: "0.60-0.75", min: 0.6, max: 0.75 },
  { bucket: "0.75-0.85", min: 0.75, max: 0.85 },
  { bucket: "0.85-1.00", min: 0.85, max: 1.0 },
];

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
};

export function createEmptySimilarityHistogram(): DreamSimilarityBucket[] {
  return DREAM_SIMILARITY_BUCKETS.map((b) => ({
    bucket: b.bucket,
    min: b.min,
    max: b.max,
    count: 0,
    mergedCount: 0,
  }));
}
