import {
  getEffectivePluginUiOverrides,
  resolveSafePluginLogoSrc,
} from "./plugin-ui-overrides.ts"
import type {
  PluginCommandDef,
  PluginDisplayMode,
  PluginMessageActionDef,
  PluginOpenMode,
  PluginPanelDef,
  PluginPlacementId,
  PluginPlacementWithHidden,
  PluginUiOverride,
  PluginView,
} from "./plugins-api.ts"

export const MAX_DRAWER_ALIVE_IFRAMES = 3
export const MAX_GLOBAL_ACTIVE_IFRAMES = 4

export function clampDrawerWidth(width: number, viewport: number) {
  return Math.min(680, Math.max(420, width), Math.max(0, viewport - 32))
}

export function toggleDrawerWidth(width: number, viewport: number) {
  return clampDrawerWidth(width > 520 ? 460 : 620, viewport)
}

export function drawerCapacity(page: boolean, modal: boolean, popover: boolean) {
  return Math.min(MAX_DRAWER_ALIVE_IFRAMES, MAX_GLOBAL_ACTIVE_IFRAMES - Number(page) - Number(modal) - Number(popover))
}

export function fitStatusBarPanels(available: number, widths: number[], total: number, menu: number, gap: number) {
  let used = 0
  let fit = 0
  for (const [index, width] of widths.entries()) {
    used += width + (index ? gap : 0)
    const reserved = index + 1 < total ? gap + menu : 0
    if (used + reserved <= available) fit = index + 1
  }
  return fit
}

/** 生成稳定的权限能力指纹，避免插件列表刷新产生的新数组引用触发沙箱 iframe 重载。 */
export function serializeCapabilitiesSignature(
  approved?: readonly string[],
  declared?: readonly string[]
): string {
  const normalize = (list?: readonly string[]) =>
    Array.isArray(list) ? Array.from(new Set(list)).sort().join(",") : ""
  return `${normalize(approved)}|${normalize(declared)}`
}

export const ALL_PLUGIN_PLACEMENTS: readonly PluginPlacementId[] = [
  "workspace.header",
  "sidebar.nav",
  "sidebar.footer",
  "composer.toolbar",
  "message.actions",
  "status.bar",
]

export const PANEL_SELECTABLE_PLACEMENTS: readonly PluginPlacementId[] = [
  "workspace.header",
  "sidebar.nav",
  "sidebar.footer",
  "composer.toolbar",
  "status.bar",
]

export const PLACEMENT_LABELS: Readonly<Record<PluginPlacementWithHidden, string>> = {
  "workspace.header": "会话与群顶栏",
  "sidebar.nav": "左导轨工具区",
  "sidebar.footer": "左导轨底部",
  "composer.toolbar": "输入框工具栏",
  "message.actions": "消息操作条",
  "status.bar": "底部状态栏",
  hidden: "隐藏（仅命令面板）",
}

export const OPEN_MODE_LABELS: Readonly<Record<PluginOpenMode, string>> = {
  drawer: "侧栏抽屉",
  modal: "弹窗",
  page: "独立页面",
  popover: "轻浮层",
}

export const DISPLAY_MODE_LABELS: Readonly<Record<PluginDisplayMode, string>> = {
  "icon-only": "仅图标",
  "icon-label": "图标 + 名称",
}

export type NormalizedPanelLocation = "workspace-drawer" | "modal" | "page"

export interface PluginPanelSlot {
  key: string
  plugin: PluginView
  panel: PluginPanelDef
  location: NormalizedPanelLocation
  placement: PluginPlacementWithHidden
  openMode: PluginOpenMode
  displayMode: PluginDisplayMode
  logoSrc: string | null
}

export interface PluginCommandSlot {
  key: string
  plugin: PluginView
  command: PluginCommandDef
}

export interface PluginMessageActionSlot {
  key: string
  plugin: PluginView
  action: PluginMessageActionDef
  placement: "message.actions" | "hidden"
  displayMode: PluginDisplayMode
  logoSrc: string | null
}

