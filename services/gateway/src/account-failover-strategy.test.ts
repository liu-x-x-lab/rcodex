import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  AccountFailoverCoordinator,
  buildFailoverPolicyKey,
  parseAutoFailoverPolicyBody,
  type FailoverAccountCandidate,
  type FailoverSelectionStrategy,
} from "./account-failover-coordinator.js";
import { parseCodexQuotaWait } from "./account-quota-wait-parser.js";
import { handleAntigravityAccountRoute } from "./antigravity-account-route.js";
import { AntigravityAccountService } from "./antigravity-account-service.js";
import type { GatewayCodexRateLimit } from "./codex-account-service.js";
import { handleOfficialCodexAccountRoute } from "./codex-official-account-route.js";
import { CodexOfficialAccountService } from "./codex-official-account-service.js";
import type { StoredProviderConfig } from "./provider-config.js";

const NOW_MS = Date.parse("2027-01-01T10:00:00.000Z");
const inHours = (hours: number) => new Date(NOW_MS + hours * 60 * 60_000).toISOString();

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-failover-strategy-test-"));
}

function candidate(id: string, extra: Partial<FailoverAccountCandidate> = {}): FailoverAccountCandidate {
  return { id, hasCredentials: true, loggedIn: true, ...extra };
}

function pick(
  coord: AccountFailoverCoordinator,
  candidates: FailoverAccountCandidate[],
  strategy?: FailoverSelectionStrategy,
): string | undefined {
  return coord.selectBestCandidate({
    runtime: "codex",
    providerConfigId: "codex-official",
    candidates,
    excludeAccountId: "failed",
    nowMs: NOW_MS,
    ...(strategy ? { strategy } : {}),
  })?.id;
}

test("selection strategy: default keeps most-remaining order even when resetsAt is present", () => {
  const coord = new AccountFailoverCoordinator({ now: () => NOW_MS });
  const candidates = [
    candidate("soon-reset", { cachedRemainingPercent: 40, resetsAt: inHours(2) }),
    candidate("most-left", { cachedRemainingPercent: 90, resetsAt: inHours(100) }),
  ];
  assert.equal(coord.resolveSelectionStrategy(buildFailoverPolicyKey("codex", "codex-official")), "most-remaining");
  assert.equal(pick(coord, candidates), "most-left");
});

test("selection strategy: earliest-reset prefers the soonest future reset among accounts with quota", () => {
  const coord = new AccountFailoverCoordinator({ now: () => NOW_MS });
  coord.setSelectionStrategy(buildFailoverPolicyKey("codex", "codex-official"), "earliest-reset");
  const candidates = [
    candidate("late", { cachedRemainingPercent: 90, resetsAt: inHours(100) }),
    candidate("soon", { cachedRemainingPercent: 40, resetsAt: inHours(2) }),
    candidate("no-reset", { cachedRemainingPercent: 95 }),
    candidate("unknown"),
  ];
  assert.equal(pick(coord, candidates), "soon");
  // 无重置时间的有余量账号排在有重置时间的之后，但仍先于余量未知的账号。
  assert.equal(pick(coord, candidates.filter((c) => c.id !== "soon" && c.id !== "late")), "no-reset");
});

test("selection strategy: earliest-reset treats past resetsAt as unknown instead of ranking it first", () => {
  const coord = new AccountFailoverCoordinator({ now: () => NOW_MS });
  const candidates = [
    candidate("stale", { cachedRemainingPercent: 50, resetsAt: inHours(-1) }),
    candidate("garbage", { cachedRemainingPercent: 50, resetsAt: "not-a-date" }),
    candidate("future", { cachedRemainingPercent: 30, resetsAt: inHours(20) }),
  ];
  assert.equal(pick(coord, candidates, "earliest-reset"), "future");
});

