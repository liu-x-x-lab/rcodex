import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import test from "node:test";
import type WebSocket from "ws";
import {
  defaultReconnectDelay,
  GatewayRelayClient,
  forwardLoopbackHttp,
  type GatewayRelayClientConfig,
} from "./relay-client.js";

class FakeRelaySocket extends EventEmitter {
  static OPEN = 1;
  readyState = 1;
  bufferedAmount = 0;
  sent: Array<Record<string, unknown>> = [];
  closeCalls: Array<[number, string]> = [];
  terminated = false;
  send(raw: string) { this.sent.push(JSON.parse(raw) as Record<string, unknown>); }
  close(code: number, reason: string) { this.closeCalls.push([code, reason]); }
  terminate() {
    this.terminated = true;
    this.readyState = 3;
  }
}

class FakeLoopbackSocket extends EventEmitter {
  readyState = 0;
  sent: Array<{ data: Buffer; binary: boolean }> = [];
  closeCalls: Array<[number | undefined, string | undefined]> = [];
  send(data: Buffer, options: { binary?: boolean } = {}) {
    this.sent.push({ data, binary: options.binary === true });
  }
  close(code?: number, reason?: string) {
    this.closeCalls.push([code, reason]);
    this.readyState = 3;
  }
  terminate() { this.readyState = 3; }
}

test("Gateway Relay 客户端连接后注册并响应心跳", async () => {
  const socket = new FakeRelaySocket();
  const config = relayTestConfig();
  const client = new GatewayRelayClient(
    config,
    () => socket as unknown as WebSocket,
    () => 1,
  );
  client.start();
  socket.emit("open");
  assert.deepEqual(socket.sent[0], {
    version: 1,
    type: "gateway-register",
    payload: {
      gatewayId: "gw-1234567890abcdef",
      token: "gateway-token-value",
      gatewayVersion: "1.4.43",
      capabilities: ["http-chunked-v1", "http-inline-small-v1"],
    },
  });
  socket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "ping",
    payload: { timestamp: "2026-09-16T00:00:00.000Z" },
  })), false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(socket.sent[1]?.type, "pong");
  await client.stop();
});

test("Gateway Relay 建连开启 TCP_NODELAY 与 KeepAlive，静默心跳超时自动断线重连且首跳 200~400ms", async () => {
  for (let i = 0; i < 20; i += 1) {
    const first = defaultReconnectDelay(0, false);
    assert.ok(first >= 200 && first <= 400, `首跳重连超出 200~400ms: ${first}`);
  }
  const second = defaultReconnectDelay(1, false);
  assert.ok(second >= 1_000 && second <= 1_200, `第 2 次重连应为 1s 档: ${second}`);
  const third = defaultReconnectDelay(2, false);
  assert.ok(third >= 2_000 && third <= 2_400, `第 3 次重连应为 2s 档: ${third}`);
  assert.equal(defaultReconnectDelay(0, true), 60_000);

  let noDelayArg: boolean | undefined;
  let keepAliveArgs: [boolean | undefined, number | undefined] | undefined;
  const sockets: FakeRelaySocket[] = [];
  const client = new GatewayRelayClient(
    relayTestConfig(),
    () => {
      const s = new FakeRelaySocket() as FakeRelaySocket & {
        _socket?: {
          setNoDelay: (v?: boolean) => void;
          setKeepAlive: (e?: boolean, d?: number) => void;
        };
      };
      s._socket = {
        setNoDelay: (v) => { noDelayArg = v; },
        setKeepAlive: (e, d) => { keepAliveArgs = [e, d]; },
      };
      sockets.push(s);
      return s as unknown as WebSocket;
    },
    () => 20,
    undefined,
    { heartbeatTimeoutMs: 40, heartbeatCheckIntervalMs: 15 },
  );

  client.start();
  sockets[0]!.emit("open");
  assert.equal(noDelayArg, true);
  assert.deepEqual(keepAliveArgs, [true, 15_000]);

  sockets[0]!.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.getConnectionState(), "connected");

  // 静默超过 heartbeatTimeoutMs=40ms 后自动 terminate 并触发重连创建第 2 条 socket
  await waitFor(() => sockets[0]!.terminated && sockets.length >= 2);
  assert.equal(sockets[0]!.terminated, true);
  await client.stop();
});

