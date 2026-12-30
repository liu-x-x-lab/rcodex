import { supportsClaudeQuota, type ClaudeQuotaService } from "./claude-quota-service.js";
import { createHash } from "node:crypto";
import { handleQuotaBatch, type QuotaSourceRead } from "./provider-quota-batch.js";
import type http from "node:http";
import type {
  AccountCooldownView,
  AccountFailoverCoordinator,
} from "./account-failover-coordinator.js";
import type { AntigravityAccountStatus } from "./antigravity-account-service.js";
import type { AntigravityQuotaGroup, AntigravityRuntimeInstaller } from "./antigravity-runtime-installer.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { ProviderUsageService, ProviderUsageSnapshot } from "./provider-usage.js";

export interface QuotaSummaryEntry {
  providerId: string;
  providerName: string;
  providerType: StoredProviderConfig["type"];
  kind: "rate-limits" | "balance" | "antigravity" | "unsupported";
  accountId?: string;
  accountLabel?: string;
  isActive?: boolean;
  loggedIn?: boolean;
  checkedAt?: string;
  stale?: boolean;
  refreshing?: boolean;
  retryAfterMs?: number;
  cooldown?: AccountCooldownView;
  cooldowns?: AccountCooldownView[];
  snapshot?: ProviderUsageSnapshot;
  antigravity?: {
    installed: boolean;
    version?: string;
    accountId?: string;
    accountLabel?: string;
    tierName?: string;
    isActive?: boolean;
    loggedIn?: boolean;
    checkedAt?: string;
    stale?: boolean;
    refreshing?: boolean;
    groups?: AntigravityQuotaGroup[];
    note?: string;
  };
  error?: string;
}

export interface AntigravityQuotaSummarySource {
  getStatus(forceRefresh?: boolean): Promise<AntigravityAccountStatus>;
  refreshQuotas(accountId?: string, trigger?: "manual" | "auto", summary?: boolean): Promise<AntigravityAccountStatus>;
  peekQuotaStatus?(): AntigravityAccountStatus;
  canRefreshQuotaAccount?(accountId: string): boolean;
  quotaRetryState?(accountId: string): { retryAfterMs?: number; failed: boolean } | undefined;
  subscribeQuotaProgress?(changed: (id: string) => void): () => void;
  ensureQuotasFresh?(forceRefresh?: boolean, trigger?: "manual" | "auto", waitForRefresh?: boolean): Promise<AntigravityAccountStatus>;
}

export interface ProviderQuotaSummaryDeps {
  getProviders: () => StoredProviderConfig[];
  usageService: ProviderUsageService;
  claudeQuotaService?: ClaudeQuotaService;
  antigravityInstaller: AntigravityRuntimeInstaller;
  antigravityAccountService?: AntigravityQuotaSummarySource;
  getAntigravityAccountInfo?: () => { tierName?: string; accountLabel?: string } | undefined;
  failoverCoordinator?: AccountFailoverCoordinator;
  quotaScope?: string;
  writeJson: (res: http.ServerResponse, statusCode: number, payload: unknown) => void;
}

type SummaryDeps = Omit<ProviderQuotaSummaryDeps, "writeJson">;

function summaryProviders(deps: SummaryDeps) {
  const enabledProviders = deps.getProviders().filter((provider) => provider.enabled);

  // Antigravity CLI 属于宿主机级单例运行时：即便配置中存在多张 antigravity 模型源卡片，也只汇总一次避免重复卡片。
  let seenAntigravity = false;
  return enabledProviders.filter((provider) => {
    if (provider.type !== "antigravity") return true;
    if (seenAntigravity) return false;
    seenAntigravity = true;
    return true;
  });
}

