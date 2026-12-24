import assert from "node:assert/strict"
import test from "node:test"
import {
  filterProvidersForSessionType,
  isProviderSupportedForSessionType,
  pickFallbackModelSelectionForSessionType,
  type SessionModelCatalogProvider,
} from "../src/lib/session-model-selection.ts"
import { getSessionPermissionOptions } from "../src/lib/session-permissions.ts"

const catalogFixture: SessionModelCatalogProvider[] = [
  {
    provider: "experimental-cli",
    providerConfigId: "exp-1",
    providerType: "experimental-cli",
    label: "Experimental CLI",
    enabled: true,
    defaultModel: "exp-model-1",
    models: [{ id: "exp-model-1", label: "Experimental Model 1" }],
    capabilities: {
      sessionTypes: ["development"],
      runtimeConfig: { permissionModes: ["ask", "auto"] },
    },
  },
  {
    provider: "antigravity",
    providerConfigId: "agy-1",
    providerType: "antigravity",
    label: "Antigravity",
    enabled: true,
    defaultModel: "gemini-2.5-pro",
    models: [
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
      { id: "claude-sonnet-4", label: "Claude Sonnet 4" },
    ],
    capabilities: {
      sessionTypes: ["development", "assistant"],
      runtimeConfig: { permissionModes: ["ask", "auto", "full"] },
    },
  },
  {
    provider: "codex",
    providerConfigId: "codex-disabled",
    providerType: "codex",
    label: "Codex (Disabled)",
    enabled: false,
    defaultModel: "gpt-5.4",
    models: [{ id: "gpt-5.4" }],
    capabilities: {
      sessionTypes: ["development", "assistant"],
    },
  },
]

test("isProviderSupportedForSessionType obeys declared capabilities and keeps legacy fallback", () => {
  assert.equal(isProviderSupportedForSessionType(catalogFixture[0], "development"), true)
  assert.equal(isProviderSupportedForSessionType(catalogFixture[0], "assistant"), false)
  assert.equal(isProviderSupportedForSessionType(catalogFixture[1], "assistant"), true)

  // 未显式下发 sessionTypes 时按历史版本兜底：仅 codex / openai-compatible 支持 assistant
  assert.equal(
    isProviderSupportedForSessionType({ provider: "codex", providerType: "codex" }, "assistant"),
    true
  )
  assert.equal(
    isProviderSupportedForSessionType(
      { provider: "codex", providerType: "openai-compatible" },
      "assistant"
    ),
    true
  )
  assert.equal(
    isProviderSupportedForSessionType(
      { provider: "antigravity", providerType: "antigravity" },
      "assistant"
    ),
    false
  )
  assert.equal(
    isProviderSupportedForSessionType(
      { provider: "antigravity", providerType: "antigravity" },
      "development"
    ),
    true
  )
})

test("filterProvidersForSessionType filters enabled providers by target session type", () => {
  const devProviders = filterProvidersForSessionType(catalogFixture, "development")
  assert.deepEqual(
    devProviders.map((p) => p.providerConfigId),
    ["exp-1", "agy-1"]
  )

  const assistantProviders = filterProvidersForSessionType(catalogFixture, "assistant")
  assert.deepEqual(
    assistantProviders.map((p) => p.providerConfigId),
    ["agy-1"]
  )
})

test("pickFallbackModelSelectionForSessionType falls back when switching to assistant and preserves compatible choice", () => {
  const initial = pickFallbackModelSelectionForSessionType(
    catalogFixture,
    { provider: "", providerConfigId: undefined, model: "", reasoningEffort: "" },
    "development"
  )
  assert.equal(initial.provider, "experimental-cli")
  assert.equal(initial.providerConfigId, "exp-1")
  assert.equal(initial.model, "exp-model-1")

  // 切换到日常助手：experimental-cli 仅支持 development，自动回落到 Antigravity
  const afterAssistantSwitch = pickFallbackModelSelectionForSessionType(
    catalogFixture,
    initial,
    "assistant"
  )
  assert.equal(afterAssistantSwitch.provider, "antigravity")
  assert.equal(afterAssistantSwitch.providerConfigId, "agy-1")
  assert.equal(afterAssistantSwitch.model, "gemini-2.5-pro")

  // 在日常助手内已选中 Antigravity，保持原样不被改写
  const customModelSelection = {
    ...afterAssistantSwitch,
    model: "claude-sonnet-4",
    reasoningEffort: "high",
  }
  assert.equal(
    pickFallbackModelSelectionForSessionType(catalogFixture, customModelSelection, "assistant"),
    customModelSelection
  )
})

test("getSessionPermissionOptions returns empty list in assistant mode so permissionMode is omitted", () => {
  assert.deepEqual(
    getSessionPermissionOptions(catalogFixture, {
      provider: "antigravity",
      providerConfigId: "agy-1",
      sessionType: "assistant",
    }),
    []
  )
  assert.deepEqual(
    getSessionPermissionOptions(catalogFixture, {
      provider: "antigravity",
      providerConfigId: "agy-1",
      sessionType: "development",
    }).map((o) => o.value),
    ["ask", "auto", "full"]
  )
})
