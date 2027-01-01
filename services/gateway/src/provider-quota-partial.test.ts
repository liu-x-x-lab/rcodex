import http from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { AntigravityAccountService } from "./antigravity-account-service.js";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { StoredProviderConfig } from "./provider-config.js";
import { ProviderUsageService } from "./provider-usage.js";
import {
  handleProviderQuotaSummaryRoute,
  type ProviderQuotaSummaryDeps,
  type QuotaSummaryEntry,
} from "./provider-quota-summary-route.js";

function fixture(count: number, timeout = 25_000) {
  const provider: StoredProviderConfig = {
    id: "official", type: "codex", displayName: "Codex", enabled: true, providerName: "official",
    baseUrl: "https://example.com", models: ["gpt-5.4"], defaultModel: "gpt-5.4",
    modelsSource: "remote", updatedAt: "1", order: 0,
  };
  const slots = Array.from({ length: count }, (_, i) => ({
    id: String(i), label: "账号 " + i, isDefault: !i, email: i + "@example.com",
    hasCredentials: true, createdAt: "", updatedAt: "",
  }));
  const state = {
    now: 1000, used: 10, active: "0", calls: [] as string[], disposed: [] as string[],
    probe: async (_id: string) => {},
  };
  const usageService = new ProviderUsageService({ getStoredSnapshot: () => provider }, {
    async getSnapshot() { throw new Error("unexpected"); },
    async getSnapshotForAccount(_, id = "") {
      state.calls.push(id);
      await state.probe(id);
      return {
        supported: true, requiresOpenaiAuth: false, summary: {}, dailyUsage: [], accountType: "chatgpt", fetchedAt: new Date(state.now).toISOString(),
        rateLimits: [{ id: "primary", primary: { usedPercent: state.used + Number(id) } }],
      };
    },
    getCachedEmail: (_, id) => id + "@example.com",
  }, {
    now: () => state.now,
    codexSlotProbeTimeoutMs: timeout,
    codexOfficialAccount: {
      getActiveAccountId: () => state.active,
      listSlotsActiveFirst: () => [...slots].sort((a, b) => Number(b.id === state.active) - Number(a.id === state.active)),
    },
    async disposeCodexAccountRuntime(_, id) { state.disposed.push(id); },
  });
  const deps: Omit<ProviderQuotaSummaryDeps, "writeJson"> = {
    getProviders: () => [provider], usageService, antigravityInstaller: {} as never,
  };
  async function request(query = "partial=1", expected = 200, res = response()) {
    let result!: Summary;
    assert.ok(await handleProviderQuotaSummaryRoute(res, "GET", "/providers/usage-summary",
      new URLSearchParams(query), { ...deps, writeJson(_, status, payload) {
        assert.equal(status, expected);
        result = payload as Summary;
      } }));
    return result;
  }
  return { request, state, slots, provider, deps };
}

interface Summary {
  batchId: string;
  revision: number;
  pending: boolean;
  items: QuotaSummaryEntry[];
  supportsAccountRefresh: boolean;
  retryAfterMs?: number;
}

function response() {
  return new http.ServerResponse({ method: "GET" } as http.IncomingMessage);
}

function target(id: string, providerId = "official") {
  return "&providerId=" + providerId + "&accountId=" + id;
}

function cursor(batch: Summary, filter = "") {
  return "partial=1&batchId=" + batch.batchId + "&after=" + batch.revision + filter;
}

async function tick(t: TestContext, ms: number) {
  await setImmediate();
  t.mock.timers.tick(ms);
  await setImmediate();
}

