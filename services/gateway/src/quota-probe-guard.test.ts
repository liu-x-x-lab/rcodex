import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { AntigravityAccountService } from "./antigravity-account-service.js";
import { AntigravityQuotaProbeError, AntigravityRuntimeInstaller } from "./antigravity-runtime-installer.js";
import { CodexAccountService } from "./codex-account-service.js";
import type { StoredProviderConfig } from "./provider-config.js";
import { ProviderUsageService } from "./provider-usage.js";
import {
  classifyQuotaProbeError,
  MAX_QUOTA_PROBE_GUARD_ENTRIES,
  QUOTA_FAILURE_AUTO_STRICT_BACKOFF_MS,
  QUOTA_FAILURE_AUTO_TRANSIENT_BACKOFF_MS,
  QUOTA_FAILURE_MANUAL_COOLDOWN_MS,
  QUOTA_FORCE_REFRESH_MIN_INTERVAL_MS,
  QuotaProbeGuard,
} from "./quota-cache-policy.js";

const officialCodexProvider: StoredProviderConfig = {
  id: "codex-official",
  type: "codex",
  displayName: "Codex 官方",
  enabled: true,
  providerName: "openai",
  baseUrl: "",
  models: [],
  modelsSource: "manual",
  updatedAt: "2026-12-14T00:00:00.000Z",
  order: 0,
};

test("QuotaProbeGuard 常量、错误分类与 256 上限有界淘汰", () => {
  assert.equal(QUOTA_FORCE_REFRESH_MIN_INTERVAL_MS, 20_000);
  assert.equal(QUOTA_FAILURE_MANUAL_COOLDOWN_MS, 10_000);
  assert.equal(QUOTA_FAILURE_AUTO_TRANSIENT_BACKOFF_MS, 30_000);
  assert.equal(QUOTA_FAILURE_AUTO_STRICT_BACKOFF_MS, 60_000);
  assert.equal(MAX_QUOTA_PROBE_GUARD_ENTRIES, 256);

  assert.equal(classifyQuotaProbeError(new Error("429 Too Many Requests")), "auth_or_rate_limit");
  assert.equal(classifyQuotaProbeError(new Error("401 unauthorized")), "auth_or_rate_limit");
  assert.equal(classifyQuotaProbeError(new AntigravityQuotaProbeError("auth_required", "login required")), "auth_or_rate_limit");
  assert.equal(classifyQuotaProbeError(new Error("ETIMEDOUT upstream")), "transient");

  const guard = new QuotaProbeGuard({ maxEntries: 3 });
  guard.recordSuccess("k1", 1000);
  guard.recordSuccess("k2", 1001);
  guard.recordSuccess("k3", 1002);
  guard.recordSuccess("k4", 1003);
  assert.equal(guard.size, 3);
  assert.equal(guard.shouldSuppress("k1", "manual", 1004).suppressed, false);
  assert.equal(guard.shouldSuppress("k4", "manual", 1004).suppressed, true);
});

