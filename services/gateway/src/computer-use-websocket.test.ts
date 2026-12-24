import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { computerFixture } from "./computer-use-test-fixture.test.js";
import { createComputerUseRoutes } from "./routes/computer-use-routes.js";
import { attachVmStreamWebSocket } from "./vm/vm-stream-websocket.js";
import type { GatewayConfig } from "./config.js";
test("本地HTTP与WebSocket假执行器联调：创建/鉴权/接管/单条确认/交还/停止", async () => {
  const f = computerFixture(), token = "fixture-only-token";
  const route = createComputerUseRoutes(f.service, f.streams, () => "user-one");
  const server = http.createServer(async (req, res) => {
    const requestUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (!await route({ req, res, pathname: requestUrl.pathname, requestUrl, url: req.url ?? "/", method: req.method ?? "GET",
      authorizedAsUser: req.headers.authorization === `Bearer ${token}`, authorizedAsBoard: false })) { res.writeHead(404); res.end(); }
  });
  const stopSocket = attachVmStreamWebSocket(server, { authToken: token } as GatewayConfig, "user-one", f.service, f.streams);
  let ws: WebSocket | undefined;
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port, origin = `http://127.0.0.1:${port}`;
    const call = async (path: string, body?: unknown) => {
      const response = await fetch(origin + path, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}) }); assert.equal(response.headers.get("cache-control"), "no-store");
      assert.ok(response.ok); return await response.json() as any;
    };
    const created = await call("/computer-use/sessions", { gatewaySessionId: "gateway-one", prompt: "test", providerId: "test", model: "test",
      networkPolicy: { allowedHosts: [] }, persistentBrowserSpaceId: null });
    const base = `/computer-use/sessions/${created.sessionId}`;
    await call(base + "/start", {});
    const messages: any[] = [];
    ws = new WebSocket(`ws://127.0.0.1:${port}${base}/stream?token=${token}`); ws.on("message", raw => messages.push(JSON.parse(raw.toString())));
    await new Promise<void>((resolve, reject) => { ws!.once("open", resolve); ws!.once("error", reject); });
    const take = await call(base + "/takeover", {}); assert.ok(take.lease);
    const ack = new Promise<any>((resolve, reject) => { const timer = setTimeout(() => reject(new Error("ack_timeout")), 2000);
      ws!.on("message", raw => { const frame = JSON.parse(raw.toString()); if (frame.event === "input-ack") { clearTimeout(timer); resolve(frame); } }); });
    ws.send(JSON.stringify({ type: "user-input", sessionId: created.sessionId, leaseId: take.lease.leaseId, seq: 1,
      event: { type: "left_click", coordinate: [10, 10] } }));
    assert.equal((await ack).inputSeq, 1);
    const get = await call(base); assert.equal(get.lease, undefined);
    assert.equal((await call(base + "/lease/release", { leaseId: take.lease.leaseId })).status, "agent_running");
    assert.equal((await call(base + "/stop", {})).status, "stopped");
    assert.equal(messages[0].type, "screen-state");
    assert.ok(messages.every((frame, i) => frame.seq === i + 1));
  } finally {
    ws?.terminate(); await stopSocket(); await f.service.shutdown();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("user-input 在途期间 pump() 跳过抓帧优先保障输入确认，ACK 后恢复推帧", async () => {
  let screenshotCalls = 0;
  let taskId = "";
  let executeStarted!: () => void;
  let releaseExecute!: () => void;
  const started = new Promise<void>(resolve => { executeStarted = resolve; });
  const f = computerFixture({
    execute: async () => {
      executeStarted();
      await new Promise<void>(resolve => { releaseExecute = resolve; });
    },
    screenshot: async () => {
      screenshotCalls++;
      return {
        type: "screen-frame", sessionId: taskId, seq: screenshotCalls,
        width: 1280, height: 900, format: "jpeg", dataBase64: "YWJj",
      };
    },
  });
  try {
    const id = (await f.create()).body.sessionId;
    taskId = id;
    await f.request(`/computer-use/sessions/${id}/start`, "POST");
    const p = f.peer(id);
    const take = await f.request(`/computer-use/sessions/${id}/takeover`, "POST");

    const receiving = p.receive(JSON.stringify({
      type: "user-input", sessionId: id, leaseId: take.body.lease.leaseId, seq: 1,
      event: { type: "left_click", coordinate: [100, 200] },
    }));
    await started;

    // 输入执行期间多次触发 pump() 不应发起截图请求
    await f.streams.pump();
    await f.streams.pump();
    assert.equal(screenshotCalls, 0);

    releaseExecute();
    await receiving;
    assert.equal(p.messages.at(-1).event, "input-ack");

    // ACK 完成后下一次 pump() 正常恢复抓帧推送
    await f.streams.pump();
    assert.equal(screenshotCalls, 1);
    assert.equal(p.messages.at(-1).type, "screen-frame");
  } finally {
    await f.streams.shutdown();
    await f.service.shutdown();
  }
});
