import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import type { GatewayCodexAccountUsage } from "./codex-account-service.js";
import type { StoredProviderConfig } from "./provider-config.js";
import {
  ProviderUsageService,
  type ProviderUsageSnapshot,
} from "./provider-usage.js";

const officialProvider: StoredProviderConfig = {
  id: "codex-official",
  type: "codex",
  displayName: "Official Codex",
  enabled: true,
  providerName: "official_codex",
  baseUrl: "https://api.openai.com/v1",
  models: ["gpt-5.4"],
  modelsSource: "remote",
  updatedAt: "2026-09-21T00:00:00.000Z",
  order: 0,
};

const compatibleProvider: StoredProviderConfig = {
  id: "newapi-main",
  type: "openai-compatible",
  displayName: "NewAPI Main",
  enabled: true,
  providerName: "newapi_main",
  baseUrl: "https://newapi.example/v1",
  apiKey: "secret-key",
  models: ["gpt-5.4"],
  modelsSource: "remote",
  updatedAt: "2026-09-21T00:00:00.000Z",
  order: 1,
};

class FakeProviderStore {
  providers = new Map<string, StoredProviderConfig>();

  constructor(...providers: StoredProviderConfig[]) {
    for (const provider of providers) {
      this.providers.set(provider.id, provider);
    }
  }

  getStoredSnapshot(id: string): StoredProviderConfig | undefined {
    return this.providers.get(id);
  }
}

class FakeCodexAccountUsage {
  calls = 0;

  async getSnapshot(): Promise<GatewayCodexAccountUsage> {
    this.calls += 1;
    return {
      supported: true,
      accountType: "chatgpt",
      planType: "pro",
      requiresOpenaiAuth: true,
      rateLimits: [{
        id: "codex",
        name: "Codex",
        planType: "pro",
        primary: {
          usedPercent: 72,
          windowDurationMins: 10_080,
          resetsAt: 1_800_000_000,
        },
        secondary: {
          usedPercent: 12,
          windowDurationMins: 300,
        },
      }],
      resetCreditsAvailable: 2,
      summary: {},
      dailyUsage: [],
      fetchedAt: "2026-09-21T00:00:00.000Z",
    };
  }
}

test("官方 Codex 返回独立限制窗口，60 秒 fresh、10 分钟 SWR 后同步探测", async () => {
  let now = 1_000;
  const store = new FakeProviderStore(officialProvider);
  const codex = new FakeCodexAccountUsage();
  const service = new ProviderUsageService(store, codex, {
    now: () => now,
  });

  const [first, second] = await Promise.all([
    service.getSnapshot(officialProvider.id),
    service.getSnapshot(officialProvider.id),
  ]);

  assert.deepEqual(second, first);
  assert.equal(first.kind, "rate-limits");
  if (first.kind !== "rate-limits") return;
  assert.equal(first.windows[0]?.usedPercent, 72);
  assert.equal(first.windows[0]?.period, "primary");
  assert.equal(first.windows[1]?.windowDurationMins, 300);
  assert.equal(first.resetCreditsAvailable, 2);
  assert.equal(codex.calls, 1);

  now += 59_999;
  assert.deepEqual(await service.getSnapshot(officialProvider.id), first);
  assert.equal(codex.calls, 1);
  now += 1;
  assert.deepEqual(await service.getSnapshot(officialProvider.id), { ...first, stale: true, refreshing: true });
  assert.deepEqual(await service.getSnapshot(officialProvider.id, true), first);
  assert.equal(codex.calls, 2);
  now += 660_000;
  assert.deepEqual(await service.getSnapshot(officialProvider.id), first);
  assert.equal(codex.calls, 3);
});

