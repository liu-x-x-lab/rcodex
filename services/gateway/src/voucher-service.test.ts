import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import type http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test, { type TestContext } from "node:test";
import { CodexProviderRuntimeConfig } from "./codex-provider-runtime-config.js";
import { loadGatewayConfig } from "./config.js";
import { GatewayPersistence } from "./persistence.js";
import { MAX_PROVIDER_CONFIGS, VOUCHER_CLAUDE_PROVIDER_ID, VOUCHER_PROVIDER_ID, type OpenAiCompatibleProviderConfig } from "./provider-config.js";
import type { GatewayRouteDeps } from "./routes/gateway-route-context.js";
import { handleProviderRoutes } from "./routes/provider-routes.js";
import { SessionProviderResolver } from "./session-provider-resolver.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";
import { VoucherError, VoucherService } from "./voucher-service.js";

const firstKey = "sk-mock-first";
const replacementKey = "sk-mock-replacement";
const baseUrl = "https://relay.example/v1";
const portal = {
  topupUrl: "https://relay.example/topup?aff=rcodex&utm_source=rcodex_console",
  tokenUrl: "https://relay.example/token?aff=rcodex&utm_source=rcodex_console",
};

const redemptionUrl = "https://relay.rcodex.org/relay/vouchers/redeem";
const voucherCode = "RCX1.fixture";

function fixture(context: TestContext, mockFetch: typeof fetch, timeoutMs?: number, redeem = mockFetch, relayBaseUrl = baseUrl) {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-voucher-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const persistence = new GatewayPersistence(directory);
  const config = loadGatewayConfig({ GATEWAY_DATA_DIR: directory, GATEWAY_VOUCHER_RELAY_BASE_URL: relayBaseUrl });
  const runtime = new CodexProviderRuntimeConfig(config, {
    loadBundledCatalog: async () => ({ models: [{ slug: "gpt-5.6" }] }),
  });
  const appliedKeys: string[] = [];
  const create = (providers = new UnifiedProviderConfigService(persistence, { fetch: mockFetch })) => new VoucherService({
    relayBaseUrl: config.voucherRelayBaseUrl, providers, timeoutMs,
    fetch: (input, init) => String(input) === redemptionUrl ? redeem(input, init) : mockFetch(input, init),
    withProviderMutation: (operation) => operation(),
    applyProvider: async (provider) => {
      const prepared = await runtime.prepare(provider);
      appliedKeys.push(...Object.values(prepared.environment).filter((value) => value.startsWith("sk-")));
    },
  });
  const providers = new UnifiedProviderConfigService(persistence, { fetch: mockFetch });
  return { providers, voucher: create(providers), create, directory, appliedKeys, persistence, config };
}

function assertError(code: string, status: number) {
  return (error: unknown) => error instanceof VoucherError && error.code === code && error.status === status;
}

function redeemedVoucher(expiresAt = Math.floor(Date.now() / 1000) + 3600) {
  return { apiKey: firstKey, baseUrl, expiresAt, label: "体验额度", models: ["first", "fallback"], defaultModel: "fallback" };
}

const tokenzBaseUrl = "https://tokenz.vip/v1";
const claudeModel = "claude-sonnet-4-6";

function tokenzFixture(context: TestContext, probe?: (init: RequestInit | undefined) => Response | Promise<Response>, endpoint = tokenzBaseUrl) {
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  const redemption = { ...redeemedVoucher(expiry), baseUrl: endpoint };
  const requests: string[] = [];
  const setup = fixture(context, async (input, init) => {
    requests.push(String(input));
    if (String(input) === `${endpoint}/models`) {
      return Response.json({ data: [{ id: "first" }, { id: claudeModel }] });
    }
    return probe ? probe(init) : claudeMessage();
  }, undefined, async () => Response.json(redemption), tokenzBaseUrl);
  return { ...setup, requests, redemption, expiry };
}

function claudeMessage() {
  return Response.json({ type: "message", role: "assistant", content: [{ type: "text", text: "H" }] });
}

