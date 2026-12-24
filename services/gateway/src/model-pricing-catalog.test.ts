import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildConsoleUsageAnalytics } from "./console-usage-analytics.js";
import {
  calculateTokenCost,
  createModelPricingLookup,
  ModelPricingCatalogService,
  parseModelsDevApiPayload,
} from "./model-pricing-catalog.js";
import type { RemoteSession } from "./session.js";

const SAMPLE_MODELS_DEV_PAYLOAD = {
  openrouter: {
    models: {
      "openai/gpt-6-astra": {
        name: "GPT-6 Astra (Reseller)",
        cost: { input: 99, output: 199, cache_read: 9.9 },
      },
      "deepseek/deepseek-v4.1-flash-1017": {
        name: "DeepSeek V4.1 Flash",
        cost: { input: 0.02, output: 0.2, cache_read: 0.001 },
      },
    },
  },
  openai: {
    models: {
      "gpt-6-astra": {
        name: "GPT-6 Astra",
        cost: { input: 10, output: 50, cache_read: 1 },
        limit: { context: 400000 },
      },
    },
  },
  google: {
    models: {
      "gemini-4-neon": {
        name: "Gemini 4 Neon",
        cost: { input: 3, output: 15, cache_read: 0.15 },
      },
      "gemini-4-hydrogen": {
        name: "Gemini 4 Hydrogen",
        cost: { input: 1.5, output: 7.5, cache_read: 0.075 },
      },
    },
  },
  anthropic: {
    models: {
      "claude-opus-5-5": {
        name: "Claude Opus 5.5",
        cost: { input: 4, output: 20, cache_read: 0.2 },
      },
    },
  },
};

test("parseModelsDevApiPayload 与 createModelPricingLookup 优先官方渠道并兼容空格、后缀与版本分隔符", () => {
  const catalog = parseModelsDevApiPayload(SAMPLE_MODELS_DEV_PAYLOAD, "2026-12-02T12:00:00.000Z");
  assert.equal(catalog.source, "models.dev");
  assert.equal(catalog.modelCount, 6);

  const lookup = createModelPricingLookup(catalog);
  // 一手 openai 官方价格必须优先于 openrouter 渠道溢价
  assert.equal(lookup("gpt-6-astra")?.canonicalId, "openai:gpt-6-astra");
  assert.equal(lookup("gpt-6-astra")?.input, 10);
  // 空格展示名自动归一化命中
  assert.equal(lookup("Gemini 4 Neon")?.canonicalId, "google:gemini-4-neon");
  // 带思考档位后缀自动归一化命中
  assert.equal(lookup("gemini-4-hydrogen-tiered-high")?.canonicalId, "google:gemini-4-hydrogen");
  // 版本号点与连字符互换命中
  assert.equal(lookup("deepseek-v4-1-flash-1017")?.canonicalId, "openrouter:deepseek/deepseek-v4.1-flash-1017");
  assert.equal(lookup("claude-opus-5.5")?.canonicalId, "anthropic:claude-opus-5-5");
  // 未知模型返回 undefined
  assert.equal(lookup("unknown"), undefined);
  assert.equal(lookup("未记录模型"), undefined);
});

test("calculateTokenCost 按三段式官方单价精算成本与缓存节省", () => {
  const catalog = parseModelsDevApiPayload(SAMPLE_MODELS_DEV_PAYLOAD);
  const lookup = createModelPricingLookup(catalog);
  const astra = lookup("gpt-6-astra");
  assert.ok(astra);

  // 未命中输入 1M ($10) + 缓存读取 2M ($2) + 输出 0.5M ($25) = $37
  // 缓存节省：2M * ($10 - $1) = $18
  const res = calculateTokenCost(
    {
      rawTokens: 3_500_000,
      effectiveTokens: 1_500_000,
      inputTokens: 3_000_000,
      cachedInputTokens: 2_000_000,
      outputTokens: 500_000,
    },
    astra,
    5,
  );
  assert.equal(res.matched, true);
  assert.equal(Number(res.costUsd.toFixed(4)), 37);
  assert.equal(Number(res.cacheSavedUsd.toFixed(4)), 18);

  // 未命中模型时安全回退默认单价
  const fallback = calculateTokenCost(
    {
      rawTokens: 2_000_000,
      effectiveTokens: 1_000_000,
      inputTokens: 1_800_000,
      cachedInputTokens: 1_000_000,
      outputTokens: 200_000,
    },
    undefined,
    3,
  );
  assert.equal(fallback.matched, false);
  assert.equal(fallback.costUsd, 3);
  assert.equal(fallback.cacheSavedUsd, 0);
});