for (const count of [5, 10]) {
  test(count + " 账号冷缓存首包立即返回，乱序完成唤醒并发订阅，默认接口仍等待全量", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { request, state, slots } = fixture(count);
    const gates = slots.map(() => Promise.withResolvers<void>());
    state.probe = id => gates[Number(id)].promise;
    const first = await request();
    assert.equal(first.pending, true);
    assert.equal(first.supportsAccountRefresh, true);
    assert.equal(first.revision, 0);
    assert.deepEqual(first.items.map(item => item.accountId), slots.map(s => s.id));
    for (const item of first.items) {
      assert.equal(item.refreshing, true);
      assert.equal(item.checkedAt, undefined);
      assert.deepEqual(item.snapshot?.kind === "rate-limits" && item.snapshot.windows, []);
    }
    let legacyReady = false;
    const legacy = request("").then(value => { legacyReady = true; return value; });
    const a = request(cursor(first));
    const b = request(cursor(first) + "&refresh=1");
    assert.deepEqual(state.calls, ["0", "1"]);
    gates[1].resolve();
    const next = await a;
    assert.equal(next.revision, first.revision + 1);
    assert.equal(next.pending, true);
    assert.equal(next.items[0].refreshing, true);
    assert.equal(next.items[1].refreshing, undefined);
    assert.equal(next.items[1].snapshot?.kind === "rate-limits" && next.items[1].snapshot.windows[0].usedPercent, 11);
    assert.deepEqual((await b).items, next.items);
    assert.equal(legacyReady, false);
    assert.deepEqual(state.calls, ["0", "1", "2"]);
    const failed = request(cursor(next));
    gates[2].reject(new Error("timeout private-detail"));
    const failure = await failed;
    assert.ok(failure.items[2].error);
    assert.doesNotMatch(JSON.stringify(failure), /private-detail/);
    assert.equal(failure.items[2].retryAfterMs, 10000);
    assert.equal(failure.items[0].refreshing, true);
    for (const gate of gates) gate.resolve();
    await setImmediate();
    const final = await request(cursor(failure));
    assert.equal(final.pending, false);
    assert.equal(final.revision, count);
    assert.equal((await legacy).pending, undefined);
    assert.deepEqual(final.items.map(i => i.snapshot), (await legacy).items.map(i => i.snapshot));
    assert.deepEqual(state.calls, slots.map(s => s.id));
    assert.deepEqual(state.disposed.sort(), slots.slice(1).map(s => s.id));
    state.now += 70000;
    assert.equal((await request(cursor(final) + "&refresh=1")).pending, false);
    assert.equal(state.calls.length, count);
  });
}

test("心跳仅在 10 秒无变化时返回，断连解除等待，过期、错权与非法游标均不重启", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { request, state, deps } = fixture(1);
  const gate = Promise.withResolvers<void>();
  state.probe = () => gate.promise;
  const first = await request();
  const res = response();
  const aborted = request(cursor(first), 200, res);
  assert.equal(res.listenerCount("close"), 1);
  res.emit("close");
  assert.equal(await aborted, undefined);
  assert.equal(res.listenerCount("close"), 0);
  let ready = false;
  const wait = request(cursor(first)).then(r => { ready = true; return r; });
  await tick(t, 9999);
  assert.equal(ready, false);
  await tick(t, 1);
  assert.equal((await wait).revision, first.revision);
  deps.quotaScope = "other";
  await request(cursor(first), 404);
  deps.quotaScope = undefined;
  await request("partial=1&after=1", 400);
  await request("partial=1&batchId=missing&after=1", 404);
  await request(cursor({ ...first, revision: 100 }), 400);
  gate.resolve();
  await tick(t, 60_001);
  await request(cursor(first), 404);
  assert.deepEqual(state.calls, ["0"]);
});

test("五号只查非激活账号，双击复用，不允许遗漏、错配及无效目标", async () => {
  const { request, slots, state } = fixture(5);
  const gate = Promise.withResolvers<void>();
  state.probe = () => gate.promise;
  slots[3].hasCredentials = false;
  for (const filter of ["&providerId=official", "&accountId=1", target(""), target("1") + "&accountId=2"]) {
    await request("partial=1&refresh=1" + filter, 400);
  }
  for (const filter of [target("3"), target("9"), target("1", "missing")]) {
    await request("partial=1&refresh=1" + filter, 404);
  }
  await request("partial=1" + target("1"), 400);
  assert.deepEqual(state.calls, []);
  const query = "partial=1&refresh=1" + target("1");
  const batch = await request(query);
  assert.equal((await request(query)).batchId, batch.batchId);
  assert.deepEqual(batch.items.map(i => i.accountId), ["1"]);
  await request(cursor(batch), 404);
  await request(cursor(batch, target("2")), 404);
  gate.resolve();
  const result = await request(cursor(batch, target("1")));
  assert.equal(result.pending, false);
  assert.equal(result.items[0].isActive, false);
  assert.equal(state.active, "0");
  assert.deepEqual(state.calls, ["1"]);
  assert.deepEqual(state.disposed, ["1"]);
  slots.splice(1, 1);
  await request(cursor(batch, target("1")), 404);
  await request(query, 404);
});

