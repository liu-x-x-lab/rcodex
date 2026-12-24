import assert from "node:assert/strict";
import test from "node:test";
import { buildProviderQuotaSummary } from "./provider-quota-summary-route.js";
import type { ProviderUsageService } from "./provider-usage.js";
import { parseAntigravityQuotaOutput, type AntigravityRuntimeInstaller } from "./antigravity-runtime-installer.js";
import type { StoredProviderConfig } from "./provider-config.js";
import { isLowSignalMemoryText } from "./gateway-memory-capture-policy.js";
import { GatewayMemoryDistiller, memoryTextSimilarity } from "./gateway-memory-distiller.js";
import type { MemoryEntry, MemoryStoreApi } from "./gateway-memory-types.js";
// @ts-expect-error Console 前端模块以纯 ESM JS 编写，单测直接加载验证星系关联计算。
import { computeMemoryGalaxyLinks, layoutMemoryGalaxy } from "./console-assets/console-memory-galaxy.js";

test("buildProviderQuotaSummary 聚合 Codex 官方额度、兼容余额与 Antigravity 公开状态", async () => {
  const providers: StoredProviderConfig[] = [
    { id: "codex-1", type: "codex", displayName: "Codex 官方", enabled: true } as StoredProviderConfig,
    { id: "agy-1", type: "antigravity", displayName: "Antigravity CLI", enabled: true } as StoredProviderConfig,
    { id: "off-1", type: "codex", displayName: "已停用", enabled: false } as StoredProviderConfig,
  ];
  const usageService = {
    async getSnapshot(id: string) {
      return {
        kind: "rate-limits" as const,
        providerId: id,
        providerName: "Codex 官方",
        source: "codex-account" as const,
        email: "dev@example.com",
        planType: "Plus",
        windows: [{ id: "primary", period: "primary" as const, usedPercent: 35, windowDurationMins: 300 }],
        fetchedAt: "2026-11-26T00:00:00.000Z",
      };
    },
  } as unknown as ProviderUsageService;
  const agyInstaller = {
    async getStatus() {
      return { installed: true, source: "system" as const, version: "1.5.18", displayCommand: "agy 1.5.18", installing: false };
    },
    async getQuota() {
      return {
        fetchedAt: "2026-11-26T00:00:00.000Z",
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remainingPercent: 99, usedPercent: 1, resetTime: "2026-11-26T12:55:32Z" },
            ],
          },
        ],
      };
    },
  } as unknown as AntigravityRuntimeInstaller;

  const summary = await buildProviderQuotaSummary({
    getProviders: () => providers,
    usageService,
    antigravityInstaller: agyInstaller,
    getAntigravityAccountInfo: () => ({ tierName: "Google AI Pro", accountLabel: "个人 Pro 号" }),
  }, true);

  assert.equal(summary.items.length, 2);
  assert.equal(summary.items[0]!.kind, "rate-limits");
  assert.equal(summary.items[0]!.snapshot?.kind === "rate-limits" ? summary.items[0]!.snapshot.email : undefined, "dev@example.com");
  assert.equal(summary.items[1]!.kind, "antigravity");
  assert.equal(summary.items[1]!.antigravity?.version, "1.5.18");
  assert.equal(summary.items[1]!.antigravity?.tierName, "Google AI Pro");
  assert.equal(summary.items[1]!.antigravity?.accountLabel, "个人 Pro 号");
  assert.equal(summary.items[1]!.antigravity?.groups?.length, 1);
  assert.equal(summary.items[1]!.antigravity?.groups?.[0]?.buckets[0]?.remainingPercent, 99);
});

