import type { BuildConsoleUsageAnalyticsInput } from "./console-usage-analytics.js";
import { excludedSessions } from "./local-telemetry/local-history-analytics.js";
import { isLightweightLedgerSession, type UsageLedgerHourlyBreakdown } from "./usage-ledger.js";

function engine(provider?: string) {
  switch (provider) {
    case "codex":
    case "openai-compatible":
      return "codex";
    case "claude":
    case "claude-code":
      return "claude";
    case "antigravity":
      return "antigravity";
    case "pi":
    case "pi-agent":
      return "pi";
    case "deepseek":
    case "deepseek-harness":
      return "deepseek";
    default:
      return "other";
  }
}
export function tokenDate(ms: number) {
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
}
function empty(dayKey: string) {
  return {
    dayKey,
    tzOffsetMinutes: 480,
    totalTokens: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    turnCount: 0,
    activeHoursMask: 0,
    engineTokens: {} as Record<string, number>,
  };
}
export type TokenDay = ReturnType<typeof empty>;

export function tokenDays(input: BuildConsoleUsageAnalyticsInput, now: number) {
  const snapshot = input.usageLedgerSnapshot;
  const sessions = new Map(input.sessions.map((s) => [s.id, s.provider || s.modelProvider]));
  const days = [empty(tokenDate(now - 86400000)), empty(tokenDate(now))];
  const add = (hour: string, d: UsageLedgerHourlyBreakdown, provider?: string, light = false) => {
    const ms = Date.parse(hour);
    if (!Number.isFinite(ms) || ms > now || !(d.totalTokens > 0)) return;
    const key = tokenDate(ms);
    const day = days.find((v) => v.dayKey === key);
    if (!day) return;
    const kind = engine(provider);
    day.engineTokens[kind] = (day.engineTokens[kind] ?? 0) + d.totalTokens;
    day.totalTokens += d.totalTokens;
    day.outputTokens += d.outputTokens;
    day.turnCount += d.turnCount ?? 1;
    day.activeHoursMask |= 1 << ((new Date(ms).getUTCHours() + 8) % 24);
    // 与 Console 同口径：轻量调用只计总量；账本的 input 已包含缓存读取。
    if (!light) {
      const cached = Math.min(d.inputTokens, d.cachedInputTokens);
      day.cacheReadTokens += cached;
      day.inputTokens += d.inputTokens - cached;
    }
  };
  const detailed = snapshot.detailedHourlyBuckets ?? {};
  for (const [hour, rows] of Object.entries(detailed)) {
    for (const [id, d] of Object.entries(rows)) {
      const meta = snapshot.sessions[id]?.meta;
      add(hour, d, sessions.get(id) ?? meta?.provider, isLightweightLedgerSession(id, meta));
    }
  }
  for (const [hour, totalTokens] of Object.entries(snapshot.rawHourlyBuckets ?? snapshot.hourlyBuckets)) {
    if (!detailed[hour])
      add(hour, {
        totalTokens,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningOutputTokens: 0,
      });
  }
  if (input.localHistory?.length) {
    const excluded = excludedSessions(input);
    for (const b of input.localHistory) if (!excluded.has(b.session)) add(b.hour, b, b.session.split(":")[1]);
  }
  return days.filter((d) => d.totalTokens > 0);
}
