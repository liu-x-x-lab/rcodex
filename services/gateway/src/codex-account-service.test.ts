import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { CodexAppServerRequestError } from "./codex-app-server-client.js";
import { CodexAccountService } from "./codex-account-service.js";

class FakeCodexAccountClient {
  calls = 0;
  notification?: (message: { method: string }) => void;
  unsupported = false;
  readGate = Promise.resolve();

  onNotification(listener: (message: { method: string }) => void): () => void {
    this.notification = listener;
    return () => {
      this.notification = undefined;
    };
  }

  async readAccount() {
    return {
      account: { type: "chatgpt", planType: "pro", email: "hidden@example.com" },
      requiresOpenaiAuth: true,
    };
  }

  async readAccountRateLimits() {
    this.calls += 1;
    await this.readGate;
    if (this.unsupported) {
      throw new CodexAppServerRequestError("Method not found", -32601);
    }
    return {
      rateLimits: { limitId: "legacy", primary: { usedPercent: 1 } },
      rateLimitsByLimitId: {
        codex: {
          limitId: "codex",
          limitName: "Codex",
          planType: "pro",
          primary: {
            usedPercent: 72,
            windowDurationMins: 10_080,
            resetsAt: 1_800_000_000,
          },
          secondary: { usedPercent: 12, windowDurationMins: 300 },
        },
      },
      rateLimitResetCredits: { availableCount: 2 },
    };
  }

  async readAccountUsage() {
    if (this.unsupported) {
      throw new CodexAppServerRequestError("Method not found", -32601);
    }
    return {
      summary: {
        lifetimeTokens: 12_345,
        peakDailyTokens: 1_234,
        longestRunningTurnSec: 540,
        currentStreakDays: 8,
        longestStreakDays: 14,
      },
      dailyUsageBuckets: [
        { startDate: "2026-08-11", tokens: 321 },
        { startDate: "2026-08-12", tokens: 654 },
      ],
    };
  }
}

test("Codex 账号额度归一化多窗口并隐藏账号隐私字段", async () => {
  const client = new FakeCodexAccountClient();
  const service = new CodexAccountService(client, { now: () => 1_700_000_000_000 });

  const snapshot = await service.getSnapshot();

  assert.equal(snapshot.supported, true);
  assert.equal(snapshot.accountType, "chatgpt");
  assert.equal(snapshot.planType, "pro");
  assert.equal(snapshot.rateLimits[0]?.primary?.usedPercent, 72);
  assert.equal(snapshot.rateLimits[0]?.secondary?.windowDurationMins, 300);
  assert.equal(snapshot.resetCreditsAvailable, 2);
  assert.equal(snapshot.summary.lifetimeTokens, 12_345);
  assert.equal(snapshot.dailyUsage.length, 2);
  assert.equal("email" in snapshot, false);
  service.dispose();
});

test("Codex 账号额度使用 60 秒单飞缓存并响应更新通知", async () => {
  let now = 1_000;
  const client = new FakeCodexAccountClient();
  const service = new CodexAccountService(client, { now: () => now });

  const [first, second] = await Promise.all([
    service.getSnapshot(),
    service.getSnapshot(),
  ]);
  assert.deepEqual(second, first);
  assert.equal(client.calls, 1);

  now += 59_999;
  assert.deepEqual(await service.getSnapshot(), first);
  assert.equal(client.calls, 1);
  client.notification?.({ method: "account/rateLimits/updated" });
  now += 1;
  await service.getSnapshot();
  assert.equal(client.calls, 2);
  service.dispose();
});

test("Codex 账号 SWR 直出旧额度，强刷等待后台实时结果且不重复探测", { timeout: 2_000 }, async (t) => {
  let now = 1_000;
  const client = new FakeCodexAccountClient();
  const service = new CodexAccountService(client, { now: () => now });
  const probe = Promise.withResolvers<void>();
  t.after(() => { probe.resolve(); service.dispose(); });
  const first = await service.getSnapshot();
  client.readGate = probe.promise;
  now += 60_000;

  const stale = { ...first, stale: true, refreshing: true };
  assert.deepEqual(await Promise.all([service.getSnapshot(), service.getSnapshot()]), [stale, stale]);
  assert.equal(client.calls, 2);
  let completed = false;
  const forced = service.getSnapshot(true).then((value) => { completed = true; return value; });
  await setImmediate();
  assert.equal(completed, false);
  probe.resolve();
  const fresh = { ...first, fetchedAt: new Date(now).toISOString() };
  assert.deepEqual(await forced, fresh);
  assert.deepEqual(await service.getSnapshot(), fresh);
  assert.equal(client.calls, 2);
});

test("Codex 账号额度方法不支持时返回稳定降级状态", async () => {
  const client = new FakeCodexAccountClient();
  client.unsupported = true;
  const service = new CodexAccountService(client);

  const snapshot = await service.getSnapshot();

  assert.equal(snapshot.supported, false);
  assert.equal(snapshot.accountType, "chatgpt");
  assert.deepEqual(snapshot.rateLimits, []);
  assert.deepEqual(snapshot.summary, {});
  service.dispose();
});

