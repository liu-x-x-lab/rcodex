export interface UsageProviderCatalogEntry {
  id: string;
  type?: string;
  displayName?: string;
  providerName?: string;
}

export const UNRECORDED_USAGE_MODEL = "未记录模型";
const UNRECORDED_USAGE_PROVIDER = "未记录 Provider";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROVIDER_TYPE_LABELS: Record<string, string> = {
  "openai-compatible": "兼容 OpenAI",
  codex: "Codex",
  "claude-code": "Claude Code",
  "pi-agent": "Pi Agent",
  "deepseek-harness": "DeepSeek Harness",
  antigravity: "Antigravity",
  "deveco-code": "DevEco Code",
};
const WEAK_LABELS = new Set([UNRECORDED_USAGE_PROVIDER, "轻量模型", "lightweight", "unknown",
  ...Object.keys(PROVIDER_TYPE_LABELS), ...Object.values(PROVIDER_TYPE_LABELS)]);

export function isWeakUsageProviderLabel(label: string, id?: string): boolean {
  return !label || label === id || UUID.test(label) || WEAK_LABELS.has(label);
}

export function usageProviderTypeLabel(type?: string): string {
  const normalized = type?.trim();
  if (!normalized || normalized === "unknown" || normalized === "lightweight" || UUID.test(normalized)) {
    return UNRECORDED_USAGE_PROVIDER;
  }
  return Object.hasOwn(PROVIDER_TYPE_LABELS, normalized) ? PROVIDER_TYPE_LABELS[normalized]! : normalized;
}

export function resolveUsageProviderDisplay(input: {
  providerConfigId?: string;
  providerType?: string;
  storedDisplayName?: string;
  providerById: ReadonlyMap<string, UsageProviderCatalogEntry>;
}): string {
  const id = input.providerConfigId?.trim();
  const entry = id ? input.providerById.get(id) : undefined;
  const names = entry ? [entry.displayName, entry.providerName] : [input.storedDisplayName];
  for (const raw of names) {
    const name = raw?.trim();
    if (name && name !== id && !UUID.test(name)) return name;
  }
  return usageProviderTypeLabel(entry?.type || input.providerType);
}
