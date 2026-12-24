import { count, step } from "../local-cli-telemetry-types.js";

export function claude(line: string, id: string) {
  const { type, message, sessionId, timestamp, durationMs, requestId } = JSON.parse(line);
  const u = message?.usage;
  if (type !== "assistant" || !u) return;
  const cachedInputTokens = count(u.cache_read_input_tokens);
  const inputTokens = count(u.input_tokens) + cachedInputTokens + count(u.cache_creation_input_tokens);
  const outputTokens = count(u.output_tokens);
  return step("claude", sessionId ?? id, timestamp, message.model, {
    inputTokens, cachedInputTokens, outputTokens, reasoningTokens: 0, totalTokens: inputTokens + outputTokens,
  }, String(message.id ?? requestId ?? timestamp), durationMs);
}
