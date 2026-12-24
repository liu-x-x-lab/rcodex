import { inUsagePeriodRange, type UsagePeriodRange } from "../console-usage-period.js";
import type { BuildConsoleUsageAnalyticsInput, ConsoleDailyActivityPoint, DetailedTokenTotals, PeriodDetailedAggregation } from "../console-usage-analytics.js";
import type { UsageLedgerCacheBucket } from "../usage-ledger.js";
import { managedIds } from "./local-cli-telemetry-collector.js";
import { hash } from "./local-cli-telemetry-types.js";

export type LocalOrigin = { session: string; engine: string; model: string };

export function excludedSessions(input: BuildConsoleUsageAnalyticsInput, detailIds?: Set<string>) {
  const excluded = new Set<string>();
  for (const key of managedIds(input.sessions)) {
    const split = key.indexOf(":");
    excluded.add("local:" + key.slice(0, split) + ":" + hash(key.slice(split + 1)));
  }
  // 删除后的会话可能只剩账本原生 ID，旧快照也可能仅保留明细桶。
  const archived = new Set(Object.keys(input.usageLedgerSnapshot.sessions ?? {}));
  if (detailIds) {
    for (const id of detailIds) archived.add(id);
  } else for (const rows of Object.values(input.usageLedgerSnapshot.detailedHourlyBuckets ?? {})) {
    for (const id of Object.keys(rows)) archived.add(id);
  }
  for (const id of Object.keys(input.usageHistorySupplement?.sessions ?? {})) archived.add(id);
  for (const id of Object.keys(input.tokenUsageSnapshot?.sessions ?? {})) archived.add(id);
  for (const id of archived) {
    if (id.startsWith("local:")) excluded.add(id);
    const suffix = hash(id);
    for (const engine of ["codex", "claude", "antigravity"]) excluded.add("local:" + engine + ":" + suffix);
  }
  return excluded;
}

export function addDetailed(agg: PeriodDetailedAggregation, id: string, delta: DetailedTokenTotals) {
  const existing = agg.perSession.get(id);
  for (const key of Object.keys(delta) as (keyof DetailedTokenTotals)[]) {
    agg.totals[key] += delta[key];
    if (existing) existing[key] += delta[key];
  }
  if (!existing) agg.perSession.set(id, delta);
  agg.hasDetailedBuckets = true;
}

// 本机数据是独立增量。先保留托管账本与历史补录的最大值，再相加，禁止写回原账本。
export function mergeLocalHistory(input: BuildConsoleUsageAnalyticsInput, agg: PeriodDetailedAggregation,
  daily: ConsoleDailyActivityPoint[], cache: Map<string, UsageLedgerCacheBucket>, range: UsagePeriodRange, now: Date,
  dayKey: (date: Date) => string) {
  const ledger = input.usageLedgerSnapshot;
  const origins = new Map<string, LocalOrigin>();
  const rawHourlyBuckets = { ...(ledger.rawHourlyBuckets ?? ledger.hourlyBuckets) };
  const hourlyBuckets = { ...ledger.hourlyBuckets };
  const byDate = new Map(daily.map(point => [point.date, { point, ids: new Set<string>() }]));
  let lifetime = 0;
  for (const bucket of eligibleLocalHistory(input, now)) {
    const { session, model, hour, inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens, totalTokens } = bucket;
    const date = new Date(hour);
    const effectiveTokens = inputTokens || outputTokens ? inputTokens - cachedInputTokens + outputTokens : totalTokens;
    lifetime += totalTokens;
    rawHourlyBuckets[hour] = (rawHourlyBuckets[hour] ?? 0) + totalTokens;
    hourlyBuckets[hour] = (hourlyBuckets[hour] ?? 0) + effectiveTokens;
    const previous = cache.get(hour);
    cache.set(hour, { inputTokens: (previous?.inputTokens ?? 0) + inputTokens,
      cachedInputTokens: (previous?.cachedInputTokens ?? 0) + cachedInputTokens });
    const day = byDate.get(dayKey(date));
    if (day) {
      day.point.rawTokens += totalTokens;
      day.point.effectiveTokens += effectiveTokens;
      if (!day.ids.has(session)) day.point.sessionCount++;
      day.ids.add(session);
    }
    if (!inUsagePeriodRange(date.getTime(), range)) continue;
    // 换模型时分开计价，来源和热力图仍按同一原生会话去重。
    const id = session + ":" + model;
    origins.set(id, { session, engine: session.split(":")[1]!, model });
    addDetailed(agg, id, { rawTokens: totalTokens, effectiveTokens, inputTokens,
      cachedInputTokens, outputTokens, reasoningOutputTokens });
  }
  return { origins, lifetime, trend: { ...ledger, rawHourlyBuckets, hourlyBuckets } };
}

// App 在遍历明细时同步收集 ID，避免为去重再次扫描账本。
export function* eligibleLocalHistory(input: BuildConsoleUsageAnalyticsInput, now: Date, detailIds?: Set<string>) {
  const excluded = excludedSessions(input, detailIds);
  const cutoff = new Date(now);
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - 89);
  for (const bucket of input.localHistory ?? []) {
    const time = Date.parse(bucket.hour);
    if (!excluded.has(bucket.session) && time >= cutoff.getTime() && time <= now.getTime()) yield bucket;
  }
}
