import {
  isSessionReasoningEffort,
  type SessionReasoningEffort,
  type SessionServiceTier,
} from "./session.js";
import {
  isGpt56ModelSlug,
  selectCodexModelMetadataProfile,
} from "./codex-model-metadata-profile.js";
import { adaptCodexModelInstructions } from "./codex-model-instructions-adapter.js";
import { resolveExplicitModelCapability, resolveModelReasoning, resolveModelServiceTiers } from "./model-reasoning-policy.js";

export interface CodexModelCatalog {
  models: Array<Record<string, unknown> & { slug: string }>;
}

export interface BuildCodexModelCatalogOptions {
  useResponsesLite?: boolean;
  /** 仅启用标准客户端 function 工具：关闭 custom（freeform apply_patch）与服务端 tool_search。 */
  functionToolsOnly?: boolean;
  providerConfigId?: string;
}

interface CodexModelServiceTier {
  id: string;
  name: string;
  description: string;
}

export function hasGpt56Models(models: string[]): boolean {
  return models.some((model) => isGpt56ModelSlug(model));
}

export function buildCodexModelCatalog(
  bundledCatalog: unknown,
  configuredModels: string[],
  options: BuildCodexModelCatalogOptions = {},
): CodexModelCatalog {
  const bundledModels = parseCatalogModels(bundledCatalog);
  const configured = uniqueModels(configuredModels);
  const models = configured.map((model) => {
    const profile = selectCodexModelMetadataProfile(bundledModels, model);
    const metadata = structuredClone(profile.template);
    // 执行元数据模板可以复用，但目录 ID 必须保留请求中的完整大小写。
    metadata.slug = model;
    if (!profile.exactBundled) {
      const displayName = formatModelDisplayName(model);
      metadata.slug = model;
      metadata.display_name = displayName;
      metadata.description = `${displayName} model provided by the configured OpenAI-compatible endpoint.`;
      metadata.visibility = "list";
      metadata.supported_in_api = true;
      metadata.availability_nux = null;
      metadata.upgrade = null;
      // 模板只提供执行元数据，不能证明未知型号的推理能力。
      delete metadata.default_reasoning_level;
      metadata.supported_reasoning_levels = [];
    }
    if (typeof options.useResponsesLite === "boolean") {
      metadata.use_responses_lite = options.useResponsesLite;
    }
    if (options.functionToolsOnly) {
      // 第三方 Responses 端点常只支持标准客户端 function 工具与标准 ImageDetail（auto/low/high），
      // 关闭 OpenAI 专有的 custom（freeform apply_patch）、tool_search 与 image detail="original" 避免 400 拒收。
      metadata.apply_patch_tool_type = null;
      metadata.supports_search_tool = false;
      metadata.supports_image_detail_original = false;
    }
    // 运行模板只提供执行元数据；推理、速度与显式上下文覆盖均取当前唯一有效模型能力策略。
    const providerRef = { type: "codex" as const, ...(options.providerConfigId ? { id: options.providerConfigId } : {}) };
    const capability = resolveModelReasoning(providerRef, model);
    metadata.supported_reasoning_levels = capability.efforts.map((effort) => ({
      effort: effort.id, description: effort.description ?? effort.label,
    }));
    if (capability.defaultEffort) metadata.default_reasoning_level = capability.defaultEffort;
    else delete metadata.default_reasoning_level;
    const serviceTiers = resolveModelServiceTiers(providerRef, model);
    metadata.additional_speed_tiers = serviceTiers;
    // name 和 description 是 CLI 必填字段；通用说明不向第三方端点承诺模板的倍率或计费。
    metadata.service_tiers = serviceTiers.map((): CodexModelServiceTier => ({
      id: "priority",
      name: "Fast",
      description: "优先处理请求",
    }));
    const explicit = resolveExplicitModelCapability(providerRef, model)?.entry;
    if (explicit?.contextWindow !== undefined) metadata.context_window = explicit.contextWindow;
    if (explicit?.displayName !== undefined) metadata.display_name = explicit.displayName;
    adaptCodexModelInstructions(metadata, {
      model,
      functionToolsOnly: options.functionToolsOnly,
      exactBundled: profile.exactBundled,
      profileId: profile.profileId,
      applyPatchToolType: metadata.apply_patch_tool_type,
    });
    return metadata;
  });

  return { models };
}

function reasoningLevels(
  metadata: Record<string, unknown>,
): Array<Record<string, unknown>> {
  const levels = metadata.supported_reasoning_levels;
  return Array.isArray(levels)
    ? levels.filter(
        (level): level is Record<string, unknown> =>
          Boolean(level && typeof level === "object"),
      )
    : [];
}


export function getCodexModelSupportedReasoningEfforts(
  metadata: Record<string, unknown> | undefined,
): SessionReasoningEffort[] {
  if (!metadata) {
    return [];
  }

  const efforts: SessionReasoningEffort[] = [];
  const seen = new Set<SessionReasoningEffort>();
  for (const level of reasoningLevels(metadata)) {
    const effort = level.effort;
    if (!isSessionReasoningEffort(effort) || seen.has(effort)) {
      continue;
    }
    seen.add(effort);
    efforts.push(effort);
  }
  return efforts;
}

export function getCodexModelSupportedServiceTiers(
  metadata: Record<string, unknown> | undefined,
): SessionServiceTier[] {
  if (!metadata) {
    return [];
  }

  const serviceTiers = metadata.service_tiers ?? metadata.serviceTiers;
  if (
    Array.isArray(serviceTiers)
    && serviceTiers.some(
      (tier) =>
        Boolean(tier && typeof tier === "object")
        && (tier as Record<string, unknown>).id === "priority",
    )
  ) {
    return ["fast"];
  }

  const legacySpeedTiers =
    metadata.additional_speed_tiers ?? metadata.additionalSpeedTiers;
  if (
    Array.isArray(legacySpeedTiers)
    && legacySpeedTiers.some((tier) => tier === "fast")
  ) {
    return ["fast"];
  }

  return [];
}

function parseCatalogModels(
  payload: unknown,
): Array<Record<string, unknown> & { slug: string }> {
  if (!payload || typeof payload !== "object") {
    throw new Error("codex_model_catalog_invalid");
  }

  const models = (payload as Record<string, unknown>).models;
  if (!Array.isArray(models)) {
    throw new Error("codex_model_catalog_invalid");
  }

  return models.filter(
    (model): model is Record<string, unknown> & { slug: string } =>
      Boolean(
        model &&
          typeof model === "object" &&
          typeof (model as Record<string, unknown>).slug === "string",
      ),
  );
}

function uniqueModels(models: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const model of models) {
    const normalized = model.trim();
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function formatModelDisplayName(model: string): string {
  if (!isGpt56ModelSlug(model)) {
    return model;
  }

  const suffix = model.slice("gpt-5.6".length).replace(/^-/, "");
  if (!suffix) {
    return "GPT-5.6";
  }

  const label = suffix
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
  return `GPT-5.6 ${label}`;
}
