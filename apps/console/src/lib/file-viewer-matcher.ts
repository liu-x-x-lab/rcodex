import type { PluginFileViewerCapability, PluginView } from "./plugins-api.ts"

export interface MatchedFileViewer {
  /** 唯一标识 `${pluginId}:${viewerId}` */
  key: string
  pluginId: string
  pluginName: string
  plugin: PluginView
  viewer: PluginFileViewerCapability
  matchedExtension: string
}

export interface FileViewerMatchResult {
  matchedExtension: string
  enabledMatches: MatchedFileViewer[]
  disabledMatches: MatchedFileViewer[]
}

const DEFAULT_VIEWER_KEY_PREFIX = "rcodex:default-file-viewer:"
export const DESKTOP_SYSTEM_APP = "__desktop_system_app__"
const preferenceListeners = new Set<() => void>()

const TEXT_FALLBACK_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".mdx",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".env",
  ".xml",
  ".svg",
  ".csv",
  ".log",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".swift",
  ".dart",
  ".sh",
  ".css",
  ".scss",
  ".html",
  ".htm",
  ".drawio",
  ".drawio.xml",
  ".drawio.svg",
  ".mermaid",
  ".mmd",
  ".sql",
])

/** 以规范化后的长度选取插件声明的最长匹配后缀。 */
export function extractMatchingExtension(
  fileName: string,
  extensions: readonly string[]
): string | null {
  const lower = fileName.trim().toLowerCase()
  let match: string | null = null
  for (const ext of extensions) {
    const normalized = ext.trim().toLowerCase()
    if (normalized.length > (match?.length ?? 0) && lower.endsWith(normalized)) {
      match = normalized
    }
  }
  return match
}

/** 图纸复合后缀独立记忆打开偏好，其他文件回退到末级后缀。 */
export function getNormalizedFileExtension(fileName: string): string {
  const base = fileName.trim().split(/[/\\]/).pop()?.toLowerCase() ?? ""
  if (base.endsWith(".drawio.xml")) return ".drawio.xml"
  if (base.endsWith(".drawio.svg")) return ".drawio.svg"
  const dot = base.lastIndexOf(".")
  return dot >= 0 ? base.slice(dot) : ""
}

export function isLikelyTextFile(fileName: string): boolean {
  const ext = getNormalizedFileExtension(fileName)
  return ext ? TEXT_FALLBACK_EXTENSIONS.has(ext) : false
}

export function matchFileViewers(
  fileName: string,
  plugins: PluginView[]
): FileViewerMatchResult {
  const enabledMatches: MatchedFileViewer[] = []
  const disabledMatches: MatchedFileViewer[] = []

  for (const plugin of plugins) {
    if (plugin.manifestError) continue
    const viewers = plugin.capabilities?.fileViewers ?? []
    for (const viewer of viewers) {
      const matchedExt = extractMatchingExtension(fileName, viewer.extensions)
      if (!matchedExt) continue
      const item: MatchedFileViewer = {
        key: `${plugin.id}:${viewer.id}`,
        pluginId: plugin.id,
        pluginName: plugin.name || plugin.id,
        plugin,
        viewer,
        matchedExtension: matchedExt,
      }
      if (plugin.enabled) {
        enabledMatches.push(item)
      } else {
        disabledMatches.push(item)
      }
    }
  }

  const comparator = (a: MatchedFileViewer, b: MatchedFileViewer) => {
    const lenDiff = b.matchedExtension.length - a.matchedExtension.length
    if (lenDiff !== 0) return lenDiff
    return a.pluginName.localeCompare(b.pluginName)
  }
  enabledMatches.sort(comparator)
  disabledMatches.sort(comparator)

  const matchedExtension = getViewerPreferenceExtension(fileName, enabledMatches)

  return {
    matchedExtension,
    enabledMatches,
    disabledMatches,
  }
}

export function getViewerPreferenceExtension(fileName: string, matches: MatchedFileViewer[]): string {
  const normalized = getNormalizedFileExtension(fileName)
  const matched = matches[0]?.matchedExtension || ""
  return normalized.length >= matched.length ? normalized : matched
}

export function subscribeDefaultViewerPreference(listener: () => void): () => void {
  preferenceListeners.add(listener)
  return () => { preferenceListeners.delete(listener) }
}

export function getDefaultViewerPreference(extension: string): string | null {
  const ext = extension.trim().toLowerCase()
  if (!ext) return null
  try {
    return window.localStorage.getItem(`${DEFAULT_VIEWER_KEY_PREFIX}${ext}`) || null
  } catch {
    return null
  }
}

