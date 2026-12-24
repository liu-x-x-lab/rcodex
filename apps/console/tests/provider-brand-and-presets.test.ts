import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { RELAY_PRESETS } from "../src/lib/provider-presets.ts"
import {
  resolveProviderCatalogEntry,
  resolveProviderScopedUsage,
} from "../src/lib/provider-form-utils.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const BRAND_ICON_PATH = path.join(CONSOLE_ROOT, "src/components/model-brand-icon.tsx")
const QUICK_DIALOG_PATH = path.join(CONSOLE_ROOT, "src/components/provider-preset-quick-dialog.tsx")
const EDIT_DRAWER_PATH = path.join(CONSOLE_ROOT, "src/components/provider-edit-drawer.tsx")

test("TokenZ 预设描述使用中转站 + 官方 Slogan 且不含小站字样，并已移除 FastAIToken 内置预设", () => {
  const tokenz = RELAY_PRESETS.find((preset) => preset.id === "tokenz-vip")
  const fastai = RELAY_PRESETS.find((preset) => preset.id === "fastaitoken")
  assert.ok(tokenz)
  assert.equal(fastai, undefined)
  assert.equal(tokenz.brandKey, "tokenz")
  assert.match(tokenz.desc, /中转站/)
  assert.equal(/小站/.test(tokenz.desc), false)
})

test("ModelBrandIcon 已清理第三方中转站 TokenZ 与 FastAIToken 商标 SVG 与匹配规则", () => {
  const source = fs.readFileSync(BRAND_ICON_PATH, "utf8")
  assert.equal(/\btokenz\s*:/.test(source), false, "不得保留 tokenz base64 SVG 商标定义")
  assert.equal(/\bfastaitoken\s*:/.test(source), false, "不得保留 fastaitoken base64 SVG 商标定义")
  assert.equal(/\/tokenz\/i/.test(source), false, "不得保留 tokenz 品牌正则匹配")
  assert.equal(/\/fastaitoken\|fastai\/i/.test(source), false, "不得保留 fastaitoken 品牌正则匹配")
})

test("QuickConnectPresetDialog 不得在 if (!preset) return null 之后调用 React Hook", () => {
  const source = fs.readFileSync(QUICK_DIALOG_PATH, "utf8")
  const guardIndex = source.indexOf("if (!preset) return null")
  assert.ok(guardIndex > 0, "未找到 QuickConnectPresetDialog 的 preset 空值保护分支")
  const afterGuard = source.slice(guardIndex)
  assert.equal(
    /\b(?:React\.)?use(?:State|Effect|Memo|Callback|Ref|Id|Reducer|Context|LayoutEffect|SyncExternalStore)\s*\(/.test(
      afterGuard,
    ),
    false,
    "if (!preset) return null 之后禁止调用 React Hook，否则点击「填 Key」触发白屏崩溃",
  )
})

test("resolveProviderScopedUsage 按当前模型源 ID 隔离统计，未使用的新模型源归零而不展示全站总量", () => {
  const usage = {
    period: "30d",
    lifetimeRawTotalTokens: 28_550_000_000,
    tokenBreakdown: {
      rawTotalTokens: 5_330_000_000,
      effectiveTotalTokens: 373_600_000,
    },
    providerBreakdown: [
      {
        id: "cfg_used",
        label: "Codex 官方",
        sessionCount: 42,
        rawTokens: 5_330_000_000,
        effectiveTokens: 373_600_000,
        sharePercent: 100,
      },
    ],
  }

  const unusedStats = resolveProviderScopedUsage({ id: "cfg_volc_ark_unused" }, usage)
  assert.deepEqual(unusedStats, {
    rawTokens: 0,
    effectiveTokens: 0,
    sessionCount: 0,
    sharePercent: 0,
  })

  const usedStats = resolveProviderScopedUsage({ id: "cfg_used" }, usage)
  assert.deepEqual(usedStats, {
    rawTokens: 5_330_000_000,
    effectiveTokens: 373_600_000,
    sessionCount: 42,
    sharePercent: 100,
  })
})

test("resolveProviderCatalogEntry 禁止按 providerType 跨不同中转站串台并确认抽屉不再读取全站 tokenBreakdown", () => {
  const catalogs = [
    {
      provider: "openai-compatible",
      providerConfigId: "cfg_other_relay",
      providerType: "openai-compatible",
      usedCount: 2,
      configuredCount: 5,
      models: [{ id: "gpt-5", sessionCount: 4, tokenTotal: 1000 }],
    },
  ]

  assert.equal(
    resolveProviderCatalogEntry(
      { id: "cfg_volc_ark", providerName: "volc-ark" },
      catalogs,
    ),
    null,
  )
  assert.equal(
    resolveProviderCatalogEntry(
      { id: "cfg_other_relay", providerName: "other" },
      catalogs,
    )?.providerConfigId,
    "cfg_other_relay",
  )

  const drawerSource = fs.readFileSync(EDIT_DRAWER_PATH, "utf8")
  assert.equal(drawerSource.includes("usage.tokenBreakdown"), false)
  assert.equal(drawerSource.includes("usage.lifetimeRawTotalTokens"), false)
})