test("TokenZ 旧体验码重兑后补齐 Claude，固定 ID、独立验权且不改变手工默认项", async (context) => {
  const probes: (RequestInit | undefined)[] = [];
  const setup = tokenzFixture(context, (init) => {
    probes.push(init);
    return claudeMessage();
  });
  const manual = setup.providers.create({ type: "claude-code", enabled: true, apiKey: "manual-key", defaultModel: "manual-model" });
  setup.providers.saveVoucherProvider({ baseUrl: tokenzBaseUrl, apiKey: firstKey, models: ["old"] }, {
    mode: "trial_encrypted", expiresAt: new Date(setup.expiry * 1000).toISOString(),
  });
  for (const code of [voucherCode, voucherCode, "RCX1.replacement"]) {
    if (code !== voucherCode) setup.redemption.apiKey = replacementKey;
    const result = await setup.voucher.upgradeKey(code);
    assert.equal(result.providerId, VOUCHER_PROVIDER_ID);
    assert.doesNotMatch(JSON.stringify(result), /apiKey|sk-mock/);
  }
  assert.deepEqual(setup.requests, Array.from({ length: 3 }, () => [`${tokenzBaseUrl}/models`, `${tokenzBaseUrl}/messages`]).flat());
  assert.deepEqual(probes.map((init) => new Headers(init?.headers).get("x-api-key")), [firstKey, firstKey, replacementKey]);
  for (const init of probes) {
    assert.equal(init?.method, "POST");
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).get("anthropic-version"), "2023-06-01");
    assert.deepEqual(JSON.parse(String(init.body)), { model: claudeModel, max_tokens: 1, messages: [{ role: "user", content: "Hi" }] });
  }
  const reloaded = new UnifiedProviderConfigService(setup.persistence);
  assert.deepEqual(reloaded.list().map((provider) => provider.id), [manual.id, VOUCHER_PROVIDER_ID, VOUCHER_CLAUDE_PROVIDER_ID]);
  const resolver = new SessionProviderResolver(reloaded);
  const claude = resolver.resolveForStart({ provider: "claude-code", providerConfigId: VOUCHER_CLAUDE_PROVIDER_ID }).config;
  assert.equal(claude.type, "claude-code");
  assert.equal(claude.baseUrl, "https://tokenz.vip");
  assert.equal(claude.apiKey, replacementKey);
  assert.equal(claude.defaultModel, claudeModel);
  assert.equal(resolver.resolveForStart({ provider: "claude-code" }).config.id, manual.id);
  assert.equal(reloaded.getStored(manual.id)?.apiKey, "manual-key");
  assert.throws(() => reloaded.save(VOUCHER_CLAUDE_PROVIDER_ID, { baseUrl: "https://other.example" }), /voucher_base_url_locked/);
});

test("Claude 验权拒绝、重定向或非官方预设路径均不影响 OpenAI 体验", async (context) => {
  for (const response of [new Response(null, { status: 403 }), Response.redirect("https://other.example"), Response.json({ data: [] })]) {
    const setup = tokenzFixture(context, () => response);
    assert.equal((await setup.voucher.upgradeKey(voucherCode)).configured, true);
    assert.equal(setup.providers.getStored(VOUCHER_CLAUDE_PROVIDER_ID), undefined);
  }
  const alternate = `${tokenzBaseUrl}/custom`;
  const setup = tokenzFixture(context, undefined, alternate);
  await setup.voucher.upgradeKey(voucherCode);
  assert.deepEqual(setup.requests, [`${alternate}/models`]);
  assert.equal(setup.providers.getStored(VOUCHER_CLAUDE_PROVIDER_ID), undefined);
});