test("Gateway Relay HTTP 转发固定访问 loopback 并保留鉴权", async () => {
  const received: Record<string, unknown> = {};
  const server = http.createServer((request, response) => {
    received.host = request.headers.host;
    received.authorization = request.headers.authorization;
    received.path = request.url;
    received.forwardedFor = request.headers["x-forwarded-for"];
    received.forwardedProto = request.headers["x-forwarded-proto"];
    received.forwardedPrefix = request.headers["x-forwarded-prefix"];
    received.forwardedPort = request.headers["x-forwarded-port"];
    received.forwarded = request.headers.forwarded;
    received.relayProxy = request.headers["x-rcodex-relay-proxy"];
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      received.body = Buffer.concat(chunks).toString();
      response.setHeader("content-type", "application/json");
      response.end('{"ok":true}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const response = await forwardLoopbackHttp({
    port: address.port,
    frame: {
      version: 1,
      type: "http-request",
      requestId: "request-12345678",
      payload: {
        method: "POST",
        path: "/sessions?limit=2",
        headers: {
          authorization: "Bearer gateway-token",
          host: "attacker.test",
          // Relay 已清洗并重写这些头；Gateway 只透传可信的几个。
          "x-forwarded-for": "203.0.113.9",
          "x-forwarded-proto": "https",
          "x-forwarded-prefix": "/gw-1234567890abcdef",
          "x-forwarded-port": "443",
          forwarded: "for=attacker",
        },
        bodyBase64: Buffer.from("{}").toString("base64"),
      },
    },
  });
  server.close();
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.toString(), '{"ok":true}');
  assert.equal(received.host, `127.0.0.1:${address.port}`);
  assert.equal(received.authorization, "Bearer gateway-token");
  assert.equal(received.path, "/sessions?limit=2");
  assert.equal(received.body, "{}");
  assert.equal(received.forwardedFor, "203.0.113.9");
  assert.equal(received.forwardedProto, "https");
  assert.equal(received.forwardedPrefix, "/gw-1234567890abcdef");
  assert.equal(received.forwardedPort, undefined);
  assert.equal(received.forwarded, undefined);
  assert.equal(received.relayProxy, "1");
});

test("Gateway Relay 在 loopback WebSocket 建立前保留文本帧类型", async () => {
  const relaySocket = new FakeRelaySocket();
  const loopbackSocket = new FakeLoopbackSocket();
  const client = new GatewayRelayClient(
    relayTestConfig(),
    () => relaySocket as unknown as WebSocket,
    () => 1,
    () => loopbackSocket as unknown as WebSocket,
  );
  client.start();
  relaySocket.emit("open");
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "stream-open",
    streamId: "stream-12345678",
    payload: { path: "/ws?token=test", headers: {} },
  })), false);
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "stream-data",
    streamId: "stream-12345678",
    payload: { binary: false, dataBase64: Buffer.from("hello").toString("base64") },
  })), false);
  await new Promise((resolve) => setImmediate(resolve));
  loopbackSocket.readyState = 1;
  loopbackSocket.emit("open");
  assert.equal(loopbackSocket.sent.length, 1);
  assert.equal(loopbackSocket.sent[0]?.data.toString(), "hello");
  assert.equal(loopbackSocket.sent[0]?.binary, false);
  await client.stop();
});