test("强刷重用旧窗口，单号与全量重叠共用队列，删除与换号后复核快照", async () => {
  const { request, state, slots, deps } = fixture(5);
  const previous = await request("");
  state.now += 20000;
  state.calls.length = 0;
  const gate = Promise.withResolvers<void>();
  state.probe = () => gate.promise;
  const batch = await request("partial=1&refresh=1");
  const single = await request("partial=1&refresh=1" + target("4"));
  assert.deepEqual(state.calls, ["0", "1"]);
  assert.equal(single.items[0].checkedAt, previous.items[4].checkedAt);
  assert.ok(single.items[0].refreshing && single.items[0].stale);
  state.active = "4";
  slots[1].hasCredentials = false;
  deps.usageService.clearCodexCache("official", "1");
  slots[2].email = "different@example.com";
  gate.resolve();
  await setImmediate();
  const complete = await request(cursor(batch));
  assert.equal(complete.items.find(i => i.accountId === "4")?.isActive, true);
  assert.equal(complete.items.find(i => i.accountId === "1"), undefined);
  assert.ok(complete.items.find(i => i.accountId === "2")?.error);
  assert.equal((await request(cursor(single, target("4")))).pending, false);
  assert.deepEqual(state.calls, ["0", "1", "3", "4"]);
});

test("超时及全部失败均收敛，手动退避结束后只重试指定槽位", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { state, request } = fixture(2, 500);
  state.probe = async id => {
    if (id === "1") throw new Error("timeout: private-detail");
    await new Promise(() => {});
  };
  const batch = await request();
  await tick(t, 500);
  const result = await request(cursor(batch));
  assert.ok(!result.pending && result.items.every(i => i.error && !i.refreshing));
  const filter = target("1");
  const query = "partial=1&refresh=1" + filter;
  const backoff = await request(query);
  const blocked = await request(cursor(backoff, filter));
  assert.equal(blocked.retryAfterMs, 10000);
  assert.deepEqual(state.calls, ["0", "1"]);
  state.now += 10001;
  state.probe = async () => {};
  const retry = await request(query);
  const success = await request(cursor(retry, filter));
  assert.ok(!success.pending && !success.items[0].error);
  assert.deepEqual(state.calls, ["0", "1", "1"]);
});

