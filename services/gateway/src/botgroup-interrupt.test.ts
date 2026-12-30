import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { actionMcpServers, BotGroupActionToolPolicy } from "./botgroup/botgroup-action-tool-policy.js";
import { handleBotGroupRoute } from "./botgroup/botgroup-route.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import type { BotGroupLiveMemberActivity } from "./botgroup/botgroup-types.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import type { TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

const groupId = "test-group";
const bounded = { timeout: 6000 };
const never = new Promise<never>(() => {});
const warning = "动作已受理，但后台命令持续静默，疑似子进程未退出，建议点击强制打断";

async function fixture(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-int-test-")));
  let instance: BotGroupService | undefined;
  t.after(async () => {
    try { instance?.dispose(); }
    finally { await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  });
  const dataDir = path.join(root, "data");
  const repoDir = path.join(root, "repo");
  await fs.mkdir(repoDir);
  assert.notEqual(path.resolve(repoDir), path.resolve(process.cwd()));
  assert.ok(!repoDir.startsWith(process.cwd() + path.sep));
  assert.doesNotMatch(repoDir, /(?:^|[\\/])(?:rcodex\.git|_worktrees)(?:[\\/]|$)/i);
  const store = new BotGroupStore(dataDir);
  const worktreesRoot = store.worktreesDirForGroup(groupId);
  for (const dir of [dataDir, repoDir, worktreesRoot]) assert.ok(dir.startsWith(root + path.sep));
  await store.ensureRoot();
  const calls: string[] = [];
  const cleared: string[] = [];
  const snapshots: BotGroupLiveMemberActivity[][] = [];
  const policy = new BotGroupActionToolPolicy({ internalUrl: "http://127.0.0.1/internal/botgroup-action-tools" });
  const sessions = {
    startSession: async () => assert.fail("unexpected start"),
    getSessionById: () => undefined,
    listRecentSessionEvents: () => [],
    interruptSession: async (id: string) => { calls.push(id); return undefined; },
    onSessionEvent: () => () => {},
  } as unknown as TaskBotSessionManager;
  store.clearMemberSessions = async (_id, bot) => { if (bot) cleared.push(bot); };
  const service = instance = new BotGroupService({
    store, sessions, taskBotStore: new TaskBotStore(dataDir), botGroupActionToolPolicy: policy,
    interruptSessionTimeoutMs: 50, actionSilenceMs: 40,
    ensureWorktree: async () => ({ workspacePath: repoDir, usedWorktree: false }),
  });
  service.subscribe(groupId, event => {
    if (event.type === "live") {
      const payload = event.payload as { liveActivities: BotGroupLiveMemberActivity[] };
      snapshots.push(structuredClone(payload.liveActivities));
    }
  });
  const bindings = service["activeBindingsBySessionId"];
  const live = service["liveActivitiesByGroup"];
  const bind = (botId: string, activityKey = "turn-" + botId) => {
    const sessionId = "session-" + botId;
    bindings.set(sessionId, { activityKey, botId, groupId, botName: botId });
    service["setLiveActivity"](groupId, activityKey, {
      groupId, botId, botName: botId, turnId: activityKey, sessionId, status: "running",
      label: "执行中", updatedAt: new Date().toISOString(),
    });
  };
  const update = (botId: string) => service["handleSessionEvent"]({
    type: "session-output", sessionId: "session-" + botId,
    payload: { stream: "event", eventType: "test/update", chunk: "progress" },
  } as ServerMessage);
  const request = (body?: object) => handleBotGroupRoute({
    pathname: "/api/botgroups/" + groupId + "/interrupt", method: "POST", authorized: true,
    searchParams: new URLSearchParams(),
    readBody: async () => { if (!body) throw new Error("empty"); return body; },
  }, service);
  return { service, sessions, calls, cleared, snapshots, bind, request, bindings, live, update, repoDir, policy };
}

test("T-BG-01 并发回收前同步清 live，失败隔离且超时后不删除同 ID 新轮次", bounded, async t => {
  const env = await fixture(t);
  for (const id of ["slow", "ok", "error"]) env.bind(id);
  const order: string[] = [];
  env.service.subscribe(groupId, event => { if (event.type === "live") order.push("live"); });
  env.sessions.interruptSession = async id => {
    order.push(id);
    if (id === "session-slow") return never;
    if (id === "session-error") throw new Error("injected");
    return undefined;
  };
  const pending = env.service.interruptGroupWithStats(groupId);
  assert.deepEqual(order, ["live", "session-slow", "session-ok", "session-error"]);
  assert.deepEqual(env.snapshots, [[]]);
  assert.equal(env.service["liveThrottleTimers"].has(groupId), false);
  assert.equal(env.live.has(groupId), false);
  assert.equal(env.bindings.size, 0);
  env.update("slow");
  assert.equal(env.live.has(groupId), false);
  env.bind("slow", "new-turn");
  assert.deepEqual(await pending, { interruptedCount: 3, timedOutCount: 1 });
  assert.equal(env.bindings.get("session-slow")?.activityKey, "new-turn");
  assert.ok(env.live.get(groupId)?.has("new-turn"));
});

test("T-BG-01 超过 16 个会话时有界并发且每个会话只打断一次", bounded, async t => {
  const env = await fixture(t);
  for (let n = 0; n < 19; ++n) env.bind(String(n));
  let active = 0, peak = 0;
  const started = new Set<string>();
  const release = Promise.withResolvers<void>();
  env.sessions.interruptSession = async id => {
    peak = Math.max(peak, ++active);
    started.add(id);
    await release.promise;
    active--;
    return undefined;
  };
  const pending = env.service.interruptGroup(groupId);
  assert.equal(peak, 16);
  release.resolve();
  assert.equal(await pending, 19);
  assert.equal(peak, 16);
  assert.equal(started.size, 19);
});

test("T-BG-02 单成员保留或清除续聊绑定，其他成员继续运行", bounded, async t => {
  const env = await fixture(t);
  env.bind("b");
  for (const resetSession of [false, true, undefined]) {
    env.bind("a");
    const count: number = await env.service.interruptGroup(groupId, { botId: "a", resetSession });
    assert.equal(count, 1);
    assert.deepEqual(env.snapshots.at(-1)?.map(a => a.botId), ["b"]);
    assert.deepEqual([...env.bindings.keys()], ["session-b"]);
    assert.deepEqual([...env.live.get(groupId)!.keys()], ["turn-b"]);
    if (resetSession === false) assert.deepEqual(env.cleared, []);
  }
  assert.deepEqual(env.calls, Array(3).fill("session-a"));
  assert.deepEqual(env.cleared, ["a", "a"]);
});

for (const botId of ["a", undefined]) {
  test("T-BG-03 建连中断计数并有界回收迟到会话 " + (botId ?? "all"), bounded, async t => {
    const env = await fixture(t);
    const reached = Promise.withResolvers<void>();
    const session = Promise.withResolvers<RemoteSession>();
    env.sessions.startSession = async () => { reached.resolve(); return session.promise; };
    env.sessions.interruptSession = async id => { env.calls.push(id); return never; };
    const turn = env.service["executeBotTurn"]({
      group: { id: groupId, name: "test" },
      resolved: { bot: { id: "a", name: "a", provider: "codex" }, member: { botId: "a", handle: "a" } },
      stage: "chat", title: "test", prompt: "sample", permissionMode: "ask", workspacePath: env.repoDir,
    } as Parameters<BotGroupService["executeBotTurn"]>[0], "turn-a");
    await reached.promise;
    assert.equal(await env.service.interruptGroup(groupId, { botId }), 1);
    session.resolve({ id: "late" } as RemoteSession);
    assert.equal((await turn).cancelled, true);
    assert.deepEqual(env.calls, ["late"]);
    assert.equal(env.bindings.size, 0);
    assert.equal(env.live.size, 0);
    assert.equal(env.service["interrupts"]["inFlightStartByBotKey"].size, 0);
  });
}

test("T-BG-04 空请求、指定成员和 resetSession 兼容，只在超时透传计数", bounded, async t => {
  const env = await fixture(t);
  for (const body of [undefined, { botId: "a" }, { resetSession: true }]) {
    env.bind("a");
    const response = await env.request(body);
    assert.equal(response?.status, 200);
    assert.deepEqual(response?.body, { ok: true, interruptedCount: 1 });
  }
  env.bind("a");
  env.sessions.interruptSession = () => never;
  const response = await env.request();
  assert.equal(response?.status, 200);
  assert.deepEqual(response?.body, { ok: true, interruptedCount: 1, timedOutCount: 1 });
});

test("方案 A 仅在已受理动作静默后立即告警，进度重置计时，中断后不再提醒", bounded, async t => {
  const env = await fixture(t);
  env.bind("a");
  const interrupts = env.service["interrupts"];
  const context = {
    groupId, botId: "a", allowAskUser: true, allowDelegate: false,
    members: [], nameByBotId: new Map(), onAccepted: () => interrupts.watchAccepted(groupId, "turn-a"),
  };
  const label = () => env.live.get(groupId)?.get("turn-a")?.label;
  const result = await env.policy.run(context, "session-a", async turnId => {
    const token = actionMcpServers("session-a").rcodex_botgroup!.env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN!;
    const args = { turnId, question: "确认吗", options: ["是", "否"] };
    const submit = (extra = {}) => env.policy.submit("session-a", token, "botgroup_ask_user", { ...args, ...extra });
    assert.equal(submit({ nextActions: [] }).ok, false);
    assert.equal(interrupts["watches"].size, 0);
    assert.equal(submit().ok, true);
    assert.equal(interrupts["watches"].size, 1);
    const timer = interrupts["watches"].get("turn-a")!.timer;
    const refresh = t.mock.method(timer, "refresh");
    env.update("a");
    assert.equal(refresh.mock.callCount(), 1);
    assert.notEqual(label(), warning);
    await delay(70);
    assert.equal(label(), warning);
    assert.equal(env.snapshots.at(-1)?.[0]?.label, warning);
    assert.deepEqual(env.calls, []);
    env.update("a");
    assert.notEqual(label(), warning);
    await env.service.interruptGroup(groupId);
    assert.equal(interrupts["watches"].size, 0);
    await delay(70);
    assert.deepEqual(env.snapshots.at(-1), []);
    return { sessionId: "session-a" };
  });
  assert.equal(result.toolAction?.action, "ask_user");
  assert.deepEqual(env.calls, ["session-a"]);
});
