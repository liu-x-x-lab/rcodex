import test from "node:test";
import assert from "node:assert/strict";
import { ControlLease, LEASE_DEFAULT_MS, LEASE_MAX_MS } from "./control-lease.js";
test("控制权互斥、所有权绑定、输入严格连续且不可重放", () => {
  const c = new ControlLease(() => 0), l = c.acquire("user-one");
  assert.throws(() => c.acquire("user-two")); assert.throws(() => c.consume("user-two", l.leaseId, 1));
  assert.throws(() => c.consume("user-one", "lease-bad", 1)); assert.throws(() => c.consume("user-one", l.leaseId, 2));
  c.consume("user-one", l.leaseId, 1); assert.throws(() => c.consume("user-one", l.leaseId, 1));
  c.consume("user-one", l.leaseId, 2); c.revoke(); c.revoke(); assert.throws(() => c.renew("user-one", l.leaseId));
});
test("续租不超过首次接管30分钟，过期失效", () => {
  let now = 0; const c = new ControlLease(() => now), l = c.acquire("user-one");
  for (now = 9 * 60000; now < LEASE_MAX_MS; now += 9 * 60000)
    assert.ok(Date.parse(c.renew("user-one", l.leaseId).expiresAt) <= LEASE_MAX_MS);
  now = LEASE_MAX_MS; assert.equal(c.expire(), true); assert.equal(c.snapshot(), undefined);
  const next = c.acquire("user-one"); assert.notEqual(next.leaseId, l.leaseId);
});
test("断线期间拒绝输入，30秒内恢复，30秒后释放", () => {
  let now = 0; const c = new ControlLease(() => now), l = c.acquire("user-one");
  c.disconnect("user-one"); assert.throws(() => c.consume("user-one", l.leaseId, 1));
  now = 29999; c.reconnect("user-one", l.leaseId); c.consume("user-one", l.leaseId, 1);
  c.disconnect("user-one"); now += 30000; assert.equal(c.expire(), true); assert.throws(() => c.reconnect("user-one", l.leaseId));
});
test("租约到期边界不接受输入", () => {
  let now = 0; const c = new ControlLease(() => now), l = c.acquire("user-one");
  now = LEASE_DEFAULT_MS; assert.throws(() => c.consume("user-one", l.leaseId, 1));
});