test("Codex 多槽位 SWR 零阻塞且共享两路并发探测，手动刷新等待同一批实时结果", { timeout: 2_000 }, async (t) => {
  let now = 1_000;
  let gate = Promise.resolve();
  const staleProbe = Promise.withResolvers<void>();
  t.after(() => staleProbe.resolve());
  const codex = new FakeCodexAccountUsage();
  const slotIds = ["default", "slot-1", "slot-2", "slot-3", "slot-4", "slot-5"];
  const probes: string[] = [];
  const disposed: string[] = [];
  const service = new ProviderUsageService(new FakeProviderStore(officialProvider), {
    getSnapshot: () => codex.getSnapshot(),
    async getSnapshotForAccount(_providerId, accountId, forceRefresh) {
      assert.ok(accountId);
      assert.equal(forceRefresh, true);
      probes.push(accountId);
      await gate;
      return { ...await codex.getSnapshot(), fetchedAt: new Date(now).toISOString() };
    },
  }, {
    now: () => now,
    codexOfficialAccount: {
      getActiveAccountId: () => "default",
      listSlotsActiveFirst: () => slotIds.map((id) => ({ id, isDefault: id === "default", hasCredentials: true, createdAt: "", updatedAt: "" })),
    },
    disposeCodexAccountRuntime: async (_providerId, accountId) => { disposed.push(accountId); },
  });
  const initial = await service.getCodexAccountSnapshots(officialProvider.id);
  assert.equal(initial.length, slotIds.length);

  now += 60_000;
  gate = staleProbe.promise;
  probes.length = 0;
  disposed.length = 0;
  const [first, second] = await Promise.all([
    service.getCodexAccountSnapshots(officialProvider.id),
    service.getCodexAccountSnapshots(officialProvider.id),
  ]);
  assert.deepEqual(first, initial.map((value) => ({ ...value, stale: true, refreshing: true })));
  assert.deepEqual(second, first);
  assert.deepEqual(probes, slotIds.slice(0, 2));
  assert.deepEqual(disposed, []);

  let completed = false;
  const forced = service.getCodexAccountSnapshots(officialProvider.id, true).then((items) => {
    completed = true;
    return items;
  });
  await setImmediate();
  assert.equal(completed, false);
  staleProbe.resolve();
  assert.deepEqual(await forced, initial.map((value) => ({ ...value, fetchedAt: new Date(now).toISOString() })));
  assert.deepEqual(probes, slotIds);
  assert.deepEqual(disposed.sort(), slotIds.slice(1));
});

test("OpenAI Compatible 按当前 Provider 配置查询余额", async () => {
  const requested: string[] = [];
  const store = new FakeProviderStore(compatibleProvider);
  const service = new ProviderUsageService(store, new FakeCodexAccountUsage(), {
    fetch: async (input) => {
      const url = String(input);
      requested.push(url);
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
          total_used: 1_250_000,
          total_available: 3_750_000,
          unlimited_quota: false,
        },
      });
    },
  });

  const snapshot = await service.getSnapshot(compatibleProvider.id);

  assert.equal(snapshot.kind, "balance");
  if (snapshot.kind !== "balance") return;
  assert.equal(snapshot.used, 2.5);
  assert.equal(snapshot.remaining, 7.5);
  assert.equal(snapshot.providerId, compatibleProvider.id);
  assert.equal(requested.length, 2);
  assert.ok(requested.every((url) => url.startsWith("https://newapi.example")));
  assert.doesNotMatch(JSON.stringify(snapshot), /secret-key/);
});

test("关闭和不支持的 Provider 不发起远程查询", async () => {
  let fetchCalls = 0;
  const disabled = { ...compatibleProvider, enabled: false };
  const claude: StoredProviderConfig = {
    id: "claude-main",
    type: "claude-code",
    displayName: "Claude Code",
    enabled: true,
    command: "claude",
    homePath: "/tmp/claude",
    defaultModel: "sonnet",
    permissionMode: "default",
    autoApprove: false,
    models: ["sonnet"],
    modelsSource: "manual",
    updatedAt: "2026-09-21T00:00:00.000Z",
    order: 2,
  };
  const store = new FakeProviderStore(disabled, claude);
  const codex = new FakeCodexAccountUsage();
  const service = new ProviderUsageService(store, codex, {
    fetch: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  });

  const disabledSnapshot = await service.getSnapshot(disabled.id);
  const unsupportedSnapshot = await service.getSnapshot(claude.id);

  assert.deepEqual(
    pickUnsupported(disabledSnapshot),
    { kind: "unsupported", reason: "disabled" },
  );
  assert.deepEqual(
    pickUnsupported(unsupportedSnapshot),
    { kind: "unsupported", reason: "not_available" },
  );
  assert.equal(fetchCalls, 0);
  assert.equal(codex.calls, 0);
});

