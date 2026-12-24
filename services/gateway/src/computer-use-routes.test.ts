import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { ApprovalStore } from "./approval-store.js";
import { createGatewayComputerUse } from "./bootstrap/gateway-computer-use.js";
import { loadGatewayConfig } from "./config.js";
import { ComputerUseBackend } from "./computer-use/computer-use-backend.js";
import type { ComputerUseUpdatedEvent } from "./computer-use/computer-use-session-bridge.js";
import type { RemoteSession } from "./session.js";
import { SessionStore } from "./session-store.js";
import type { UnifiedProviderConfigService } from "./unified-provider-config-service.js";
import type { GatewayHttpRequestContext } from "./routes/gateway-route-context.js";
import { computerFixture } from "./computer-use-test-fixture.test.js";
test("创建立即关联会话，接管返回完整快照但GET不返回租约", async () => {
  const f = computerFixture();
  try {
    const created = await f.create(); assert.equal(created.status, 201);
    const id = created.body.sessionId, base = `/computer-use/sessions/${id}`;
    assert.equal(f.store.getSessionById("gateway-one")?.computerUseSessionId, id);
    assert.equal((await f.create()).status, 429);
    assert.equal((await f.request(base, "GET", undefined, "user-two")).status, 404);
    assert.equal((await f.request(base, "GET", undefined, "user-one", false)).status, 401);
    assert.equal((await f.request(base + "/start", "POST")).body.status, "agent_running");
    const p = f.peer(id); assert.equal(p.messages[0].type, "screen-state"); assert.equal(p.messages[0].seq, 1);
    const take = await f.request(base + "/takeover", "POST"); assert.equal(take.status, 200);
    assert.equal(take.body.sessionId, id); assert.equal(take.body.control, "user"); assert.ok(take.body.lease.leaseId);
    assert.ok(Date.parse(take.body.lease.expiresAt) <= Date.parse(take.body.expiresAt));
    const get = await f.request(base); assert.equal(get.body.lease, undefined); assert.equal(get.headers["cache-control"], "no-store");
    await p.receive(JSON.stringify({ type: "user-input", sessionId: id, leaseId: take.body.lease.leaseId, seq: 1, event: { type: "type", text: "secret" } }));
    assert.equal(p.messages.at(-1).event, "input-ack"); assert.equal(p.messages.at(-1).inputSeq, 1);
    const released = await f.request(base + "/lease/release", "POST", { leaseId: take.body.lease.leaseId });
    assert.equal(released.body.status, "agent_running");
    assert.equal((await f.request(base + "/lease/release", "POST", { leaseId: take.body.lease.leaseId })).status, 409);
    assert.equal((await f.request(base + "/stop", "POST")).body.status, "stopped");
    assert.equal((await f.request(base + "/stop", "POST")).status, 200);
    assert.equal(f.store.getSessionById("gateway-one")?.computerUseSessionId, undefined);
    const next = await f.create(); assert.equal(next.status, 201);
    f.store.updateComputerUseSnapshot("gateway-one", get.body); // 迟到旧快照不得覆盖新绑定。
    assert.equal(f.store.getSessionById("gateway-one")?.computerUseSessionId, next.body.sessionId);
    assert.ok(!JSON.stringify([get.body, f.store.listSessions(), p.messages]).includes(take.body.lease.leaseId));
    assert.ok(!JSON.stringify(f.store.listSessions()).includes("secret"));
  } finally { await f.streams.shutdown(); await f.service.shutdown(); }
});
test("跨用户创建/读取与未准备网络/持久空间均失败关闭", async () => {
  const f = computerFixture();
  try {
    assert.equal((await f.create("gateway-one", "user-two")).status, 404);
    const response = await f.request("/computer-use/sessions", "POST", { gatewaySessionId: "gateway-one", prompt: "test",
      providerId: "test", model: "test", networkPolicy: { allowedHosts: ["example.com"] }, persistentBrowserSpaceId: null });
    assert.equal(response.status, 503); assert.equal(f.destroyed(), 0);
    const malformed = await f.request("/computer-use/sessions", "POST", { prompt: "secret", command: "shell" });
    assert.equal(malformed.status, 409); assert.ok(!JSON.stringify(malformed).includes("secret"));
  } finally { await f.service.shutdown(); }
});

