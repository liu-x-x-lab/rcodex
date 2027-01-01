import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AccountFailoverCoordinator } from "./account-failover-coordinator.js";
import { AntigravityAccountService } from "./antigravity-account-service.js";

const NOW = Date.parse("2027-01-02T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

function writeLogin(home: string, email: string, file = "antigravity-oauth-token-unified") {
  const dir = path.join(home, ".gemini", "antigravity-cli");
  fs.mkdirSync(dir, { recursive: true });
  // 测试用占位内容：只有 id_token_email 会被读取。
  fs.writeFileSync(path.join(dir, file), JSON.stringify({ id_token_email: email, token: "placeholder" }));
}

const settle = () => new Promise(resolve => setTimeout(resolve, 20));

interface Harness {
  service: AntigravityAccountService;
  coordinator: AccountFailoverCoordinator;
  home: string;
  metadataFilePath: string;
  state: {
    tier: string;
    authProbes: number;
    resets: string[];
    forced: boolean[];
    clears: number;
    /** 档位补探带槽位环境调用，激活槽位的状态查询不带：据此区分两类探测。 */
    tierProbes: number;
    probe?: () => Promise<{ loggedIn: boolean; tierName?: string }>;
    onQuota?: () => void;
    /** 覆盖额度探测的返回状态（默认 ok）。 */
    outcome?: "auth_required" | "probe_error";
    gemini5h: number;
  };
}

function setup(root: string, accounts?: unknown[], coordinator = new AccountFailoverCoordinator()): Harness {
  const home = path.join(root, "home");
  const metadataFilePath = path.join(root, "meta.json");
  if (accounts) {
    fs.writeFileSync(metadataFilePath, JSON.stringify({ version: 2, activeAccountId: "default", updatedAt: iso(NOW), accounts }));
  }
  const state: Harness["state"] = { tier: "Google AI Pro", authProbes: 0, tierProbes: 0, resets: [], forced: [], clears: 0, gemini5h: 80 };
  const service = new AntigravityAccountService({
    metadataFilePath,
    profilesDir: path.join(root, "profiles"),
    systemHomeOverride: home,
    now: () => NOW,
    failoverCoordinator: coordinator,
    installer: {
      getStatus: async () => ({ installed: true, version: "1.0.0" }),
      clearQuotaCache: () => { state.clears++; },
      getQuotaStatusForEnv: async (_id: string, _env: NodeJS.ProcessEnv, force: boolean) => {
        state.forced.push(force);
        state.onQuota?.();
        if (state.outcome) return { status: state.outcome, checkedAt: iso(NOW) };
        return {
          status: "ok",
          checkedAt: iso(NOW),
          snapshot: { fetchedAt: iso(NOW), groups: [{ name: "Gemini Models", buckets: [
            { id: "g-5h", name: "5h", window: "5h", remainingPercent: state.gemini5h, usedPercent: 100 - state.gemini5h, resetTime: iso(NOW + 3_600_000) },
          ] }] },
        };
      },
    },
    runtimeClient: {
      hasActiveTurn: () => false,
      probeAuthStatus: async (env?: NodeJS.ProcessEnv) => {
        state.authProbes++;
        if (env) state.tierProbes++;
        return state.probe ? state.probe() : { loggedIn: true, tierName: state.tier };
      },
      logout: async () => undefined,
      resetAuthState: (accountId?: string) => { state.resets.push(accountId ?? ""); },
    },
  });
  return { service, coordinator, home, metadataFilePath, state };
}

const staleDefault = [{ id: "default", isDefault: true, hasCredentials: true, tierName: "Antigravity Starter Quota", createdAt: iso(NOW), updatedAt: iso(NOW) }];

test("default 槽位在 rCodex 之外换号后纠正档位并清除旧账号的冷却", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rc-agy-identity-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { service, coordinator, home, metadataFilePath, state } = setup(root, staleDefault);
  // 经 rCodex 登录的槽位用旧文件名；新版 CLI 改写 -unified 后以新版为准。
  writeLogin(home, "paid@example.net", "antigravity-oauth-token");

  // 首次记录身份：无从判断是否换过号，只纠正档位，不清冷却也不重置进程。
  await service.refreshQuotas("default");
  await settle();
  assert.equal(state.tierProbes, 1);
  assert.equal(service.getCachedAccountInfo().tierName, "Google AI Pro");
  assert.deepEqual(state.resets, []);
  const persisted = JSON.parse(fs.readFileSync(metadataFilePath, "utf8")) as { accounts: Array<{ identityEmail?: string; tierName?: string }> };
  assert.equal(persisted.accounts[0]?.identityEmail, "paid@example.net");
  assert.equal(persisted.accounts[0]?.tierName, "Google AI Pro");

  // 身份没变：不重复探测档位。
  await service.refreshQuotas("default");
  await settle();
  assert.equal(state.tierProbes, 1);

  // 在 rCodex 之外换成另一个号：探测前就作废旧额度缓存并强制探测，旧号的冷却与空闲进程都清掉。
  coordinator.markCooldown({ runtime: "antigravity", providerConfigId: "antigravity", accountId: "default", scopeKey: "gemini",
    cooldownUntilMs: Date.now() + 3_600_000, reason: "RESOURCE_EXHAUSTED", source: "upstream_error" });
  writeLogin(home, "other@example.net");
  state.tier = "Google AI Ultra";
  const clearsBefore = state.clears;
  state.forced.length = 0;
  await service.refreshQuotas("default");
  await settle();
  assert.ok(state.clears > clearsBefore);
  assert.deepEqual(state.forced, [true]);
  assert.equal(state.tierProbes, 2);
  assert.equal(service.getCachedAccountInfo().tierName, "Google AI Ultra");
  assert.deepEqual(state.resets, ["default"]);
  assert.equal(coordinator.isAccountCoolingDown("antigravity", "antigravity", "default", "gemini"), false);
});