function codexEntries(
  deps: SummaryDeps, provider: StoredProviderConfig, snapshots: ProviderUsageSnapshot[],
): QuotaSummaryEntry[] {
  const seenAccountIds = new Set<string>();
  const entries: QuotaSummaryEntry[] = [];
  for (const snapshot of snapshots) {
    if (snapshot.kind === "unsupported") {
      if (snapshots.length === 1) {
        entries.push({
          providerId: provider.id,
          providerName: provider.displayName,
          providerType: provider.type,
          kind: "unsupported",
          snapshot,
        });
      }
      continue;
    }
    if (snapshot.kind === "rate-limits") {
      const accountKey = snapshot.accountId ?? "default";
      if (seenAccountIds.has(accountKey)) continue;
      seenAccountIds.add(accountKey);
      const cooldown = deps.failoverCoordinator?.getPrimaryAccountCooldown(
        "codex",
        provider.id,
        accountKey,
      );
      entries.push({
        providerId: provider.id,
        providerName: provider.displayName,
        providerType: provider.type,
        kind: snapshot.kind,
        ...(snapshot.accountId ? { accountId: snapshot.accountId } : {}),
        ...(snapshot.accountLabel ? { accountLabel: snapshot.accountLabel } : {}),
        ...(snapshot.isActive !== undefined ? { isActive: snapshot.isActive } : {}),
        // 旧客户端优先渲染顶层 error，保留旧窗口时仅在快照标记失败。
        ...(snapshot.error && !snapshot.stale
          ? { error: snapshot.error }
          : snapshot.refreshing && !snapshot.stale && !snapshot.windows.length
            ? { loggedIn: true }
            : { loggedIn: true, checkedAt: snapshot.fetchedAt }),
        ...(snapshot.stale ? { stale: true } : {}),
        ...(snapshot.refreshing ? { refreshing: true } : {}),
        ...(cooldown ? { cooldown } : {}),
        snapshot,
      });
      continue;
    }
    entries.push({
      providerId: provider.id,
      providerName: provider.displayName,
      providerType: provider.type,
      kind: snapshot.kind,
      checkedAt: snapshot.fetchedAt,
      ...(snapshot.stale ? { stale: true } : {}),
      ...(snapshot.refreshing ? { refreshing: true } : {}),
      snapshot,
    });
  }
  return entries;
}

function singleEntries(
  deps: SummaryDeps, provider: StoredProviderConfig, snapshot: ProviderUsageSnapshot,
): QuotaSummaryEntry[] {
  if (snapshot.kind === "unsupported") {
    return provider.type === "codex"
      ? [{ providerId: provider.id, providerName: provider.displayName, providerType: provider.type, kind: "unsupported", snapshot }]
      : [];
  }
  const singleAccountId = snapshot.kind === "rate-limits" ? (snapshot.accountId ?? "default") : undefined;
  const singleCooldown = singleAccountId
    ? deps.failoverCoordinator?.getPrimaryAccountCooldown("codex", provider.id, singleAccountId)
    : undefined;
  return [{
    providerId: provider.id,
    providerName: provider.displayName,
    providerType: provider.type,
    kind: snapshot.kind,
    ...(snapshot.kind === "rate-limits" && snapshot.accountId ? { accountId: snapshot.accountId } : {}),
    ...(snapshot.kind === "rate-limits" && snapshot.accountLabel ? { accountLabel: snapshot.accountLabel } : {}),
    ...(snapshot.kind === "rate-limits" && snapshot.isActive !== undefined ? { isActive: snapshot.isActive } : {}),
    ...(snapshot.kind === "rate-limits" ? { loggedIn: true } : {}),
    checkedAt: snapshot.fetchedAt,
    ...(snapshot.stale ? { stale: true } : {}),
    ...(snapshot.refreshing ? { refreshing: true } : {}),
    ...(singleCooldown ? { cooldown: singleCooldown } : {}),
    snapshot,
  }];
}

