import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { CodexAccountService } from "./codex-account-service.js";
import { buildProviderQuotaSummary } from "./provider-quota-summary-route.js";
import { ProviderUsageService } from "./provider-usage.js";
import type { StoredProviderConfig } from "./provider-config.js";
import { QUOTA_CACHE_FRESH_MS, QUOTA_CACHE_SWR_MS } from "./quota-cache-policy.js";

function fixture(count = 6) {
  const provider: StoredProviderConfig = {
    id: "official", type: "codex", displayName: "Codex", enabled: true,
    providerName: "official", baseUrl: "https://example.com", models: ["gpt-5.4"], defaultModel: "gpt-5.4",
    modelsSource: "remote", updatedAt: "1", order: 0,
  };
  const slots = Array.from({ length: count }, (_, i) => ({
    id: i ? "slot-" + i : "default", label: "账号 " + i, isDefault: !i,
    hasCredentials: true, createdAt: "", updatedAt: "",
  }));
  const state = {
    now: 1000, active: "default", gate: Promise.resolve(), identity: "first",
    failures: new Set<string>(), calls: [] as string[], disposed: [] as string[],
    delayedAccount: "", signedOut: false, failRead: false, notify: (_event: { method: string; params?: Record<string, unknown> }) => {},
  };
  const now = () => state.now;
  const accounts = new CodexAccountService({
    onNotification(listener) { state.notify = listener; return () => {}; },
    async readAccount(options) {
      const id = options!.codexAccountId!;
      state.calls.push(id);
      if (state.failRead) throw new Error("timeout: private-detail");
      return { account: state.signedOut ? null : { type: "chatgpt", email: id + "@" + state.identity + ".test" } };
    },
    async readAccountRateLimits(options) {
      const id = options!.codexAccountId!;
      if (!state.delayedAccount || state.delayedAccount === id) await state.gate;
      if (state.failures.has(id)) throw new Error("timeout: private-detail");
      const index = slots.findIndex((s) => s.id === id);
      return { rateLimits: { primary: { usedPercent: 10 + index, windowDurationMins: 300 } },
        rateLimitResetCredits: { availableCount: index } };
    },
    async readAccountUsage() { return {}; },
  }, { now });
  const usageService = new ProviderUsageService({ getStoredSnapshot: () => provider }, accounts, {
    now,
    codexOfficialAccount: {
      getActiveAccountId: () => state.active,
      listSlotsActiveFirst: () => [...slots].sort((a, b) => Number(b.id === state.active) - Number(a.id === state.active)),
    },
    async disposeCodexAccountRuntime(_, id) { state.disposed.push(id); },
  });
  async function summary(force = true) {
    return (await buildProviderQuotaSummary({
      getProviders: () => [provider], usageService, antigravityInstaller: {} as never,
    }, force)).items;
  }
  return { slots, state, provider, usageService, accounts, summary };
}

test("六账号四个超时仍返回六条，合并并发刷新，全部失败不重查激活账号", async () => {
  const { slots, state, summary } = fixture();
  const ids = slots.map((s) => s.id);
  state.failures = new Set(ids.slice(2));
  const gate = Promise.withResolvers<void>();
  state.gate = gate.promise;
  const both = Promise.all([summary(), summary()]);
  await setImmediate();
  assert.deepEqual(state.calls, ids.slice(0, 2));
  gate.resolve();
  const [items, shared] = await both;
  assert.deepEqual(shared, items);
  assert.deepEqual(state.calls, ids);
  assert.deepEqual(state.disposed.sort(), ids.slice(1));
  assert.deepEqual(items.map((item) => item.accountId), ids);
  assert.doesNotMatch(JSON.stringify(items), /private-detail/);
  for (const [i, item] of items.entries()) {
    assert.equal(item.kind, "rate-limits");
    assert.equal(item.providerId, "official");
    assert.equal(item.accountLabel, slots[i].label);
    assert.equal(item.isActive, !i);
    assert.equal(Boolean(item.error), i >= 2);
    if (i >= 2) assert.deepEqual(item.snapshot?.kind === "rate-limits" && item.snapshot.windows, []);
  }
  state.calls.length = 0;
  state.failures = new Set(ids);
  state.now += QUOTA_CACHE_FRESH_MS + QUOTA_CACHE_SWR_MS;
  const failed = await summary();
  assert.deepEqual(state.calls, ids);
  assert.deepEqual(failed.map((item) => item.accountId), ids);
  assert.ok(failed.every((item) => item.error && !item.stale && item.kind === "rate-limits"));
});