test("buildProviderQuotaSummary 对多张 Antigravity 卡片去重，过滤未登录槽位并严格绑定 accountId/accountLabel/isActive", async () => {
  const providers: StoredProviderConfig[] = [
    { id: "agy-1", type: "antigravity", displayName: "Antigravity CLI", enabled: true } as StoredProviderConfig,
    { id: "agy-2", type: "antigravity", displayName: "Antigravity CLI 3", enabled: true } as StoredProviderConfig,
  ];
  const usageService = {} as unknown as ProviderUsageService;
  const agyInstaller = {} as unknown as AntigravityRuntimeInstaller;

  let ensureCalls: boolean[] = [];
  let mode: "one-valid" | "two-valid" | "none-valid" = "one-valid";
  const accountService = {
    async getStatus() {
      return this.ensureQuotasFresh(false);
    },
    async refreshQuotas() {
      return this.ensureQuotasFresh(true);
    },
    async ensureQuotasFresh(forceRefresh = false) {
      ensureCalls.push(forceRefresh);
      if (mode === "none-valid") {
        return {
          installed: true,
          loggedIn: false,
          version: "1.5.24",
          activeAccountId: "default",
          accounts: [
            { id: "default", isDefault: true, isActive: true, hasCredentials: false, loggedIn: false },
          ],
        };
      }
      if (mode === "one-valid") {
        return {
          installed: true,
          loggedIn: true,
          version: "1.5.24",
          activeAccountId: "default",
          accounts: [
            {
              id: "default",
              label: "小白Ultra",
              tierName: "Google AI Ultra",
              isDefault: true,
              isActive: true,
              hasCredentials: true,
              loggedIn: true,
              quota: {
                fetchedAt: "2026-12-05T02:30:00.000Z",
                groups: [{ name: "Gemini Models", buckets: [{ id: "u-5h", name: "5h", window: "5h", remainingPercent: 95, usedPercent: 5 }] }],
              },
            },
            {
              id: "acct-unauthed",
              label: "水牛黑五pro",
              isDefault: false,
              isActive: false,
              hasCredentials: false,
              loggedIn: false,
            },
          ],
        };
      }
      return {
        installed: true,
        loggedIn: true,
        version: "1.5.24",
        activeAccountId: "acct-2",
        accounts: [
          {
            id: "default",
            label: "小白Ultra",
            tierName: "Google AI Ultra",
            isDefault: true,
            isActive: false,
            hasCredentials: true,
            loggedIn: true,
            quota: {
              fetchedAt: "2026-12-05T02:30:00.000Z",
              groups: [{ name: "Gemini Models", buckets: [{ id: "u-5h", name: "5h", remainingPercent: 95, usedPercent: 5 }] }],
            },
          },
          {
            id: "acct-2",
            label: "水牛黑五pro",
            tierName: "Google AI Pro",
            isDefault: false,
            isActive: true,
            hasCredentials: true,
            loggedIn: true,
            quota: {
              fetchedAt: "2026-12-05T02:30:00.000Z",
              groups: [{ name: "Gemini Models", buckets: [{ id: "p-5h", name: "5h", remainingPercent: 60, usedPercent: 40 }] }],
            },
          },
          // 模拟重复 accountId 异常脏数据也会被去重
          {
            id: "acct-2",
            label: "重复项",
            isDefault: false,
            isActive: false,
            hasCredentials: true,
            loggedIn: true,
          },
        ],
      };
    },
  };

  // 1) 仅 1 个已登录号 + 2 张重复 antigravity 卡片：仅返回 1 条
  const oneValid = await buildProviderQuotaSummary({
    getProviders: () => providers,
    usageService,
    antigravityInstaller: agyInstaller,
    antigravityAccountService: accountService,
  }, false);
  assert.equal(oneValid.items.length, 1);
  assert.equal(oneValid.items[0]!.providerId, "agy-1");
  assert.equal(oneValid.items[0]!.antigravity?.accountId, "default");
  assert.equal(oneValid.items[0]!.antigravity?.accountLabel, "小白Ultra");
  assert.equal(oneValid.items[0]!.antigravity?.isActive, true);
  assert.equal(oneValid.items[0]!.antigravity?.groups?.[0]?.buckets[0]?.remainingPercent, 95);

  // 2) 2 个有效已登录槽位：严格一一对应返回 2 条，不再被 2 张 Provider 卡片放大为 4 条
  mode = "two-valid";
  const twoValid = await buildProviderQuotaSummary({
    getProviders: () => providers,
    usageService,
    antigravityInstaller: agyInstaller,
    antigravityAccountService: accountService,
  }, true);
  assert.equal(twoValid.items.length, 2);
  assert.deepEqual(
    twoValid.items.map((item) => ({
      providerId: item.providerId,
      accountId: item.antigravity?.accountId,
      accountLabel: item.antigravity?.accountLabel,
      tierName: item.antigravity?.tierName,
      isActive: item.antigravity?.isActive,
      remainingPercent: item.antigravity?.groups?.[0]?.buckets[0]?.remainingPercent,
    })),
    [
      {
        providerId: "agy-1",
        accountId: "default",
        accountLabel: "小白Ultra",
        tierName: "Google AI Ultra",
        isActive: false,
        remainingPercent: 95,
      },
      {
        providerId: "agy-1",
        accountId: "acct-2",
        accountLabel: "水牛黑五pro",
        tierName: "Google AI Pro",
        isActive: true,
        remainingPercent: 60,
      },
    ],
  );

  // 3) 0 个已登录槽位：全部过滤
  mode = "none-valid";
  const noneValid = await buildProviderQuotaSummary({
    getProviders: () => providers,
    usageService,
    antigravityInstaller: agyInstaller,
    antigravityAccountService: accountService,
  }, false);
  assert.equal(noneValid.items.length, 0);
  assert.deepEqual(ensureCalls, [false, true, false]);
});

