import { inUsagePeriodRange, usagePeriodRange, type ConsoleUsagePeriod, type UsagePeriodRange } from "./console-usage-period.js";
import type { LocalBucket } from "./local-telemetry/local-cli-history-indexer.js";
import { addDetailed, mergeLocalHistory, type LocalOrigin } from "./local-telemetry/local-history-analytics.js";
import {
  isInternalManagedSession,
  TASKBOT_SESSION_TITLE_PREFIX,
  type RemoteSession,
} from "./session.js";
import {
  calculateTokenCost,
  createModelPricingLookup,
  type ModelPricingCatalogSnapshot,
  type ModelPricingEntry,
} from "./model-pricing-catalog.js";
import type {
  SessionTokenUsageSnapshot,
  SessionTokenUsageStoreSnapshot,
} from "./session-token-usage.js";
import {
  isLightweightLedgerSession,
  type UsageLedgerCacheBucket,
  type UsageLedgerSession,
  type UsageLedgerSessionMeta,
  type UsageLedgerSnapshot,
} from "./usage-ledger.js";
import type { UsageHistorySupplementSnapshot } from "./usage-history-supplement.js";
import { isWeakUsageProviderLabel, resolveUsageProviderDisplay, UNRECORDED_USAGE_MODEL, usageProviderTypeLabel,
  type UsageProviderCatalogEntry } from "./usage-provider-display.js";

export * from "./console-usage-period.js";
export type ConsoleAnalyticsTone = "ok" | "attention" | "risk";
export type ConsoleUsageSourceId = "session" | "botgroup" | "taskbot" | "memory" | "archived" | "local";

export interface ConsoleCacheAttributionBucket {
  sessionCount: number;
  rawTokens: number;
  effectiveTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheHitRate?: number;
  sharePercent: number;
}

export interface ConsoleCacheAttribution {
  mainSessions: ConsoleCacheAttributionBucket;
  systemTasks: ConsoleCacheAttributionBucket;
  archived?: ConsoleCacheAttributionBucket;
}

export interface ConsoleUsageAnalytics {
  generatedAt: string;
  period: ConsoleUsagePeriod;
  lifetimeRawTotalTokens: number;
  tokenBreakdown: ConsoleTokenBreakdown;
  cacheAttribution?: ConsoleCacheAttribution;
  trend: ConsoleUsageTrendPoint[];
  rankings: ConsoleUsageRankings;
  contextPressure: ConsoleContextPressureRow[];
  estimatedCost: ConsoleEstimatedCost;
  dailyActivity: ConsoleDailyActivityPoint[];
  providerBreakdown: ConsoleProviderBreakdownRow[];
  sourceBreakdown: ConsoleUsageSourceBreakdownRow[];
}

export interface ConsoleUsageSourceBreakdownRow {
  id: ConsoleUsageSourceId;
  label: string;
  sessionCount: number;
  rawTokens: number;
  effectiveTokens: number;
  sharePercent: number;
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheHitRate?: number;
}

export interface ConsoleDailyActivityPoint {
  date: string;
  rawTokens: number;
  effectiveTokens: number;
  sessionCount: number;
}

export interface ConsoleProviderBreakdownRow {
  id: string;
  label: string;
  sessionCount: number;
  rawTokens: number;
  effectiveTokens: number;
  sharePercent: number;
}

export interface ConsoleTokenBreakdown {
  rawTotalTokens: number;
  effectiveTotalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  lastRawTokens: number;
  lastEffectiveTokens: number;
  cacheHitRate: number;
  recent24hCacheHitRate?: number;
  recent24hInputTokens?: number;
  recent24hCachedInputTokens?: number;
  primaryInputTokens?: number;
  primaryCachedInputTokens?: number;
  primaryCacheHitRate?: number;
  systemInputTokens?: number;
  systemCachedInputTokens?: number;
  systemCacheHitRate?: number;
}

export interface ConsoleUsageTrendPoint {
  key: string;
  label: string;
  rawTokens: number;
  effectiveTokens: number;
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheHitRate?: number;
}

export interface ConsoleUsageRankings {
  sessions: ConsoleUsageRankingRow[];
  workspaces: ConsoleUsageRankingRow[];
  providers: ConsoleUsageRankingRow[];
  models: ConsoleUsageRankingRow[];
}

export interface ConsoleModelUnitPricing {
  canonicalId: string;
  input: number;
  output: number;
  cacheRead?: number;
}

export interface ConsoleUsageRankingRow {
  id: string;
  label: string;
  sublabel: string;
  count: number;
  rawTokens: number;
  effectiveTokens: number;
  cacheHitRate?: number;
  estimatedCostUsd?: number;
  unitPricing?: ConsoleModelUnitPricing;
}

export interface ConsoleContextPressureRow {
  sessionId: string;
  title: string;
  workspacePath: string;
  modelLabel: string;
  totalTokens: number;
  modelContextWindow: number;
  usedPercent: number;
  tone: ConsoleAnalyticsTone;
}

export interface ConsoleEstimatedCost {
  estimated: true;
  currency: "USD";
  amount: number;
  unitPricePerMillionTokens: number;
  tokenBasis: "effective" | "tiered_model";
  pricingSource?: "models.dev" | "fallback" | "flat";
  pricingUpdatedAt?: string;
  pricingModelCount?: number;
  cacheSavedAmount?: number;
  matchedTokenPercent?: number;
  matchedModelCount?: number;
  unmatchedModelCount?: number;
}

export interface BuildConsoleUsageAnalyticsInput {
  now?: Date;
  period?: ConsoleUsagePeriod;
  sessions: RemoteSession[];
  usageLedgerSnapshot: UsageLedgerSnapshot;
  tokenUsageSnapshot?: SessionTokenUsageStoreSnapshot;
  usageHistorySupplement?: UsageHistorySupplementSnapshot;
  localHistory?: readonly LocalBucket[];
  costPerMillionTokens?: number;
  pricingCatalog?: ModelPricingCatalogSnapshot;
  providers?: readonly UsageProviderCatalogEntry[];
}

interface SessionUsageRow {
  session: RemoteSession;
  ledger?: UsageLedgerSession;
  token?: SessionTokenUsageSnapshot;
  rawTokens: number;
  effectiveTokens: number;
  lastRawTokens: number;
  lastEffectiveTokens: number;
}

export interface DetailedTokenTotals {
  rawTokens: number;
  effectiveTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
}

export interface PeriodDetailedAggregation {
  hasDetailedBuckets: boolean;
  perSession: Map<string, DetailedTokenTotals>;
  totals: DetailedTokenTotals;
}

export const DEFAULT_COST_PER_MILLION_TOKENS = 0.86;
const MAX_CONTEXT_PRESSURE_ROWS = 20;

const SOURCE_LABELS: Record<ConsoleUsageSourceId, string> = {
  session: "普通会话",
  botgroup: "群协作",
  taskbot: "智能体",
  memory: "记忆蒸馏",
  archived: "已删除历史会话",
  local: "本机",
};

export type ConsoleUsageView = Omit<ConsoleUsageAnalytics, "rankings" | "contextPressure" | "estimatedCost">;

