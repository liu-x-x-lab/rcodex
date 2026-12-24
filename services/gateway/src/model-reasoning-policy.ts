import { readFileSync, statSync } from "node:fs";
import { compileModelReasoningPolicy, MAX_MODEL_REASONING_POLICY_BYTES,
  type ModelReasoningPolicyIndex, type ResolvedModelCapabilityOverride } from "./model-reasoning-policy-schema.js";
import type { ModelReasoningCapabilities } from "./model-reasoning-capabilities.js";
import { providerTypeToSessionProvider, type StoredProviderConfig } from "./provider-config.js";
import type { SessionProvider, SessionServiceTier } from "./session.js";

export function loadModelReasoningPolicy(file: string | URL) {
  if (statSync(file).size > MAX_MODEL_REASONING_POLICY_BYTES) throw new Error("model_reasoning_policy_file_too_large");
  const content = readFileSync(file);
  if (content.byteLength > MAX_MODEL_REASONING_POLICY_BYTES) throw new Error("model_reasoning_policy_file_too_large");
  let value: unknown;
  try { value = JSON.parse(content.toString("utf8")); }
  catch { throw new Error("model_reasoning_policy_json_invalid"); }
  return compileModelReasoningPolicy(value);
}

// 每个进程仅加载一次；坏资源直接启动失败，不借用上游或历史策略兜底。
const builtinPolicy = loadModelReasoningPolicy(new URL("./model-reasoning-policy.json", import.meta.url));
let policy: ModelReasoningPolicyIndex = builtinPolicy;

export const getBuiltinModelReasoningPolicy = () => builtinPolicy.document();
export const getModelReasoningPolicyRevision = (protocol?: SessionProvider) => policy.revision(protocol);

/** 仅返回显式配置的覆盖规则（实例覆盖 > 协议通用规则）；未配置时返回 undefined 以便调用方保留原生探测。 */
export function resolveExplicitModelCapability(
  provider: Pick<StoredProviderConfig, "type"> & { id?: string },
  model: string,
): ResolvedModelCapabilityOverride | undefined {
  return policy.findExplicit(providerTypeToSessionProvider(provider.type), model, provider.id);
}

/** 标准沿用会话的缺省/清除语义；目录仅列可由用户主动选择的 Fast。 */
export function resolveModelServiceTiers(
  provider: Pick<StoredProviderConfig, "type"> & { id?: string },
  model: string,
): SessionServiceTier[] {
  if (provider.type !== "codex" && provider.type !== "openai-compatible") return [];
  return policy.resolveServiceTiers("codex", model, provider.id).includes("fast") ? ["fast"] : [];
}

/** 启动安装可写策略服务；服务内部成功落盘后切换索引，无需逐消费者清缓存。 */
export function activateModelReasoningPolicy(index: ModelReasoningPolicyIndex): () => void {
  const previous = policy;
  policy = index;
  return () => { policy = previous; };
}

export function resolveModelReasoning(
  provider: Pick<StoredProviderConfig, "type" | "baseUrl"> & { id?: string },
  model: string,
): ModelReasoningCapabilities {
  // 本地 Harness 的命令协议没有推理参数通道，不能展示无法执行的候选档位。
  if (provider.type === "deepseek-harness" && !provider.baseUrl?.trim()) {
    return { status: "unsupported", source: "runtime-protocol", efforts: [] };
  }
  return policy.resolve(providerTypeToSessionProvider(provider.type), model, provider.id);
}

/** 按会话协议与模型查询推理能力与默认档位（仅在存在可选档位时透出 defaultEffort）。 */
export function resolveSessionModelReasoning(
  provider: SessionProvider | undefined,
  model: string | undefined,
  providerConfigId?: string,
): ModelReasoningCapabilities | undefined {
  const trimmedModel = model?.trim();
  if (!provider || !trimmedModel) return undefined;
  const capability = policy.resolve(provider, trimmedModel, providerConfigId);
  if (capability.efforts.length === 0) {
    return { ...capability, defaultEffort: undefined };
  }
  return capability;
}