test("parseAntigravityQuotaOutput 正确解析 agy -p /quota JSON 并过滤 1970 初始重置时间", () => {
  const raw = JSON.stringify({
    conversation_id: "",
    status: "SUCCESS",
    num_turns: 0,
    usage: { total_tokens: 0 },
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.98998, reset_time: "2026-12-03T07:55:32Z" },
              { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.72, reset_time: "2026-11-26T12:55:32Z" },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [
              { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
            ],
          },
        ],
      },
    },
  });

  const snapshot = parseAntigravityQuotaOutput(raw, "2026-11-26T08:00:00.000Z");
  assert.ok(snapshot);
  assert.equal(snapshot.groups.length, 2);
  assert.equal(snapshot.groups[0]!.buckets[0]!.remainingPercent, 99);
  assert.equal(snapshot.groups[0]!.buckets[0]!.resetTime, "2026-12-03T07:55:32Z");
  assert.equal(snapshot.groups[0]!.buckets[1]!.remainingPercent, 72);
  assert.equal(snapshot.groups[0]!.buckets[1]!.usedPercent, 28);
  assert.equal(snapshot.groups[1]!.buckets[0]!.remainingPercent, 100);
  assert.equal(snapshot.groups[1]!.buckets[0]!.resetTime, undefined);
});

test("isLowSignalMemoryText 拦截一次性口令与短确认，放行长期偏好与服务器事实", () => {
  for (const noise of ["好的", "继续", "推送吧", "帮我提交到gitea", "更新一下代码", "ok", "thanks"]) {
    assert.equal(isLowSignalMemoryText(noise), true, `应拦截噪声: ${noise}`);
  }
  for (const signal of [
    "以后所有提交信息都用中文",
    "测试服务器地址是 192.168.1.10，用户 deploy",
    "默认不要修改 Docker 发布脚本",
    "I prefer TypeScript strict mode for new modules",
  ]) {
    assert.equal(isLowSignalMemoryText(signal), false, `不应误杀有效记忆: ${signal}`);
  }
});

