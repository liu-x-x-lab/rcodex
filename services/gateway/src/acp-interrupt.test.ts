import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import os from "node:os";
import { PassThrough } from "node:stream";
import test from "node:test";
import { setImmediate as tick, setTimeout as delay } from "node:timers/promises";
import { AcpProcess, cancelPermission, terminateAcpProcess } from "./acp/acp-process.js";
import { createAcpError } from "./acp/acp-profile.js";
import { AcpRuntimeClient } from "./acp/acp-runtime-client.js";
import type { AcpSessionSlot } from "./acp/acp-session-config.js";
import { AcpSessionLifecycle } from "./acp/acp-session-lifecycle.js";
import { handleAcpSessionNotification } from "./acp/acp-turn-executor.js";
import { forceSettleAcpTurn } from "./acp/acp-turn-cancellation.js";
import { ANTIGRAVITY_ACP_PROFILE as profile } from "./acp/profiles/antigravity-profile.js";
import { ApprovalStore } from "./approval-store.js";
import type { RemoteSession } from "./session.js";
import { SessionStore } from "./session-store.js";

const input = { sessionId: "s", providerConfigId: "p", cwd: os.tmpdir(), prompt: "sample", onReady() {} };
const never = new Promise<never>(() => {});
const bounded = { timeout: 2000 };

function mockChild() {
  return Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
  }) as unknown as ChildProcess;
}

test("T-ACP-01 关闭立即拒绝无墙钟超时的请求，迟到失败及空闲关闭不产生未处理拒绝", bounded, async () => {
  const child = mockChild();
  const proc = new AcpProcess(profile, "test", input.cwd, {
    update() {}, close() {}, permission: async () => cancelPermission,
  }, () => child);
  child.emit("spawn");
  const late = Promise.withResolvers<void>();
  const error = createAcpError(profile, "cancelled");
  const pending = [proc.call(() => never, 0), proc.call(() => late.promise, 0)];
  const checked = pending.map(p => assert.rejects(p, e => e === error));
  const start = performance.now();
  proc.close(error);
  await Promise.all(checked);
  assert.ok(performance.now() - start < 50);
  late.reject(new Error("late"));
  await assert.rejects(proc.call(() => never, 0), e => e === error);
  proc.close();
  await tick();
});

test("T-ACP-02 Windows 先断流，taskkill 超时、非零和启动失败回退，128 不误杀", bounded, async () => {
  for (const code of [0, 128, 5, "timeout", "error", "throw"]) {
    const kills: string[] = [];
    const child = Object.assign(mockChild(), { pid: 123, kill(signal: string) { kills.push(signal); return true; } });
    let unref = false;
    let killed = false;
    const killer = Object.assign(new EventEmitter(), {
      unref() { unref = true; }, kill() { killed = true; },
    });
    let observed: unknown;
    terminateAcpProcess(child, "win32", (command, args, options) => {
      observed = [command, args, options.windowsHide, child.stdin!.destroyed, child.stdout!.destroyed, child.stderr!.destroyed];
      if (code === "throw") throw new Error("spawn");
      return killer as unknown as ChildProcess;
    }, 5);
    assert.deepEqual(observed, ["taskkill", ["/PID", "123", "/T", "/F"], true, true, true, true]);
    if (code === "timeout") await delay(15);
    else if (code === "error") killer.emit("error", new Error("ENOENT"));
    else if (typeof code === "number") killer.emit("exit", code);
    assert.equal(unref, code !== "throw");
    assert.equal(killed, code === "timeout");
    killer.emit("exit", 5);
    assert.deepEqual(kills, code === 0 || code === 128 ? [] : ["SIGKILL"]);
  }
});

function stalledRuntime() {
  const runtime = new AcpRuntimeClient(profile, { interruptMs: 15, hardKillGraceMs: 15, shutdownGraceMs: 20 });
  const prompt = Promise.withResolvers<{ stopReason: string }>();
  const calls: string[] = [];
  const finished: string[] = [];
  const prepared = Promise.withResolvers<void>();
  let slot!: AcpSessionSlot;
  Object.assign(runtime, {
    async prepareSlot(target: AcpSessionSlot) {
      slot = target;
      slot.providerSessionId = "native";
      slot.process = {
        alive: true,
        close() { calls.push("close"); },
        call(fn: (agent: unknown) => Promise<unknown>) {
          return fn({
            request() { calls.push("prompt"); return prompt.promise; },
            notify() { calls.push("cancel"); return never; },
          });
        },
      } as unknown as AcpProcess;
      await prepared.promise;
    },
  });
  runtime.onEvent(event => { if (event.type === "finished") finished.push(event.status); });
  return { runtime, calls, prompt, prepared, finished, get slot() { return slot; } };
}