test("冷启动在途收到 account/updated 不打断当前探测，后续可正常返回额度", async (t) => {
  const gate = Promise.withResolvers<void>();
  let listener: ((message: { method: string; params?: Record<string, unknown> }) => void) | undefined;
  const service = new CodexAccountService({
    onNotification(cb) { listener = cb; return () => { listener = undefined; }; },
    async readAccount() {
      return { account: { type: "chatgpt", planType: "plus", email: "standby@example.com" }, requiresOpenaiAuth: true };
    },
    async readAccountRateLimits() {
      // 模拟冷启动握手期间 CLI 推送 account/updated
      listener?.({
        method: "account/updated",
        params: { providerConfigId: "official", codexAccountId: "slot-1" },
      });
      await gate.promise;
      return { rateLimits: { limitId: "codex", primary: { usedPercent: 35, windowDurationMins: 300 } } };
    },
    async readAccountUsage() {
      return {};
    },
  });
  t.after(() => { gate.resolve(); service.dispose(); });

  const pending = service.getSnapshotForAccount("official", "slot-1", true);
  await setImmediate();
  gate.resolve();
  const snapshot = await pending;
  assert.equal(snapshot.supported, true);
  assert.equal(snapshot.rateLimits[0]?.primary?.usedPercent, 35);
  assert.equal(service.matchesCachedAccount("official", "slot-1", "standby@example.com"), true);
});

test("readAccountUsage 超时或报错时独立降级为空，不连坐失败 readAccountRateLimits", async () => {
  const service = new CodexAccountService({
    onNotification() { return () => {}; },
    async readAccount() {
      return { account: { type: "chatgpt", planType: "plus", email: "user@example.com" }, requiresOpenaiAuth: true };
    },
    async readAccountRateLimits() {
      return { rateLimits: { limitId: "codex", primary: { usedPercent: 18, windowDurationMins: 300 } } };
    },
    async readAccountUsage() {
      throw new Error("usage_timeout");
    },
  });

  const snapshot = await service.getSnapshotForAccount("official", "slot-1", true);
  assert.equal(snapshot.supported, true);
  assert.equal(snapshot.rateLimits[0]?.primary?.usedPercent, 18);
  assert.equal(snapshot.summary.lifetimeTokens, undefined);
  assert.deepEqual(snapshot.dailyUsage, []);
  service.dispose();
});

test("备用槽位 token 过期时最多自动 refreshToken 续期一次并重试，二次仍失败则终止", async () => {
  const refreshCalls: boolean[] = [];
  let rateLimitCalls = 0;
  let succeedAfterRefresh = true;

  const service = new CodexAccountService({
    onNotification() { return () => {}; },
    async readAccount(options) {
      refreshCalls.push(Boolean(options?.refreshToken));
      return { account: { type: "chatgpt", planType: "plus", email: "standby@example.com" }, requiresOpenaiAuth: true };
    },
    async readAccountRateLimits() {
      rateLimitCalls += 1;
      if (rateLimitCalls === 1 || !succeedAfterRefresh) {
        throw new Error("401 token expired");
      }
      return { rateLimits: { limitId: "codex", primary: { usedPercent: 42, windowDurationMins: 300 } } };
    },
    async readAccountUsage() {
      return {};
    },
  });

  const recovered = await service.getSnapshotForAccount("official", "slot-1", true);
  assert.equal(recovered.rateLimits[0]?.primary?.usedPercent, 42);
  assert.deepEqual(refreshCalls, [false, true]);
  assert.equal(rateLimitCalls, 2);

  // 若二次重试仍失败，严格只续期 1 次即上抛，绝不死循环。
  refreshCalls.length = 0;
  rateLimitCalls = 0;
  succeedAfterRefresh = false;
  await assert.rejects(service.getSnapshotForAccount("official", "slot-2", true), /401 token expired/);
  assert.deepEqual(refreshCalls, [false, true]);
  assert.equal(rateLimitCalls, 2);

  // 首次读到 account=null 时也仅尝试一次 refreshToken=true 续期再读额度。
  refreshCalls.length = 0;
  let signedInAfterRefresh = false;
  const nullRecoverService = new CodexAccountService({
    onNotification() { return () => {}; },
    async readAccount(options) {
      refreshCalls.push(Boolean(options?.refreshToken));
      if (options?.refreshToken) signedInAfterRefresh = true;
      return {
        account: signedInAfterRefresh ? { type: "chatgpt", planType: "plus", email: "recovered@example.com" } : null,
        requiresOpenaiAuth: true,
      };
    },
    async readAccountRateLimits() {
      return { rateLimits: { limitId: "codex", primary: { usedPercent: 11 } } };
    },
    async readAccountUsage() {
      return {};
    },
  });
  const nullRecovered = await nullRecoverService.getSnapshotForAccount("official", "slot-3", true);
  assert.deepEqual(refreshCalls, [false, true]);
  assert.equal(nullRecovered.rateLimits[0]?.primary?.usedPercent, 11);
  nullRecoverService.dispose();
  service.dispose();
});
