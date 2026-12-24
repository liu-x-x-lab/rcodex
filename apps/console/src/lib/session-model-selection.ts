export interface SessionModelCatalogItem {
  id: string
  label?: string
  supportedReasoningEfforts?: string[]
  supportedServiceTiers?: string[]
  reasoning?: {
    status?: string
    defaultEffort?: string
    efforts?: Array<{ id: string; label?: string }>
  }
}

export interface SessionModelCatalogProvider {
  provider: string
  providerConfigId?: string
  providerType?: string
  label: string
  enabled: boolean
  defaultModel?: string
  models?: SessionModelCatalogItem[]
  capabilities?: {
    sessionTypes?: string[]
    runtimeConfig?: {
      model?: boolean
      reasoningEffort?: boolean
      serviceTier?: boolean
      permissionModes?: string[]
    }
  }
}

export interface SessionModelPickerValue {
  provider: string
  providerConfigId?: string
  model: string
  reasoningEffort?: string
  serviceTier?: string
}

export type SessionDraftType = "development" | "assistant"

/**
 * 依据网关下发的 capabilities.sessionTypes 判断模型源是否支持目标会话类型；
 * 仅当服务端未下发 sessionTypes 时按历史版本（仅 Codex / OpenAI-Compatible 支持日常助手）兜底。
 */
export function isProviderSupportedForSessionType(
  provider: Pick<SessionModelCatalogProvider, "provider" | "providerType" | "capabilities">,
  sessionType?: SessionDraftType
): boolean {
  if (!sessionType) return true
  const declared = provider.capabilities?.sessionTypes
  if (Array.isArray(declared)) {
    return declared.includes(sessionType)
  }
  if (sessionType === "assistant") {
    const kind = (provider.providerType || provider.provider || "").trim().toLowerCase()
    return kind === "codex" || kind === "openai-compatible"
  }
  return true
}

export function filterProvidersForSessionType<
  T extends Pick<SessionModelCatalogProvider, "enabled" | "provider" | "providerType" | "capabilities">,
>(catalog: readonly T[], sessionType?: SessionDraftType): T[] {
  return catalog.filter(
    (provider) => provider.enabled && isProviderSupportedForSessionType(provider, sessionType)
  )
}

/**
 * 切换会话类型或首次加载目录时校准当前选中模型源；
 * 若当前模型源已支持目标类型则原样返回，否则自动回落至首个支持的可用模型源与默认模型。
 */
export function pickFallbackModelSelectionForSessionType(
  catalog: readonly SessionModelCatalogProvider[],
  current: SessionModelPickerValue,
  sessionType: SessionDraftType
): SessionModelPickerValue {
  const supported = filterProvidersForSessionType(catalog, sessionType)
  const matched = supported.find(
    (p) =>
      (current.providerConfigId && p.providerConfigId === current.providerConfigId) ||
      (!current.providerConfigId && current.provider && p.provider === current.provider)
  )
  if (matched) {
    return current
  }
  const fallback = supported[0]
  if (!fallback) {
    if (
      !current.provider &&
      !current.providerConfigId &&
      !current.model &&
      !current.reasoningEffort &&
      !current.serviceTier
    ) {
      return current
    }
    return {
      provider: "",
      providerConfigId: undefined,
      model: "",
      reasoningEffort: "",
      serviceTier: "",
    }
  }
  return {
    provider: fallback.provider,
    providerConfigId: fallback.providerConfigId,
    model: fallback.defaultModel || fallback.models?.[0]?.id || "",
    reasoningEffort: "",
    serviceTier: "",
  }
}
