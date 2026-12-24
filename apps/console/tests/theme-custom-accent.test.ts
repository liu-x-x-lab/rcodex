import assert from "node:assert/strict"
import test from "node:test"
import {
  DEFAULT_CUSTOM_ACCENT,
  deriveCustomAccentTokens,
  getRelativeLuminance,
  normalizeCustomAccentHex,
} from "../src/lib/theme-color-utils.ts"

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.slice(1)
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ]
}

test("normalizeCustomAccentHex 支持大小写、省略井号与 3 位简写", () => {
  assert.equal(normalizeCustomAccentHex("d94e2a"), "#D94E2A")
  assert.equal(normalizeCustomAccentHex("#abc"), "#AABBCC")
  assert.equal(normalizeCustomAccentHex("  #0f172a "), "#0F172A")
  assert.equal(normalizeCustomAccentHex("not-a-color"), null)
  assert.equal(DEFAULT_CUSTOM_ACCENT, "#D94E2A")
})

test("deriveCustomAccentTokens 在暗色/浅色下自动做可见度护栏与 WCAG 前景反色", () => {
  // 暗色模式下过暗颜色自动提亮，避免按钮在深色背景不可见
  const darkFromBlack = deriveCustomAccentTokens("#000000", "dark")
  const [dr, dg, db] = parseHexRgb(darkFromBlack.primary)
  assert.ok(getRelativeLuminance(dr, dg, db) >= 0.23)
  assert.equal(darkFromBlack.primaryForeground, "#141413")
  assert.equal(darkFromBlack.brandDot, darkFromBlack.primary)

  // 浅色模式下纯白自动压深，确保白底卡片上仍具足够对比度
  const lightFromWhite = deriveCustomAccentTokens("#FFFFFF", "light")
  const [lr, lg, lb] = parseHexRgb(lightFromWhite.primary)
  assert.ok(getRelativeLuminance(lr, lg, lb) <= 0.3)
  assert.equal(lightFromWhite.brandDot, lightFromWhite.primary)

  // 深蓝在浅色模式下保持原色并使用纯白前景色
  const lightBlue = deriveCustomAccentTokens("#2563EB", "light")
  assert.equal(lightBlue.primary, "#2563EB")
  assert.equal(lightBlue.primaryForeground, "#FFFFFF")
  assert.equal(lightBlue.sidebarPrimary, "#2563EB")
  assert.equal(lightBlue.sidebarPrimaryForeground, "#FFFFFF")
})
