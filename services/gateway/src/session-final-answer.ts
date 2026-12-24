import type { SessionTimelineEntry } from "./session-history.js";
import type { RemoteSession } from "./session.js";

const MAX_FAILURE_REASON_LENGTH = 300;

export interface FinalAnswerOptions {
  allowLegacyFallback?: boolean;
}

export function finalAnswerFromSessionEvents(
  entries: SessionTimelineEntry[],
  options: FinalAnswerOptions = {},
): string | undefined {
  let fallback: string | undefined;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const message = entries[index]?.message;
    if (
      message?.type !== "session-output"
      || message.payload.eventType !== "item/completed"
    ) {
      continue;
    }
    const item = message.payload.jsonPayload?.item;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const record = item as Record<string, unknown>;
    if (record.type !== "agentMessage" || typeof record.text !== "string") {
      continue;
    }
    const text = record.text.trim();
    if (!text) {
      continue;
    }
    if (record.phase === "final_answer") {
      return text;
    }
    // 明确标记为 commentary 的过程旁白绝不当作正式终答兜底，避免中断或异常收尾时把旁白误当终答。
    if (record.phase === "commentary") {
      continue;
    }
    if (options.allowLegacyFallback) {
      fallback ??= text;
    }
  }
  return fallback;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function normalizeFailureReason(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.trim().replace(/\s+/gu, " ").slice(0, MAX_FAILURE_REASON_LENGTH).trimEnd() || undefined;
}

export function failureReasonFromSessionEvents(entries: readonly SessionTimelineEntry[]): string | undefined {
  let turnError: string | undefined;
  let stderr: string | undefined;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const message = entries[index]?.message;
    if (message?.type !== "session-output") continue;
    const { eventType, chunk, jsonPayload, stream } = message.payload;
    if (eventType === "error" || eventType?.startsWith("error/")) {
      const reason = normalizeFailureReason(chunk)
        ?? normalizeFailureReason(asRecord(jsonPayload?.error)?.message)
        ?? normalizeFailureReason(jsonPayload?.message);
      if (reason) return reason;
    }
    // 低优先级候选仅保留各自最近一条，继续查找更早的结构化错误。
    if (eventType === "turn/completed" && !turnError) {
      turnError = normalizeFailureReason(asRecord(asRecord(jsonPayload?.turn)?.error)?.message);
    }
    if (stream === "stderr" && !stderr) {
      stderr = normalizeFailureReason(chunk);
    }
  }
  return turnError ?? stderr;
}

export function resolveSessionFailureReason(
  terminal: Pick<RemoteSession, "interruptionReason" | "resumeFailureReason">,
  turnEvents: readonly SessionTimelineEntry[],
): string | undefined {
  if (terminal.interruptionReason === "gateway_restart") {
    return "网关重启中断了本轮执行，请确认任务状态后重试。";
  }
  return terminal.resumeFailureReason || failureReasonFromSessionEvents(turnEvents);
}
