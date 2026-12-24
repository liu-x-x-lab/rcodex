export const CONSOLE_THEME_TOKEN_NAMES = [
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--destructive-foreground",
  "--warning",
  "--warning-foreground",
  "--success",
  "--success-foreground",
  "--info",
  "--border",
  "--input",
  "--ring",
  "--radius",
  "--font-sans",
  "--font-mono",
  "--rc-font-synthesis-weight",
] as const

const LIGHT_FALLBACK_TOKENS: Record<string, string> = {
  "--background": "#fbfbfa",
  "--foreground": "#252524",
  "--card": "#ffffff",
  "--card-foreground": "#252524",
  "--primary": "#2f2f2e",
  "--primary-foreground": "#fbfbfb",
  "--secondary": "#f3f3f2",
  "--secondary-foreground": "#2f2f2e",
  "--muted": "#f3f3f2",
  "--muted-foreground": "#71716f",
  "--accent": "#efefef",
  "--accent-foreground": "#292928",
  "--destructive": "#c23b32",
  "--warning": "#b45309",
  "--success": "#1f7a4d",
  "--info": "#1d4ed8",
  "--border": "#e7e7e5",
  "--input": "#e5e5e3",
  "--ring": "#9e9e9b",
  "--radius": "0.625rem",
  "--font-sans":
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  "--font-mono":
    'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
}

const DARK_FALLBACK_TOKENS: Record<string, string> = {
  "--background": "#18181b",
  "--foreground": "#fafafa",
  "--card": "#202024",
  "--card-foreground": "#fafafa",
  "--primary": "#fafafa",
  "--primary-foreground": "#18181b",
  "--secondary": "#27272a",
  "--secondary-foreground": "#fafafa",
  "--muted": "#27272a",
  "--muted-foreground": "#a1a1aa",
  "--accent": "#27272a",
  "--accent-foreground": "#fafafa",
  "--destructive": "#ef4444",
  "--warning": "#f59e0b",
  "--success": "#22c55e",
  "--info": "#60a5fa",
  "--border": "rgba(255, 255, 255, 0.1)",
  "--input": "rgba(255, 255, 255, 0.14)",
  "--ring": "#71717a",
  "--radius": "0.625rem",
  "--font-sans":
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  "--font-mono":
    'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
}

function sanitizeCssValue(val: string): string {
  return val.replace(/[;{}<>]/g, "").trim()
}

/** 读取当前 Console 根节点实时生效的语义色板与字体 Token。 */
export function collectConsoleThemeTokens(
  theme: "light" | "dark",
  doc?: Document
): Record<string, string> {
  const fallbacks = theme === "dark" ? DARK_FALLBACK_TOKENS : LIGHT_FALLBACK_TOKENS
  const result: Record<string, string> = { ...fallbacks }
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : undefined)
  if (!targetDoc || typeof getComputedStyle !== "function") {
    return result
  }
  const computed = getComputedStyle(targetDoc.documentElement)
  for (const name of CONSOLE_THEME_TOKEN_NAMES) {
    const raw = computed.getPropertyValue(name)
    if (raw && raw.trim()) {
      const clean = sanitizeCssValue(raw)
      if (clean) result[name] = clean
    }
  }
  return result
}

/** 构造注入插件沙箱的 Console 宿主主题 CSS 变量与 @layer rcodex-host 基础重置样式（使插件无须 !important 即可自然覆盖）。 */
export function buildHostThemeCss(
  theme: "light" | "dark",
  tokens: Record<string, string>
): string {
  const fallbacks = theme === "dark" ? DARK_FALLBACK_TOKENS : LIGHT_FALLBACK_TOKENS
  const merged = { ...fallbacks, ...tokens }
  const declarations = Object.entries(merged)
    .map(([k, v]) => `  ${k}: ${sanitizeCssValue(v)};`)
    .join("\n")

  return [
    `:root {`,
    `  color-scheme: ${theme};`,
    declarations,
    // iframe 无法继承宿主根元素的防合成字重设置。
    ...(merged["--rc-font-synthesis-weight"] === "none" ? ["  font-synthesis-weight: none;"] : []),
    `  --rcodex-bg: var(--background);`,
    `  --rcodex-card: var(--card);`,
    `  --rcodex-text: var(--foreground);`,
    `  --rcodex-muted: var(--muted-foreground);`,
    `  --rcodex-border: var(--border);`,
    `  --rcodex-primary: var(--primary);`,
    `  --rcodex-primary-fg: var(--primary-foreground);`,
    `  --rcodex-accent: var(--accent);`,
    `  --rcodex-radius: var(--radius);`,
    `}`,
    `@layer rcodex-host {`,
    `  html, body {`,
    `    background: var(--background);`,
    `    color: var(--foreground);`,
    `    font-family: var(--font-sans);`,
    `    -webkit-font-smoothing: antialiased;`,
    `  }`,
    ...(merged["--rc-font-synthesis-weight"] === "none"
      ? ["  pre, code, kbd, samp { font-family: var(--font-mono); }"]
      : []),
    `  button, input, textarea, select {`,
    `    font-family: inherit;`,
    `  }`,
    `}`,
  ].join("\n")
}

/** 将宿主主题 <style id="rcodex-host-theme"> 注入到 <head> 最前（或 Bridge 之后），确保不覆盖插件自有样式。 */
export function injectHostThemeIntoBundleHtml(
  bundleHtml: string,
  theme: "light" | "dark",
  tokens: Record<string, string>
): string {
  const cleanedHtml = bundleHtml.replace(
    /<style\b[^>]*\bid=(?:"rcodex-host-theme"|'rcodex-host-theme'|rcodex-host-theme)[^>]*>[\s\S]*?<\/style>\s*/gi,
    ""
  )
  const safeCss = buildHostThemeCss(theme, tokens).replace(/<\/style/gi, "<\\/style")
  const styleTag = `<style id="rcodex-host-theme">\n${safeCss}\n</style>`

  const headOpenMatch = /<head(?:\s[^>]*)?>/i.exec(cleanedHtml)
  if (headOpenMatch) {
    const insertAt = headOpenMatch.index + headOpenMatch[0].length
    return `${cleanedHtml.slice(0, insertAt)}\n${styleTag}${cleanedHtml.slice(insertAt)}`
  }

  const bridgeMarkerIdx = cleanedHtml.indexOf("data-rcodex-bridge=")
  const bridgeEndIdx =
    bridgeMarkerIdx !== -1 ? cleanedHtml.indexOf("</script>", bridgeMarkerIdx) : -1
  if (bridgeEndIdx !== -1) {
    const insertAt = bridgeEndIdx + "</script>".length
    return `${cleanedHtml.slice(0, insertAt)}\n${styleTag}${cleanedHtml.slice(insertAt)}`
  }

  return `${styleTag}\n${cleanedHtml}`
}