test("Gateway Relay 建连开启 TCP_NODELAY 与 KeepAlive，静默心跳超时自动断线重连且首跳 200~400ms", async () => {
  for (let i = 0; i < 20; i += 1) {
    const first = defaultReconnectDelay(0, false);
    assert.ok(first >= 200 && first <= 400, `首跳重连超出 200~400ms: ${first}`);
  }
  const second = defaultReconnectDelay(1, false);
  assert.ok(second >= 1_000 && second <= 1_200, `第 2 次重连应为 1s 档: ${second}`);
  const third = defaultReconnectDelay(2, false);
  assert.ok(third >= 2_000 && third <= 2_400, `第 3 次重连应为 2s 档: ${third}`);
  assert.equal(defaultReconnectDelay(0, true), 60_000);

  let noDelayArg: boolean | undefined;
  let keepAliveArgs: [boolean | undefined, number | undefined] | undefined;
  const sockets: FakeRelaySocket[] = [];
  const client = new GatewayRelayClient(
    relayTestConfig(),
    () => {
      const s = new FakeRelaySocket() as FakeRelaySocket & {
        _socket?: {
          setNoDelay: (v?: boolean) => void;
          setKeepAlive: (e?: boolean, d?: number) => void;
        };
      };
      s._socket = {
        setNoDelay: (v) => { noDelayArg = v; },
        setKeepAlive: (e, d) => { keepAliveArgs = [e, d]; },
      };
      sockets.push(s);
      return s as unknown as WebSocket;
    },
    () => 20,
    undefined,
    { heartbeatTimeoutMs: 40, heartbeatCheckIntervalMs: 15 },
  );

  client.start();
  sockets[0]!.emit("open");
  assert.equal(noDelayArg, true);
  assert.deepEqual(keepAliveArgs, [true, 15_000]);

  sockets[0]!.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.getConnectionState(), "connected");

  // 静默超过 heartbeatTimeoutMs=40ms 后自动 terminate 并触发重连创建第 2 条 socket
  await waitFor(() => sockets[0]!.terminated && sockets.length >= 2);
  assert.equal(sockets[0]!.terminated, true);
  await client.stop();
});

test("Gateway Relay 允许本机和远程节点的 Console WebSocket 转发到固定 loopback 路径", async () => {
  const relaySocket = new FakeRelaySocket();
  const openedUrls: string[] = [];
  const client = new GatewayRelayClient(
    relayTestConfig(),
    () => relaySocket as unknown as WebSocket,
    () => 1,
    (url) => {
      openedUrls.push(url);
      return new FakeLoopbackSocket() as unknown as WebSocket;
    },
  );
  client.start();
  relaySocket.emit("open");
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "stream-open",
    streamId: "console-stream-12345678",
    payload: { path: "/console-ws?token=test", headers: {} },
  })), false);
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "stream-open",
    streamId: "remote-node-stream-12345678",
    payload: { path: "/nodes/lab-node/console-ws?token=test", headers: {} },
  })), false);
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(openedUrls, [
    "ws://127.0.0.1:8787/console-ws?token=test",
    "ws://127.0.0.1:8787/nodes/lab-node/console-ws?token=test",
  ]);
  await client.stop();
});

test("Gateway Relay 建连开启 TCP_NODELAY 与 KeepAlive，静默心跳超时自动断线重连且首跳 200~400ms", async () => {
  for (let i = 0; i < 20; i += 1) {
    const first = defaultReconnectDelay(0, false);
    assert.ok(first >= 200 && first <= 400, `首跳重连超出 200~400ms: ${first}`);
  }
  const second = defaultReconnectDelay(1, false);
  assert.ok(second >= 1_000 && second <= 1_200, `第 2 次重连应为 1s 档: ${second}`);
  const third = defaultReconnectDelay(2, false);
  assert.ok(third >= 2_000 && third <= 2_400, `第 3 次重连应为 2s 档: ${third}`);
  assert.equal(defaultReconnectDelay(0, true), 60_000);

  let noDelayArg: boolean | undefined;
  let keepAliveArgs: [boolean | undefined, number | undefined] | undefined;
  const sockets: FakeRelaySocket[] = [];
  const client = new GatewayRelayClient(
    relayTestConfig(),
    () => {
      const s = new FakeRelaySocket() as FakeRelaySocket & {
        _socket?: {
          setNoDelay: (v?: boolean) => void;
          setKeepAlive: (e?: boolean, d?: number) => void;
        };
      };
      s._socket = {
        setNoDelay: (v) => { noDelayArg = v; },
        setKeepAlive: (e, d) => { keepAliveArgs = [e, d]; },
      };
      sockets.push(s);
      return s as unknown as WebSocket;
    },
    () => 20,
    undefined,
    { heartbeatTimeoutMs: 40, heartbeatCheckIntervalMs: 15 },
  );

  client.start();
  sockets[0]!.emit("open");
  assert.equal(noDelayArg, true);
  assert.deepEqual(keepAliveArgs, [true, 15_000]);

  sockets[0]!.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.getConnectionState(), "connected");

  // 静默超过 heartbeatTimeoutMs=40ms 后自动 terminate 并触发重连创建第 2 条 socket
  await waitFor(() => sockets[0]!.terminated && sockets.length >= 2);
  assert.equal(sockets[0]!.terminated, true);
  await client.stop();
});

