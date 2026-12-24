import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CodexProviderRuntimeConfig } from "./codex-provider-runtime-config.js";
import type { GatewayConfig } from "./config.js";
import { createFallbackPricingCatalog, createModelPricingLookup } from "./model-pricing-catalog.js";
import {
  activateModelReasoningPolicy,
  resolveModelReasoning,
  resolveModelServiceTiers,
} from "./model-reasoning-policy.js";
import { compileModelReasoningPolicy } from "./model-reasoning-policy-schema.js";
import type { CodexProviderConfig, OpenAiCompatibleProviderConfig } from "./provider-config.js";
import { discoverCodexModelOptions, modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";
import { ProviderModelDiscoveryService } from "./provider-model-discovery-service.js";
import { buildRuntimeModelCatalogFromProviders } from "./runtime-models.js";

function makeOfficialProvider(overrides: Partial<CodexProviderConfig> = {}): CodexProviderConfig {
  return {
    id: "codex-official",
    type: "codex",
    providerName: "openai",
    displayName: "Codex 官方",
    enabled: true,
    baseUrl: "",
    models: [],
    defaultModel: "",
    modelsSource: "manual",
    updatedAt: "2026-12-14T00:00:00.000Z",
    order: 0,
    ...overrides,
  };
}

function makeCompatibleProvider(overrides: Partial<OpenAiCompatibleProviderConfig> = {}): OpenAiCompatibleProviderConfig {
  return {
    id: "compat-relay",
    type: "openai-compatible",
    providerName: "compat_relay",
    displayName: "兼容中转",
    enabled: true,
    baseUrl: "https://relay.example.com/v1",
    apiKey: "sk-test",
    models: ["gpt-6.3-astra"],
    defaultModel: "gpt-6.3-astra",
    modelsSource: "manual",
    updatedAt: "2026-12-14T00:00:00.000Z",
    order: 1,
    ...overrides,
  };
}

test("官方 Codex 彻底移除 model_catalog_json 并清理历史残留，第三方兼容仍保留静态目录", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-official-native-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const runtime = new CodexProviderRuntimeConfig({ dataDir: root } as GatewayConfig, {
    loadBundledCatalog: async () => ({ models: [{ slug: "gpt-5.5", visibility: "list" }] }),
  });

  const official = makeOfficialProvider({ models: ["gpt-5.4"] });
  const officialHome = runtime.homePath(official.id);
  const legacyCatalogPath = path.join(officialHome, "rcodex-model-catalog.json");
  await fs.mkdir(officialHome, { recursive: true });
  await fs.writeFile(legacyCatalogPath, JSON.stringify({ models: [{ slug: "gpt-5.4" }] }));
  await fs.writeFile(
    path.join(officialHome, "config.toml"),
    [
      'model_provider = "openai"',
      `model_catalog_json = ${JSON.stringify(legacyCatalogPath)}`,
      "",
      '[projects."/data/work"]',
      'trust_level = "trusted"',
      "",
    ].join("\n"),
  );

  const preparedOfficial = await runtime.prepare(official);
  const officialToml = await fs.readFile(preparedOfficial.configPath, "utf8");
  assert.doesNotMatch(officialToml, /model_catalog_json/);
  assert.match(officialToml, /\[projects\."\/data\/work"\]/);
  assert.equal(preparedOfficial.commandOverrides.some((arg) => arg.includes("model_catalog_json")), false);
  await assert.rejects(fs.stat(legacyCatalogPath), { code: "ENOENT" });

  const compatible = makeCompatibleProvider();
  const preparedCompatible = await runtime.prepare(compatible);
  const compatibleToml = await fs.readFile(preparedCompatible.configPath, "utf8");
  assert.match(compatibleToml, /model_catalog_json = /);
  assert.equal(preparedCompatible.commandOverrides.some((arg) => arg.includes("model_catalog_json=")), true);
  const compatibleCatalog = JSON.parse(
    await fs.readFile(path.join(preparedCompatible.homePath, "rcodex-model-catalog.json"), "utf8"),
  ) as { models: Array<{ slug: string; additional_speed_tiers?: string[]; supported_reasoning_levels?: Array<{ effort: string }> }> };
  assert.deepEqual(compatibleCatalog.models.map((item) => item.slug), ["gpt-6.3-astra"]);
  assert.deepEqual(compatibleCatalog.models[0]?.additional_speed_tiers, ["fast"]);
  assert.deepEqual(
    compatibleCatalog.models[0]?.supported_reasoning_levels?.map((level) => level.effort),
    ["low", "medium", "high", "xhigh", "max", "ultra"],
  );
});

