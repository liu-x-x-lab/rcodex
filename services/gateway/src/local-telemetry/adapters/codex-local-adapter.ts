import { count, safeModel, step, type Cursor } from "../local-cli-telemetry-types.js";

export function codex(line: string, id: string, cursor: Cursor) {
  const { type, payload, timestamp } = JSON.parse(line);
  if (type === "session_meta" && typeof payload?.id === "string" && /^[\w-]{8,128}$/.test(payload.id)) cursor.session = payload.id;
  if (type === "turn_context") cursor.model = safeModel(payload?.model);
  if (type !== "event_msg" || payload?.type !== "token_count") return;
  const u = payload.info?.last_token_usage;
  const cumulative = count(payload.info?.total_token_usage?.total_tokens);
  // 限额事件会重复上一条 token_count，累计值不变时不再计步。
  if (!u || (cumulative && cursor.cumulative === cumulative)) return;
  const inputTokens = count(u.input_tokens), outputTokens = count(u.output_tokens);
  const result = step("codex", cursor.session ?? id, timestamp, payload.model ?? cursor.model, {
    inputTokens, outputTokens, cachedInputTokens: count(u.cached_input_tokens),
    reasoningTokens: count(u.reasoning_output_tokens), totalTokens: count(u.total_tokens ?? inputTokens + outputTokens),
  }, String(cumulative || timestamp), payload.duration_ms);
  if (result && cumulative) cursor.cumulative = cumulative;
  return result;
}
