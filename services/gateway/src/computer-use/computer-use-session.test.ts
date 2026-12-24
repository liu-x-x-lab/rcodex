import test from "node:test";
import assert from "node:assert/strict";
import { ComputerUseSession, type HumanInputRisk } from "./computer-use-session.js";
import { computerUseSessionBridge } from "./computer-use-session-bridge.js";
import { SessionStore } from "../session-store.js";
import { ApprovalStore } from "../approval-store.js";
import type { RemoteSession } from "../session.js";
import type { ComputerAction } from "./computer-action.js";
import type { ScreenFrame, UserInputFrame } from "../vm/vm-stream-protocol.js";
function setup(extra: Record<string, unknown> = {}) {
  let now = 0, seq = 0, destroyed = 0, health = true;
  const actions: ComputerAction[] = [], risks: HumanInputRisk[] = [], states: string[] = [];
  const frame = (): ScreenFrame => ({ type: "screen-frame", sessionId: "computer-one", seq: ++seq,
    format: "jpeg", width: 1280, height: 900, dataBase64: "YWJj" });
  const session = new ComputerUseSession({ sessionId: "computer-one", gatewaySessionId: "gateway-one", ownerId: "user-one", vmId: "vm-one",
    now: () => now, display: { width: 1280, height: 900 },
    runtime: { capabilities: async () => ({ available: true, backend: "qemu-kvm", maxConcurrent: 1, transport: "virtio-serial" }),
      create: async () => ({ id: "vm-one", status: "created", persistent: false }), start: async () => ({ id: "vm-one", status: "running", persistent: false }),
      pause: async () => {}, resume: async () => {}, stop: async () => {}, destroy: async () => { destroyed++; } },
    executor: { health: async () => health, execute: async a => { actions.push(a); }, screenshot: async () => frame() },
    onState: s => states.push(s.status), onHumanInput: r => risks.push(r), onCleanupFailure: () => {}, ...extra });
  const input = (leaseId: string, seq = 1): UserInputFrame => ({ type: "user-input", sessionId: "computer-one", leaseId, seq,
    event: { type: "type", text: "TOPSECRET" } });
  return { session, actions, risks, states, input, frame, setNow: (n: number) => { now = n; }, setHealth: (h: boolean) => { health = h; }, destroyed: () => destroyed };
}
test("全程状态机、互斥、隐私隔离与正常交还", async () => {
  const f = setup(); await assert.rejects(() => f.session.agentAction({ type: "screenshot" }));
  await f.session.start(); await f.session.agentAction({ type: "left_click", coordinate: [0, 0] });
  assert.equal(f.session.observeAgent().length, 1);
  await f.session.requestHumanInput("login"); assert.deepEqual(f.risks, ["login"]);
  await assert.rejects(() => f.session.agentAction({ type: "type", text: "secret" }));
  const lease = await f.session.takeover("user-one"); assert.equal(f.session.frames.snapshot().length, 0);
  assert.throws(() => f.session.observeAgent());
  await assert.rejects(() => f.session.input("user-two", f.input(lease.leaseId)));
  await f.session.input("user-one", f.input(lease.leaseId));
  await assert.rejects(() => f.session.input("user-one", f.input(lease.leaseId)));
  assert.equal(f.actions.length, 2);
  assert.equal(JSON.stringify(f.session.snapshot()).includes("TOPSECRET"), false);
  await f.session.release("user-one", lease.leaseId);
  assert.equal(f.session.snapshot().status, "agent_running"); assert.equal(f.session.observeAgent().length, 1);
  await assert.rejects(() => f.session.release("user-one", lease.leaseId));
  await f.session.finish("completed"); await f.session.finish(); assert.equal(f.destroyed(), 1);
  assert.deepEqual(f.states, ["starting", "agent_running", "waiting_user", "user_control", "handoff_back", "agent_running", "completed"]);
});
test("用户断线30秒后只回等待，不自动交给Agent", async () => {
  const f = setup(); await f.session.start(); const lease = await f.session.takeover("user-one");
  f.session.disconnect("user-one"); await assert.rejects(() => f.session.input("user-one", f.input(lease.leaseId)));
  f.setNow(29999); await f.session.tick(); assert.equal(f.session.snapshot().status, "user_control");
  f.setNow(30000); await f.session.tick(); assert.equal(f.session.snapshot().status, "waiting_user");
  assert.throws(() => f.session.reconnect("user-one", lease.leaseId)); await f.session.finish();
});
test("Relay断开、重启和交还健康失败收敛", async () => {
  const f = setup(); await f.session.start(); let lease = await f.session.takeover("user-one");
  await f.session.relayDisconnected(); assert.equal(f.session.snapshot().status, "waiting_user");
  await assert.rejects(() => f.session.input("user-one", f.input(lease.leaseId)));
  lease = await f.session.takeover("user-one"); f.setHealth(false);
  await assert.rejects(() => f.session.release("user-one", lease.leaseId));
  assert.equal(f.session.snapshot().status, "waiting_user"); await f.session.recoverAfterRestart();
  assert.equal(f.session.snapshot().status, "failed"); assert.equal(f.destroyed(), 1);
});
test("任务时长、动作配额和启动健康失败触发回收", async () => {
  const f = setup({ limits: { maxActions: 1 } }); await f.session.start();
  await f.session.agentAction({ type: "wait", milliseconds: 50 });
  await assert.rejects(() => f.session.agentAction({ type: "screenshot" })); assert.equal(f.session.snapshot().status, "expired");
  const g = setup(); await g.session.start(); g.setNow(30 * 60000); await g.session.tick(); assert.equal(g.destroyed(), 1);
  const h = setup(); h.setHealth(false); await assert.rejects(() => h.session.start()); assert.equal(h.destroyed(), 1);
});
test("停止与启动并发时不会复活任务", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = setup({ executor: { health: async () => { await gate; return true; }, execute: async () => {}, screenshot: async () => { throw new Error(); } } });
  const starting = f.session.start(); await f.session.finish(); release(); await starting;
  assert.equal(f.session.snapshot().status, "stopped"); assert.equal(f.destroyed(), 1);
});
test("慢输入出现背压即撤销租约，不累积输入缓冲", async () => {
  let release!: () => void, entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = setup({ executor: { health: async () => true, execute: async () => { entered(); await gate; }, screenshot: async () => { throw new Error(); } } });
  await f.session.start(); const lease = await f.session.takeover("user-one");
  const first = f.session.input("user-one", f.input(lease.leaseId));
  await started;
  await assert.rejects(() => f.session.input("user-one", f.input(lease.leaseId, 2)));
  assert.equal(f.session.snapshot().status, "waiting_user"); release(); await first; await f.session.finish();
});
test("动作超时进入失败并回收，错误不携带输入", async () => {
  const f = setup({ limits: { actionTimeoutMs: 10 }, executor: { health: async () => true,
    execute: async () => new Promise(() => {}), screenshot: async () => { throw new Error("TOPSECRET"); } } });
  await f.session.start();
  await assert.rejects(() => f.session.agentAction({ type: "type", text: "TOPSECRET" }), { message: "COMPUTER_USE_VM_FAILED" });
  assert.equal(f.session.snapshot().status, "failed"); assert.equal(f.destroyed(), 1);
});
test("会话快照与审批使用现有存储，重启不恢复租约，主动接管不发全局审批", async () => {
  const store = new SessionStore([{ id: "gateway-one" } as RemoteSession]); const approvals = new ApprovalStore();
  const events: unknown[] = [];
  const bridge = computerUseSessionBridge("gateway-one", "computer-one", store, approvals,
    { emitApprovalRequested: (_id, a) => { events.push(a); }, emitApprovalResolved: (_id, a) => { events.push(a); } });
  const f = setup(bridge); await f.session.start();
  // 用户主动接管直接转入 user_control，不触发 onHumanInput 与全局审批推送
  const lease = await f.session.takeover("user-one");
  assert.equal(f.risks.length, 0);
  assert.equal(approvals.listApprovalsBySession("gateway-one").length, 0);
  await f.session.input("user-one", f.input(lease.leaseId));
  await f.session.release("user-one", lease.leaseId);

  // AI 主动请求人工介入才创建 computer-use-human-input 审批，用户接管后批准
  await f.session.requestHumanInput("login");
  assert.equal(approvals.listApprovalsBySession("gateway-one")[0].requestMethod, "computer-use-human-input");
  assert.equal(approvals.listApprovalsBySession("gateway-one")[0].reason, "需要登录");
  assert.equal(approvals.listApprovalsBySession("gateway-one")[0].status, "pending");
  const nextLease = await f.session.takeover("user-one");
  assert.equal(approvals.listApprovalsBySession("gateway-one")[0].status, "approved");
  const serialized = JSON.stringify([store.listSessions(), events]); assert.ok(!serialized.includes("TOPSECRET"));
  assert.ok(!serialized.includes(lease.leaseId)); assert.ok(!serialized.includes(nextLease.leaseId));
  const restarted = new SessionStore(store.listSessions()); assert.equal(restarted.getSessionById("gateway-one")?.computerUse?.status, "failed");
  await f.session.finish();
});

