export interface TaskBotModelConfigLike {
  provider?: string | null
  providerConfigId?: string | null
  model?: string | null
  reasoningEffort?: string | null
}

export interface NormalizedTaskBotModelConfig {
  provider: string
  providerConfigId: string
  model: string
  reasoningEffort: string
}

/** 只比较会影响模型路由的四元组，忽略选择器附带的展示字段。 */
export function normalizeTaskBotModelConfig(
  value: TaskBotModelConfigLike
): NormalizedTaskBotModelConfig {
  return {
    provider: value.provider?.trim() || "",
    providerConfigId: value.providerConfigId?.trim() || "",
    model: value.model?.trim() || "",
    reasoningEffort: value.reasoningEffort?.trim() || "",
  }
}

export function taskBotModelConfigEqual(
  left: TaskBotModelConfigLike,
  right: TaskBotModelConfigLike
): boolean {
  const a = normalizeTaskBotModelConfig(left)
  const b = normalizeTaskBotModelConfig(right)
  return a.provider === b.provider
    && a.providerConfigId === b.providerConfigId
    && a.model === b.model
    && a.reasoningEffort === b.reasoningEffort
}