test("selection strategy: earliest-reset demotes accounts at or below the low-remaining threshold", () => {
  const coord = new AccountFailoverCoordinator({ now: () => NOW_MS });
  const candidates = [
    candidate("nearly-empty", { cachedRemainingPercent: 5, resetsAt: inHours(1) }),
    candidate("no-reset", { cachedRemainingPercent: 60 }),
    candidate("healthy", { cachedRemainingPercent: 30, resetsAt: inHours(30) }),
  ];
  assert.equal(pick(coord, candidates, "earliest-reset"), "healthy");
  assert.equal(pick(coord, candidates.filter((c) => c.id !== "healthy"), "earliest-reset"), "no-reset");
  // 只剩零头账号时仍然可选，优先于余量未知的账号。
  assert.equal(
    pick(coord, [candidate("nearly-empty", { cachedRemainingPercent: 3, resetsAt: inHours(1) }), candidate("unknown")], "earliest-reset"),
    "nearly-empty",
  );
});

test("selection strategy: earliest-reset breaks equal reset times by remaining percent, then skips cooled accounts", () => {
  const coord = new AccountFailoverCoordinator({ now: () => NOW_MS });
  const sameReset = inHours(3);
  const candidates = [
    candidate("less", { cachedRemainingPercent: 20, resetsAt: sameReset }),
    candidate("more", { cachedRemainingPercent: 70, resetsAt: sameReset }),
    candidate("later", { cachedRemainingPercent: 99, resetsAt: inHours(50) }),
  ];
  assert.equal(pick(coord, candidates, "earliest-reset"), "more");

  coord.markCooldown({
    runtime: "codex",
    providerConfigId: "codex-official",
    accountId: "more",
    scopeKey: "*",
    cooldownUntilMs: NOW_MS + 60 * 60_000,
    reason: "usage_limit_reached",
    source: "upstream_error",
  });
  assert.equal(pick(coord, candidates, "earliest-reset"), "less");
});

