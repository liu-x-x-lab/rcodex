import assert from "node:assert/strict";
import test from "node:test";
import {
  providerCapabilitiesForType,
  providerCapabilitiesForSessionProvider,
  supportsSessionPermissionModeOverride,
} from "./provider-capabilities.js";

test("Provider 能力矩阵明确区分四类会话运行时", () => {
  const codex = providerCapabilitiesForType("codex");
  assert.deepEqual(codex.sessionTypes, ["development", "assistant"]);
  assert.deepEqual(codex.runtimeConfig.permissionModes, ["ask", "auto", "full"]);
  assert.equal(codex.actions.continue, true);
  assert.equal(codex.actions.steer, true);
  assert.equal(codex.actions.fork, true);
  assert.equal(codex.features.memory, true);
  assert.equal(codex.features.extensionAccess, "manage");
  assert.equal(codex.features.externalSessionImport, true);

  const compatible = providerCapabilitiesForType("openai-compatible");
  assert.deepEqual(compatible.sessionTypes, ["development", "assistant"]);
  assert.deepEqual(compatible, codex);

  const claude = providerCapabilitiesForType("claude-code");
  assert.deepEqual(claude.sessionTypes, ["development", "assistant"]);
  assert.deepEqual(claude.runtimeConfig.permissionModes, []);
  assert.equal(claude.actions.continue, true);
  assert.equal(claude.actions.interrupt, true);
  assert.equal(claude.actions.steer, true);
  assert.equal(claude.actions.fork, false);
  assert.equal(claude.actions.rebuild, true);
  assert.equal(claude.features.memory, false);
  assert.equal(claude.features.extensionAccess, "isolated");
  assert.equal(claude.features.externalSessionImport, true);

  const pi = providerCapabilitiesForType("pi-agent");
  assert.deepEqual(pi.sessionTypes, ["development", "assistant"]);
  assert.deepEqual(pi.actions, {
    continue: true,
    interrupt: true,
    steer: true,
    midTurnInputMode: "steer",
    fork: false,
    rebuild: true,
    updateRuntimeConfig: true,
  });
  assert.deepEqual(pi.runtimeConfig.permissionModes, []);
  assert.equal(pi.features.contextUsage, false);
  assert.equal(pi.features.extensionAccess, "read");
  assert.equal(pi.features.externalSessionImport, false);

  const harness = providerCapabilitiesForType("deepseek-harness");
  assert.deepEqual(harness.sessionTypes, ["development", "assistant"]);
  assert.deepEqual(harness.runtimeConfig.permissionModes, ["ask", "full"]);
  assert.equal(harness.actions.continue, true);
  assert.equal(harness.actions.interrupt, true);
  assert.equal(harness.actions.steer, false);
  assert.equal(harness.actions.fork, false);
  assert.equal(harness.actions.rebuild, true);
  assert.equal(harness.features.agentPresets, true);
  assert.equal(harness.features.contextUsage, true);
  assert.equal(harness.features.extensionAccess, "context-required");
  assert.equal(harness.features.externalSessionImport, false);

  const antigravity = providerCapabilitiesForType("antigravity");
  assert.deepEqual(antigravity.sessionTypes, ["development", "assistant"]);
  assert.deepEqual(antigravity.runtimeConfig.permissionModes, ["ask", "auto", "full"]);
  assert.equal(antigravity.runtimeConfig.model, true);
  assert.equal(antigravity.runtimeConfig.reasoningEffort, true);
  assert.equal(antigravity.actions.continue, true);
  assert.equal(antigravity.actions.interrupt, true);
  assert.equal(antigravity.actions.midTurnInputMode, "queue_default");
  const deveco = providerCapabilitiesForType("deveco-code");
  assert.deepEqual(deveco.sessionTypes, ["development", "assistant"]);
  assert.equal(deveco.actions.midTurnInputMode, "queue_default");
});

test("Provider 能力对象彼此隔离且未知值采用保守关闭", () => {
  const first = providerCapabilitiesForType("deepseek-harness");
  first.runtimeConfig.permissionModes.push("auto");

  const second = providerCapabilitiesForType("deepseek-harness");
  assert.deepEqual(second.runtimeConfig.permissionModes, ["ask", "full"]);
  assert.deepEqual(second.sessionTypes, ["development", "assistant"]);

  const unknown = providerCapabilitiesForType("future-provider");
  assert.deepEqual(unknown.sessionTypes, ["development"]);
  unknown.sessionTypes.push("assistant");
  assert.deepEqual(providerCapabilitiesForType("future-provider").sessionTypes, ["development"]);
  assert.equal(Object.values(unknown.actions).some(Boolean), false);
  assert.equal(
    Object.entries(unknown.features)
      .filter(([key]) => key !== "extensionAccess")
      .some(([, value]) => Boolean(value)),
    false,
  );
  assert.equal(unknown.features.extensionAccess, "unavailable");
  assert.equal(unknown.features.externalSessionImport, false);
  assert.deepEqual(unknown.runtimeConfig.permissionModes, []);
});

test("旧会话 Provider 回退使用同一份能力矩阵", () => {
  assert.deepEqual(
    providerCapabilitiesForSessionProvider("deepseek-harness"),
    providerCapabilitiesForType("deepseek-harness"),
  );
  assert.deepEqual(
    providerCapabilitiesForSessionProvider("codex"),
    providerCapabilitiesForType("codex"),
  );
});

test("仅 Claude Code 与 PI Agent 拒绝单会话权限模式覆盖", () => {
  assert.equal(supportsSessionPermissionModeOverride("claude-code"), false);
  assert.equal(supportsSessionPermissionModeOverride("pi-agent"), false);
  assert.equal(supportsSessionPermissionModeOverride("codex"), true);
  assert.equal(supportsSessionPermissionModeOverride("antigravity"), true);
  assert.equal(supportsSessionPermissionModeOverride(undefined), true);
});
