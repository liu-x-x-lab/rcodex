import { GatewayApiError, requestBlob, requestJson, requestText } from "@/lib/gateway-api"
import {
  formatPluginCapabilityLabel,
  isHighRiskPluginCapability,
  isLanHttpGitUrl,
  isPrivateOrLanHostname,
  parseBridgeErrorObject,
  PLUGIN_CAPABILITY_LABELS,
  PLUGIN_ID_PATTERN,
  slugifyPluginId,
  validatePluginGitUrl,
  type BridgeErrorCode,
  type PluginCapabilityId,
} from "@/lib/plugins-helpers"

export {
  formatPluginCapabilityLabel,
  isHighRiskPluginCapability,
  isLanHttpGitUrl,
  isPrivateOrLanHostname,
  parseBridgeErrorObject,
  PLUGIN_CAPABILITY_LABELS,
  PLUGIN_ID_PATTERN,
  slugifyPluginId,
  validatePluginGitUrl,
  type BridgeErrorCode,
  type PluginCapabilityId,
}

export const USER_PLUGINS_CHANGED_EVENT = "rcodex:user-plugins-changed"

export function notifyUserPluginsChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(USER_PLUGINS_CHANGED_EVENT))
  }
}

export type PluginTrustTier = "builtin" | "verified" | "community" | "local"
export type PluginExecutionProfile = "data-only" | "sandboxed-ui" | "worker"

export type PluginHookEvent =
  | "session.completed"
  | "session.failed"
  | "approval.requested"
  | "automation.finished"

export const PLUGIN_EVENT_LABELS: Record<PluginHookEvent, string> = {
  "session.completed": "会话完成",
  "session.failed": "会话失败",
  "approval.requested": "审批请求",
  "automation.finished": "自动化完成",
}

export function formatPluginEventLabel(event: string): string {
  return (PLUGIN_EVENT_LABELS as Record<string, string>)[event] ?? event
}

export interface PluginSettingOptionObject {
  value: string
  label?: string
}

export interface PluginSettingField {
  key: string
  label: string
  type: "string" | "password" | "boolean" | "enum" | "number"
  description?: string
  placeholder?: string
  required?: boolean
  secret?: boolean
  default?: unknown
  options?: Array<string | PluginSettingOptionObject>
  min?: number
  max?: number
  step?: number
}

export interface PluginHookCapability {
  id?: string
  events?: string[]
  mode?: "webhook" | "script" | string
}

export interface PluginFileViewerCapability {
  id: string
  title: string
  extensions: string[]
  effectiveMode: "offline" | "self-hosted" | "public"
  effectiveOrigin?: string
  embedUrl?: string
  embedProtocol: "rcodex-v1" | "drawio-embed-json"
  contentFormat: "text" | "base64"
  maxFileSizeBytes: number
  editable?: boolean
  exports: Array<"png" | "svg">
  capabilities: {
    paperThemes: boolean
    multiPage: boolean
  }
  configError?: string
}

export type PluginPlacementId =
  | "workspace.header"
  | "sidebar.nav"
  | "sidebar.footer"
  | "composer.toolbar"
  | "message.actions"
  | "status.bar"

export type PluginPlacementWithHidden = PluginPlacementId | "hidden"
export type PluginOpenMode = "drawer" | "modal" | "page" | "popover"
export type PluginDisplayMode = "icon-only" | "icon-label"

export interface PluginUiOverride {
  placement?: PluginPlacementWithHidden
  displayMode?: PluginDisplayMode
  openMode?: PluginOpenMode
}

export interface PluginPanelDef {
  id: string
  title: string
  icon?: string
  logo?: string
  logoDataUri?: string
  location: "workspace-drawer" | "modal" | "page" | string
  placement?: PluginPlacementId | string
  allowedPlacements?: string[]
  openMode?: PluginOpenMode | string
  displayMode?: PluginDisplayMode | string
  entry?: string
  defaultWidth?: number
}

export interface PluginCommandDef {
  id: string
  title: string
  shortcut?: string
  when?: string
  handler?: string
  panelId?: string
}

export interface PluginMessageActionDef {
  id: string
  title: string
  icon?: string
  logo?: string
  logoDataUri?: string
  placement?: PluginPlacementId | string
  displayMode?: PluginDisplayMode | string
  appliesTo?: string[]
  handler?: string
  panelId?: string
}

export type PluginWidgetAnchor =
  | "bottom-right"
  | "bottom-left"
  | "top-right"
  | "top-left"

export type PluginWidgetSize = "sm" | "md" | "lg"