export function buildConsoleUsageAnalytics(input: BuildConsoleUsageAnalyticsInput): ConsoleUsageAnalytics;
export function buildConsoleUsageAnalytics(input: BuildConsoleUsageAnalyticsInput, compact: boolean): ConsoleUsageView;
export function buildConsoleUsageAnalytics(input: BuildConsoleUsageAnalyticsInput, compact = false): ConsoleUsageView {
  const now = input.now ?? new Date();
  const period = input.period ?? "7d";
  // 隐藏仅影响普通会话列表展示，用量统计必须统一纳入小助手、群协作及隐藏会话。
  const ledgerSessions = input.usageLedgerSnapshot.sessions ?? {};
  const sessionById = new Map(input.sessions.map((session) => [session.id, session]));
  const providerById = new Map(input.providers?.map((provider) => [provider.id, provider]));
  const allRows = input.sessions.map((session) => buildSessionUsageRow(
    session,
    ledgerSessions[session.id],
    input.tokenUsageSnapshot?.sessions?.[session.id],
  ));
  const allRowById = new Map(allRows.map((row) => [row.session.id, row]));
  const periodAgg = aggregateDetailedPeriod(input.usageLedgerSnapshot, period, now);
  const hourlyCacheBuckets = resolveHourlyCacheBuckets(input.usageLedgerSnapshot);
  const dailyActivity = mergeDailyActivitySupplement(
    buildDailyActivity(
      input.usageLedgerSnapshot,
      now,
    ),
    input.usageHistorySupplement,
  );
  const hadDetails = periodAgg.hasDetailedBuckets;
  const local = input.localHistory?.length ? mergeLocalHistory(input, periodAgg, dailyActivity,
    hourlyCacheBuckets, usagePeriodRange(period, now), now, localDayKey) : undefined;
  if (!hadDetails && local?.origins.size) {
    // 旧账本无明细时仍沿用原会话快照，不能因加入本机明细而丢失托管统计。
    for (const row of allRows) {
      if (row.rawTokens <= 0 && row.effectiveTokens <= 0) continue;
      addDetailed(periodAgg, row.session.id, {
        rawTokens: row.rawTokens, effectiveTokens: row.effectiveTokens,
        inputTokens: row.token?.totalInputTokens ?? 0, cachedInputTokens: row.token?.totalCachedInputTokens ?? 0,
        outputTokens: row.token?.totalOutputTokens ?? 0, reasoningOutputTokens: row.token?.totalReasoningOutputTokens ?? 0,
      });
    }
  }
  const resolveOrigin: AnalyticsOriginResolver = (id) => {
    const origin = local?.origins.get(id);
    if (!origin) return resolveAnalyticsOrigin(id, sessionById.get(id), ledgerSessions[id]?.meta, providerById);
    const label = origin.engine + " CLI";
    return { sourceId: "local", sessionId: origin.session, providerId: "local:" + origin.engine,
      providerDisplay: label, providerSublabel: "本机", modelId: origin.model, modelName: origin.model,
      label, sublabel: "本机", workspaceId: "__local_cli__", workspaceLabel: "本机", workspaceSublabel: "本机",
      isArchivedOnly: false, isLightweight: false };
  };
  const recent24hCache = computeRecent24hCacheStats(hourlyCacheBuckets, now);

  const tokenBreakdown = periodAgg.hasDetailedBuckets
    ? buildPeriodTokenBreakdown(periodAgg, allRowById, ledgerSessions, recent24hCache)
    : buildTokenBreakdown(allRows, recent24hCache);
  const trend = buildTrend(local?.trend ?? input.usageLedgerSnapshot, period, now, hourlyCacheBuckets);
  const providerBreakdown = periodAgg.hasDetailedBuckets
    ? buildProviderBreakdownFromPeriod(periodAgg.perSession, resolveOrigin)
    : [];
  const sourceBreakdown = periodAgg.hasDetailedBuckets
    ? buildSourceBreakdownFromPeriod(periodAgg.perSession, sessionById, ledgerSessions, local?.origins)
    : buildSourceBreakdownFromRows(allRows);
  const cacheAttribution = buildCacheAttributionFromSourceRows(sourceBreakdown);
  if (cacheAttribution) {
    // 同步透传主会话与系统任务摘要字段，兼容前端直接从 tokenBreakdown 读取。
    if (cacheAttribution.mainSessions.inputTokens > 0) {
      tokenBreakdown.primaryInputTokens = cacheAttribution.mainSessions.inputTokens;
      tokenBreakdown.primaryCachedInputTokens = cacheAttribution.mainSessions.cachedInputTokens;
      if (cacheAttribution.mainSessions.cacheHitRate !== undefined) {
        tokenBreakdown.primaryCacheHitRate = cacheAttribution.mainSessions.cacheHitRate;
      }
    }
    if (cacheAttribution.systemTasks.inputTokens > 0) {
      tokenBreakdown.systemInputTokens = cacheAttribution.systemTasks.inputTokens;
      tokenBreakdown.systemCachedInputTokens = cacheAttribution.systemTasks.cachedInputTokens;
      if (cacheAttribution.systemTasks.cacheHitRate !== undefined) {
        tokenBreakdown.systemCacheHitRate = cacheAttribution.systemTasks.cacheHitRate;
      }
    }
  }

  const view: ConsoleUsageView = {
    generatedAt: now.toISOString(),
    period,
    // 生命周期累计独立读取完整账本，不受当前会话删除或隐藏状态影响。
    lifetimeRawTotalTokens: buildLifetimeRawTotalTokens(
      input.usageLedgerSnapshot,
      input.usageHistorySupplement,
    ) + (local?.lifetime ?? 0),
    tokenBreakdown,
    ...(cacheAttribution ? { cacheAttribution } : {}),
    trend,
    dailyActivity,
    providerBreakdown,
    sourceBreakdown,
  };
  if (compact) return view;
  const fallbackRate = input.costPerMillionTokens ?? DEFAULT_COST_PER_MILLION_TOKENS;
  const pricingCatalog = input.pricingCatalog;
  const pricingLookup = pricingCatalog ? createModelPricingLookup(pricingCatalog) : undefined;
  const periodEffectiveTokens = sum(trend, (point) => point.effectiveTokens);

  let rankings: ConsoleUsageRankings;
  let estimatedCost: ConsoleEstimatedCost;

  if (pricingCatalog && pricingLookup) {
    const detailedResult = periodAgg.hasDetailedBuckets
      ? buildRankingsAndCostFromPeriod(periodAgg.perSession, resolveOrigin, pricingLookup, fallbackRate)
      : buildRankingsAndCostFromRows(allRows, resolveOrigin, pricingLookup, fallbackRate);
    rankings = detailedResult.rankings;
    const hasAccountedTokens = detailedResult.totalRawTokens > 0 || detailedResult.totalEffectiveTokens > 0;
    const totalCostUsd = hasAccountedTokens
      ? detailedResult.totalCostUsd
      : (periodEffectiveTokens / 1_000_000) * fallbackRate;
    const effectiveDivisor = hasAccountedTokens ? detailedResult.totalEffectiveTokens : periodEffectiveTokens;
    const blendedRate = effectiveDivisor > 0
      ? roundMoney((totalCostUsd * 1_000_000) / effectiveDivisor)
      : fallbackRate;
    estimatedCost = {
      estimated: true,
      currency: "USD",
      amount: roundMoney(totalCostUsd),
      unitPricePerMillionTokens: blendedRate,
      tokenBasis: "tiered_model",
      pricingSource: pricingCatalog.source,
      ...(pricingCatalog.fetchedAt ? { pricingUpdatedAt: pricingCatalog.fetchedAt } : {}),
      pricingModelCount: pricingCatalog.modelCount,
      cacheSavedAmount: roundMoney(detailedResult.totalCacheSavedUsd),
      matchedTokenPercent: percent(detailedResult.matchedRawTokens, detailedResult.eligibleRawTokens),
      matchedModelCount: detailedResult.matchedModelNames.size,
      unmatchedModelCount: detailedResult.unmatchedModelNames.size,
    };
  } else {
    rankings = periodAgg.hasDetailedBuckets
      ? buildRankingsFromPeriod(periodAgg.perSession, resolveOrigin)
      : buildRankings(allRows, resolveOrigin);
    estimatedCost = {
      estimated: true,
      currency: "USD",
      amount: roundMoney((periodEffectiveTokens / 1_000_000) * fallbackRate),
      unitPricePerMillionTokens: fallbackRate,
      tokenBasis: "effective",
    };
  }

  const full: ConsoleUsageAnalytics = {
    ...view,
    rankings: { ...rankings, sessions: rankings.sessions.filter(row => allRowById.get(row.id)?.session.internalOrigin !== "botgroup") },
    contextPressure: buildContextPressure(allRows.filter(row => row.session.internalOrigin !== "botgroup")),
    estimatedCost,
  };
  return full;
}

function buildLifetimeRawTotalTokens(
  snapshot: UsageLedgerSnapshot,
  supplement: UsageHistorySupplementSnapshot | undefined,
): number {
  const detailedPerSession = new Map<string, number>();
  for (const sessionBreakdowns of Object.values(snapshot.detailedHourlyBuckets ?? {})) {
    for (const [sessionId, breakdown] of Object.entries(sessionBreakdowns)) {
      const next = addTokenCount(detailedPerSession.get(sessionId) ?? 0, breakdown.totalTokens);
      detailedPerSession.set(sessionId, next);
    }
  }
  const sessionIds = new Set([
    ...Object.keys(snapshot.sessions ?? {}),
    ...Object.keys(supplement?.sessions ?? {}),
    ...detailedPerSession.keys(),
  ]);
  let total = 0;
  for (const sessionId of sessionIds) {
    const production = snapshot.sessions?.[sessionId];
    const productionRawTokens = tokenCount(
      production?.rawTotalTokens ?? production?.totalTokens,
    );
    const recoveredRawTokens = tokenCount(
      supplement?.sessions?.[sessionId]?.rawTokens,
    );
    // 历史 Codex 线程重置可能曾把 sessions[id].rawTotalTokens 覆盖变小，用小时桶真实累加兜底。
    const detailedRawTokens = detailedPerSession.get(sessionId) ?? 0;
    total = addTokenCount(
      total,
      Math.max(productionRawTokens, recoveredRawTokens, detailedRawTokens),
    );
  }
  return total;
}

function mergeDailyActivitySupplement(
  points: ConsoleDailyActivityPoint[],
  supplement: UsageHistorySupplementSnapshot | undefined,
): ConsoleDailyActivityPoint[] {
  if (!supplement) {
    return points;
  }
  const supplementDaily = supplement.daily ?? {};
  return points.map((point) => {
    const recovered = supplementDaily[point.date];
    if (!recovered) {
      return point;
    }
    return {
      date: point.date,
      rawTokens: Math.max(point.rawTokens, recovered.rawTokens),
      effectiveTokens: Math.max(
        point.effectiveTokens,
        recovered.effectiveTokens,
      ),
      sessionCount: Math.max(point.sessionCount, recovered.sessionCount),
    };
  });
}

