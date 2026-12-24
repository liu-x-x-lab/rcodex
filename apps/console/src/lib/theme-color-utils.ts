export const DEFAULT_CUSTOM_ACCENT = "#D94E2A"

export interface CustomAccentTokens {
  primary: string
  primaryForeground: string
  ring: string
  sidebarPrimary: string
  sidebarPrimaryForeground: string
  sidebarRing: string
  brandDot: string
}

const DARK_INK_LUMINANCE = 0.0079
const MAX_LIGHT_PRIMARY_LUMINANCE = 0.3
const MIN_DARK_PRIMARY_LUMINANCE = 0.23

/** 规范化用户输入的 Hex 色值（支持 #RGB / #RRGGBB / 无井号前缀），非法输入返回 null。 */
export function normalizeCustomAccentHex(raw?: string | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  const hex = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    const expanded = hex
      .split("")
      .map((ch) => ch + ch)
      .join("")
      .toUpperCase()
    return `#${expanded}`
  }
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    return `#${hex.toUpperCase()}`
  }
  return null
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.slice(1)
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ]
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase()
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

function linearizeChannel(channel: number): number {
  const c = channel / 255
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

export function getRelativeLuminance(r: number, g: number, b: number): number {
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  )
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0)
  } else if (max === gn) {
    h = (bn - rn) / d + 2
  } else {
    h = (rn - gn) / d + 4
  }
  return [h * 60, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255)
    return [v, v, v]
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hueToRgb = (tInput: number) => {
    let t = tInput
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  const hn = h / 360
  return [
    Math.round(hueToRgb(hn + 1 / 3) * 255),
    Math.round(hueToRgb(hn) * 255),
    Math.round(hueToRgb(hn - 1 / 3) * 255),
  ]
}

function adjustRgbForTheme(
  r: number,
  g: number,
  b: number,
  resolved: "light" | "dark"
): [number, number, number] {
  const lum = getRelativeLuminance(r, g, b)
  const [h, s, l] = rgbToHsl(r, g, b)

  if (resolved === "dark") {
    if (lum >= MIN_DARK_PRIMARY_LUMINANCE) return [r, g, b]
    let lo = l
    let hi = 0.92
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2
      const [mr, mg, mb] = hslToRgb(h, s, mid)
      if (getRelativeLuminance(mr, mg, mb) < MIN_DARK_PRIMARY_LUMINANCE) {
        lo = mid
      } else {
        hi = mid
      }
    }
    return hslToRgb(h, s, hi)
  }

  if (lum <= MAX_LIGHT_PRIMARY_LUMINANCE) return [r, g, b]
  let lo = 0.12
  let hi = l
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2
    const [mr, mg, mb] = hslToRgb(h, s, mid)
    if (getRelativeLuminance(mr, mg, mb) > MAX_LIGHT_PRIMARY_LUMINANCE) {
      hi = mid
    } else {
      lo = mid
    }
  }
  return hslToRgb(h, s, lo)
}

export function pickContrastForeground(r: number, g: number, b: number): "#FFFFFF" | "#141413" {
  const lum = getRelativeLuminance(r, g, b)
  const whiteRatio = 1.05 / (lum + 0.05)
  const darkRatio = (lum + 0.05) / (DARK_INK_LUMINANCE + 0.05)
  return whiteRatio >= darkRatio ? "#FFFFFF" : "#141413"
}

/**
 * 基于用户自定义 Hex 与当前明暗模式计算 CSS 变量组：
 * 暗色过暗自动提亮、浅色过亮自动压深，并按 WCAG 相对亮度选择黑/白前景文字。
 */
export function deriveCustomAccentTokens(
  rawHex: string,
  resolved: "light" | "dark"
): CustomAccentTokens {
  const safeHex = normalizeCustomAccentHex(rawHex) ?? DEFAULT_CUSTOM_ACCENT
  const [r, g, b] = hexToRgb(safeHex)
  const [adjR, adjG, adjB] = adjustRgbForTheme(r, g, b, resolved)
  const primary = rgbToHex(adjR, adjG, adjB)
  const foreground = pickContrastForeground(adjR, adjG, adjB)
  return {
    primary,
    primaryForeground: foreground,
    ring: primary,
    sidebarPrimary: primary,
    sidebarPrimaryForeground: foreground,
    sidebarRing: primary,
    brandDot: primary,
  }
}
