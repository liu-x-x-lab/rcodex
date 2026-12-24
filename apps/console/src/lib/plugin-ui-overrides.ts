import type { PluginUiOverride, PluginView } from "./plugins-api.ts"

const LOCAL_STORAGE_KEY = "rcodex.pluginUiOverrides.v1"

/** 校验并规范化插件本地 Logo 地址：仅允许安全图片 Data URI 或受控同源网关路径，拒绝外链与脚本协议。 */
export function resolveSafePluginLogoSrc(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null
  const trimmed = raw.trim()
  if (!trimmed) return null

  // 禁止任何外链、协议相对地址或脚本协议
  const lower = trimmed.toLowerCase()
  if (
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("//") ||
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:")
  ) {
    return null
  }

  if (lower.startsWith("data:image/")) {
    if (
      /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(trimmed) ||
      /^data:image\/svg\+xml;(?:base64,[a-z0-9+/=]+|charset=utf-8,[^#<>]*)$/i.test(trimmed)
    ) {
      return trimmed
    }
    return null
  }

  // 允许同源网关用户插件受控静态资源路径
  if (/^\/(?:api\/)?user-plugins\/[a-z0-9._-]+\/assets\/[^\s?#]+$/i.test(trimmed)) {
    return trimmed
  }

  return null
}

function readLocalOverridesStore(): Record<string, Record<string, PluginUiOverride>> {
  if (typeof window === "undefined" || !window.localStorage) return {}
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object") return {}
    return parsed as Record<string, Record<string, PluginUiOverride>>
  } catch {
    return {}
  }
}

export function getLocalPluginUiOverrides(pluginId: string): Record<string, PluginUiOverride> {
  const store = readLocalOverridesStore()
  const entry = store[pluginId]
  return entry && typeof entry === "object" ? entry : {}
}

export function saveLocalPluginUiOverrides(
  pluginId: string,
  overrides: Record<string, PluginUiOverride>
): void {
  if (typeof window === "undefined" || !window.localStorage) return
  try {
    const store = readLocalOverridesStore()
    const cleaned: Record<string, PluginUiOverride> = {}
    for (const [slotId, item] of Object.entries(overrides)) {
      if (!item || typeof item !== "object") continue
      const normalized: PluginUiOverride = {}
      if (item.placement) normalized.placement = item.placement
      if (item.displayMode) normalized.displayMode = item.displayMode
      if (item.openMode) normalized.openMode = item.openMode
      if (normalized.placement || normalized.displayMode || normalized.openMode) {
        cleaned[slotId] = normalized
      }
    }
    if (Object.keys(cleaned).length === 0) {
      delete store[pluginId]
    } else {
      store[pluginId] = cleaned
    }
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(store))
  } catch {
    // 忽略隐私模式配额限制
  }
}

/** 合并服务端 uiOverrides 与本机兜底覆盖配置，服务端返回非空时以服务端为权威。 */
export function getEffectivePluginUiOverrides(
  plugin: Pick<PluginView, "id" | "uiOverrides">
): Record<string, PluginUiOverride> {
  if (plugin.uiOverrides && Object.keys(plugin.uiOverrides).length > 0) {
    return plugin.uiOverrides
  }
  return getLocalPluginUiOverrides(plugin.id)
}