function antigravityEntries(
  deps: SummaryDeps, provider: StoredProviderConfig, accountStatus: AntigravityAccountStatus,
): QuotaSummaryEntry[] {
  if (!accountStatus.installed) {
    return [];
  }

  const seenAccountIds = new Set<string>();
  const entries: QuotaSummaryEntry[] = [];
  for (const account of accountStatus.accounts) {
    // 仅返回有效已登录槽位，过滤未登录/已失效账号并按 accountId 去重。
    if (account.loggedIn !== true || seenAccountIds.has(account.id)) continue;
    seenAccountIds.add(account.id);
    const groups = account.quota?.groups;
    const checkedAt = account.quotaCheckedAt ?? accountStatus.checkedAt;
    const cooldowns = account.cooldowns?.length
      ? account.cooldowns
      : (deps.failoverCoordinator?.getAccountCooldowns("antigravity", "antigravity", account.id) ?? []);
    const cooldown = account.cooldown
      ?? cooldowns.find((item) => item.scopeKey === "*")
      ?? cooldowns[0];
    entries.push({
      providerId: provider.id,
      providerName: provider.displayName,
      providerType: provider.type,
      kind: "antigravity",
      accountId: account.id,
      ...(account.label ? { accountLabel: account.label } : {}),
      isActive: account.isActive,
      loggedIn: true,
      ...(checkedAt ? { checkedAt } : {}),
      ...(account.stale !== undefined ? { stale: account.stale } : {}),
      ...(account.refreshing ? { refreshing: true } : {}),
      ...(cooldown ? { cooldown } : {}),
      ...(cooldowns.length > 0 ? { cooldowns } : {}),
      antigravity: {
        installed: true,
        ...(accountStatus.version ? { version: accountStatus.version } : {}),
        accountId: account.id,
        ...(account.label ? { accountLabel: account.label } : {}),
        ...(account.tierName ? { tierName: account.tierName } : {}),
        isActive: account.isActive,
        loggedIn: true,
        ...(checkedAt ? { checkedAt } : {}),
        ...(account.stale !== undefined ? { stale: account.stale } : {}),
        ...(account.refreshing ? { refreshing: true } : {}),
        ...(groups?.length ? { groups } : {}),
        ...(!groups?.length
          ? { note: "暂未获取到 Antigravity 实时额度，请点击刷新重试。" }
          : {}),
      },
    });
  }
  return entries;
}

function failed(provider: StoredProviderConfig): QuotaSummaryEntry[] {
  return [{
    providerId: provider.id,
    providerName: provider.displayName,
    providerType: provider.type,
    kind: "unsupported",
    error: "读取额度失败，请确认授权或网络后重试。",
  }];
}

async function loadProvider(
  deps: SummaryDeps, provider: StoredProviderConfig, forceRefresh: boolean, waitForRefresh = false,
): Promise<QuotaSummaryEntry[]> {
  if (provider.type === "claude-code" && deps.claudeQuotaService) {
    const source = deps.claudeQuotaService.start(provider, forceRefresh);
    const current = source.read();
    if (!forceRefresh && current.length) return current;
    await source.done;
    return source.read();
  }
  if (provider.type === "codex" || provider.type === "openai-compatible") {
    try {
      if (provider.type === "codex" && typeof deps.usageService.getCodexAccountSnapshots === "function") {
        return codexEntries(deps, provider, await deps.usageService.getCodexAccountSnapshots(provider.id, forceRefresh));
      }
      const snapshot = waitForRefresh
        ? await deps.usageService.getSnapshot(provider.id, forceRefresh, undefined, true)
        : await deps.usageService.getSnapshot(provider.id, forceRefresh);
      return singleEntries(deps, provider, snapshot);
    } catch {
      return failed(provider);
    }
  }
  if (provider.type === "antigravity") {
    if (deps.antigravityAccountService) {
      const accountStatus = deps.antigravityAccountService.ensureQuotasFresh
        ? await deps.antigravityAccountService.ensureQuotasFresh(forceRefresh, undefined, waitForRefresh)
        : (forceRefresh
            ? await deps.antigravityAccountService.refreshQuotas()
            : await deps.antigravityAccountService.getStatus(false));
      return antigravityEntries(deps, provider, accountStatus);
    }
    const status = await deps.antigravityInstaller.getStatus(false);
    const quota = status.installed && typeof deps.antigravityInstaller.getQuota === "function"
      ? await deps.antigravityInstaller.getQuota(forceRefresh)
      : undefined;
    const accountInfo = status.installed ? deps.getAntigravityAccountInfo?.() : undefined;
    return [{
      providerId: provider.id,
      providerName: provider.displayName,
      providerType: provider.type,
      kind: "antigravity",
      antigravity: {
        installed: status.installed,
        ...(status.version ? { version: status.version } : {}),
        ...(accountInfo?.tierName ? { tierName: accountInfo.tierName } : {}),
        ...(accountInfo?.accountLabel ? { accountLabel: accountInfo.accountLabel } : {}),
        ...(quota?.groups?.length ? { groups: quota.groups } : {}),
        ...(!status.installed
          ? { note: "尚未检测到 agy CLI，请先在 Provider 设置中一键安装。" }
          : !quota?.groups?.length
            ? { note: "暂未获取到 Antigravity 实时额度，请确认宿主机 agy 已登录或点击刷新重试。" }
            : {}),
      },
    }];
  }
  return [];
}

