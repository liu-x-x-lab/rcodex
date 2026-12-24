import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { MemoryBridgeService } from "./memory-bridge-service.js";
import { MemoryGovernanceService } from "./memory-governance-service.js";
import { OpenVikingClient } from "./openviking-client.js";

const config = {
  enabled: true,
  baseUrl: "http://127.0.0.1:1933",
  requestTimeoutMs: 1_200,
  circuitFailureThreshold: 3,
  circuitCooldownMs: 30_000,
};

async function createBridge(context: TestContext, fetchImpl: typeof fetch) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "viking-probe-"));
  const bridge = new MemoryBridgeService({
    dataDir,
    openViking: config,
    fetchImpl,
    autoGovernOnStartup: false,
  });
  context.after(async () => {
    bridge.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  return bridge;
}

test("OpenViking 启动后用发现的身份读写，探活未返回时只检索用户根前缀", async (context) => {
  const status = Promise.withResolvers<Response>();
  const targets: unknown[] = [];
  const writes: string[] = [];
  const userUri = "viking://user/gateway/preferences/terminal.md";
  const legacyUri = "viking://user/admin/preferences/legacy.md";
  const bridge = await createBridge(context, async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/health") return Response.json({ status: "ok", version: "0.5.7" });
    if (url.pathname === "/api/v1/system/status") return await status.promise;
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (url.pathname === "/api/v1/search/find") {
      targets.push(body.target_uri);
      if (body.target_uri.includes("viking://user/admin/")) return new Response(null, { status: 403 });
      return Response.json({ memories: [userUri, legacyUri].map((uri) => ({ uri, score: 0.9, abstract: "终端偏好" })) });
    }
    assert.equal(url.pathname, "/api/v1/content/write");
    writes.push(body.uri);
    return body.uri.startsWith("viking://user/gateway/") ? Response.json({}) : new Response(null, { status: 403 });
  });
  await bridge.fallback.writeLocalEntry(legacyUri, "历史本地偏好");
  await bridge.initialize();
  await bridge.search({}, "我的终端输出格式偏好", { scope: "user" });
  assert.deepEqual(targets, [["viking://user/"]]);
  status.resolve(Response.json({ status: "ok", result: { user: "gateway" } }));
  const snapshot = await bridge.getOpenVikingSnapshot({ probe: true });
  assert.equal(snapshot.runtime.status, "healthy");
  assert.equal(snapshot.runtime.version, "0.5.7");
  assert.ok(snapshot.runtime.lastCheckedAt);
  const hits = await bridge.search({}, "我的终端输出格式偏好", { scope: "user" });
  assert.deepEqual(targets.at(-1), ["viking://user/gateway/"]);
  assert.deepEqual(hits.map((hit) => hit.uri), [userUri]);
  const proposal = await bridge.propose({}, { kind: "preference", title: "终端偏好", content: "偏好在终端中显示完整的文件路径。" });
  assert.equal(proposal.status, "written");
  assert.match(proposal.uri ?? "", /^viking:\/\/user\/gateway\/preferences\//);
  assert.deepEqual(writes, [proposal.uri]);
  assert.equal(await bridge.read({}, legacyUri), "历史本地偏好");
  assert.equal(bridge.client.getRuntimeState().consecutiveFailures, 0);
});

test("旧 OpenViking 状态接口 404 时从用户根目录发现身份", async () => {
  const entries = [{ isDir: true, uri: "viking://user/gateway" }];
  for (const result of [entries, { entries }]) {
    const client = new OpenVikingClient({
      config,
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname === "/api/v1/system/status") return new Response(null, { status: 404 });
        assert.equal(url.pathname, "/api/v1/fs/ls");
        assert.equal(url.searchParams.get("uri"), "viking://user");
        return Response.json({ status: "ok", result });
      },
    });
    assert.equal(await client.discoverUserNamespace(2_500), "gateway");
  }
});

test("OpenViking 每次全局异常只记一次，资源 400/403/404 不熔断", async () => {
  const failures = [
    Response.json({ detail: "故障" }, { status: 500 }),
    Response.json({ status: "error", error: { message: "故障" } }),
    ...[403, 404, 400, 401].map((status) => new Response(null, { status })),
  ];
  const client = new OpenVikingClient({ config, fetchImpl: async () => failures.shift()! });
  for (const count of [1, 2, 2, 2, 2, 3]) {
    await assert.rejects(client.find({ query: "配置" }));
    assert.equal(client.getRuntimeState().consecutiveFailures, count);
  }
  assert.equal(client.circuitState(), "open");
});