test("空闲等待暂停VM，重新接管先唤醒并检查健康", async () => {
  const calls: string[] = [];
  const f = setup({ runtime: {
    start: async () => ({ id: "vm-one", status: "running", persistent: false }),
    pause: async () => { calls.push("pause"); }, resume: async () => { calls.push("resume"); },
    destroy: async () => { calls.push("destroy"); },
  } });
  await f.session.start(); await f.session.requestHumanInput("login");
  f.setNow(10 * 60000); await f.session.tick(); await f.session.tick(); assert.deepEqual(calls, ["pause"]);
  await f.session.takeover("user-one"); assert.deepEqual(calls, ["pause", "resume"]); await f.session.finish();
});
test("会话回收失败既告警又返回脱敏错误", async () => {
  let alarms = 0;
  const f = setup({ runtime: { destroy: async () => { throw new Error("secret path"); } }, onCleanupFailure: () => { alarms++; } });
  await assert.rejects(() => f.session.finish(), { code: "COMPUTER_USE_VM_FAILED" }); assert.equal(alarms, 1);
  await assert.rejects(() => f.session.finish()); assert.equal(alarms, 1);
});
test("Relay断开时有未确认动作则终止VM", async () => {
  let resolve!: () => void; const gate = new Promise<void>(r => { resolve = r; });
  const f = setup({ executor: { health: async () => true, execute: async () => gate,
    screenshot: async () => { throw new Error(); } } });
  await f.session.start(); const lease = await f.session.takeover("user-one");
  const input = f.session.input("user-one", f.input(lease.leaseId));
  const rejected = assert.rejects(input, { code: "COMPUTER_USE_VM_FAILED" });
  await f.session.relayDisconnected(); assert.equal(f.session.snapshot().status, "failed"); assert.equal(f.destroyed(), 1);
  resolve(); await rejected;
});