test("换个人 Key 同步 Claude；验权失效或普通入口换 Key 时清理旧凭据", async (context) => {
  let allowed = true;
  const setup = tokenzFixture(context, () => allowed ? claudeMessage() : new Response(null, { status: 403 }));
  await setup.voucher.upgradeKey(voucherCode);
  await setup.voucher.upgradeKey(replacementKey);
  assert.equal(setup.providers.getStored(VOUCHER_CLAUDE_PROVIDER_ID)?.apiKey, replacementKey);
  allowed = false;
  await setup.voucher.upgradeKey(firstKey);
  assert.equal(setup.providers.get(VOUCHER_CLAUDE_PROVIDER_ID)?.enabled, false);
  assert.equal(setup.providers.getStored(VOUCHER_CLAUDE_PROVIDER_ID)?.apiKey, undefined);
  allowed = true;
  await setup.voucher.upgradeKey(voucherCode);
  setup.providers.save(VOUCHER_PROVIDER_ID, { apiKey: replacementKey });
  assert.equal(setup.providers.getStored(VOUCHER_CLAUDE_PROVIDER_ID)?.apiKey, undefined);
  assert.doesNotMatch(readFileSync(path.join(setup.directory, "providers.json"), "utf8"), /sk-mock-first/);
});

test("Claude 探测期间并发互斥，手工修改不会被重兑覆盖", async (context) => {
  const entered = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Response>();
  let pending = false;
  const setup = tokenzFixture(context, () => {
    if (!pending) return claudeMessage();
    entered.resolve();
    return response.promise;
  });
  await setup.voucher.upgradeKey(voucherCode);
  pending = true;
  setup.redemption.apiKey = replacementKey;
  const upgrade = setup.voucher.upgradeKey(voucherCode);
  await entered.promise;
  await assert.rejects(setup.voucher.upgradeKey(voucherCode), assertError("VOUCHER_BUSY", 409));
  setup.providers.save(VOUCHER_CLAUDE_PROVIDER_ID, { displayName: "保留的名称" });
  response.resolve(claudeMessage());
  await assert.rejects(upgrade, assertError("VOUCHER_BUSY", 409));
  assert.equal(setup.providers.getStored(VOUCHER_CLAUDE_PROVIDER_ID)?.displayName, "保留的名称");
  assert.equal(setup.providers.getStored(VOUCHER_PROVIDER_ID)?.apiKey, firstKey);
});

test("到期后不能选择已绑定的 Claude，验权过程中到期则不落盘", async (context) => {
  let now = Date.now();
  context.mock.method(Date, "now", () => now);
  let expireDuringProbe = false;
  const setup = tokenzFixture(context, () => {
    if (expireDuringProbe) now = setup.expiry * 1000;
    return claudeMessage();
  });
  await setup.voucher.upgradeKey(voucherCode);
  const store = path.join(setup.directory, "providers.json");
  const before = readFileSync(store, "utf8");
  setup.redemption.apiKey = replacementKey;
  expireDuringProbe = true;
  await assert.rejects(setup.voucher.upgradeKey(voucherCode), assertError("VOUCHER_EXPIRED", 409));
  assert.equal(readFileSync(store, "utf8"), before);
  assert.equal(setup.voucher.status().trial?.expired, true);
  assert.equal(setup.providers.get(VOUCHER_CLAUDE_PROVIDER_ID)?.enabled, false);
  assert.throws(() => new SessionProviderResolver(setup.providers).resolveBound(VOUCHER_CLAUDE_PROVIDER_ID), /session_provider_config_disabled/);
});

test("Provider 满额时只保留 OpenAI，完全无空位则不发送兑换请求", async (context) => {
  const setup = tokenzFixture(context);
  for (let index = 0; index < MAX_PROVIDER_CONFIGS - 2; index++) {
    setup.providers.create({ type: "claude-code", displayName: `手工 ${index}` });
  }
  await setup.voucher.upgradeKey(voucherCode);
  assert.equal(setup.providers.list().length, MAX_PROVIDER_CONFIGS - 1);
  assert.equal(setup.providers.getStored(VOUCHER_CLAUDE_PROVIDER_ID), undefined);
  setup.providers.delete(VOUCHER_PROVIDER_ID);
  setup.providers.create({ type: "claude-code", displayName: "最后空位" });
  const requestCount = setup.requests.length;
  await assert.rejects(setup.voucher.upgradeKey(voucherCode), assertError("provider_config_save_failed", 503));
  assert.equal(setup.requests.length, requestCount);
});