test("ModelPricingCatalogService 支持拉取落盘、冷启动读缓存与并发刷新去重", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-pricing-"));
  const cacheFile = path.join(dir, "model-pricing-cache.json");
  let fetchCalls = 0;

  try {
    const fakeFetch: typeof fetch = async () => {
      fetchCalls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return new Response(JSON.stringify(SAMPLE_MODELS_DEV_PAYLOAD), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const service = new ModelPricingCatalogService({
      cacheFilePath: cacheFile,
      fetchImpl: fakeFetch,
      now: () => new Date("2026-12-02T12:00:00.000Z"),
    });
    assert.equal(service.getSnapshot().source, "fallback");

    // 并发刷新只发一次真实 HTTP 请求
    const [a, b] = await Promise.all([service.refreshNow(), service.refreshNow()]);
    assert.equal(fetchCalls, 1);
    assert.equal(a.source, "models.dev");
    assert.equal(b.modelCount, 6);

    // 重新实例化直接从磁盘加载缓存
    const reloaded = new ModelPricingCatalogService({
      cacheFilePath: cacheFile,
      fetchImpl: fakeFetch,
      now: () => new Date("2026-12-02T13:00:00.000Z"),
    });
    assert.equal(reloaded.getSnapshot().source, "models.dev");
    assert.equal(reloaded.isStale(), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("buildConsoleUsageAnalytics 接入 models.dev 定价目录后按模型精算总费用、缓存节省与榜单成本", () => {
  const catalog = parseModelsDevApiPayload(SAMPLE_MODELS_DEV_PAYLOAD, "2026-12-02T12:00:00.000Z");
  const now = new Date("2026-12-02T14:00:00.000Z");
  const hourKey = "2026-12-02T13:00:00.000Z";

  const sessions: RemoteSession[] = [
    {
      id: "s-astra",
      title: "Astra 任务",
      workspacePath: "/work/app",
      provider: "codex",
      modelLabel: "gpt-6-astra",
      status: "completed",
      createdAt: hourKey,
      lastUpdatedAt: hourKey,
    } as RemoteSession,
    {
      id: "s-neon",
      title: "Neon 任务",
      workspacePath: "/work/app",
      provider: "antigravity",
      modelLabel: "Gemini 4 Neon",
      status: "completed",
      createdAt: hourKey,
      lastUpdatedAt: hourKey,
    } as RemoteSession,
  ];

  const analytics = buildConsoleUsageAnalytics({
    now,
    period: "today",
    sessions,
    pricingCatalog: catalog,
    usageLedgerSnapshot: {
      version: 2,
      sessions: {
        "s-astra": {
          sessionId: "s-astra",
          totalTokens: 1_500_000,
          lastTokens: 1_500_000,
          rawTotalTokens: 3_500_000,
          rawLastTokens: 3_500_000,
          updatedAt: hourKey,
        },
        "s-neon": {
          sessionId: "s-neon",
          totalTokens: 1_000_000,
          lastTokens: 1_000_000,
          rawTotalTokens: 2_000_000,
          rawLastTokens: 2_000_000,
          updatedAt: hourKey,
        },
      },
      hourlyBuckets: { [hourKey]: 2_500_000 },
      rawHourlyBuckets: { [hourKey]: 5_500_000 },
      detailedHourlyBuckets: {
        [hourKey]: {
          "s-astra": {
            totalTokens: 3_500_000,
            inputTokens: 3_000_000,
            cachedInputTokens: 2_000_000,
            outputTokens: 500_000,
            reasoningOutputTokens: 100_000,
          },
          "s-neon": {
            totalTokens: 2_000_000,
            inputTokens: 1_800_000,
            cachedInputTokens: 1_000_000,
            outputTokens: 200_000,
            reasoningOutputTokens: 0,
          },
        },
      },
    },
  });

  // s-astra: 1M*10 + 2M*1 + 0.5M*50 = $37, cacheSaved = 2M*9 = $18
  // s-neon:  0.8M*3 + 1M*0.15 + 0.2M*15 = $2.4 + $0.15 + $3.0 = $5.55, cacheSaved = 1M*2.85 = $2.85
  // 合计: $42.55, 缓存节省: $20.85, 覆盖率: 100%
  assert.equal(analytics.estimatedCost.tokenBasis, "tiered_model");
  assert.equal(analytics.estimatedCost.pricingSource, "models.dev");
  assert.equal(analytics.estimatedCost.amount, 42.55);
  assert.equal(analytics.estimatedCost.cacheSavedAmount, 20.85);
  assert.equal(analytics.estimatedCost.matchedTokenPercent, 100);
  assert.equal(analytics.estimatedCost.matchedModelCount, 2);

  const astraRow = analytics.rankings.models.find((m) => m.id === "gpt-6-astra");
  const neonRow = analytics.rankings.models.find((m) => m.id === "Gemini 4 Neon");
  assert.equal(astraRow?.estimatedCostUsd, 37);
  assert.equal(astraRow?.unitPricing?.input, 10);
  assert.equal(astraRow?.unitPricing?.output, 50);
  assert.equal(neonRow?.estimatedCostUsd, 5.55);
  assert.equal(neonRow?.unitPricing?.canonicalId, "google:gemini-4-neon");
});
