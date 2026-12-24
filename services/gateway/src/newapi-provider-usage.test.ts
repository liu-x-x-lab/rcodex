import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import type { StoredCodexProviderConfig } from "./codex-provider-config.js";
import {
  NewApiProviderUsageService,
  normalizeNewApiProviderUsage,
} from "./newapi-provider-usage.js";

const providerConfig: StoredCodexProviderConfig = {
  providerName: "newapi",
  displayName: "NewAPI",
  baseUrl: "https://newapi.example/v1",
  apiKey: "secret-key",
  models: ["gpt-5.4"],
  modelsSource: "remote",
  updatedAt: "2026-08-12T00:00:00.000Z",
};

test("NewAPI Provider 额度归一化有限 API Key 和美元单位", () => {
  const result = normalizeNewApiProviderUsage({
    providerName: "NewAPI",
    fetchedAt: "2026-08-12T00:00:00.000Z",
    tokenUsage: {
      code: true,
      data: {
        object: "token_usage",
        total_granted: 5_000_000,
        total_used: 1_250_000,
        total_available: 3_750_000,
        unlimited_quota: false,
        expires_at: 1_800_000_000,
      },
    },
    status: {
      success: true,
      data: { quota_display_type: "USD", quota_per_unit: 500_000 },
    },
  });

  assert.deepEqual(result, {
    supported: true,
    source: "newapi",
    scope: "provider_key",
    providerName: "NewAPI",
    unit: "USD",
    unitSymbol: "$",
    unlimited: false,
    limit: 10,
    used: 2.5,
    remaining: 7.5,
    expiresAt: 1_800_000_000,
    fetchedAt: "2026-08-12T00:00:00.000Z",
  });
});

test("NewAPI Provider 额度不限额时不生成虚假总额和剩余值", () => {
  const result = normalizeNewApiProviderUsage({
    providerName: "NewAPI",
    fetchedAt: "2026-08-12T00:00:00.000Z",
    tokenUsage: {
      code: true,
      data: {
        object: "token_usage",
        total_granted: 7_787_065_660,
        total_used: 9_520_642_908,
        total_available: -1_733_577_248,
        unlimited_quota: true,
        expires_at: 0,
      },
    },
    status: {
      success: true,
      data: { quota_display_type: "USD", quota_per_unit: 500_000 },
    },
    billingUsage: { object: "list", total_usage: 1_904_108.0288 },
  });

  assert.equal(result.supported, true);
  assert.equal(result.unlimited, true);
  assert.equal(result.used, 19_041.080288);
  assert.equal(result.limit, undefined);
  assert.equal(result.remaining, undefined);
  assert.equal(result.expiresAt, undefined);
});

test("NewAPI Provider 额度保留人民币 Token 和自定义单位口径", () => {
  for (const [quotaDisplayType, expectedUnit, expectedSymbol] of [
    ["CNY", "CNY", "¥"],
    ["TOKENS", "TOKENS", "Token"],
    ["CUSTOM", "CUSTOM", "点"],
  ] as const) {
    const result = normalizeNewApiProviderUsage({
      providerName: "NewAPI",
      fetchedAt: "2026-08-12T00:00:00.000Z",
      tokenUsage: {
        code: true,
        data: {
          object: "token_usage",
          total_granted: 100,
          total_used: 25,
          total_available: 75,
          unlimited_quota: false,
        },
      },
      status: {
        success: true,
        data: {
          quota_display_type: quotaDisplayType,
          quota_per_unit: 10,
          custom_currency_symbol: "点",
          custom_currency_exchange_rate: 2,
          usd_exchange_rate: 7,
        },
      },
    });

    assert.equal(result.unit, expectedUnit);
    assert.equal(result.unitSymbol, expectedSymbol);
    assert.equal(result.limit, quotaDisplayType === "TOKENS" ? 100 : quotaDisplayType === "CNY" ? 70 : 20);
  }
});

