import type { ImportableThreadSummary } from "./codex-session-import.js";
import {
  isProviderRuntimeEnabled,
  MAX_PROVIDER_CONFIGS,
  providerTypeToSessionProvider,
  type StoredProviderConfig,
} from "./provider-config.js";
import type { SessionProvider } from "./session.js";

export interface ImportableThreadGroup {
  workspacePath: string;
  updatedAt: string;
  totalCount: number;
  truncated: boolean;
  threads: ImportableThreadSummary[];
}

export interface ImportableThreadGroupsResult {
  groups: ImportableThreadGroup[];
  threads: ImportableThreadSummary[];
  groupLimit: number;
  perGroupLimit: number;
  truncated: boolean;
  sources: ImportableThreadSourceStatus[];
}

export type ImportableThreadSourceState =
  | "available"
  | "empty"
  | "unsupported"
  | "disabled";

export interface ImportableThreadSourceStatus {
  provider: SessionProvider;
  enabled: boolean;
  supported: boolean;
  status: ImportableThreadSourceState;
  itemCount: number;
  message?: string;
}

interface ImportableThreadGroupOptions {
  groupLimit?: number;
  perGroupLimit?: number;
  providers?: readonly StoredProviderConfig[];
}

export function buildImportableThreadGroups(
  threads: ImportableThreadSummary[],
  options: ImportableThreadGroupOptions = {},
): ImportableThreadGroupsResult {
  const catalog = buildGroupedImportCatalog(threads, options);
  return { ...catalog, threads: catalog.groups.flatMap((group) => group.threads) };
}

export function buildGroupedImportCatalog(
  threads: ImportableThreadSummary[],
  options: ImportableThreadGroupOptions = {},
): Omit<ImportableThreadGroupsResult, "threads"> {
  // 默认覆盖完整输入；仅显式调用者选项可限制数量，响应保持有限数值。
  const groupLimit = positiveLimit(
    options.groupLimit,
    Math.max(1, threads.length),
  );
  const perGroupLimit = positiveLimit(
    options.perGroupLimit,
    Math.max(1, threads.length),
  );
  const sortedThreads = [...threads].sort(compareImportableThreads);
  const groupsByPath = new Map<string, ImportableThreadGroup>();

  for (const item of sortedThreads) {
    const workspacePath = normalizeWorkspaceGroupPath(item.workspacePath);
    let group = groupsByPath.get(workspacePath);
    if (!group) {
      group = {
        workspacePath,
        updatedAt: activityTimestamp(item),
        totalCount: 0,
        truncated: false,
        threads: [],
      };
      groupsByPath.set(workspacePath, group);
    }
    group.totalCount += 1;
    if (group.threads.length < perGroupLimit) {
      group.threads.push(item);
    } else {
      group.truncated = true;
    }
  }

  const allGroups = [...groupsByPath.values()].sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
  const groups = allGroups.slice(0, groupLimit);
  return {
    groups,
    groupLimit,
    perGroupLimit,
    truncated: allGroups.length > groupLimit,
    sources: buildImportableThreadSourceStatuses(
      sortedThreads,
      options.providers ?? [],
    ),
  };
}

const IMPORT_SOURCE_ORDER: readonly SessionProvider[] = [
  "codex",
  "claude-code",
  "deepseek-harness",
  "pi-agent",
  "antigravity",
];

function buildImportableThreadSourceStatuses(
  threads: readonly ImportableThreadSummary[],
  providers: readonly StoredProviderConfig[],
): ImportableThreadSourceStatus[] {
  const enabledProviders = new Set<SessionProvider>(["codex"]);
  for (const provider of providers.slice(0, MAX_PROVIDER_CONFIGS)) {
    if (isProviderRuntimeEnabled(provider)) {
      enabledProviders.add(providerTypeToSessionProvider(provider.type));
    }
  }

  const itemCounts = new Map<SessionProvider, number>();
  for (const thread of threads) {
    if (
      thread.provider !== "codex"
      && thread.provider !== "claude-code"
      && thread.provider !== "antigravity"
    ) {
      continue;
    }
    itemCounts.set(thread.provider, (itemCounts.get(thread.provider) ?? 0) + 1);
    // 能扫描到历史时，即使旧配置尚未迁移，也应按可用来源展示。
    enabledProviders.add(thread.provider);
  }

  return IMPORT_SOURCE_ORDER.map((provider) => {
    const supported =
      provider === "codex"
      || provider === "claude-code"
      || provider === "antigravity";
    const enabled = enabledProviders.has(provider);
    const itemCount = supported ? itemCounts.get(provider) ?? 0 : 0;
    if (!enabled) {
      return {
        provider,
        enabled: false,
        supported,
        status: "disabled",
        itemCount,
        message: `${importSourceLabel(provider)} Provider 未启用。`,
      };
    }
    if (!supported) {
      return {
        provider,
        enabled: true,
        supported: false,
        status: "unsupported",
        itemCount: 0,
        message: `当前不支持导入 ${importSourceLabel(provider)} 的外部历史会话。`,
      };
    }
    if (itemCount === 0) {
      return {
        provider,
        enabled: true,
        supported: true,
        status: "empty",
        itemCount: 0,
        message: `当前没有可导入的 ${importSourceLabel(provider)} 历史会话。`,
      };
    }
    return {
      provider,
      enabled: true,
      supported: true,
      status: "available",
      itemCount,
    };
  });
}

function importSourceLabel(provider: SessionProvider): string {
  switch (provider) {
    case "codex":
      return "Codex";
    case "claude-code":
      return "Claude Code";
    case "deepseek-harness":
      return "DeepSeek Harness";
    case "pi-agent":
      return "PI Agent";
    case "antigravity":
      return "Antigravity CLI";
    case "deveco-code":
      return "DevEco Code";
  }
}

function compareImportableThreads(
  left: ImportableThreadSummary,
  right: ImportableThreadSummary,
): number {
  return activityTimestamp(right).localeCompare(activityTimestamp(left));
}

function activityTimestamp(thread: ImportableThreadSummary): string {
  return thread.updatedAt || thread.createdAt || "";
}

function normalizeWorkspaceGroupPath(value: string): string {
  const path = value.trim();
  if (path === "/" || /^[A-Za-z]:[\\/]$/.test(path)) {
    return path;
  }
  return path.replace(/[\\/]+$/, "");
}

function positiveLimit(value: number | undefined, fallback: number): number {
  if (!Number.isFinite(value) || value == null || value < 1) {
    return fallback;
  }
  return Math.max(1, Math.floor(value));
}
