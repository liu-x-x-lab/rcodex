import type { AntigravityRuntimeClient } from "../antigravity-runtime-client.js";
import type { AppUsageSummary } from "../app-usage-summary.js";
import type { ClaudeCodeRuntimeClient } from "../claude-code-runtime-client.js";
import type { ClaudeCodeUnifiedConfig } from "../claude-code-unified-config.js";
import type { CodexSessionManager } from "../codex-session-manager.js";
import type { GatewayConfig } from "../config.js";
import { ConsoleTtlCache } from "../console-cache.js";
import type { ConsoleOverview } from "../console-overview.js";
import type { ConsoleQualityAnalytics } from "../console-quality-analytics.js";
import { buildConsoleSummary } from "../console-summary.js";
import { localDayKey, type ConsoleUsagePeriod, type ConsoleUsageView } from "../console-usage-analytics.js";
import type { DevecoCodeRuntimeClient } from "../deveco-code-runtime-client.js";
import type { ProviderModelDiscoveryService } from "../provider-model-discovery-service.js";
import { buildRuntimeModelCatalogFromProviders } from "../runtime-models.js";
import {
  buildServerHealthSnapshot,
  buildServerSlowHealthSnapshot,
  SystemCpuUsageSampler,
  type ServerHealthSnapshot,
  type ServerSlowHealthSnapshot,
} from "../server-health.js";
import type { RemoteSession } from "../session.js";
import type { SessionTimelineEntry } from "../session-history.js";
import { buildSessionSummary } from "../session-summary.js";
import type { UnifiedProviderConfigService } from "../unified-provider-config-service.js";
import type { UpdateManifestService } from "../update-manifest.js";
import type { UsageLedgerStore } from "../usage-ledger.js";
import { getWebSocketClientSnapshot } from "../websocket-client-registry.js";

export type ConsoleSessionSummaries = Record<
  string,
  ReturnType<typeof buildSessionSummary>
>;

export type ConsoleActivityEvents = Record<
  string,
  SessionTimelineEntry[] | undefined
>;

export interface GatewayConsoleDashboardDeps {
  config: GatewayConfig;
  dataDirectoryPath: string;
  allowedFilesystemRoots: string[];
  officialCodexProvider: { id: string };
  getSessionManager: () => CodexSessionManager;
  usageLedgerStore: UsageLedgerStore;
  updateManifestService: UpdateManifestService;
  unifiedProviderService: UnifiedProviderConfigService;
  claudeCodeUnifiedConfig: ClaudeCodeUnifiedConfig;
  claudeCodeClient: ClaudeCodeRuntimeClient;
  antigravityClient: AntigravityRuntimeClient;
  devecoCodeClient: DevecoCodeRuntimeClient;
  modelDiscovery: ProviderModelDiscoveryService;
}

export function latestSessionActivityAt(session: RemoteSession): string {
  return (
    session.lastTurnFinishedAt ||
    session.lastTurnStartedAt ||
    session.finishedAt ||
    session.startedAt ||
    session.lastUpdatedAt ||
    session.createdAt
  );
}

/**
 * 封装 Console 概览、统计、健康检查与模型选项加载的 TTL 缓存与聚合逻辑，
 * 供 HTTP 路由与 Console WebSocket 推送共用。
 */