export interface PluginWidgetHitbox {
  widthRatio: number
  heightRatio: number
}

export interface PluginWidgetPetStateDef {
  asset: string
  bubbles?: string[]
  minDwellMs?: number
}

export interface PluginWidgetPetStateView extends PluginWidgetPetStateDef {
  assetUrl?: string
}

export interface PluginWidgetDef {
  id: string
  title: string
  kind: "pet"
  defaultAnchor?: PluginWidgetAnchor
  defaultSize?: PluginWidgetSize
  hitbox?: PluginWidgetHitbox
  defaultState: string
  states: Record<string, PluginWidgetPetStateView>
}

export interface PluginRecommendedSkill {
  id: string
  name: string
  repoUrl?: string
  reason?: string
}

export interface PluginCapabilities {
  skills?: string[]
  mcpServers?: string[]
  hooks?: PluginHookCapability[]
  fileViewers?: PluginFileViewerCapability[]
  panels?: PluginPanelDef[]
  commands?: PluginCommandDef[]
  messageActions?: PluginMessageActionDef[]
  declaredCapabilities?: string[]
}

export interface PluginContributes {
  widgets?: PluginWidgetDef[]
}

export interface PluginHookLogEntry {
  id?: string
  timestamp?: string
  ts?: string
  hookId?: string
  event: string
  status: "success" | "timeout" | "error" | "failed" | string
  durationMs?: number
  error?: string
  output?: string
}

export interface PluginView {
  marketplaceId?: string
  id: string
  name: string
  version?: string
  description?: string
  author?: string
  homepage?: string
  schemaVersion?: 1 | 2 | number
  trustTier?: PluginTrustTier
  profile?: PluginExecutionProfile
  dirPath?: string
  pluginDir?: string
  source: "local" | "git" | "builtin"
  repoUrl?: string
  ref?: string
  sourceCommitSha?: string
  enabled: boolean
  manifestError?: string | null
  needsPermissionConfirm: boolean
  declaredCapabilities?: string[]
  approvedCapabilities?: string[]
  addedCapabilities?: string[]
  networkEgressAllowlist?: string[]
  externalOrigins?: string[]
  missingRequiredSettings: string[]
  recommendedSkills?: PluginRecommendedSkill[]
  migratedCapabilities?: {
    skills?: boolean
    mcpServers?: boolean
    migratedAt?: string
  }
  availableUpdate?: {
    version: string
    changelog?: string
  }
  latestVersion?: string
  latestCommitSha?: string
  hasUpdate?: boolean
  updateKind?: "version" | "commit"
  lastUpdateCheckedAt?: string
  updateCheckError?: string
  previousVersion?: string
  canRollback?: boolean
  capabilities?: PluginCapabilities
  contributes?: PluginContributes
  settingsSchema?: PluginSettingField[]
  settings: Record<string, unknown>
  uiOverrides?: Record<string, PluginUiOverride>
  configuredSecrets: string[]
  circuitOpen: boolean
  consecutiveFailures?: number
  lastError?: string | null
  recentLogs?: PluginHookLogEntry[]
}

export interface PluginMarketplaceSource {
  id: string
  name: string
  url: string
  ref?: string
  builtin?: boolean
  verified?: boolean
  stale?: boolean
  lastError?: string
  cachedAt?: string
  pluginCount?: number
}

export interface PluginCatalogItem {
  id: string
  name: string
  version: string
  description: string
  category?: string
  tags?: string[]
  author?: string
  homepage?: string
  profile?: PluginExecutionProfile
  capabilities?: string[]
  networkEgressAllowlist?: string[]
  contributesSummary?: string[]
  repoUrl: string
  ref?: string
  marketId?: string
  marketName?: string
  trustTier?: PluginTrustTier
  verified?: boolean
  engines?: { gateway?: string }
  compatible?: boolean
  installedVersion?: string
  hasUpdate?: boolean
  recommendedSkills?: PluginRecommendedSkill[]
}

export interface PluginMarketplaceCatalogResponse {
  ok: boolean
  items: PluginCatalogItem[]
  total?: number
  staleMarkets?: Array<{ id: string; name: string; error?: string }>
}

export interface PluginAuditEntry {
  id?: string
  timestamp: string
  action: string
  actor?: string
  status?: "ok" | "denied" | "error" | string
  capability?: string
  detail?: string
}

export interface UserPluginsListResponse {
  ok: boolean
  pluginsDir: string
  maxPlugins: number
  plugins: PluginView[]
}

export interface InstallGitPluginRequest {
  repoUrl: string
  ref?: string
  marketplaceId?: string
  confirmPermissions?: boolean
}