test("Codex 高频连刷防重放、失败分级退避、切号保留与显式清冷却", async (t) => {
  let now = 1_000_000;
  let probeCalls = 0;
  let nextMode: "ok" | "transient" | "rate_limit" = "ok";

  const accounts = new CodexAccountService({
    onNotification() { return () => {}; },
    async readAccount() {
      return { account: { type: "chatgpt", planType: "plus", email: "user@example.com" }, requiresOpenaiAuth: true };
    },
    async readAccountRateLimits() {
      probeCalls += 1;
      if (nextMode === "transient") throw new Error("network timeout");
      if (nextMode === "rate_limit") throw new Error("429 too many requests");
      return { rateLimits: { limitId: "codex", primary: { usedPercent: 20 + probeCalls, windowDurationMins: 300 } } };
    },
    async readAccountUsage() {
      return {};
    },
  }, { now: () => now });
  t.after(() => accounts.dispose());

  let activeId = "default";
  const slots = ["default", "slot-1"].map((id) => ({
    id,
    isDefault: id === "default",
    hasCredentials: true,
    createdAt: "",
    updatedAt: "",
  }));
  const usageService = new ProviderUsageService(
    { getStoredSnapshot: () => officialCodexProvider },
    accounts,
    {
      now: () => now,
      codexOfficialAccount: {
        getActiveAccountId: () => activeId,
        listSlotsActiveFirst: () => slots,
      },
    },
  );

  // 1. 20s 内连续强刷仅触发 1 次底层探测，幂等返回最新快照。
  const first = await usageService.getCodexAccountSnapshots(officialCodexProvider.id, true);
  assert.equal(probeCalls, 2);
  const replayed = await usageService.getCodexAccountSnapshots(officialCodexProvider.id, true);
  assert.equal(probeCalls, 2);
  assert.deepEqual(replayed, first);

  // 2. 切号（switch）保留各槽位缓存与 20s 防重放态，不额外冷启。
  activeId = "slot-1";
  accounts.clearDefaultRouteCache();
  usageService.clearDefaultCodexRouteCache();
  now += 5_000;
  const afterSwitch = await usageService.getCodexAccountSnapshots(officialCodexProvider.id, true);
  assert.equal(probeCalls, 2);
  assert.equal(afterSwitch.find((s) => s.kind === "rate-limits" && s.accountId === "slot-1")?.isActive, true);

  // 3. 超过 20s 放行二次探测。
  now += 15_000;
  await usageService.getCodexAccountSnapshots(officialCodexProvider.id, true);
  assert.equal(probeCalls, 4);

  // 4. 失败分级退避：临时错 auto 30s 内拦截、manual 10s 内拦截；超过 10s 允许 manual 重试。
  nextMode = "transient";
  now += 20_000;
  await assert.rejects(accounts.getSnapshotForAccount(officialCodexProvider.id, "slot-fail", true, "manual"), /network timeout/);
  const callsAfterTransient = probeCalls;
  await assert.rejects(accounts.getSnapshotForAccount(officialCodexProvider.id, "slot-fail", true, "manual"), /network timeout/);
  assert.equal(probeCalls, callsAfterTransient);
  now += 10_000;
  await assert.rejects(accounts.getSnapshotForAccount(officialCodexProvider.id, "slot-fail", true, "manual"), /network timeout/);
  assert.equal(probeCalls, callsAfterTransient + 1);

  // auto 下临时错 30s 内不重探，超过 30s 放行；改为 429 限流后 auto 60s 内不重探。
  await assert.rejects(accounts.getSnapshotForAccount(officialCodexProvider.id, "slot-fail", true, "auto"), /network timeout/);
  assert.equal(probeCalls, callsAfterTransient + 1);
  now += 30_000;
  nextMode = "rate_limit";
  await assert.rejects(accounts.getSnapshotForAccount(officialCodexProvider.id, "slot-fail", true, "auto"), /429 too many requests/);
  const callsAfter429 = probeCalls;
  now += 59_000;
  await assert.rejects(accounts.getSnapshotForAccount(officialCodexProvider.id, "slot-fail", true, "auto"), /429 too many requests/);
  assert.equal(probeCalls, callsAfter429);

  // 5. 显式 clearCache 立即清冷却，无需等待 60s。
  nextMode = "ok";
  accounts.clearCache(officialCodexProvider.id, "slot-fail");
  usageService.clearCodexCache(officialCodexProvider.id, "slot-fail");
  const recovered = await accounts.getSnapshotForAccount(officialCodexProvider.id, "slot-fail", true, "auto");
  assert.equal(probeCalls, callsAfter429 + 1);
  assert.equal(recovered.supported, true);
});

