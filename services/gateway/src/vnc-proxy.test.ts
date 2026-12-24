import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { Readable } from "node:stream";
import { WebSocket } from "ws";
import { ApprovalStore } from "./approval-store.js";
import { loadGatewayConfig } from "./config.js";
import { ComputerUseService } from "./computer-use/computer-use-service.js";
import { createComputerUseRoutes } from "./routes/computer-use-routes.js";
import type { GatewayHttpRequestContext } from "./routes/gateway-route-context.js";
import { SessionStore } from "./session-store.js";
import type { RemoteSession } from "./session.js";
import { VmAgentServer } from "./vm/agent-server.js";
import { serveStdio } from "./vm/guest-stdio.js";
import { GuestX11BrowserDriver } from "./vm/guest-x11-driver.js";
import { RfbInputGate } from "./vm/rfb-input-gate.js";
import { FixedRemoteVmLeaseProvider, RemoteVmRuntime } from "./vm/remote-vm-runtime.js";
import { clearRemoteVmProfile } from "./vm/ssh-vm-agent-transport.js";
import type { VmRuntime } from "./vm/vm-runtime.js";
import { VmStreamService } from "./vm/vm-stream-service.js";
import { attachVmStreamWebSocket } from "./vm/vm-stream-websocket.js";
import { VncProxyService } from "./vm/vnc-proxy-service.js";

function encodeSetEncodings(encodings: number[]): Buffer {
  const buf = Buffer.alloc(4 + encodings.length * 4);
  buf[0] = 2;
  buf[1] = 0;
  buf.writeUInt16BE(encodings.length, 2);
  encodings.forEach((enc, i) => buf.writeInt32BE(enc, 4 + i * 4));
  return buf;
}

function encodeClientCutText(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  const buf = Buffer.alloc(8 + payload.length);
  buf[0] = 6;
  buf.writeUInt32BE(payload.length, 4);
  payload.copy(buf, 8);
  return buf;
}

function encodeServerCutText(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  const buf = Buffer.alloc(8 + payload.length);
  buf[0] = 3;
  buf.writeUInt32BE(payload.length, 4);
  payload.copy(buf, 8);
  return buf;
}

function encodeZrleUpdate(x: number, y: number, w: number, h: number, compressed: Buffer): Buffer {
  const buf = Buffer.alloc(4 + 12 + 4 + compressed.length);
  buf[0] = 0; // FramebufferUpdate
  buf.writeUInt16BE(1, 2); // 1 rect
  buf.writeUInt16BE(x, 4);
  buf.writeUInt16BE(y, 6);
  buf.writeUInt16BE(w, 8);
  buf.writeUInt16BE(h, 10);
  buf.writeInt32BE(16, 12); // ZRLE
  buf.writeUInt32BE(compressed.length, 16);
  compressed.copy(buf, 20);
  return buf;
}

