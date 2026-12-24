import assert from "node:assert/strict";
import test from "node:test";
import type { RemoteSession } from "./session.js";
import type { AgentRuntimeAdapter } from "./session/runtime-adapter.js";
import { RuntimeAdapterRegistry } from "./session/runtime-adapter-registry.js";

function createStubAdapter(
  provider: string,
  overrides: Partial<AgentRuntimeAdapter> = {},
): AgentRuntimeAdapter {
  return {
    provider,
    protocol: "acp",
    providerType: provider,
    displayName: `Adapter ${provider}`,
    modelProvider: `Provider ${provider}`,
    defaultCommand: provider,
    defaultArgs: ["acp"],
    requiresProviderConfigBinding: true,
    supportsExternalSessionImport: false,
    assertTurnConfig: () => {},
    resolveModelLabel: (model) => model,
    start: async (session) => session,
    continue: async (session) => session,
    interrupt: async () => undefined,
    resolveApproval: () => undefined,
    restore: () => {},
    delete: () => {},
    ...overrides,
  };
}

function createStubSession(provider: RemoteSession["provider"]): RemoteSession {
  return {
    id: "sess-1",
    provider,
    workspacePath: "/tmp/demo",
    title: "demo",
    prompt: "hi",
    status: "completed",
    command: "mock",
    args: ["acp"],
    createdAt: "2026-12-01T00:00:00.000Z",
    lastUpdatedAt: "2026-12-01T00:00:00.000Z",
  };
}

test("RuntimeAdapterRegistry 支持注册、查表、未启用区分与生命周期分发", () => {
  const registry = new RuntimeAdapterRegistry();
  const restored: string[] = [];
  const deleted: string[] = [];
  let inputPayload: unknown;

  const adapter = createStubAdapter("antigravity", {
    restore: (session) => restored.push(session.id),
    delete: (sessionId) => deleted.push(sessionId),
    resolveInputRequest: (sessionId, turnId, requestId, answers, skipped, cancel) => {
      inputPayload = { sessionId, turnId, requestId, answers, skipped, cancel };
      return true;
    },
  });

  registry.register(adapter);
  registry.registerDisabled({
    provider: "deveco-code",
    protocol: "acp",
    providerType: "deveco-code",
    displayName: "DevEco Code",
    requiresProviderConfigBinding: true,
    supportsExternalSessionImport: false,
  });

  assert.equal(registry.get("antigravity"), adapter);
  assert.equal(registry.has("antigravity"), true);
  assert.equal(registry.get("deveco-code"), undefined);
  assert.equal(registry.isManaged("deveco-code"), true);
  assert.equal(registry.getManaged("deveco-code")?.displayName, "DevEco Code");
  assert.equal(registry.isManaged("codex"), false);

  assert.equal(registry.requiresProviderConfigBinding("antigravity"), true);
  assert.equal(registry.requiresProviderConfigBinding("deveco-code"), true);
  assert.equal(registry.requiresProviderConfigBinding("codex"), false);

  assert.equal(registry.supportsExternalSessionImport("antigravity"), false);
  assert.equal(registry.supportsExternalSessionImport("deveco-code"), false);
  assert.equal(registry.supportsExternalSessionImport("codex"), undefined);

  assert.equal(registry.restore(createStubSession("antigravity")), true);
  assert.deepEqual(restored, ["sess-1"]);
  assert.equal(registry.restore(createStubSession("deveco-code")), true);
  assert.equal(registry.restore(createStubSession("codex")), false);

  assert.equal(
    registry.resolveInputRequest("antigravity", "sess-1", "turn-1", "req-1", { q: ["a"] }, [], false),
    true,
  );
  assert.deepEqual(inputPayload, {
    sessionId: "sess-1",
    turnId: "turn-1",
    requestId: "req-1",
    answers: { q: ["a"] },
    skipped: [],
    cancel: false,
  });
  assert.equal(
    registry.resolveInputRequest("deveco-code", "sess-1", "turn-1", "req-1", {}, [], false),
    false,
  );

  assert.equal(registry.delete("antigravity", "sess-1"), true);
  assert.deepEqual(deleted, ["sess-1"]);
  assert.equal(registry.delete("deveco-code", "sess-1"), false);
});

test("RuntimeAdapterRegistry registerDisabled 不覆盖已注册的活跃适配器", () => {
  const registry = new RuntimeAdapterRegistry();
  const adapter = createStubAdapter("antigravity");
  registry.register(adapter);
  registry.registerDisabled({
    provider: "antigravity",
    protocol: "acp",
    providerType: "antigravity",
    displayName: "Disabled",
    requiresProviderConfigBinding: false,
    supportsExternalSessionImport: true,
  });

  assert.equal(registry.get("antigravity"), adapter);
  assert.equal(registry.getManaged("antigravity")?.displayName, "Adapter antigravity");
});