export interface ExtractedPluginSlots {
  drawerPanels: PluginPanelSlot[]
  modalPanels: PluginPanelSlot[]
  pagePanels: PluginPanelSlot[]
  workspaceHeaderPanels: PluginPanelSlot[]
  sidebarNavPanels: PluginPanelSlot[]
  sidebarFooterPanels: PluginPanelSlot[]
  composerToolbarPanels: PluginPanelSlot[]
  statusBarPanels: PluginPanelSlot[]
  allPanels: PluginPanelSlot[]
  commands: PluginCommandSlot[]
  messageActions: PluginMessageActionSlot[]
}

export function makePanelSlotKey(pluginId: string, panelId: string): string {
  return `${pluginId}:${panelId}`
}

export function normalizePanelLocation(raw?: string): NormalizedPanelLocation {
  if (raw === "modal") return "modal"
  if (raw === "page" || raw === "sidebar-tool") return "page"
  return "workspace-drawer"
}

const VALID_PLACEMENT_SET = new Set<string>(ALL_PLUGIN_PLACEMENTS)

export function normalizePlacement(raw?: string): PluginPlacementId | null {
  if (!raw || typeof raw !== "string") return null
  const trimmed = raw.trim()
  if (VALID_PLACEMENT_SET.has(trimmed)) return trimmed as PluginPlacementId
  return null
}

export function normalizePlacementWithHidden(raw?: string): PluginPlacementWithHidden | null {
  if (raw === "hidden") return "hidden"
  return normalizePlacement(raw)
}

export function normalizeOpenMode(raw?: string): PluginOpenMode | null {
  if (raw === "drawer" || raw === "modal" || raw === "page" || raw === "popover") {
    return raw
  }
  return null
}

export function normalizeDisplayMode(raw?: string): PluginDisplayMode | null {
  if (raw === "icon-only" || raw === "icon-label") {
    return raw
  }
  return null
}

/** 根据旧版 location 自动映射标准 placement 与 openMode。 */
export function mapLegacyLocationToPlacementAndOpenMode(location?: string): {
  placement: PluginPlacementId
  openMode: PluginOpenMode
} {
  const norm = normalizePanelLocation(location)
  if (norm === "modal") {
    return { placement: "workspace.header", openMode: "modal" }
  }
  if (norm === "page") {
    return { placement: "sidebar.nav", openMode: "page" }
  }
  return { placement: "workspace.header", openMode: "drawer" }
}

/** 根据最终插入点给出默认入口样式：sidebar.footer / composer.toolbar / message.actions 默认纯图标。 */
export function defaultDisplayModeForPlacement(
  placement: PluginPlacementWithHidden
): PluginDisplayMode {
  if (
    placement === "sidebar.footer" ||
    placement === "composer.toolbar" ||
    placement === "message.actions"
  ) {
    return "icon-only"
  }
  return "icon-label"
}

export function openModeToNormalizedLocation(mode: PluginOpenMode): NormalizedPanelLocation {
  if (mode === "modal") return "modal"
  if (mode === "page") return "page"
  return "workspace-drawer"
}

/** 计算面板允许切换的插入点清单（含可选约束过滤）。 */
export function resolveAllowedPlacementsForPanel(panel: PluginPanelDef): PluginPlacementId[] {
  const allowedRaw = Array.isArray(panel.allowedPlacements)
    ? panel.allowedPlacements
        .map((p) => normalizePlacement(p))
        .filter((p): p is PluginPlacementId => p !== null && p !== "message.actions")
    : []
  if (allowedRaw.length > 0) {
    return Array.from(new Set(allowedRaw))
  }
  return [...PANEL_SELECTABLE_PLACEMENTS]
}