/**
 * 聚合所有已启用 Provider 的实时额度：
 * - Codex 官方与 OpenAI 兼容余额走 ProviderUsageService（60s fresh、过期后单飞后台更新）；
 * - Claude 订阅额度按 CLI 命令和主目录共用读数，按模型源分别展示；
 * - Antigravity CLI 宿主机运行时按单实例去重，并展开已登录多账号槽位（过滤未登录/无效槽位），
 *   严格把各槽位 accountId/accountLabel/tierName/isActive 与对应额度快照一一绑定；
 * - 仅在用户点击左侧栏额度入口或手动刷新时触发，后台零轮询。
 */
export async function buildProviderQuotaSummary(
  deps: Omit<ProviderQuotaSummaryDeps, "writeJson">,
  forceRefresh = false,
): Promise<{ items: QuotaSummaryEntry[]; fetchedAt: string }> {
  const fetchedAt = new Date().toISOString();
  const generation = deps.claudeQuotaService?.generation;
  const items = await Promise.all(summaryProviders(deps).map(provider => loadProvider(deps, provider, forceRefresh)));
  // 其他模型源可能在换号后才返回，汇总前丢弃旧身份的结果。
  const current = generation === deps.claudeQuotaService?.generation;
  return { items: items.flat().filter(item => current || item.providerType !== "claude-code"), fetchedAt };
}

function startSource(
  deps: SummaryDeps, provider: StoredProviderConfig, force: boolean, changed: () => void, accountId?: string,
): QuotaSourceRead {
  if (provider.type === "claude-code" && deps.claudeQuotaService) {
    return deps.claudeQuotaService.start(provider, force);
  }
  let entries: QuotaSummaryEntry[] | undefined;
  const placeholder: QuotaSummaryEntry = {
    providerId: provider.id, providerName: provider.displayName, providerType: provider.type,
    kind: provider.type === "antigravity" ? "antigravity" : provider.type === "codex" ? "rate-limits" : "balance",
    refreshing: true,
  };
  if (provider.type === "codex" && deps.usageService.startCodexAccountSnapshots) {
    try {
      const slots = deps.usageService.startCodexAccountSnapshots(provider.id, force, { accountId, changed });
      let finished = false;
      return {
        dispose: slots.dispose,
        done: slots.done.then(() => { finished = true; }, () => { entries = failed(provider); }),
        read: () => {
          if (entries) return entries;
          const items = codexEntries(deps, provider, slots.read());
          for (const item of items) {
            if (item.accountId && !item.refreshing) {
              item.retryAfterMs = deps.usageService.codexRetryAfterMs(provider.id, item.accountId);
            }
          }
          return items.length || finished || accountId ? items : [placeholder];
        },
      };
    } catch {
      return { done: Promise.resolve(), read: () => failed(provider) };
    }
  }

  const accounts = provider.type === "antigravity" ? deps.antigravityAccountService : undefined;
  const dispose = accounts?.subscribeQuotaProgress?.(id => {
    if (!accountId || accountId === id) changed();
  });
  const load = accounts && accountId
    ? accounts.refreshQuotas(accountId, "manual", true).then(status => antigravityEntries(deps, provider, status)
      .filter(item => item.accountId === accountId))
    : loadProvider(deps, provider, force, true);
  return {
    dispose,
    done: load.then(
      result => { entries = result; },
      () => { entries = failed(provider); },
    ),
    read() {
      if (entries?.[0]?.error) {
        if (!accountId) return entries;
        return [{ ...entries[0], accountId, kind: "antigravity" }];
      }
      if (accounts?.peekQuotaStatus) {
        const current = antigravityEntries(deps, provider, accounts.peekQuotaStatus())
          .filter(item => !accountId || item.accountId === accountId);
        for (const item of current) {
          // 同一账号的后续刷新不属于已完成的批次，不得让客户端对旧批次空转。
          if (entries && item.refreshing) {
            delete item.refreshing;
            if (item.antigravity) delete item.antigravity.refreshing;
          }
          if (!item.accountId || item.refreshing) continue;
          const state = accounts.quotaRetryState?.(item.accountId);
          if (state?.failed) {
            item.error = "读取额度失败，请确认授权或网络后重试。";
            item.stale = true;
          }
          if (state?.retryAfterMs) item.retryAfterMs = state.retryAfterMs;
        }
        if (current.length || entries || accountId) return current;
      }
      if (entries) return entries;
      if (provider.type === "openai-compatible") {
        const cached = deps.usageService.peekBalance?.(provider.id);
        if (cached) return singleEntries(deps, provider, cached);
      }
      return [placeholder];
    },
  };
}