test("多个兼容 Provider 的缓存和并发请求互相隔离", async () => {
  let now = 1_000;
  const secondProvider: StoredProviderConfig = {
    ...compatibleProvider,
    id: "newapi-backup",
    displayName: "NewAPI Backup",
    providerName: "newapi_backup",
    baseUrl: "https://backup.example/v1",
    updatedAt: "2026-09-21T00:00:01.000Z",
    order: 2,
  };
  const calls = new Map<string, number>();
  const store = new FakeProviderStore(compatibleProvider, secondProvider);
  const service = new ProviderUsageService(store, new FakeCodexAccountUsage(), {
    now: () => now,
    fetch: async (input) => {
      const url = new URL(String(input));
      calls.set(url.host, (calls.get(url.host) ?? 0) + 1);
      if (url.pathname === "/api/status") {
        return jsonResponse({
          success: true,
          data: { quota_display_type: "USD", quota_per_unit: 500_000 },
        });
      }
      const backup = url.host === "backup.example";
      return jsonResponse({
        code: true,
        data: {
          object: "token_usage",
          total_granted: 5_000_000,
          total_used: backup ? 2_000_000 : 1_000_000,
          total_available: backup ? 3_000_000 : 4_000_000,
          unlimited_quota: false,
        },
      });
    },
  });

  const [main, backup] = await Promise.all([
    service.getSnapshot(compatibleProvider.id),
    service.getSnapshot(secondProvider.id),
  ]);
  assert.equal(balanceUsed(main), 2);
  assert.equal(balanceUsed(backup), 4);
  assert.equal(calls.get("newapi.example"), 2);
  assert.equal(calls.get("backup.example"), 2);

  await service.getSnapshot(compatibleProvider.id);
  await service.getSnapshot(secondProvider.id);
  assert.equal(calls.get("newapi.example"), 2);
  assert.equal(calls.get("backup.example"), 2);

  now += 60_000;
  await service.getSnapshot(secondProvider.id);
  assert.equal(calls.get("newapi.example"), 2);
  assert.equal(calls.get("backup.example"), 4);
});

test("旧配置慢请求完成后不会覆盖新配置缓存", async () => {
  const store = new FakeProviderStore(compatibleProvider);
  let releaseOldRequest: (() => void) | undefined;
  const oldRequestGate = new Promise<void>((resolve) => {
    releaseOldRequest = resolve;
  });
  let newHostCalls = 0;
  const service = new ProviderUsageService(store, new FakeCodexAccountUsage(), {
    fetch: async (input) => {
      const url = new URL(String(input));
      if (url.host === "newapi.example") {
        await oldRequestGate;
      } else {
        newHostCalls += 1;
      }
      if (url.pathname === "/api/status") {
        return jsonResponse({
          success: true,
          data: { quota_display_type: "USD", quota_per_unit: 500_000 },
        });
      }
      const next = url.host === "next.example";
      return jsonResponse({
        code: true,
        data: {
          object: "token_usage",
          total_granted: 5_000_000,
          total_used: next ? 2_000_000 : 1_000_000,
          total_available: next ? 3_000_000 : 4_000_000,
          unlimited_quota: false,
        },
      });
    },
  });

  const oldRequest = service.getSnapshot(compatibleProvider.id);
  store.providers.set(compatibleProvider.id, {
    ...compatibleProvider,
    displayName: "NewAPI Next",
    baseUrl: "https://next.example/v1",
    updatedAt: "2026-09-21T00:00:01.000Z",
  });
  const next = await service.getSnapshot(compatibleProvider.id);
  releaseOldRequest?.();
  await oldRequest;
  const cached = await service.getSnapshot(compatibleProvider.id);

  assert.equal(balanceUsed(next), 4);
  assert.deepEqual(cached, next);
  assert.equal(newHostCalls, 2);
});