export function setDefaultViewerPreference(extension: string, viewerKey: string | null): void {
  const ext = extension.trim().toLowerCase()
  if (!ext) return
  try {
    const storageKey = `${DEFAULT_VIEWER_KEY_PREFIX}${ext}`
    if (viewerKey) {
      window.localStorage.setItem(storageKey, viewerKey)
    } else {
      window.localStorage.removeItem(storageKey)
    }
    preferenceListeners.forEach((listener) => listener())
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}

export function resolvePreferredViewer(
  fileName: string,
  enabledMatches: MatchedFileViewer[]
): MatchedFileViewer | null {
  if (enabledMatches.length === 0) return null
  const ext = getViewerPreferenceExtension(fileName, enabledMatches)
  const preferredKey = getDefaultViewerPreference(ext)
  if (preferredKey) {
    const hit = enabledMatches.find((item) => item.key === preferredKey)
    if (hit) return hit
  }
  return enabledMatches[0] ?? null
}

export function resolvePreferredFileAction(
  fileName: string,
  enabledMatches: MatchedFileViewer[],
  desktopAvailable: boolean,
): { kind: "desktop" } | { kind: "viewer"; match: MatchedFileViewer } | null {
  if (desktopAvailable && getDefaultViewerPreference(getViewerPreferenceExtension(fileName, enabledMatches)) === DESKTOP_SYSTEM_APP) {
    return { kind: "desktop" }
  }
  const match = resolvePreferredViewer(fileName, enabledMatches)
  return match ? { kind: "viewer", match } : null
}

/** 验证沙箱 postMessage 回包来源与 nonce/origin，防止伪造消息注入。 */
export function verifyViewerBridgeMessage(params: {
  source: MessageEventSource | null
  expectedWindow: Window | null
  origin: string
  mode: "offline" | "self-hosted" | "public"
  expectedOrigin?: string
  data: unknown
  expectedProtocol: string
  sessionNonce: string
}): { valid: boolean; type?: string; payload?: Record<string, unknown> } {
  if (!params.expectedWindow || params.source !== params.expectedWindow) {
    return { valid: false }
  }
  if (params.mode !== "offline") {
    if (!params.expectedOrigin || params.origin !== params.expectedOrigin) {
      return { valid: false }
    }
  }
  if (!params.data || typeof params.data !== "object" || Array.isArray(params.data)) {
    return { valid: false }
  }
  const msg = params.data as Record<string, unknown>
  if (msg.protocol !== params.expectedProtocol) {
    return { valid: false }
  }
  const type = typeof msg.type === "string" ? msg.type : ""
  if (!type) return { valid: false }
  if (type !== "viewer:boot") {
    if (!params.sessionNonce || typeof msg.nonce !== "string" || msg.nonce !== params.sessionNonce) {
      return { valid: false }
    }
  }
  const payload =
    msg.payload && typeof msg.payload === "object" && !Array.isArray(msg.payload)
      ? (msg.payload as Record<string, unknown>)
      : undefined
  return { valid: true, type, payload }
}

export interface ExtractedPluginFileLink {
  href: string
  label: string
  fileName: string
  matchedViewer: MatchedFileViewer
}

const MARKDOWN_LINK_RE = /\[([^\]\n]+)\]\(([^)\s\n]+)(?:\s+"[^"]*")?\)/g
const FENCED_CODE_BLOCK_RE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g

function stripLinkSuffix(rawHref: string): string {
  return rawHref.replace(/#L\d+(?:C\d+)?$/i, "").replace(/:\d+(?::\d+)?$/, "")
}

/** 从 Markdown 正文中提取命中已启用 fileViewer 插件的本地文件链接（跳过代码块并去重）。 */
export function extractPluginFileLinks(
  markdown: string,
  plugins: PluginView[],
  limit = 4
): ExtractedPluginFileLink[] {
  if (!markdown || plugins.length === 0) return []
  const stripped = markdown.replace(FENCED_CODE_BLOCK_RE, " ")
  const results: ExtractedPluginFileLink[] = []
  const seen = new Set<string>()

  for (const match of stripped.matchAll(MARKDOWN_LINK_RE)) {
    const rawLabel = (match[1] ?? "").trim()
    const rawHref = (match[2] ?? "").trim().replace(/^<|>$/g, "")
    if (!rawHref || /^(https?:|mailto:|tel:|javascript:|data:|#)/i.test(rawHref)) continue
    const cleanHref = stripLinkSuffix(rawHref)
    const lower = cleanHref.toLowerCase()
    if (lower.endsWith(".html") || lower.endsWith(".htm")) continue
    const baseName = cleanHref.split(/[\\/]/).pop() || rawLabel
    if (!baseName) continue

    const dedupKey = lower
    if (seen.has(dedupKey)) continue
    const matched = matchFileViewers(baseName, plugins)
    const preferred = resolvePreferredViewer(baseName, matched.enabledMatches)
    if (!preferred) continue

    seen.add(dedupKey)
    results.push({
      href: rawHref,
      label: rawLabel && !rawLabel.includes("/") && !rawLabel.includes("\\") ? rawLabel : baseName,
      fileName: baseName,
      matchedViewer: preferred,
    })
    if (results.length >= limit) break
  }

  return results
}