/** 综合插件声明与宿主 uiOverrides，解析面板生效插入点、打开方式与入口样式。 */
export function resolvePanelPresentation(
  panel: PluginPanelDef,
  override?: PluginUiOverride
): {
  defaultPlacement: PluginPlacementId
  defaultOpenMode: PluginOpenMode
  defaultDisplayMode: PluginDisplayMode
  placement: PluginPlacementWithHidden
  openMode: PluginOpenMode
  displayMode: PluginDisplayMode
  location: NormalizedPanelLocation
} {
  const legacy = mapLegacyLocationToPlacementAndOpenMode(panel.location)
  const declaredPlacement = normalizePlacement(panel.placement)
  const defaultPlacement =
    declaredPlacement && declaredPlacement !== "message.actions"
      ? declaredPlacement
      : legacy.placement
  const defaultOpenMode = normalizeOpenMode(panel.openMode) ?? legacy.openMode
  const defaultDisplayMode =
    normalizeDisplayMode(panel.displayMode) ?? defaultDisplayModeForPlacement(defaultPlacement)

  const allowed = resolveAllowedPlacementsForPanel(panel)
  const overridePlacement = normalizePlacementWithHidden(override?.placement)
  const placement: PluginPlacementWithHidden =
    overridePlacement === "hidden"
      ? "hidden"
      : overridePlacement &&
          (allowed.includes(overridePlacement) || overridePlacement === defaultPlacement)
        ? overridePlacement
        : defaultPlacement

  const openMode = normalizeOpenMode(override?.openMode) ?? defaultOpenMode
  const displayMode =
    normalizeDisplayMode(override?.displayMode) ??
    (overridePlacement && !normalizeDisplayMode(panel.displayMode)
      ? defaultDisplayModeForPlacement(placement)
      : defaultDisplayMode)

  return {
    defaultPlacement,
    defaultOpenMode,
    defaultDisplayMode,
    placement,
    openMode,
    displayMode,
    location: openModeToNormalizedLocation(openMode),
  }
}

export function isPluginRunnable(plugin: PluginView): boolean {
  return (
    Boolean(plugin.enabled) &&
    !plugin.manifestError &&
    !plugin.circuitOpen &&
    !plugin.needsPermissionConfirm
  )
}

export function resolvePanelIdFromSlotAction(item: {
  panelId?: string
  handler?: string
}): string | null {
  if (item.panelId && item.panelId.trim()) return item.panelId.trim()
  if (item.handler && item.handler.startsWith("panel:")) {
    const id = item.handler.slice("panel:".length).trim()
    return id || null
  }
  return null
}

export function matchesWhenExpression(
  when: string | undefined,
  activeView?: string
): boolean {
  if (!when || !when.trim() || when.trim() === "always") return true
  const expr = when.trim().toLowerCase()
  const view = (activeView || "").toLowerCase()
  if (expr === "session" || expr === "sessions") return view === "sessions"
  if (expr === "botgroup" || expr === "botgroups") return view === "botgroups"
  if (expr === "workspace" || expr === "workspace-open") {
    return view === "sessions" || view === "botgroups"
  }
  return true
}

export function matchesMessageActionAppliesTo(
  appliesTo: string[] | undefined,
  context: { scope: "session" | "botgroup"; role: "user" | "assistant" }
): boolean {
  if (!appliesTo || appliesTo.length === 0) return true
  const lower = appliesTo.map((v) => v.toLowerCase())
  if (lower.includes("all") || lower.includes("*")) return true
  const hasRoleConstraint = lower.includes("user") || lower.includes("assistant")
  const hasScopeConstraint = lower.includes("session") || lower.includes("botgroup")
  const roleOk = !hasRoleConstraint || lower.includes(context.role)
  const scopeOk = !hasScopeConstraint || lower.includes(context.scope)
  return roleOk && scopeOk
}

