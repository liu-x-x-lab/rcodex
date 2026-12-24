import type { ProviderConfigInput, StoredProviderConfig } from "./provider-config.js";

export function allowsEmptyDefaultModel(
  provider: Pick<StoredProviderConfig, "type">,
): boolean {
  return provider.type === "antigravity" || provider.type === "deveco-code";
}

/** 默认值只在配置初始化/编辑时确定；会话启动不能再次按名单顺序猜测。 */
export function normalizeProviderDefaultModel(
  value: unknown,
  fallback = "",
  initialModels: readonly string[] = [],
  options: { allowEmptyDefault?: boolean } = {},
): string {
  if (value !== undefined && typeof value !== "string") {
    throw new Error("invalid_provider_default_model");
  }
  const selected = options.allowEmptyDefault
    // 允许显式留空 "" 表示跟随 CLI 默认，严禁强行回填 models[0]。
    ? (typeof value === "string" ? value.trim() : fallback.trim())
    : (typeof value === "string" ? value.trim() : "")
      || fallback.trim()
      || initialModels[0]?.trim()
      || "";
  if (selected.length > 256 || /[\u0000-\u001f\u007f]/.test(selected)) {
    throw new Error("invalid_provider_default_model");
  }
  return selected;
}

export function withProviderDefaultModel<T extends StoredProviderConfig>(
  provider: T,
  input: ProviderConfigInput,
  existing?: StoredProviderConfig,
): T {
  return {
    ...provider,
    defaultModel: normalizeProviderDefaultModel(
      input.defaultModel,
      existing?.defaultModel,
      provider.models,
      { allowEmptyDefault: allowsEmptyDefaultModel(provider) },
    ),
  };
}

export function assertProviderDefaultModelRemoval(
  existing: StoredProviderConfig,
  updated: StoredProviderConfig,
  input: ProviderConfigInput,
): void {
  // SDK 别名等既有默认可能原本不在名单中；仅拦截编辑操作删除已列出的默认项。
  // 远端刷新暂时缺项或同时清空默认（设为跟随运行时默认）时，不强行阻断保存。
  if (input.models !== undefined && existing.defaultModel
    && existing.models.includes(existing.defaultModel)
    && updated.defaultModel
    && !updated.models.includes(updated.defaultModel)) {
    throw new Error("provider_default_model_removed");
  }
}
