import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { ClaudeCodeRuntimeClient } from "./claude-code-runtime-client.js";
import { ClaudeQuotaService } from "./claude-quota-service.js";
import type { ClaudeCodeProviderConfig } from "./provider-config.js";
import { buildProviderQuotaSummary, handleProviderQuotaSummaryRoute, type ProviderQuotaSummaryDeps, type QuotaSummaryEntry } from "./provider-quota-summary-route.js";

const provider: ClaudeCodeProviderConfig = {
  id: "c", displayName: "Claude", type: "claude-code", enabled: true, command: "claude", homePath: "",
  models: [], defaultModel: "", permissionMode: "default", autoApprove: false,
  updatedAt: "1", order: 0, modelsSource: "remote",
};
const rate = (utilization: number | null, resets_at: string | null = null) => ({ utilization, resets_at });
const success = {
  email: "identity-A",
  usage: {
    subscription_type: "pro", rate_limits_available: true,
    rate_limits: {
      five_hour: rate(9, "2026-01-01T00:00:00.900Z"), seven_day: rate(64, "invalid"),
      seven_day_opus: rate(102), seven_day_sonnet: rate(-2),
      model_scoped: [
        { display_name: "Opus", ...rate(1) }, { display_name: "Fable", ...rate(12) },
        { display_name: "Empty", ...rate(null) }, { display_name: "Invalid", ...rate(NaN) },
      ],
    },
  },
};
type Reader = ConstructorParameters<typeof ClaudeQuotaService>[0]["readPlanUsage"];
type Batch = { items: QuotaSummaryEntry[]; batchId: string; revision: number; pending: boolean };
const cursor = (b: Batch) => "batchId=" + b.batchId + "&after=" + b.revision;

function fixture() {
  const state = { now: 0, calls: 0, read: (async () => success) as Reader };
  const service = new ClaudeQuotaService({
    readPlanUsage(config) { state.calls++; return state.read(config); },
  }, () => state.now);
  const deps: Omit<ProviderQuotaSummaryDeps, "writeJson"> = {
    getProviders: () => [provider], claudeQuotaService: service,
    antigravityInstaller: {} as never, usageService: {} as never,
  };
  async function request(query = "partial=1", expected = 200) {
    let result!: Batch;
    const res = new http.ServerResponse({ method: "GET" } as http.IncomingMessage);
    await handleProviderQuotaSummaryRoute(res, "GET", "/providers/usage-summary", new URLSearchParams(query), {
      ...deps, writeJson(_, status, body) { assert.equal(status, expected); result = body as Batch; },
    });
    return result;
  }
  return { state, service, deps, request, load: async (force = false) => (await buildProviderQuotaSummary(deps, force)).items };
}

function snapshot(item: QuotaSummaryEntry) {
  assert.ok(item.snapshot?.kind === "rate-limits");
  return item.snapshot;
}

test("Claude 汇总共用原始读数，逐模型源映射窗口、时间与身份", async () => {
  const { deps, state, load } = fixture();
  deps.getProviders = () => [provider, { ...provider, id: "other", displayName: "Second" }];
  const [items] = await Promise.all([load(), load()]);
  assert.equal(state.calls, 1);
  const item = items[1]!;
  assert.equal(item.providerId, "other");
  assert.equal(item.accountId, "default");
  assert.ok(item.loggedIn && item.isActive && item.checkedAt);
  const s = snapshot(item);
  assert.equal(s.providerName, "Second");
  assert.equal(s.source, "claude-account");
  assert.equal(s.planType, "pro");
  assert.equal(s.email, success.email);
  assert.deepEqual(s.windows.map(w => [w.name ?? w.id, w.period, w.windowDurationMins, w.usedPercent, w.resetsAt]), [
    ["five_hour", "primary", 300, 9, 1767225600], ["seven_day", "secondary", 10080, 64, undefined],
    ["Opus", "secondary", 10080, 100, undefined], ["Sonnet", "secondary", 10080, 0, undefined],
    ["Fable", "secondary", 10080, 12, undefined],
  ]);
  await load(true);
  assert.equal(state.calls, 1);
  state.now = 59_999;
  await load();
  assert.equal(state.calls, 1);
  state.now++;
  await load();
  assert.equal(state.calls, 2);
});

test("Claude 停用、API Key、自定义地址不探测，未注入服务时保持原行为", async () => {
  const { deps, state, load, request } = fixture();
  deps.getProviders = () => [{ ...provider, enabled: false }, { ...provider, apiKey: "test" }, { ...provider, baseUrl: "https://example.org" }];
  assert.deepEqual(await load(), []);
  assert.deepEqual((await request()).items, []);
  assert.equal(state.calls, 0);
  deps.getProviders = () => [provider];
  delete deps.claudeQuotaService;
  assert.deepEqual(await load(), []);
});