test("业务瞬时失败不降级，达到阈值后仅返回脱敏原因", async (context) => {
  let failures = 0;
  const bridge = await createBridge(context, async (input) => {
    const pathname = new URL(String(input)).pathname;
    if (pathname === "/health") return Response.json({ healthy: true });
    if (pathname === "/api/v1/system/status") return Response.json({ user: "gateway" });
    failures += 1;
    if (failures === 2) throw new DOMException("timeout", "TimeoutError");
    return Response.json({ detail: "sample-private-detail" }, { status: 503 });
  });
  const governance = new MemoryGovernanceService({ bridge });
  await governance.probeHealth();

  for (const expectedFailures of [1, 2]) {
    await assert.rejects(bridge.client.find({ query: "记忆" }));
    assert.equal(bridge.client.getRuntimeState().consecutiveFailures, expectedFailures);
    assert.equal(bridge.client.isDegraded(), false);
    const status = await governance.getStatus();
    assert.equal(status.health, "healthy");
    assert.equal(status.degradedReason, undefined);
  }

  await assert.rejects(bridge.client.find({ query: "记忆" }));
  const status = await governance.getStatus();
  assert.equal(status.circuitState, "open");
  assert.equal(status.health, "degraded");
  assert.equal(status.degradedReason, "连接 OpenViking 失败，请确认服务状态后重试。");
});

test("显式探活失败立即降级，窗口内重测合并，恢复后保留防抖", async (context) => {
  const retest = Promise.withResolvers<Response>();
  let healthCalls = 0;
  const bridge = await createBridge(context, async (input) => {
    const pathname = new URL(String(input)).pathname;
    if (pathname === "/health") {
      healthCalls += 1;
      return healthCalls === 1 ? Response.json({ healthy: true }) : await retest.promise;
    }
    assert.equal(pathname, "/api/v1/system/status");
    return healthCalls === 1
      ? Response.json({ detail: "sample-private-detail" }, { status: 403 })
      : Response.json({ user: "gateway" });
  });
  const governance = new MemoryGovernanceService({ bridge, now: () => 10_000 });
  const failed = await governance.probeHealth();
  assert.equal(failed.health, "degraded");
  assert.equal(failed.circuitState, "closed");
  assert.equal(bridge.client.getRuntimeState().consecutiveFailures, 0);
  assert.equal(failed.degradedReason, "密钥错误或权限不足（HTTP 401/403），请核对 OpenViking 访问密钥。");

  const retries = [governance.probeHealth(), governance.probeHealth()];
  assert.equal(healthCalls, 2);
  retest.resolve(Response.json({ healthy: true }));
  for (const recovered of await Promise.all(retries)) {
    assert.equal(recovered.health, "healthy");
    assert.equal(recovered.degradedReason, undefined);
  }
  assert.equal((await governance.probeHealth()).health, "healthy");
  assert.equal(healthCalls, 2);
});