test("两项配置一次落盘，写入失败不更新内存、持久化或运行环境", async (context) => {
  const setup = tokenzFixture(context);
  await setup.voucher.upgradeKey(voucherCode);
  const store = path.join(setup.directory, "providers.json");
  const before = readFileSync(store, "utf8");
  const write = context.mock.method(setup.persistence, "saveProviderConfigs", () => { throw new Error("test write failure"); });
  await assert.rejects(setup.voucher.upgradeKey(replacementKey), assertError("provider_config_save_failed", 503));
  assert.equal(write.mock.callCount(), 1);
  for (const id of [VOUCHER_PROVIDER_ID, VOUCHER_CLAUDE_PROVIDER_ID]) {
    assert.equal(setup.providers.getStored(id)?.apiKey, firstKey);
  }
  assert.equal(readFileSync(store, "utf8"), before);
  assert.deepEqual(setup.appliedKeys, [firstKey]);
});

test("含星号的脱敏 Key 与体验码在本地直接拦截，不发起远端校验", async (context) => {
  const setup = fixture(context, async () => assert.fail("脱敏 Key 不应发起远端校验请求"));
  await assert.rejects(setup.voucher.upgradeKey("sk-ardQ**********onxc"), assertError("UPGRADE_KEY_INVALID", 400));
  await assert.rejects(setup.voucher.upgradeKey("RCX1.******"), assertError("VOUCHER_INVALID", 400));
});

test("激活 RCX1 原子保存体验状态，保护测试、刷新与普通保存的端点", async (context) => {
  const observed: { url: string; key: string | null }[] = [];
  const { expiresAt } = redeemedVoucher();
  let redemption = Response.json(redeemedVoucher(expiresAt));
  const setup = fixture(context, async (input, init) => {
    const key = new Headers(init?.headers).get("Authorization");
    observed.push({ url: String(input), key });
    return Response.json({ data: key === `Bearer ${firstKey}` ? [] : [{ id: "personal" }] });
  }, undefined, async (input, init) => {
    assert.equal(String(input), redemptionUrl);
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.body, JSON.stringify({ code: voucherCode }));
    assert.equal(new Headers(init?.headers).get("Authorization"), null);
    return redemption;
  });
  const activation = await setup.voucher.upgradeKey(" RCX1.\nfixture ");
  assert.equal(activation.mode, "trial_encrypted");
  assert.equal(activation.defaultModel, "fallback");
  assert.deepEqual(setup.create().status().trial, { label: "体验额度", expiresAt: new Date(expiresAt * 1000).toISOString(), expired: false });
  assert.doesNotMatch(JSON.stringify(activation), /sk-mock|RCX1\.|test-service-voucher-only/);
  assert.doesNotMatch(JSON.stringify(setup.providers.get(VOUCHER_PROVIDER_ID)), /sk-mock/);
  const maliciousUrl = "https://other.example.com/v1";
  assert.throws(() => setup.providers.save(VOUCHER_PROVIDER_ID, { baseUrl: maliciousUrl }), /voucher_base_url_locked/);
  await assert.rejects(setup.providers.test(VOUCHER_PROVIDER_ID, { baseUrl: maliciousUrl }), /voucher_base_url_locked/);
  await assert.rejects(setup.providers.refreshModels(VOUCHER_PROVIDER_ID, { baseUrl: maliciousUrl }), /voucher_base_url_locked/);
  redemption = Response.json({ error: "VOUCHER_EXPIRED" }, { status: 409 });
  await assert.rejects(setup.voucher.upgradeKey(voucherCode), assertError("VOUCHER_EXPIRED", 409));
  assert.deepEqual(observed, [{ url: `${baseUrl}/models`, key: `Bearer ${firstKey}` }]);
  assert.equal(setup.providers.getStored(VOUCHER_PROVIDER_ID)?.apiKey, firstKey);
  const personal = await setup.voucher.upgradeKey(replacementKey);
  assert.equal(personal.mode, "personal_key");
  assert.equal(personal.trial, undefined);
  assert.equal(setup.create().status().mode, "personal_key");
});