test("未投影成输出的 session/update 仅刷新本轮静默计时", bounded, async () => {
  const env = stalledRuntime();
  env.prepared.resolve();
  let updates = 0;
  await env.runtime.startTurn({ ...input, onSessionUpdate: () => { updates++; } });
  const notify = (sessionId: string) => handleAcpSessionNotification({
    profile, isCurrentSlot: () => true, syncConfigOptions() {}, emit() {},
  }, env.slot, { sessionId, update: { sessionUpdate: "config_option_update", configOptions: [] } });
  notify("other");
  assert.equal(updates, 0);
  notify("native");
  assert.equal(updates, 1);
  const pending = env.runtime.interruptSession("s");
  notify("native");
  assert.equal(updates, 1);
  env.prompt.resolve({ stopReason: "cancelled" });
  await pending;
  await env.runtime.shutdown();
});

test("T-ACP-03 notify 与 prompt 均不返回，重入共享强断，迟到 finally 不重复结算", bounded, async () => {
  const env = stalledRuntime();
  env.prepared.resolve();
  await env.runtime.startTurn(input);
  const active = env.slot.active!;
  await Promise.all([env.runtime.interruptSession("s"), env.runtime.interruptSession("s"), active.done]);
  assert.deepEqual(env.calls.slice(0, 3), ["prompt", "cancel", "close"]);
  assert.equal(env.calls.filter(c => c === "cancel").length, 1);
  assert.equal(env.slot.active, undefined);
  assert.deepEqual(env.finished, ["cancelled"]);
  assert.equal(env.runtime.resourceInstances().length, 0);
  env.prompt.resolve({ stopReason: "end_turn" });
  await tick();
  assert.deepEqual(env.finished, ["cancelled"]);
});

test("T-ACP-03 终态监听器异常仍释放 active.done 和 slot", bounded, async () => {
  const env = stalledRuntime();
  env.prepared.resolve();
  await env.runtime.startTurn(input);
  const active = env.slot.active!;
  assert.throws(() => forceSettleAcpTurn(env.slot, active, () => { throw new Error("listener"); }), /listener/);
  await active.done;
  assert.equal(env.slot.active, undefined);
  env.prompt.resolve({ stopReason: "end_turn" });
  await env.runtime.shutdown();
});

for (const stage of ["prepare", "bind", "content"]) {
  test("T-ACP-04 建连期双中断阻止启动 " + stage, bounded, async () => {
    const env = stalledRuntime();
    const reached = Promise.withResolvers<void>();
    const binding = Promise.withResolvers<void>();
    if (stage !== "prepare") env.prepared.resolve();
    const startup = env.runtime.startTurn({
      ...input,
      async onBind() {
        if (stage === "bind") { reached.resolve(); await binding.promise; }
      },
      // 在读取附件参数时排入取消，正好落在 await buildAcpPromptContent 的返回窗口。
      get attachments() { if (stage === "content") reached.resolve(); return []; },
      onReady() { env.calls.push("ready"); },
    });
    const rejected = assert.rejects(startup, { code: "cancelled" });
    if (stage !== "prepare") await reached.promise;
    const active = env.slot.active!;
    await Promise.all([env.runtime.interruptSession("s"), env.runtime.interruptSession("s"), active.done]);
    env.prepared.resolve();
    binding.resolve();
    await rejected;
    assert.deepEqual(env.calls, ["close"]);
    assert.equal(env.slot.active, undefined);
    assert.deepEqual(env.finished, []);
  });
}

test("T-ACP-05 shutdown 对永不结束的轮次按预算退场，保留重启语义", bounded, async () => {
  const env = stalledRuntime();
  env.prepared.resolve();
  await env.runtime.startTurn(input);
  const active = env.slot.active!;
  const start = performance.now();
  await env.runtime.shutdown();
  await active.done;
  assert.ok(performance.now() - start < 500);
  assert.deepEqual(env.finished, ["failed"]);
  env.prompt.resolve({ stopReason: "end_turn" });
  await tick();
  assert.deepEqual(env.finished, ["failed"]);
});