export interface ScaffoldPluginRequest {
  id: string
  name: string
  description?: string
  capabilities: {
    skill?: boolean
    hook?: boolean
    mcp?: boolean
    fileViewer?: boolean
  }
}

export interface PluginMutationResponse {
  ok: boolean
  plugin?: PluginView
  pluginDir?: string
  plugins?: PluginView[]
  deletedFiles?: boolean
  changed?: boolean
}

export interface PluginUpdateCheckItem {
  pluginId: string
  status: "update_available" | "up_to_date" | "skipped" | "error"
  hasUpdate: boolean
  currentVersion: string
  currentCommitSha?: string
  latestVersion?: string
  latestCommitSha?: string
  updateKind?: "version" | "commit"
  checkedAt: string
  error?: string
}

export interface PluginBatchUpdateCheckResponse {
  ok: boolean
  checkedAt: string
  summary: {
    total: number
    checked: number
    updatable: number
    upToDate: number
    skipped: number
    failed: number
  }
  results: PluginUpdateCheckItem[]
  plugins: PluginView[]
}

export interface PluginSingleUpdateCheckResponse {
  ok: boolean
  plugin: PluginView
  result: PluginUpdateCheckItem
}

export function isSecretSettingField(field: PluginSettingField): boolean {
  return field.secret === true || field.type === "password"
}

export function normalizePluginSettingOptions(
  options?: Array<string | PluginSettingOptionObject>
): Array<{ value: string; label: string }> {
  if (!Array.isArray(options)) return []
  return options
    .map((item) => {
      if (typeof item === "string") {
        return { value: item, label: item }
      }
      if (item && typeof item.value === "string") {
        return { value: item.value, label: item.label || item.value }
      }
      return null
    })
    .filter((item): item is { value: string; label: string } => item !== null)
}

export function getPluginDirPath(plugin: PluginView, pluginsDir?: string): string {
  if (plugin.dirPath) return plugin.dirPath
  if (plugin.pluginDir) return plugin.pluginDir
  if (pluginsDir) return `${pluginsDir.replace(/\/+$/, "")}/${plugin.id}`
  return plugin.id
}

export function getPluginHookEvents(plugin: PluginView): string[] {
  const hooks = plugin.capabilities?.hooks ?? []
  const seen = new Set<string>()
  for (const h of hooks) {
    for (const ev of h.events ?? []) {
      if (ev) seen.add(ev)
    }
  }
  return Array.from(seen)
}

export class PluginRpcError extends Error {
  code: BridgeErrorCode
  retryAfterMs?: number

  constructor(code: BridgeErrorCode, message: string, retryAfterMs?: number) {
    super(message)
    this.name = "PluginRpcError"
    this.code = code
    this.retryAfterMs = retryAfterMs
  }
}

export function mapHttpErrorToBridgeCode(err: unknown): {
  code: BridgeErrorCode
  message: string
  retryAfterMs?: number
} {
  if (err instanceof PluginRpcError) {
    return { code: err.code, message: err.message, retryAfterMs: err.retryAfterMs }
  }
  if (err instanceof GatewayApiError) {
    const details = err.details
    const rawCode = (typeof err.code === "string" && err.code
      ? err.code
      : typeof details?.code === "string"
        ? details.code
        : undefined) as BridgeErrorCode | undefined
    const retryAfterMs =
      typeof details?.retryAfterMs === "number" ? details.retryAfterMs : undefined
    if (rawCode) {
      return { code: rawCode, message: err.message, retryAfterMs }
    }
    if (err.status === 403) return { code: "PERMISSION_DENIED", message: err.message }
    if (err.status === 429) return { code: "RATE_LIMITED", message: err.message, retryAfterMs }
    if (err.status === 404) return { code: "NOT_FOUND", message: err.message }
    if (err.status === 413) return { code: "PAYLOAD_TOO_LARGE", message: err.message }
    if (err.status === 408 || err.status === 504) return { code: "TIMEOUT", message: err.message }
    if (err.status === 400 || err.status === 422) return { code: "INVALID_PARAMS", message: err.message }
  }
  // 透传本地 ui.* 桥接抛出的结构化错误对象 { code, message, retryAfterMs? }
  const bridgeErr = parseBridgeErrorObject(err)
  if (bridgeErr) {
    return bridgeErr
  }
  const msg = err instanceof Error ? err.message : "Plugin RPC error"
  return { code: "INTERNAL_ERROR", message: msg }
}

