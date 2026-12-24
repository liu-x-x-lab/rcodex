import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import * as policyRuntime from "./model-reasoning-policy.js";
import { compileModelReasoningPolicy } from "./model-reasoning-policy-schema.js";
import type { ModelServiceTier } from "./model-reasoning-policy-schema.js";
import { ModelReasoningPolicyStore } from "./model-reasoning-policy-store.js";
import { resolveProviderModelOptions } from "./provider-model-options.js";
import { buildCodexModelCatalog } from "./codex-model-catalog.js";
import { ProviderModelDiscoveryService } from "./provider-model-discovery-service.js";
import { toCodexServiceTier } from "./codex-app-server-client.js";
import type { StoredProviderConfig } from "./provider-config.js";

const standard: ModelServiceTier[] = ["standard"];
const both: ModelServiceTier[] = ["standard", "fast"];
const data = (models: unknown[] = []) => ({ schemaVersion: 1,
  fallback: { efforts: ["low", "medium", "high"] }, models });
const fastRule = { protocol: "codex", model: "speed-exact", efforts: [], serviceTiers: both };

test("速度只分标准/Fast，缺省标准，能力声明不能指定默认Fast", () => {
  const index = compileModelReasoningPolicy(data([fastRule]));
  assert.deepEqual(index.resolveServiceTiers("codex", "speed-exact"), both);
  assert.equal(index.resolve("codex", "speed-exact").status, "unsupported");
  assert.deepEqual(index.resolveServiceTiers("codex", "missing"), standard);
  assert.deepEqual(index.document().fallback.serviceTiers, standard);
  for (const serviceTiers of [[], ["fast"], ["fast", "standard"], ["standard", "fast", "fast"],
    ["standard", "priority"], "fast", null, ["standard", "fast", "flex"]]) {
    assert.throws(() => compileModelReasoningPolicy(data([{ ...fastRule, serviceTiers }])), /service_tiers/);
  }
  assert.throws(() => compileModelReasoningPolicy(data([{ ...fastRule, defaultServiceTier: "fast" }])), /field/);
  assert.throws(() => compileModelReasoningPolicy(data([{ ...fastRule, fast: true }])), /field/);
  assert.throws(() => compileModelReasoningPolicy({ ...data(), fallback: { efforts: ["low", "medium", "high"], serviceTiers: both } }), /service_tiers/);
});

test("Fast不能跨协议或完整ID匹配，未接通道的协议拒绝Fast", () => {
  const index = compileModelReasoningPolicy(data([fastRule]));
  for (const protocol of ["claude-code", "pi-agent", "deepseek-harness"] as const) {
    assert.deepEqual(index.resolveServiceTiers(protocol, "speed-exact"), standard);
    assert.throws(() => compileModelReasoningPolicy(data([{ ...fastRule, protocol }])), /service_tiers/);
  }
  for (const model of ["SPEED-EXACT", "speed-exact[1m]", "speed-exact-custom"]) {
    assert.deepEqual(index.resolveServiceTiers("codex", model), standard);
  }
  index.resolveServiceTiers("codex", "speed-exact").push("standard");
  assert.deepEqual(index.resolveServiceTiers("codex", "speed-exact"), both);
});

test("6.2/6.3 型号默认 low 并保留六档推理，仅已确认快速通道的型号提供 Fast", () => {
  const builtin = policyRuntime.getBuiltinModelReasoningPolicy();
  const fast = builtin.models.filter((item) => item.serviceTiers?.includes("fast"));
  assert.deepEqual(fast.map((item) => item.model).sort(), [
    "gpt-6.3-astra", "gpt-6-astra", "gpt-6.1-sol", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra",
    "gpt-5.6-luna", "gpt-5.5", "codex-auto-review",
  ].sort());
  const astra63 = builtin.models.find((item) => item.protocol === "codex" && item.model === "gpt-6.3-astra");
  assert.deepEqual(astra63?.efforts, ["low", "medium", "high", "xhigh", "max", "ultra"]);
  assert.equal(astra63?.defaultEffort, "low");
  assert.deepEqual(astra63?.serviceTiers, both);
  for (const model of ["gpt-6.2-astra", "gpt-6.2-sol"]) {
    const rule = builtin.models.find((item) => item.protocol === "codex" && item.model === model);
    assert.deepEqual(rule?.efforts, ["low", "medium", "high", "xhigh", "max", "ultra"]);
    assert.equal(rule?.defaultEffort, "low");
    assert.deepEqual(rule?.serviceTiers, standard);
  }
  assert.equal(fast.every((item) => item.protocol === "codex"), true);
  for (const item of builtin.models) assert.deepEqual(item.serviceTiers, fast.includes(item) ? both : standard);
});

test("JSON能力只提供用户可选Fast，标准不发送priority，主动选择才映射", () => {
  assert.deepEqual(policyRuntime.resolveModelServiceTiers({ type: "codex" }, "gpt-6.1-sol"), ["fast"]);
  assert.deepEqual(policyRuntime.resolveModelServiceTiers({ type: "openai-compatible" }, "gpt-6.1-sol"), ["fast"]);
  assert.deepEqual(policyRuntime.resolveModelServiceTiers({ type: "claude-code" }, "gpt-6.1-sol"), []);
  assert.equal(toCodexServiceTier(undefined), undefined);
  assert.equal(toCodexServiceTier(null), null);
  assert.equal(toCodexServiceTier("fast"), "priority");
  assert.equal(Object.hasOwn(policyRuntime.getBuiltinModelReasoningPolicy(), "defaultServiceTier"), false);
});