test("selection strategy: policy persists independently of the auto-failover switch", () => {
  const dir = makeTempDir();
  try {
    const stateFile = path.join(dir, "account-failover-state.json");
    const codexKey = buildFailoverPolicyKey("codex", "codex-official");
    const coord = new AccountFailoverCoordinator({ stateFilePath: stateFile, now: () => NOW_MS });
    coord.setSelectionStrategy("antigravity", "earliest-reset");
    coord.setSelectionStrategy(codexKey, "earliest-reset");
    // 旧客户端只切开关，不能清掉策略。
    coord.setAutoFailoverEnabled(codexKey, false);

    const reloaded = new AccountFailoverCoordinator({ stateFilePath: stateFile, now: () => NOW_MS });
    assert.equal(reloaded.resolveSelectionStrategy("antigravity"), "earliest-reset");
    // 只改过策略的条目：开关仍走默认规则。
    assert.equal(reloaded.resolveAutoFailoverEnabled("antigravity", 2), true);
    assert.equal(reloaded.resolveSelectionStrategy(codexKey), "earliest-reset");
    assert.equal(reloaded.resolveAutoFailoverEnabled(codexKey, 3), false);

    // 旧版状态文件（无 selectionStrategy）与非法值都回落默认策略。
    fs.writeFileSync(stateFile, JSON.stringify({
      version: 1,
      policies: {
        [codexKey]: { autoFailoverEnabled: true },
        antigravity: { selectionStrategy: "random" },
      },
      cooldowns: [],
      updatedAt: new Date(NOW_MS).toISOString(),
    }));
    const legacy = new AccountFailoverCoordinator({ stateFilePath: stateFile, now: () => NOW_MS });
    assert.equal(legacy.resolveSelectionStrategy(codexKey), "most-remaining");
    assert.equal(legacy.resolveAutoFailoverEnabled(codexKey, 1), true);
    assert.equal(legacy.resolveSelectionStrategy("antigravity"), "most-remaining");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("selection strategy: ensureHealthyActiveAccount switches using the configured strategy", async () => {
  const coord = new AccountFailoverCoordinator({ now: () => NOW_MS });
  coord.setSelectionStrategy("antigravity", "earliest-reset");
  let active = "blocked";
  coord.registerRuntime("antigravity", "antigravity", {
    getActiveAccountId: () => active,
    getCandidates: () => [
      candidate("blocked", { cachedRemainingPercent: 0 }),
      candidate("late", { cachedRemainingPercent: 90, resetsAt: inHours(120) }),
      candidate("soon", { cachedRemainingPercent: 30, resetsAt: inHours(4) }),
    ],
    switchToAccount: (target) => {
      active = target;
    },
  });
  const switched = await coord.ensureHealthyActiveAccount({ runtime: "antigravity", model: "gemini-4-neon" });
  assert.equal(switched, "soon");
  assert.equal(active, "soon");
});

test("selection strategy: handleRateLimitFailure switches using earliest-reset for a named codex provider", async () => {
  const coord = new AccountFailoverCoordinator({ now: () => NOW_MS });
  coord.setSelectionStrategy(buildFailoverPolicyKey("codex", "codex-official"), "earliest-reset");
  let active = "failed";
  coord.registerRuntime("codex", "codex-official", {
    getActiveAccountId: () => active,
    getCandidates: () => [
      candidate("failed", { cachedRemainingPercent: 0 }),
      candidate("late", { cachedRemainingPercent: 90, resetsAt: inHours(120) }),
      candidate("soon", { cachedRemainingPercent: 30, resetsAt: inHours(4) }),
    ],
    switchToAccount: (target) => {
      active = target;
    },
  });

  const parsed = parseCodexQuotaWait({
    errorText: "usage limit reached, try again in 30m",
    codexErrorInfo: "UsageLimitExceeded",
    nowMs: NOW_MS,
  });
  assert.equal(parsed.matched, true);
  if (!parsed.matched) return;

  const result = await coord.handleRateLimitFailure({
    runtime: "codex",
    providerConfigId: "codex-official",
    failedAccountId: "failed",
    parsed,
  });
  assert.equal(result.action, "switched");
  if (result.action === "switched") {
    assert.equal(result.toAccountId, "soon");
  }
  assert.equal(active, "soon");
});

test("auto-failover body parser: enabled and strategy are optional but at least one is required", () => {
  assert.deepEqual(parseAutoFailoverPolicyBody({ enabled: true }), { ok: true, enabled: true });
  assert.deepEqual(parseAutoFailoverPolicyBody({ strategy: "earliest-reset" }), { ok: true, strategy: "earliest-reset" });
  assert.deepEqual(
    parseAutoFailoverPolicyBody({ enabled: false, strategy: "most-remaining" }),
    { ok: true, enabled: false, strategy: "most-remaining" },
  );
  assert.equal(parseAutoFailoverPolicyBody({}).ok, false);
  assert.equal(parseAutoFailoverPolicyBody(undefined).ok, false);
  assert.equal(parseAutoFailoverPolicyBody({ enabled: "yes" }).ok, false);
  assert.equal(parseAutoFailoverPolicyBody({ strategy: "random" }).ok, false);
  assert.equal(parseAutoFailoverPolicyBody({ enabled: true, strategy: 1 }).ok, false);
});

test("codex candidates: resetsAt comes from the longest window, skipping expired windows", () => {
  const sec = (hours: number) => Math.floor((NOW_MS + hours * 60 * 60_000) / 1000);
  let rateLimits: GatewayCodexRateLimit[] = [{
    id: "codex",
    primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: sec(2) },
    secondary: { usedPercent: 70, windowDurationMins: 10_080, resetsAt: sec(30) },
  }];
  const service = new CodexOfficialAccountService({
    runtime: { request: async () => ({}) },
    now: () => NOW_MS,
    getCachedSlotRateLimits: () => rateLimits,
  });
  const [withWeekly] = service.getFailoverCandidates("codex-official");
  assert.equal(withWeekly?.cachedRemainingPercent, 30);
  assert.equal(withWeekly?.resetsAt, new Date(sec(30) * 1000).toISOString());

  // 两个窗口都没有 windowDurationMins 且都未过期时，secondary 按周窗口处理优先于 primary。
  rateLimits = [{
    id: "codex",
    primary: { usedPercent: 10, resetsAt: sec(1) },
    secondary: { usedPercent: 20, resetsAt: sec(48) },
  }];
  const [defaultDuration] = service.getFailoverCandidates("codex-official");
  assert.equal(defaultDuration?.resetsAt, new Date(sec(48) * 1000).toISOString());

  // 已过期的周窗口回落到 5h 窗口。
  rateLimits = [{
    id: "codex",
    primary: { usedPercent: 10, resetsAt: sec(1) },
    secondary: { usedPercent: 20, resetsAt: sec(-1) },
  }];
  const [fallback] = service.getFailoverCandidates("codex-official");
  assert.equal(fallback?.resetsAt, new Date(sec(1) * 1000).toISOString());
});

test("antigravity candidates: 余量取当前模型组最紧窗口，resetsAt 只取 Gemini 周额度重置", async () => {
  const dir = makeTempDir();
  try {
    const service = new AntigravityAccountService({
      metadataFilePath: path.join(dir, "meta.json"),
      profilesDir: path.join(dir, "profiles"),
      now: () => NOW_MS,
      installer: {
        getStatus: async () => ({ installed: true, version: "1.0.0" }),
        clearQuotaCache: () => undefined,
        getQuotaStatusForEnv: async () => ({
          status: "ok",
          checkedAt: new Date(NOW_MS).toISOString(),
          snapshot: {
            fetchedAt: new Date(NOW_MS).toISOString(),
            groups: [
              {
                name: "Gemini",
                buckets: [
                  { id: "g-fresh", name: "Gemini", window: "5h", remainingPercent: 100, usedPercent: 0 },
                  { id: "g-week", name: "Gemini", window: "7d", remainingPercent: 60, usedPercent: 40, resetTime: inHours(40) },
                  { id: "g-5h", name: "Gemini", window: "5h", remainingPercent: 80, usedPercent: 20, resetTime: inHours(3) },
                  { id: "g-old", name: "Gemini", window: "5h", remainingPercent: 10, usedPercent: 90, resetTime: inHours(-2) },
                ],
              },
              {
                name: "Claude",
                buckets: [
                  { id: "c", name: "Claude", window: "5h", remainingPercent: 50, usedPercent: 50, resetTime: inHours(1) },
                  { id: "c-week", name: "Claude", window: "weekly", remainingPercent: 90, usedPercent: 10, resetTime: inHours(10) },
                ],
              },

            ],
          },
        }),
      },
      runtimeClient: {
        hasActiveTurn: () => false,
        probeAuthStatus: async () => ({ loggedIn: true }),
        logout: async () => undefined,
        resetAuthState: () => undefined,
      },
    });
    await service.refreshQuotas("default");
    const [gemini] = service.getFailoverCandidates("gemini");
    assert.equal(gemini?.cachedRemainingPercent, 60);
    // 5 小时窗口只负责筛选，排序看周额度何时重置。
    assert.equal(gemini?.resetsAt, inHours(40));
    const [claude] = service.getFailoverCandidates("claude");
    // Claude 模型组的周额度（10 小时后重置）不参与排序，仍按 Gemini 周额度。
    assert.equal(claude?.cachedRemainingPercent, 50);
    assert.equal(claude?.resetsAt, inHours(40));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("antigravity candidates: Gemini 周额度满额未计时则不给重置时间", async () => {
  const dir = makeTempDir();
  try {
    const service = new AntigravityAccountService({
      metadataFilePath: path.join(dir, "meta.json"),
      profilesDir: path.join(dir, "profiles"),
      now: () => NOW_MS,
      installer: {
        getStatus: async () => ({ installed: true, version: "1.0.0" }),
        clearQuotaCache: () => undefined,
        getQuotaStatusForEnv: async () => ({
          status: "ok",
          checkedAt: new Date(NOW_MS).toISOString(),
          snapshot: {
            fetchedAt: new Date(NOW_MS).toISOString(),
            groups: [
              {
                name: "Gemini Models",
                buckets: [
                  { id: "g-week", name: "Weekly", window: "weekly", remainingPercent: 100, usedPercent: 0 },
                  { id: "g-5h", name: "5h", window: "5h", remainingPercent: 70, usedPercent: 30, resetTime: inHours(2) },
                ],
              },
              {
                name: "Claude and GPT models",
                buckets: [{ id: "c-week", name: "Weekly", window: "weekly", remainingPercent: 80, usedPercent: 20, resetTime: inHours(5) }],
              },
            ],
          },
        }),
      },
      runtimeClient: {
        hasActiveTurn: () => false,
        probeAuthStatus: async () => ({ loggedIn: true }),
        logout: async () => undefined,
        resetAuthState: () => undefined,
      },
    });
    await service.refreshQuotas("default");
    // Gemini 周额度满额未计时：不给重置时间（排在周额度已在倒计时的号之后），也不拿 Claude 周额度顶替。
    const [gemini] = service.getFailoverCandidates("gemini");
    assert.equal(gemini?.cachedRemainingPercent, 70);
    assert.equal(gemini?.resetsAt, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const providerCodex: StoredProviderConfig = {
  id: "codex-official",
  name: "Codex 官方",
  type: "codex",
  enabled: true,
  createdAt: "2027-01-01T00:00:00.000Z",
  updatedAt: "2027-01-01T00:00:00.000Z",
};

const providerAgy: StoredProviderConfig = {
  id: "agy-host",
  name: "Antigravity",
  type: "antigravity",
  enabled: true,
  createdAt: "2027-01-01T00:00:00.000Z",
  updatedAt: "2027-01-01T00:00:00.000Z",
};

function makeCodexRouteService(calls: string[], withStrategy = true) {
  let currentEnabled = true;
  let currentStrategy: FailoverSelectionStrategy = "most-remaining";
  const state = () => ({
    loggedIn: true,
    activeAccountId: "default",
    autoFailoverEnabled: currentEnabled,
    failoverStrategy: currentStrategy,
    accounts: [],
    pendingLogin: null,
  });
  const unused = async (): Promise<never> => {
    throw new Error("unused");
  };
  return {
    getStatus: async () => state(),
    startLogin: unused,
    cancelLogin: async () => {},
    setAccountLabel: (label: string) => ({ accountId: "default", accountLabel: label }),
    switchAccount: unused,
    removeAccount: unused,
    logout: unused,
    setAutoFailoverEnabled: async (_id: string, enabled: boolean) => {
      currentEnabled = enabled;
      calls.push(`enabled:${enabled}`);
      return state();
    },
    ...(withStrategy
      ? {
          setFailoverStrategy: async (_id: string, strategy: FailoverSelectionStrategy) => {
            currentStrategy = strategy;
            calls.push(`strategy:${strategy}`);
            return state();
          },
        }
      : {}),
  };
}

test("codex auto-failover route: accepts strategy alone, both fields, and rejects invalid strategy", async () => {
  const post = (body: unknown, withStrategy = true) => {
    const calls: string[] = [];
    return handleOfficialCodexAccountRoute(
      { method: "POST", pathname: "/providers/codex-official/codex-account/auto-failover", readBody: async () => body },
      { getProvider: () => providerCodex, accountService: makeCodexRouteService(calls, withStrategy) },
    ).then((res) => ({ res, calls }));
  };

  const strategyOnly = await post({ strategy: "earliest-reset" });
  assert.equal(strategyOnly.res?.statusCode, 200);
  assert.deepEqual(strategyOnly.calls, ["strategy:earliest-reset"]);
  assert.equal(strategyOnly.res?.body.failoverStrategy, "earliest-reset");

  const both = await post({ enabled: false, strategy: "earliest-reset" });
  assert.equal(both.res?.statusCode, 200);
  assert.deepEqual(both.calls, ["enabled:false", "strategy:earliest-reset"]);
  assert.equal(both.res?.body.autoFailoverEnabled, false);
  assert.equal(both.res?.body.failoverStrategy, "earliest-reset");

  const legacy = await post({ enabled: true });
  assert.equal(legacy.res?.statusCode, 200);
  assert.deepEqual(legacy.calls, ["enabled:true"]);

  const invalid = await post({ strategy: "random" });
  assert.equal(invalid.res?.statusCode, 400);
  assert.deepEqual(invalid.calls, []);

  const unsupported = await post({ enabled: true, strategy: "earliest-reset" }, false);
  assert.equal(unsupported.res?.statusCode, 501);
  assert.deepEqual(unsupported.calls, []);
});

test("antigravity auto-failover route: strategy updates go through setFailoverStrategy", async () => {
  const calls: string[] = [];
  const status = (strategy: FailoverSelectionStrategy) => ({
    installed: true,
    loggedIn: true,
    activeAccountId: "default",
    autoFailoverEnabled: true,
    failoverStrategy: strategy,
    accounts: [],
  });
  const res = await handleAntigravityAccountRoute(
    {
      method: "POST",
      pathname: "/providers/agy-host/antigravity-account/auto-failover",
      readBody: async () => ({ strategy: "earliest-reset" }),
    },
    {
      getProvider: () => providerAgy,
      accountService: {
        getStatus: async () => status("most-remaining"),
        startLogin: async () => {
          throw new Error("unused");
        },
        submitLoginCode: async () => {
          throw new Error("unused");
        },
        cancelLogin: async () => {},
        logout: async () => {},
        setAutoFailoverEnabled: async () => {
          calls.push("enabled");
          return status("most-remaining");
        },
        setFailoverStrategy: async (strategy) => {
          calls.push(`strategy:${strategy}`);
          return status(strategy);
        },
      },
    },
  );
  assert.equal(res?.statusCode, 200);
  assert.deepEqual(calls, ["strategy:earliest-reset"]);
  assert.equal(res?.body.failoverStrategy, "earliest-reset");
});

test("account services: setFailoverStrategy persists via coordinator and getStatus echoes earliest-reset", async () => {
  const dir = makeTempDir();
  try {
    const coord = new AccountFailoverCoordinator({
      stateFilePath: path.join(dir, "account-failover-state.json"),
      now: () => NOW_MS,
    });

    const codexService = new CodexOfficialAccountService({
      metadataFilePath: path.join(dir, "codex-official-accounts.json"),
      failoverCoordinator: coord,
      now: () => NOW_MS,
      runtime: {
        request: async (method) => {
          if (method === "account/read") {
            return { account: { type: "chatgpt", email: "default@example.com", planType: "plus" } };
          }
          return {};
        },
      },
    });
    assert.equal((await codexService.getStatus("codex-official")).failoverStrategy, "most-remaining");
    const codexUpdated = await codexService.setFailoverStrategy("codex-official", "earliest-reset");
    assert.equal(codexUpdated.failoverStrategy, "earliest-reset");
    assert.equal((await codexService.getStatus("codex-official")).failoverStrategy, "earliest-reset");

    const agyService = new AntigravityAccountService({
      metadataFilePath: path.join(dir, "antigravity-meta.json"),
      profilesDir: path.join(dir, "antigravity-profiles"),
      failoverCoordinator: coord,
      now: () => NOW_MS,
      installer: {
        getStatus: async () => ({ installed: true, version: "1.0.0" }),
        clearQuotaCache: () => undefined,
      },
      runtimeClient: {
        hasActiveTurn: () => false,
        probeAuthStatus: async () => ({ loggedIn: true }),
        logout: async () => undefined,
        resetAuthState: () => undefined,
      },
    });
    assert.equal((await agyService.getStatus(false)).failoverStrategy, "most-remaining");
    const agyUpdated = await agyService.setFailoverStrategy("earliest-reset");
    assert.equal(agyUpdated.failoverStrategy, "earliest-reset");
    assert.equal((await agyService.getStatus(false)).failoverStrategy, "earliest-reset");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("earliest-reset：5 小时额度用完的号被排除，可用号按周额度重置先后排序", () => {
  const chosen = pick(new AccountFailoverCoordinator(), [
    // drained：周额度最快重置，但 5 小时用完，不能选。
    candidate("drained", { cachedRemainingPercent: 0, resetsAt: inHours(2) }),
    candidate("untouched", { cachedRemainingPercent: 100 }),
    candidate("soon", { cachedRemainingPercent: 59, resetsAt: inHours(36) }),
    candidate("late", { cachedRemainingPercent: 95, resetsAt: inHours(140) }),
  ], "earliest-reset");
  assert.equal(chosen, "soon");
});
