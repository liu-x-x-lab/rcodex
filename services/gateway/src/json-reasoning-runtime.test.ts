import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { CodexProviderRuntimeConfig } from "./codex-provider-runtime-config.js";
import { buildCodexModelCatalog } from "./codex-model-catalog.js";
import { ProviderModelDiscoveryService } from "./provider-model-discovery-service.js";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";
import { buildRuntimeModelCatalog, buildRuntimeModelCatalogFromProviders } from "./runtime-models.js";
import type { GatewayConfig } from "./config.js";
import type { CodexProviderConfig, OpenAiCompatibleProviderConfig } from "./provider-config.js";

const knownEfforts = ["low", "medium", "high", "xhigh", "max", "ultra"];
const fallback = ["low", "medium", "high"];
function provider(id: string): OpenAiCompatibleProviderConfig {
  return { id, type: "openai-compatible", providerName: id, enabled: true, displayName: id,
    baseUrl: `https://${id}.invalid/v1`, apiKey: "test-secret", models: ["gpt-6.1-sol", "future"],
    modelsSource: "manual", updatedAt: "1", order: 0 };
}
const bundled = { models: [{ slug: "gpt-5.5", visibility: "list" }, { slug: "gpt-6.1-sol", display_name: "Sol", visibility: "list",
  supported_reasoning_levels: [{ effort: "high", description: "Upstream high" }], default_reasoning_level: "high" }] };
const efforts = (model: Record<string, unknown>) =>
  (model.supported_reasoning_levels as { effort: string }[]).map((level) => level.effort);

test("执行目录的模板能力不能覆盖 JSON，未知精确型号仍三档", () => {
  const catalog = buildCodexModelCatalog(bundled, ["gpt-6.1-sol", "future", "GPT-6.1-SOL"]);
  assert.deepEqual(efforts(catalog.models[0]!), knownEfforts);
  assert.equal(catalog.models[0]!.default_reasoning_level, "low");
  for (const model of catalog.models.slice(1)) {
    assert.deepEqual(efforts(model), fallback);
    assert.equal(model.default_reasoning_level, undefined);
  }
});

test("官方和兼容私有目录、发现、校验及默认一致，首次启动不依赖上游档位", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "rcodex-json-runtime-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const compatible = provider("compatible");
  const official: CodexProviderConfig = { ...compatible, id: "official", type: "codex",
    providerName: "openai", baseUrl: "", apiKey: undefined };
  const runtime = new CodexProviderRuntimeConfig({ dataDir: root } as GatewayConfig,
    { loadBundledCatalog: async () => bundled });
  let calls = 0;
  const discovery = new ProviderModelDiscoveryService({ runtimeVersion: "test",
    getProviders: () => [compatible, official], onRefresh: (id, models) => runtime.setDiscoveredModels(id, models) });
  for (const type of ["codex", "openai-compatible"] as const) discovery.register(type, async () => {
    calls++;
    return modelOptionsFromMetadata([
      { id: "gpt-6.1-sol", supportedEffortLevels: ["high"], defaultReasoningEffort: "high" },
      { id: "future", supportsEffort: false },
    ], "upstream");
  });
  // 默认值同步查 JSON；不存在发现结果时也不能联网获取或继承默认。
  assert.equal(discovery.getDefaultReasoningEffort("codex", "gpt-6.1-sol", compatible.id), "low");
  assert.equal(discovery.getDefaultReasoningEffort("codex", "future", compatible.id), undefined);
  assert.equal(calls, 0);
  for (const config of [compatible, official]) {
    for (const discovered of [false, true]) {
      if (discovered) await discovery.getModels(config);
      const prepared = await runtime.prepare(config);
      if (config.type === "openai-compatible") {
        const catalog = JSON.parse(readFileSync(path.join(prepared.homePath, "rcodex-model-catalog.json"), "utf8"));
        assert.deepEqual(catalog.models.map((model: { slug: string }) => model.slug), config.models);
        assert.deepEqual(efforts(catalog.models[0]), knownEfforts);
        assert.equal(catalog.models[0].default_reasoning_level, "low");
        assert.deepEqual(catalog.models[0].service_tiers, [
          { id: "priority", name: "Fast", description: "优先处理请求" },
        ]);
        assert.deepEqual(efforts(catalog.models[1]), fallback);
        assert.equal(catalog.models[1].default_reasoning_level, undefined);
        assert.deepEqual(catalog.models[1].service_tiers, []);
        assert.match(readFileSync(prepared.configPath, "utf8"), /model_catalog_json/);
        assert.match(readFileSync(prepared.configPath, "utf8"), /requires_openai_auth = false/);
        assert.equal(Object.values(prepared.environment).includes("test-secret"), true);
      } else {
        assert.doesNotMatch(readFileSync(prepared.configPath, "utf8"), /model_catalog_json/);
        assert.equal(Object.values(prepared.environment).includes("test-secret"), false);
      }
    }
    assert.equal(await discovery.supports("codex", "gpt-6.1-sol", "ultra", config.id), true);
    assert.equal(await discovery.supports("codex", "future", "high", config.id), true);
    assert.equal(await discovery.supports("codex", "future", "xhigh", config.id), false);
    assert.equal(await discovery.supports("codex", "offline", "high", config.id), false);
  }
  assert.equal(calls, 2);
});

test("普通目录及无 Provider 回退目录也采用相同 JSON，而不是原始发现档位", () => {
  const config = { codexAvailableModels: ["gpt-6.1-sol", "future"], enableClaudeCode: false } as GatewayConfig;
  const options = { codexConfiguredModelOptions: modelOptionsFromMetadata([
    { id: "gpt-6.1-sol", supportedEffortLevels: ["high"] }, { id: "future", supportsEffort: false },
  ], "upstream") };
  for (const catalog of [buildRuntimeModelCatalog(config, [], options),
    buildRuntimeModelCatalogFromProviders([], config, options),
    buildRuntimeModelCatalogFromProviders([provider("one")], config, options)]) {
    assert.deepEqual(catalog.providers[0]?.models[0]?.supportedReasoningEfforts, knownEfforts);
    assert.equal(catalog.providers[0]?.models[0]?.reasoning?.defaultEffort, "low");
    assert.deepEqual(catalog.providers[0]?.models[1]?.supportedReasoningEfforts, fallback);
  }
});