test("上游速度字段、目录模板和型号前缀不能给未知型号开启Fast", () => {
  const config: StoredProviderConfig = { id: "one", type: "openai-compatible", providerName: "one",
    displayName: "one", enabled: true, baseUrl: "https://one.invalid/v1", modelsSource: "manual",
    models: ["gpt-6.1-sol", "gpt-5.6-custom", "gpt-5.6", "gpt-daybreak-blue-latest"], updatedAt: "1", order: 0 };
  const raw = config.models.map((id) => ({ id, label: id, source: "config" as const, supportedServiceTiers: ["fast" as const] }));
  raw[0]!.supportedServiceTiers = [];
  const original = structuredClone(raw);
  assert.deepEqual(resolveProviderModelOptions(config, raw).map((item) => item.supportedServiceTiers), [["fast"], [], [], []]);
  assert.deepEqual(raw, original);
  const catalog = buildCodexModelCatalog({ models: [{ slug: "gpt-5.6-luna", visibility: "list",
    service_tiers: [{ id: "priority" }], additional_speed_tiers: ["fast"] }] }, config.models);
  assert.deepEqual(catalog.models.map((item) => item.additional_speed_tiers), [["fast"], [], [], []]);
  assert.deepEqual(catalog.models.map((item) => item.service_tiers), [[
    { id: "priority", name: "Fast", description: "优先处理请求" },
  ], [], [], []]);
});

test("速度保存同源生效、缓存不再请求、只改变Codex revision且不自动选Fast", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "rcodex-speed-policy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = await ModelReasoningPolicyStore.open({ filePath: path.join(root, "policy.json"), builtin: data([
    { ...fastRule, model: "gpt-6.1-sol", efforts: ["low"] },
  ]) });
  t.after(policyRuntime.activateModelReasoningPolicy(store));
  const config: StoredProviderConfig = { id: "speed", type: "codex", displayName: "speed", providerName: "openai",
    baseUrl: "", enabled: true, models: ["gpt-6.1-sol"], modelsSource: "manual", updatedAt: "1", order: 0 };
  let calls = 0;
  const service = new ProviderModelDiscoveryService({ getProviders: () => [config], runtimeVersion: "test" });
  service.register("codex", async () => { calls++; return [{ id: "gpt-6.1-sol", label: "Sol", source: "codex", supportedServiceTiers: [] }]; });
  assert.equal(await service.supportsServiceTier("codex", "gpt-6.1-sol", "fast", config.id), true);
  const claudeRevision = store.revision("claude-code");
  const codexRevision = store.revision("codex");
  const document = store.document(); document.models[0]!.serviceTiers = standard;
  await store.save({ revision: store.revision(), policy: document });
  assert.equal(await service.supportsServiceTier("codex", "gpt-6.1-sol", "fast", config.id), false);
  assert.deepEqual(service.cachedModelOptions().get(config.id)?.[0]?.supportedServiceTiers, []);
  assert.equal(calls, 1);
  assert.notEqual(store.revision("codex"), codexRevision);
  assert.equal(store.revision("claude-code"), claudeRevision);
  assert.equal(Object.hasOwn(config, "serviceTier"), false);
  const reloaded = await ModelReasoningPolicyStore.open({ filePath: store.filePath, builtin: data([fastRule]) });
  assert.deepEqual(reloaded.resolveServiceTiers("codex", "gpt-6.1-sol"), standard);
});

test("已有无速度字段的有效基础升级获得可选Fast，人工标准选择保留", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "rcodex-speed-upgrade-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const older = data([{ protocol: "codex", model: "speed-exact", efforts: [] }]);
  const filePath = path.join(root, "policy.json");
  await ModelReasoningPolicyStore.open({ filePath, builtin: older });
  const upgraded = await ModelReasoningPolicyStore.open({ filePath, builtin: data([fastRule]) });
  assert.deepEqual(upgraded.resolveServiceTiers("codex", "speed-exact"), both);
  const document = upgraded.document(); document.models[0]!.serviceTiers = standard;
  await upgraded.save({ revision: upgraded.revision(), policy: document });
  const next = await ModelReasoningPolicyStore.open({ filePath, builtin: data([fastRule]) });
  assert.deepEqual(next.resolveServiceTiers("codex", "speed-exact"), standard);
});

test("4096条速度规则查表不扩型号，不匹配仍标准，返回列表最多两档", (t) => {
  const started = performance.now();
  const index = compileModelReasoningPolicy(data(Array.from({ length: 4096 }, (_, i) => ({
    ...fastRule, model: `speed-${i}`, serviceTiers: i % 2 ? standard : both,
  }))));
  for (let i = 0; i < 4096; i++) {
    assert.deepEqual(index.resolveServiceTiers("codex", `speed-${i}`), i % 2 ? standard : both);
    assert.deepEqual(index.resolveServiceTiers("claude-code", `speed-${i}`), standard);
  }
  assert.deepEqual(index.resolveServiceTiers("codex", "speed-4096"), standard);
  t.diagnostic(`4096 条速度规则编译和 8193 次查表 ${(performance.now() - started).toFixed(2)}ms`);
});