/** 从已加载插件清单中提取可激活的 6 大插入点 panels / commands / messageActions 插槽（叠加 uiOverrides）。 */
export function extractActivePluginSlots(
  plugins: PluginView[],
  activeView?: string
): ExtractedPluginSlots {
  const drawerPanels: PluginPanelSlot[] = []
  const modalPanels: PluginPanelSlot[] = []
  const pagePanels: PluginPanelSlot[] = []
  const workspaceHeaderPanels: PluginPanelSlot[] = []
  const sidebarNavPanels: PluginPanelSlot[] = []
  const sidebarFooterPanels: PluginPanelSlot[] = []
  const composerToolbarPanels: PluginPanelSlot[] = []
  const statusBarPanels: PluginPanelSlot[] = []
  const allPanels: PluginPanelSlot[] = []
  const commands: PluginCommandSlot[] = []
  const messageActions: PluginMessageActionSlot[] = []

  for (const plugin of plugins) {
    if (!isPluginRunnable(plugin)) continue
    const overrides = getEffectivePluginUiOverrides(plugin)

    for (const panel of plugin.capabilities?.panels ?? []) {
      if (!panel?.id) continue
      const resolved = resolvePanelPresentation(panel, overrides[panel.id])
      const logoSrc = resolveSafePluginLogoSrc(panel.logoDataUri || panel.logo)
      const slot: PluginPanelSlot = {
        key: makePanelSlotKey(plugin.id, panel.id),
        plugin,
        panel,
        location: resolved.location,
        placement: resolved.placement,
        openMode: resolved.openMode,
        displayMode: resolved.displayMode,
        logoSrc,
      }
      // 所有已启用面板均可通过命令面板 / openPanel 唤起
      allPanels.push(slot)
      if (resolved.openMode === "modal") modalPanels.push(slot)
      else if (resolved.openMode === "page") pagePanels.push(slot)
      else drawerPanels.push(slot)

      if (resolved.placement === "workspace.header") workspaceHeaderPanels.push(slot)
      else if (resolved.placement === "sidebar.nav") sidebarNavPanels.push(slot)
      else if (resolved.placement === "sidebar.footer") sidebarFooterPanels.push(slot)
      else if (resolved.placement === "composer.toolbar") composerToolbarPanels.push(slot)
      else if (resolved.placement === "status.bar") statusBarPanels.push(slot)
    }

    for (const command of plugin.capabilities?.commands ?? []) {
      if (!command?.id) continue
      if (!matchesWhenExpression(command.when, activeView)) continue
      commands.push({
        key: `${plugin.id}:${command.id}`,
        plugin,
        command,
      })
    }

    for (const action of plugin.capabilities?.messageActions ?? []) {
      if (!action?.id) continue
      const actionOverride = overrides[`action:${action.id}`]
      const placement: "message.actions" | "hidden" =
        actionOverride?.placement === "hidden" ? "hidden" : "message.actions"
      if (placement === "hidden") continue
      const displayMode =
        normalizeDisplayMode(actionOverride?.displayMode) ??
        normalizeDisplayMode(action.displayMode) ??
        defaultDisplayModeForPlacement("message.actions")
      const logoSrc = resolveSafePluginLogoSrc(action.logoDataUri || action.logo)
      messageActions.push({
        key: `${plugin.id}:${action.id}`,
        plugin,
        action,
        placement,
        displayMode,
        logoSrc,
      })
    }
  }

  return {
    drawerPanels,
    modalPanels,
    pagePanels,
    workspaceHeaderPanels,
    sidebarNavPanels,
    sidebarFooterPanels,
    composerToolbarPanels,
    statusBarPanels,
    allPanels,
    commands,
    messageActions,
  }
}

/**
 * 维护抽屉保活 LRU 列表（上限 maxAlive，默认 3）：
 * 命中已有条目移至队尾（最近使用）；超出上限时按 LRU 淘汰队首最早未聚焦条目。
 */
export function touchLruSlotKeys(
  currentKeys: readonly string[],
  targetKey: string,
  maxAlive = MAX_DRAWER_ALIVE_IFRAMES
): { nextKeys: string[]; evictedKeys: string[] } {
  const deduped = currentKeys.filter((k) => k !== targetKey)
  deduped.push(targetKey)
  if (deduped.length <= maxAlive) {
    return { nextKeys: deduped, evictedKeys: [] }
  }
  const overflow = deduped.length - maxAlive
  return {
    nextKeys: deduped.slice(overflow),
    evictedKeys: deduped.slice(0, overflow),
  }
}

