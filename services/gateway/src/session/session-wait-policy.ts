import type { CodexSessionManager } from "../codex-session-manager.js";
import type { RemoteSession } from "../session.js";
import { SessionTerminalWaitTimeoutError } from "./session-event-publisher.js";

const DEFAULT_TURN_IDLE_TIMEOUT_MS = 15 * 60 * 1_000;
const DEFAULT_APPROVAL_WAIT_TIMEOUT_MS = 30 * 60 * 1_000;
const INTERRUPT_REQUEST_TIMEOUT_MS = 5_000;
const TIMEOUT_CODE = "session_terminal_wait_timeout";

type SessionSettlementManager = Pick<CodexSessionManager, "waitForSessionTerminal" | "getSessionById" | "onSessionEvent">;
type SessionWaitManager = SessionSettlementManager & Pick<CodexSessionManager, "interruptSession">;

class SessionApprovalWaitTimeoutError extends Error {}

async function requestInterruptWithTimeout(sessions: SessionWaitManager, sessionId: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), INTERRUPT_REQUEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([sessions.interruptSession(sessionId).then(() => true), deadline]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function waitForApprovalResolution(
  sessions: SessionSettlementManager, sessionId: string, abortSignal?: AbortSignal, timeoutMs?: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer);
      unsubscribe();
      abortSignal?.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve();
    };
    const onAbort = () => finish();
    const check = () => {
      if (abortSignal?.aborted || sessions.getSessionById(sessionId)?.status !== "waiting-approval") finish();
    };
    const unsubscribe = sessions.onSessionEvent((message) => {
      if (message.type !== "approval-resolved" && message.type !== "session-status" && message.type !== "session-finished") return;
      if ((message.sessionId ?? message.payload.sessionId) === sessionId) check();
    });
    const timer = timeoutMs === undefined
      ? undefined
      : setTimeout(() => finish(new SessionApprovalWaitTimeoutError(TIMEOUT_CODE)), timeoutMs);
    timer?.unref?.();
    abortSignal?.addEventListener("abort", onAbort, { once: true });
    // 订阅后核对真实状态，避免错过已解决的审批或提前恢复尚有审批的会话。
    check();
  });
}

export async function waitForSessionUntilSettled(
  sessions: SessionSettlementManager,
  sessionId: string,
  { abortSignal }: { abortSignal?: AbortSignal } = {},
): Promise<RemoteSession> {
  while (true) {
    const session = await sessions.waitForSessionTerminal(sessionId, { abortSignal });
    if (abortSignal?.aborted || session.status !== "waiting-approval") return session;
    await waitForApprovalResolution(sessions, sessionId, abortSignal);
  }
}

export async function waitForSessionWithPolicy(
  sessions: SessionWaitManager,
  sessionId: string,
  maxWallClockMs: number,
  { abortSignal, beforeInterrupt }: { abortSignal?: AbortSignal; beforeInterrupt?: () => void } = {},
): Promise<RemoteSession> {
  const idleTimeoutMs = Math.min(DEFAULT_TURN_IDLE_TIMEOUT_MS, maxWallClockMs);
  let remainingMs = maxWallClockMs;
  try {
    while (true) {
      const startedAt = Date.now();
      const session = await sessions.waitForSessionTerminal(sessionId, {
        idleTimeoutMs, maxWallClockMs: remainingMs, abortSignal,
      });
      if (abortSignal?.aborted || session.status !== "waiting-approval") return session;
      const elapsedMs = Math.max(0, Date.now() - startedAt);
      if (elapsedMs >= remainingMs) {
        throw new SessionTerminalWaitTimeoutError("wall_clock", elapsedMs, remainingMs);
      }
      // 审批前扣除本段执行时间；审批结束后新开一段空闲计时。
      remainingMs -= elapsedMs;
      await waitForApprovalResolution(sessions, sessionId, abortSignal, DEFAULT_APPROVAL_WAIT_TIMEOUT_MS);
    }
  } catch (error) {
    if (!(error instanceof Error) || error.message !== TIMEOUT_CODE) throw error;
    beforeInterrupt?.();
    // 底层未确认中断时也按原超时原因结算，不让回合锁一直等待。
    const interruptRequestCompleted = await requestInterruptWithTimeout(sessions, sessionId);
    const timeout = error instanceof SessionTerminalWaitTimeoutError && error.kind === "wall_clock"
      ? new SessionTerminalWaitTimeoutError("wall_clock", maxWallClockMs - remainingMs + error.elapsedMs, maxWallClockMs)
      : error;
    console.warn("[session-wait] 会话等待超时", {
      sessionId, code: TIMEOUT_CODE, interruptRequestCompleted,
      ...(timeout instanceof SessionTerminalWaitTimeoutError
        ? { kind: timeout.kind, elapsedMs: timeout.elapsedMs, limitMs: timeout.limitMs }
        : { kind: timeout instanceof SessionApprovalWaitTimeoutError ? "approval" : "unknown" }),
    });
    throw timeout;
  }
}

export function formatSessionWaitTimeoutError(error: unknown): string | undefined {
  if (!(error instanceof Error) || error.message !== TIMEOUT_CODE) return undefined;
  if (error instanceof SessionApprovalWaitTimeoutError) return "等待人工审批超时，已发起中断。";
  if (!(error instanceof SessionTerminalWaitTimeoutError)) return "会话执行超时，请检查后重试。";
  const seconds = Math.ceil(error.limitMs / 1_000);
  const minutes = Math.floor(seconds / 60);
  const duration = minutes === 0 ? `${seconds} 秒`
    : `${minutes} 分钟${seconds % 60 ? ` ${seconds % 60} 秒` : ""}`;
  return error.kind === "idle"
    ? `会话连续 ${duration}无输出，已发起中断，请检查后重试。`
    : `会话执行超过最长时限（${duration}），已发起中断，建议拆分任务后重试。`;
}