function buildDailyActivity(
  snapshot: UsageLedgerSnapshot,
  now: Date,
): ConsoleDailyActivityPoint[] {
  const points = emptyDailyActivity(now);
  const pointMap = new Map(points.map((point) => [point.date, point]));
  const dailySessionIds = new Map<string, Set<string>>();
  const detailedBuckets = Object.entries(snapshot.detailedHourlyBuckets ?? {});

  if (detailedBuckets.length > 0) {
    for (const [hour, sessionBreakdowns] of detailedBuckets) {
      const time = Date.parse(hour);
      if (!Number.isFinite(time) || time > now.getTime()) continue;
      const key = localDayKey(new Date(time));
      const point = pointMap.get(key);
      if (!point) continue;
      for (const [sessionId, breakdown] of Object.entries(sessionBreakdowns)) {
        // 隐藏只影响会话列表；Gateway 级历史日历必须保留全部真实小时桶。
        const rawTokens = tokenCount(breakdown.totalTokens);
        const effectiveTokens = effectiveBreakdownTokens(breakdown);
        point.rawTokens = addTokenCount(point.rawTokens, rawTokens);
        point.effectiveTokens = addTokenCount(
          point.effectiveTokens,
          effectiveTokens,
        );
        if (rawTokens > 0 || effectiveTokens > 0) {
          let ids = dailySessionIds.get(key);
          if (!ids) {
            ids = new Set();
            dailySessionIds.set(key, ids);
          }
          ids.add(sessionId);
        }
      }
    }
    for (const point of points) {
      point.sessionCount = dailySessionIds.get(point.date)?.size ?? 0;
    }
    return points;
  }

  // 老账本没有会话级小时桶时，只回退到全局小时桶，不猜测每日会话数。
  aggregateHourlyBucketsByDay(
    snapshot.rawHourlyBuckets ?? snapshot.hourlyBuckets ?? {},
    pointMap,
    "rawTokens",
    now,
  );
  aggregateHourlyBucketsByDay(
    snapshot.hourlyBuckets ?? {},
    pointMap,
    "effectiveTokens",
    now,
  );
  return points;
}

function emptyDetailedTotals(): DetailedTokenTotals {
  return {
    rawTokens: 0,
    effectiveTokens: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
  };
}

/**
 * 单次遍历所选周期内的 detailedHourlyBuckets，产出所有会话在当前周期的真实消耗汇总。
 * 这样趋势、Token 构成、来源占比、模型源占比和排行榜共享同一周期口径，避免全量与周期混用。
 */
export function aggregateDetailedPeriod(
  snapshot: UsageLedgerSnapshot,
  period: ConsoleUsagePeriod,
  now: Date,
): PeriodDetailedAggregation {
  const detailedBuckets = Object.entries(snapshot.detailedHourlyBuckets ?? {});
  const perSession = new Map<string, DetailedTokenTotals>();
  const totals = emptyDetailedTotals();
  if (detailedBuckets.length === 0) {
    // 新自然周期无法从无时间戳的会话累计值还原，避免把今日或上月用量计入。
    const calendarPeriod = period === "yesterday" || period === "this_week" || period === "this_month";
    return { hasDetailedBuckets: calendarPeriod, perSession, totals };
  }

  const range = usagePeriodRange(period, now);
  for (const [hour, sessionBreakdowns] of detailedBuckets) {
    const time = Date.parse(hour);
    if (!inUsagePeriodRange(time, range)) {
      continue;
    }
    for (const [sessionId, breakdown] of Object.entries(sessionBreakdowns)) {
      const rawTokens = tokenCount(breakdown.totalTokens);
      const effectiveTokens = effectiveBreakdownTokens(breakdown);
      const inputTokens = tokenCount(breakdown.inputTokens);
      const cachedInputTokens = tokenCount(breakdown.cachedInputTokens);
      const outputTokens = tokenCount(breakdown.outputTokens);
      const reasoningOutputTokens = tokenCount(breakdown.reasoningOutputTokens);
      if (rawTokens <= 0 && effectiveTokens <= 0) {
        continue;
      }

      let current = perSession.get(sessionId);
      if (!current) {
        current = emptyDetailedTotals();
        perSession.set(sessionId, current);
      }
      current.rawTokens = addTokenCount(current.rawTokens, rawTokens);
      current.effectiveTokens = addTokenCount(current.effectiveTokens, effectiveTokens);
      current.inputTokens = addTokenCount(current.inputTokens, inputTokens);
      current.cachedInputTokens = addTokenCount(current.cachedInputTokens, cachedInputTokens);
      current.outputTokens = addTokenCount(current.outputTokens, outputTokens);
      current.reasoningOutputTokens = addTokenCount(current.reasoningOutputTokens, reasoningOutputTokens);

      totals.rawTokens = addTokenCount(totals.rawTokens, rawTokens);
      totals.effectiveTokens = addTokenCount(totals.effectiveTokens, effectiveTokens);
      totals.inputTokens = addTokenCount(totals.inputTokens, inputTokens);
      totals.cachedInputTokens = addTokenCount(totals.cachedInputTokens, cachedInputTokens);
      totals.outputTokens = addTokenCount(totals.outputTokens, outputTokens);
      totals.reasoningOutputTokens = addTokenCount(totals.reasoningOutputTokens, reasoningOutputTokens);
    }
  }

  return { hasDetailedBuckets: true, perSession, totals };
}

function classifyUsageSource(
  session: RemoteSession | undefined,
  ledgerMeta?: UsageLedgerSessionMeta,
): ConsoleUsageSourceId {
  if (!session) {
    if (ledgerMeta?.kind === "lightweight") {
      return ledgerMeta.usageSource === "memory" ? "memory" : "botgroup";
    }
    return "archived";
  }
  if (session.internalOrigin === "botgroup") {
    return "botgroup";
  }
  if (
    session.internalOrigin === "taskbot"
    || session.internalOrigin === "heartbeat"
    || session.internalOrigin === "schedule"
    || session.scheduleId
    || session.scheduleRunId
  ) {
    return "taskbot";
  }
  const title = (session.title ?? "").trim();
  if (title.startsWith("[群协作]") || title.startsWith("[群聊]") || /^\[#W\d+\]/i.test(title)) {
    return "botgroup";
  }
  if (
    title.startsWith("[小助手")
    || title.startsWith(TASKBOT_SESSION_TITLE_PREFIX)
    || title.startsWith("[巡检]")
    || title.startsWith("[主动巡检]")
    || title.startsWith("[动作集生成]")
    || /^\[[^\]]+\]\s*(?:分析|执行|任务)\s*·/.test(title)
    || /^\[[^\]]*小助手\]/.test(title)
  ) {
    return "taskbot";
  }
  // 兜底识别带系统内部标记或历史隐藏前缀的内部托管会话，避免误伤用户手动归档的普通会话。
  if (isInternalManagedSession(session)) {
    return "taskbot";
  }
  return "session";
}

interface ResolvedAnalyticsOrigin {
  sessionId?: string;
  sourceId: ConsoleUsageSourceId;
  providerId: string;
  providerDisplay: string;
  providerSublabel: string;
  modelId?: string;
  modelName: string | undefined;
  label: string;
  sublabel: string;
  workspaceId: string;
  workspaceLabel: string;
  workspaceSublabel: string;
  isArchivedOnly: boolean;
  isLightweight: boolean;
}

type AnalyticsOriginResolver = (id: string) => ResolvedAnalyticsOrigin;

