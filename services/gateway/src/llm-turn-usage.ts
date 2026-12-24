import type { SessionTokenUsageSnapshot } from "./session-token-usage.js";
import { parseTokenUsage, tokenBreakdown, type UsageLedgerTokenBreakdown } from "./usage-ledger.js";
import type { ServerMessage } from "./protocol.js";

export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  baseline?: UsageLedgerTokenBreakdown;
  latestTotal?: UsageLedgerTokenBreakdown;
  rolledBack?: boolean;
}

export function snapshotBaseline(s?: SessionTokenUsageSnapshot): UsageLedgerTokenBreakdown | undefined {
  if (!s || s.isDeltaMode) return undefined;
  return tokenBreakdown({ inputTokens:s.totalInputTokens, cachedInputTokens:s.totalCachedInputTokens,
    outputTokens:s.totalOutputTokens, reasoningOutputTokens:s.totalReasoningOutputTokens, totalTokens:s.totalTokens });
}

export function updateTurnUsage(state: TurnUsage, message: ServerMessage) {
  const parsed = parseTokenUsage(message);
  if (!parsed || message.type !== "session-output") return;
  const usage = message.payload.jsonPayload?.tokenUsage as Record<string,unknown>;
  const explicit = usage.turnUsage && typeof usage.turnUsage === "object";
  let block = parsed.lastBreakdown;
  if (parsed.mode === "absolute" && usage.total && typeof usage.total === "object") {
    const total = tokenBreakdown(usage.total as Record<string,unknown>);
    const prev = state.latestTotal ?? state.baseline;
    if (total.totalTokens > 0) {
      if (prev && total.totalTokens < prev.totalTokens) state.rolledBack = true;
      state.latestTotal = total;
      // 同轮应用固定基线，重复推送只覆盖。上游计数重置时仅信任 last。
      if (!explicit && !state.rolledBack) {
        const diff = (key: keyof UsageLedgerTokenBreakdown) => Math.max(0,total[key] - (state.baseline?.[key] ?? 0));
        block = { totalTokens:diff("totalTokens"), inputTokens:diff("inputTokens"), outputTokens:diff("outputTokens"),
          cachedInputTokens:diff("cachedInputTokens"), reasoningOutputTokens:diff("reasoningOutputTokens") };
      }
    }
  }
  const add = !explicit && parsed.mode === "delta";
  state.inputTokens = (add ? state.inputTokens : 0) + block.inputTokens;
  state.outputTokens = (add ? state.outputTokens : 0) + block.outputTokens;
  state.cachedInputTokens = (add ? state.cachedInputTokens : 0) + block.cachedInputTokens;
  state.reasoningTokens = (add ? state.reasoningTokens : 0) + block.reasoningOutputTokens;
  state.totalTokens = (add ? state.totalTokens : 0) + block.totalTokens;
}

// 错误对象可能携带正文、URL 等，仅提取已知类别。
export function codexFailureCode(info: unknown): string | undefined {
  const key = typeof info === "string" ? info : info && typeof info === "object" ? Object.keys(info)[0] : undefined;
  if (!key) return undefined;
  const code = key.replace(/[_ -]/g,"").toLowerCase();
  if (/ratelimit|usagelimit|quota|toomanyrequests/.test(code)) return "rate_limit";
  if (/context(length|window)|contextoverflow/.test(code)) return "context_length_exceeded";
  if (/auth|expiredtoken/.test(code)) return "auth_expired";
  if (/timeout|timedout/.test(code)) return "timeout";
  if (/overload|httpconnection|responsestream|servererror|upstream|badrequest|other/.test(code)) return "upstream_error";
  return undefined;
}
