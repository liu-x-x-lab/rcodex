import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { RemoteNodeTransport, RemoteSshForward } from "./remote-nodes/remote-node-ssh.js";
import { RemoteNodeManager, reconnectDelayMs } from "./remote-nodes/remote-node-tunnel.js";
import { MAX_ACTIVE_REMOTE_TUNNELS, type RemoteNodeConfig } from "./remote-nodes/types.js";

const ready = { sshReachable: true, gatewayRunning: true, remoteHealthOk: true, missingDependencies: [], diagnostics: [] };
const health = { latencyMs: 1, version: "2.0.0" };

function config(id: string): RemoteNodeConfig {
  return {
    id, name: id, sshHost: id, remotePort: 8787, autoStartRemoteGateway: true, remoteToken: "remote-test-token",
    createdAt: "", updatedAt: "",
  };
}

function fakeTransport(overrides: Partial<RemoteNodeTransport> = {}) {
  const forwards: Array<RemoteSshForward & { exit: () => void }> = [];
  let stopped = 0;
  const transport: RemoteNodeTransport = {
    async probe() { return ready; },
    async start() { assert.fail("已就绪的远端不应被再次启动"); },
    async health() { return health; },
    async verifyAuth() {},
    async forward() {
      const exit = Promise.withResolvers<void>();
      const forward = {
        port: 9000 + forwards.length, exit: exit.resolve, exited: exit.promise,
        async stop() { stopped += 1; exit.resolve(); },
      };
      forwards.push(forward);
      return forward;
    },
    ...overrides,
  };
  return { transport, forwards, stopped: () => stopped };
}

async function until(check: () => boolean): Promise<void> {
  const deadline = performance.now() + 1200;
  while (!check() && performance.now() < deadline) await delay(2);
  assert.ok(check());
}

test("重复建连合并，飞行中的连接占用 8 条隧道配额，停机回收端口与进程", async (t) => {
  const probe = Promise.withResolvers<typeof ready>();
  const { transport, forwards, stopped } = fakeTransport({ probe: () => probe.promise });
  const manager = new RemoteNodeManager({ transport });
  t.after(() => manager.shutdown());
  const nodes = Array.from({ length: MAX_ACTIVE_REMOTE_TUNNELS }, (_, index) => config(`node-${index}`));
  const flights = nodes.map((node) => manager.connect(node));
  assert.equal(manager.connect(nodes[0]), flights[0]);
  assert.throws(() => manager.connect(config("overflow")), { code: "remote_node_tunnel_limit_reached" });
  probe.resolve(ready);
  await Promise.all(flights);
  const endpoints = nodes.map(({ id }) => manager.endpoint(id));
  assert.equal(forwards.length, MAX_ACTIVE_REMOTE_TUNNELS);
  await manager.shutdown();
  assert.equal(stopped(), MAX_ACTIVE_REMOTE_TUNNELS);
  assert.ok(endpoints.every((endpoint) => endpoint?.signal.aborted));
  assert.throws(() => manager.connect(nodes[0]), { code: "remote_node_shutting_down" });
});

test("心跳连续失败三次才重连，主动断开取消退避", async (t) => {
  let healthChecks = 0;
  let keepHealthy = true;
  const delays: number[] = [];
  const { transport, forwards } = fakeTransport({
    async health() {
      if (!keepHealthy) { healthChecks += 1; throw Error("unavailable"); }
      return health;
    },
  });
  const manager = new RemoteNodeManager({ transport, heartbeatMs: 6, reconnectDelay: (attempt) => { delays.push(attempt); return 28; } });
  t.after(() => manager.shutdown());
  const node = config("lab-node");
  await manager.connect(node);
  const endpoint = manager.endpoint(node.id);
  keepHealthy = false;
  await until(() => manager.snapshot(node.id).status === "reconnecting");
  assert.equal(healthChecks, 3);
  assert.ok(endpoint?.signal.aborted);
  keepHealthy = true;
  await until(() => manager.snapshot(node.id).status === "connected");
  assert.equal(forwards.length, 2);
  assert.deepEqual(delays, [0]);
  forwards[1].exit();
  await until(() => delays.length === 2);
  await manager.disconnect(node.id);
  await delay(45);
  assert.equal(manager.snapshot(node.id).status, "disconnected");
  assert.equal(forwards.length, 2);
  assert.deepEqual(Array.from({ length: 7 }, (_, attempt) => reconnectDelayMs(attempt, 0)), [2000, 4000, 8000, 16000, 32000, 60000, 60000]);
});

test("停机等待已进入断线回收阶段的 SSH 子进程", async () => {
  const stopped = Promise.withResolvers<void>();
  const exited = Promise.withResolvers<void>();
  const { transport } = fakeTransport({ async forward() { return { port: 9100, exited: exited.promise, stop: () => stopped.promise }; } });
  const manager = new RemoteNodeManager({ transport });
  const node = config("lab-node");
  await manager.connect(node);
  exited.resolve();
  await until(() => manager.snapshot(node.id).status === "reconnecting");
  let didStop = false;
  const shutdown = manager.shutdown().then(() => { didStop = true; });
  await delay(10);
  assert.equal(didStop, false);
  stopped.resolve();
  await shutdown;
  assert.equal(manager.snapshot(node.id).status, "disconnected");
});

test("SSH 已通但依赖缺失时返回结构化诊断，不自动安装或启动", async (t) => {
  const probe = { ...ready, gatewayRunning: false, remoteHealthOk: false, missingDependencies: ["node", "rcodex-gateway"] };
  const { transport, forwards } = fakeTransport({ async probe() { return probe; } });
  const manager = new RemoteNodeManager({ transport });
  t.after(() => manager.shutdown());
  await assert.rejects(manager.connect(config("lab-node")), { code: "remote_node_missing_dependencies", statusCode: 422, probe });
  assert.equal(forwards.length, 0);
});
