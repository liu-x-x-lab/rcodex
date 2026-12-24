import { parseStep } from "../../antigravity-transcript-tailer.js";
import { step } from "../local-cli-telemetry-types.js";

export function antigravity(line: string, id: string) {
  const u = parseStep(line);
  if (!u) return;
  return step("antigravity", id, u.timestamp, u.model, {
    inputTokens: u.inputTokens, cachedInputTokens: u.cachedInputTokens, outputTokens: u.outputTokens,
    totalTokens: u.totalTokens, reasoningTokens: 0,
  }, String(u.index));
}
