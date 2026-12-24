import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { VirtioSerialTransport } from "./vm/virtio-serial-transport.js";
import { VmAgentServer } from "./vm/agent-server.js";
import { parseVmAgentRequest } from "./vm/agent-protocol.js";
const token = "a".repeat(43);
test("来宾拒绝未知动作、跨会话、过期Token和重复序号", async () => {
  let stopped = 0, now = 0;
  const agent = new VmAgentServer({ health: async () => true, execute: async () => null, stop: async () => { stopped++; } },
    { width: 1280, height: 900 }, () => now);
  await agent.handle({ version: 1, type: "bind", sessionId: "session-one", token, expiresAt: 10000 });
  const req = { version: 1, operation: "health", sessionId: "session-one", token, seq: 1 };
  assert.equal((await agent.handle(req) as any).result.ready, true);
  await assert.rejects(() => agent.handle(req)); assert.ok(stopped > 0);
  assert.throws(() => parseVmAgentRequest({ ...req, seq: 2, operation: "action", action: { type: "shell", command: "id" } }, { width: 1280, height: 900 }));
  const expired = new VmAgentServer({ health: async () => true, execute: async () => null, stop: async () => {} }, { width: 1280, height: 900 }, () => now);
  await expired.handle({ version: 1, type: "bind", sessionId: "session-one", token, expiresAt: 10000 });
  now = 10000; await assert.rejects(() => expired.handle(req));
});
test("virtio-serial样例连接完成短期绑定/健康/动作/截图，取消即关闭", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "cu-serial-")); const socketPath = path.join(root, "agent.sock");
  const sockets = new Set<net.Socket>(); let stopped = 0;
  const server = net.createServer(socket => {
    sockets.add(socket); socket.on("close", () => sockets.delete(socket));
    const agent = new VmAgentServer({ health: async () => true,
      execute: async a => a.type === "screenshot" ? { format: "jpeg", width: 1280, height: 900, dataBase64: "YWJj" } : null,
      stop: async () => { stopped++; } }, { width: 1280, height: 900 });
    let buffer = "", tail = Promise.resolve();
    socket.on("data", chunk => { buffer += chunk.toString(); let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        tail = tail.then(async () => { const response = await agent.handle(JSON.parse(line)); if (response) socket.write(JSON.stringify(response) + "\n"); }).catch(() => socket.destroy());
      }
    });
  });
  const transport = new VirtioSerialTransport(socketPath, "session-one");
  try {
    await new Promise<void>(resolve => server.listen(socketPath, resolve));
    const signal = AbortSignal.timeout(1000);
    assert.equal(await transport.health(signal), true);
    assert.equal(await transport.request({ type: "type", text: "TOPSECRET" }, signal), null);
    const frame = await transport.request({ type: "screenshot" }, signal) as any;
    assert.equal(frame.sessionId, "session-one"); assert.equal(frame.seq, 3);
    const abort = new AbortController(); abort.abort(); await assert.rejects(() => transport.request({ type: "wait", milliseconds: 100 }, abort.signal));
  } finally {
    await transport.close(); for (const socket of sockets) socket.destroy();
    await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true });
  }
});