test("内置策略与回退价格已包含 gpt-6.3-astra（6 档推理 + low 默认 + Fast 加速）", () => {
  const reasoning = resolveModelReasoning({ type: "codex" }, "gpt-6.3-astra");
  assert.equal(reasoning.status, "supported");
  assert.equal(reasoning.source, "model-policy");
  assert.deepEqual(
    reasoning.efforts.map((effort) => effort.id),
    ["low", "medium", "high", "xhigh", "max", "ultra"],
  );
  assert.equal(reasoning.defaultEffort, "low");
  assert.deepEqual(resolveModelServiceTiers({ type: "codex" }, "gpt-6.3-astra"), ["fast"]);

  const lookup = createModelPricingLookup(createFallbackPricingCatalog());
  const pricing = lookup("gpt-6.3-astra");
  assert.ok(pricing);
  assert.equal(pricing.modelId, "gpt-6.3-astra");
  assert.equal(pricing.providerId, "openai");
});

test("官方 Codex 未知新发模型透传 CLI 原生推理与 Fast 档位，显式规则覆盖生效且第三方不透传", async (t) => {
  const official = makeOfficialProvider();
  const compatible = makeCompatibleProvider({ models: ["gpt-6.4-future"] });

  const service = new ProviderModelDiscoveryService({
    getProviders: () => [official, compatible],
    runtimeVersion: "test",
  });
  service.register("codex", async () =>
    discoverCodexModelOptions(
      {
        request: async () => ({
          data: [
            {
              id: "gpt-6.3-astra",
              displayName: "GPT-6.3 Astra",
              supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }],
              defaultReasoningEffort: "high",
              serviceTiers: [{ id: "priority", name: "Fast" }],
            },
            {
              id: "gpt-6.4-future",
              displayName: "GPT-6.4 Future",
              supportedReasoningEfforts: [
                { reasoningEffort: "low" },
                { reasoningEffort: "medium" },
                { reasoningEffort: "high" },
                { reasoningEffort: "xhigh" },
                { reasoningEffort: "max" },
                { reasoningEffort: "ultra" },
              ],
              defaultReasoningEffort: "low",
              additionalSpeedTiers: ["fast"],
              serviceTiers: [{ id: "priority", name: "Fast" }],
            },
          ],
          nextCursor: null,
        }),
      },
      new AbortController().signal,
      official.id,
    ),
  );
  service.register("openai-compatible", async () =>
    modelOptionsFromMetadata(
      [
        {
          id: "gpt-6.4-future",
          supportedEffortLevels: ["low", "xhigh", "ultra"],
          defaultReasoningEffort: "xhigh",
          additional_speed_tiers: ["fast"],
        },
      ],
      "provider-api",
    ),
  );

  const officialModels = await service.getModels(official);
  const futureOfficial = officialModels.find((item) => item.id === "gpt-6.4-future");
  assert.ok(futureOfficial);
  assert.deepEqual(
    futureOfficial.supportedReasoningEfforts,
    ["low", "medium", "high", "xhigh", "max", "ultra"],
  );
  assert.equal(futureOfficial.reasoning?.defaultEffort, "low");
  assert.equal(futureOfficial.reasoning?.source, "codex");
  assert.deepEqual(futureOfficial.supportedServiceTiers, ["fast"]);
  assert.equal(await service.supports("codex", "gpt-6.4-future", "ultra", official.id), true);
  assert.equal(await service.supportsServiceTier("codex", "gpt-6.4-future", "fast", official.id), true);
  assert.equal(service.getDefaultReasoningEffort("codex", "gpt-6.4-future", official.id), "low");

  // 已在策略中心收编的 gpt-6.3-astra 仍以策略为准（6 档、默认 low）。
  const astraOfficial = officialModels.find((item) => item.id === "gpt-6.3-astra");
  assert.deepEqual(
    astraOfficial?.supportedReasoningEfforts,
    ["low", "medium", "high", "xhigh", "max", "ultra"],
  );
  assert.equal(astraOfficial?.reasoning?.defaultEffort, "low");

  // 第三方兼容不会透传上游声明的 ultra / fast，未收录模型保持三档与标准速度。
  const compatModels = await service.getModels(compatible);
  assert.deepEqual(compatModels[0]?.supportedReasoningEfforts, ["low", "medium", "high"]);
  assert.deepEqual(compatModels[0]?.supportedServiceTiers, []);
  assert.equal(service.getDefaultReasoningEffort("codex", "gpt-6.4-future", compatible.id), undefined);

  // 若用户在模型能力中心为 gpt-6.4-future 保存显式规则，则覆盖 CLI 原生能力。
  t.after(
    activateModelReasoningPolicy(
      compileModelReasoningPolicy({
        schemaVersion: 1,
        fallback: { efforts: ["low", "medium", "high"] },
        models: [
          {
            protocol: "codex",
            providerConfigId: official.id,
            model: "gpt-6.4-future",
            efforts: ["low", "high"],
            defaultEffort: "high",
            serviceTiers: ["standard"],
          },
        ],
      }),
    ),
  );
  assert.equal(await service.supports("codex", "gpt-6.4-future", "ultra", official.id), false);
  assert.equal(await service.supportsServiceTier("codex", "gpt-6.4-future", "fast", official.id), false);
  assert.equal(service.getDefaultReasoningEffort("codex", "gpt-6.4-future", official.id), "high");
});

