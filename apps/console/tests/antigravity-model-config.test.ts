import assert from "node:assert/strict"
import test from "node:test"
import {
  allowEmptyDefaultModel,
  buildSavePayload,
  countDirtyChanges,
  createDraftFromProvider,
  supportsProviderModels,
  usesCliDefaults,
} from "../src/lib/provider-form-utils.ts"
import type { ProviderConfigItem } from "../src/lib/platform-api.ts"

function makeAntigravity(overrides: Partial<ProviderConfigItem> = {}): ProviderConfigItem {
  return {
    id: "agy-1",
    type: "antigravity",
    displayName: "Antigravity CLI",
    enabled: true,
    models: ["gemini-3-pro", "claude-4-sonnet"],
    defaultModel: "",
    modelsSource: "remote",
    requiresApiKey: false,
    hasApiKey: false,
    ...overrides,
  }
}

test("distinguishes supportsProviderModels from usesCliDefaults for antigravity and deveco-code", () => {
  assert.equal(usesCliDefaults("antigravity"), true)
  assert.equal(usesCliDefaults("deveco-code"), true)
  assert.equal(supportsProviderModels("antigravity"), true)
  assert.equal(supportsProviderModels("deveco-code"), false)
  assert.equal(allowEmptyDefaultModel("antigravity"), true)
  assert.equal(allowEmptyDefaultModel("codex"), false)
  assert.equal(allowEmptyDefaultModel("deveco-code"), false)
})

test("createDraftFromProvider preserves empty defaultModel for antigravity without backfilling models[0]", () => {
  const provider = makeAntigravity({ defaultModel: "" })
  const draft = createDraftFromProvider(provider)
  assert.equal(draft.defaultModel, "")
  assert.deepEqual(draft.models, ["gemini-3-pro", "claude-4-sonnet"])
  assert.equal(draft.modelsSource, "remote")
  assert.equal(countDirtyChanges(provider, draft), 0)
})

test("buildSavePayload and countDirtyChanges handle antigravity model edits cleanly while keeping deveco-code unchanged", () => {
  const agy = makeAntigravity({ defaultModel: "gemini-3-pro" })
  const draft = createDraftFromProvider(agy)

  draft.defaultModel = ""
  draft.models = ["gemini-3-pro", "gemini-2.5-flash"]
  draft.modelsSource = "manual"

  assert.equal(countDirtyChanges(agy, draft), 1)
  const payload = buildSavePayload(agy, draft)
  assert.deepEqual(payload, {
    type: "antigravity",
    displayName: "Antigravity CLI",
    enabled: true,
    models: ["gemini-3-pro", "gemini-2.5-flash"],
    defaultModel: "",
    modelsSource: "manual",
  })
  assert.equal("baseUrl" in payload, false)
  assert.equal("apiKey" in payload, false)

  const deveco: ProviderConfigItem = {
    id: "dc-1",
    type: "deveco-code",
    displayName: "DevEco Code",
    enabled: true,
    models: [],
    requiresApiKey: false,
    hasApiKey: false,
  }
  const devecoDraft = createDraftFromProvider(deveco)
  assert.deepEqual(buildSavePayload(deveco, devecoDraft), {
    type: "deveco-code",
    displayName: "DevEco Code",
    enabled: true,
  })
})