test("RfbInputGate 正确处理分包/粘包、强制共享、只读拦截输入、全态拦截剪贴板与拒绝 SetDesktopSize", () => {
  let allowed = false;
  const gate = new RfbInputGate({ isControlAllowed: () => allowed });

  // 握手：版本(12B) + Security=None(0x01) + ClientInit=0x00(强制改写0x01)
  const handshake = Buffer.concat([
    Buffer.from("RFB 003.008\n", "ascii"),
    Buffer.from([0x01]),
    Buffer.from([0x00]),
  ]);
  const forwardedHandshake: Buffer[] = [];
  for (let i = 0; i < handshake.length; i += 2) {
    const res = gate.feedClientBytes(handshake.subarray(i, i + 2));
    assert.equal(res.disconnectReason, undefined);
    forwardedHandshake.push(...res.forward);
  }
  const mergedHs = Buffer.concat(forwardedHandshake);
  assert.equal(mergedHs.subarray(0, 12).toString("ascii"), "RFB 003.008\n");
  assert.equal(mergedHs[12], 0x01);
  assert.equal(mergedHs[13], 0x01, "ClientInit 必须强制改为 shared=true");

  // 白名单放行与编码清洗（过滤 -258 QEMUExtendedKeyEvent）、非授权 KeyEvent/PointerEvent 硬丢弃、ClientCutText 永远丢弃
  const setEnc = encodeSetEncodings([16, -258, 1, 0]);
  const fbur = Buffer.from([3, 0, 0, 0, 0, 0, 5, 0, 3, 132]); // 10B
  const keyEvent = Buffer.from([4, 1, 0, 0, 0, 0, 0, 65]); // 8B
  const pointerEvent = Buffer.from([5, 1, 0, 100, 0, 200]); // 6B
  const cutText = encodeClientCutText("secret-clipboard");

  const readOnlyBatch = Buffer.concat([setEnc, keyEvent, cutText, pointerEvent, fbur]);
  const roOut: Buffer[] = [];
  let roRefresh = false;
  // 按奇数长度切分测试粘包/拆包
  for (let i = 0; i < readOnlyBatch.length; i += 3) {
    const r = gate.feedClientBytes(readOnlyBatch.subarray(i, i + 3));
    assert.equal(r.disconnectReason, undefined);
    if (r.refreshLease) roRefresh = true;
    roOut.push(...r.forward);
  }
  assert.equal(roRefresh, false);
  const roCombined = Buffer.concat(roOut);
  assert.deepEqual(roCombined, Buffer.concat([encodeSetEncodings([16, 1, 0]), fbur]));

  // 切入 user_control + 持租约：KeyEvent/PointerEvent 放行且 refreshLease=true，但 ClientCutText 依然硬丢弃
  allowed = true;
  const ctrlRes = gate.feedClientBytes(Buffer.concat([keyEvent, cutText, pointerEvent]));
  assert.equal(ctrlRes.disconnectReason, undefined);
  assert.equal(ctrlRes.refreshLease, true);
  assert.deepEqual(Buffer.concat(ctrlRes.forward), Buffer.concat([keyEvent, pointerEvent]));

  // SetDesktopSize (251) 触发断连；非 0x01 SecuritySelection 触发断连
  const badRes = gate.feedClientBytes(Buffer.from([251, 0, 3, 32, 3, 132]));
  assert.match(badRes.disconnectReason ?? "", /disallowed_c2s_message_251/);

  const badAuthGate = new RfbInputGate({ isControlAllowed: () => false });
  const badAuthRes = badAuthGate.feedClientBytes(Buffer.concat([Buffer.from("RFB 003.008\n"), Buffer.from([0x02])]));
  assert.equal(badAuthRes.disconnectReason, "unsupported_security_type");
});

test("RfbInputGate S2C 严格分帧流式透传 FramebufferUpdate/Bell 并硬过滤 ServerCutText(type=3)", () => {
  const gate = new RfbInputGate({ isControlAllowed: () => false });
  const serverInit = Buffer.alloc(24 + 4);
  serverInit.writeUInt16BE(1280, 0);
  serverInit.writeUInt16BE(900, 2);
  serverInit[4] = 32; // bpp
  serverInit.writeUInt32BE(4, 20);
  Buffer.from("QEMU").copy(serverInit, 24);

  const s2cHandshake = Buffer.concat([
    Buffer.from("RFB 003.008\n", "ascii"),
    Buffer.from([1, 1]), // security types: 1 -> None
    Buffer.from([0, 0, 0, 0]), // SecurityResult OK
    serverInit,
  ]);
  const hsOut: Buffer[] = [];
  for (let i = 0; i < s2cHandshake.length; i += 5) {
    const r = gate.feedServerBytes(s2cHandshake.subarray(i, i + 5));
    assert.equal(r.disconnectReason, undefined);
    hsOut.push(...r.forward);
  }
  assert.deepEqual(Buffer.concat(hsOut), s2cHandshake);

  const update1 = encodeZrleUpdate(0, 0, 32, 32, Buffer.from([1, 2, 3, 4, 5]));
  const cut = encodeServerCutText("leaked-host-or-vm-clipboard");
  const bell = Buffer.from([2]);
  const stream = Buffer.concat([update1, cut, bell, cut]);
  const msgOut: Buffer[] = [];
  for (let i = 0; i < stream.length; i += 3) {
    const r = gate.feedServerBytes(stream.subarray(i, i + 3));
    assert.equal(r.disconnectReason, undefined);
    msgOut.push(...r.forward);
  }
  assert.deepEqual(Buffer.concat(msgOut), Buffer.concat([update1, bell]));
});