test("人工审批拒绝保留等待状态，不恢复Agent；旧审批不能终止新任务", async () => {
  const f = computerFixture();
  try {
    const id = (await f.create()).body.sessionId, h = f.service.get("user-one", id);
    await h.session.start(); await h.session.requestHumanInput("login");
    const approval = f.approvals.getPendingApprovalBySession("gateway-one")!;
    const path = `/sessions/gateway-one/approvals/${approval.id}/resolve`;
    assert.equal((await f.request(path, "POST", { decision: "rejected" }, "user-two")).status, 404);
    assert.equal((await f.request(path, "POST", { decision: "rejected" })).status, 200);
    assert.equal(h.session.snapshot().status, "waiting_user");
    assert.equal(f.approvals.getApprovalById(approval.id)?.status, "rejected");
    assert.equal((await f.request(path, "POST", { decision: "approved" })).status, 409);
    await h.session.finish(); assert.equal(f.store.getSessionById("gateway-one")?.computerUseSessionId, undefined);
    const next = await f.create(); assert.equal(next.status, 201);
    assert.equal((await f.request(path, "POST", { decision: "rejected" })).status, 409);
    assert.equal(f.store.getSessionById("gateway-one")?.computerUseSessionId, next.body.sessionId);
  } finally { await f.service.shutdown(); }
});