for (const reason of ["ENOENT", "未登录", "无订阅额度"]) {
  test("Claude 清除旧额度：" + reason, async () => {
    const { state, load } = fixture();
    assert.equal((await load()).length, 1);
    state.now = 20_000;
    state.read = async () => {
      if (reason === "ENOENT") throw Object.assign(new Error(), { code: "ENOENT" });
      return { usage: { subscription_type: reason === "未登录" ? null : "pro", rate_limits_available: reason === "未登录", rate_limits: null } };
    };
    assert.deepEqual(await load(true), []);
    assert.deepEqual(await load(), []);
  });
}

for (const reason of ["空额度", "超时", "429"]) {
  test("Claude 失败退避、旧值与可重试错误：" + reason, async () => {
    const { state, load, service } = fixture();
    await load();
    state.now = 60_000;
    state.read = async () => {
      if (reason === "空额度") return { usage: { ...success.usage, rate_limits: null } };
      throw new Error(reason === "429" ? "429 sensitive" : "claude_usage_timeout");
    };
    const [old] = await load(true);
    assert.ok(old?.stale && snapshot(old).error && !old.error);
    assert.equal(snapshot(old).windows.length, 5);
    await load(true);
    assert.equal(state.calls, 2);
    service.reset();
    const [empty] = await load();
    assert.ok(empty?.error && !empty.error.includes("sensitive"));
    assert.deepEqual(snapshot(empty).windows, []);
    assert.equal(snapshot(empty).email, undefined);
    state.now += 10_000;
    await load();
    assert.equal(state.calls, 3);
    state.read = async () => success;
    assert.equal(snapshot((await load(true))[0]!).planType, "pro");
    assert.equal(state.calls, 4);
  });
}

test("Claude 冷启动无占位，过期刷新先读缓存，单账号只接受 default", async () => {
  const { request, state } = fixture();
  const target = "&providerId=c&accountId=default";
  await request("refresh=1&providerId=c&accountId=x", 404);
  const first = await request("refresh=1" + target);
  assert.ok(first.pending);
  assert.deepEqual(first.items, []);
  const end = await request(cursor(first) + target);
  assert.ok(!end.pending && end.items.length === 1);
  state.now = 60_000;
  const gate = Promise.withResolvers<typeof success>();
  state.read = () => gate.promise;
  const stale = await request();
  assert.ok(stale.pending && stale.items[0]?.refreshing);
  gate.resolve({ ...success, email: "identity-B" });
  const fresh = await request(cursor(stale));
  assert.equal(snapshot(fresh.items[0]!).email, "identity-B");
  assert.equal(fresh.pending, false);
});

for (const fail of [false, true]) {
  test("Claude 换号后旧探测迟到不影响新请求和退避，旧批次失效 " + fail, async () => {
    const { state, service, request, load } = fixture();
    const a = Promise.withResolvers<typeof success>();
    const b = Promise.withResolvers<typeof success>();
    state.read = () => a.promise;
    const first = await request();
    const wait = request(cursor(first), 404);
    const old = load();
    service.reset();
    state.read = () => b.promise;
    const next = await request();
    assert.notEqual(next.batchId, first.batchId);
    if (fail) a.reject(new Error("429"));
    else a.resolve(success);
    assert.deepEqual(await old, []);
    await wait;
    await request(cursor(first), 404);
    const another = load();
    assert.equal(state.calls, 2);
    b.reject(new Error("failed"));
    const [entry] = await another;
    assert.ok(entry?.error && !snapshot(entry).email);
    assert.deepEqual(snapshot(entry).windows, []);
    assert.deepEqual((await request(cursor(next))).items, [entry]);
  });
}

test("Claude 失败不影响 Codex、agy、余额，换号不影响独立批次", async () => {
  const { deps, state, load, request, service } = fixture();
  state.read = async () => { throw new Error("failure"); };
  deps.getProviders = () => [provider,
    { ...provider, id: "codex", type: "codex", providerName: "official", baseUrl: "" },
    { ...provider, id: "agy", type: "antigravity" } as never,
    { ...provider, id: "balance", type: "openai-compatible" } as never,
  ];
  deps.usageService = {
    canRefreshCodexAccount: () => true,
    getSnapshot: async (id: string) => ({ kind: id === "codex" ? "rate-limits" : "balance", windows: [], remaining: 100 }),
  } as never;
  const status = { installed: true, accounts: [{ id: "agy", loggedIn: true }] };
  deps.antigravityAccountService = {
    getStatus: async () => status, refreshQuotas: async () => status, canRefreshQuotaAccount: () => true,
  } as never;
  const items = await load();
  assert.ok(items[0]?.error);
  assert.deepEqual(items.slice(1).map(i => [i.kind, i.error]), [["rate-limits", undefined], ["antigravity", undefined], ["balance", undefined]]);
  for (const id of ["codex", "agy"]) {
    const target = "&providerId=" + id + "&accountId=" + id;
    const batch = await request("refresh=1" + target);
    service.reset();
    await setImmediate();
    const result = await request(cursor(batch) + target);
    assert.equal(result.items[0]?.providerId, id);
  }
});

