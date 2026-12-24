import type { PluginWidgetAnchor, PluginWidgetSize } from "@/lib/plugins-api"

export type PetDockSide = "left" | "right"

export interface PetPreferences {
  dockSide: PetDockSide
  verticalRatio: number
  size?: PluginWidgetSize
  mutedBubbles: boolean
  snoozeUntil: number | null
}

export const PET_SIZE_DIMENSIONS: Record<PluginWidgetSize, { width: number; height: number }> = {
  sm: { width: 144, height: 81 },
  md: { width: 192, height: 108 },
  lg: { width: 240, height: 135 },
}

const STORAGE_PREFIX = "rcodex.pet.prefs.v1."
const SESSION_PREFIX = "rcodex.pet.hidden.v1."

export function isPluginWidgetSize(value: unknown): value is PluginWidgetSize {
  return value === "sm" || value === "md" || value === "lg"
}

export function isPluginWidgetAnchor(value: unknown): value is PluginWidgetAnchor {
  return (
    value === "bottom-right" ||
    value === "bottom-left" ||
    value === "top-right" ||
    value === "top-left"
  )
}

export function anchorToPetPosition(anchor: PluginWidgetAnchor): {
  dockSide: PetDockSide
  verticalRatio: number
} {
  return {
    dockSide: anchor.endsWith("left") ? "left" : "right",
    verticalRatio: anchor.startsWith("top") ? 0.08 : 0.92,
  }
}

function clampRatio(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback
  return Math.min(1, Math.max(0, value))
}

export function readPetPreferences(
  pluginId: string,
  defaultAnchor: PluginWidgetAnchor
): PetPreferences {
  const fallback = anchorToPetPosition(defaultAnchor)
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${pluginId}`)
    if (!raw) {
      return {
        ...fallback,
        mutedBubbles: false,
        snoozeUntil: null,
      }
    }
    const parsed = JSON.parse(raw) as Partial<PetPreferences> | null
    return {
      dockSide: parsed?.dockSide === "left" ? "left" : parsed?.dockSide === "right" ? "right" : fallback.dockSide,
      verticalRatio: clampRatio(parsed?.verticalRatio, fallback.verticalRatio),
      ...(isPluginWidgetSize(parsed?.size) ? { size: parsed.size } : {}),
      mutedBubbles: parsed?.mutedBubbles === true,
      snoozeUntil:
        typeof parsed?.snoozeUntil === "number" && Number.isFinite(parsed.snoozeUntil)
          ? parsed.snoozeUntil
          : null,
    }
  } catch {
    return { ...fallback, mutedBubbles: false, snoozeUntil: null }
  }
}

export function writePetPreferences(pluginId: string, prefs: PetPreferences): void {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${pluginId}`, JSON.stringify(prefs))
  } catch {
    // 隐私模式或存储配额受限时仅保留当前会话内状态。
  }
}

export function readPetSessionHidden(pluginId: string): boolean {
  try {
    return window.sessionStorage.getItem(`${SESSION_PREFIX}${pluginId}`) === "1"
  } catch {
    return false
  }
}

export function writePetSessionHidden(pluginId: string, hidden: boolean): void {
  try {
    if (hidden) window.sessionStorage.setItem(`${SESSION_PREFIX}${pluginId}`, "1")
    else window.sessionStorage.removeItem(`${SESSION_PREFIX}${pluginId}`)
  } catch {
    // sessionStorage 不可用时不影响当前 React 状态。
  }
}

export function resolveRenderedPetSize(
  size: PluginWidgetSize,
  viewportWidth: number
): PluginWidgetSize {
  if (viewportWidth >= 1_280) return size
  if (size === "lg") return "md"
  if (size === "md") return "sm"
  return "sm"
}

export function petSizeLabel(size: PluginWidgetSize): string {
  return size === "sm" ? "小" : size === "lg" ? "大" : "中"
}