test("探测期间换号时丢弃这次额度结果，不把旧账号额度记到新身份上", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rc-agy-identity-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { service, home, state } = setup(root, [{ ...staleDefault[0], identityEmail: "one@example.net", tierName: "Google AI Pro" }]);
  writeLogin(home, "one@example.net");
  state.gemini5h = 0;
  state.onQuota = () => writeLogin(home, "two@example.net");
  await service.refreshQuotas("default");
  await settle();
  const [candidate] = service.getFailoverCandidates("gemini");
  assert.equal(candidate?.cachedRemainingPercent, undefined);
  // 结果被丢弃：身份仍是旧记录，等下次探测再按新身份处理。
  const persisted = JSON.parse(fs.readFileSync(path.join(root, "meta.json"), "utf8")) as { accounts: Array<{ identityEmail?: string }> };
  assert.equal(persisted.accounts[0]?.identityEmail, "one@example.net");
});

test("补探档位期间登出，迟到的探测结果不会让槽位重新显示已登录", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rc-agy-identity-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { service, home, metadataFilePath, state } = setup(root, staleDefault);
  writeLogin(home, "paid@example.net");
  // 只让档位补探这一次迟到，其余鉴权查询立即返回。
  let release!: () => void;
  let deferred = true;
  state.probe = () => {
    if (!deferred) return Promise.resolve({ loggedIn: false });
    deferred = false;
    return new Promise(resolve => { release = () => resolve({ loggedIn: true, tierName: "Google AI Pro" }); });
  };
  await service.refreshQuotas("default");
  await settle();
  await service.logout("default");
  release();
  await settle();
  const persisted = JSON.parse(fs.readFileSync(metadataFilePath, "utf8")) as { accounts: Array<{ hasCredentials: boolean; tierName?: string; identityEmail?: string }> };
  assert.equal(persisted.accounts[0]?.hasCredentials, false);
  assert.equal(persisted.accounts[0]?.tierName, undefined);
  assert.equal(persisted.accounts[0]?.identityEmail, undefined);
});

