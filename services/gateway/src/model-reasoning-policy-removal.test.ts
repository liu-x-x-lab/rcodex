import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { GatewayPersistence } from "./persistence.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";
import type { ProviderConfigInput } from "./provider-config.js";

test("新版 Provider 快照、摘要、保存与重载均不含旧策略，接入字段不变", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-policy-removal-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const persistence = new GatewayPersistence(dir);
  const service = new UnifiedProviderConfigService(persistence);
  const summary = service.create({ type: "openai-compatible", displayName: "one",
    baseUrl: "https://one.invalid/v1", apiKey: "test-secret", models: ["gpt-6.1-sol"] });
  const stored = service.getStoredSnapshot(summary.id)!;
  Object.assign(stored, { reasoningPolicy: { unknownModelBehavior: "default-only",
    modelOverrides: [{ model: "gpt-6.1-sol", efforts: ["high"] }] }, arbitrary: true });
  persistence.saveProviderConfigs([stored]);
  const reloaded = new UnifiedProviderConfigService(persistence);
  assert.equal(Object.hasOwn(reloaded.get(summary.id)!, "reasoningPolicy"), false);
  assert.equal(Object.hasOwn(reloaded.getStoredSnapshot(summary.id)!, "reasoningPolicy"), false);
  assert.equal(Object.hasOwn(reloaded.getStoredSnapshot(summary.id)!, "arbitrary"), false);
  reloaded.save(summary.id, { displayName: "updated" });
  const saved = persistence.loadProviderConfigs()[0]!;
  assert.equal(Object.hasOwn(saved, "reasoningPolicy"), false);
  assert.equal(saved.apiKey, "test-secret");
  assert.equal(saved.baseUrl, "https://one.invalid/v1");
  assert.equal(saved.providerName, "one");
  assert.deepEqual(saved.models, ["gpt-6.1-sol"]);
});

test("旧请求字段不适配，拒绝未知输入且不改变现有配置", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-policy-input-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const service = new UnifiedProviderConfigService(new GatewayPersistence(dir));
  const input = { type: "openai-compatible", displayName: "one", baseUrl: "https://one.invalid" };
  const summary = service.create(input);
  for (const extra of [{ reasoningPolicy: null }, { unknown: true }]) {
    assert.throws(() => service.create({ ...input, displayName: "new", ...extra } as ProviderConfigInput), /provider_config_field_unknown/);
    assert.throws(() => service.save(summary.id, extra as ProviderConfigInput), /provider_config_field_unknown/);
  }
  assert.deepEqual(service.get(summary.id), summary);
  assert.equal(service.list().length, 1);
});

test("旧专用路由、端点广告、策略模块和静态编辑器彻底删除", () => {
  const source = [
    readFileSync(new URL("./index.ts", import.meta.url), "utf8"),
    readFileSync(new URL("./routes/platform-routes.ts", import.meta.url), "utf8"),
    readFileSync(new URL("./routes/provider-routes.ts", import.meta.url), "utf8"),
    readFileSync(new URL("./routes/public-and-auth-routes.ts", import.meta.url), "utf8"),
  ].join("\n");
  assert.equal(/provider-reasoning-policy|\/reasoning-policy|saveProviderReasoningPolicy|isReasoningPolicyOnlyUpdate/.test(source), false);
  for (const file of ["provider-reasoning-policy.ts", "provider-reasoning-policy-route.ts",
    "console-assets/console-provider-reasoning.js", "console-assets/console-provider-reasoning.css"]) {
    assert.equal(existsSync(new URL(`./${file}`, import.meta.url)), false, file);
  }
});
