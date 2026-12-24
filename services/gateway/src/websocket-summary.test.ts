import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import test from "node:test";
import WebSocket from "ws";
import { loadGatewayConfig } from "./config.js";
import type { ServerMessage } from "./protocol.js";
import { attachGatewayWebSocketServer } from "./websocket-server.js";

test("摘要订阅不收正文与时间线，详情/旧客户端保留正文和所有通知", { timeout: 5000 }, async (t) => {
  const server = http.createServer(); const config = loadGatewayConfig({});
  let emit!: (message: ServerMessage) => void;
  const manager = { onSessionEvent: (fn: typeof emit) => { emit = fn; return () => {}; }, getSessionById: () => undefined, subscribeExternalSessionSync: () => () => {} };
  const wss = attachGatewayWebSocketServer(server, config, manager as never);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const sockets: WebSocket[] = [];
  t.after(async () => { sockets.forEach((s) => s.terminate()); await new Promise<void>((r) => wss.close(() => r())); await new Promise<void>((r) => server.close(() => r())); });
  const received: ServerMessage[][] = [];
  for (const query of ["&subscription=summary", "&sessionId=s", "", "&subscription=invalid"]) {
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws?clientType=app${query}`, { headers: { Authorization: `Bearer ${config.authToken}` } });
    sockets.push(socket); const messages: ServerMessage[] = []; received.push(messages);
    socket.on("message", (data) => messages.push(JSON.parse(data.toString())));
    await once(socket, "open");
  }
  const types = ["session-output", "session-timeline", "session-status", "session-finished", "session-user-input", "approval-requested", "approval-resolved", "input-requested", "input-resolved", "error"];
  for (const type of types) emit({ type, sessionId: "s", timestamp: new Date().toISOString(), payload: {
    sessionId: "s", stream: "stdout", chunk: "正文", items: [], sequence: 1,
    approval: { id: "a", sessionId: "s", status: "pending" },
  } } as unknown as ServerMessage);
  // 同一连接的 pong 排在已发送消息之后，避免固定 sleep 带来的脆弱断言。
  await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => {
    socket.on("message", (raw) => { if (JSON.parse(raw.toString()).type === "pong") resolve(); });
    socket.send(JSON.stringify({ type: "ping", requestId: "barrier", payload: {}, timestamp: new Date().toISOString() }));
  })));
  assert.deepEqual(received[0]!.map((m) => m.type), ["gateway-ready", ...types.slice(2), "pong"]);
  for (const messages of received.slice(1)) assert.deepEqual(messages.map((m) => m.type), ["gateway-ready", ...types, "pong"]);
});