test("Codex 多槽位并发上限 2 路、切号保留缓存并更新 isActive，失败输出脱敏诊断日志", { timeout: 2_000 }, async (t) => {
  let now = 1_000_000;
  let activeAccountId = "default";
  let currentInFlight = 0;
  let maxInFlight = 0;
  let slotProbeCount = 0;
  let failSlot2 = false;
  let hangSlot3 = false;
  const hangGate = Promise.withResolvers<void>();
  t.after(() => hangGate.resolve());
  const slots = ["default", "slot-1", "slot-2", "slot-3"].map((id) => ({
    id,
    isDefault: id === "default",
    hasCredentials: true,
    createdAt: "",
    updatedAt: "",
  }));
  const accounts = new (await import("./codex-account-service.js")).CodexAccountService({
    onNotification() { return () => {}; },
    async readAccount(options) {
      const id = options?.codexAccountId ?? "default";
      return { account: { type: "chatgpt", planType: "plus", email: `${id}@secret-mail.example` }, requiresOpenaiAuth: true };
    },
    async readAccountRateLimits(options) {
      const id = options?.codexAccountId ?? "default";
      slotProbeCount += 1;
      currentInFlight += 1;
      maxInFlight = Math.max(maxInFlight, currentInFlight);
      await setImmediate();
      try {
        if (failSlot2 && id === "slot-2") {
          throw new Error("401 unauthorized bearer sk-secret-token-value https://internal/secret");
        }
        if (hangSlot3 && id === "slot-3") {
          await hangGate.promise;
        }
        return { rateLimits: { limitId: "codex", primary: { usedPercent: 25, windowDurationMins: 300 } } };
      } finally {
        currentInFlight -= 1;
      }
    },
    async readAccountUsage() {
      return {};
    },
  }, { now: () => now });
  t.after(() => accounts.dispose());

  const service = new ProviderUsageService(new FakeProviderStore(officialProvider), accounts, {
    now: () => now,
    codexSlotProbeTimeoutMs: 40,
    codexOfficialAccount: {
      getActiveAccountId: () => activeAccountId,
      listSlotsActiveFirst: () => [...slots].sort((a, b) => Number(b.id === activeAccountId) - Number(a.id === activeAccountId)),
    },
  });

  const first = await service.getCodexAccountSnapshots(officialProvider.id, false);
  assert.equal(first.length, 4);
  assert.equal(maxInFlight, 2);
  assert.equal(slotProbeCount, 4);
  assert.equal(first.find((s) => s.kind === "rate-limits" && s.accountId === "default")?.isActive, true);

  // 模拟切号：只清缺省路由缓存，保留全部槽位缓存且零重查，仅覆写最新 isActive
  activeAccountId = "slot-1";
  accounts.clearDefaultRouteCache();
  service.clearDefaultCodexRouteCache();
  const afterSwitch = await service.getCodexAccountSnapshots(officialProvider.id, false);
  assert.equal(slotProbeCount, 4);
  assert.equal(afterSwitch.find((s) => s.kind === "rate-limits" && s.accountId === "default")?.isActive, false);
  assert.equal(afterSwitch.find((s) => s.kind === "rate-limits" && s.accountId === "slot-1")?.isActive, true);

  // 验证探测失败（鉴权错误 + 单槽位超时）输出脱敏诊断日志且不泄漏敏感凭据/邮箱
  const warnLines: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnLines.push(args.map((a) => String(a)).join(" "));
  };
  t.after(() => { console.warn = origWarn; });

  failSlot2 = true;
  hangSlot3 = true;
  now += 20_000;
  const failed = await service.getCodexAccountSnapshots(officialProvider.id, true);
  hangGate.resolve();
  assert.equal(failed.length, 4);
  const slot2 = failed.find((s) => s.kind === "rate-limits" && s.accountId === "slot-2");
  const slot3 = failed.find((s) => s.kind === "rate-limits" && s.accountId === "slot-3");
  assert.ok(slot2?.kind === "rate-limits" && slot2.error);
  assert.ok(slot3?.kind === "rate-limits" && slot3.error);
  assert.equal(warnLines.some((line) => line.includes("[codex-quota] slot=slot-2 active=false error=auth_401")), true);
  assert.equal(warnLines.some((line) => line.includes("[codex-quota] slot=slot-3 active=false error=codex_slot_probe_timeout")), true);
  assert.doesNotMatch(warnLines.join("\n"), /secret-mail|sk-secret-token|internal\/secret/);
});

function pickUnsupported(snapshot: ProviderUsageSnapshot) {
  return snapshot.kind === "unsupported"
    ? { kind: snapshot.kind, reason: snapshot.reason }
    : { kind: snapshot.kind, reason: undefined };
}

function balanceUsed(snapshot: ProviderUsageSnapshot): number | undefined {
  return snapshot.kind === "balance" ? snapshot.used : undefined;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}