test("补探档位临时失败后本进程不再重试，重启后档位仍缺时补探一次", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rc-agy-identity-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const first = setup(root, staleDefault);
  writeLogin(first.home, "paid@example.net");
  first.state.probe = async () => { throw new Error("acp_timeout"); };
  await first.service.refreshQuotas("default");
  await settle();
  await first.service.refreshQuotas("default");
  await settle();
  assert.equal(first.state.tierProbes, 1);
  first.service.shutdown();

  const second = setup(root);
  await second.service.refreshQuotas("default");
  await settle();
  assert.equal(second.state.tierProbes, 1);
  assert.equal(second.service.getCachedAccountInfo().tierName, "Google AI Pro");
});

test("换号清冷却不登记手动解冷抑制，新账号真实耗尽时仍能建立冷却", () => {
  const coordinator = new AccountFailoverCoordinator({ now: () => NOW });
  const snapshot = (resetMs: number) => ({ fetchedAt: iso(NOW), groups: [{ name: "Gemini Models", buckets: [
    { id: "g-5h", name: "5h", window: "5h", remainingPercent: 0, usedPercent: 100, resetTime: iso(resetMs) },
  ] }] });
  coordinator.reconcileAntigravityQuotaCooldown({ providerConfigId: "antigravity", accountId: "default", quota: snapshot(NOW + 4 * 3_600_000), nowMs: NOW });
  assert.equal(coordinator.isAccountCoolingDown("antigravity", "antigravity", "default", "gemini", NOW), true);
  coordinator.forgetAccount("antigravity", "antigravity", "default");
  assert.equal(coordinator.isAccountCoolingDown("antigravity", "antigravity", "default", "gemini", NOW), false);
  coordinator.reconcileAntigravityQuotaCooldown({ providerConfigId: "antigravity", accountId: "default", quota: snapshot(NOW + 3_600_000), nowMs: NOW });
  assert.equal(coordinator.isAccountCoolingDown("antigravity", "antigravity", "default", "gemini", NOW), true);
});

test("探测期间换号且旧账号返回 auth_required 时，不把新账号标成未登录", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rc-agy-identity-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { service, home, metadataFilePath, state } = setup(root, [{ ...staleDefault[0], identityEmail: "one@example.net", tierName: "Google AI Pro" }]);
  writeLogin(home, "one@example.net");
  state.outcome = "auth_required";
  state.onQuota = () => writeLogin(home, "two@example.net");
  await service.refreshQuotas("default");
  await settle();
  const persisted = JSON.parse(fs.readFileSync(metadataFilePath, "utf8")) as { accounts: Array<{ hasCredentials: boolean }> };
  assert.equal(persisted.accounts[0]?.hasCredentials, true);
});

test("换号后新账号探测持续失败时只作废一次额度缓存，不绕过失败退避", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rc-agy-identity-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { service, home, state } = setup(root, [{ ...staleDefault[0], identityEmail: "one@example.net", tierName: "Google AI Pro" }]);
  writeLogin(home, "two@example.net");
  state.outcome = "probe_error";
  for (let i = 0; i < 3; i++) {
    await service.refreshQuotas("default");
    await settle();
  }
  assert.equal(state.clears, 1);
});

test("换号探测失败后又换回原账号，之后再换到同一个号时仍会作废额度缓存", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rc-agy-identity-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { service, home, state } = setup(root, [{ ...staleDefault[0], identityEmail: "one@example.net", tierName: "Google AI Pro" }]);
  writeLogin(home, "two@example.net");
  state.outcome = "probe_error";
  await service.refreshQuotas("default");
  writeLogin(home, "one@example.net");
  state.outcome = undefined;
  await service.refreshQuotas("default");
  writeLogin(home, "two@example.net");
  await service.refreshQuotas("default");
  await settle();
  assert.equal(state.clears, 2);
});
