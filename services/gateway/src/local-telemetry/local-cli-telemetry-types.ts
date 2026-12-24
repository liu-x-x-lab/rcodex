import { createHash } from "node:crypto";
import { requestTimestamp } from "../llm-request-telemetry-store.js";

export type Engine = "codex" | "claude" | "antigravity";
export interface Usage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}
export interface LocalCliUsageStep extends Usage {
  engine: Engine;
  externalSessionId: string;
  stableId: string;
  timestamp: string;
  provider: string;
  model: string;
  durationMs: number;
  eventKey: string;
}
export interface Cursor {
  offset: number;
  dev: number;
  ino: number;
  skipping?: boolean;
  model?: string;
  session?: string;
  cumulative?: number;
}
export const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 16);
export const stableId = (engine: Engine, id: string) => "local:" + engine + ":" + hash(id);
export const safeModel = (v: unknown) => typeof v === "string" && /^[a-z0-9][\w.:-]{0,63}$/i.test(v) ? v : "unknown";
export const count = (v: unknown): number => v == null ? 0 : typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : NaN;

// 逐字段取值，游标和事件均不保留原始日志对象。
export function step(engine: Engine, id: unknown, time: unknown, model: unknown, usage: Usage,
  key: string, duration?: unknown): LocalCliUsageStep | undefined {
  const timestamp = requestTimestamp(time);
  if (typeof id !== "string" || !/^[\w-]{8,128}$/.test(id) || !timestamp ||
    !Object.values(usage).every(n => Number.isSafeInteger(n) && n >= 0) ||
    !usage.totalTokens || usage.cachedInputTokens > usage.inputTokens) return;
  const stable = stableId(engine, id);
  return { engine, externalSessionId: id, stableId: stable, timestamp, provider: engine,
    model: safeModel(model), durationMs: count(duration) || 0, eventKey: hash(stable + ":" + key), ...usage };
}