test("GatewayMemoryDistiller 清理零引用噪声、合并近重复碎片并保护手动/高引用/资源记忆", async () => {
  const entries: MemoryEntry[] = [
    {
      id: "m-noise", version: 1, kind: "experience", scope: "personal", projectId: null,
      subject: "确认", text: "推送吧", aliases: [], useCount: 0,
      source: { role: "user", eventId: "e1", excerpt: "推送吧", observedAt: "2026-11-25T00:00:00.000Z" },
      createdAt: "2026-11-25T00:00:00.000Z", updatedAt: "2026-11-25T00:00:00.000Z", verifiedAt: null, expiresAt: null,
    },
    {
      id: "m-dup-high", version: 2, kind: "preference", scope: "personal", projectId: null,
      subject: "中文提交", text: "以后所有本地 git commit 提交信息统一使用中文编写", aliases: [], useCount: 5,
      source: { role: "user", eventId: "e2", excerpt: "以后所有本地 git commit 提交信息统一使用中文编写", observedAt: "2026-11-25T00:00:00.000Z" },
      createdAt: "2026-11-25T00:00:00.000Z", updatedAt: "2026-11-25T00:00:00.000Z", verifiedAt: null, expiresAt: null,
    },
    {
      id: "m-dup-low", version: 1, kind: "preference", scope: "personal", projectId: null,
      subject: "中文提交信息", text: "以后所有本地 git commit 提交信息统一使用中文", aliases: [], useCount: 0,
      source: { role: "user", eventId: "e3", excerpt: "以后所有本地 git commit 提交信息统一使用中文", observedAt: "2026-11-25T00:00:00.000Z" },
      createdAt: "2026-11-25T00:00:00.000Z", updatedAt: "2026-11-25T00:00:00.000Z", verifiedAt: null, expiresAt: null,
    },
    {
      id: "m-manual", version: 1, kind: "preference", scope: "personal", projectId: null,
      subject: "短手动", text: "简洁", aliases: [], useCount: 0,
      source: { role: "manual", eventId: "e4", excerpt: "简洁", observedAt: "2026-11-25T00:00:00.000Z" },
      createdAt: "2026-11-25T00:00:00.000Z", updatedAt: "2026-11-25T00:00:00.000Z", verifiedAt: null, expiresAt: null,
    },
  ];
  assert.ok(memoryTextSimilarity(entries[1]!.text, entries[2]!.text) >= 0.78);

  const deleted: string[] = [];
  const store = {
    async listEntries() { return { items: entries, total: entries.length }; },
    async forgetEntry(id: string) { deleted.push(id); },
  } as unknown as MemoryStoreApi;

  const distiller = new GatewayMemoryDistiller(store);
  const report = await distiller.distill();
  assert.equal(report.scanned, 4);
  assert.equal(report.pruned, 1);
  assert.equal(report.merged, 1);
  assert.equal(report.kept, 2);
  assert.deepEqual(deleted, ["m-noise", "m-dup-low"]);
});

test("computeMemoryGalaxyLinks 基于项目与关键词生成有界星座连线", () => {
  const laidOut = layoutMemoryGalaxy([
    { id: "1", kind: "decision", importance: "core", projectId: "p1", subject: "Gateway 发布流程与 npm 规范" },
    { id: "2", kind: "decision", importance: "important", projectId: "p1", subject: "Gateway npm 打包扫描规则" },
    { id: "3", kind: "preference", importance: "normal", projectId: null, subject: "中文回复偏好" },
  ]);
  const links = computeMemoryGalaxyLinks(laidOut);
  assert.equal(links.length, 1);
  assert.equal(links[0].from.id, "1");
  assert.equal(links[0].to.id, "2");
});

