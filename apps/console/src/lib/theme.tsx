import * as React from "react"
import {
  DEFAULT_CUSTOM_ACCENT,
  deriveCustomAccentTokens,
  normalizeCustomAccentHex,
} from "@/lib/theme-color-utils"

export type ThemeMode = "light" | "dark" | "system"
export type ThemeAccent = "graphite" | "blue" | "emerald" | "violet" | "amber" | "custom"

export const THEME_ACCENT_OPTIONS: ReadonlyArray<{
  id: Exclude<ThemeAccent, "custom">
  label: string
  swatch: string
  darkSwatch?: string
}> = [
  { id: "graphite", label: "极简石墨", swatch: "oklch(0.32 0.005 90)", darkSwatch: "#8D94A1" },
  { id: "blue", label: "品牌蓝", swatch: "oklch(0.56 0.21 262)" },
  { id: "emerald", label: "翡翠绿", swatch: "oklch(0.58 0.15 162)" },
  { id: "violet", label: "星云紫", swatch: "oklch(0.58 0.2 288)" },
  { id: "amber", label: "暖琥珀", swatch: "oklch(0.65 0.16 62)" },
]

const THEME_STORAGE_KEY = "rcodexConsoleTheme"
const ACCENT_STORAGE_KEY = "rcodexConsoleAccent"
const CUSTOM_ACCENT_STORAGE_KEY = "rcodexConsoleCustomAccent"

const CUSTOM_ACCENT_CSS_VARS = [
  "--primary",
  "--primary-foreground",
  "--ring",
  "--sidebar-primary",
  "--sidebar-primary-foreground",
  "--sidebar-ring",
  "--brand-dot",
] as const

interface ThemeContextValue {
  mode: ThemeMode
  resolved: "light" | "dark"
  accent: ThemeAccent
  customAccent: string
  setMode: (mode: ThemeMode) => void
  setAccent: (accent: ThemeAccent) => void
  setCustomAccent: (hex: string) => void
  cycleMode: () => void
}

const ThemeContext = React.createContext<ThemeContextValue | null>(null)

function readInitialMode(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === "light" || saved === "dark" || saved === "system") return saved
  } catch {
    // 忽略存储异常
  }
  return "system"
}

function readInitialAccent(): ThemeAccent {
  try {
    const saved = window.localStorage.getItem(ACCENT_STORAGE_KEY)
    if (
      saved === "graphite" ||
      saved === "blue" ||
      saved === "emerald" ||
      saved === "violet" ||
      saved === "amber" ||
      saved === "custom"
    ) {
      return saved
    }
  } catch {
    // 忽略存储异常
  }
  return "graphite"
}

function readInitialCustomAccent(): string {
  try {
    const saved = window.localStorage.getItem(CUSTOM_ACCENT_STORAGE_KEY)
    return normalizeCustomAccentHex(saved) ?? DEFAULT_CUSTOM_ACCENT
  } catch {
    return DEFAULT_CUSTOM_ACCENT
  }
}

function getSystemTheme(): "light" | "dark" {
  if (typeof window === "undefined" || !window.matchMedia) return "light"
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

function syncThemeColorMeta(resolved: "light" | "dark") {
  const color = resolved === "dark" ? "#0e1015" : "#f7f7f8"
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement("meta")
    meta.name = "theme-color"
    document.head.appendChild(meta)
  }
  meta.content = color
}

function clearCustomAccentVars(root: HTMLElement) {
  for (const name of CUSTOM_ACCENT_CSS_VARS) {
    root.style.removeProperty(name)
  }
}

function applyThemeToDom(
  mode: ThemeMode,
  resolved: "light" | "dark",
  accent: ThemeAccent,
  customAccent: string
) {
  const root = document.documentElement
  root.classList.toggle("dark", resolved === "dark")
  root.style.colorScheme = resolved
  // 与 Desktop 壳子 console-theme-preload.cjs 严格对齐：同时写入 data-theme-mode 与 data-resolved-theme
  root.dataset.themeMode = mode
  root.dataset.resolvedTheme = resolved
  if (accent === "graphite") {
    delete root.dataset.accent
    clearCustomAccentVars(root)
  } else if (accent === "custom") {
    root.dataset.accent = "custom"
    const tokens = deriveCustomAccentTokens(customAccent, resolved)
    root.style.setProperty("--primary", tokens.primary)
    root.style.setProperty("--primary-foreground", tokens.primaryForeground)
    root.style.setProperty("--ring", tokens.ring)
    root.style.setProperty("--sidebar-primary", tokens.sidebarPrimary)
    root.style.setProperty("--sidebar-primary-foreground", tokens.sidebarPrimaryForeground)
    root.style.setProperty("--sidebar-ring", tokens.sidebarRing)
    root.style.setProperty("--brand-dot", tokens.brandDot)
  } else {
    root.dataset.accent = accent
    clearCustomAccentVars(root)
  }
  syncThemeColorMeta(resolved)
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = React.useState<ThemeMode>(readInitialMode)
  const [accent, setAccentState] = React.useState<ThemeAccent>(readInitialAccent)
  const [customAccent, setCustomAccentState] = React.useState<string>(readInitialCustomAccent)
  const [systemTheme, setSystemTheme] = React.useState<"light" | "dark">(getSystemTheme)

  React.useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)")
    const onChange = () => setSystemTheme(mq.matches ? "dark" : "light")
    mq.addEventListener?.("change", onChange)
    return () => mq.removeEventListener?.("change", onChange)
  }, [])

  const resolved: "light" | "dark" = mode === "system" ? systemTheme : mode

  React.useLayoutEffect(() => {
    applyThemeToDom(mode, resolved, accent, customAccent)
  }, [mode, resolved, accent, customAccent])

  const setMode = React.useCallback((next: ThemeMode) => {
    setModeState(next)
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // 忽略存储异常
    }
  }, [])

  const setAccent = React.useCallback((next: ThemeAccent) => {
    setAccentState(next)
    try {
      window.localStorage.setItem(ACCENT_STORAGE_KEY, next)
    } catch {
      // 忽略存储异常
    }
  }, [])

  const setCustomAccent = React.useCallback((hex: string) => {
    const normalized = normalizeCustomAccentHex(hex)
    if (!normalized) return
    setCustomAccentState(normalized)
    setAccentState("custom")
    try {
      window.localStorage.setItem(CUSTOM_ACCENT_STORAGE_KEY, normalized)
      window.localStorage.setItem(ACCENT_STORAGE_KEY, "custom")
    } catch {
      // 忽略存储异常
    }
  }, [])

  // 保证每次快捷切换都产生肉眼可见的明暗变化（避免 system=light 时点一次切到 light 无反应）
  const cycleMode = React.useCallback(() => {
    if (mode === "system") {
      setMode(resolved === "dark" ? "light" : "dark")
    } else if (mode === "light") {
      setMode("dark")
    } else {
      setMode("light")
    }
  }, [mode, resolved, setMode])

  const value = React.useMemo(
    () => ({
      mode,
      resolved,
      accent,
      customAccent,
      setMode,
      setAccent,
      setCustomAccent,
      cycleMode,
    }),
    [mode, resolved, accent, customAccent, setMode, setAccent, setCustomAccent, cycleMode]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const ctx = React.useContext(ThemeContext)
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider")
  return ctx
}