test("TaskBot 放行与 botgroup/schedule 拒绝、taskBotId 创建、/active 只读查询与脱敏广播", async () => {
  const store = new SessionStore([
    { id: "taskbot-sess-1", internalOrigin: "taskbot", title: "[智能体] 助手" } as RemoteSession,
    { id: "botgroup-sess-1", internalOrigin: "botgroup", title: "[群协作] 成员" } as RemoteSession,
    { id: "schedule-sess-1", internalOrigin: "schedule", title: "[定时] 任务" } as RemoteSession,
  ]);
  const approvals = new ApprovalStore();
  const config = loadGatewayConfig({ authUsername: "admin" });
  config.computerUse = {
    enabled: true,
    limits: {
      maxConcurrent: 2, memoryMiB: 2048, cpus: 2, diskGiB: 10,
      taskTimeoutMs: 600_000, maxActions: 50, actionTimeoutMs: 5000, idleTimeoutMs: 60_000,
    },
  };
  const backend = new ComputerUseBackend(config, "/tmp");
  // 测试替身替换执行器，避免依赖本机 QEMU 镜像。
  (backend as unknown as { runtime: unknown }).runtime = {
    capabilities: async () => ({ available: true, backend: "remote", maxConcurrent: 1, transport: "ssh-stdio" }),
    create: async () => ({ id: "vm-taskbot-1", status: "created", persistent: false }),
    start: async (id: string) => ({ id, status: "running", persistent: false }),
    pause: async () => {},
    resume: async () => {},
    stop: async () => {},
    destroy: async () => {},
    shutdown: async () => {},
  };
  backend.executor = async (_vmId, sessionId) => ({
    health: async () => true,
    execute: async () => {},
    screenshot: async () => ({
      type: "screen-frame", sessionId, seq: 1, width: 1280, height: 900, format: "jpeg", dataBase64: "YWJj",
    }),
  });

  const managerStub = {
    publishSessionEvent: () => {},
    setComputerUseApprovalWaitingCheck: () => {},
  };
  const providers = {
    getAllProviders: () => [{
      id: "p",
      enabled: true,
      type: "openai-compatible",
      baseUrl: "https://127.0.0.1:9999/v1",
      models: ["m"],
    }],
  } as unknown as UnifiedProviderConfigService;
  let ensuredCalls = 0;
  let lazyCreated = false;
  const taskBotAccess = {
    ensureThreadSession: async (botId: string, threadId?: string) => {
      ensuredCalls++;
      if (botId === "missing-bot") {
        const err = new Error("not found") as Error & { statusCode: number };
        err.statusCode = 404;
        throw err;
      }
      if (botId === "lazy-bot") {
        lazyCreated = true;
        if (!store.getSessionById("taskbot-lazy-1")) {
          store.saveSession({ id: "taskbot-lazy-1", internalOrigin: "taskbot", title: "[智能体] 新建" } as RemoteSession);
        }
        return { botId, threadId: threadId ?? "primary", sessionId: "taskbot-lazy-1" };
      }
      return { botId, threadId: threadId ?? "primary", sessionId: "taskbot-sess-1" };
    },
    getThreadComputerUseSessionId: async (botId: string, threadId?: string) => {
      if (botId === "empty-bot") return { botId, threadId: threadId ?? "primary" };
      if (botId === "lazy-bot") return { botId, threadId: threadId ?? "primary", sessionId: lazyCreated ? "taskbot-lazy-1" : undefined };
      return { botId, threadId: threadId ?? "primary", sessionId: "taskbot-sess-1" };
    },
    findThreadBySessionId: (sid: string) => (
      sid === "taskbot-sess-1" ? { taskBotId: "bot-one", threadId: "primary" }
        : sid === "taskbot-lazy-1" ? { taskBotId: "lazy-bot", threadId: "primary" }
        : undefined
    ),
  };

  const gw = createGatewayComputerUse(
    config,
    backend,
    store,
    approvals,
    managerStub as never,
    providers,
    taskBotAccess,
  );
  const events: ComputerUseUpdatedEvent[] = [];
  const off = gw.onUpdated((evt) => events.push(evt));

  const call = async (pathname: string, method = "GET", body?: unknown) => {
    const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)]) as unknown as GatewayHttpRequestContext["req"];
    req.headers = { host: "127.0.0.1" };
    const headers: Record<string, string> = {};
    let status = 0;
    let data = "";
    const res = {
      setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; },
      writeHead: (s: number, h?: Record<string, string>) => { status = s; Object.assign(headers, h); },
      end: (d: string) => { data = d; },
    } as unknown as GatewayHttpRequestContext["res"];
    const requestUrl = new URL(pathname, "http://127.0.0.1");
    await gw.handle({
      req,
      res,
      pathname: requestUrl.pathname,
      method,
      authorizedAsUser: true,
      authorizedAsBoard: false,
      url: pathname,
      requestUrl,
    });
    return { status, body: JSON.parse(data), headers };
  };

  try {
    // 1) botgroup / schedule 严格拒绝 (404)
    for (const forbiddenId of ["botgroup-sess-1", "schedule-sess-1"]) {
      const res = await call("/computer-use/sessions", "POST", {
        gatewaySessionId: forbiddenId, prompt: "test", providerId: "p", model: "m",
        networkPolicy: { allowedHosts: [] }, persistentBrowserSpaceId: null,
      });
      assert.equal(res.status, 404);
    }

    // 2) gatewaySessionId 与 taskBotId 互斥校验
    const conflict = await call("/computer-use/sessions", "POST", {
      gatewaySessionId: "taskbot-sess-1", taskBotId: "bot-one", prompt: "test", providerId: "p", model: "m",
      networkPolicy: { allowedHosts: [] }, persistentBrowserSpaceId: null,
    });
    assert.equal(conflict.status, 409);

    // 3) 只读 /active 查询空智能体不触发懒创建，返回 200 { session: null }
    const emptyActive = await call("/computer-use/sessions/active?taskBotId=empty-bot&threadId=primary");
    assert.equal(emptyActive.status, 200);
    assert.equal(emptyActive.body.session, null);
    assert.equal(ensuredCalls, 0);

    // 4) 未创建会话的空智能体通过 taskBotId 创建，自动调用 ensureThreadSession 并广播脱敏事件
    const created = await call("/computer-use/sessions", "POST", {
      taskBotId: "lazy-bot", threadId: "primary", prompt: "打开首页", providerId: "p", model: "m",
      networkPolicy: { allowedHosts: [] }, persistentBrowserSpaceId: null,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.gatewaySessionId, "taskbot-lazy-1");
    assert.equal(ensuredCalls, 1);

    const active = await call("/computer-use/sessions/active?taskBotId=lazy-bot");
    assert.equal(active.status, 200);
    assert.equal(active.body.session?.sessionId, created.body.sessionId);

    const activeByGateway = await call("/computer-use/sessions/active?gatewaySessionId=taskbot-lazy-1");
    assert.equal(activeByGateway.status, 200);
    assert.equal(activeByGateway.body.session?.sessionId, created.body.sessionId);

    const ownerHash = createHash("sha256").update("admin").digest("hex");
    assert.ok(ownerHash.length > 0);
    const take = await call(`/computer-use/sessions/${created.body.sessionId}/start`, "POST");
    assert.equal(take.status, 200);
    assert.ok(events.some((e) =>
      e.type === "computer-use-updated"
      && e.payload.taskBotId === "lazy-bot"
      && e.payload.threadId === "primary"
      && e.payload.snapshot.status === "agent_running"));
    assert.ok(!JSON.stringify(events).includes("leaseId"));

    // 5) 停止后 /active 返回 null
    await call(`/computer-use/sessions/${created.body.sessionId}/stop`, "POST");
    const afterStop = await call("/computer-use/sessions/active?taskBotId=lazy-bot");
    assert.equal(afterStop.status, 200);
    assert.equal(afterStop.body.session, null);
  } finally {
    off();
    await backend.shutdown();
  }
});