/** 统一解析普通会话、非会话轻量调用与已删除历史会话的归属维度。 */
function resolveAnalyticsOrigin(
  sessionId: string,
  session: RemoteSession | undefined,
  ledgerMeta: UsageLedgerSessionMeta | undefined,
  providerById: ReadonlyMap<string, UsageProviderCatalogEntry>,
): ResolvedAnalyticsOrigin {
  const isLightweight = isLightweightLedgerSession(sessionId, ledgerMeta);
  const providerConfigId = (session ? session.providerConfigId : ledgerMeta?.providerConfigId)?.trim();
  const providerType = (session ? session.provider || session.modelProvider : ledgerMeta?.provider)?.trim();
  const providerSublabel = usageProviderTypeLabel((providerConfigId ? providerById.get(providerConfigId)?.type : undefined) || providerType);
  const providerDisplay = resolveUsageProviderDisplay({ providerConfigId, providerType, providerById,
    storedDisplayName: session ? session.providerDisplayName : ledgerMeta?.providerDisplayName });
  if (session) {
    const sourceId = classifyUsageSource(session);
    const wsLabel = session.workspacePath ? workspaceName(session.workspacePath) : SOURCE_LABELS[sourceId];
    return {
      sourceId,
      providerId: providerConfigId || providerType || "unknown",
      providerDisplay,
      providerSublabel,
      modelId: session.modelOverride?.trim(),
      modelName: session.modelLabel?.trim() || session.modelOverride?.trim() || UNRECORDED_USAGE_MODEL,
      label: displayTitle(session, sourceId),
      sublabel: sourceId === "session" ? wsLabel : `${SOURCE_LABELS[sourceId]} · ${wsLabel}`,
      workspaceId: session.workspacePath || "__no_workspace__",
      workspaceLabel: session.workspacePath ? workspaceName(session.workspacePath) : "无工作区",
      workspaceSublabel: session.workspacePath || SOURCE_LABELS[sourceId],
      isArchivedOnly: false,
      isLightweight,
    };
  }
  if (ledgerMeta?.kind === "lightweight") {
    const sourceId = classifyUsageSource(undefined, ledgerMeta);
    const modelName = ledgerMeta.model?.trim() || UNRECORDED_USAGE_MODEL;
    return {
      sourceId,
      providerId: providerConfigId || providerType || "lightweight",
      providerDisplay,
      providerSublabel,
      modelName,
      label: ledgerMeta.title?.trim() || modelName,
      sublabel: SOURCE_LABELS[sourceId],
      workspaceId: "__system_lightweight__",
      workspaceLabel: "调度与记忆",
      workspaceSublabel: SOURCE_LABELS[sourceId],
      isArchivedOnly: false,
      isLightweight: true,
    };
  }
  return {
    sourceId: "archived",
    providerId: "archived",
    providerDisplay: SOURCE_LABELS.archived,
    providerSublabel: "archived",
    modelName: undefined,
    label: `${SOURCE_LABELS.archived} (${sessionId.slice(0, 8)})`,
    sublabel: SOURCE_LABELS.archived,
    workspaceId: "__archived__",
    workspaceLabel: SOURCE_LABELS.archived,
    workspaceSublabel: SOURCE_LABELS.archived,
    isArchivedOnly: true,
    isLightweight,
  };
}

function buildProviderBreakdownFromPeriod(
  perSession: Map<string, DetailedTokenTotals>,
  resolveOrigin: AnalyticsOriginResolver,
): ConsoleProviderBreakdownRow[] {
  const rows = new Map<string, ConsoleProviderBreakdownRow & { sessionIds: Set<string> }>();

  for (const [sessionId, stats] of perSession) {
    const origin = resolveOrigin(sessionId);
    let row = rows.get(origin.providerId);
    if (!row) {
      row = {
        id: origin.providerId,
        label: origin.providerDisplay,
        sessionCount: 0,
        rawTokens: 0,
        effectiveTokens: 0,
        sharePercent: 0,
        sessionIds: new Set(),
      };
      rows.set(origin.providerId, row);
    }
    if (isWeakUsageProviderLabel(row.label, row.id) && !isWeakUsageProviderLabel(origin.providerDisplay, row.id)) {
      row.label = origin.providerDisplay;
    }
    row.rawTokens = addTokenCount(row.rawTokens, stats.rawTokens);
    row.effectiveTokens = addTokenCount(row.effectiveTokens, stats.effectiveTokens);
    row.sessionIds.add(origin.sessionId ?? sessionId);
  }

  // 用户看到的 Provider 构成统一按原始 Token 计算；有效 Token 仅保留给兼容和内部效率分析。
  const totalRawTokens = [...rows.values()].reduce(
    (total, row) => addTokenCount(total, row.rawTokens),
    0,
  );
  return [...rows.values()]
    .map(({ sessionIds, ...row }) => ({
      ...row,
      sessionCount: sessionIds.size,
      sharePercent: percent(row.rawTokens, totalRawTokens),
    }))
    .sort((left, right) => (
      right.rawTokens - left.rawTokens
      || right.effectiveTokens - left.effectiveTokens
      || left.label.localeCompare(right.label)
    ));
}

type SourceBreakdownAccumulator = ConsoleUsageSourceBreakdownRow & {
  sessionIds: Set<string>;
  _inputTokens: number;
  _cachedInputTokens: number;
};

function buildSourceBreakdownFromPeriod(
  perSession: Map<string, DetailedTokenTotals>,
  sessionById: Map<string, RemoteSession>,
  ledgerSessions: Record<string, UsageLedgerSession>,
  local?: Map<string, LocalOrigin>,
): ConsoleUsageSourceBreakdownRow[] {
  const rows = new Map<ConsoleUsageSourceId, SourceBreakdownAccumulator>();
  for (const [sessionId, stats] of perSession) {
    const origin = local?.get(sessionId);
    const sourceId = origin ? "local" : classifyUsageSource(
      sessionById.get(sessionId),
      ledgerSessions[sessionId]?.meta,
    );
    let row = rows.get(sourceId);
    if (!row) {
      row = {
        id: sourceId,
        label: SOURCE_LABELS[sourceId],
        sessionCount: 0,
        rawTokens: 0,
        effectiveTokens: 0,
        sharePercent: 0,
        sessionIds: new Set(),
        _inputTokens: 0,
        _cachedInputTokens: 0,
      };
      rows.set(sourceId, row);
    }
    row.rawTokens = addTokenCount(row.rawTokens, stats.rawTokens);
    row.effectiveTokens = addTokenCount(row.effectiveTokens, stats.effectiveTokens);
    // 无状态 HTTP 轻量调用基本无法命中前缀缓存，保留用量占比但剔除出缓存命中率分母/分子。
    if (!isLightweightLedgerSession(sessionId, ledgerSessions[sessionId]?.meta)) {
      row._inputTokens = addTokenCount(row._inputTokens, stats.inputTokens);
      row._cachedInputTokens = addTokenCount(
        row._cachedInputTokens,
        Math.min(stats.inputTokens, stats.cachedInputTokens),
      );
    }
    row.sessionIds.add(origin?.session ?? sessionId);
  }
  return finalizeSourceBreakdown(rows);
}

function buildSourceBreakdownFromRows(rows: SessionUsageRow[]): ConsoleUsageSourceBreakdownRow[] {
  const map = new Map<ConsoleUsageSourceId, SourceBreakdownAccumulator>();
  for (const item of rows) {
    if (item.rawTokens <= 0 && item.effectiveTokens <= 0) {
      continue;
    }
    const sourceId = classifyUsageSource(item.session);
    let row = map.get(sourceId);
    if (!row) {
      row = {
        id: sourceId,
        label: SOURCE_LABELS[sourceId],
        sessionCount: 0,
        rawTokens: 0,
        effectiveTokens: 0,
        sharePercent: 0,
        sessionIds: new Set(),
        _inputTokens: 0,
        _cachedInputTokens: 0,
      };
      map.set(sourceId, row);
    }
    row.rawTokens = addTokenCount(row.rawTokens, item.rawTokens);
    row.effectiveTokens = addTokenCount(row.effectiveTokens, item.effectiveTokens);
    if (!isLightweightLedgerSession(item.session.id, item.ledger?.meta)) {
      const inp = tokenCount(item.token?.totalInputTokens);
      const cached = Math.min(inp, tokenCount(item.token?.totalCachedInputTokens));
      row._inputTokens = addTokenCount(row._inputTokens, inp);
      row._cachedInputTokens = addTokenCount(row._cachedInputTokens, cached);
    }
    row.sessionIds.add(item.session.id);
  }
  return finalizeSourceBreakdown(map);
}

function finalizeSourceBreakdown(
  rows: Map<ConsoleUsageSourceId, SourceBreakdownAccumulator>,
): ConsoleUsageSourceBreakdownRow[] {
  const totalRawTokens = [...rows.values()].reduce(
    (total, row) => addTokenCount(total, row.rawTokens),
    0,
  );
  return [...rows.values()]
    .map(({ sessionIds, _inputTokens, _cachedInputTokens, ...row }) => ({
      ...row,
      sessionCount: sessionIds.size,
      sharePercent: percent(row.rawTokens, totalRawTokens),
      ...(_inputTokens > 0
        ? {
            inputTokens: _inputTokens,
            cachedInputTokens: _cachedInputTokens,
            cacheHitRate: percent(_cachedInputTokens, _inputTokens),
          }
        : {}),
    }))
    .sort((left, right) => (
      right.rawTokens - left.rawTokens
      || right.effectiveTokens - left.effectiveTokens
      || left.id.localeCompare(right.id)
    ));
}

