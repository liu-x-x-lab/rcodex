import type { ProviderType } from "./provider-config.js";

export type ExtensionRuntimeType =
  | "codex"
  | "claude-code"
  | "deepseek-harness"
  | "pi-agent";

export type ExtensionCategoryId =
  | "plugins"
  | "skills"
  | "apps"
  | "mcp"
  | "hooks"
  | "agent-presets"
  | "agents"
  | "extensions"
  | "prompts"
  | "status";

export type ExtensionCategoryMode =
  | "manage"
  | "read"
  | "context-required"
  | "unavailable";

export type ExtensionSourceAvailability =
  | "available"
  | "disabled"
  | "unavailable"
  | "isolated";

export interface GatewayExtensionCategory {
  id: ExtensionCategoryId;
  label: string;
  mode: ExtensionCategoryMode;
  requiresWorkspace: boolean;
  reason?: string;
}

export interface GatewayExtensionSource {
  sourceId: string;
  providerId?: string;
  providerType?: ProviderType;
  runtimeType: ExtensionRuntimeType;
  displayName: string;
  enabled: boolean;
  availability: ExtensionSourceAvailability;
  statusMessage?: string;
  categories: GatewayExtensionCategory[];
}

export type GatewayRuntimeExtensionItemKind =
  | "runtime-status"
  | "deepseek-plugin"
  | "deepseek-agent-preset"
  | "deepseek-skill"
  | "pi-extension"
  | "pi-skill"
  | "pi-prompt"
  | "claude-skill"
  | "claude-agent"
  | "claude-mcp";

export interface GatewayRuntimeExtensionItem {
  kind: GatewayRuntimeExtensionItemKind;
  id: string;
  name: string;
  displayName?: string;
  description?: string;
  scope?: "gateway" | "deployment" | "global" | "workspace" | "package" | "builtin";
  enabled?: boolean;
  status?: string;
  revision?: string;
  /** Agent 定义里固定的模型；inherit 或未声明时省略。 */
  model?: string;
  /** 来自插件的扩展所属插件名，用于区分同名项。 */
  pluginName?: string;
  isDefault?: boolean;
  authorable?: boolean;
  modelInvocable?: boolean;
  /** Gateway 统一技能中心去重来源标注。 */
  managedBy?: "gateway" | "provider-native" | "workspace";
  gatewaySkillId?: string;
}

export interface GatewayExtensionCategoryList<T = unknown> {
  sourceId: string;
  category: ExtensionCategoryId;
  mode: ExtensionCategoryMode;
  items: T[];
  truncated: boolean;
  errors: Array<{ message: string }>;
  statusMessage?: string;
}

export const EXTENSION_CATEGORY_IDS = new Set<ExtensionCategoryId>([
  "plugins",
  "skills",
  "apps",
  "mcp",
  "hooks",
  "agent-presets",
  "agents",
  "extensions",
  "prompts",
  "status",
]);

export function isExtensionCategoryId(value: string): value is ExtensionCategoryId {
  return EXTENSION_CATEGORY_IDS.has(value as ExtensionCategoryId);
}