export const pluginsApi = {
  list(): Promise<UserPluginsListResponse> {
    return requestJson<UserPluginsListResponse>("/user-plugins")
  },

  async rescan(): Promise<UserPluginsListResponse> {
    const resp = await requestJson<UserPluginsListResponse>("/user-plugins/rescan", {
      method: "POST",
    })
    notifyUserPluginsChanged()
    return resp
  },

  checkAllUpdates(): Promise<PluginBatchUpdateCheckResponse> {
    return requestJson<PluginBatchUpdateCheckResponse>("/user-plugins/check-updates", {
      method: "POST",
      timeoutMs: 45_000,
    })
  },

  checkPluginUpdate(id: string): Promise<PluginSingleUpdateCheckResponse> {
    return requestJson<PluginSingleUpdateCheckResponse>(
      `/user-plugins/${encodeURIComponent(id)}/check-update`,
      {
        method: "POST",
        timeoutMs: 25_000,
      }
    )
  },

  async installGit(body: InstallGitPluginRequest): Promise<PluginMutationResponse> {
    const resp = await requestJson<PluginMutationResponse>("/user-plugins/install-git", {
      method: "POST",
      body: JSON.stringify(body),
      timeoutMs: 35_000,
    })
    notifyUserPluginsChanged()
    return resp
  },

  async scaffold(body: ScaffoldPluginRequest): Promise<PluginMutationResponse> {
    const resp = await requestJson<PluginMutationResponse>("/user-plugins/scaffold", {
      method: "POST",
      body: JSON.stringify(body),
    })
    notifyUserPluginsChanged()
    return resp
  },

  async enable(id: string, confirmPermissions = false): Promise<PluginMutationResponse> {
    const resp = await requestJson<PluginMutationResponse>(
      `/user-plugins/${encodeURIComponent(id)}/enable`,
      {
        method: "POST",
        body: JSON.stringify(confirmPermissions ? { confirmPermissions: true } : {}),
      }
    )
    notifyUserPluginsChanged()
    return resp
  },

  async disable(id: string): Promise<PluginMutationResponse> {
    const resp = await requestJson<PluginMutationResponse>(
      `/user-plugins/${encodeURIComponent(id)}/disable`,
      {
        method: "POST",
      }
    )
    notifyUserPluginsChanged()
    return resp
  },

  async updatePlugin(id: string): Promise<PluginMutationResponse> {
    const resp = await requestJson<PluginMutationResponse>(
      `/user-plugins/${encodeURIComponent(id)}/update`,
      {
        method: "POST",
        timeoutMs: 35_000,
      }
    )
    notifyUserPluginsChanged()
    return resp
  },

  async rollbackPlugin(id: string): Promise<PluginMutationResponse> {
    const resp = await requestJson<PluginMutationResponse>(
      `/user-plugins/${encodeURIComponent(id)}/rollback`,
      {
        method: "POST",
      }
    )
    notifyUserPluginsChanged()
    return resp
  },

  getAuditLogs(id: string): Promise<{ ok: boolean; entries: PluginAuditEntry[] }> {
    return requestJson<{ ok: boolean; entries: PluginAuditEntry[] }>(
      `/user-plugins/${encodeURIComponent(id)}/audit`
    )
  },

  listMarketplaces(): Promise<{ ok: boolean; items: PluginMarketplaceSource[] }> {
    return requestJson<{ ok: boolean; items: PluginMarketplaceSource[] }>("/user-plugins/marketplaces")
  },

  async addMarketplace(body: {
    name?: string
    url: string
    ref?: string
  }): Promise<{ ok: boolean; item: PluginMarketplaceSource }> {
    return requestJson<{ ok: boolean; item: PluginMarketplaceSource }>("/user-plugins/marketplaces", {
      method: "POST",
      body: JSON.stringify(body),
      timeoutMs: 15_000,
    })
  },

  refreshMarketplace(marketId: string): Promise<{ ok: boolean; item?: PluginMarketplaceSource }> {
    return requestJson<{ ok: boolean; item?: PluginMarketplaceSource }>(
      `/user-plugins/marketplaces/${encodeURIComponent(marketId)}/refresh`,
      {
        method: "POST",
        timeoutMs: 15_000,
      }
    )
  },

  removeMarketplace(marketId: string): Promise<{ ok: boolean; id: string }> {
    return requestJson<{ ok: boolean; id: string }>(
      `/user-plugins/marketplaces/${encodeURIComponent(marketId)}`,
      {
        method: "DELETE",
      }
    )
  },

  getMarketplaceCatalog(params: {
    q?: string
    category?: string
    profile?: string
    marketId?: string
    page?: number
    pageSize?: number
  } = {}): Promise<PluginMarketplaceCatalogResponse> {
    const qs = new URLSearchParams()
    if (params.q) qs.set("q", params.q)
    if (params.category && params.category !== "all") qs.set("category", params.category)
    if (params.profile && params.profile !== "all") qs.set("profile", params.profile)
    if (params.marketId && params.marketId !== "all") qs.set("marketId", params.marketId)
    if (params.page) qs.set("page", String(params.page))
    if (params.pageSize) qs.set("pageSize", String(params.pageSize))
    const queryStr = qs.toString()
    return requestJson<PluginMarketplaceCatalogResponse>(
      `/user-plugins/marketplaces/catalog${queryStr ? `?${queryStr}` : ""}`
    )
  },

  async updateSettings(
    id: string,
    values: Record<string, unknown>,
    clearSecrets?: string[],
    confirmPermissions = false,
    uiOverrides?: Record<string, PluginUiOverride>
  ): Promise<PluginMutationResponse> {
    const body: Record<string, unknown> = { values }
    if (clearSecrets && clearSecrets.length > 0) {
      body.clearSecrets = clearSecrets
    }
    if (confirmPermissions) {
      body.confirmPermissions = true
    }
    if (uiOverrides !== undefined) {
      body.uiOverrides = uiOverrides
    }
    const resp = await requestJson<PluginMutationResponse>(
      `/user-plugins/${encodeURIComponent(id)}/settings`,
      {
        method: "PUT",
        body: JSON.stringify(body),
      }
    )
    notifyUserPluginsChanged()
    return resp
  },

  async resetHooks(id: string): Promise<PluginMutationResponse> {
    const resp = await requestJson<PluginMutationResponse>(
      `/user-plugins/${encodeURIComponent(id)}/hooks/reset`,
      {
        method: "POST",
      }
    )
    notifyUserPluginsChanged()
    return resp
  },

  async remove(id: string, deleteFiles: boolean): Promise<PluginMutationResponse> {
    const query = deleteFiles ? "?deleteFiles=true" : "?deleteFiles=false"
    const resp = await requestJson<PluginMutationResponse>(
      `/user-plugins/${encodeURIComponent(id)}${query}`,
      {
        method: "DELETE",
      }
    )
    notifyUserPluginsChanged()
    return resp
  },

  getViewerBundleHtml(pluginId: string, viewerId: string, signal?: AbortSignal): Promise<string> {
    return requestText(
      `/user-plugins/${encodeURIComponent(pluginId)}/file-viewers/${encodeURIComponent(viewerId)}/bundle`,
      signal
    )
  },

  getPanelBundleHtml(pluginId: string, panelId: string, signal?: AbortSignal): Promise<string> {
    return requestText(
      `/user-plugins/${encodeURIComponent(pluginId)}/panels/${encodeURIComponent(panelId)}/bundle`,
      signal
    )
  },

  getAssetBlob(pluginId: string, relativePath: string, signal?: AbortSignal): Promise<Blob> {
    const normalizedPath = relativePath.replace(/^\.\//, "").replace(/^\/+/, "")
    const encodedPath = normalizedPath
      .split("/")
      .filter(Boolean)
      .map((segment) => encodeURIComponent(segment))
      .join("/")
    return requestBlob(
      `/user-plugins/${encodeURIComponent(pluginId)}/assets/${encodedPath}`,
      "image/webp,image/png,image/gif,image/svg+xml",
      signal
    )
  },

  async rpc<T = unknown>(
    pluginId: string,
    method: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<T> {
    const resp = await requestJson<{ ok?: boolean; data?: T; error?: { code?: BridgeErrorCode; message?: string; retryAfterMs?: number } } | T>(
      `/user-plugins/${encodeURIComponent(pluginId)}/rpc`,
      {
        method: "POST",
        body: JSON.stringify({ method, params: params ?? {} }),
        signal,
        timeoutMs: 35_000,
      }
    )
    if (resp && typeof resp === "object" && "ok" in resp) {
      const wrapped = resp as {
        ok?: boolean
        data?: T
        error?: { code?: BridgeErrorCode; message?: string; retryAfterMs?: number }
      }
      if (wrapped.ok === false && wrapped.error) {
        throw new PluginRpcError(
          wrapped.error.code || "INTERNAL_ERROR",
          wrapped.error.message || "RPC failed",
          wrapped.error.retryAfterMs
        )
      }
      if ("data" in wrapped) {
        return wrapped.data as T
      }
    }
    return resp as T
  },
}