test("Gateway Relay 将不可发送的 App 关闭码安全降级", async () => {
  const relaySocket = new FakeRelaySocket();
  const loopbackSocket = new FakeLoopbackSocket();
  const client = new GatewayRelayClient(
    relayTestConfig(),
    () => relaySocket as unknown as WebSocket,
    () => 1,
    () => loopbackSocket as unknown as WebSocket,
  );
  client.start();
  relaySocket.emit("open");
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "stream-open",
    streamId: "stream-close-12345678",
    payload: { path: "/ws", headers: {} },
  })), false);
  loopbackSocket.readyState = 1;
  loopbackSocket.emit("open");
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "stream-close",
    streamId: "stream-close-12345678",
    payload: { code: 1006, reason: `app_${"异常".repeat(80)}` },
  })), false);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(loopbackSocket.closeCalls.length, 1);
  assert.equal(loopbackSocket.closeCalls[0]?.[0], 1011);
  assert.ok(Buffer.byteLength(loopbackSocket.closeCalls[0]?.[1] ?? "", "utf8") <= 123);
  await client.stop();
});

test("Gateway Relay 建连开启 TCP_NODELAY 与 KeepAlive，静默心跳超时自动断线重连且首跳 200~400ms", async () => {
  for (let i = 0; i < 20; i += 1) {
    const first = defaultReconnectDelay(0, false);
    assert.ok(first >= 200 && first <= 400, `首跳重连超出 200~400ms: ${first}`);
  }
  const second = defaultReconnectDelay(1, false);
  assert.ok(second >= 1_000 && second <= 1_200, `第 2 次重连应为 1s 档: ${second}`);
  const third = defaultReconnectDelay(2, false);
  assert.ok(third >= 2_000 && third <= 2_400, `第 3 次重连应为 2s 档: ${third}`);
  assert.equal(defaultReconnectDelay(0, true), 60_000);

  let noDelayArg: boolean | undefined;
  let keepAliveArgs: [boolean | undefined, number | undefined] | undefined;
  const sockets: FakeRelaySocket[] = [];
  const client = new GatewayRelayClient(
    relayTestConfig(),
    () => {
      const s = new FakeRelaySocket() as FakeRelaySocket & {
        _socket?: {
          setNoDelay: (v?: boolean) => void;
          setKeepAlive: (e?: boolean, d?: number) => void;
        };
      };
      s._socket = {
        setNoDelay: (v) => { noDelayArg = v; },
        setKeepAlive: (e, d) => { keepAliveArgs = [e, d]; },
      };
      sockets.push(s);
      return s as unknown as WebSocket;
    },
    () => 20,
    undefined,
    { heartbeatTimeoutMs: 40, heartbeatCheckIntervalMs: 15 },
  );

  client.start();
  sockets[0]!.emit("open");
  assert.equal(noDelayArg, true);
  assert.deepEqual(keepAliveArgs, [true, 15_000]);

  sockets[0]!.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.getConnectionState(), "connected");

  // 静默超过 heartbeatTimeoutMs=40ms 后自动 terminate 并触发重连创建第 2 条 socket
  await waitFor(() => sockets[0]!.terminated && sockets.length >= 2);
  assert.equal(sockets[0]!.terminated, true);
  await client.stop();
});