test("慢余额源不阻塞 Codex，余额强刷保留历史，补拉不重试网络请求", async () => {
  const { provider, request, deps } = fixture(1);
  const balance: StoredProviderConfig = {
    ...provider, type: "openai-compatible", id: "newapi", providerName: "test",
    baseUrl: "https://example.com", apiKey: "test",
  };
  deps.getProviders = () => [provider, balance];
  let gate = Promise.withResolvers<void>();
  let calls = 0;
  deps.usageService = new ProviderUsageService({
    getStoredSnapshot: id => deps.getProviders().find(p => p.id === id),
  }, {
    async getSnapshot() { throw new Error("unexpected"); },
    async getSnapshotForAccount() {
      return { supported: true, requiresOpenaiAuth: false, summary: {}, dailyUsage: [], accountType: "chatgpt", fetchedAt: new Date().toISOString(), rateLimits: [] };
    },
  }, {
    codexOfficialAccount: {
      getActiveAccountId: () => "default",
      listSlotsActiveFirst: () => [{ id: "default", isDefault: true, hasCredentials: true, createdAt: "", updatedAt: "" }],
    },
    fetch: async input => {
      calls++;
      await gate.promise;
      return Response.json(String(input).endsWith("token/")
        ? { code: true, data: { object: "token_usage", total_used: 10, total_available: 90, total_granted: 100 } }
        : { success: true, data: { quota_display_type: "TOKENS" } });
    },
  });
  const start = await request();
  const first = await request(cursor(start));
  assert.equal(first.items[0].refreshing, undefined);
  assert.equal(first.items[1].refreshing, true);
  assert.ok(first.pending);
  gate.resolve();
  const done = await request(cursor(first));
  assert.equal(done.pending, false);
  assert.equal(done.items[1].snapshot?.kind, "balance");
  gate = Promise.withResolvers<void>();
  const force = await request("partial=1&refresh=1");
  const old = force.items[1];
  assert.ok(old.refreshing && old.stale);
  assert.equal(old.snapshot?.kind === "balance" && old.snapshot.remaining, 90);
  gate.resolve();
  await setImmediate();
  await request(cursor(force) + "&refresh=1");
  await request("partial=1&refresh=1" + target("1", "newapi"), 404);
  assert.equal(calls, 4);
});

test("Antigravity 单号无激活账号副作用，交叠全量共用两路，首个完成立即可见", async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "quota-partial-"));
  const metadataFilePath = path.join(dir, "accounts.json");
  const ids = ["default", "acct-1", "acct-2", "acct-3", "acct-4"];
  const now = new Date().toISOString();
  writeFileSync(metadataFilePath, JSON.stringify({
    version: 2, activeAccountId: "default", updatedAt: now,
    accounts: ids.map(id => ({ id, isDefault: id === "default", hasCredentials: true, createdAt: now, updatedAt: now })),
  }));
  const gates = ids.map(() => Promise.withResolvers<void>());
  const calls: string[] = [];
  let authCalls = 0;
  const service = new AntigravityAccountService({
    metadataFilePath, profilesDir: dir,
    // 不读本机真实的 agy 登录：否则 default 槽位会记录真实身份并补探一次档位。
    systemHomeOverride: path.join(dir, "host-home"),
    installer: {
      getStatus: async () => ({ installed: true }), clearQuotaCache() {},
      async getQuotaStatusForEnv(id) {
        calls.push(id);
        await gates[ids.indexOf(id)].promise;
        return { status: "ok", checkedAt: now, snapshot: { fetchedAt: now, groups: [{ name: id, buckets: [] }] } };
      },
      quotaRetryState: id => ({ failed: id === "acct-2", retryAfterMs: 10000 }),
    },
    runtimeClient: {
      hasActiveTurn: () => false,
      async probeAuthStatus() { authCalls++; return { loggedIn: true }; },
      async logout() {}, resetAuthState() {},
    },
  });
  t.after(() => { service.shutdown(); rmSync(dir, { recursive: true, force: true }); });
  const { request, deps, provider } = fixture(1);
  deps.antigravityAccountService = service;
  deps.getProviders = () => [{ ...provider, id: "agy", type: "antigravity", baseUrl: undefined, apiKey: undefined }];
  const filter = target("acct-1", "agy");
  await request("partial=1&refresh=1" + target("missing", "agy"), 404);
  const single = await request("partial=1&refresh=1" + filter);
  assert.deepEqual(single.items.map(i => i.accountId), ["acct-1"]);
  assert.deepEqual(calls, ["acct-1"]);
  const all = await request("partial=1&refresh=1");
  assert.deepEqual(calls, ["acct-1", "default"]);
  assert.equal(all.items.length, 5);
  const wait = request(cursor(all));
  gates[1].resolve();
  const progress = await wait;
  assert.ok(progress.pending);
  assert.equal(progress.items[1].antigravity?.groups?.[0].name, "acct-1");
  assert.equal(progress.items[0].refreshing, true);
  await setImmediate();
  const settled = await request(cursor(single, filter));
  assert.equal(settled.pending, false);
  assert.equal(settled.items[0].isActive, false);
  assert.equal(service.getActiveAccountContext().accountId, "default");
  for (const gate of gates) gate.resolve();
  await setImmediate();
  const final = await request(cursor(progress));
  assert.equal(final.pending, false);
  assert.ok(final.items[2].error);
  assert.equal(final.items[2].retryAfterMs, 10000);
  assert.deepEqual(calls.sort(), ids.sort());
  assert.equal(authCalls, 0);
});