test("Claude 先返回但汇总尚在等待余额时换号，也不交付旧身份", async () => {
  const { deps, load, service } = fixture();
  const delay = Promise.withResolvers<void>();
  deps.getProviders = () => [provider, { ...provider, id: "balance", type: "openai-compatible" } as never];
  deps.usageService = { async getSnapshot() { await delay.promise; return { kind: "balance" }; } } as never;
  const pending = load();
  await setImmediate();
  service.reset();
  delay.resolve();
  assert.deepEqual((await pending).map(item => item.providerId), ["balance"]);
});

for (const timeout of [false, true]) {
  test("Claude 只开控制通道，隔离宿主令牌，结束关闭进程 timeout=" + timeout, async t => {
    const previous = process.env.CLAUDE_CODE_OAUTH_TOKEN;
    process.env.CLAUDE_CODE_OAUTH_TOKEN = "test";
    t.after(() => {
      if (previous === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
      else process.env.CLAUDE_CODE_OAUTH_TOKEN = previous;
    });
    let closed = false;
    let signal!: AbortSignal;
    const client = new ClaudeCodeRuntimeClient({} as never, ({ options }) => {
      assert.equal(options?.env?.CLAUDE_CODE_OAUTH_TOKEN, undefined);
      assert.equal(options?.env?.CLAUDE_CONFIG_DIR, "test-home");
      assert.equal(options?.persistSession, false);
      assert.equal(options?.strictMcpConfig, true);
      assert.deepEqual(options?.settingSources, ["user"]);
      signal = options!.abortController!.signal;
      return {
        accountInfo: async () => { throw new Error("email unavailable"); },
        usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async (options: unknown) => {
          assert.deepEqual(options, { skipBehaviors: true });
          return timeout ? new Promise(() => {}) : success.usage;
        },
        close: () => { closed = true; },
      } as never;
    });
    const result = client.readPlanUsage({ ...provider, homePath: "test-home" }, 30);
    if (timeout) await assert.rejects(result, /claude_usage_timeout/);
    else assert.deepEqual(await result, { usage: success.usage, email: undefined });
    assert.ok(signal.aborted && closed);
  });
}

test("Claude 热缓存换号后旧批次不可续读，新账号失败不带旧读数", async () => {
  const { service, state, request, load } = fixture();
  await load();
  const batch = await request();
  assert.equal(snapshot(batch.items[0]!).email, success.email);
  service.reset();
  await request(cursor(batch), 404);
  state.read = async () => { throw new Error("failed"); };
  const [item] = await load();
  assert.ok(item?.error);
  assert.equal(snapshot(item).email, undefined);
  assert.deepEqual(snapshot(item).windows, []);
});

test("Claude 失败日志只包含错误码或已知内部名称，未登录、未安装及旧探测保持静默", async t => {
  const warn = t.mock.method(console, "warn", () => {});
  const { service, state, load } = fixture();
  state.read = async () => ({ usage: { subscription_type: null, rate_limits_available: false, rate_limits: null } });
  await load();
  for (const code of ["ENOENT", "claude_runtime_not_installed"]) {
    service.reset();
    state.read = async () => { throw Object.assign(new Error(), { code }); };
    await load();
  }
  service.reset();
  state.read = async () => { throw new Error("claude_usage_timeout"); };
  const old = load();
  service.reset();
  await old;
  assert.equal(warn.mock.callCount(), 0);

  for (const [message, code, expected] of [
    ["claude_usage_timeout", undefined, "claude_usage_timeout"],
    ["claude_usage_unavailable", undefined, "claude_usage_unavailable"],
    ["claude_usage_timeout", "ETIMEDOUT", "ETIMEDOUT"],
    ["SDK failure user@example.invalid", undefined, "unknown"],
    ["SDK failure", "/private/user@example.invalid", "unknown"],
  ] as const) {
    service.reset();
    state.read = async () => { throw Object.assign(new Error(message), { code }); };
    const [item] = await load();
    assert.equal(item?.error, "读取 Claude 额度失败，请稍后重试。");
    assert.deepEqual(warn.mock.calls.at(-1)?.arguments, ["[claude-quota] " + expected]);
    await load(true);
  }
  assert.equal(warn.mock.callCount(), 5);
});

test("SDK 缺少实验性额度接口时关闭探测，静默跳过并复用缓存", async () => {
  let closed = 0;
  const client = new ClaudeCodeRuntimeClient({} as never, () => ({
    close() { closed++; },
  }) as never);
  const service = new ClaudeQuotaService(client);
  for (let i = 0; i < 2; i++) {
    const source = service.start(provider, false);
    await source.done;
    assert.deepEqual(source.read(), []);
  }
  assert.equal(closed, 1);
});