export const TELEMETRY_POLL_ACTIVE_MS = 2_000
export const TELEMETRY_POLL_IDLE_MS = 8_000

const ALLOWED_BRIDGE_EVENTS = new Set<string>([
  "theme.changed",
  "activeContext.changed",
  "session.completed",
  "session.failed",
  "session.usage.updated",
  "workspace.fileChanged",
])

/** 解析插件实际生效的授予能力清单（优先 approvedCapabilities，其次 Gateway 下发的 capabilities.declaredCapabilities，再回退顶层 declaredCapabilities）。 */
export function resolvePluginGrantedCapabilities(
  plugin: Pick<PluginView, "approvedCapabilities" | "declaredCapabilities" | "capabilities">
): string[] {
  if (Array.isArray(plugin.approvedCapabilities)) {
    return [...plugin.approvedCapabilities]
  }
  if (Array.isArray(plugin.capabilities?.declaredCapabilities)) {
    return [...plugin.capabilities.declaredCapabilities]
  }
  if (Array.isArray(plugin.declaredCapabilities)) {
    return [...plugin.declaredCapabilities]
  }
  return []
}

/** 检查插件是否已授予指定能力（优先读取 approvedCapabilities，兼容内置/旧数据回退）。 */
export function hasPluginGrantedCapability(plugin: PluginView, cap: string): boolean {
  if (!isPluginRunnable(plugin)) return false
  return resolvePluginGrantedCapabilities(plugin).includes(cap)
}

/** 计算当前遥测轮询间隔：页面可见且存在活跃遥测面板时，运行中会话 2s、静默退避 8s；其余返回 null 暂停。 */
export function resolveTelemetryPollIntervalMs(input: {
  hasActiveTelemetryPanels: boolean
  isVisible: boolean
  hasRunningSession: boolean
}): number | null {
  if (!input.hasActiveTelemetryPanels || !input.isVisible) return null
  return input.hasRunningSession ? TELEMETRY_POLL_ACTIVE_MS : TELEMETRY_POLL_IDLE_MS
}

export interface PolledTelemetryEventItem {
  event:
    | "theme.changed"
    | "activeContext.changed"
    | "session.completed"
    | "session.failed"
    | "session.usage.updated"
    | "workspace.fileChanged"
  payload: unknown
}

/** 清洗 telemetry.pollEvents 返回的事件流，过滤非白名单事件并统一字段。 */
export function normalizePolledTelemetryEvents(raw: unknown): {
  events: PolledTelemetryEventItem[]
  nextCursor?: string
  hasRunningSessions?: boolean
} {
  if (!raw || typeof raw !== "object") {
    return { events: [] }
  }
  const rec = raw as Record<string, unknown>
  const nextCursor =
    typeof rec.nextCursor === "string" && rec.nextCursor
      ? rec.nextCursor
      : typeof rec.cursor === "string" && rec.cursor
        ? rec.cursor
        : undefined
  const hasRunningSessions =
    typeof rec.hasRunningSessions === "boolean" ? rec.hasRunningSessions : undefined
  const list = Array.isArray(rec.events) ? rec.events : []
  const events: PolledTelemetryEventItem[] = []
  for (const item of list) {
    if (!item || typeof item !== "object") continue
    const evRec = item as Record<string, unknown>
    const evName =
      typeof evRec.event === "string"
        ? evRec.event
        : typeof evRec.type === "string"
          ? evRec.type
          : ""
    if (!ALLOWED_BRIDGE_EVENTS.has(evName)) continue
    events.push({
      event: evName as PolledTelemetryEventItem["event"],
      payload: evRec.payload ?? null,
    })
  }
  return {
    events,
    ...(nextCursor ? { nextCursor } : {}),
    ...(hasRunningSessions !== undefined ? { hasRunningSessions } : {}),
  }
}
