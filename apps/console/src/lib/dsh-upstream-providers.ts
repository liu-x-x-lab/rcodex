import type {
  DshUpstreamApiProtocol,
  DshUpstreamProviderCreateInput,
  DshUpstreamProviderItem,
  DshUpstreamProviderUpdateInput,
  ProviderConfigItem,
} from "./platform-api.ts"

export const DSH_ROUTE_ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
export const DSH_ROUTE_ID_MAX_LENGTH = 64
export const DSH_MAX_MODELS = 256
export const DSH_MAX_URL_LENGTH = 2048
export const DSH_API_KEY_PATTERN = /^[\x21-\x7E]+$/
export const DSH_MAX_API_KEY_LENGTH = 16 * 1024

export const DSH_API_PROTOCOL_OPTIONS: Array<{
  value: DshUpstreamApiProtocol
  label: string
  badge: string
}> = [
  { value: "openai-completions", label: "OpenAI Completions", badge: "OpenAI" },
  { value: "openai-responses", label: "OpenAI Responses", badge: "Responses" },
  { value: "anthropic-messages", label: "Anthropic Messages", badge: "Anthropic" },
  { value: "google-generative-ai", label: "Google Generative AI", badge: "Google" },
]

export function formatDshApiBadge(api?: string): string {
  const normalized = api?.trim()
  if (!normalized) return ""
  const matched = DSH_API_PROTOCOL_OPTIONS.find((opt) => opt.value === normalized)
  return matched ? matched.badge : normalized
}

export function normalizeDshRouteIdSuggestion(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  if (!cleaned) return ""
  const prefixed = /^[a-z]/.test(cleaned) ? cleaned : `p-${cleaned}`
  return prefixed.slice(0, DSH_ROUTE_ID_MAX_LENGTH).replace(/-+$/g, "")
}

export function isValidDshRouteId(routeId: string): boolean {
  const trimmed = routeId.trim()
  return (
    trimmed.length > 0 &&
    trimmed.length <= DSH_ROUTE_ID_MAX_LENGTH &&
    DSH_ROUTE_ID_PATTERN.test(trimmed)
  )
}

export function parseDshModelsText(rawText: string): {
  models: string[]
  count: number
  overLimit: boolean
} {
  const seen = new Set<string>()
  const models: string[] = []
  for (const line of rawText.split(/[\r\n]+/)) {
    const trimmed = line.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    models.push(trimmed)
  }
  return {
    models,
    count: models.length,
    overLimit: models.length > DSH_MAX_MODELS,
  }
}

export function isValidHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.length > DSH_MAX_URL_LENGTH) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === "http:" || parsed.protocol === "https:"
  } catch {
    return false
  }
}

export interface DshProviderFormDraft {
  id: string
  displayName: string
  api: string
  baseUrl: string
  apiKey: string
  clearApiKey: boolean
  modelsText: string
}

export function buildDshCreatePayload(
  draft: DshProviderFormDraft,
  expectedRevision?: number
): { payload?: DshUpstreamProviderCreateInput; error?: string } {
  const id = draft.id.trim()
  if (!isValidDshRouteId(id)) {
    return { error: "路由 ID 须以小写字母开头，仅含小写字母、数字和连字符" }
  }
  const displayName = draft.displayName.trim()
  if (!displayName) {
    return { error: "请填写名称" }
  }
  const baseUrl = draft.baseUrl.trim()
  if (!isValidHttpUrl(baseUrl)) {
    return { error: "请填写有效的 http(s):// Base URL" }
  }
  const apiKey = draft.apiKey.trim()
  if (apiKey) {
    if (apiKey.length > DSH_MAX_API_KEY_LENGTH || !DSH_API_KEY_PATTERN.test(apiKey)) {
      return { error: "API Key 仅支持可见 ASCII 字符且不超过 16KB" }
    }
  }
  const parsedModels = parseDshModelsText(draft.modelsText)
  if (parsedModels.count === 0) {
    return { error: "请至少填写 1 个模型 ID" }
  }
  if (parsedModels.overLimit) {
    return { error: "最多支持 256 个模型" }
  }
  if (parsedModels.models.some((m) => m.length > DSH_MAX_MODELS)) {
    return { error: "单个模型 ID 不得超过 256 个字符" }
  }

  return {
    payload: {
      id,
      displayName,
      api: draft.api.trim() || "openai-completions",
      baseUrl,
      ...(apiKey ? { apiKey } : {}),
      models: parsedModels.models,
      ...(typeof expectedRevision === "number" ? { expectedRevision } : {}),
    },
  }
}