test("普通保存以个人 Key 替换体验 Key 后允许变更中转站", async (context) => {
  const setup = fixture(context, async () => Response.json({ data: [{ id: "first" }] }), undefined,
    async () => Response.json(redeemedVoucher()));
  await setup.voucher.upgradeKey(voucherCode);
  setup.providers.save(VOUCHER_PROVIDER_ID, { baseUrl: "https://personal.example/v1", apiKey: replacementKey });
  assert.equal(setup.create().status().mode, "personal_key");
  assert.equal(setup.create().status().baseUrl, "https://personal.example/v1");
});

test("本地状态返回默认中转站与入口，不加载远端数据", (context) => {
  const config = loadGatewayConfig({});
  assert.equal(config.voucherRelayBaseUrl, undefined);
  const setup = fixture(context, async () => assert.fail("状态读取发出了远端请求"));
  const builtin = new VoucherService({
    relayBaseUrl: config.voucherRelayBaseUrl,
    providers: setup.providers,
    withProviderMutation: (operation) => operation(),
    applyProvider: async () => assert.fail("状态读取触发了运行配置写入"),
  });
  assert.deepEqual(builtin.status(), {
    configured: false, mode: "unactivated", baseUrl: "https://tokenz.vip/v1",
    portal: {
      topupUrl: "https://tokenz.vip/topup?aff=rcodex&utm_source=rcodex_console",
      tokenUrl: "https://tokenz.vip/token?aff=rcodex&utm_source=rcodex_console",
    },
  });
  assert.deepEqual(setup.voucher.status(), { configured: false, mode: "unactivated", baseUrl, portal });
  assert.deepEqual(setup.voucher.status(), setup.create().status());
});

test("首次配置先验证中转站并以固定 ID 保存及热生效", async (context) => {
  let requests = 0;
  const setup = fixture(context, async (input, init) => {
    requests++;
    assert.equal(String(input), `${baseUrl}/models`);
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).get("Authorization"), `Bearer ${firstKey}`);
    assert.equal(new Headers(init?.headers).has("X-Instance-Proof"), false);
    return Response.json({ data: [{ id: "first" }, { id: "second" }] });
  });
  const expected = { configured: true, mode: "personal_key", providerId: VOUCHER_PROVIDER_ID, baseUrl, modelCount: 2, defaultModel: "first", portal };
  assert.deepEqual(await setup.voucher.upgradeKey(` ${firstKey} `, false), { ok: true, ...expected });
  assert.deepEqual(setup.create().status(), expected);
  assert.deepEqual(setup.appliedKeys, [firstKey]);
  assert.equal(requests, 1);
  const configPath = path.join(setup.directory, "codex-providers", VOUCHER_PROVIDER_ID, "config.toml");
  assert.match(readFileSync(configPath, "utf8"), /base_url = "https:\/\/relay\.example\/v1"/);
  const storePath = path.join(setup.directory, "providers.json");
  assert.equal(statSync(storePath).mode & 0o777, 0o600);
  assert.equal(setup.providers.getStored(VOUCHER_PROVIDER_ID)?.apiKey, firstKey);
  assert.doesNotMatch(JSON.stringify(setup.voucher.status()), /apiKey|sk-mock/);
});

test("读取旧 Provider 并原地更换密钥，沿用端点、排序与用户保留的模型", async (context) => {
  const legacyBaseUrl = "https://legacy-relay.example/v1";
  const setup = fixture(context, async (input) => {
    assert.equal(String(input), `${legacyBaseUrl}/models`);
    return Response.json({ data: [{ id: "verified" }] });
  });
  const legacy: OpenAiCompatibleProviderConfig & { voucher: unknown } = {
    id: VOUCHER_PROVIDER_ID, type: "openai-compatible", providerName: VOUCHER_PROVIDER_ID,
    displayName: "体验算力", enabled: true, baseUrl: legacyBaseUrl, apiKey: firstKey,
    models: ["chosen"], defaultModel: "chosen", modelsSource: "manual", order: 5, updatedAt: "2026-12-10",
    voucher: { mode: "trial_pool", portal: { tokenUrl: "https://old.example/token" } },
  };
  setup.persistence.saveProviderConfigs([legacy]);
  const voucher = setup.create();
  assert.deepEqual(voucher.status(), {
    configured: true, mode: "personal_key", providerId: VOUCHER_PROVIDER_ID, baseUrl: legacyBaseUrl, modelCount: 1, defaultModel: "chosen", portal,
  });
  await voucher.upgradeKey(replacementKey, false);
  const stored = setup.persistence.loadProviderConfigs()[0];
  assert.equal(stored.id, VOUCHER_PROVIDER_ID);
  assert.equal(stored.apiKey, replacementKey);
  assert.equal(stored.order, 5);
  assert.equal(stored.baseUrl, legacyBaseUrl);
  assert.equal(stored.defaultModel, "chosen");
  assert.deepEqual(stored.models, ["chosen"]);
  assert.equal("voucher" in stored, false);
  await voucher.upgradeKey(replacementKey, true);
  assert.equal(voucher.status().defaultModel, "verified");
});