test("Gateway Relay 单个 stream 建连异常不会关闭控制连接", async () => {
  const relaySocket = new FakeRelaySocket();
  const client = new GatewayRelayClient(
    relayTestConfig(),
    () => relaySocket as unknown as WebSocket,
    () => 1,
    () => {
      throw new Error("loopback_connector_failed");
    },
  );
  client.start();
  relaySocket.emit("open");
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "stream-open",
    streamId: "stream-error-12345678",
    payload: { path: "/ws", headers: {} },
  })), false);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(relaySocket.readyState, FakeRelaySocket.OPEN);
  assert.equal(relaySocket.terminated, false);
  assert.deepEqual(relaySocket.closeCalls, []);
  assert.deepEqual(relaySocket.sent.at(-1), {
    version: 1,
    type: "stream-close",
    streamId: "stream-error-12345678",
    payload: {
      code: 1011,
      reason: "relay_loopback_stream_failed",
    },
  });
  await client.stop();
});

test("Gateway Relay 建连开启 TCP_NODELAY 与 KeepAlive，静默心跳超时自动断线重连且首跳 200~400ms", async () => {
  for (let i = 0; i < 20; i += 1) {
    const first = defaultReconnectDelay(0, false);
    assert.ok(first >= 200 && first <= 400, `首跳重连超出 200~400ms: ${first}`);
  }
  const second = defaultReconnectDelay(1, false);
  assert.ok(second >= 1_000 && second <= 1_200, `第 2 次重连应为 1s 档: ${second}`);
  const third = defaultReconnectDelay(2, false);
  assert.ok(third >= 2_000 && third <= 2_400, `第 3 次重连应为 2s 档: ${third}`);
  assert.equal(defaultReconnectDelay(0, true), 60_000);

  let noDelayArg: boolean | undefined;
  let keepAliveArgs: [boolean | undefined, number | undefined] | undefined;
  const sockets: FakeRelaySocket[] = [];
  const client = new GatewayRelayClient(
    relayTestConfig(),
    () => {
      const s = new FakeRelaySocket() as FakeRelaySocket & {
        _socket?: {
          setNoDelay: (v?: boolean) => void;
          setKeepAlive: (e?: boolean, d?: number) => void;
        };
      };
      s._socket = {
        setNoDelay: (v) => { noDelayArg = v; },
        setKeepAlive: (e, d) => { keepAliveArgs = [e, d]; },
      };
      sockets.push(s);
      return s as unknown as WebSocket;
    },
    () => 20,
    undefined,
    { heartbeatTimeoutMs: 40, heartbeatCheckIntervalMs: 15 },
  );

  client.start();
  sockets[0]!.emit("open");
  assert.equal(noDelayArg, true);
  assert.deepEqual(keepAliveArgs, [true, 15_000]);

  sockets[0]!.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.getConnectionState(), "connected");

  // 静默超过 heartbeatTimeoutMs=40ms 后自动 terminate 并触发重连创建第 2 条 socket
  await waitFor(() => sockets[0]!.terminated && sockets.length >= 2);
  assert.equal(sockets[0]!.terminated, true);
  await client.stop();
});