test("buildRuntimeModelCatalogFromProviders 官方 Codex 优先返回实时发现列表，无发现时回退默认候选", () => {
  const official = makeOfficialProvider({ models: [] });
  const gatewayConfig = {
    codexAvailableModels: ["gpt-5.5", "gpt-5.4-mini"],
    enableClaudeCode: false,
    claudeAvailableModels: [],
    claudeDefaultModel: "",
  } as unknown as GatewayConfig;

  const discovered = modelOptionsFromMetadata(
    [
      {
        id: "gpt-6.3-astra",
        displayName: "GPT-6.3 Astra",
        supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "ultra" }],
        defaultReasoningEffort: "low",
        serviceTiers: [{ id: "priority", name: "Fast" }],
      },
      {
        id: "gpt-6.4-future",
        displayName: "GPT-6.4 Future",
        supportedReasoningEfforts: [{ reasoningEffort: "medium" }, { reasoningEffort: "max" }],
        defaultReasoningEffort: "medium",
        serviceTiers: [{ id: "priority", name: "Fast" }],
      },
    ],
    "codex",
  );

  const liveCatalog = buildRuntimeModelCatalogFromProviders([official], gatewayConfig, {
    providerModelOptions: new Map([[official.id, discovered]]),
  });
  assert.deepEqual(
    liveCatalog.providers[0]?.models.map((item) => item.id),
    ["gpt-6.3-astra", "gpt-6.4-future"],
  );
  assert.deepEqual(liveCatalog.providers[0]?.models[1]?.supportedReasoningEfforts, ["medium", "max"]);
  assert.deepEqual(liveCatalog.providers[0]?.models[1]?.supportedServiceTiers, ["fast"]);

  const fallbackCatalog = buildRuntimeModelCatalogFromProviders([official], gatewayConfig, {
    providerModelOptions: new Map([[official.id, []]]),
  });
  assert.deepEqual(
    fallbackCatalog.providers[0]?.models.map((item) => item.id),
    ["gpt-5.5", "gpt-5.4-mini"],
  );
});