function buildCacheAttributionFromSourceRows(
  sourceBreakdown: readonly ConsoleUsageSourceBreakdownRow[],
): ConsoleCacheAttribution | undefined {
  if (sourceBreakdown.length === 0) return undefined;
  const totalRaw = sourceBreakdown.reduce(
    (total, row) => addTokenCount(total, row.rawTokens),
    0,
  );
  const aggregate = (filter: (id: ConsoleUsageSourceId) => boolean): ConsoleCacheAttributionBucket => {
    let sessionCount = 0;
    let rawTokens = 0;
    let effectiveTokens = 0;
    let inputTokens = 0;
    let cachedInputTokens = 0;
    for (const row of sourceBreakdown) {
      if (!filter(row.id)) continue;
      sessionCount += row.sessionCount;
      rawTokens = addTokenCount(rawTokens, row.rawTokens);
      effectiveTokens = addTokenCount(effectiveTokens, row.effectiveTokens);
      if ((row.inputTokens ?? 0) > 0) {
        inputTokens = addTokenCount(inputTokens, row.inputTokens);
        cachedInputTokens = addTokenCount(
          cachedInputTokens,
          Math.min(row.inputTokens ?? 0, row.cachedInputTokens ?? 0),
        );
      }
    }
    return {
      sessionCount,
      rawTokens,
      effectiveTokens,
      inputTokens,
      cachedInputTokens,
      ...(inputTokens > 0 ? { cacheHitRate: percent(cachedInputTokens, inputTokens) } : {}),
      sharePercent: percent(rawTokens, totalRaw),
    };
  };

  // 群协作（botgroup）属于多轮交互主工作流，与普通会话共同计入主缓存命中率；系统任务仅保留智能体/定时/记忆。
  const mainSessions = aggregate((id) => id === "session" || id === "botgroup" || id === "local");
  const systemTasks = aggregate((id) => id === "taskbot" || id === "memory");
  const archived = aggregate((id) => id === "archived");
  return {
    mainSessions,
    systemTasks,
    ...(archived.rawTokens > 0 || archived.effectiveTokens > 0 || archived.sessionCount > 0
      ? { archived }
      : {}),
  };
}

function emptyDailyActivity(
  now: Date,
  dayCount = 366,
): ConsoleDailyActivityPoint[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const points: ConsoleDailyActivityPoint[] = [];
  for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
    const date = new Date(today);
    date.setDate(date.getDate() - offset);
    points.push({
      date: localDayKey(date),
      rawTokens: 0,
      effectiveTokens: 0,
      sessionCount: 0,
    });
  }
  return points;
}

function aggregateHourlyBucketsByDay(
  buckets: Record<string, number>,
  pointMap: Map<string, ConsoleDailyActivityPoint>,
  field: "rawTokens" | "effectiveTokens",
  now: Date,
): void {
  for (const [hour, tokens] of Object.entries(buckets)) {
    const time = Date.parse(hour);
    if (!Number.isFinite(time) || time > now.getTime()) continue;
    const point = pointMap.get(localDayKey(new Date(time)));
    if (point) {
      point[field] = addTokenCount(point[field], tokens);
    }
  }
}

export function localDayKey(date: Date): string {
  return [
    date.getFullYear(),
    `${date.getMonth() + 1}`.padStart(2, "0"),
    `${date.getDate()}`.padStart(2, "0"),
  ].join("-");
}

function effectiveBreakdownTokens(
  breakdown: {
    totalTokens?: number;
    inputTokens?: number;
    cachedInputTokens?: number;
    outputTokens?: number;
  },
): number {
  const inputTokens = tokenCount(breakdown.inputTokens);
  const outputTokens = tokenCount(breakdown.outputTokens);
  if (inputTokens === 0 && outputTokens === 0) {
    return tokenCount(breakdown.totalTokens);
  }
  return addTokenCount(
    Math.max(0, inputTokens - tokenCount(breakdown.cachedInputTokens)),
    outputTokens,
  );
}

function tokenCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(value)))
    : 0;
}

function addTokenCount(left: number, right: unknown): number {
  return Math.min(Number.MAX_SAFE_INTEGER, tokenCount(left) + tokenCount(right));
}

export function buildSessionUsageRow(
  session: RemoteSession,
  ledger: UsageLedgerSession | undefined,
  token: SessionTokenUsageSnapshot | undefined,
): SessionUsageRow {
  const rawTokens = Math.max(
    0,
    Math.trunc(token?.totalTokens ?? ledger?.rawTotalTokens ?? ledger?.totalTokens ?? 0),
  );
  const effectiveTokens = Math.max(
    0,
    Math.trunc(ledger?.totalTokens ?? effectiveTokensFromSnapshot(token) ?? rawTokens),
  );

  return {
    session,
    ledger,
    token,
    rawTokens,
    effectiveTokens,
    lastRawTokens: Math.max(
      0,
      Math.trunc(token?.lastTokens ?? ledger?.rawLastTokens ?? ledger?.lastTokens ?? 0),
    ),
    lastEffectiveTokens: Math.max(
      0,
      Math.trunc(
        ledger?.lastTokens
          ?? effectiveLastTokensFromSnapshot(token)
          ?? token?.lastTokens
          ?? 0,
      ),
    ),
  };
}

interface Recent24hCacheStats {
  recent24hInputTokens: number;
  recent24hCachedInputTokens: number;
  recent24hCacheHitRate: number;
}

/**
 * 提取按小时缓存分桶（剔除无状态 HTTP 轻量调用）：
 * - 对 `detailedHourlyBuckets` 已存在的小时，优先按非轻量条目重算，立即清洗历史 `hourlyCacheBuckets` 污染；
 * - 对仅存在于 `hourlyCacheBuckets` 的小时（如无明细的旧/精简快照），直接沿用持久化缓存桶；
 * - 若均无有效非轻量缓存分桶，返回空 Map，不伪造 0%。
 */
function resolveHourlyCacheBuckets(
  snapshot: UsageLedgerSnapshot,
): Map<string, UsageLedgerCacheBucket> {
  const result = new Map<string, UsageLedgerCacheBucket>();
  const ledgerSessions = snapshot.sessions ?? {};
  const detailedHours = new Set<string>();
  for (const [hour, sessionBreakdowns] of Object.entries(snapshot.detailedHourlyBuckets ?? {})) {
    detailedHours.add(hour);
    let inputTokens = 0;
    let cachedInputTokens = 0;
    for (const [sessionId, breakdown] of Object.entries(sessionBreakdowns)) {
      if (isLightweightLedgerSession(sessionId, ledgerSessions[sessionId]?.meta)) {
        continue;
      }
      const inp = tokenCount(breakdown?.inputTokens);
      if (inp <= 0) continue;
      const cached = Math.min(inp, tokenCount(breakdown?.cachedInputTokens));
      inputTokens = addTokenCount(inputTokens, inp);
      cachedInputTokens = addTokenCount(cachedInputTokens, cached);
    }
    if (inputTokens > 0) {
      result.set(hour, { inputTokens, cachedInputTokens });
    }
  }
  for (const [hour, bucket] of Object.entries(snapshot.hourlyCacheBuckets ?? {})) {
    if (detailedHours.has(hour)) continue;
    const inputTokens = tokenCount(bucket?.inputTokens);
    if (inputTokens <= 0) continue;
    const cachedInputTokens = Math.min(inputTokens, tokenCount(bucket?.cachedInputTokens));
    result.set(hour, { inputTokens, cachedInputTokens });
  }
  return result;
}

function computeRecent24hCacheStats(
  hourlyCacheBuckets: Map<string, UsageLedgerCacheBucket>,
  now: Date,
): Recent24hCacheStats | undefined {
  if (hourlyCacheBuckets.size === 0) return undefined;
  const nowMs = now.getTime();
  const startMs = nowMs - 24 * 60 * 60 * 1000;
  let inputTokens = 0;
  let cachedInputTokens = 0;
  for (const [hour, bucket] of hourlyCacheBuckets) {
    const time = Date.parse(hour);
    if (!Number.isFinite(time) || time < startMs || time > nowMs) continue;
    if (bucket.inputTokens <= 0) continue;
    inputTokens = addTokenCount(inputTokens, bucket.inputTokens);
    cachedInputTokens = addTokenCount(cachedInputTokens, bucket.cachedInputTokens);
  }
  if (inputTokens <= 0) return undefined;
  return {
    recent24hInputTokens: inputTokens,
    recent24hCachedInputTokens: cachedInputTokens,
    recent24hCacheHitRate: percent(cachedInputTokens, inputTokens),
  };
}

function buildPeriodTokenBreakdown(
  periodAgg: PeriodDetailedAggregation,
  allRowById: Map<string, SessionUsageRow>,
  ledgerSessions: Record<string, UsageLedgerSession>,
  recent24hCache?: Recent24hCacheStats,
): ConsoleTokenBreakdown {
  let lastRawTokens = 0;
  let lastEffectiveTokens = 0;
  let cacheEligibleInputTokens = 0;
  let cacheEligibleCachedInputTokens = 0;
  for (const [sessionId, stats] of periodAgg.perSession) {
    if (!isLightweightLedgerSession(sessionId, ledgerSessions[sessionId]?.meta)) {
      cacheEligibleInputTokens = addTokenCount(cacheEligibleInputTokens, stats.inputTokens);
      cacheEligibleCachedInputTokens = addTokenCount(
        cacheEligibleCachedInputTokens,
        Math.min(stats.inputTokens, stats.cachedInputTokens),
      );
    }
    const row = allRowById.get(sessionId);
    if (row) {
      lastRawTokens = addTokenCount(lastRawTokens, row.lastRawTokens);
      lastEffectiveTokens = addTokenCount(lastEffectiveTokens, row.lastEffectiveTokens);
    } else {
      const ledger = ledgerSessions[sessionId];
      if (ledger) {
        lastRawTokens = addTokenCount(lastRawTokens, ledger.rawLastTokens ?? ledger.lastTokens ?? 0);
        lastEffectiveTokens = addTokenCount(lastEffectiveTokens, ledger.lastTokens ?? 0);
      }
    }
  }
  return {
    rawTotalTokens: periodAgg.totals.rawTokens,
    effectiveTotalTokens: periodAgg.totals.effectiveTokens,
    inputTokens: periodAgg.totals.inputTokens,
    cachedInputTokens: periodAgg.totals.cachedInputTokens,
    outputTokens: periodAgg.totals.outputTokens,
    reasoningOutputTokens: periodAgg.totals.reasoningOutputTokens,
    lastRawTokens,
    lastEffectiveTokens,
    cacheHitRate: percent(cacheEligibleCachedInputTokens, cacheEligibleInputTokens),
    ...(recent24hCache ?? {}),
  };
}

