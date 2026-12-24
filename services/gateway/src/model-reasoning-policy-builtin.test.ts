import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { getBuiltinModelReasoningPolicy, resolveModelReasoning } from "./model-reasoning-policy.js";
import { compileModelReasoningPolicy } from "./model-reasoning-policy-schema.js";
import { ModelReasoningPolicyStore } from "./model-reasoning-policy-store.js";
import { resolveProviderModelOptions } from "./provider-model-options.js";
import type { ClaudeCodeProviderConfig } from "./provider-config.js";

const fallback = ["low", "medium", "high"];
const claudeFive = ["low", "medium", "high", "xhigh", "max"];
const claudeFour = ["low", "medium", "high", "max"];
const dshEfforts = ["off", "low", "high", "max"];
const efforts = (value: { efforts: { id: string }[] }) => value.efforts.map((item) => item.id);

// 依据 Claude Code model-config 的协议档位/默认，而非直接复制 Messages API 表。
const claudeCases = [
  { model: "claude-opus-5-5", efforts: claudeFive, defaultEffort: "medium" },
  { model: "claude-sonnet-5-5", efforts: claudeFive, defaultEffort: "medium" },
  { model: "claude-opus-5", efforts: claudeFive, defaultEffort: "high" },
  { model: "claude-sonnet-5", efforts: claudeFive, defaultEffort: "high" },
  { model: "claude-opus-4-8", efforts: claudeFive, defaultEffort: "high" },
  { model: "claude-opus-4-7", efforts: claudeFive, defaultEffort: "xhigh" },
  { model: "claude-opus-4-6", efforts: claudeFour, defaultEffort: "high" },
  { model: "claude-sonnet-4-6", efforts: claudeFour, defaultEffort: "high" },
  { model: "claude-haiku-4-5", efforts: [], defaultEffort: undefined },
  { model: "claude-haiku-4-5-20251001", efforts: [], defaultEffort: undefined },
];
const dshModels = [
  "deepseek-v4-flash", "deepseek-v4-pro", "deepseek-v4-flash-vision-exp", "deepseek-flash",
];

for (const expected of claudeCases) {
  test(`内置 Claude Code ${expected.model} 使用明确原生档位与默认值`, () => {
    const value = resolveModelReasoning({ type: "claude-code" }, expected.model);
    assert.equal(value.source, "model-policy");
    assert.deepEqual(efforts(value), expected.efforts);
    assert.equal(value.defaultEffort, expected.defaultEffort);
    assert.equal(value.status, expected.efforts.length ? "supported" : "unsupported");
  });
}

for (const model of dshModels) {
  test(`内置远端 DSH ${model} 保留 off 原生档位且不猜默认`, () => {
    const value = resolveModelReasoning({ type: "deepseek-harness", baseUrl: "https://harness.invalid" }, model);
    assert.equal(value.source, "model-policy");
    assert.equal(value.status, "supported");
    // Harness 的 off/low 是原生值，不裁成 HTTP API 的 high/max，也不添加 medium。
    assert.deepEqual(efforts(value), dshEfforts);
    assert.equal(value.defaultEffort, undefined);
  });
}

test("内置 Codex deepseek-v4-1-flash-1017 仅开放支持档位且默认不用 medium", () => {
  const value = resolveModelReasoning({ type: "openai-compatible", baseUrl: "https://api.mistral.ai/v1" }, "deepseek-v4-1-flash-1017");
  assert.equal(value.source, "model-policy");
  assert.equal(value.status, "supported");
  assert.deepEqual(efforts(value), ["none", "low", "high", "xhigh", "max"]);
  assert.equal(value.defaultEffort, "high");
});

test("内置型号不跨协议套用，别名、未维护变体和未知 DSH 第三方型号仍是三档", () => {
  const index = compileModelReasoningPolicy(getBuiltinModelReasoningPolicy());
  for (const [protocol, model] of [
    ["codex", "claude-opus-5-5"], ["pi-agent", "deepseek-v4-flash"],
    ["claude-code", "CLAUDE-OPUS-5-5"], ["claude-code", "opus"],
    ["claude-code", "sonnet"], ["claude-code", "default"],
    ["claude-code", "claude-opus-5-5[1m]"], ["deepseek-harness", "deepseek-v4-flash-custom"],
    ...["grok-4.5", "gpt-5.6-luna", "gpt-5.6-terra", "gpt-5.6-sol"].map((model) => ["deepseek-harness", model]),
  ]) {
    const value = index.resolve(protocol as "codex" | "claude-code" | "pi-agent" | "deepseek-harness", model!);
    assert.equal(value.source, "model-fallback", `${protocol}/${model}`);
    assert.deepEqual(efforts(value), fallback);
    assert.equal(value.defaultEffort, undefined);
  }
});

test("本地 DSH 即使命中内置型号也不展示无法发送的参数", () => {
  for (const baseUrl of [undefined, "", "  "]) {
    for (const model of dshModels) {
      const value = resolveModelReasoning({ type: "deepseek-harness", baseUrl }, model);
      assert.equal(value.status, "unsupported");
      assert.equal(value.source, "runtime-protocol");
      assert.deepEqual(efforts(value), []);
    }
  }
});