test("校验失败、异常响应及超大响应保持旧 Key 和运行配置", async (context) => {
  const responses = [
    Response.json({ message: replacementKey }, { status: 401 }),
    Response.json({}, { status: 503 }),
    Response.json({ data: [] }),
    new Response("x".repeat(513 * 1024)),
  ];
  const setup = fixture(context, async (input, init) => {
    assert.equal(String(input), `${baseUrl}/models`);
    const authorization = new Headers(init?.headers).get("Authorization");
    if (authorization === `Bearer ${firstKey}`) return Response.json({ data: [{ id: "first" }] });
    assert.equal(authorization, `Bearer ${replacementKey}`);
    return responses.shift()!;
  });
  await setup.voucher.upgradeKey(firstKey);
  const store = path.join(setup.directory, "providers.json");
  const before = readFileSync(store, "utf8");
  await assert.rejects(setup.voucher.upgradeKey(replacementKey, false), assertError("UPGRADE_KEY_INVALID", 400));
  while (responses.length) {
    await assert.rejects(setup.voucher.upgradeKey(replacementKey), assertError("UPGRADE_KEY_UNREACHABLE", 502));
  }
  assert.equal(readFileSync(store, "utf8"), before);
  assert.equal(setup.providers.getStored(VOUCHER_PROVIDER_ID)?.apiKey, firstKey);
  assert.deepEqual(setup.appliedKeys, [firstKey]);
});

test("兑换失败、畸形响应和上游拒绝均不修改已保存配置", async (context) => {
  const responses: [Response, string, number][] = [
    [Response.json({ error: "VOUCHER_INVALID" }, { status: 400 }), "VOUCHER_INVALID", 400],
    [Response.json({ error: "RATE_LIMITED" }, { status: 429 }), "RATE_LIMITED", 429],
    [Response.json({ error: firstKey }, { status: 503 }), "VOUCHER_SERVICE_UNAVAILABLE", 503],
    [Response.redirect("https://example.com"), "VOUCHER_SERVICE_UNAVAILABLE", 503],
    [new Response("x".repeat(32769)), "VOUCHER_SERVICE_UNAVAILABLE", 503],
    [Response.json({ ...redeemedVoucher(), baseUrl: "https://example.com/v1" }), "VOUCHER_SERVICE_UNAVAILABLE", 503],
    [Response.json({ ...redeemedVoucher(), apiKey: "sk-***" }), "VOUCHER_SERVICE_UNAVAILABLE", 503],
    [Response.json(redeemedVoucher(1)), "VOUCHER_EXPIRED", 409],
    [Response.json(redeemedVoucher()), "UPGRADE_KEY_INVALID", 400],
  ];
  const modelCalls: string[] = [];
  const setup = fixture(context, async (input) => {
    modelCalls.push(String(input));
    return Response.json({ upstreamError: firstKey }, { status: 401 });
  }, undefined, async () => {
    const current = responses[0];
    assert.ok(current);
    return current[0];
  });
  setup.providers.saveVoucherProvider({ baseUrl, apiKey: replacementKey, models: ["original"] });
  const store = path.join(setup.directory, "providers.json");
  const before = readFileSync(store, "utf8");
  while (responses.length) {
    const [, code, status] = responses[0]!;
    await assert.rejects(setup.voucher.upgradeKey(voucherCode), assertError(code, status));
    responses.shift();
    assert.equal(readFileSync(store, "utf8"), before);
  }
  assert.deepEqual(modelCalls, [`${baseUrl}/models`]);
  assert.deepEqual(setup.appliedKeys, []);
});