test("Binary WS /vnc + POST /vnc/bind-lease + VNC 活跃停用 JPEG 抓图 + 数量上限与释放瞬断控制", async () => {
  const store = new SessionStore([{ id: "gw-1", title: "会话" } as RemoteSession]);
  const approvals = new ApprovalStore();
  let screenshotCalls = 0;
  let capturedSshChild: (EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; killedSignals: string[]; exitCode: number | null; signalCode: null; kill: (sig?: string) => boolean }) | undefined;
  const spawnedChildren: Array<{ kill: (sig?: string) => boolean; stdin: PassThrough; stdout: PassThrough }> = [];

  const runtime: VmRuntime = {
    capabilities: async () => ({
      available: true, backend: "remote", maxConcurrent: 2, transport: "ssh-stdio",
      vncAvailable: true, persistentProfile: true,
    }),
    create: async () => ({ id: "vm-1", status: "created", persistent: false }),
    start: async (id) => ({ id, status: "running", persistent: false }),
    pause: async () => {},
    resume: async () => {},
    stop: async () => {},
    destroy: async () => {},
  };
  const service = new ComputerUseService({
    runtime,
    enabled: true,
    limits: { maxConcurrent: 2, memoryMiB: 2048, cpus: 2, diskGiB: 10, taskTimeoutMs: 600_000, maxActions: 50, actionTimeoutMs: 5000, idleTimeoutMs: 60_000 },
    store,
    approvals,
    canAccess: (owner, id) => owner === "owner-1" && id === "gw-1",
    executorFactory: async (_vm, sid) => ({
      health: async () => true,
      execute: async () => {},
      screenshot: async () => {
        screenshotCalls += 1;
        return { type: "screen-frame", sessionId: sid, seq: screenshotCalls, width: 1280, height: 900, format: "jpeg", dataBase64: "YWJj" };
      },
    }),
    publisher: { emitApprovalRequested: () => {}, emitApprovalResolved: () => {} },
    onCleanupFailure: () => {},
  });

  const caps = await service.capabilities();
  assert.equal(caps.vncAvailable, true);
  assert.equal(caps.persistentProfile, true);
  assert.equal(caps.streamTransport, "vnc");

  const created = await service.create("owner-1", {
    gatewaySessionId: "gw-1", mode: "manual", networkPolicy: { allowedHosts: [] }, persistentBrowserSpaceId: null,
  });
  await service.start("owner-1", created.sessionId);

  let vncProxy!: VncProxyService;
  const streams = new VmStreamService(service, Date.now, (taskId) => vncProxy.hasActiveConnection(taskId));
  const writtenToSsh: Buffer[] = [];
  vncProxy = new VncProxyService(service, {
    getSshOptions: () => ({ host: "198.51.100.32", user: "browser", port: 22, identityFile: "/tmp/id", knownHostsFile: "/tmp/kh" }),
    spawnBridge: async () => {
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        exitCode: null as number | null,
        signalCode: null,
        killedSignals: [] as string[],
        kill(sig = "SIGTERM") {
          this.killedSignals.push(sig);
          this.exitCode = 0;
          this.emit("close", 0);
          return true;
        },
      });
      child.stdin.on("data", (chunk: Buffer) => writtenToSsh.push(chunk));
      capturedSshChild = child;
      spawnedChildren.push(child);
      return child as unknown as import("node:child_process").ChildProcessWithoutNullStreams;
    },
  });

  const cfg = { ...loadGatewayConfig({}), authToken: "secret-token", authUsername: "admin" };
  const routeHandler = createComputerUseRoutes(service, streams, () => "owner-1", vncProxy);
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const handled = await routeHandler({
      req, res, pathname: reqUrl.pathname, method: req.method ?? "GET",
      authorizedAsUser: true, authorizedAsBoard: false, url: req.url ?? "/", requestUrl: reqUrl,
    });
    if (!handled) res.writeHead(404).end();
  });
  const closeWs = attachVmStreamWebSocket(server, cfg, "owner-1", service, streams, vncProxy);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;

  try {
    // 1. 严禁 WS URL 携带 leaseId
    const rejectedWs = new WebSocket(`ws://127.0.0.1:${port}/computer-use/sessions/${created.sessionId}/vnc?leaseId=bad`, "binary", {
      headers: { Authorization: "Bearer secret-token" },
    });
    await new Promise<void>((resolve) => {
      rejectedWs.once("error", () => resolve());
      rejectedWs.once("close", () => resolve());
    });

    // 2. 连入 /stream 后再连入 /vnc：pump() 应停止截图
    const streamWs = new WebSocket(`ws://127.0.0.1:${port}/computer-use/sessions/${created.sessionId}/stream`, {
      headers: { Authorization: "Bearer secret-token" },
    });
    await new Promise<void>((r) => streamWs.once("open", () => r()));

    const vncWs = new WebSocket(`ws://127.0.0.1:${port}/computer-use/sessions/${created.sessionId}/vnc`, "binary", {
      headers: { Authorization: "Bearer secret-token" },
    });
    await new Promise<void>((r) => vncWs.once("open", () => r()));
    await new Promise((r) => setTimeout(r, 20));
    const shotsBeforePump = screenshotCalls;
    await streams.pump();
    assert.equal(screenshotCalls, shotsBeforePump, "活跃 VNC 存在时 pump 必须跳过 JPEG 抓图");

    // 单会话上限 2：第 2 条成功，第 3 条被拒
    const vncWs2 = new WebSocket(`ws://127.0.0.1:${port}/computer-use/sessions/${created.sessionId}/vnc`, "binary", {
      headers: { Authorization: "Bearer secret-token" },
    });
    await new Promise<void>((r) => vncWs2.once("open", () => r()));
    const vncWs3 = new WebSocket(`ws://127.0.0.1:${port}/computer-use/sessions/${created.sessionId}/vnc`, "binary", {
      headers: { Authorization: "Bearer secret-token" },
    });
    await new Promise<void>((resolve) => {
      vncWs3.once("error", () => resolve());
      vncWs3.once("close", () => resolve());
    });

    // 3. 只读态拦截 KeyEvent；接管并 /vnc/bind-lease 后放行；release 后秒切只读
    const callApi = async (pathname: string, body?: unknown) => {
      const r = await fetch(`http://127.0.0.1:${port}${pathname}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, body: await r.json() as Record<string, unknown> };
    };

    vncWs2.send(Buffer.concat([Buffer.from("RFB 003.008\n"), Buffer.from([0x01, 0x01])]), { binary: true });
    await new Promise((r) => setTimeout(r, 20));
    const beforeKeyLen = Buffer.concat(writtenToSsh).length;
    const key = Buffer.from([4, 1, 0, 0, 0, 0, 0, 97]);
    vncWs2.send(key, { binary: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(Buffer.concat(writtenToSsh).length, beforeKeyLen, "只读态 KeyEvent 不可到达 SSH");

    const take = await callApi(`/computer-use/sessions/${created.sessionId}/takeover`);
    assert.equal(take.status, 200);
    const leaseId = (take.body.lease as { leaseId: string }).leaseId;
    const bind = await callApi(`/computer-use/sessions/${created.sessionId}/vnc/bind-lease`, { leaseId });
    assert.equal(bind.status, 200);
    assert.equal(bind.body.bound, true);

    vncWs2.send(key, { binary: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(Buffer.concat(writtenToSsh).length, beforeKeyLen + key.length, "绑定租约后 KeyEvent 应放行");

    const rel = await callApi(`/computer-use/sessions/${created.sessionId}/lease/release`, { leaseId });
    assert.equal(rel.status, 200);
    const afterRelLen = Buffer.concat(writtenToSsh).length;
    vncWs2.send(key, { binary: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(Buffer.concat(writtenToSsh).length, afterRelLen, "release 后应秒切只读拦下后续输入");

    // 关闭 VNC 后：SSH 子进程被回收，且 pump() 自动恢复 JPEG 抓图
    vncWs.close();
    vncWs2.close();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(capturedSshChild && capturedSshChild.killedSignals.length >= 1);
    const shotsAfterClose = screenshotCalls;
    await streams.pump();
    assert.equal(screenshotCalls, shotsAfterClose + 1);

    // 4. 客户端携带 ?vncConnectionId=<id> 建连并精准绑定租约，冲突或非法 ID 安全回退 randomUUID()
    const customVncId = "vnc_client_12345";
    const vncWsCustom = new WebSocket(
      `ws://127.0.0.1:${port}/computer-use/sessions/${created.sessionId}/vnc?vncConnectionId=${customVncId}`,
      "binary",
      { headers: { Authorization: "Bearer secret-token" } },
    );
    await new Promise<void>((r) => vncWsCustom.once("open", () => r()));
    const vncWsDup = new WebSocket(
      `ws://127.0.0.1:${port}/computer-use/sessions/${created.sessionId}/vnc?vncConnectionId=${customVncId}`,
      "binary",
      { headers: { Authorization: "Bearer secret-token" } },
    );
    await new Promise<void>((r) => vncWsDup.once("open", () => r()));

    vncWsCustom.send(Buffer.concat([Buffer.from("RFB 003.008\n"), Buffer.from([0x01, 0x01])]), { binary: true });
    await new Promise((r) => setTimeout(r, 20));
    const take2 = await callApi(`/computer-use/sessions/${created.sessionId}/takeover`);
    assert.equal(take2.status, 200);
    const leaseId2 = (take2.body.lease as { leaseId: string }).leaseId;
    const bindCustom = await callApi(`/computer-use/sessions/${created.sessionId}/vnc/bind-lease`, {
      leaseId: leaseId2,
      vncConnectionId: customVncId,
    });
    assert.equal(bindCustom.status, 200);
    assert.equal(bindCustom.body.bound, true);
    assert.equal(bindCustom.body.vncConnectionId, customVncId);

    const beforeInputLen = Buffer.concat(writtenToSsh).length;
    const pointer = Buffer.from([5, 1, 0, 120, 0, 240]);
    vncWsCustom.send(Buffer.concat([key, pointer]), { binary: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      Buffer.concat(writtenToSsh).length,
      beforeInputLen + key.length + pointer.length,
      "携带 ?vncConnectionId 绑定租约后 KeyEvent 与 PointerEvent 均应放行",
    );

    const rel2 = await callApi(`/computer-use/sessions/${created.sessionId}/lease/release`, { leaseId: leaseId2 });
    assert.equal(rel2.status, 200);
    vncWsCustom.close();
    vncWsDup.close();
    await new Promise((r) => setTimeout(r, 30));
    streamWs.close();
  } finally {
    await closeWs();
    await service.shutdown();
    server.closeAllConnections?.();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("TaskBot 自动派生持久化登录态、支持 incognito、清空登录态 409 冲突保护与来宾防穿越锁清理", async () => {
  const store = new SessionStore([
    { id: "bot-sess-1", internalOrigin: "taskbot", title: "[智能体]" } as RemoteSession,
    { id: "user-sess-1", title: "普通会话" } as RemoteSession,
  ]);
  const approvals = new ApprovalStore();
  const executorArgs: Array<{ persistentBrowserSpaceId?: string; incognito?: boolean } | undefined> = [];
  const clearedSpaces: string[] = [];

  const service = new ComputerUseService({
    runtime: {
      capabilities: async () => ({ available: true, backend: "remote", maxConcurrent: 2, transport: "ssh-stdio", vncAvailable: true, persistentProfile: true }),
      create: async () => ({ id: "vm-1", status: "created", persistent: false }),
      start: async (id) => ({ id, status: "running", persistent: false }),
      pause: async () => {}, resume: async () => {}, stop: async () => {}, destroy: async () => {},
    },
    enabled: true,
    limits: { maxConcurrent: 2, memoryMiB: 2048, cpus: 2, diskGiB: 10, taskTimeoutMs: 600_000, maxActions: 50, actionTimeoutMs: 5000, idleTimeoutMs: 60_000 },
    store,
    approvals,
    canAccess: (o, id) => o === "owner-1" && Boolean(store.getSessionById(id)),
    resolveTaskBotSession: async (botId) => ({ botId, threadId: "primary", sessionId: "bot-sess-1" }),
    getTaskBotSessionId: async (botId) => ({ botId, threadId: "primary", sessionId: "bot-sess-1" }),
    clearPersistentProfile: async (spaceId) => { clearedSpaces.push(spaceId); },
    executorFactory: async (_vm, sid, opts) => {
      executorArgs.push(opts);
      return {
        health: async () => true, execute: async () => {},
        screenshot: async () => ({ type: "screen-frame", sessionId: sid, seq: 1, width: 1280, height: 900, format: "jpeg", dataBase64: "YWJj" }),
      };
    },
    publisher: { emitApprovalRequested: () => {}, emitApprovalResolved: () => {} },
    onCleanupFailure: () => {},
  });

  const streams = new VmStreamService(service);
  const routes = createComputerUseRoutes(service, streams, () => "owner-1");
  const httpCall = async (method: string, pathname: string, body?: unknown) => {
    const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)]) as unknown as GatewayHttpRequestContext["req"];
    req.headers = { host: "127.0.0.1" };
    let status = 0; let data = "";
    const res = {
      setHeader: () => {},
      writeHead: (s: number) => { status = s; },
      end: (d: string) => { data = d; },
    } as unknown as GatewayHttpRequestContext["res"];
    await routes({
      req, res, pathname, method, authorizedAsUser: true, authorizedAsBoard: false,
      url: pathname, requestUrl: new URL(`http://127.0.0.1${pathname}`),
    });
    return { status, body: JSON.parse(data) as Record<string, unknown> };
  };

  try {
    // 1. TaskBot 默认派生 bot-alpha，运行中清空登录态返回 409 COMPUTER_USE_BUSY
    const botCreate = await httpCall("POST", "/computer-use/sessions", {
      taskBotId: "alpha", mode: "manual", networkPolicy: { allowedHosts: [] }, persistentBrowserSpaceId: null,
    });
    assert.equal(botCreate.status, 201);
    assert.equal(executorArgs.at(-1)?.persistentBrowserSpaceId, "bot-alpha");
    assert.equal(executorArgs.at(-1)?.incognito, undefined);

    const busyClear = await httpCall("DELETE", "/computer-use/taskbots/alpha/browser-state");
    assert.equal(busyClear.status, 409);
    assert.equal(busyClear.body.error, "COMPUTER_USE_BUSY");

    await httpCall("DELETE", `/computer-use/sessions/${botCreate.body.sessionId}`);
    const okClear = await httpCall("DELETE", "/computer-use/taskbots/alpha/browser-state");
    assert.equal(okClear.status, 200);
    assert.deepEqual(clearedSpaces, ["bot-alpha"]);

    // 2. incognito: true 忽略持久化目录
    const incogCreate = await httpCall("POST", "/computer-use/sessions", {
      taskBotId: "alpha", mode: "manual", incognito: true, networkPolicy: { allowedHosts: [] }, persistentBrowserSpaceId: null,
    });
    assert.equal(incogCreate.status, 201);
    assert.equal(executorArgs.at(-1)?.persistentBrowserSpaceId, undefined);
    assert.equal(executorArgs.at(-1)?.incognito, true);

    // 3. 普通会话不派生持久化目录
    const userCreate = await httpCall("POST", "/computer-use/sessions", {
      gatewaySessionId: "user-sess-1", mode: "manual", networkPolicy: { allowedHosts: [] }, persistentBrowserSpaceId: null,
    });
    assert.equal(userCreate.status, 201);
    assert.equal(executorArgs.at(-1)?.persistentBrowserSpaceId, undefined);
  } finally {
    await service.shutdown();
  }

  // 4. RemoteVmRuntime capabilities 透传 + VmAgentServer & GuestX11BrowserDriver 防穿越/锁清理/保留持久目录
  const remote = new RemoteVmRuntime({
    provider: new FixedRemoteVmLeaseProvider("rcodex-chrome", async () => ({
      available: true, vnc: true, persistentProfile: true,
    })),
    agent: { host: "198.51.100.32", user: "browser", port: 22, identityFile: "/tmp/k", knownHostsFile: "/tmp/h" },
  });
  const remoteCaps = await remote.capabilities();
  assert.equal(remoteCaps.vncAvailable, true);
  assert.equal(remoteCaps.persistentProfile, true);

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-profiles-test-"));
  const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-outside-"));
  try {
    // 符号链接与路径穿越均拒绝
    await fs.symlink(outsideDir, path.join(tmpRoot, "bot-sym"));
    const makeDriver = (spawnArgsOut: string[][]) => {
      let fakeChrome: { exitCode: number | null; signalCode: null; pid: number; kill: (sig?: NodeJS.Signals) => boolean } | undefined;
      return new GuestX11BrowserDriver({
        profilesRoot: tmpRoot,
        preferredBinary: "/usr/bin/google-chrome",
        hasRunningBrowserForDir: async () => false,
        canExecute: async (candidate) => candidate !== "/usr/bin/wmctrl",
        killProcessGroupFn: (_pgid, sig) => { fakeChrome?.kill(sig); },
        spawnProcess: (cmd, args) => {
          if (cmd.includes("google-chrome")) {
            spawnArgsOut.push(args);
            const child = Object.assign(new EventEmitter(), {
              exitCode: null as number | null, signalCode: null, pid: 4242,
              kill() {
                if (this.exitCode === null) {
                  this.exitCode = 0;
                  this.emit("exit", 0);
                }
                return true;
              },
            });
            fakeChrome = child;
            queueMicrotask(() => child.emit("spawn"));
            return child as unknown as import("node:child_process").ChildProcess;
          }
          const tool = Object.assign(new EventEmitter(), {
            stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null as number | null, signalCode: null,
            kill() { return true; },
          });
          queueMicrotask(() => {
            tool.stdout.end(args.includes("getdisplaygeometry") ? "1280 900\n" : "1001\n");
            tool.exitCode = 0;
            tool.emit("close", 0);
          });
          return tool as unknown as import("node:child_process").ChildProcess;
        },
      });
    };

    const symDriver = makeDriver([]);
    await assert.rejects(() => symDriver.initialize("https://example.org", { persistentBrowserSpaceId: "bot-sym" }));

    const agentServer = new VmAgentServer({
      health: async () => true, execute: async () => null, stop: async () => {},
    }, { width: 1280, height: 900 }, Date.now, "ssh-stdio");
    await assert.rejects(() => agentServer.handle({
      version: 1, type: "bind", sessionId: "sess-1", token: "a".repeat(43),
      expiresAt: Date.now() + 60_000, persistentBrowserSpaceId: "../escape",
    }));

    // 预置残留 SingletonLock（悬空 symlink）应安全清理，且 stop 后持久化目录不删除
    const botProfileDir = path.join(tmpRoot, "bot-real");
    await fs.mkdir(botProfileDir, { recursive: true, mode: 0o700 });
    await fs.symlink("host-99999", path.join(botProfileDir, "SingletonLock"));
    await fs.writeFile(path.join(botProfileDir, "Cookies"), "keep-me", "utf8");

    const chromeArgs: string[][] = [];
    const realDriver = makeDriver(chromeArgs);
    await realDriver.initialize("https://example.org", { persistentBrowserSpaceId: "bot-real" });
    await realDriver.stop();

    await assert.rejects(() => fs.lstat(path.join(botProfileDir, "SingletonLock")), /ENOENT/);
    assert.equal(await fs.readFile(path.join(botProfileDir, "Cookies"), "utf8"), "keep-me");
    assert.ok(chromeArgs[0].includes(`--user-data-dir=${await fs.realpath(botProfileDir)}`));
    assert.ok(!chromeArgs[0].includes("--incognito"));

    // 无痕模式传 --incognito 且 stop 后清理临时目录
    const incogArgs: string[][] = [];
    const incogDriver = makeDriver(incogArgs);
    await incogDriver.initialize("https://example.org", { persistentBrowserSpaceId: "bot-real", incognito: true });
    const incogUserDir = incogArgs[0].find((a) => a.startsWith("--user-data-dir="))!.slice("--user-data-dir=".length);
    await incogDriver.stop();
    await assert.rejects(() => fs.lstat(incogUserDir), /ENOENT/);
    assert.ok(incogArgs[0].includes("--incognito"));
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
    await fs.rm(outsideDir, { recursive: true, force: true });
  }
});