test("单条补偿资源错误不阻断其他条目，旧用户命名空间不污染刷新状态", { timeout: 5_000 }, async (context) => {
  const synced = Promise.withResolvers<void>();
  const attempted: string[] = [];
  const legacyUri = "viking://user/admin/preferences/legacy.md";
  const goodUri = "viking://user/gateway/preferences/valid.md";
  const failures = new Map([400, 403, 404].map((status) => [
    `viking://user/gateway/preferences/rejected-${status}.md`, status,
  ]));
  const bridge = await createBridge(context, async (input, init) => {
    const pathname = new URL(String(input)).pathname;
    if (pathname === "/health") return Response.json({ healthy: true });
    if (pathname === "/api/v1/system/status") return Response.json({ user: "gateway" });
    assert.equal(pathname, "/api/v1/content/write");
    const { uri } = JSON.parse(String(init?.body)) as { uri: string };
    attempted.push(uri);
    const failure = failures.get(uri);
    return failure === undefined ? Response.json({}) : new Response(null, { status: failure });
  });
  const store = bridge.governanceStore;
  const regular = "viking://user/gateway/preferences/regular.md";
  for (const [index, uri] of [legacyUri, regular, ...failures.keys(), goodUri].entries()) {
    await store.writeEntry({
      id: `pending-${index}`,
      version: 1,
      uri,
      title: `待同步记忆 ${index}`,
      scope: "user",
      kind: "preference",
      tier: "L2_EXPERIENCE",
      status: "active",
      pinned: uri !== regular,
      abstract: "",
      relatedPaths: [],
      hitCount: 0,
      readCount: 0,
      createdAt: "2026-12-07T08:00:00.000Z",
      updatedAt: "2026-12-07T08:00:00.000Z",
      syncPending: true,
    }, "保留本地正文");
  }
  const writeEntry = store.writeEntry.bind(store);
  context.mock.method(store, "writeEntry", async (...args: Parameters<typeof writeEntry>) => {
    const written = await writeEntry(...args);
    if (written.uri === goodUri && !written.syncPending) synced.resolve();
    return written;
  });

  const governance = new MemoryGovernanceService({ bridge });
  assert.equal((await governance.probeHealth()).health, "healthy");
  await synced.promise;
  assert.deepEqual(attempted, [...failures.keys(), goodUri]);
  assert.equal((await store.getEntryByUri(regular))?.syncPending, true);
  assert.equal((await store.getEntryByUri(goodUri))?.syncPending, false);
  for (const uri of [legacyUri, ...failures.keys()]) {
    assert.equal((await store.getEntryByUri(uri))?.syncPending, true);
    assert.equal((await store.readEntryBody(uri))?.body, "保留本地正文");
  }
  assert.equal((await governance.getStatus()).health, "healthy");
  assert.equal(bridge.client.getRuntimeState().lastError, null);
});

test("OpenViking 启动错峰重试、熔断后低频恢复，恢复或退出后不再探活", async (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const first = Promise.withResolvers<Response>();
  let healthCalls = 0;
  const bridge = await createBridge(context, async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/v1/system/status") return Response.json({ user: "gateway" });
    if (url.pathname !== "/health") return new Response(null, { status: 500 });
    healthCalls += 1;
    if (healthCalls === 1) return await first.promise;
    if (healthCalls === 2) return new Response(null, { status: 503 });
    return Response.json({ status: "ok", version: "0.5.7" });
  });
  await bridge.initialize();
  assert.equal(healthCalls, 1);
  first.resolve(new Response(null, { status: 503 }));
  await setImmediate();
  assert.equal((await bridge.getOpenVikingSnapshot()).runtime.status, "degraded");
  context.mock.timers.tick(1_999);
  assert.equal(healthCalls, 1);
  context.mock.timers.tick(1);
  assert.equal(healthCalls, 2);
  await setImmediate();
  context.mock.timers.tick(5_000);
  await setImmediate();
  assert.equal(healthCalls, 3);
  assert.equal((await bridge.getOpenVikingSnapshot()).runtime.status, "healthy");

  for (const index of [1, 2, 3]) await assert.rejects(bridge.client.find({ query: `问题${index}` }));
  assert.equal(bridge.client.circuitState(), "open");
  context.mock.timers.tick(29_999);
  assert.equal(healthCalls, 3);
  context.mock.timers.tick(1);
  await setImmediate();
  assert.equal(healthCalls, 4);
  assert.equal((await bridge.getOpenVikingSnapshot()).runtime.status, "healthy");
  context.mock.timers.tick(60_000);
  assert.equal(healthCalls, 4);

  await assert.rejects(bridge.client.find({ query: "再次降级" }));
  bridge.dispose();
  context.mock.timers.tick(60_000);
  assert.equal(healthCalls, 4);
});

test("热更新不接收旧端点迟到的命名空间和版本", async (context) => {
  const oldStatus = Promise.withResolvers<Response>();
  const bridge = await createBridge(context, async (input) => {
    const url = new URL(String(input));
    const old = url.port === "1933";
    if (url.pathname === "/health") return Response.json({ status: "ok", version: old ? "old" : "new" });
    return old ? await oldStatus.promise : Response.json({ user: "gateway-new" });
  });
  await bridge.initialize();
  const oldProbe = bridge.getOpenVikingSnapshot({ probe: true });
  await bridge.updateOpenVikingConfig({ enabled: true, baseUrl: "http://127.0.0.1:1934" });
  oldStatus.resolve(Response.json({ user: "gateway-old" }));
  await oldProbe;
  assert.equal(bridge.userNamespace, "gateway-new");
  assert.equal((await bridge.getOpenVikingSnapshot()).runtime.version, "new");
});
