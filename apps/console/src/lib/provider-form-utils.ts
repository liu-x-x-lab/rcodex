import type { PiModelDefinition, ProviderConfigItem, UsageAnalytics } from "@/lib/platform-api"

export type ProviderDetailTab = "connection" | "models" | "extensions" | "advanced"

export interface ProviderFormDraft {
  displayName: string
  providerName: string
  baseUrl: string
  apiKey: string
  clearApiKey: boolean
  authToken: string
  clearAuthToken: boolean
  models: string[]
  defaultModel: string
  modelsSource: "manual" | "remote"
  // Claude Code / DeepSeek Harness
  command: string
  homePath: string
  permissionMode: string
  pluginsText: string
  // PI Agent
  modelProvider: string
  modelApi: string
  modelCompat: Record<string, unknown>
  modelDefinitions: PiModelDefinition[]
  thinkingLevel: string
  trustMode: string
  sessionDir: string
  approvedToolsText: string
}

export interface SummaryCatalogModel {
  id?: string
  label?: string
  source?: string
  sessionCount?: number
  tokenTotal?: number
}

export interface SummaryCatalogProvider {
  provider?: string
  providerConfigId?: string
  providerType?: string
  usedCount?: number
  configuredCount?: number
  models?: SummaryCatalogModel[]
}

export function providerTypeLabel(type: string): string {
  switch (type) {
    case "codex":
      return "Codex 官方"
    case "openai-compatible":
      return "OpenAI 兼容 API"
    case "claude-code":
      return "Claude Code"
    case "pi-agent":
      return "PI Agent"
    case "deepseek-harness":
      return "DeepSeek Harness"
    case "antigravity":
      return "Antigravity CLI"
    case "deveco-code":
      return "DevEco Code"
    default:
      return type || "Provider"
  }
}

export function providerRequiresApiKey(provider: ProviderConfigItem): boolean {
  return (
    provider.type !== "deepseek-harness" &&
    provider.type !== "codex" &&
    provider.type !== "antigravity" &&
    provider.type !== "deveco-code" &&
    provider.requiresApiKey !== false
  )
}

export function usesCliDefaults(type: string): boolean {
  return type === "antigravity" || type === "deveco-code"
}

export function supportsProviderModels(type: string): boolean {
  return type !== "deveco-code"
}

export function allowEmptyDefaultModel(type: string): boolean {
  return type === "antigravity"
}

export function createDraftFromProvider(p: ProviderConfigItem): ProviderFormDraft {
  return {
    displayName: p.displayName || "",
    providerName: p.providerName || "",
    baseUrl: p.baseUrl || "",
    apiKey: "",
    clearApiKey: false,
    authToken: "",
    clearAuthToken: false,
    models: Array.isArray(p.models) ? [...p.models] : [],
    defaultModel: p.defaultModel || (allowEmptyDefaultModel(p.type) ? "" : p.models?.[0] || ""),
    modelsSource: p.modelsSource === "remote" ? "remote" : "manual",
    command: p.command || (p.type === "deepseek-harness" ? "dsh" : "claude"),
    homePath: p.homePath || "",
    permissionMode: p.permissionMode || "default",
    pluginsText: Array.isArray(p.plugins) ? p.plugins.join("\n") : "",
    modelProvider: p.modelProvider || "anthropic",
    modelApi: p.modelApi || "auto",
    modelCompat: p.modelCompat ? structuredClone(p.modelCompat) : {},
    modelDefinitions: Array.isArray(p.modelDefinitions)
      ? structuredClone(p.modelDefinitions)
      : [],
    thinkingLevel: p.thinkingLevel || "medium",
    trustMode: p.trustMode || "ask",
    sessionDir: p.sessionDir || "",
    approvedToolsText: Array.isArray(p.approvedTools) ? p.approvedTools.join("\n") : "",
  }
}