function buildTokenBreakdown(
  rows: SessionUsageRow[],
  recent24hCache?: Recent24hCacheStats,
): ConsoleTokenBreakdown {
  const rawTotalTokens = sum(rows, (row) => row.rawTokens);
  const effectiveTotalTokens = sum(rows, (row) => row.effectiveTokens);
  const inputTokens = sum(rows, (row) => row.token?.totalInputTokens ?? 0);
  const cachedInputTokens = sum(
    rows,
    (row) => row.token?.totalCachedInputTokens ?? 0,
  );
  const cacheEligibleRows = rows.filter(
    (row) => !isLightweightLedgerSession(row.session.id, row.ledger?.meta),
  );
  const cacheEligibleInputTokens = sum(
    cacheEligibleRows,
    (row) => row.token?.totalInputTokens ?? 0,
  );
  const cacheEligibleCachedInputTokens = sum(
    cacheEligibleRows,
    (row) => Math.min(row.token?.totalInputTokens ?? 0, row.token?.totalCachedInputTokens ?? 0),
  );

  return {
    rawTotalTokens,
    effectiveTotalTokens,
    inputTokens,
    cachedInputTokens,
    outputTokens: sum(rows, (row) => row.token?.totalOutputTokens ?? 0),
    reasoningOutputTokens: sum(
      rows,
      (row) => row.token?.totalReasoningOutputTokens ?? 0,
    ),
    lastRawTokens: sum(rows, (row) => row.lastRawTokens),
    lastEffectiveTokens: sum(rows, (row) => row.lastEffectiveTokens),
    cacheHitRate: percent(cacheEligibleCachedInputTokens, cacheEligibleInputTokens),
    ...(recent24hCache ?? {}),
  };
}

function buildTrend(
  snapshot: UsageLedgerSnapshot,
  period: ConsoleUsagePeriod,
  now: Date,
  hourlyCacheBuckets: Map<string, UsageLedgerCacheBucket>,
): ConsoleUsageTrendPoint[] {
  const rawBuckets = bucketEntries(snapshot.rawHourlyBuckets ?? snapshot.hourlyBuckets ?? {});
  const effectiveBuckets = bucketEntries(snapshot.hourlyBuckets ?? {});
  const range = usagePeriodRange(period, now);
  const points = emptyTrendPoints(rawBuckets, period, range);
  const pointMap = new Map(points.map((point) => [point.key, point]));


  for (const bucket of rawBuckets) {
    if (!inUsagePeriodRange(bucket.time, range)) {
      continue;
    }
    const key = trendKey(bucket.time, period);
    const point = pointMap.get(key);
    if (point) {
      point.rawTokens += bucket.tokens;
    }
  }

  for (const bucket of effectiveBuckets) {
    if (!inUsagePeriodRange(bucket.time, range)) {
      continue;
    }
    const key = trendKey(bucket.time, period);
    const point = pointMap.get(key);
    if (point) {
      point.effectiveTokens += bucket.tokens;
    }
  }

  const trendCacheMap = new Map<string, { inputTokens: number; cachedInputTokens: number }>();
  for (const [hour, bucket] of hourlyCacheBuckets) {
    const time = Date.parse(hour);
    if (!inUsagePeriodRange(time, range)) {
      continue;
    }
    if (bucket.inputTokens <= 0) continue;
    const key = trendKey(time, period);
    const prev = trendCacheMap.get(key) ?? { inputTokens: 0, cachedInputTokens: 0 };
    trendCacheMap.set(key, {
      inputTokens: addTokenCount(prev.inputTokens, bucket.inputTokens),
      cachedInputTokens: addTokenCount(prev.cachedInputTokens, bucket.cachedInputTokens),
    });
  }

  return [...pointMap.values()].map((point) => {
    const cacheAgg = trendCacheMap.get(point.key);
    if (!cacheAgg || cacheAgg.inputTokens <= 0) {
      return point;
    }
    return {
      ...point,
      inputTokens: cacheAgg.inputTokens,
      cachedInputTokens: cacheAgg.cachedInputTokens,
      cacheHitRate: percent(cacheAgg.cachedInputTokens, cacheAgg.inputTokens),
    };
  });
}

