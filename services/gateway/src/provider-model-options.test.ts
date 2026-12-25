import assert from "node:assert/strict";
import test from "node:test";
import type { PiAgentProviderConfig, StoredProviderConfig } from "./provider-config.js";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";
import { resolveProviderModelOptions } from "./provider-model-options.js";

const provider: PiAgentProviderConfig = { id: "pi", type: "pi-agent", displayName: "Pi", enabled: true,
  modelProvider: "openai", baseUrl: "https://synthetic.invalid/v1", models: ["gpt-6-astra"], defaultModel: "gpt-6-astra",
  thinkingLevel: "max", trustMode: "ask", modelsSource: "manual", updatedAt: "", order: 0 };
const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

test("Pi 公共模型目录保留SDK原生档位和Provider默认，不被通用三档覆盖", () => {
  const raw = modelOptionsFromMetadata([{ id: "gpt-6-astra", supportedEffortLevels: levels }], "pi-sdk");
  const result = resolveProviderModelOptions(provider, raw);
  assert.deepEqual(result[0]!.supportedReasoningEfforts, levels);
  assert.equal(result[0]!.reasoning!.source, "pi-sdk");
  assert.equal(result[0]!.reasoning!.defaultEffort, "max");
  result[0]!.reasoning!.efforts.pop();
  assert.deepEqual(raw[0]!.reasoning!.efforts.map(e => e.id), levels);
  assert.equal(raw[0]!.reasoning!.defaultEffort, undefined);
});

test("Pi 目录未加载、无原生能力或配置补入型号时保持未知，不猜测档位", () => {
  for (const raw of [[], modelOptionsFromMetadata([{ id: "gpt-6-astra", supportedEffortLevels: ["max"] }], "provider-api")]) {
    const result = resolveProviderModelOptions(provider, raw);
    assert.deepEqual(result[0]!.supportedReasoningEfforts, []);
    assert.equal(result[0]!.reasoning!.status, "unknown");
    assert.equal(result[0]!.reasoning!.source, "pi-sdk");
    assert.equal(result[0]!.reasoning!.defaultEffort, undefined);
  }
});

test("Pi 模型无max映射时目录不增加max；仅关闭推理的模型保留off", () => {
  for (const efforts of [["off", "low", "medium", "high"], ["off"], []]) {
    const raw = modelOptionsFromMetadata([{ id: "gpt-6-astra", supportedEffortLevels: efforts }], "pi-sdk");
    const result = resolveProviderModelOptions(provider, raw);
    assert.deepEqual(result[0]!.supportedReasoningEfforts, efforts);
    assert.equal(result[0]!.reasoning!.defaultEffort, undefined);
    assert.equal(result[0]!.reasoning!.status, efforts.length ? "supported" : "unsupported");
  }
});

const httpProvider: StoredProviderConfig = {
  id: "magpie",
  type: "openai-compatible",
  providerName: "magpie_managed",
  displayName: "Magpie",
  enabled: true,
  baseUrl: "http://127.0.0.1:3425/v1",
  apiKey: "test",
  models: ["auto/gemini-4-hydrogen", "tokenz/gemini-4-hydrogen", "tokenz/gpt-6.3-astra"],
  defaultModel: "auto/gemini-4-hydrogen",
  modelsSource: "manual",
  updatedAt: "",
  order: 0,
};

test("同名模型按渠道前缀消歧，唯一模型名保持不变", () => {
  const raw = modelOptionsFromMetadata([
    { id: "auto/gemini-4-hydrogen", display_name: "Gemini 4 Hydrogen" },
    { id: "tokenz/gemini-4-hydrogen", display_name: "Gemini 4 Hydrogen" },
    { id: "tokenz/gpt-6.3-astra", display_name: "GPT-6.3 Astra" },
  ], "provider-api");
  const result = resolveProviderModelOptions(httpProvider, raw);
  assert.deepEqual(result.map((model) => [model.id, model.label]), [
    ["auto/gemini-4-hydrogen", "Gemini 4 Hydrogen · auto"],
    ["tokenz/gemini-4-hydrogen", "Gemini 4 Hydrogen · tokenz"],
    ["tokenz/gpt-6.3-astra", "GPT-6.3 Astra"],
  ]);
});

test("同名模型没有渠道前缀时用完整模型 ID 兜底", () => {
  const raw = modelOptionsFromMetadata([
    { id: "same", display_name: "Same" },
    { id: "other", display_name: "Same" },
  ], "provider-api");
  const result = resolveProviderModelOptions({
    ...httpProvider,
    models: ["same", "other"],
    defaultModel: "same",
  }, raw);
  assert.deepEqual(result.map((model) => model.label), ["Same · same", "Same · other"]);
});

test("消歧后缀不会占用已存在的唯一模型名", () => {
  const raw = modelOptionsFromMetadata([
    { id: "auto/x", display_name: "X" },
    { id: "tokenz/x", display_name: "X" },
    { id: "other", display_name: "X · auto" },
  ], "provider-api");
  const result = resolveProviderModelOptions({
    ...httpProvider,
    models: ["auto/x", "tokenz/x", "other"],
    defaultModel: "auto/x",
  }, raw);
  assert.deepEqual(result.map((model) => model.label), ["X · auto/x", "X · tokenz", "X · auto"]);
});