test("按槽位保留上次窗口、重置次数和采集时间，失败不续期，恢复后清除错误", async () => {
  const { state, summary } = fixture(2);
  const initial = await summary();
  state.now += 20_000;
  state.failures.add("slot-1");
  state.active = "slot-1";
  const [cached, healthy] = await summary();
  assert.equal(cached.accountId, "slot-1");
  assert.equal(cached.isActive, true);
  assert.equal(cached.checkedAt, initial[1].checkedAt);
  assert.equal(cached.stale, true);
  assert.ok(!cached.refreshing);
  assert.equal(cached.error, undefined);
  assert.ok(cached.snapshot?.kind === "rate-limits" && cached.snapshot.error);
  assert.equal(cached.snapshot.windows[0].usedPercent, 11);
  assert.equal(cached.snapshot.resetCreditsAvailable, 1);
  assert.equal(healthy.accountId, "default");
  assert.ok(!healthy.stale);
  assert.deepEqual((await summary(false))[0], cached);
  state.now = 1000 + QUOTA_CACHE_FRESH_MS + QUOTA_CACHE_SWR_MS;
  const [expired] = await summary();
  assert.ok(expired.error && !expired.stale);
  assert.doesNotMatch(JSON.stringify(expired), /@first|usedPercent|resetCreditsAvailable/);
  state.failures.clear();
  state.now += 30_000;
  const [fresh] = await summary(false);
  assert.ok(!fresh.error && !fresh.stale && fresh.snapshot?.kind === "rate-limits" && !fresh.snapshot.error);
});

test("后台刷新超时后仍能读到失败标记，配置变化禁止复用", async () => {
  const { state, summary, provider } = fixture(1);
  await summary();
  state.now += QUOTA_CACHE_FRESH_MS;
  state.failures.add("default");
  assert.equal((await summary(false))[0].refreshing, true);
  await setImmediate();
  const [retry] = await summary(false);
  assert.ok(retry.snapshot?.kind === "rate-limits" && retry.snapshot.error && retry.stale);
  provider.updatedAt = "2";
  const [changed] = await summary();
  assert.ok(changed.error && !changed.stale);
});

test("同一槽位更换登录身份、收到账号变更通知或明确登出后不能回退旧额度", async () => {
  for (const change of ["email", "notice", "logout"]) {
    const { state, summary } = fixture(1);
    await summary();
    state.failures.add("default");
    if (change === "email") { state.identity = "second"; state.now += 20_000; }
    if (change === "notice") state.notify({ method: "account/updated", params: { providerConfigId: "official", codexAccountId: "default" } });
    if (change === "logout") { state.signedOut = true; state.now += 20_000; }
    const result = await summary(change !== "notice");
    assert.doesNotMatch(JSON.stringify(result), /@first|usedPercent|resetCreditsAvailable/, change);
    assert.ok(result.length === 0 || result[0].error || result[0].loggedIn === false);
  }
});

test("登出清缓存时阻止迟到成功和失败回填，也不把旧窗口返回给原请求", async () => {
  for (const fails of [false, true]) {
    const { state, summary, usageService, accounts } = fixture(1);
    await summary();
    state.now += 20_000;
    const gate = Promise.withResolvers<void>();
    state.gate = gate.promise;
    if (fails) state.failures.add("default");
    const pending = summary();
    await setImmediate();
    accounts.clearCache();
    usageService.clearCodexCache();
    gate.resolve();
    assert.doesNotMatch(JSON.stringify(await pending), /@first|usedPercent/);
    state.failures.add("default");
    assert.ok((await summary(false))[0].error);
  }
});

test("慢槽位阻塞汇总期间登出已完成的槽位，不返回其旧窗口", async () => {
  const { state, summary, slots, accounts, usageService } = fixture(2);
  const gate = Promise.withResolvers<void>();
  state.gate = gate.promise;
  state.delayedAccount = "slot-1";
  const pending = summary();
  await setImmediate();
  assert.ok(accounts.getCachedSnapshotForAccount("official", "default"));
  slots[0].hasCredentials = false;
  accounts.clearCache("official", "default");
  usageService.clearCodexCache("official", "default");
  gate.resolve();
  assert.deepEqual((await pending).map((item) => item.accountId), ["slot-1"]);
});

test("有效槽位被标为未登录后，即使激活槽位探测失败也不展示旧缓存", async () => {
  const { summary, slots, state } = fixture(1);
  await summary();
  slots[0].hasCredentials = false;
  state.failures.add("default");
  assert.deepEqual(await summary(false), []);
  assert.deepEqual(await summary(), []);
});

test("不同 Provider 的同名槽位在账号读取失败时不共享旧额度", async () => {
  const { state, provider, summary } = fixture(1);
  await summary();
  state.failRead = true;
  provider.id = "another";
  const [missing] = await summary();
  assert.equal(missing.providerId, "another");
  assert.ok(missing.error && !missing.stale);
  assert.doesNotMatch(JSON.stringify(missing), /private-detail|@first|usedPercent/);
  provider.id = "official";
  state.now += 20_000;
  const [previous] = await summary();
  assert.equal(previous.providerId, "official");
  assert.ok(previous.stale && previous.snapshot?.kind === "rate-limits" && previous.snapshot.error);
  assert.equal(previous.snapshot.windows[0].usedPercent, 10);
});

test("等待同批慢账号期间旧窗口过期时只返回失败状态", async () => {
  const { state, summary } = fixture(2);
  await summary();
  state.now += QUOTA_CACHE_FRESH_MS + QUOTA_CACHE_SWR_MS - 1;
  state.failures.add("default");
  const gate = Promise.withResolvers<void>();
  state.gate = gate.promise;
  state.delayedAccount = "slot-1";
  const pending = summary();
  await setImmediate();
  state.now += 1;
  gate.resolve();
  const [expired, fresh] = await pending;
  assert.ok(expired.error && !expired.stale);
  assert.ok(!fresh.error && !fresh.stale);
});