test("并发换 Key 互斥，验证期间的其他 Provider 修改不会被覆盖", async (context) => {
  const response = Promise.withResolvers<Response>();
  const setup = fixture(context, async () => response.promise);
  setup.providers.saveVoucherProvider({ baseUrl, apiKey: firstKey, models: ["original"] });
  const upgrade = setup.voucher.upgradeKey(replacementKey);
  await assert.rejects(setup.voucher.upgradeKey(replacementKey), assertError("VOUCHER_BUSY", 409));
  setup.providers.save(VOUCHER_PROVIDER_ID, { displayName: "已更新" });
  response.resolve(Response.json({ data: [{ id: "first" }] }));
  await assert.rejects(upgrade, assertError("VOUCHER_BUSY", 409));
  assert.equal(setup.providers.getStored(VOUCHER_PROVIDER_ID)?.apiKey, firstKey);
});

test("中转站校验超时后返回固定错误并释放并发锁", async (context) => {
  let calls = 0;
  const setup = fixture(context, async (_input, init) => {
    if (++calls > 2) return Response.json({ data: [{ id: "first" }] });
    assert.ok(init?.signal);
    return new Promise((_resolve, reject) => {
      const keepAlive = setTimeout(() => reject(new Error("timeout signal missing")), 150);
      init.signal!.addEventListener("abort", () => {
        clearTimeout(keepAlive);
        reject(init.signal!.reason);
      }, { once: true });
    });
  }, 5);
  await assert.rejects(setup.voucher.upgradeKey(voucherCode), assertError("VOUCHER_SERVICE_UNAVAILABLE", 503));
  await assert.rejects(setup.voucher.upgradeKey(firstKey), assertError("UPGRADE_KEY_UNREACHABLE", 502));
  assert.equal(setup.voucher.status().configured, false);
  assert.equal((await setup.voucher.upgradeKey(firstKey)).configured, true);
});

test("路由仅接受用户认证，拒绝超大正文且停止处理旧核销入口", async (context) => {
  const setup = fixture(context, async () => Response.json({ message: firstKey }, { status: 401 }));
  async function route(method: string, url: string, body: string, authorizedAsUser: boolean) {
    const requestUrl = new URL(url, "http://gateway.example");
    const req = Object.assign(Readable.from([body]), { headers: {} }) as unknown as http.IncomingMessage;
    const headers = new Map<string, string>();
    let status: number | undefined;
    let payload = "";
    const res = {
      req,
      setHeader: (name: string, value: string) => headers.set(name, value),
      writeHead: (code: number) => { status = code; },
      end: (bytes: Buffer) => { payload = bytes.toString(); },
    } as unknown as http.ServerResponse;
    const handled = await handleProviderRoutes({
      req, res, requestUrl, url, pathname: requestUrl.pathname, method, authorizedAsUser, authorizedAsBoard: false,
    }, { voucherService: setup.voucher, config: setup.config } as GatewayRouteDeps);
    if (!handled) return undefined;
    assert.equal(headers.get("Cache-Control"), "no-store");
    return { status, payload: JSON.parse(payload) };
  }
  assert.equal((await route("GET", "/providers/voucher/status", "", false))?.status, 401);
  assert.deepEqual((await route("GET", "/providers/voucher/status?refresh=1", "", true))?.payload, setup.voucher.status());
  assert.equal(await route("POST", "/providers/voucher/redeem", "{}", true), undefined);
  const upgradeUrl = "/providers/voucher/upgrade-key";
  assert.equal((await route("POST", upgradeUrl, "x".repeat(8193), true))?.payload.error, "UPGRADE_KEY_INVALID");
  const result = await route("POST", upgradeUrl, JSON.stringify({ apiKey: firstKey }), true);
  assert.equal(result?.status, 400);
  assert.equal(result?.payload.error, "UPGRADE_KEY_INVALID");
  assert.doesNotMatch(JSON.stringify(result), /sk-mock/);
});