function emptyTrendPoints(
  rawBuckets: Array<{ time: number; tokens: number }>,
  period: ConsoleUsagePeriod,
  range: UsagePeriodRange,
): ConsoleUsageTrendPoint[] {
  const points: ConsoleUsageTrendPoint[] = [];
  if (period === "today" || period === "yesterday") {
    // 按实际经过的小时推进，夏令时切换日可有 23 或 25 个点。
    for (let time = range.startMs; inUsagePeriodRange(time, range); time += 3_600_000) {
      const date = new Date(time);
      points.push({
        key: trendKey(date.getTime(), period),
        label: `${date.getHours()}:00`,
        rawTokens: 0,
        effectiveTokens: 0,
      });
    }
    return points;
  }

  const start = period === "all" ? rawBuckets[0]?.time : range.startMs;
  if (start === undefined) return points;
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);
  while (cursor.getTime() <= range.endMs) {
    points.push(dayTrendPoint(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return points;
}

function dayTrendPoint(date: Date): ConsoleUsageTrendPoint {
  return {
    key: trendKey(date.getTime(), "7d"),
    label: `${date.getMonth() + 1}/${date.getDate()}`,
    rawTokens: 0,
    effectiveTokens: 0,
  };
}

function trendKey(time: number, period: ConsoleUsagePeriod): string {
  const date = new Date(time);
  if (period === "today" || period === "yesterday") {
    // 保留回拨后第二个同名小时的时区偏移。
    date.setTime(time - date.getMinutes() * 60_000 - date.getSeconds() * 1000 - date.getMilliseconds());
    return date.toISOString();
  }
  date.setHours(0, 0, 0, 0);
  return [
    date.getFullYear(),
    `${date.getMonth() + 1}`.padStart(2, "0"),
    `${date.getDate()}`.padStart(2, "0"),
  ].join("-");
}

function bucketEntries(buckets: Record<string, number>): Array<{ time: number; tokens: number }> {
  return Object.entries(buckets)
    .map(([hour, tokens]) => ({
      time: Date.parse(hour),
      tokens: Math.max(0, Math.trunc(tokens || 0)),
    }))
    .filter((entry) => Number.isFinite(entry.time))
    .sort((left, right) => left.time - right.time);
}

type RankingAccumulator = ConsoleUsageRankingRow & {
  _inputTokens?: number;
  _cachedInputTokens?: number;
};

export function computeRankingCacheHitRate(
  inputTokens?: number,
  cachedInputTokens?: number,
): number | undefined {
  const inp = tokenCount(inputTokens);
  if (inp <= 0) return undefined;
  return percent(Math.min(inp, tokenCount(cachedInputTokens)), inp);
}

function finalizeRankingRows(rows: RankingAccumulator[], limit = 10): ConsoleUsageRankingRow[] {
  return sortRankings(rows, limit).map(({ _inputTokens, _cachedInputTokens, ...row }) => {
    const cacheHitRate = row.cacheHitRate ?? computeRankingCacheHitRate(_inputTokens, _cachedInputTokens);
    return {
      ...row,
      ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
    };
  });
}

function buildRankingsFromPeriod(
  perSession: Map<string, DetailedTokenTotals>,
  resolveOrigin: AnalyticsOriginResolver,
): ConsoleUsageRankings {
  const sessions = new Map<string, RankingAccumulator>();
  const workspaces = new Map<string, RankingAccumulator>();
  const providers = new Map<string, RankingAccumulator>();
  const models = new Map<string, RankingAccumulator>();

  for (const [sessionId, stats] of perSession) {
    const origin = resolveOrigin(sessionId);
    const cacheInputTokens = origin.isLightweight ? 0 : stats.inputTokens;
    const cacheCachedInputTokens = origin.isLightweight ? 0 : stats.cachedInputTokens;
    const amount = {
      rawTokens: stats.rawTokens,
      effectiveTokens: stats.effectiveTokens,
      inputTokens: cacheInputTokens,
      cachedInputTokens: cacheCachedInputTokens,
    };
    // 模型分别计价，同一原生会话在会话、工作区和供应商榜只计一次。
    const id = origin.sessionId ?? sessionId;
    const sessionAmount = { ...amount, repeatedSession: sessions.has(id) };
    addRanking(sessions, id, origin.label, origin.sublabel, sessionAmount);
    if (origin.isArchivedOnly) {
      addRanking(providers, origin.providerId, origin.providerDisplay, origin.providerSublabel, sessionAmount);
      continue;
    }

    addRanking(
      workspaces,
      origin.workspaceId,
      origin.workspaceLabel,
      origin.workspaceSublabel,
      sessionAmount,
    );
    addRanking(providers, origin.providerId, origin.providerDisplay, origin.providerSublabel, sessionAmount);
    const model = origin.modelName ?? UNRECORDED_USAGE_MODEL;
    addRanking(models, origin.modelId || model, model, origin.providerDisplay, amount);
  }

  return {
    sessions: finalizeRankingRows([...sessions.values()]),
    workspaces: finalizeRankingRows([...workspaces.values()]),
    providers: finalizeRankingRows([...providers.values()]),
    models: finalizeRankingRows([...models.values()]),
  };
}

function buildRankings(rows: SessionUsageRow[], resolveOrigin: AnalyticsOriginResolver): ConsoleUsageRankings {
  const sessions = rows.map((row): RankingAccumulator => {
    const sourceId = classifyUsageSource(row.session);
    const wsLabel = row.session.workspacePath ? workspaceName(row.session.workspacePath) : SOURCE_LABELS[sourceId];
    const isLightweight = isLightweightLedgerSession(row.session.id, row.ledger?.meta);
    const cacheHitRate = isLightweight
      ? undefined
      : computeRankingCacheHitRate(
          row.token?.totalInputTokens,
          row.token?.totalCachedInputTokens,
        );
    return {
      id: row.session.id,
      label: displayTitle(row.session, sourceId),
      sublabel: sourceId === "session" ? wsLabel : `${SOURCE_LABELS[sourceId]} · ${wsLabel}`,
      count: 1,
      rawTokens: row.rawTokens,
      effectiveTokens: row.effectiveTokens,
      ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
    };
  });
  const workspaces = new Map<string, RankingAccumulator>();
  const providers = new Map<string, RankingAccumulator>();
  const models = new Map<string, RankingAccumulator>();

  for (const row of rows) {
    const isLightweight = isLightweightLedgerSession(row.session.id, row.ledger?.meta);
    const amount = {
      rawTokens: row.rawTokens,
      effectiveTokens: row.effectiveTokens,
      inputTokens: isLightweight ? 0 : row.token?.totalInputTokens,
      cachedInputTokens: isLightweight ? 0 : row.token?.totalCachedInputTokens,
    };
    const workspaceId = row.session.workspacePath || "__no_workspace__";
    addRanking(
      workspaces,
      workspaceId,
      row.session.workspacePath ? workspaceName(row.session.workspacePath) : "无工作区",
      row.session.workspacePath || "无工作区",
      amount,
    );
    const origin = resolveOrigin(row.session.id);
    addRanking(providers, origin.providerId, origin.providerDisplay, origin.providerSublabel, amount);
    const model = origin.modelName ?? UNRECORDED_USAGE_MODEL;
    addRanking(models, origin.modelId || model, model, origin.providerDisplay, amount);
  }

  return {
    sessions: finalizeRankingRows(sessions),
    workspaces: finalizeRankingRows([...workspaces.values()]),
    providers: finalizeRankingRows([...providers.values()]),
    models: finalizeRankingRows([...models.values()]),
  };
}

function toUnitPricing(entry: ModelPricingEntry | undefined): ConsoleModelUnitPricing | undefined {
  if (!entry) return undefined;
  return {
    canonicalId: entry.canonicalId,
    input: entry.input,
    output: entry.output,
    ...(entry.cacheRead !== undefined ? { cacheRead: entry.cacheRead } : {}),
  };
}

interface RankingsAndCostResult {
  rankings: ConsoleUsageRankings;
  totalCostUsd: number;
  totalCacheSavedUsd: number;
  totalRawTokens: number;
  totalEffectiveTokens: number;
  matchedRawTokens: number;
  eligibleRawTokens: number;
  matchedModelNames: Set<string>;
  unmatchedModelNames: Set<string>;
}

function finalizeRankingCosts(rows: RankingAccumulator[]): ConsoleUsageRankingRow[] {
  return finalizeRankingRows(rows).map((row) => ({
    ...row,
    ...(row.estimatedCostUsd !== undefined ? { estimatedCostUsd: roundMoney(row.estimatedCostUsd) } : {}),
  }));
}

function buildRankingsAndCostFromPeriod(
  perSession: Map<string, DetailedTokenTotals>,
  resolveOrigin: AnalyticsOriginResolver,
  pricingLookup: (modelName: string | undefined) => ModelPricingEntry | undefined,
  fallbackRate: number,
): RankingsAndCostResult {
  const sessions = new Map<string, RankingAccumulator>();
  const workspaces = new Map<string, RankingAccumulator>();
  const providers = new Map<string, RankingAccumulator>();
  const models = new Map<string, RankingAccumulator>();

  let totalCostUsd = 0;
  let totalCacheSavedUsd = 0;
  let totalRawTokens = 0;
  let totalEffectiveTokens = 0;
  let matchedRawTokens = 0;
  let eligibleRawTokens = 0;
  const matchedModelNames = new Set<string>();
  const unmatchedModelNames = new Set<string>();

  for (const [sessionId, stats] of perSession) {
    const origin = resolveOrigin(sessionId);
    const knownModel = origin.modelName !== UNRECORDED_USAGE_MODEL ? origin.modelName : undefined;
    const pricing = knownModel ? pricingLookup(origin.modelId) ?? pricingLookup(knownModel) : undefined;
    const cost = calculateTokenCost(stats, pricing, fallbackRate);

    totalCostUsd += cost.costUsd;
    totalCacheSavedUsd += cost.cacheSavedUsd;
    totalRawTokens = addTokenCount(totalRawTokens, stats.rawTokens);
    totalEffectiveTokens = addTokenCount(totalEffectiveTokens, stats.effectiveTokens);
    if (knownModel) {
      eligibleRawTokens = addTokenCount(eligibleRawTokens, stats.rawTokens);
      if (cost.matched) {
        matchedRawTokens = addTokenCount(matchedRawTokens, stats.rawTokens);
        matchedModelNames.add(origin.modelId || knownModel);
      } else unmatchedModelNames.add(origin.modelId || knownModel);
    }

    const cacheInputTokens = origin.isLightweight ? 0 : stats.inputTokens;
    const cacheCachedInputTokens = origin.isLightweight ? 0 : stats.cachedInputTokens;
    const amount = {
      rawTokens: stats.rawTokens,
      effectiveTokens: stats.effectiveTokens,
      inputTokens: cacheInputTokens,
      cachedInputTokens: cacheCachedInputTokens,
      estimatedCostUsd: cost.costUsd,
    };
    // 模型分别计价，同一原生会话在会话、工作区和供应商榜只计一次。
    const id = origin.sessionId ?? sessionId;
    const sessionAmount = { ...amount, repeatedSession: sessions.has(id) };
    addRanking(sessions, id, origin.label, origin.sublabel, sessionAmount);
    if (origin.isArchivedOnly) {
      addRanking(providers, origin.providerId, origin.providerDisplay, origin.providerSublabel, sessionAmount);
      continue;
    }

    addRanking(
      workspaces,
      origin.workspaceId,
      origin.workspaceLabel,
      origin.workspaceSublabel,
      sessionAmount,
    );
    addRanking(providers, origin.providerId, origin.providerDisplay, origin.providerSublabel, sessionAmount);
    const model = origin.modelName ?? UNRECORDED_USAGE_MODEL;
    addRanking(models, origin.modelId || model, model, origin.providerDisplay, amount, toUnitPricing(pricing));
  }

  return {
    rankings: {
      sessions: finalizeRankingCosts([...sessions.values()]),
      workspaces: finalizeRankingCosts([...workspaces.values()]),
      providers: finalizeRankingCosts([...providers.values()]),
      models: finalizeRankingCosts([...models.values()]),
    },
    totalCostUsd,
    totalCacheSavedUsd,
    totalRawTokens,
    totalEffectiveTokens,
    matchedRawTokens,
    eligibleRawTokens,
    matchedModelNames,
    unmatchedModelNames,
  };
}

function buildRankingsAndCostFromRows(
  rows: SessionUsageRow[],
  resolveOrigin: AnalyticsOriginResolver,
  pricingLookup: (modelName: string | undefined) => ModelPricingEntry | undefined,
  fallbackRate: number,
): RankingsAndCostResult {
  const sessions: RankingAccumulator[] = [];
  const workspaces = new Map<string, RankingAccumulator>();
  const providers = new Map<string, RankingAccumulator>();
  const models = new Map<string, RankingAccumulator>();

  let totalCostUsd = 0;
  let totalCacheSavedUsd = 0;
  let totalRawTokens = 0;
  let totalEffectiveTokens = 0;
  let matchedRawTokens = 0;
  let eligibleRawTokens = 0;
  const matchedModelNames = new Set<string>();
  const unmatchedModelNames = new Set<string>();

  for (const row of rows) {
    const sourceId = classifyUsageSource(row.session);
    const origin = resolveOrigin(row.session.id);
    const modelName = origin.modelName ?? UNRECORDED_USAGE_MODEL;
    const knownModel = modelName !== UNRECORDED_USAGE_MODEL;
    const pricing = knownModel ? pricingLookup(origin.modelId) ?? pricingLookup(modelName) : undefined;
    const inputTokens = row.token?.totalInputTokens ?? 0;
    const cachedInputTokens = row.token?.totalCachedInputTokens ?? 0;
    const cost = calculateTokenCost(
      {
        rawTokens: row.rawTokens,
        effectiveTokens: row.effectiveTokens,
        inputTokens,
        cachedInputTokens,
        outputTokens: row.token?.totalOutputTokens ?? 0,
      },
      pricing,
      fallbackRate,
    );

    totalCostUsd += cost.costUsd;
    totalCacheSavedUsd += cost.cacheSavedUsd;
    totalRawTokens = addTokenCount(totalRawTokens, row.rawTokens);
    totalEffectiveTokens = addTokenCount(totalEffectiveTokens, row.effectiveTokens);
    if (knownModel) {
      eligibleRawTokens = addTokenCount(eligibleRawTokens, row.rawTokens);
      if (cost.matched) {
        matchedRawTokens = addTokenCount(matchedRawTokens, row.rawTokens);
        matchedModelNames.add(origin.modelId || modelName);
      } else unmatchedModelNames.add(origin.modelId || modelName);
    }

    const cacheInputTokens = origin.isLightweight ? 0 : inputTokens;
    const cacheCachedInputTokens = origin.isLightweight ? 0 : cachedInputTokens;
    const amount = {
      rawTokens: row.rawTokens,
      effectiveTokens: row.effectiveTokens,
      inputTokens: cacheInputTokens,
      cachedInputTokens: cacheCachedInputTokens,
      estimatedCostUsd: cost.costUsd,
    };
    const sessionHitRate = computeRankingCacheHitRate(cacheInputTokens, cacheCachedInputTokens);

    const wsLabel = row.session.workspacePath ? workspaceName(row.session.workspacePath) : SOURCE_LABELS[sourceId];
    sessions.push({
      id: row.session.id,
      label: displayTitle(row.session, sourceId),
      sublabel: sourceId === "session" ? wsLabel : `${SOURCE_LABELS[sourceId]} · ${wsLabel}`,
      count: 1,
      rawTokens: row.rawTokens,
      effectiveTokens: row.effectiveTokens,
      ...(sessionHitRate !== undefined ? { cacheHitRate: sessionHitRate } : {}),
      estimatedCostUsd: cost.costUsd,
    });

    const workspaceId = row.session.workspacePath || "__no_workspace__";
    addRanking(
      workspaces,
      workspaceId,
      row.session.workspacePath ? workspaceName(row.session.workspacePath) : "无工作区",
      row.session.workspacePath || "无工作区",
      amount,
    );
    addRanking(providers, origin.providerId, origin.providerDisplay, origin.providerSublabel, amount);
    addRanking(models, origin.modelId || modelName, modelName, origin.providerDisplay, amount, toUnitPricing(pricing));
  }

  return {
    rankings: {
      sessions: finalizeRankingCosts(sessions),
      workspaces: finalizeRankingCosts([...workspaces.values()]),
      providers: finalizeRankingCosts([...providers.values()]),
      models: finalizeRankingCosts([...models.values()]),
    },
    totalCostUsd,
    totalCacheSavedUsd,
    totalRawTokens,
    totalEffectiveTokens,
    matchedRawTokens,
    eligibleRawTokens,
    matchedModelNames,
    unmatchedModelNames,
  };
}

function addRanking(
  map: Map<string, RankingAccumulator>,
  id: string,
  label: string,
  sublabel: string,
  row: {
    repeatedSession?: boolean;
    rawTokens: number;
    effectiveTokens: number;
    inputTokens?: number;
    cachedInputTokens?: number;
    estimatedCostUsd?: number;
  },
  unitPricing?: ConsoleModelUnitPricing,
): void {
  const inp = tokenCount(row.inputTokens);
  const cached = Math.min(inp, tokenCount(row.cachedInputTokens));
  const existing = map.get(id);
  if (existing) {
    if (isWeakUsageProviderLabel(existing.label, id) && !isWeakUsageProviderLabel(label, id)) {
      existing.label = label;
      existing.sublabel = sublabel;
    } else if (isWeakUsageProviderLabel(existing.sublabel) && !isWeakUsageProviderLabel(sublabel)) {
      existing.sublabel = sublabel;
    }
    if (!row.repeatedSession) existing.count += 1;
    existing.rawTokens += row.rawTokens;
    existing.effectiveTokens += row.effectiveTokens;
    if (inp > 0) {
      existing._inputTokens = addTokenCount(existing._inputTokens ?? 0, inp);
      existing._cachedInputTokens = addTokenCount(existing._cachedInputTokens ?? 0, cached);
    }
    if (row.estimatedCostUsd !== undefined) {
      existing.estimatedCostUsd = (existing.estimatedCostUsd ?? 0) + row.estimatedCostUsd;
    }
    if (!existing.unitPricing && unitPricing) {
      existing.unitPricing = unitPricing;
    }
    return;
  }
  map.set(id, {
    id,
    label,
    sublabel,
    count: 1,
    rawTokens: row.rawTokens,
    effectiveTokens: row.effectiveTokens,
    ...(inp > 0 ? { _inputTokens: inp, _cachedInputTokens: cached } : {}),
    ...(row.estimatedCostUsd !== undefined ? { estimatedCostUsd: row.estimatedCostUsd } : {}),
    ...(unitPricing ? { unitPricing } : {}),
  });
}

function buildContextPressure(rows: SessionUsageRow[]): ConsoleContextPressureRow[] {
  return rows
    .map((row): ConsoleContextPressureRow | undefined => {
      const modelContextWindow = Math.max(0, Math.trunc(row.token?.modelContextWindow ?? 0));
      // 上下文压力必须反映最新一轮的当前上下文窗口占用，而非整段会话多轮累计消耗。
      const usedTokens = Math.max(
        0,
        Math.trunc(row.token?.lastEventTokens || row.token?.lastTokens || 0),
      );
      if (modelContextWindow <= 0 || usedTokens <= 0) {
        return undefined;
      }
      const usedPercent = percent(usedTokens, modelContextWindow);
      const sourceId = classifyUsageSource(row.session);
      return {
        sessionId: row.session.id,
        title: displayTitle(row.session, sourceId),
        workspacePath: row.session.workspacePath,
        modelLabel: row.session.modelLabel || row.session.modelOverride || "",
        totalTokens: usedTokens,
        modelContextWindow,
        usedPercent,
        tone: usedPercent >= 90 ? "risk" : usedPercent >= 70 ? "attention" : "ok",
      };
    })
    .filter((row): row is ConsoleContextPressureRow => Boolean(row))
    .sort((left, right) => right.usedPercent - left.usedPercent || right.totalTokens - left.totalTokens)
    .slice(0, MAX_CONTEXT_PRESSURE_ROWS);
}

function effectiveTokensFromSnapshot(
  token: SessionTokenUsageSnapshot | undefined,
): number | undefined {
  if (!token) {
    return undefined;
  }
  return Math.max(0, token.totalInputTokens - token.totalCachedInputTokens)
    + token.totalOutputTokens;
}

function effectiveLastTokensFromSnapshot(
  token: SessionTokenUsageSnapshot | undefined,
): number | undefined {
  if (!token) {
    return undefined;
  }
  return Math.max(0, token.lastInputTokens - token.lastCachedInputTokens)
    + token.lastOutputTokens;
}

function sortRankings<T extends ConsoleUsageRankingRow>(rows: T[], limit = 10): T[] {
  return rows
    .sort((left, right) => (
      right.rawTokens - left.rawTokens
      || right.effectiveTokens - left.effectiveTokens
      || right.count - left.count
      || left.label.localeCompare(right.label)
    ))
    .slice(0, limit);
}

function displayTitle(
  session: RemoteSession,
  sourceId: ConsoleUsageSourceId = classifyUsageSource(session),
): string {
  // 群协作和小助手的 title 带明确角色/任务前缀，优先保留以免被长 prompt 覆盖。
  if (sourceId === "botgroup" || sourceId === "taskbot") {
    return session.displayName?.trim()
      || session.title?.trim()
      || session.latestPrompt?.trim()
      || session.prompt
      || session.id;
  }
  return session.displayName?.trim()
    || session.latestPrompt?.trim()
    || session.title
    || session.prompt
    || session.id;
}

function workspaceName(workspacePath: string): string {
  const parts = workspacePath.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? workspacePath;
}

function sum<T>(items: T[], read: (item: T) => number): number {
  return items.reduce((total, item) => total + Math.max(0, Math.trunc(read(item) || 0)), 0);
}

function percent(value: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return Math.round((value / total) * 1000) / 10;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}
