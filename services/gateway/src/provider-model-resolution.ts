import type { StoredProviderConfig } from "./provider-config.js";

export const SESSION_MODEL_REQUIRED_ERROR = "session_model_required";

export type ProviderModelResolutionSource =
  | "explicit"
  | "provider-default"
  | "catalog-first"
  | "runtime-default"
  | "unconfigured";

export type ProviderDefaultModelSource = Exclude<
  ProviderModelResolutionSource,
  "explicit"
>;

export interface ResolvedProviderModel {
  model?: string;
  source: ProviderModelResolutionSource;
}

export interface ProviderDefaultModelDescription {
  defaultModel?: string;
  defaultModelSource: ProviderDefaultModelSource;
}

function configuredDefaultModel(
  provider: StoredProviderConfig,
): string | undefined {
  if (!("defaultModel" in provider)) {
    return undefined;
  }
  return provider.defaultModel.trim() || undefined;
}

/**
 * 描述 Provider 在用户未显式选模型时的默认语义。该函数用于目录展示，
 * 即使 Provider 尚未配置模型也不会抛错，避免拖垮整个模型目录。
 */
export function describeProviderDefaultModel(
  provider: StoredProviderConfig,
): ProviderDefaultModelDescription {
  if (provider.type === "deveco-code") return { defaultModelSource: "runtime-default" };
  const defaultModel = configuredDefaultModel(provider);
  if (defaultModel) {
    return {
      defaultModel,
      defaultModelSource: "provider-default",
    };
  }
  if (provider.type === "antigravity") {
    return { defaultModel: undefined, defaultModelSource: "runtime-default" };
  }

  return {
    defaultModel: undefined,
    defaultModelSource: "unconfigured",
  };
}

/**
 * 在会话创建边界统一解析实际模型。DevEco Code 委托 CLI；Antigravity 优先
 * 采用显式或 Provider 默认模型，留空时委托 CLI 运行时默认；其他 Provider
 * 必须得到具体模型，且不在此按名单顺序重选。
 */
export function resolveProviderModelForStart(
  provider: StoredProviderConfig,
  requestedModel: string | undefined,
): ResolvedProviderModel {
  const explicitModel = requestedModel?.trim();
  if (provider.type === "deveco-code") {
    if (explicitModel) return { model: explicitModel, source: "explicit" };
    return { source: "runtime-default" };
  }
  if (explicitModel) {
    return { model: explicitModel, source: "explicit" };
  }

  const description = describeProviderDefaultModel(provider);
  if (description.defaultModel) {
    return {
      model: description.defaultModel,
      source: description.defaultModelSource,
    };
  }
  if (provider.type === "antigravity") {
    return { source: "runtime-default" };
  }

  throw new Error(SESSION_MODEL_REQUIRED_ERROR);
}
