import test from "node:test";
import assert from "node:assert/strict";
import { AgentResourceMonitor, type RuntimeInstance } from "./agent-resource-monitor.js";
import { aggregateTrees, isMcp, ProcessTreeSampler } from "./process-tree-sampler.js";
import type { RemoteSession } from "./session.js";

test("进程归属包含 MCP 后代，命令行与环境值不出采样器", async () => {
  const command = "node mcp-server --secret=NEVER_RETURN";
  const metrics = aggregateTrees([1,2,3,4].map(pid => ({ pid, parent: pid - 1, cpu: 1, rss: 10,
    mcp: pid === 2 && isMcp(command) })), new Set([1,4]));
  assert.equal(metrics.get(1)?.mcpRssBytes, 20);
  assert.equal(metrics.get(1)?.totalRssBytes, 30);
  assert.equal(metrics.get(1)?.cpuPercent, 3);
  assert.equal(metrics.get(1)?.mcpCount, 1);
  assert.ok(!JSON.stringify(metrics.get(1)).includes("NEVER_RETURN"));
  if (process.platform === "linux") {
    const sampler = new ProcessTreeSampler();
    const sample = () => sampler.sample(new Set([process.pid]), AbortSignal.timeout(2500));
    const first = (await sample()).get(process.pid)!;
    assert.ok(first.selfRssBytes > 0);
    assert.equal(first.cpuPercent, null);
    assert.equal(typeof (await sample()).get(process.pid)?.cpuPercent, "number");
  }
});

test("采样复用、释放锁、冷却、交互、共享进程及临关闭复查", async () => {
  let scans = 0, releases = 0, reads = 0;
  const session = { id: "s", status: "completed", lastUpdatedAt: new Date(0).toISOString() } as RemoteSession;
  const approvals = new Set<string>();
  let waiting = false, race = false;
  const item: RuntimeInstance = { instanceId: "one", pid: 123, provider: "codex", owner: {}, kind: "shared_runtime",
    busy: false, idleSince: Date.now(), release: async () => { releases++; return true; } };
  const sampler = new ProcessTreeSampler();
  sampler.sample = async () => { scans++; return new Map(); };
  const monitor = new AgentResourceMonitor({ instances: () => [{ ...item, busy: race && ++reads > 1 }],
    sessions: () => [session], approvals: () => approvals, hasInput: () => waiting, attribution: () => new Map(), sampler });
  await Promise.all([monitor.list(), monitor.list(true)]);
  assert.equal(scans, 1);
  const release = () => monitor.release({ scope: "instance", mode: "execute", instanceIds: ["one"], minIdleMs: 0 });
  assert.equal((await monitor.list()).items[0].blockedReason, "cooldown");
  item.idleSince = 1;
  assert.equal((await monitor.release({ scope: "all_idle", mode: "execute" }))?.released.length, 0);
  approvals.add("s");
  assert.equal((await release())?.skipped[0].reason, "pending_approval");
  approvals.clear();
  waiting = true;
  assert.equal((await release())?.skipped[0].reason, "pending_input");
  waiting = false;
  session.activeTurnId = "t";
  assert.equal((await release())?.skipped[0].reason, "shared_busy");
  session.activeTurnId = undefined;
  race = true;
  assert.equal((await release())?.released.length, 0);
  race = false;
  assert.equal(releases, 0);
  const first = release();
  assert.equal(await release(), undefined);
  assert.equal((await first)?.released.length, 1);
  assert.equal(releases, 1);
  assert.equal(session.id, "s");
});

test("运行时长按进程起点计，最近活动取共享会话最新时间，缓存命中仍更新", async t => {
  const now = Date.parse("2026-12-16T10:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const iso = (ago: number) => new Date(now - ago).toISOString();
  const sessions = [
    { id: "a", lastUpdatedAt: iso(40000), finishedAt: iso(50000), status: "completed" },
    { id: "b", lastUpdatedAt: iso(20000), finishedAt: iso(60000), status: "completed" },
  ] as RemoteSession[];
  const monitor = new AgentResourceMonitor({
    instances: () => [
      { instanceId: "shared", provider: "codex", kind: "shared_runtime", pid: null, owner: {}, busy: false,
        startedAt: now - 90000, idleSince: now - 70000 },
      { instanceId: "warm", provider: "acp", kind: "warm_standby", pid: null, owner: {}, busy: false,
        startedAt: now - 45000, idleSince: now - 35000 },
      { instanceId: "pi", provider: "pi-agent", kind: "in_process", sessionId: "a", pid: null,
        owner: {}, busy: true, startedAt: now - 10000 },
    ],
    sessions: () => sessions, approvals: () => new Set(), hasInput: () => false, attribution: () => new Map(),
  });
  const { items } = await monitor.list();
  assert.equal(items[0].uptimeMs, 90000);
  assert.equal(items[0].lastActivityAt, iso(20000));
  assert.equal(items[1].uptimeMs, 45000);
  assert.equal(items[1].lastActivityAt, iso(35000));
  assert.equal(items[2].lastActivityAt, iso(10000));
  assert.equal(items[2].idleMs, 0);
  t.mock.timers.tick(1000);
  sessions[1].lastUpdatedAt = iso(1000);
  const refreshed = await monitor.list();
  assert.equal(refreshed.items[0].uptimeMs, 91000);
  assert.equal(refreshed.items[0].lastActivityAt, iso(1000));
});