test("Claude 内置规则只补能力，不扩展当前四型号白名单或更换默认模型", () => {
  const models = ["claude-haiku-4-5", "claude-opus-4-6", "claude-sonnet-4-6", "claude-opus-5-5"];
  const config: ClaudeCodeProviderConfig = {
    id: "claude", type: "claude-code", displayName: "Claude", enabled: true,
    baseUrl: "https://claude.invalid", command: "claude", homePath: "",
    defaultModel: "claude-opus-5-5", permissionMode: "auto", autoApprove: false,
    models, modelsSource: "manual", updatedAt: "test", order: 0,
  };
  const raw = getBuiltinModelReasoningPolicy().models.filter((entry) => entry.protocol === "claude-code")
    .map((entry) => ({ id: entry.model, label: entry.model, source: "claude-sdk" as const }));
  const original = structuredClone(config);
  const result = resolveProviderModelOptions(config, raw);
  // 已发现型号保持 SDK 顺序；白名单只过滤额外项，不重新排序配置或目录。
  assert.deepEqual(result.map((entry) => entry.id), raw.filter((entry) => models.includes(entry.id)).map((entry) => entry.id));
  assert.equal(result.length, models.length);
  assert.deepEqual(config, original);
  for (const model of models) {
    const expected = claudeCases.find((entry) => entry.model === model)!;
    const actual = result.find((entry) => entry.id === model)!;
    assert.deepEqual(actual.supportedReasoningEfforts, expected.efforts);
    assert.equal(actual.reasoning?.defaultEffort, expected.defaultEffort);
  }
});

function policyFile(t: test.TestContext) {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-builtin-reasoning-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, "model-reasoning-policy.json");
}

test("新安装直接从包内规则初始化，用户无需编辑 JSON", async (t) => {
  const builtin = getBuiltinModelReasoningPolicy();
  const store = await ModelReasoningPolicyStore.open({ filePath: policyFile(t), builtin });
  assert.deepEqual(store.document(), builtin);
  assert.deepEqual(store.snapshot().customModels, []);
  for (const expected of claudeCases) {
    assert.equal(store.resolve("claude-code", expected.model).source, "model-policy");
    assert.deepEqual(efforts(store.resolve("claude-code", expected.model)), expected.efforts);
  }
  for (const model of dshModels) assert.deepEqual(efforts(store.resolve("deepseek-harness", model)), dshEfforts);
});

test("旧基础自动获得新版 Claude/DSH 规则，升级和再启动无需人工维护", async (t) => {
  const builtin = getBuiltinModelReasoningPolicy();
  const previous = { ...builtin, models: builtin.models.filter((entry) => entry.protocol === "codex") };
  const filePath = policyFile(t);
  await ModelReasoningPolicyStore.open({ filePath, builtin: previous });
  const upgraded = await ModelReasoningPolicyStore.open({ filePath, builtin });
  assert.deepEqual(upgraded.document(), builtin);
  assert.deepEqual(upgraded.snapshot().customModels, []);
  assert.equal(upgraded.resolve("claude-code", "claude-opus-5-5").defaultEffort, "medium");
  assert.deepEqual(efforts(upgraded.resolve("deepseek-harness", "deepseek-v4-flash")), dshEfforts);
  assert.deepEqual((await ModelReasoningPolicyStore.open({ filePath, builtin })).document(), builtin);
});

test("新增内置规则不覆盖既有人工维护的同型号", async (t) => {
  const builtin = getBuiltinModelReasoningPolicy();
  const previous = { ...builtin, models: builtin.models.filter((entry) => entry.protocol === "codex") };
  const filePath = policyFile(t);
  const old = await ModelReasoningPolicyStore.open({ filePath, builtin: previous });
  const policy = old.document();
  policy.models.push({ protocol: "claude-code", model: "claude-opus-5-5", efforts: ["high"], defaultEffort: "high" });
  await old.save({ revision: old.revision(), policy });
  const upgraded = await ModelReasoningPolicyStore.open({ filePath, builtin });
  assert.deepEqual(efforts(upgraded.resolve("claude-code", "claude-opus-5-5")), ["high"]);
  assert.equal(upgraded.resolve("claude-code", "claude-opus-5-5").defaultEffort, "high");
  assert.deepEqual(efforts(upgraded.resolve("deepseek-harness", "deepseek-v4-flash")), dshEfforts);
});

test("内置规则编译一次后重复查表，不增加文件读取或上游请求", (t) => {
  const builtin = getBuiltinModelReasoningPolicy();
  const started = performance.now();
  const index = compileModelReasoningPolicy(builtin);
  const compiled = performance.now();
  for (let i = 0; i < 50_000; i++) {
    assert.equal(index.resolve("claude-code", "claude-opus-5-5").defaultEffort, "medium");
  }
  t.diagnostic(`${builtin.models.length} 条内置规则编译 ${(compiled - started).toFixed(2)}ms，50000 次查表 ${(performance.now() - compiled).toFixed(2)}ms`);
});