export async function handleProviderQuotaSummaryRoute(
  res: http.ServerResponse,
  method: string,
  pathname: string,
  searchParams: URLSearchParams,
  deps: ProviderQuotaSummaryDeps,
): Promise<boolean> {
  if (method !== "GET" || pathname !== "/providers/usage-summary") {
    return false;
  }
  const forceRefresh = searchParams.get("refresh") === "1" || searchParams.get("refresh") === "true";
  const providerId = searchParams.get("providerId");
  const accountId = searchParams.get("accountId");
  const targeted = providerId !== null || accountId !== null;
  const follow = searchParams.has("batchId") || searchParams.has("after");
  if (searchParams.get("partial") === "1" || follow || targeted) {
    res.setHeader("Cache-Control", "no-store");
    if (targeted && (!providerId?.trim() || !accountId?.trim() || (!follow && !forceRefresh)
      || searchParams.getAll("providerId").length !== 1 || searchParams.getAll("accountId").length !== 1)) {
      deps.writeJson(res, 400, { error: "invalid_quota_target" });
      return true;
    }
    const providers = () => summaryProviders(deps).filter(p =>
      (!providerId || p.id === providerId)
      && (p.type === "codex" || p.type === "antigravity" || p.type === "openai-compatible"
        || (p.type === "claude-code" && deps.claudeQuotaService && supportsClaudeQuota(p))));
    const validTarget = () => {
      if (!providerId || !accountId) return !targeted;
      const provider = providers()[0];
      if (provider?.type === "claude-code") return accountId === "default";
      if (provider?.type === "codex") return deps.usageService.canRefreshCodexAccount?.(providerId, accountId);
      return provider?.type === "antigravity" && deps.antigravityAccountService?.canRefreshQuotaAccount?.(accountId);
    };
    if (!validTarget()) {
      deps.writeJson(res, 404, { error: "quota_account_not_found" });
      return true;
    }
    // 批次不保留 HTTP 请求对象。长轮询唤醒后复核目标与配置，不能跨模型源或账号读结果。
    const scope = () => createHash("sha256").update(JSON.stringify([
      deps.quotaScope, providerId, accountId, validTarget(), providers().map(p => [
        p.id, p.type, p.updatedAt, p.baseUrl, p.apiKey,
        ...(p.type === "claude-code" ? [deps.claudeQuotaService?.generation] : []),
      ]),
    ])).digest("hex");
    await handleQuotaBatch(res, searchParams, deps.usageService, scope, forceRefresh,
      changed => providers().map(provider => startSource(deps, provider, forceRefresh, changed, accountId ?? undefined)),
      deps.writeJson);
    return true;
  }
  const summary = await buildProviderQuotaSummary(deps, forceRefresh);
  deps.writeJson(res, 200, summary);
  return true;
}