test("每批最多 64 个等待者，断开即释放，批次上限和超时都不触发重探", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { request, state, deps } = fixture(1, 0);
  const gate = Promise.withResolvers<void>();
  state.probe = () => gate.promise;
  const batch = await request();
  const responses = Array.from({ length: 64 }, response);
  const waits = responses.map(res => request(cursor(batch), 200, res));
  await request(cursor(batch), 429);
  responses[0].emit("close");
  const replacement = request(cursor(batch));
  for (let i = 1; i < 16; i++) {
    deps.quotaScope = String(i);
    await request();
  }
  deps.quotaScope = "overflow";
  await request("partial=1", 429);
  deps.quotaScope = undefined;
  await tick(t, 10000);
  await Promise.all([...waits, replacement]);
  assert.ok(responses.every(res => res.listenerCount("close") === 0));
  await tick(t, 290001);
  await request(cursor(batch), 404);
  assert.deepEqual(state.calls, ["0"]);
  gate.resolve();
});

test("等待期间目标登出或模型源配置发生变化，拒收迟到结果", async () => {
  for (const change of ["logout", "config"]) {
    const { request, slots, state, provider } = fixture(2);
    const gate = Promise.withResolvers<void>();
    state.probe = () => gate.promise;
    const filter = target("1");
    const batch = await request("partial=1&refresh=1" + filter);
    const wait = request(cursor(batch, filter), 404);
    if (change === "logout") slots[1].hasCredentials = false;
    else provider.updatedAt = "changed";
    gate.resolve();
    await wait;
    assert.deepEqual(state.calls, ["1"]);
  }
});

for (const firstFails of [true, false]) {
  test("单号成功覆盖旧" + (firstFails ? "失败" : "成功") + "，跨面板、重开、最后一帧均读到新值", async () => {
    const { state, request, slots } = fixture(5);
    const slow = Promise.withResolvers<void>();
    state.probe = async id => {
      if (id === "4") await slow.promise;
      if (id === "0" && firstFails && state.used === 10) throw new Error("timeout");
    };
    const batch = await request();
    await setImmediate();
    const old = await request(cursor(batch));
    assert.ok(old.pending && old.items[4].refreshing);
    assert.equal(Boolean(old.items[0].error), firstFails);
    const otherPanel = request(cursor(old));
    state.now += firstFails ? 10001 : 20001;
    state.used = 60;
    const filter = target("0");
    const single = await request("partial=1&refresh=1" + filter);
    const updated = await request(cursor(single, filter));
    const reopened = await request();
    assert.equal(reopened.batchId, batch.batchId);
    const panels = [updated, await otherPanel, reopened];
    assert.ok(panels[1].pending && panels[1].revision > old.revision);
    slow.resolve();
    await setImmediate();
    const final = await request(cursor(reopened));
    assert.equal(final.pending, false);
    for (const response of [...panels, final]) {
      const item = response.items[0];
      assert.ok(!item.error && !item.refreshing && !item.stale);
      assert.equal(item.snapshot?.kind === "rate-limits" && item.snapshot.windows[0].usedPercent, 60);
      assert.equal(item.retryAfterMs, 20000);
    }
    assert.deepEqual(state.calls, ["0", "1", "2", "3", "4", "0"]);
    slots[0].email = "different@example.com";
    const mismatch = await request(cursor(final));
    assert.ok(mismatch.items[0].error);
    assert.doesNotMatch(JSON.stringify(mismatch.items[0]), /usedPercent/);
    state.now += 700000;
    slots[0].email = "0@example.com";
    assert.ok((await request(cursor(final))).items[0].error);
  });
}
