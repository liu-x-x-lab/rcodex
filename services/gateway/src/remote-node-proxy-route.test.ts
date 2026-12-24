import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { createRemoteNodeRoutes } from "./remote-nodes/remote-node-proxy-route.js";
import type { RemoteNodeTransport } from "./remote-nodes/remote-node-ssh.js";
import { RemoteNodeStore } from "./remote-nodes/remote-node-store.js";
import { RemoteNodeManager } from "./remote-nodes/remote-node-tunnel.js";
import { attachRemoteNodeWebSocketProxy } from "./remote-nodes/remote-node-websocket.js";

const LOCAL_TOKEN = "local-fixture-token";
const REMOTE_TOKEN = "remote-fixture-token";
const NODE_PATH = "/nodes/lab-node";

async function listen(server: http.Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return address.port;
}

async function startFixture(t: TestContext, upstreamListener: http.RequestListener = (_req, res) => res.end("ok")) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "rcodex-node-proxy-"));
  const upstream = http.createServer(upstreamListener);
  const upstreamPort = await listen(upstream);
  const exited = Promise.withResolvers<void>();
  const transport: RemoteNodeTransport = {
    async probe() { return { sshReachable: true, gatewayRunning: true, remoteHealthOk: true, missingDependencies: [], diagnostics: [] }; },
    async forward() { return { port: upstreamPort, exited: exited.promise, stop: async () => { exited.resolve(); } }; },
    async health() { return { latencyMs: 1, version: "2.0.0" }; },
    async verifyAuth() {},
    async start() { assert.fail("不应重复启动远端"); },
  };
  const store = new RemoteNodeStore(dir);
  const manager = new RemoteNodeManager({ transport });
  const node = store.create({ id: "lab-node", sshHost: "lab", remoteToken: REMOTE_TOKEN });
  const handler = createRemoteNodeRoutes({ store, manager, gatewayVersion: "2.0.0", readCandidates: async () => [] });
  const authorized = (req: http.IncomingMessage) => req.headers.authorization === `Bearer ${LOCAL_TOKEN}` ||
    new URL(req.url ?? "/", "http://localhost").searchParams.get("token") === LOCAL_TOKEN;
  const controller = http.createServer(async (req, res) => {
    const url = req.url ?? "/";
    const requestUrl = new URL(url, "http://localhost");
    if (!await handler({ req, res, url, requestUrl, pathname: requestUrl.pathname, method: req.method ?? "GET",
      authorizedAsUser: authorized(req), authorizedAsBoard: req.headers.authorization === "Bearer board-fixture-token" })) {
      res.writeHead(404).end();
    }
  });
  attachRemoteNodeWebSocketProxy(controller, manager, authorized);
  const controllerPort = await listen(controller);
  t.after(async () => {
    await manager.shutdown();
    await Promise.all([controller, upstream].map((server) => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    })));
    rmSync(dir, { recursive: true, force: true });
  });
  const request = (pathname: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${controllerPort}${pathname}`, {
    ...init, headers: { Authorization: `Bearer ${LOCAL_TOKEN}`, ...init.headers },
  });
  return { upstream, manager, node, request, controllerPort };
}

test("远程节点管理只对用户开放，摘要不返回令牌，拒绝递归与认证子路径", async (t) => {
  const { request } = await startFixture(t);
  assert.equal((await request("/nodes", { headers: { Authorization: "" } })).status, 401);
  assert.equal((await request("/nodes", { headers: { Authorization: "Bearer board-fixture-token" } })).status, 403);
  const payload = await (await request("/nodes")).text();
  assert.equal(JSON.parse(payload)[0].id, "local");
  assert.equal(payload.includes(REMOTE_TOKEN), false);
  assert.equal((await request(`${NODE_PATH}/api/sessions`)).status, 409);
  for (const subpath of ["/nodes/other/api/healthz", "/%6eodes/other/api/healthz"]) {
    const response = await request(`${NODE_PATH}/api${subpath}`);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "remote_node_nested_proxy_forbidden" });
  }
  assert.equal((await request(`${NODE_PATH}/api/auth%2flogin`, { method: "POST" })).status, 400);
  assert.equal((await request(`${NODE_PATH}/api/healthz`, { method: "POST", body: "{}" })).status, 409);
  const connect = await request(`${NODE_PATH}/connect`, { method: "POST" });
  assert.equal((await connect.json()).status, "connected");
  assert.equal((await request(NODE_PATH, { method: "DELETE" })).status, 200);
  assert.equal((await request(`${NODE_PATH}/api/sessions`)).status, 404);
});

test("HTTP 在请求结束前即可双向流式转发，替换认证并过滤逐跳头", { timeout: 4000 }, async (t) => {
  const firstUpload = Promise.withResolvers<Buffer>();
  const observed = Promise.withResolvers<{ headers: http.IncomingHttpHeaders; url?: string }>();
  const { controllerPort, manager, node } = await startFixture(t, (req, res) => {
    observed.resolve({ headers: req.headers, url: req.url });
    res.writeHead(206, { Connection: "x-hop-response", "X-Hop-Response": "ignored", "Set-Cookie": "remote=never-forward", "Content-Range": "bytes 0-1/2" });
    req.once("data", (chunk) => { firstUpload.resolve(chunk); res.write("first"); });
    req.once("end", () => res.end("last"));
  });
  await manager.connect(node);
  const upload = http.request({ hostname: "127.0.0.1", port: controllerPort, method: "POST", path: `${NODE_PATH}/api/files?token=${LOCAL_TOKEN}&id=7`,
    headers: { Cookie: "controller=never-forward", Connection: "x-hop-request", "X-Hop-Request": "ignored", Range: "bytes=0-1" } });
  t.after(() => upload.destroy());
  const responseReady = once(upload, "response");
  upload.write("first upload chunk");
  assert.equal((await firstUpload.promise).toString(), "first upload chunk");
  const [response] = await responseReady as [http.IncomingMessage];
  assert.equal(response.statusCode, 206);
  assert.equal(response.headers["x-rcodex-remote-response"], "1");
  assert.equal(response.headers["content-range"], "bytes 0-1/2");
  assert.equal(response.headers["x-hop-response"], undefined);
  assert.equal(response.headers["set-cookie"], undefined);
  const firstDownload = await once(response, "data");
  assert.equal(firstDownload[0].toString(), "first");
  const lastDownload = once(response, "data");
  upload.end("last chunk");
  assert.equal((await lastDownload)[0].toString(), "last");
  const { headers, url } = await observed.promise;
  assert.equal(headers.authorization, `Bearer ${REMOTE_TOKEN}`);
  assert.equal(headers["x-rcodex-remote-node"], "1");
  assert.equal(headers.cookie, undefined);
  assert.equal(headers["x-hop-request"], undefined);
  assert.equal(headers.range, "bytes=0-1");
  assert.equal(url, "/files?id=7");
});

test("客户端取消下载后终止上游连接，远端未授权响应有独立标记", { timeout: 4000 }, async (t) => {
  const upstreamClosed = Promise.withResolvers<void>();
  const { request, manager, node } = await startFixture(t, (req, res) => {
    if (req.url === "/unauthorized") { res.writeHead(401).end(); return; }
    res.once("close", upstreamClosed.resolve);
    res.write("partial download");
  });
  await manager.connect(node);
  const unauthorized = await request(`${NODE_PATH}/api/unauthorized`);
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get("x-rcodex-remote-response"), "1");
  const response = await request(`${NODE_PATH}/api/download`);
  await response.body?.cancel();
  await upstreamClosed.promise;
});

test("WebSocket 严格鉴权并双向转发文本和二进制帧，断连时关闭两端", { timeout: 4000 }, async (t) => {
  const { controllerPort, upstream, manager, node } = await startFixture(t);
  const remote = new WebSocketServer({ server: upstream });
  const remoteReady = once(remote, "connection");
  const url = `ws://127.0.0.1:${controllerPort}${NODE_PATH}/console-ws`;
  await assert.rejects(once(new WebSocket(url), "open"), /401/);
  await assert.rejects(once(new WebSocket(`${url}?token=${LOCAL_TOKEN}`), "open"), /409/);
  await manager.connect(node);
  const client = new WebSocket(`${url}?token=${LOCAL_TOKEN}&view=console`, "rcodex-test", { headers: { Cookie: "not-forwarded" } });
  t.after(() => client.terminate());
  await once(client, "open");
  assert.equal(client.protocol, "rcodex-test");
  const [remoteSocket, handshake] = await remoteReady as [WebSocket, http.IncomingMessage];
  assert.equal(handshake.url, "/console-ws?view=console");
  assert.equal(handshake.headers.authorization, `Bearer ${REMOTE_TOKEN}`);
  assert.equal(handshake.headers.cookie, undefined);
  const upload = once(remoteSocket, "message");
  client.send("client message");
  assert.deepEqual(await upload, [Buffer.from("client message"), false]);
  const download = once(client, "message");
  remoteSocket.send(Buffer.from([64, 32, 16]));
  assert.deepEqual(await download, [Buffer.from([64, 32, 16]), true]);
  const closed = Promise.all([once(client, "close"), once(remoteSocket, "close")]);
  await manager.disconnect(node.id);
  await closed;
  remote.close();
});

test("WebSocket 慢消费者的待发缓冲超过 8 MB 后被关闭", { timeout: 6000 }, async (t) => {
  const { controllerPort, upstream, manager, node } = await startFixture(t);
  const remote = new WebSocketServer({ server: upstream });
  const remoteReady = once(remote, "connection");
  await manager.connect(node);
  const client = new WebSocket(`ws://127.0.0.1:${controllerPort}${NODE_PATH}/ws?token=${LOCAL_TOKEN}`);
  t.after(() => { client.terminate(); remote.close(); });
  await once(client, "open");
  client.pause();
  const [remoteSocket] = await remoteReady as [WebSocket];
  const remoteClosed = once(remoteSocket, "close");
  const chunk = Buffer.alloc(4 * 1024 * 1024, 1);
  for (let index = 0; index < 8; index++) remoteSocket.send(chunk);
  await remoteClosed;
  client.resume();
});