function lifecycleFixture(status: RemoteSession["status"] = "running") {
  const at = new Date().toISOString();
  const session: RemoteSession = {
    id: "s", title: "test", prompt: "sample", workspacePath: os.tmpdir(), sessionType: "development",
    status, provider: profile.provider, providerConfigId: "p", providerSessionId: "native",
    activeTurnId: status === "starting" ? undefined : "t", createdAt: at, lastUpdatedAt: at,
    command: "test", args: [],
  };
  const sessions = new SessionStore([session]);
  const approvals = new ApprovalStore(["one", "two"].map(id => ({
    id, sessionId: "s", status: "pending", summary: "test", reason: "test", source: "event", createdAt: at,
  })));
  const runtime = new AcpRuntimeClient(profile);
  const events: string[] = [];
  let inputPending = true;
  const lifecycle = new AcpSessionLifecycle(profile, runtime, sessions, approvals, {
    started() {}, input() {}, plan() {}, approval() {},
    status(s) { events.push("status-" + s.status); },
    finished(s) { events.push("finished-" + s.status); },
    resolved(_id, _approval, decision) { events.push(decision); },
    output(out) { if (out.eventType) events.push(out.eventType); },
    hasPendingInput: () => inputPending,
    closeInputs() { inputPending = false; },
  }, [os.tmpdir()]);
  return { lifecycle, sessions, approvals, events, runtime, session, hasInput: () => inputPending };
}

test("T-ACP-06 slot 丢失仍关闭三种活跃态，审批和输入只过期一次", bounded, async () => {
  for (const status of ["starting", "running", "waiting-approval"] as const) {
    const env = lifecycleFixture(status);
    await Promise.all([env.lifecycle.interrupt("s"), env.lifecycle.interrupt("s")]);
    assert.equal(env.sessions.getSessionById("s")?.status, "cancelled");
    assert.deepEqual(env.approvals.listApprovalsBySession("s").map(a => a.status), ["rejected", "rejected"]);
    assert.equal(env.hasInput(), false);
    assert.deepEqual(env.events, ["rejected", "rejected",
      ...(status === "starting" ? [] : ["turn/completed"]), "status-cancelled", "finished-cancelled"]);
  }
});

test("T-ACP-06 迟到的中断不覆盖新轮次或下一次建连", bounded, async () => {
  for (const status of ["starting", "running"] as const) {
    const env = lifecycleFixture(status);
    const release = Promise.withResolvers<void>();
    env.runtime.interruptSession = () => release.promise;
    const pending = env.lifecycle.interrupt("s");
    env.sessions.saveSession({
      ...env.session, activeTurnId: status === "running" ? "t2" : undefined,
      lastUpdatedAt: new Date(Date.now() + 1000).toISOString(),
    });
    release.resolve();
    assert.equal((await pending)?.status, status);
    assert.deepEqual(env.events, []);
  }
});

for (const stage of ["decision", "tick", "cwd", "mcp", "bind", "failure"]) {
  test("T-ACP-06 切号重试遇取消后不复活或改写失败 " + stage, bounded, async () => {
    const env = lifecycleFixture();
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let starts = 0;
    const pause = async (point: string) => {
      if (stage === point) { reached.resolve(); await release.promise; }
    };
    Object.assign(env.lifecycle, {
      failoverHooks: { async handleTurnFailure() {
        if (stage === "tick") queueMicrotask(() => reached.resolve());
        if (stage === "decision") await pause("decision");
        return { outcome: "retry", toAccountId: "next", retryPrompt: "test" };
      } },
      async resolveSessionCwd() { await pause("cwd"); return os.tmpdir(); },
      async resolveTurnMcpServers() {
        await pause("mcp");
        await pause("failure");
        if (stage === "failure") throw new Error("late error");
      },
    });
    env.runtime.startTurn = async request => {
      starts++;
      await pause("bind");
      await request.onBind?.({ sessionId: "s", providerSessionId: "next", turnId: "t2" });
    };
    const retry = env.lifecycle["handleTurnFailover"](env.session);
    await reached.promise;
    await env.lifecycle.interrupt("s");
    release.resolve();
    await retry;
    assert.equal(starts, stage === "bind" ? 1 : 0);
    assert.equal(env.sessions.getSessionById("s")?.status, "cancelled");
    assert.equal(env.events.at(-1), "finished-cancelled");
    assert.equal(env.events.filter(e => e.startsWith("finished-")).length, 1);
  });
}
