import type { RemoteSession } from "../session.js";
import { expireAcpTurnInteractions, type AcpActiveTurnState, type AcpRuntimeEvent } from "./acp-interaction-handler.js";
import { createAcpError, type AcpAgentProfile, type AcpError } from "./acp-profile.js";
import type { AcpSessionSlot } from "./acp-session-config.js";

export function isActiveAcpSession(session: RemoteSession): boolean {
  return session.status === "starting" || session.status === "running" || session.status === "waiting-approval";
}

// 没有轮次 ID 时只认原启动快照，避免中断清掉并发重新发起的会话。
export function sameActiveAcpTurn(target?: RemoteSession, current?: RemoteSession): current is RemoteSession {
  if (!target || !current || current.id !== target.id || current.activeTurnId !== target.activeTurnId) return false;
  if (!isActiveAcpSession(current) || !isActiveAcpSession(target)) return false;
  return !!target.activeTurnId || (current.status === target.status && current.lastUpdatedAt === target.lastUpdatedAt);
}

type Emit = (event: AcpRuntimeEvent) => void;
type Finish = Omit<Extract<AcpRuntimeEvent, { type: "finished" }>, "type" | "sessionId" | "turnId" | "providerSessionId">;

export async function waitWithHardTimeout<T>(pending: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), ms); });
    return await Promise.race([pending, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// 正常返回、进程断开及超时强制结算共享同一出口。先占用终态，避免监听器重入。
export function finishAcpTurnOnce(
  slot: AcpSessionSlot, active: AcpActiveTurnState, emit: Emit, result: Finish,
): boolean {
  if (active.finishedEmitted) return false;
  active.finishedEmitted = true;
  try {
    try {
      expireAcpTurnInteractions(active);
      active.output?.finish(result.status);
    } finally {
      if (!active.steered && active.ready) emit({ ...active.ready, type: "finished", ...result });
    }
    return true;
  } finally {
    if (slot.active === active) slot.active = undefined;
    active.settle();
  }
}

export function forceSettleAcpTurn(slot: AcpSessionSlot, active: AcpActiveTurnState, emit: Emit): void {
  active.cancelled = true;
  finishAcpTurnOnce(slot, active, emit, { status: "cancelled" });
}

interface CancellationDeps {
  profile: AcpAgentProfile;
  options: { interruptMs?: number; hardKillGraceMs?: number };
  retire(slot: AcpSessionSlot, reason: AcpError): void;
  emit: Emit;
}

export function cancelAcpTurnBounded(
  deps: CancellationDeps, slot: AcpSessionSlot, active: AcpActiveTurnState,
): Promise<void> {
  active.cancelled = true;
  // 先登记共享 Promise，再触发可重入的审批事件。插话与用户中断共享同一预算。
  return active.cancellation ??= Promise.resolve().then(async () => {
    if (active.finishedEmitted) return;
    const reason = createAcpError(deps.profile, "cancelled");
    const proc = slot.process;
    const sessionId = active.ready?.providerSessionId;
    const done = active.done.then(() => true);
    try {
      expireAcpTurnInteractions(active);
      if (proc?.alive && sessionId) {
        const interruptMs = Math.min(deps.options.interruptMs ?? 3000, 3000);
        // notify 自身可能阻塞，成功发送也并不表示 prompt 已结束。
        const sent = proc.call((agent) => agent.notify("session/cancel", { sessionId }), 0)
          .then(() => done, () => false);
        if (await waitWithHardTimeout(Promise.race([done, sent]), interruptMs)) return;
        if (slot.active !== active) return;
        proc.close(reason);
        if (await waitWithHardTimeout(done, Math.min(deps.options.hardKillGraceMs ?? 1500, 1500))) return;
      }
    } finally {
      if (!active.finishedEmitted && slot.active === active) {
        try { deps.retire(slot, reason); }
        finally { forceSettleAcpTurn(slot, active, deps.emit); }
      }
    }
  });
}

export async function drainAcpTurns(
  slots: AcpSessionSlot[], restart: AcpError, emit: Emit, graceMs = 5000,
): Promise<void> {
  const pending = slots.flatMap(slot => slot.active ? [{ slot, active: slot.active }] : []);
  await waitWithHardTimeout(Promise.all(pending.map(({ active }) => active.done)), graceMs);
  for (const { slot, active } of pending) {
    if (slot.active === active) finishAcpTurnOnce(slot, active, emit, {
      status: "failed", error: restart.message, interruptionReason: "gateway_restart",
    });
  }
}