export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n|,/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** 拆解 DeepSeek Harness 启动链接中的唯一 token 查询参数，便于直接粘贴 */
export function parseHarnessLaunchUrl(rawUrl: string): { baseUrl: string; token?: string } | null {
  try {
    const url = new URL(rawUrl.trim())
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.searchParams.getAll("token").length !== 1
    ) {
      return null
    }
    const token = url.searchParams.get("token")?.trim()
    if (!token) return null
    url.searchParams.delete("token")
    return { baseUrl: url.toString().replace(/\/+$/, ""), token }
  } catch {
    return null
  }
}

export function buildSavePayload(
  provider: ProviderConfigItem,
  draft: ProviderFormDraft
): Record<string, unknown> {
  if (!supportsProviderModels(provider.type)) {
    return {
      type: provider.type,
      displayName: draft.displayName.trim() || provider.displayName,
      enabled: provider.enabled,
    }
  }

  if (provider.type === "antigravity") {
    return {
      type: provider.type,
      displayName: draft.displayName.trim() || provider.displayName,
      enabled: provider.enabled,
      models: draft.models,
      defaultModel: draft.defaultModel.trim(),
      modelsSource: draft.modelsSource === "remote" ? "remote" : "manual",
    }
  }

  const payload: Record<string, unknown> = {
    type: provider.type,
    displayName: draft.displayName.trim() || provider.displayName,
    models: draft.models,
    defaultModel: draft.defaultModel || "",
    modelsSource: "manual",
  }

  if (provider.type !== "codex") {
    payload.baseUrl = draft.baseUrl.trim()
  }

  if (providerRequiresApiKey(provider)) {
    payload.clearApiKey = draft.clearApiKey
    const key = draft.apiKey.trim()
    if (key && !draft.clearApiKey) payload.apiKey = key
  }

  if (provider.type === "codex") {
    payload.enabled = provider.enabled
  } else if (provider.type === "openai-compatible") {
    payload.enabled = provider.enabled
    payload.providerName = draft.providerName.trim()
  } else if (provider.type === "claude-code") {
    payload.command = draft.command.trim() || "claude"
    payload.homePath = draft.homePath.trim()
    payload.permissionMode = draft.permissionMode || "default"
  } else if (provider.type === "deepseek-harness") {
    payload.clearAuthToken = draft.clearAuthToken
    const tok = draft.authToken.trim()
    if (tok && !draft.clearAuthToken) payload.authToken = tok
    payload.command = draft.command.trim() || "dsh"
    payload.homePath = draft.homePath.trim()
    payload.plugins = splitLines(draft.pluginsText)
  } else if (provider.type === "pi-agent") {
    const validIds = new Set([...draft.models, draft.defaultModel].filter(Boolean))
    payload.modelProvider = draft.modelProvider.trim()
    payload.modelApi = draft.modelApi || "auto"
    payload.modelCompat = draft.modelCompat
    payload.thinkingLevel = draft.thinkingLevel || "medium"
    payload.trustMode = draft.trustMode || "ask"
    payload.sessionDir = draft.sessionDir.trim()
    payload.approvedTools = splitLines(draft.approvedToolsText)
    payload.modelDefinitions = draft.modelDefinitions.filter(
      (d) => validIds.has(d.id) && Object.keys(d).length > 1
    )
  }

  return payload
}

