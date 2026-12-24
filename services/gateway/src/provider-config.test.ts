import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProviderConfigSummary,
  buildProviderModelsUrl,
  isProviderRuntimeEnabled,
  normalizeApiKey,
  normalizeBaseUrl,
  normalizeModels,
  normalizeOptionalBaseUrl,
  parseOpenAiCompatibleModelsPayload,
} from "./provider-config.js";

test("Provider URL 只接受无凭据、查询和片段的 HTTP(S) 根地址", () => {
  assert.equal(normalizeBaseUrl(" https://api.example.com/v1/// "), "https://api.example.com/v1");
  assert.equal(normalizeOptionalBaseUrl("  "), undefined);
  assert.equal(buildProviderModelsUrl("https://api.example.com/v1"), "https://api.example.com/v1/models");
  assert.equal(buildProviderModelsUrl("https://api.example.com/v1/models"), "https://api.example.com/v1/models");

  assert.throws(() => normalizeBaseUrl("ftp://api.example.com"), /unsupported_provider_base_url/);
  assert.throws(() => normalizeBaseUrl("https://user:secret@api.example.com/v1"), /invalid_provider_base_url/);
  assert.throws(() => normalizeBaseUrl("https://api.example.com/v1?token=secret"), /invalid_provider_base_url/);
  assert.throws(() => normalizeBaseUrl("https://api.example.com/v1#models"), /invalid_provider_base_url/);
  assert.throws(
    () => normalizeBaseUrl(`https://example.com/${"x".repeat(2048)}`),
    /provider_base_url_too_long/,
  );
  assert.throws(
    () => normalizeApiKey("x".repeat(16 * 1024 + 1)),
    /provider_api_key_too_long/,
  );
});

test("Provider 模型规范化按顺序去重并限制输入规模", () => {
  const models = normalizeModels([
    " model-a ",
    "model-a",
    "model-b",
    ...Array.from({ length: 300 }, (_, index) => `model-${index + 2}`),
  ]);

  assert.deepEqual(models.slice(0, 3), ["model-a", "model-b", "model-2"]);
  assert.equal(models.length, 256);
  assert.ok(models.every((model) => model.length <= 256));
  assert.deepEqual(
    parseOpenAiCompatibleModelsPayload({
      data: [{ id: "alpha" }, { id: "alpha" }, { id: "beta" }, null],
    }),
    ["alpha", "beta"],
  );
});

test("Provider 摘要不返回密钥且与存储数组隔离", () => {
  const stored = {
    id: "provider-1",
    type: "openai-compatible" as const,
    providerName: "example",
    displayName: "Example",
    baseUrl: "https://api.example.com/v1",
    apiKey: "secret",
    models: ["model-a"],
    modelsSource: "manual" as const,
    updatedAt: "2026-09-07T00:00:00.000Z",
    order: 0,
    enabled: false,
  };

  const summary = buildProviderConfigSummary(stored);
  assert.equal(summary.enabled, false);
  assert.equal(isProviderRuntimeEnabled(stored), false);
  assert.equal(summary.hasApiKey, true);
  assert.equal("apiKey" in summary, false);
  assert.deepEqual(summary.capabilities.runtimeConfig.permissionModes, [
    "ask",
    "auto",
    "full",
  ]);
  assert.equal(summary.capabilities.features.memory, true);
  summary.models.push("client-only");
  summary.capabilities.runtimeConfig.permissionModes.push("full");
  assert.deepEqual(stored.models, ["model-a"]);
});

test("deveco-code 保存时保留 CLI 刷新得到的模型与默认模型", async () => {
  const { cloneStoredProviderConfig } = await import("./provider-config.js");
  const normalized = cloneStoredProviderConfig({
    id: "dc-1",
    type: "deveco-code",
    sessionProvider: "deveco-code",
    displayName: "DevEco Code",
    enabled: true,
    requiresApiKey: false,
    hasApiKey: false,
    models: ["deveco/DeepSeek-V4.1-Flash-1017", "deveco/GLM-5.3"],
    defaultModel: "deveco/GLM-5.3",
    modelsSource: "manual",
    order: 1,
    updatedAt: new Date().toISOString(),
  } as never);
  assert.deepEqual(normalized.models, ["deveco/DeepSeek-V4.1-Flash-1017", "deveco/GLM-5.3"]);
  assert.equal(normalized.defaultModel, "deveco/GLM-5.3");
});