test("NewAPI Provider 额度兼容旧账单接口并识别不限额占位值", () => {
  const limited = normalizeNewApiProviderUsage({
    providerName: "Legacy",
    fetchedAt: "2026-08-12T00:00:00.000Z",
    billingSubscription: {
      object: "billing_subscription",
      hard_limit_usd: 20,
      access_until: 1_800_000_000,
    },
    billingUsage: { object: "list", total_usage: 725 },
    status: { success: true, data: { quota_display_type: "USD" } },
  });
  assert.equal(limited.limit, 20);
  assert.equal(limited.used, 7.25);
  assert.equal(limited.remaining, 12.75);

  const unlimited = normalizeNewApiProviderUsage({
    providerName: "Legacy",
    fetchedAt: "2026-08-12T00:00:00.000Z",
    billingSubscription: {
      object: "billing_subscription",
      hard_limit_usd: 100_000_000,
    },
    billingUsage: { object: "list", total_usage: 725 },
    status: { success: true, data: { quota_display_type: "USD" } },
  });
  assert.equal(unlimited.unlimited, true);
  assert.equal(unlimited.limit, undefined);
  assert.equal(unlimited.remaining, undefined);
});

test("NewAPI Token 余额有 60 秒 fresh、SWR 直出与强刷单飞", { timeout: 2_000 }, async (t) => {
  let calls = 0;
  let now = 1_000;
  let gate = Promise.resolve();
  const probe = Promise.withResolvers<void>();
  t.after(() => probe.resolve());
  const service = new NewApiProviderUsageService(
    () => providerConfig,
    {
      now: () => now,
      fetch: async (input) => {
        calls += 1;
        await gate;
        const url = String(input);
        if (url.endsWith("/api/status")) {
          return jsonResponse({
            success: true,
            data: { quota_display_type: "USD", quota_per_unit: 500_000 },
          });
        }
        if (url.endsWith("/api/usage/token/")) {
          return jsonResponse({
            code: true,
            data: {
              object: "token_usage",
              total_granted: 5_000_000,
              total_used: 1_000_000,
              total_available: 4_000_000,
              unlimited_quota: false,
            },
          });
        }
        throw new Error(`unexpected_url:${url}`);
      },
    },
  );

  const [first, second] = await Promise.all([
    service.getSnapshot(),
    service.getSnapshot(),
  ]);
  assert.deepEqual(second, first);
  assert.equal(calls, 2);

  now += 59_999;
  assert.deepEqual(await service.getSnapshot(), first);
  assert.equal(calls, 2);
  now += 1;
  gate = probe.promise;
  const stale = { ...first, stale: true, refreshing: true };
  assert.deepEqual(await Promise.all([service.getSnapshot(), service.getSnapshot()]), [stale, stale]);
  let completed = false;
  const forced = service.getSnapshot(true).then((value) => { completed = true; return value; });
  await setImmediate();
  assert.equal(completed, false);
  assert.equal(calls, 4);
  probe.resolve();
  const fresh = { ...first, fetchedAt: new Date(now).toISOString() };
  assert.deepEqual(await forced, fresh);
  assert.deepEqual(await service.getSnapshot(), fresh);
  assert.equal(calls, 4);
});

test("NewAPI 对不支持的源负缓存五分钟，强刷和密钥轮换均绕过缓存", async () => {
  let config = { ...providerConfig };
  let now = 1_000;
  let calls = 0;
  const service = new NewApiProviderUsageService(() => config, {
    now: () => now,
    fetch: async () => {
      calls += 1;
      return jsonResponse({}, 404);
    },
  });
  const first = await service.getSnapshot();
  assert.equal(first.supported, false);
  assert.equal(calls, 4);

  now += 299_999;
  assert.deepEqual(await service.getSnapshot(), first);
  assert.equal(calls, 4);
  now += 1;
  assert.equal((await service.getSnapshot()).supported, false);
  assert.equal(calls, 8);
  await service.getSnapshot(true);
  assert.equal(calls, 12);
  config = { ...config, apiKey: "rotated-test-key" };
  await service.getSnapshot();
  assert.equal(calls, 16);
});