export function countDirtyChanges(provider: ProviderConfigItem, draft: ProviderFormDraft): number {
  const baseline = createDraftFromProvider(provider)
  let count = 0
  if (draft.displayName.trim() !== baseline.displayName.trim()) count += 1
  if (
    provider.type === "openai-compatible" &&
    draft.providerName.trim() !== baseline.providerName.trim()
  ) {
    count += 1
  }
  if (!usesCliDefaults(provider.type) && provider.type !== "codex") {
    if (draft.baseUrl.trim() !== baseline.baseUrl.trim()) count += 1
  }
  if (providerRequiresApiKey(provider) && (Boolean(draft.apiKey.trim()) || draft.clearApiKey)) {
    count += 1
  }
  if (
    provider.type === "deepseek-harness" &&
    (Boolean(draft.authToken.trim()) || draft.clearAuthToken)
  ) {
    count += 1
  }
  if (supportsProviderModels(provider.type)) {
    if (
      draft.defaultModel !== baseline.defaultModel ||
      JSON.stringify(draft.models) !== JSON.stringify(baseline.models)
    ) {
      count += 1
    }
  }
  if (provider.type === "claude-code") {
    if (draft.command.trim() !== baseline.command.trim()) count += 1
    if (draft.homePath.trim() !== baseline.homePath.trim()) count += 1
    if (draft.permissionMode !== baseline.permissionMode) count += 1
  } else if (provider.type === "deepseek-harness") {
    if (draft.command.trim() !== baseline.command.trim()) count += 1
    if (draft.homePath.trim() !== baseline.homePath.trim()) count += 1
    if (draft.pluginsText !== baseline.pluginsText) count += 1
  } else if (provider.type === "pi-agent") {
    if (draft.modelProvider.trim() !== baseline.modelProvider.trim()) count += 1
    if (draft.modelApi !== baseline.modelApi) count += 1
    if (draft.thinkingLevel !== baseline.thinkingLevel) count += 1
    if (draft.trustMode !== baseline.trustMode) count += 1
    if (draft.sessionDir.trim() !== baseline.sessionDir.trim()) count += 1
    if (draft.approvedToolsText !== baseline.approvedToolsText) count += 1
    if (JSON.stringify(draft.modelCompat) !== JSON.stringify(baseline.modelCompat)) count += 1
    if (JSON.stringify(draft.modelDefinitions) !== JSON.stringify(baseline.modelDefinitions)) {
      count += 1
    }
  }
  return count
}

export function formatTokens(n?: number): string {
  if (!n || n <= 0) return "0"
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

export interface ProviderScopedUsage {
  rawTokens: number
  effectiveTokens: number
  sessionCount: number
  sharePercent: number
}

/** 从用量聚合中按当前模型源 ID 精确提取专属统计，未命中时归零，避免把全站总额误展示给单个模型源。 */
export function resolveProviderScopedUsage(
  provider: Pick<ProviderConfigItem, "id">,
  usage: UsageAnalytics | null | undefined
): ProviderScopedUsage | null {
  if (!usage) return null
  const exactRow = usage.providerBreakdown?.find((row) => row.id === provider.id)
  if (exactRow) {
    return {
      rawTokens: exactRow.rawTokens || 0,
      effectiveTokens: exactRow.effectiveTokens || 0,
      sessionCount: exactRow.sessionCount || 0,
      sharePercent: exactRow.sharePercent || 0,
    }
  }
  const exactRank = usage.rankings?.providers?.find((row) => row.id === provider.id)
  if (exactRank) {
    return {
      rawTokens: exactRank.rawTokens || 0,
      effectiveTokens: exactRank.effectiveTokens || 0,
      sessionCount: exactRank.count || 0,
      sharePercent: 0,
    }
  }
  return { rawTokens: 0, effectiveTokens: 0, sessionCount: 0, sharePercent: 0 }
}

/** 仅按 providerConfigId 或无配置 ID 的旧版同名条目精确匹配目录用量，防止跨同协议中转站串台。 */
export function resolveProviderCatalogEntry(
  provider: Pick<ProviderConfigItem, "id" | "providerName"> | null,
  summaryCatalogs: SummaryCatalogProvider[]
): SummaryCatalogProvider | null {
  if (!provider) return null
  const exact = summaryCatalogs.find((c) => c.providerConfigId === provider.id)
  if (exact) return exact
  const legacyMatches = summaryCatalogs.filter(
    (c) => !c.providerConfigId && Boolean(provider.providerName) && c.provider === provider.providerName
  )
  return legacyMatches.length === 1 ? legacyMatches[0]! : null
}