test("Gateway Relay 将超大 loopback HTTP 响应映射为 413 且保留控制连接", async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, {
      "content-length": String(20 * 1024 * 1024 + 1),
      "content-type": "application/octet-stream",
    });
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const relaySocket = new FakeRelaySocket();
  const client = new GatewayRelayClient(
    { ...relayTestConfig(), gatewayPort: address.port },
    () => relaySocket as unknown as WebSocket,
    () => 1,
  );
  client.start();
  relaySocket.emit("open");
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "http-request",
    requestId: "request-large-response",
    payload: {
      method: "GET",
      path: "/large",
      headers: {},
      bodyBase64: "",
    },
  })), false);

  await waitFor(() => relaySocket.sent.some((frame) => (
    frame.type === "http-response" && frame.requestId === "request-large-response"
  )));
  const responseFrame = relaySocket.sent.find((frame) => (
    frame.type === "http-response" && frame.requestId === "request-large-response"
  ));
  assert.ok(responseFrame);
  assert.equal((responseFrame.payload as Record<string, unknown>).statusCode, 413);
  const responseBody = JSON.parse(Buffer.from(
    String((responseFrame.payload as Record<string, unknown>).bodyBase64),
    "base64",
  ).toString("utf8")) as Record<string, unknown>;
  assert.equal(responseBody.error, "relay_response_too_large");
  assert.equal(relaySocket.terminated, false);
  assert.deepEqual(relaySocket.closeCalls, []);

  await client.stop();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("Gateway Relay 控制通道背压只关闭目标 stream", async () => {
  const relaySocket = new FakeRelaySocket();
  const loopbackSocket = new FakeLoopbackSocket();
  const client = new GatewayRelayClient(
    relayTestConfig(),
    () => relaySocket as unknown as WebSocket,
    () => 1,
    () => loopbackSocket as unknown as WebSocket,
  );
  client.start();
  relaySocket.emit("open");
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  relaySocket.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "stream-open",
    streamId: "stream-backpressure-12345678",
    payload: { path: "/ws", headers: {} },
  })), false);
  loopbackSocket.readyState = 1;
  loopbackSocket.emit("open");
  relaySocket.bufferedAmount = 8 * 1024 * 1024;

  loopbackSocket.emit("message", Buffer.from("hello"), false);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(relaySocket.terminated, false);
  assert.equal(relaySocket.readyState, FakeRelaySocket.OPEN);
  assert.deepEqual(loopbackSocket.closeCalls.at(-1), [1013, "relay_control_backpressure"]);
  assert.deepEqual(relaySocket.sent.at(-1), {
    version: 1,
    type: "stream-close",
    streamId: "stream-backpressure-12345678",
    payload: {
      code: 1013,
      reason: "relay_control_backpressure",
    },
  });
  await client.stop();
});

test("Gateway Relay 建连开启 TCP_NODELAY 与 KeepAlive，静默心跳超时自动断线重连且首跳 200~400ms", async () => {
  for (let i = 0; i < 20; i += 1) {
    const first = defaultReconnectDelay(0, false);
    assert.ok(first >= 200 && first <= 400, `首跳重连超出 200~400ms: ${first}`);
  }
  const second = defaultReconnectDelay(1, false);
  assert.ok(second >= 1_000 && second <= 1_200, `第 2 次重连应为 1s 档: ${second}`);
  const third = defaultReconnectDelay(2, false);
  assert.ok(third >= 2_000 && third <= 2_400, `第 3 次重连应为 2s 档: ${third}`);
  assert.equal(defaultReconnectDelay(0, true), 60_000);

  let noDelayArg: boolean | undefined;
  let keepAliveArgs: [boolean | undefined, number | undefined] | undefined;
  const sockets: FakeRelaySocket[] = [];
  const client = new GatewayRelayClient(
    relayTestConfig(),
    () => {
      const s = new FakeRelaySocket() as FakeRelaySocket & {
        _socket?: {
          setNoDelay: (v?: boolean) => void;
          setKeepAlive: (e?: boolean, d?: number) => void;
        };
      };
      s._socket = {
        setNoDelay: (v) => { noDelayArg = v; },
        setKeepAlive: (e, d) => { keepAliveArgs = [e, d]; },
      };
      sockets.push(s);
      return s as unknown as WebSocket;
    },
    () => 20,
    undefined,
    { heartbeatTimeoutMs: 40, heartbeatCheckIntervalMs: 15 },
  );

  client.start();
  sockets[0]!.emit("open");
  assert.equal(noDelayArg, true);
  assert.deepEqual(keepAliveArgs, [true, 15_000]);

  sockets[0]!.emit("message", Buffer.from(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.getConnectionState(), "connected");

  // 静默超过 heartbeatTimeoutMs=40ms 后自动 terminate 并触发重连创建第 2 条 socket
  await waitFor(() => sockets[0]!.terminated && sockets.length >= 2);
  assert.equal(sockets[0]!.terminated, true);
  await client.stop();
});

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("等待 Gateway Relay 测试事件超时");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function relayTestConfig(): GatewayRelayClientConfig {
  return {
    gatewayPort: 8787,
    gatewayVersion: "1.4.43",
    relayUrl: "wss://relay.example.com/relay/gateway",
    gatewayId: "gw-1234567890abcdef",
    gatewayToken: "gateway-token-value",
  };
}
