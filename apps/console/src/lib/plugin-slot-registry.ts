import * as React from "react"
import type { BridgeEventName } from "@/lib/plugin-host-bridge"
import { usePluginFileViewers } from "@/lib/file-viewer-registry"
import type { PluginView } from "@/lib/plugins-api"
import {
  ALL_PLUGIN_PLACEMENTS,
  defaultDisplayModeForPlacement,
  DISPLAY_MODE_LABELS,
  extractActivePluginSlots,
  hasPluginGrantedCapability,
  makePanelSlotKey,
  mapLegacyLocationToPlacementAndOpenMode,
  MAX_DRAWER_ALIVE_IFRAMES,
  matchesWhenExpression,
  normalizeDisplayMode,
  normalizeOpenMode,
  normalizePanelLocation,
  normalizePlacement,
  normalizePolledTelemetryEvents,
  OPEN_MODE_LABELS,
  PANEL_SELECTABLE_PLACEMENTS,
  PLACEMENT_LABELS,
  resolveAllowedPlacementsForPanel,
  resolvePanelIdFromSlotAction,
  resolvePanelPresentation,
  resolvePluginGrantedCapabilities,
  resolveTelemetryPollIntervalMs,
  serializeCapabilitiesSignature,
  touchLruSlotKeys,
  type ExtractedPluginSlots,
  type NormalizedPanelLocation,
  type PluginCommandSlot,
  type PluginMessageActionSlot,
  type PluginPanelSlot,
} from "@/lib/plugin-slot-helpers"

export {
  ALL_PLUGIN_PLACEMENTS,
  defaultDisplayModeForPlacement,
  DISPLAY_MODE_LABELS,
  extractActivePluginSlots,
  hasPluginGrantedCapability,
  makePanelSlotKey,
  mapLegacyLocationToPlacementAndOpenMode,
  MAX_DRAWER_ALIVE_IFRAMES,
  matchesWhenExpression,
  normalizeDisplayMode,
  normalizeOpenMode,
  normalizePanelLocation,
  normalizePlacement,
  normalizePolledTelemetryEvents,
  OPEN_MODE_LABELS,
  PANEL_SELECTABLE_PLACEMENTS,
  PLACEMENT_LABELS,
  resolveAllowedPlacementsForPanel,
  resolvePanelIdFromSlotAction,
  resolvePanelPresentation,
  resolvePluginGrantedCapabilities,
  resolveTelemetryPollIntervalMs,
  serializeCapabilitiesSignature,
  touchLruSlotKeys,
  type ExtractedPluginSlots,
  type NormalizedPanelLocation,
  type PluginCommandSlot,
  type PluginMessageActionSlot,
  type PluginPanelSlot,
}

export interface PluginMessageActionContext {
  scope: "session" | "botgroup"
  targetId?: string
  messageId?: string
  role: "user" | "assistant"
  text: string
  senderName?: string
}

export interface PluginHostWorkspaceContext {
  activeView?: string
  workspaceId?: string
  sessionId?: string
  botGroupId?: string
  onOpenFile?: (relPath: string, opts?: { viewerId?: string }) => void | Promise<void>
  onNavigateView?: (view: string) => void
}

export interface PluginHostContextValue extends ExtractedPluginSlots {
  plugins: PluginView[]
  loadingPlugins: boolean
  drawerOpen: boolean
  activeDrawerKey: string | null
  aliveDrawerKeys: string[]
  modalSlotKey: string | null
  popoverSlotKey: string | null
  slotPayloads: Record<string, unknown>
  workspaceContext: PluginHostWorkspaceContext
  setWorkspaceContext: React.Dispatch<React.SetStateAction<PluginHostWorkspaceContext>>
  openPanel: (
    pluginId: string,
    panelId: string,
    opts?: { location?: NormalizedPanelLocation; openMode?: PluginPanelSlot["openMode"]; payload?: unknown }
  ) => void
  selectDrawerTab: (key: string) => void
  closeDrawerTab: (key: string) => void
  closeDrawer: () => void
  promoteDrawerToModal: (key: string) => void
  closeModal: () => void
  closePopover: () => void
  executeCommand: (slot: PluginCommandSlot, args?: unknown) => Promise<void>
  executeMessageAction: (
    slot: PluginMessageActionSlot,
    ctx: PluginMessageActionContext
  ) => Promise<void>
  requestConfirm: (input: {
    pluginName: string
    title: string
    description?: string
    confirmText?: string
  }) => Promise<boolean>
  registerTelemetryListener?: (
    pluginId: string,
    listener: (event: BridgeEventName, payload: unknown) => void
  ) => () => void
  openCommandPalette: () => void
}

export const PluginHostContext = React.createContext<PluginHostContextValue | null>(null)

export function usePluginHost(): PluginHostContextValue | null {
  return React.useContext(PluginHostContext)
}

/** 订阅当前已启用、未熔断、已授权插件的全部 Phase 2 插槽定义。 */
export function usePluginSlots(activeView?: string): ExtractedPluginSlots & {
  plugins: PluginView[]
  loading: boolean
  refresh: () => Promise<PluginView[]>
} {
  const { plugins, loading, refresh } = usePluginFileViewers()
  const extracted = React.useMemo(
    () => extractActivePluginSlots(plugins, activeView),
    [plugins, activeView]
  )
  return {
    plugins,
    loading,
    refresh,
    ...extracted,
  }
}