test("buildProviderQuotaSummary 透传各来源 SWR 标记并展开 Codex 多账号去重列表", async () => {
  const providers: StoredProviderConfig[] = [
    { id: "codex-official", type: "codex", displayName: "Codex 官方", enabled: true } as StoredProviderConfig,
    { id: "agy-1", type: "antigravity", displayName: "Antigravity CLI", enabled: true } as StoredProviderConfig,
    { id: "newapi", type: "openai-compatible", displayName: "NewAPI", enabled: true } as StoredProviderConfig,
  ];
  const usageService = {
    async getSnapshot(id: string) {
      return {
        kind: "balance",
        providerId: id,
        providerName: "NewAPI",
        source: "newapi",
        scope: "provider_key",
        fetchedAt: "2026-12-06T11:59:00.000Z",
        stale: true,
        refreshing: true,
      };
    },
    async getCodexAccountSnapshots(id: string) {
      return [
        {
          kind: "rate-limits" as const,
          providerId: id,
          providerName: "Codex 官方",
          source: "codex-account" as const,
          accountId: "acct-work",
          accountLabel: "主力工作号",
          isActive: true,
          email: "work@example.com",
          planType: "pro",
          windows: [{ id: "codex", period: "primary" as const, usedPercent: 25, windowDurationMins: 300 }],
          fetchedAt: "2026-12-06T12:00:00.000Z",
          stale: true,
          refreshing: true,
        },
        {
          kind: "rate-limits" as const,
          providerId: id,
          providerName: "Codex 官方",
          source: "codex-account" as const,
          accountId: "default",
          accountLabel: "备用 Plus",
          isActive: false,
          email: "plus@example.com",
          planType: "plus",
          windows: [{ id: "codex", period: "primary" as const, usedPercent: 60, windowDurationMins: 300 }],
          fetchedAt: "2026-12-06T12:00:00.000Z",
        },
        // 重复 accountId 应被去重过滤
        {
          kind: "rate-limits" as const,
          providerId: id,
          providerName: "Codex 官方",
          source: "codex-account" as const,
          accountId: "acct-work",
          accountLabel: "重复项",
          isActive: false,
          email: "dup@example.com",
          windows: [],
          fetchedAt: "2026-12-06T12:00:00.000Z",
        },
      ];
    },
  } as unknown as ProviderUsageService;

  const accountService = {
    async getStatus() {
      return this.ensureQuotasFresh(false);
    },
    async refreshQuotas() {
      return this.ensureQuotasFresh(true);
    },
    async ensureQuotasFresh() {
      return {
        installed: true,
        loggedIn: true,
        version: "1.5.25",
        activeAccountId: "default",
        checkedAt: "2026-12-06T11:55:00.000Z",
        stale: true,
        refreshing: true,
        accounts: [
          {
            id: "default",
            label: "Ultra 主号",
            tierName: "Google AI Ultra",
            isDefault: true,
            isActive: true,
            hasCredentials: true,
            loggedIn: true,
            quotaCheckedAt: "2026-12-06T11:55:00.000Z",
            stale: true,
            refreshing: true,
            quota: {
              fetchedAt: "2026-12-06T11:55:00.000Z",
              groups: [{ name: "Gemini Models", buckets: [{ id: "g-5h", name: "5h", window: "5h", remainingPercent: 91, usedPercent: 9 }] }],
            },
          },
        ],
      };
    },
  };

  const summary = await buildProviderQuotaSummary({
    getProviders: () => providers,
    usageService,
    antigravityInstaller: {} as AntigravityRuntimeInstaller,
    antigravityAccountService: accountService,
  }, false);

  assert.equal(summary.items.length, 4);
  assert.equal(summary.items[0]!.accountId, "acct-work");
  assert.equal(summary.items[0]!.accountLabel, "主力工作号");
  assert.equal(summary.items[0]!.isActive, true);
  assert.equal(summary.items[0]!.loggedIn, true);
  assert.equal(summary.items[0]!.stale, true);
  assert.equal(summary.items[0]!.refreshing, true);
  assert.equal(summary.items[1]!.accountId, "default");
  assert.equal(summary.items[1]!.isActive, false);
  assert.equal(summary.items[2]!.kind, "antigravity");
  assert.equal(summary.items[2]!.checkedAt, "2026-12-06T11:55:00.000Z");
  assert.equal(summary.items[2]!.stale, true);
  assert.equal(summary.items[2]!.refreshing, true);
  assert.equal(summary.items[2]!.antigravity?.stale, true);
  assert.equal(summary.items[2]!.antigravity?.refreshing, true);
  assert.equal(summary.items[3]!.kind, "balance");
  assert.equal(summary.items[3]!.checkedAt, "2026-12-06T11:59:00.000Z");
  assert.equal(summary.items[3]!.stale, true);
  assert.equal(summary.items[3]!.refreshing, true);
});