export function createGatewayConsoleDashboard(deps: GatewayConsoleDashboardDeps) {
  const {
    config,
    dataDirectoryPath,
    allowedFilesystemRoots,
    officialCodexProvider,
    getSessionManager,
    usageLedgerStore,
    updateManifestService,
    unifiedProviderService,
    claudeCodeUnifiedConfig,
    claudeCodeClient,
    antigravityClient,
    devecoCodeClient,
    modelDiscovery,
  } = deps;

  const consoleServerHealthCache = new ConsoleTtlCache<ServerHealthSnapshot>(5_000);
  const consoleServerSlowHealthCache = new ConsoleTtlCache<ServerSlowHealthSnapshot>(30_000);
  const consoleCpuUsageSampler = new SystemCpuUsageSampler();
  const consoleOverviewCache = new ConsoleTtlCache<ConsoleOverview>(5_000);
  let lastUsageCacheDayKey = "";
  const consoleUsageCaches = new Map<string, ConsoleTtlCache<ConsoleUsageView>>();
  let lastAppUsageCacheDayKey = "";
  const appUsageCaches = new Map<string, ConsoleTtlCache<AppUsageSummary>>();
  const consoleQualityCache = new ConsoleTtlCache<ConsoleQualityAnalytics>(15_000);
  const consoleSessionSummariesCache = new ConsoleTtlCache<ConsoleSessionSummaries>(5_000);
  const consoleActivityEventsCache = new ConsoleTtlCache<ConsoleActivityEvents>(1_000);

  function invalidateDerivedCaches(): void {
    consoleOverviewCache.clear();
    consoleQualityCache.clear();
    consoleSessionSummariesCache.clear();
    consoleActivityEventsCache.clear();
  }

  function clearConsoleUsageCaches(): void {
    for (const cache of consoleUsageCaches.values()) {
      cache.clear();
    }
    for (const cache of appUsageCaches.values()) {
      cache.clear();
    }
  }

  function consoleUsageCacheFor(
    period: ConsoleUsagePeriod,
    compact: boolean,
    now: Date,
  ): ConsoleTtlCache<ConsoleUsageView> {
    const dayKey = localDayKey(now);
    if (dayKey !== lastUsageCacheDayKey) {
      consoleUsageCaches.clear();
      lastUsageCacheDayKey = dayKey;
    }
    const key = `${period}:${compact ? "console" : "full"}`;
    const existing = consoleUsageCaches.get(key);
    if (existing) {
      return existing;
    }
    const cache = new ConsoleTtlCache<ConsoleUsageView>(15_000);
    consoleUsageCaches.set(key, cache);
    return cache;
  }

  function appUsageCacheFor(key: string, now: Date): ConsoleTtlCache<AppUsageSummary> {
    const dayKey = localDayKey(now);
    if (dayKey !== lastAppUsageCacheDayKey) {
      appUsageCaches.clear();
      lastAppUsageCacheDayKey = dayKey;
    }
    // 命中时移到队尾，避免任意历史日期查询无限占用内存。
    const cache = appUsageCaches.get(key) ?? new ConsoleTtlCache<AppUsageSummary>(15_000);
    appUsageCaches.delete(key);
    appUsageCaches.set(key, cache);
    if (appUsageCaches.size > 32) appUsageCaches.delete(appUsageCaches.keys().next().value!);
    return cache;
  }

  function buildConsoleSessionSummaries(sessions: RemoteSession[]) {
    const sessionManager = getSessionManager();
    return Object.fromEntries(
      sessions.map((session) => [
        session.id,
        buildSessionSummary({
          session,
          approvals: sessionManager.listApprovals(session.id),
          inputRequests: sessionManager.listInputRequests(session.id),
          events: sessionManager.listRecentSessionEvents(session.id, 80),
        }),
      ]),
    );
  }

  function getConsoleSessionSummaries(
    sessions: RemoteSession[],
    now: Date,
  ): Promise<ConsoleSessionSummaries> {
    return consoleSessionSummariesCache.get(now, async () =>
      buildConsoleSessionSummaries(sessions),
    );
  }

  function getConsoleActivityEvents(
    sessions: RemoteSession[],
    now: Date,
  ): Promise<ConsoleActivityEvents> {
    const sessionManager = getSessionManager();
    return consoleActivityEventsCache.get(now, async () =>
      Object.fromEntries(
        sessions.map((session) => [
          session.id,
          sessionManager.listRecentSessionEvents(session.id, 10),
        ]),
      ),
    );
  }

  function buildConsoleTokenTotals(sessions: RemoteSession[]): Record<string, number> {
    const snapshot = usageLedgerStore.toSnapshot();
    return Object.fromEntries(
      sessions.filter(s => s.internalOrigin !== "botgroup").map((session) => [
        session.id,
        Math.max(
          0,
          Math.trunc(
            snapshot.sessions?.[session.id]?.rawTotalTokens ||
              snapshot.sessions?.[session.id]?.totalTokens ||
              0,
          ),
        ),
      ]),
    );
  }

  async function loadCodexRuntimeModelOptions() {
    const providerModelOptions = await modelDiscovery.modelOptions();
    return {
      providerModelOptions,
      codexConfiguredModelOptions: providerModelOptions.get(officialCodexProvider.id) ?? [],
      codexDiscoveredModels: [],
    };
  }

  async function loadRuntimeModelOptions() {
    const runtimeOptions = await loadCodexRuntimeModelOptions();
    const providerModelOptions = new Map(runtimeOptions.providerModelOptions);
    const enabledAntigravityProviders = unifiedProviderService.getAllProviders()
      .filter((provider) => provider.type === "antigravity" && provider.enabled);
    if (enabledAntigravityProviders.length > 0) {
      const models = await antigravityClient.modelOptions();
      if (models.length > 0) {
        const options = models.map((model) => ({
          id: model.id,
          label: model.label,
          source: "config" as const,
          supportedReasoningEfforts: model.supportedReasoningEfforts ?? [],
          supportedServiceTiers: [],
          reasoning: model.reasoning,
        }));
        for (const provider of enabledAntigravityProviders) {
          providerModelOptions.set(provider.id, options);
        }
      }
    }
    const enabledDevecoCodeProviders = unifiedProviderService.getAllProviders()
      .filter((provider) => provider.type === "deveco-code" && provider.enabled);
    if (enabledDevecoCodeProviders.length > 0) {
      const models = await devecoCodeClient.modelOptions();
      if (models.length > 0) {
        const options = models.map((model) => ({
          id: model.id,
          label: model.label,
          source: "config" as const,
          supportedReasoningEfforts: model.supportedReasoningEfforts ?? [],
          supportedServiceTiers: [],
          reasoning: model.reasoning,
        }));
        for (const provider of enabledDevecoCodeProviders) {
          providerModelOptions.set(provider.id, options);
        }
      }
    }
    return {
      ...runtimeOptions,
      providerModelOptions,
      claudeConfiguredModels: claudeCodeUnifiedConfig.getConfiguredModels(),
      claudeEnabled: claudeCodeUnifiedConfig.getRuntimeConfig().enabled,
    };
  }

  async function getConsoleServerHealth(now: Date): Promise<ServerHealthSnapshot> {
    return consoleServerHealthCache.get(now, async () => {
      const healthInput = {
        gateway: {
          host: config.host,
          port: config.port,
          dataDir: dataDirectoryPath,
          allowedFilesystemRoots,
        },
        diskPaths: [
          dataDirectoryPath,
          ...allowedFilesystemRoots,
        ],
      };
      const slowHealth = await consoleServerSlowHealthCache.get(
        now,
        () => buildServerSlowHealthSnapshot(healthInput),
      );
      return buildServerHealthSnapshot({
        ...healthInput,
        cpuUsageSampler: consoleCpuUsageSampler,
        slowHealth,
      });
    });
  }

  async function getConsoleSummary(origin: string, sessions: RemoteSession[], compact: boolean) {
    const sessionManager = getSessionManager();
    const updateSnapshot = await updateManifestService.getSnapshot();
    const runtimeModelOptions = await loadRuntimeModelOptions();
    const claudeRuntimeConfig = claudeCodeUnifiedConfig.getRuntimeConfig();
    const claudeCode = await claudeCodeClient.checkAvailability();
    const updateSourceUrl =
      updateSnapshot.updateSourceUrl ||
      `${origin}/rcodex/version.json`;
    return buildConsoleSummary({
      config,
      sessions,
      listApprovals: (sessionId) => sessionManager.listApprovals(sessionId),
      listInputRequests: (sessionId) =>
        sessionManager.listInputRequests(sessionId),
      get approvalRules() { return sessionManager.listApprovalRules(); },
      get usageLedgerSummary() { return usageLedgerStore.summarize(); },
      usageLedgerSnapshot: usageLedgerStore.toSnapshot(compact),
      modelCatalog: buildRuntimeModelCatalogFromProviders(
        unifiedProviderService.getAllProviders(),
        config,
        runtimeModelOptions,
      ),
      providerDiagnostics: {
        codex: {
          enabled: true,
          command: config.codexCommandDisplay,
          appServerPort: config.codexAppServerPort,
        },
        claudeCode: {
          enabled: claudeCode.enabled,
          command: claudeCode.command,
          available: claudeCode.available,
          version: claudeCode.version,
          homePath: claudeRuntimeConfig.homePath,
          permissionMode: claudeRuntimeConfig.permissionMode,
          autoApprove: claudeRuntimeConfig.autoApprove,
          error: claudeCode.error,
        },
      },
      updateSourceUrl,
      gatewayUpdate: updateSnapshot.gatewayUpdate,
      appCompatibility: updateSnapshot.appCompatibility,
      includeSessionRows: false,
    }, compact);
  }

  async function buildConsoleDashboardSnapshot(
    origin: string,
    request: { includeSessions: boolean; compact?: boolean },
  ) {
    const now = new Date();
    const sessions = getSessionManager().listSessions().filter(s => s.internalOrigin !== "botgroup");
    return {
      generatedAt: now.toISOString(),
      summary: await getConsoleSummary(origin, sessions, request.compact === true),
      serverHealth: await getConsoleServerHealth(now),
      clients: getWebSocketClientSnapshot(now),
      ...(request.includeSessions ? { sessions } : {}),
    };
  }

  return {
    consoleOverviewCache,
    consoleQualityCache,
    invalidateDerivedCaches,
    clearConsoleUsageCaches,
    consoleUsageCacheFor,
    appUsageCacheFor,
    getConsoleSessionSummaries,
    getConsoleActivityEvents,
    buildConsoleTokenTotals,
    loadRuntimeModelOptions,
    getConsoleServerHealth,
    getConsoleSummary,
    buildConsoleDashboardSnapshot,
  };
}

export type GatewayConsoleDashboard = ReturnType<typeof createGatewayConsoleDashboard>;