test("NewAPI 短时上游故障不命中五分钟负缓存", async () => {
  let now = 1_000;
  let calls = 0;
  const service = new NewApiProviderUsageService(() => providerConfig, {
    now: () => now,
    fetch: async () => { calls += 1; return jsonResponse({}, 503); },
  });
  assert.equal((await service.getSnapshot()).supported, false);
  now += 60_000;
  assert.equal((await service.getSnapshot()).supported, false);
  assert.equal(calls, 8);
});

test("NewAPI Provider 额度服务在 Token 接口不存在时回退旧账单接口", async () => {
  const requested: string[] = [];
  const service = new NewApiProviderUsageService(
    () => providerConfig,
    {
      fetch: async (input) => {
        const url = String(input);
        requested.push(url);
        if (url.endsWith("/api/usage/token/")) {
          return jsonResponse({ message: "not found" }, 404);
        }
        if (url.endsWith("/api/status")) {
          return jsonResponse({
            success: true,
            data: { quota_display_type: "USD", quota_per_unit: 500_000 },
          });
        }
        if (url.endsWith("/v1/dashboard/billing/subscription")) {
          return jsonResponse({
            object: "billing_subscription",
            hard_limit_usd: 30,
          });
        }
        if (url.endsWith("/v1/dashboard/billing/usage")) {
          return jsonResponse({ object: "list", total_usage: 500 });
        }
        throw new Error(`unexpected_url:${url}`);
      },
    },
  );

  const result = await service.getSnapshot();

  assert.equal(result.supported, true);
  assert.equal(result.limit, 30);
  assert.equal(result.used, 5);
  assert.equal(requested.length, 4);
});

test("NewAPI Provider 额度服务对不兼容 Provider 稳定降级且不泄露密钥", async () => {
  const service = new NewApiProviderUsageService(
    () => providerConfig,
    {
      fetch: async () => jsonResponse({ error: "secret-key" }, 401),
    },
  );

  const result = await service.getSnapshot();

  assert.equal(result.supported, false);
  assert.doesNotMatch(JSON.stringify(result), /secret-key/);
});

test("NewAPI Provider 额度服务拒绝超大和非 JSON 响应", async () => {
  for (const responseFactory of [
    () => new Response("x".repeat(65 * 1024), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
    () => new Response("<html>login</html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    }),
  ]) {
    const service = new NewApiProviderUsageService(
      () => providerConfig,
      { fetch: async () => responseFactory() },
    );

    const result = await service.getSnapshot();

    assert.equal(result.supported, false);
  }
});

test("NewAPI Provider 额度服务不会用旧 Provider 慢请求覆盖新缓存", async () => {
  let current = providerConfig;
  let releaseOldRequest: (() => void) | undefined;
  const oldRequestGate = new Promise<void>((resolve) => {
    releaseOldRequest = resolve;
  });
  const service = new NewApiProviderUsageService(
    () => current,
    {
      fetch: async (input) => {
        const url = String(input);
        if (url.startsWith("https://newapi.example")) {
          await oldRequestGate;
        }
        if (url.endsWith("/api/status")) {
          return jsonResponse({
            success: true,
            data: { quota_display_type: "USD", quota_per_unit: 500_000 },
          });
        }
        return jsonResponse({
          code: true,
          data: {
            object: "token_usage",
            total_granted: 5_000_000,
            total_used: url.startsWith("https://next.example")
              ? 2_000_000
              : 1_000_000,
            total_available: url.startsWith("https://next.example")
              ? 3_000_000
              : 4_000_000,
            unlimited_quota: false,
          },
        });
      },
    },
  );

  const oldRequest = service.getSnapshot();
  current = {
    ...providerConfig,
    displayName: "Next",
    baseUrl: "https://next.example/v1",
    updatedAt: "2026-08-12T00:00:01.000Z",
  };
  const next = await service.getSnapshot();
  releaseOldRequest?.();
  await oldRequest;
  const cached = await service.getSnapshot();

  assert.equal(next.providerName, "Next");
  assert.equal(next.used, 4);
  assert.deepEqual(cached, next);
});

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}
