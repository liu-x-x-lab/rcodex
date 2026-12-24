import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sessionSubagentSnapshotFromEvents } from "./console-assets/console-utils.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

// 执行 Console 实际接线，避免仅测试底层 reducer 而漏掉展示层覆盖。
const source = readConsoleCoreJs();
const projection = source.slice(source.indexOf("let sessionAgentDisplayCache;"), source.indexOf("\n  function renderSessionAgentPanel()"));
const base = {
  id: "agent", name: "任务", status: "running", revision: 1,
  threadId: "child", turnId: "child-turn-1", parentTurnId: "parent", originToolCallId: "call",
  updatedAt: "2026-11-02T06:00:00Z",
};
const event = (agent: any) => ({ type: "session-subagents-updated", sessionId: "s", timestamp: agent.updatedAt,
  payload: { sessionId: "s", agents: [agent] } });

test("首次空会话正常渲染，重复渲染复用空结果缓存", () => {
  const state = { sessionEvents: [], sessionSubagentSnapshot: null };
  let replays = 0;
  const project = new Function("ctx", "state", "selectedSession", "sessionSubagentSnapshotFromEvents",
    `${projection}; return sessionAgentDisplayAgents;`)({ selectedSession: () => undefined }, state, () => undefined, (...args: any[]) => {
      replays++;
      return (sessionSubagentSnapshotFromEvents as any)(...args);
    });
  const result = project();
  assert.deepEqual(result, []);
  assert.strictEqual(project(), result);
  assert.equal(replays, 1);
});

function harness(history: any[], latest: any[], provider = "claude-code") {
  const state = { sessionEvents: history, sessionSubagentSnapshot: { sessionId: "s", updatedAt: "2026-11-02T06:01:00Z", agents: latest } };
  const session = { id: "s", provider };
  let replays = 0;
  const project = new Function("ctx", "state", "selectedSession", "sessionSubagentSnapshotFromEvents",
    `${projection}; return sessionAgentDisplayAgents;`)({ selectedSession: () => session }, state, () => session, (...args: any[]) => {
      replays++;
      return (sessionSubagentSnapshotFromEvents as any)(...args);
    });
  return { state, session, project, replays: () => replays };
}

for (const provider of ["claude-code", "codex"]) {
  test(`${provider} 子turn变化保留历史父调用，不修改实时快照`, () => {
    const next = { id: base.id, threadId: "child", turnId: "child-turn-2", revision: 2,
      status: "completed", updatedAt: "2026-11-02T06:01:00Z" };
    const h = harness([event(base)], [next], provider);
    const before = JSON.stringify(h.state);
    const [agent] = h.project();
    assert.equal(agent.parentTurnId, "parent");
    assert.equal(agent.originToolCallId, "call");
    assert.equal(agent.turnId, "child-turn-2");
    assert.equal(agent.status, "completed");
    assert.equal(JSON.stringify(h.state), before);
  });
}

test("旧revision不能覆盖历史新状态与父锚", () => {
  const h = harness([event({ ...base, revision: 5, status: "completed" })],
    [{ ...base, revision: 2, parentTurnId: "wrong", originToolCallId: "wrong" }]);
  const [agent] = h.project();
  assert.equal(agent.status, "completed");
  assert.equal(agent.revision, 5);
  assert.equal(agent.parentTurnId, "parent");
  assert.equal(agent.originToolCallId, "call");
});

test("换线程不继承旧父锚，Claude兼容恢复只在合并后执行", () => {
  const old = { ...base, parentTurnId: "", originToolCallId: "", turnId: "old-parent" };
  const next = { id: base.id, threadId: "new-child", turnId: "new-parent", revision: 2, status: "running" };
  const h = harness([event(old)], [next]);
  const [agent] = h.project();
  assert.equal(agent.parentTurnId, "new-parent");
  assert.equal(agent.originToolCallId, "");
  h.session.provider = "codex";
  assert.equal(h.project()[0].parentTurnId, "");
  assert.equal(h.replays(), 2);
});

test("同线程旧兼容锚不提前进入合并，明确新父调用不拼旧半锚", () => {
  const h = harness([event({ ...base, parentTurnId: "", originToolCallId: "", turnId: "old-parent" })],
    [{ id: base.id, threadId: "child", turnId: "new-parent", revision: 2, status: "running" }]);
  assert.equal(h.project()[0].parentTurnId, "new-parent");
  const rebound = harness([event(base)], [{ ...base, parentTurnId: "new-parent", originToolCallId: "", revision: 2 }]);
  assert.equal(rebound.project()[0].originToolCallId, "");
});

test("保留历史200展示与实时20集合隔离，缓存命中不重放", () => {
  const history = Array.from({ length: 205 }, (_, i) => event({ ...base, id: `a${i}`, threadId: `t${i}` }));
  const latest = history.slice(-20).map((e) => e.payload.agents[0]);
  const h = harness(history, latest);
  const agents = h.project();
  assert.equal(agents.length, 200);
  assert.equal(agents[0].id, "a5");
  assert.equal(h.state.sessionSubagentSnapshot.agents.length, 20);
  assert.strictEqual(h.project(), agents);
  assert.equal(h.replays(), 1);
  h.state.sessionSubagentSnapshot = { ...h.state.sessionSubagentSnapshot };
  h.project();
  assert.equal(h.replays(), 2);
});

test("只回放已加载尾部10000事件，并纳入独立实时任务", () => {
  const h = harness([event({ ...base, id: "outside" }), ...Array.from({ length: 10000 }, () => ({ type: "noop" }))], [base]);
  assert.deepEqual(h.project().map((a: any) => a.id), ["agent"]);
});