test("AGY 高频连刷防重放、失败分级退避、Failover 补查防风暴与显式清冷却", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "rcodex-agy-guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fakeBin = path.join(dir, "agy");
  writeFileSync(fakeBin, "#!/bin/sh\necho ok\n", "utf8");
  if (process.platform !== "win32") chmodSync(fakeBin, 0o755);

  let now = 2_000_000;
  let probeCalls = 0;
  let probeMode: "ok" | "transient" | "auth" | "rate_limit" = "ok";

  const installer = new AntigravityRuntimeInstaller({
    now: () => now,
    env: { RCODEX_ANTIGRAVITY_COMMAND: fakeBin, HOME: dir },
    probeVersion: async () => "1.5.30",
    probeQuota: async (_exe, _env, accountId = "default") => {
      probeCalls += 1;
      if (probeMode === "transient") throw new AntigravityQuotaProbeError("probe_error", "agy timeout");
      if (probeMode === "rate_limit") throw new AntigravityQuotaProbeError("probe_error", "429 rate_limit exceeded");
      if (probeMode === "auth") throw new AntigravityQuotaProbeError("auth_required", "login required");
      return {
        fetchedAt: new Date(now).toISOString(),
        groups: [{
          name: "Gemini",
          buckets: [{ id: `b-${accountId}-${probeCalls}`, name: "5h", window: "5h", remainingPercent: 90, usedPercent: 10 }],
        }],
      };
    },
  });

  // 1. 20s 内连续 forceRefresh=true 只触发 1 次底层 CLI，20s 后放行。
  const first = await installer.getQuotaStatusForEnv("default", undefined, true, "manual");
  assert.equal(first.status, "ok");
  assert.equal(probeCalls, 1);
  now += 19_999;
  const second = await installer.getQuotaStatusForEnv("default", undefined, true, "manual");
  assert.equal(second.status, "ok");
  assert.deepEqual(second.snapshot, first.snapshot);
  assert.equal(probeCalls, 1);
  now += 1;
  const third = await installer.getQuotaStatusForEnv("default", undefined, true, "manual");
  assert.equal(probeCalls, 2);
  assert.notEqual(third.snapshot?.groups[0]?.buckets[0]?.id, first.snapshot?.groups[0]?.buckets[0]?.id);

  // 2. 失败分级退避：429 / auth_required 对 auto 退避 60s，manual 10s 内抑制、超过 10s 放行。
  probeMode = "rate_limit";
  now += 20_000;
  const fail429 = await installer.getQuotaStatusForEnv("acct-b", undefined, true, "manual");
  assert.equal(fail429.status, "probe_error");
  assert.equal(probeCalls, 3);

  now += 9_999;
  await installer.getQuotaStatusForEnv("acct-b", undefined, true, "manual");
  assert.equal(probeCalls, 3);
  await installer.getQuotaStatusForEnv("acct-b", undefined, true, "auto");
  assert.equal(probeCalls, 3);

  now += 50_000; // 距 fail429 累计 59,999ms < 60s
  await installer.getQuotaStatusForEnv("acct-b", undefined, true, "auto");
  assert.equal(probeCalls, 3);
  now += 1; // 达到 60s
  probeMode = "ok";
  await installer.getQuotaStatusForEnv("acct-b", undefined, true, "auto");
  assert.equal(probeCalls, 4);

  // 3. 显式 clearQuotaCache 立即清冷却。
  probeMode = "transient";
  now += 20_000;
  await installer.getQuotaStatusForEnv("acct-c", undefined, true, "auto");
  assert.equal(probeCalls, 5);
  await installer.getQuotaStatusForEnv("acct-c", undefined, true, "auto");
  assert.equal(probeCalls, 5);
  installer.clearQuotaCache("acct-c");
  probeMode = "ok";
  const clearedOutcome = await installer.getQuotaStatusForEnv("acct-c", undefined, true, "auto");
  assert.equal(clearedOutcome.status, "ok");
  assert.equal(probeCalls, 6);

  // 4. Failover 切号补查走 trigger="auto"，切向目标号不清目标号缓存，连续触发补查不重复冷启。
  const metadataFilePath = path.join(dir, "meta.json");
  const profilesDir = path.join(dir, "profiles");
  writeFileSync(
    metadataFilePath,
    JSON.stringify({
      version: 2,
      activeAccountId: "default",
      accounts: [
        { id: "default", isDefault: true, hasCredentials: true, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
        { id: "acct-2", isDefault: false, hasCredentials: true, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
      ],
      updatedAt: "2026-12-01T00:00:00.000Z",
    }),
  );
  const service = new AntigravityAccountService({
    metadataFilePath,
    profilesDir,
    now: () => now,
    installer,
    runtimeClient: {
      hasActiveTurn: () => false,
      probeAuthStatus: async () => ({ loggedIn: true, version: "1.5.30" }),
      logout: async () => {},
      resetAuthState: () => {},
    },
  });
  t.after(() => service.shutdown());

  now += 30_000;
  probeMode = "ok";
  await service.refreshQuotas();
  const callsAfterInitial = probeCalls;
  assert.ok(installer.getCachedQuota("acct-2")?.snapshot);

  // Failover 切向 acct-2 且旧号 default 连续 429 限流失败；目标号缓存保留，旧号退避 60s 内绝不重复冷启。
  probeMode = "rate_limit";
  now += 20_000;
  service.switchAccountForFailover("acct-2", "default");
  await setImmediate();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(probeCalls, callsAfterInitial + 1);
  assert.ok(installer.getCachedQuota("acct-2")?.snapshot, "切向目标号不应无故清空目标号已刷好的缓存");

  // 10s 后再次触发 failover 补查旧号（trigger="auto"），仍在 60s 退避窗内，不应重复探测。
  now += 15_000;
  service.switchAccountForFailover("acct-2", "default");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(probeCalls, callsAfterInitial + 1);
});