export function buildDshUpdatePayload(
  draft: DshProviderFormDraft,
  expectedRevision?: number
): { payload?: DshUpstreamProviderUpdateInput; error?: string } {
  const displayName = draft.displayName.trim()
  if (!displayName) {
    return { error: "请填写名称" }
  }
  const baseUrl = draft.baseUrl.trim()
  if (!isValidHttpUrl(baseUrl)) {
    return { error: "请填写有效的 http(s):// Base URL" }
  }
  const apiKey = draft.apiKey.trim()
  if (!draft.clearApiKey && apiKey) {
    if (apiKey.length > DSH_MAX_API_KEY_LENGTH || !DSH_API_KEY_PATTERN.test(apiKey)) {
      return { error: "API Key 仅支持可见 ASCII 字符且不超过 16KB" }
    }
  }
  const parsedModels = parseDshModelsText(draft.modelsText)
  if (parsedModels.count === 0) {
    return { error: "请至少填写 1 个模型 ID" }
  }
  if (parsedModels.overLimit) {
    return { error: "最多支持 256 个模型" }
  }
  if (parsedModels.models.some((m) => m.length > DSH_MAX_MODELS)) {
    return { error: "单个模型 ID 不得超过 256 个字符" }
  }

  return {
    payload: {
      displayName,
      api: draft.api.trim() || "openai-completions",
      baseUrl,
      models: parsedModels.models,
      ...(draft.clearApiKey
        ? { clearApiKey: true }
        : apiKey
          ? { apiKey }
          : {}),
      ...(typeof expectedRevision === "number" ? { expectedRevision } : {}),
    },
  }
}

const SYNCABLE_PROVIDER_TYPES = new Set(["openai-compatible", "codex", "pi-agent"])

/** 仅保留具备有效 Base URL 的非自身模型源供一键同步（排除 CLI/账号型及当前 DSH 自身）。 */
export function filterSyncableDshSources(
  allProviders: readonly ProviderConfigItem[],
  currentProviderId: string
): ProviderConfigItem[] {
  return allProviders.filter(
    (item) =>
      item.id !== currentProviderId &&
      item.type !== "deepseek-harness" &&
      SYNCABLE_PROVIDER_TYPES.has(item.type) &&
      Boolean(item.baseUrl?.trim())
  )
}

export function deriveDshRouteIdFromSource(source: Pick<ProviderConfigItem, "id" | "providerName" | "displayName">): string {
  return (
    normalizeDshRouteIdSuggestion(source.providerName || "") ||
    normalizeDshRouteIdSuggestion(source.displayName || "") ||
    normalizeDshRouteIdSuggestion(source.id) ||
    "custom-provider"
  )
}

export function hasDshSyncTargetConflict(
  source: ProviderConfigItem | null | undefined,
  existingProviders: readonly DshUpstreamProviderItem[]
): boolean {
  if (!source) return false
  const derivedId = deriveDshRouteIdFromSource(source)
  const sourceName = source.displayName.trim().toLowerCase()
  return existingProviders.some(
    (item) =>
      item.id === derivedId ||
      (sourceName.length > 0 && item.displayName.trim().toLowerCase() === sourceName)
  )
}

export type DshPanelErrorKind = "auth" | "readonly" | "unreachable" | "conflict" | "other"

export function classifyDshPanelError(err: unknown): {
  kind: DshPanelErrorKind
  message: string
  code: string
  status: number
} {
  const status =
    err && typeof err === "object" && typeof (err as { status?: unknown }).status === "number"
      ? (err as { status: number }).status
      : 0
  const code =
    err && typeof err === "object" && typeof (err as { code?: unknown }).code === "string"
      ? (err as { code: string }).code
      : ""

  if (code === "dsh_settings_readonly") {
    return { kind: "readonly", message: "当前 DSH 配置为只读，无法修改上游提供商", code, status }
  }
  if (status === 401 || status === 403 || code === "dsh_auth_failed") {
    return { kind: "auth", message: "DSH 鉴权失败，请检查上方 Auth Token", code, status }
  }
  if (status === 409 && code === "dsh_provider_exists") {
    return {
      kind: "conflict",
      message: "DSH 中已存在同名提供商，确认后将覆盖原配置",
      code,
      status,
    }
  }
  if (status === 409 && code === "dsh_settings_conflict") {
    return {
      kind: "conflict",
      message: "DSH 配置已变化，请刷新后重试",
      code,
      status,
    }
  }
  if (
    status === 502 ||
    status === 504 ||
    code === "dsh_unreachable" ||
    code === "dsh_timeout" ||
    status === 0
  ) {
    return {
      kind: "unreachable",
      message: "无法连接 DSH，请检查地址与服务状态",
      code,
      status,
    }
  }
  const rawMessage = err instanceof Error ? err.message : ""
  return {
    kind: "other",
    message: rawMessage || "操作失败，请稍后重试",
    code,
    status,
  }
}

export function resolveDshPanelVisibility(input: {
  savedBaseUrl?: string
  draftBaseUrl: string
}): "hidden" | "unsaved-address" | "ready" {
  if (input.savedBaseUrl?.trim()) return "ready"
  if (input.draftBaseUrl.trim()) return "unsaved-address"
  return "hidden"
}
