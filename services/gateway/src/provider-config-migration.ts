import { randomUUID } from "node:crypto";
import type { StoredClaudeCodeConfig } from "./claude-code-config.js";
import type { StoredCodexProviderConfig } from "./codex-provider-config.js";
import type {
  ClaudeCodeProviderConfig,
  OpenAiCompatibleProviderConfig,
  StoredProviderConfig,
} from "./provider-config.js";
import { isProviderRuntimeEnabled } from "./provider-config.js";
import { allowsEmptyDefaultModel, normalizeProviderDefaultModel } from "./provider-default-model.js";
import type { GatewayPersistence } from "./persistence.js";

/**
 * 从旧的 codex-provider-config.json + claude-code-config.json 迁移到
 * 统一的 providers.json，并对早期误标为 codex 的自定义 API 配置做幂等自愈。
 */
export function migrateToUnifiedProviders(
  persistence: GatewayPersistence,
): StoredProviderConfig[] {
  const hasUnifiedProviders = persistence.hasProviderConfigs();
  let changed = !hasUnifiedProviders;
  const providers = (hasUnifiedProviders
    ? persistence.loadProviderConfigs()
    : []).map((provider) => {
      let normalized = provider;
      if (typeof provider.enabled !== "boolean") {
        // 旧 Codex/OpenAI Compatible 以有效 Base URL 表示启用；迁移后改为显式字段。
        normalized = {
          ...provider,
          enabled: provider.type === "codex" ? true
            : provider.type === "openai-compatible" ? Boolean(provider.baseUrl.trim()) : false,
        } as StoredProviderConfig;
        changed = true;
      }
      if (normalized.type === "deepseek-harness" && normalized.apiKey !== undefined) {
        // DSH 的模型认证由 Harness 自身管理，启动时顺带清理历史误存密钥。
        const { apiKey: _legacyApiKey, ...withoutApiKey } = normalized;
        changed = true;
        normalized = withoutApiKey as StoredProviderConfig;
      }
      if (normalized.type === "codex" && !normalized.baseUrl.trim()) {
        if (normalized.providerName !== "openai" || normalized.apiKey !== undefined) {
          const { apiKey: _legacyApiKey, ...withoutApiKey } = normalized;
          normalized = { ...withoutApiKey, providerName: "openai" };
          changed = true;
        }
        return normalized;
      }
      if (normalized.type !== "codex") {
        return normalized;
      }
      // 早期版本把自定义 OpenAI API 也写成 codex；保留 ID 避免历史绑定失效。
      changed = true;
      return {
        ...normalized,
        type: "openai-compatible" as const,
      };
    });

  if (!hasUnifiedProviders) {
    const codexConfig = persistence.loadCodexProviderConfig();
    if (codexConfig?.baseUrl.trim()) {
      providers.push(convertCodexProvider(
        codexConfig,
        nextProviderOrder(providers),
      ));
    }

    const claudeConfig = persistence.loadClaudeCodeConfig();
    if (claudeConfig) {
      providers.push(convertClaudeCodeProvider(
        claudeConfig,
        nextProviderOrder(providers),
      ));
    }
  } else if (!hasEnabledOpenAiCompatibleProvider(providers)) {
    const codexConfig = persistence.loadCodexProviderConfig();
    if (codexConfig?.baseUrl.trim()) {
      const placeholderIndex = providers.findIndex((provider) =>
        provider.type === "codex"
        && !provider.baseUrl.trim()
        && provider.providerName === codexConfig.providerName
      );
      if (placeholderIndex >= 0) {
        const placeholder = providers[placeholderIndex]!;
        providers[placeholderIndex] = {
          ...convertCodexProvider(codexConfig, placeholder.order),
          id: placeholder.id,
        };
      } else {
        providers.push(convertCodexProvider(
          codexConfig,
          nextProviderOrder(providers),
        ));
      }
      changed = true;
    }
  }

  const reservedNames = new Set(["openai", "ollama", "lmstudio", "amazon-bedrock"]);
  const names = new Set(providers.filter((p) => p.type === "codex" || p.type === "openai-compatible")
    .map((p) => p.providerName));
  for (let index = 0; index < providers.length; index++) {
    const provider = providers[index]!;
    if (provider.type !== "openai-compatible" || !reservedNames.has(provider.providerName)) continue;
    // 保留 ID/顺序/认证，只移开官方保留名称；历史名称留作有歧义时的拒绝依据。
    const base = `compatible_${provider.id.replace(/[^a-z0-9_]/gi, "_")}`;
    let name = base;
    for (let suffix = 1; names.has(name); suffix++) name = `${base}_${suffix}`;
    names.add(name);
    providers[index] = { ...provider, providerName: name,
      legacyProviderNames: [...new Set([...(provider.legacyProviderNames ?? []), provider.providerName])].slice(0, 4) };
    changed = true;
  }

  for (let index = 0; index < providers.length; index++) {
    const provider = providers[index]!;
    // 只在首次升级或空名单第一次获得型号时固定原选择，后续启动幂等，不跟排序变化。
    const defaultModel = normalizeProviderDefaultModel(
      provider.defaultModel,
      "",
      provider.models,
      { allowEmptyDefault: allowsEmptyDefaultModel(provider) },
    );
    if (defaultModel !== provider.defaultModel) {
      providers[index] = { ...provider, defaultModel };
      changed = true;
    }
  }

  if (changed) {
    persistence.saveProviderConfigs(providers);
  }
  return providers;
}

function convertCodexProvider(
  config: StoredCodexProviderConfig,
  order: number,
): OpenAiCompatibleProviderConfig {
  return {
    id: randomUUID(),
    type: "openai-compatible",
    providerName: config.providerName || "rcodex_app",
    displayName: config.displayName || "rCodex App Provider",
    baseUrl: config.baseUrl || "",
    apiKey: config.apiKey,
    models: [...config.models],
    defaultModel: config.models[0]?.trim() || "",
    modelsSource: config.modelsSource || "manual",
    updatedAt: config.updatedAt || new Date().toISOString(),
    order,
    enabled: true,
  };
}

function hasEnabledOpenAiCompatibleProvider(
  providers: StoredProviderConfig[],
): boolean {
  return providers.some((provider) =>
    provider.type === "openai-compatible" && isProviderRuntimeEnabled(provider)
  );
}

function nextProviderOrder(providers: StoredProviderConfig[]): number {
  return providers.reduce(
    (maximum, provider) => Math.max(maximum, provider.order),
    -1,
  ) + 1;
}

function convertClaudeCodeProvider(
  config: StoredClaudeCodeConfig,
  order: number,
): ClaudeCodeProviderConfig {
  return {
    id: randomUUID(),
    type: "claude-code",
    displayName: "Claude Code",
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    models: [...config.models],
    modelsSource: "manual",
    updatedAt: config.updatedAt || new Date().toISOString(),
    order,
    enabled: config.enabled,
    command: config.command || "claude",
    homePath: config.homePath || "",
    defaultModel: config.defaultModel || "",
    permissionMode: config.permissionMode || "default",
    autoApprove: config.autoApprove ?? false,
  };
}
