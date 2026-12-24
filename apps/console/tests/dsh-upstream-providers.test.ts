import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  buildDshCreatePayload,
  buildDshUpdatePayload,
  classifyDshPanelError,
  deriveDshRouteIdFromSource,
  filterSyncableDshSources,
  hasDshSyncTargetConflict,
  isValidDshRouteId,
  normalizeDshRouteIdSuggestion,
  parseDshModelsText,
  resolveDshPanelVisibility,
} from "../src/lib/dsh-upstream-providers.ts"
import type { DshUpstreamProviderItem, ProviderConfigItem } from "../src/lib/platform-api.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

test("DSH 上游提供商区块可见性：区分纯 CLI 隐藏、未保存地址提示与就绪态", () => {
  assert.equal(resolveDshPanelVisibility({ savedBaseUrl: "", draftBaseUrl: "" }), "hidden")
  assert.equal(
    resolveDshPanelVisibility({ savedBaseUrl: undefined, draftBaseUrl: "http://127.0.0.1:3080" }),
    "unsaved-address"
  )
  assert.equal(
    resolveDshPanelVisibility({ savedBaseUrl: "http://127.0.0.1:3080", draftBaseUrl: "" }),
    "ready"
  )
})

test("一键同步源过滤：仅保留具备 Base URL 的非自身兼容上游并识别同名冲突", () => {
  const candidates: ProviderConfigItem[] = [
    { id: "dsh-self", type: "deepseek-harness", displayName: "DSH", enabled: true, baseUrl: "http://127.0.0.1:3080" },
    { id: "dsh-other", type: "deepseek-harness", displayName: "DSH 2", enabled: true, baseUrl: "http://127.0.0.1:3081" },
    { id: "codex-cli", type: "codex", displayName: "Codex CLI", enabled: true },
    { id: "codex-relay", type: "codex", displayName: "Codex Relay", enabled: true, baseUrl: "https://codex-relay.example.com/v1", models: ["gpt-5"] },
    { id: "antigravity", type: "antigravity", displayName: "Antigravity", enabled: true, baseUrl: "https://example.com" },
    { id: "openrouter", type: "openai-compatible", providerName: "OpenRouter", displayName: "OpenRouter", enabled: true, baseUrl: "https://openrouter.ai/api/v1", models: ["gpt-4o"] },
    { id: "pi-custom", type: "pi-agent", displayName: "Pi Relay", enabled: true, baseUrl: "https://pi.example.com/v1", models: ["claude-sonnet"] },
  ]

  const syncable = filterSyncableDshSources(candidates, "dsh-self")
  assert.deepEqual(
    syncable.map((item) => item.id),
    ["codex-relay", "openrouter", "pi-custom"]
  )
  assert.equal(deriveDshRouteIdFromSource(syncable[1]!), "openrouter")

  const existing: DshUpstreamProviderItem[] = [
    {
      id: "openrouter",
      displayName: "OpenRouter",
      settingsNs: "llm-pi-ai",
      models: ["gpt-4o"],
      hasApiKey: true,
      active: true,
      configured: true,
      editable: true,
      removable: true,
      builtin: false,
    },
  ]
  assert.equal(hasDshSyncTargetConflict(syncable[1], existing), true)
  assert.equal(hasDshSyncTargetConflict(syncable[2], existing), false)
})

