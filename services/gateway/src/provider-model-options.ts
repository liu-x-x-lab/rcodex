import type { StoredProviderConfig } from "./provider-config.js";
import type { RuntimeModelOption } from "./runtime-models.js";
import { resolveExplicitModelCapability, resolveModelReasoning, resolveModelServiceTiers } from "./model-reasoning-policy.js";
import type { ModelReasoningCapabilities } from "./model-reasoning-capabilities.js";

function explicitToReasoning(entry: { efforts: string[]; defaultEffort?: string }): ModelReasoningCapabilities {
  return {
    status: entry.efforts.length ? "supported" : "unsupported",
    source: "model-policy",
    efforts: entry.efforts.map((id) => ({ id, label: id })),
    ...(entry.defaultEffort !== undefined ? { defaultEffort: entry.defaultEffort } : {}),
  };
}

export function applyModelReasoning(
  provider: Pick<StoredProviderConfig, "type" | "baseUrl"> & { id?: string; thinkingLevel?: string },
  models: RuntimeModelOption[],
): RuntimeModelOption[] {
  return models.slice(0, 256).map((model) => {
    const explicit = resolveExplicitModelCapability(provider, model.id);
    let reasoning: ModelReasoningCapabilities;
    if (provider.type === "pi-agent") {
      if (explicit) {
        reasoning = explicitToReasoning(explicit.entry);
      } else {
        // 未在模型能力中心显式覆盖时，沿用注册后的 PI SDK 原生能力。
        reasoning = model.reasoning?.source === "pi-sdk" ? structuredClone(model.reasoning)
          : { status: "unknown", source: "pi-sdk", efforts: [] };
        const defaultEffort = provider.thinkingLevel || "medium";
        // Provider 默认不改变模型能力；无映射的 max/xhigh 必须由运行时拒绝。
        if (reasoning.efforts.some(effort => effort.id === defaultEffort)) reasoning.defaultEffort = defaultEffort;
        else delete reasoning.defaultEffort;
      }
    } else if (provider.type === "antigravity") {
      reasoning = explicit
        ? explicitToReasoning(explicit.entry)
        : model.reasoning?.source === "antigravity-acp" ? structuredClone(model.reasoning)
          : { status: "unknown", source: "antigravity-acp", efforts: [] };
    } else if (provider.type === "deveco-code") {
      reasoning = explicit
        ? explicitToReasoning(explicit.entry)
        : model.reasoning?.source === "deveco-code-acp" ? structuredClone(model.reasoning)
          : { status: "unknown", source: "deveco-code-acp", efforts: [] };
    } else if (provider.type === "deepseek-harness" && provider.baseUrl?.trim()) {
      // 远程 DSH 在模型能力中心显式覆盖时优先使用用户规则；否则沿用原生发现能力。
      reasoning = explicit
        ? explicitToReasoning(explicit.entry)
        : model.reasoning?.source === "harness" ? structuredClone(model.reasoning)
          : { status: "unknown", source: "harness", efforts: [] };
    } else if (provider.type === "codex") {
      // 官方 Codex 优先使用模型能力中心显式覆盖；未知新发模型透传 CLI 原生推理能力，未披露时回退默认档位。
      reasoning = explicit
        ? explicitToReasoning(explicit.entry)
        : model.reasoning?.source === "codex" && model.reasoning.status !== "unknown"
          ? structuredClone(model.reasoning)
          : resolveModelReasoning(provider, model.id);
    } else {
      reasoning = resolveModelReasoning(provider, model.id);
    }

    const base = structuredClone(model);
    if (explicit) {
      const { contextWindow, maxTokens, input, cost } = explicit.entry;
      if (contextWindow !== undefined) base.contextWindow = contextWindow;
      if (maxTokens !== undefined) base.maxTokens = maxTokens;
      if (input !== undefined) base.input = [...input];
      if (cost !== undefined) base.cost = structuredClone(cost);
    }
    const supportedServiceTiers = !explicit
      && provider.type === "codex"
      && model.source === "codex"
      && Array.isArray(model.supportedServiceTiers)
      ? model.supportedServiceTiers.filter((tier): tier is "fast" => tier === "fast")
      : resolveModelServiceTiers(provider, model.id);
    return {
      ...base,
      reasoning,
      supportedReasoningEfforts: reasoning.efforts.map((effort) => effort.id),
      supportedServiceTiers,
    };
  });
}

/** 全部 Provider 统一支持模型能力中心的显式覆盖（实例覆盖 > 协议通用规则 > 原生能力）。 */
export function resolveProviderModelOptions(
  provider: StoredProviderConfig,
  rawModels: RuntimeModelOption[],
): RuntimeModelOption[] {
  const isClaude = provider.type === "claude-code";
  const isSelectable = (id: string) => !isClaude || id.trim().toLowerCase() !== "default";
  const configuredIds = [...provider.models,
    ...("defaultModel" in provider && provider.defaultModel.trim() ? [provider.defaultModel.trim()] : [])]
    .filter(isSelectable).slice(0, 256);
  // 自定义 Claude 端点及用户主动维护常用模型列表的 AGY，均按配置白名单收敛可用模型；
  // 老用户 AGY `models` 为空时保留全部 ACP 发现模型以确保向后兼容。
  const isStrictAntigravitySubset = provider.type === "antigravity" && provider.models.length > 0;
  const modelAllowlist =
    (provider.type === "claude-code" && Boolean(provider.baseUrl?.trim())) || isStrictAntigravitySubset
      ? new Set(configuredIds) : undefined;
  const models = new Map<string, RuntimeModelOption>();
  if (isStrictAntigravitySubset) {
    const discoveredById = new Map<string, RuntimeModelOption>();
    for (const model of rawModels.slice(0, 256)) {
      if (!isSelectable(model.id)) continue;
      discoveredById.set(model.id, model);
    }
    for (const id of configuredIds) {
      if (models.size >= 256) break;
      models.set(id, discoveredById.get(id) ?? { id, label: id, source: "config" });
    }
    return applyModelReasoning(provider, [...models.values()]);
  }
  for (const model of rawModels.slice(0, 256)) {
    if (!isSelectable(model.id)) continue;
    if (!modelAllowlist || modelAllowlist.has(model.id)) {
      // 配置与缓存也经过同一展示边界，避免旧 SDK 标签或手工 default 再次混入目录。
      models.set(model.id, isClaude ? { ...model, label: model.id } : model);
    }
  }
  for (const id of configuredIds) {
    if (models.size >= 256) break;
    if (!models.has(id)) models.set(id, { id, label: id, source: "config" });
  }
  return applyModelReasoning(provider, [...models.values()]);
}
