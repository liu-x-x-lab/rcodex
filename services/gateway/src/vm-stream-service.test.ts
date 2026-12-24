import test from "node:test";
import assert from "node:assert/strict";
import { computerFixture } from "./computer-use-test-fixture.test.js";
const envelope = (id: string, leaseId: string, seq = 1) => JSON.stringify({ type: "user-input", sessionId: id, leaseId, seq,
  event: { type: "left_click", coordinate: [0, 0] } });
test("当前流绑定、跨会话隔离、重放拒绝与敏感期零缓存", async () => {
  const f = computerFixture();
  try {
    const id = (await f.create()).body.sessionId, base = `/computer-use/sessions/${id}`;
    await f.request(base + "/start", "POST");
    const viewer = f.peer(id), controller = f.peer(id);
    const lease = (await f.request(base + "/takeover", "POST")).body.lease;
    assert.throws(() => f.peer(id, "user-two"));
    await viewer.receive(envelope(id, lease.leaseId)); assert.equal(f.actions.length, 0);
    assert.equal(f.service.get("user-one", id).session.snapshot().status, "user_control");
    await controller.receive(envelope(id, lease.leaseId)); assert.equal(f.actions.length, 1);
    await f.streams.pump(); assert.equal(f.service.get("user-one", id).session.frames.snapshot().length, 0);
    assert.ok(controller.messages.some(m => m.type === "screen-frame"));
    await controller.receive(envelope(id, lease.leaseId)); assert.equal(f.actions.length, 1);
    assert.ok(!controller.messages.slice(-1).some(m => m.event === "input-ack" && m.inputSeq === 2));
  } finally { await f.streams.shutdown(); await f.service.shutdown(); }
});
test("单条在途、交还BUSY、断线未确认动作停机，迟到ACK失效", async () => {
  let resolve!: () => void; const gate = new Promise<void>(r => { resolve = r; });
  const f = computerFixture({ execute: async () => gate });
  try {
    const id = (await f.create()).body.sessionId, base = `/computer-use/sessions/${id}`;
    await f.request(base + "/start", "POST"); const p = f.peer(id);
    const lease = (await f.request(base + "/takeover", "POST")).body.lease;
    const pending = p.receive(envelope(id, lease.leaseId));
    assert.equal((await f.request(base + "/lease/release", "POST", { leaseId: lease.leaseId })).status, 429);
    await p.close(4002); assert.equal(f.service.get("user-one", id).session.snapshot().status, "failed");
    resolve(); await pending; assert.ok(!p.messages.some(m => m.event === "input-ack")); assert.equal(f.destroyed(), 1);
  } finally { resolve(); await f.service.shutdown(); }
});
test("确认超时5秒停机，不重试动作或向迟到连接发ACK", async () => {
  let resolve!: () => void; const gate = new Promise<void>(r => { resolve = r; });
  const f = computerFixture({ execute: async () => gate });
  try {
    const id = (await f.create()).body.sessionId, base = `/computer-use/sessions/${id}`;
    await f.request(base + "/start", "POST"); const p = f.peer(id);
    const lease = (await f.request(base + "/takeover", "POST")).body.lease;
    const pending = p.receive(envelope(id, lease.leaseId));
    await new Promise(r => setTimeout(r, 5100));
    assert.equal(f.service.get("user-one", id).session.snapshot().status, "failed"); assert.deepEqual(p.closes, [1013]);
    resolve(); await pending; assert.ok(!p.messages.some(m => m.event === "input-ack"));
  } finally { resolve(); await f.service.shutdown(); }
});