test("clearRemoteVmProfile 复用 --stdio 通道且来宾 clear-profile 校验防穿越/防软链/活进程保护并锁定单次会话", async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-clear-profile-"));
  const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-clear-outside-"));
  const idFile = path.join(tmpRoot, "id_ed25519");
  const knownHosts = path.join(tmpRoot, "known_hosts");
  await fs.writeFile(idFile, "dummy", { encoding: "utf8", mode: 0o600 });
  await fs.writeFile(knownHosts, "dummy", { encoding: "utf8", mode: 0o600 });
  await fs.chmod(idFile, 0o600);
  await fs.chmod(knownHosts, 0o600);

  try {
    // 1. Gateway 侧 clearRemoteVmProfile 通过 /usr/local/libexec/rcodex-vm-agent --stdio 对接真实 serveStdio + GuestX11BrowserDriver
    const profileDir = path.join(tmpRoot, "bot-alpha");
    await fs.mkdir(profileDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(profileDir, "Cookies"), "secret-cookie", "utf8");

    const sshCommands: string[][] = [];
    const driver = new GuestX11BrowserDriver({
      profilesRoot: tmpRoot,
      hasRunningBrowserForDir: async () => false,
    });

    await clearRemoteVmProfile(
      { host: "198.51.100.32", user: "browser", port: 22, identityFile: idFile, knownHostsFile: knownHosts },
      "bot-alpha",
      5000,
      ((_cmd: string, args: string[]) => {
        sshCommands.push(args);
        const stdin = new PassThrough();
        const stdout = new PassThrough();
        const stderr = new PassThrough();
        const child = Object.assign(new EventEmitter(), {
          stdin,
          stdout,
          stderr,
          exitCode: null as number | null,
          signalCode: null,
          kill() { this.exitCode = 1; this.emit("close", 1); return true; },
        });
        void serveStdio(stdin, stdout, driver).then(
          () => { child.exitCode = 0; child.emit("close", 0); },
          () => { child.exitCode = 1; child.emit("close", 1); },
        );
        return child as unknown as import("node:child_process").ChildProcessWithoutNullStreams;
      }) as unknown as typeof import("node:child_process").spawn,
    );

    assert.equal(sshCommands.length, 1);
    assert.ok(sshCommands[0].includes("--stdio"));
    assert.ok(!sshCommands[0].some((arg) => arg.includes("--clear-profile")));
    await assert.rejects(() => fs.lstat(profileDir), /ENOENT/);

    // 2. 来宾 clear-profile 校验：拒绝软链接、路径穿越与存活 Chrome 占用，并在单次 clear-profile 后禁止继续 bind
    await fs.symlink(outsideDir, path.join(tmpRoot, "bot-sym"));
    await fs.mkdir(path.join(tmpRoot, "bot-busy"), { recursive: true, mode: 0o700 });

    const busyDriver = new GuestX11BrowserDriver({
      profilesRoot: tmpRoot,
      hasRunningBrowserForDir: async (dir) => dir.endsWith("/bot-busy"),
    });
    const busyServer = new VmAgentServer(busyDriver, { width: 1280, height: 900 }, Date.now, "ssh-stdio");
    await assert.rejects(() => busyServer.handle({ version: 1, type: "clear-profile", persistentBrowserSpaceId: "bot-busy" }));

    const symServer = new VmAgentServer(driver, { width: 1280, height: 900 }, Date.now, "ssh-stdio");
    await assert.rejects(() => symServer.handle({ version: 1, type: "clear-profile", persistentBrowserSpaceId: "bot-sym" }));

    const escServer = new VmAgentServer(driver, { width: 1280, height: 900 }, Date.now, "ssh-stdio");
    await assert.rejects(() => escServer.handle({ version: 1, type: "clear-profile", persistentBrowserSpaceId: "../escape" }));

    // 幂等清理不存在目录后锁定通道，拒绝同一 stdio 连接继续 bind
    const onceServer = new VmAgentServer(driver, { width: 1280, height: 900 }, Date.now, "ssh-stdio");
    const res = await onceServer.handle({ version: 1, type: "clear-profile", persistentBrowserSpaceId: "bot-missing" });
    assert.deepEqual(res, { version: 1, type: "clear-profile", ok: true });
    await assert.rejects(() => onceServer.handle({
      version: 1, type: "bind", sessionId: "sess-1", token: "a".repeat(43), expiresAt: Date.now() + 60_000,
    }));
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
    await fs.rm(outsideDir, { recursive: true, force: true });
  }
});