test("路由 ID 与模型列表校验：支持 trim 去重、上限 256 拦截与编辑态留空保留密钥", () => {
  assert.equal(isValidDshRouteId("openrouter-v2"), true)
  assert.equal(isValidDshRouteId("1bad"), false)
  assert.equal(isValidDshRouteId("Bad_Id"), false)
  assert.equal(normalizeDshRouteIdSuggestion("OpenRouter 中转 2"), "openrouter-2")

  const parsed = parseDshModelsText(" gpt-4o \n\n claude-3-7 \n gpt-4o \n")
  assert.deepEqual(parsed.models, ["gpt-4o", "claude-3-7"])
  assert.equal(parsed.overLimit, false)

  const over = parseDshModelsText(Array.from({ length: 257 }, (_, i) => `m-${i}`).join("\n"))
  assert.equal(over.count, 257)
  assert.equal(over.overLimit, true)

  const createBad = buildDshCreatePayload({
    id: "Bad",
    displayName: "Bad",
    api: "openai-completions",
    baseUrl: "https://api.example.com/v1",
    apiKey: "",
    clearApiKey: false,
    modelsText: "gpt-4o",
  })
  assert.equal(Boolean(createBad.error), true)

  const createOver = buildDshCreatePayload({
    id: "good-id",
    displayName: "Good",
    api: "openai-completions",
    baseUrl: "https://api.example.com/v1",
    apiKey: "sk-test-123",
    clearApiKey: false,
    modelsText: Array.from({ length: 257 }, (_, i) => `m-${i}`).join("\n"),
  })
  assert.match(createOver.error || "", /256/)

  const updateKeepKey = buildDshUpdatePayload(
    {
      id: "good-id",
      displayName: "Good Updated",
      api: "openai-responses",
      baseUrl: "https://api.example.com/v1",
      apiKey: "   ",
      clearApiKey: false,
      modelsText: "gpt-4.1\ngpt-4o",
    },
    3
  )
  assert.equal(updateKeepKey.error, undefined)
  assert.equal("apiKey" in (updateKeepKey.payload ?? {}), false)
  assert.equal("clearApiKey" in (updateKeepKey.payload ?? {}), false)
  assert.equal(updateKeepKey.payload?.expectedRevision, 3)

  const updateClearKey = buildDshUpdatePayload({
    id: "good-id",
    displayName: "Good Updated",
    api: "openai-completions",
    baseUrl: "https://api.example.com/v1",
    apiKey: "ignored",
    clearApiKey: true,
    modelsText: "gpt-4o",
  })
  assert.equal(updateClearKey.payload?.clearApiKey, true)
  assert.equal("apiKey" in (updateClearKey.payload ?? {}), false)
})

test("错误分类与安全边界：鉴权失败/只读/不可达提示脱敏且不触发整页登出", () => {
  assert.equal(
    classifyDshPanelError({ status: 401, code: "dsh_auth_failed" }).kind,
    "auth"
  )
  assert.equal(
    classifyDshPanelError({ status: 403, code: "dsh_settings_readonly" }).kind,
    "readonly"
  )
  assert.equal(
    classifyDshPanelError({ status: 504, code: "dsh_timeout" }).kind,
    "unreachable"
  )
  assert.equal(
    classifyDshPanelError({ status: 409, code: "dsh_provider_exists" }).kind,
    "conflict"
  )

  const gatewayApiSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/lib/gateway-api.ts"), "utf8")
  assert.match(gatewayApiSrc, /errCode !== "dsh_auth_failed"/)

  const panelSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/dsh-upstream-providers-panel.tsx"),
    "utf8"
  )
  assert.doesNotMatch(panelSrc, /<form\b/)

  const drawerSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/provider-edit-drawer.tsx"),
    "utf8"
  )
  assert.match(drawerSrc, /<DshUpstreamProvidersPanel/)

  // 审计 P1 #01~#03 修复回归：高对比度 destructive-soft / 默认主按钮 / warning-foreground + warning-soft
  const stripSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/pending-attachments-strip.tsx"),
    "utf8"
  )
  assert.doesNotMatch(stripSrc, /hover:bg-destructive\s+hover:text-destructive-foreground/)
  assert.match(stripSrc, /hover:bg-\[var\(--destructive-soft\)\]\s+hover:text-destructive/)

  const settingsSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-settings-drawer.tsx"),
    "utf8"
  )
  assert.doesNotMatch(settingsSrc, /bg-\[var\(--warning\)\][^"]*text-white/)

  const askSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-ask-user-card.tsx"),
    "utf8"
  )
  assert.doesNotMatch(askSrc, /text-\[11px\]\s+text-warning(?![-\w])/)
  assert.match(askSrc, /bg-\[var\(--warning-soft\)\][\s\S]*?text-\[var\(--warning-foreground\)\]/)

  assert.doesNotMatch(panelSrc, /(?<![-\w])text-warning(?![-\w])/)
  assert.match(panelSrc, /bg-warning-soft[\s\S]*?text-warning-foreground/)
})
