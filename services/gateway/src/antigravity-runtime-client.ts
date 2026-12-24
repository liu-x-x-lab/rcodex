import type { RuntimeInstance } from "./agent-resource-monitor.js";
import type { NewSessionResponse } from "@agentclientprotocol/sdk";
import type { ApprovalDecision } from "./approval.js";
import type { AcpRuntimeEvent, AcpTurnRef } from "./acp/acp-interaction-handler.js";
import {
  normalizeAcpTurnTokenUsage,
  type AcpModelOption,
  type AcpSessionModelsInfo,
} from "./acp/acp-model-catalog.js";
import { ACP_SESSION_OPEN_TIMEOUT, type AcpProcess } from "./acp/acp-process.js";
import { toAcpError } from "./acp/acp-profile.js";
import {
  AcpRuntimeClient,
  DEFAULT_ACP_MAX_PROCESSES,
  type AcpProbeHelpers,
  type AcpProbeRunOptions,
  type AcpRuntimeClientOptions,
  type AcpStartTurnInput,
  type AcpSteerTurnInput,
} from "./acp/acp-runtime-client.js";
import {
  createAntigravityProfile,
  extractAntigravityTier,
  type AntigravityAccountTierInfo,
} from "./acp/profiles/antigravity-profile.js";
import type { ProviderConfigTestResult } from "./provider-config.js";
import type { RuntimeModelOption } from "./runtime-models.js";
import type { SessionPermissionMode } from "./session.js";

export type AntigravityTurn = AcpTurnRef;
export type AntigravityModelOption = AcpModelOption;
export type AntigravityRuntimeEvent = AcpRuntimeEvent;
export type SteerTurnInput = AcpSteerTurnInput;
export type { AntigravityAccountTierInfo };

export { normalizeAcpTurnTokenUsage as normalizeAntigravityTurnTokenUsage };

const DEFAULT_ACCOUNT_ID = "default";
const MAX_SESSION_ACCOUNT_MAPPINGS = 2_000;

export interface AntigravityRuntimeClientOptions extends AcpRuntimeClientOptions {
  /** 动态读取当前激活账号槽位 ID（缺省回退 "default"）。 */
  resolveActiveAccountId?: () => string;
  /** 按账号槽位 ID 解析确定性环境覆写（优先于旧 resolveEnvOverrides）。 */
  resolveAccountEnvOverrides?: (accountId: string) => NodeJS.ProcessEnv | undefined;
}

interface AccountPoolEntry {
  accountId: string;
  client: AcpRuntimeClient;
  accountTier?: AntigravityAccountTierInfo;
}

/**
 * Antigravity CLI（ACP）多账号池化运行时客户端：
 * - 按 accountId 维护独立 AcpRuntimeClient 进程池、热待机与模型/套餐缓存；
 * - 会话通过 sessionToAccountId 固定归属到发起时的账号槽位，支持执行中无阻塞切换新激活账号；
 * - 切号后新会话、模型发现、连通性测试与默认探测立即路由至新账号槽位，互不串号污染。
 */
export class AntigravityRuntimeClient {
  readonly profile = createAntigravityProfile();
  private readonly pools = new Map<string, AccountPoolEntry>();
  private readonly sessionToAccountId = new Map<string, string>();
  private readonly listeners = new Set<(event: AcpRuntimeEvent) => void>();
  private configuredMaxProcesses: number;
  private stopped = false;

  resourceInstances(): RuntimeInstance[] {
    return [...this.pools.values()].flatMap(pool => pool.client.resourceInstances(pool.accountId));
  }

  constructor(private readonly options: AntigravityRuntimeClientOptions = {}) {
    const initial = options.maxProcesses;
    this.configuredMaxProcesses =
      typeof initial === "number" && Number.isFinite(initial) && initial >= 1
        ? Math.trunc(initial)
        : DEFAULT_ACP_MAX_PROCESSES;
  }

  private resolveActiveAccountId(): string {
    const id = this.options.resolveActiveAccountId?.().trim();
    return id || DEFAULT_ACCOUNT_ID;
  }

  private resolveEnvForAccount(accountId: string): NodeJS.ProcessEnv | undefined {
    if (this.options.resolveAccountEnvOverrides) {
      return this.options.resolveAccountEnvOverrides(accountId);
    }
    return this.options.resolveEnvOverrides?.();
  }

  private getOrCreatePoolEntry(rawAccountId?: string): AccountPoolEntry {
    const accountId = rawAccountId?.trim() || this.resolveActiveAccountId();
    const existing = this.pools.get(accountId);
    if (existing) return existing;

    let entry!: AccountPoolEntry;
    const profile = createAntigravityProfile((tier) => {
      entry.accountTier = tier;
    });
    const client = new AcpRuntimeClient(profile, {
      ...this.options,
      maxProcesses: this.configuredMaxProcesses,
      resolveEnvOverrides: () => this.resolveEnvForAccount(accountId),
    });
    client.onEvent((event) => {
      for (const listener of this.listeners) {
        listener(event);
      }
    });
    entry = { accountId, client };
    this.pools.set(accountId, entry);
    return entry;
  }

  private getEntryForSession(sessionId: string, explicitAccountId?: string): AccountPoolEntry {
    const mappedAccountId = this.sessionToAccountId.get(sessionId);
    if (mappedAccountId) {
      const existing = this.pools.get(mappedAccountId);
      if (existing) return existing;
    }
    const normalizedExplicit = explicitAccountId?.trim();
    if (normalizedExplicit) {
      return this.getOrCreatePoolEntry(normalizedExplicit);
    }
    return this.getOrCreatePoolEntry();
  }

  private bindSessionToAccount(sessionId: string, accountId: string): void {
    this.sessionToAccountId.delete(sessionId);
    this.sessionToAccountId.set(sessionId, accountId);
    if (this.sessionToAccountId.size <= MAX_SESSION_ACCOUNT_MAPPINGS) return;
    // 优先回收已结束且不再占用槽位进程的旧会话映射，保证映射表内存有界。
    for (const [sid, acctId] of this.sessionToAccountId.entries()) {
      if (this.sessionToAccountId.size <= MAX_SESSION_ACCOUNT_MAPPINGS) break;
      const pool = this.pools.get(acctId);
      if (!pool || !pool.client.hasSession(sid)) {
        this.sessionToAccountId.delete(sid);
      }
    }
    while (this.sessionToAccountId.size > MAX_SESSION_ACCOUNT_MAPPINGS) {
      const oldest = this.sessionToAccountId.keys().next().value;
      if (!oldest) break;
      this.sessionToAccountId.delete(oldest);
    }
  }

  private totalPoolProcesses(): number {
    let total = 0;
    for (const entry of this.pools.values()) {
      total += entry.client.processCount;
    }
    return total;
  }

  /** 在跨账号创建新进程前回收其他非目标池中的空闲/热待机进程，避免超出全局进程上限。 */
  private reclaimOtherIdleProcesses(targetAccountId: string): void {
    if (this.totalPoolProcesses() < this.configuredMaxProcesses) return;
    for (const [id, entry] of this.pools.entries()) {
      if (id === targetAccountId) continue;
      while (this.totalPoolProcesses() >= this.configuredMaxProcesses && entry.client.evictIdleProcess()) {
        // 继续回收直至空出名额
      }
      if (this.totalPoolProcesses() < this.configuredMaxProcesses) break;
    }
  }

  getMaxProcesses(): number {
    return this.configuredMaxProcesses;
  }

  setMaxProcesses(nextMax: number): void {
    if (typeof nextMax !== "number" || !Number.isFinite(nextMax) || nextMax < 1) return;
    this.configuredMaxProcesses = Math.trunc(nextMax);
    for (const entry of this.pools.values()) {
      entry.client.setMaxProcesses(this.configuredMaxProcesses);
    }
    const activeId = this.resolveActiveAccountId();
    for (const [id, entry] of this.pools.entries()) {
      if (id === activeId) continue;
      while (this.totalPoolProcesses() > this.configuredMaxProcesses && entry.client.evictIdleProcess()) {
        // 优先回收非激活池空闲进程
      }
    }
  }

  onEvent(listener: (event: AcpRuntimeEvent) => void): void {
    this.listeners.add(listener);
  }

  labelForModel(modelId?: string): string | undefined {
    const activeEntry = this.pools.get(this.resolveActiveAccountId());
    const fromActive = activeEntry?.client.labelForModel(modelId);
    if (fromActive) return fromActive;
    for (const entry of this.pools.values()) {
      const matched = entry.client.labelForModel(modelId);
      if (matched) return matched;
    }
    return undefined;
  }

  /** 查询指定槽位或全池是否存在正在执行的轮次。 */
  hasActiveTurn(accountId?: string): boolean {
    if (accountId !== undefined) {
      const normalized = accountId.trim() || DEFAULT_ACCOUNT_ID;
      return this.pools.get(normalized)?.client.hasActiveTurn() ?? false;
    }
    for (const entry of this.pools.values()) {
      if (entry.client.hasActiveTurn()) return true;
    }
    return false;
  }

  /** 查询指定会话当前绑定的账号槽位 ID（用于诊断与切号并发验证）。 */
  getSessionAccountId(sessionId: string): string | undefined {
    return this.sessionToAccountId.get(sessionId);
  }

  /** 返回指定或当前激活账号最近一次 ACP 会话响应中缓存的套餐等级（零额外子进程开销）。 */
  getCachedAccountTier(accountId?: string): AntigravityAccountTierInfo | undefined {
    const targetId = accountId?.trim() || this.resolveActiveAccountId();
    const tier = this.pools.get(targetId)?.accountTier;
    return tier ? { ...tier } : undefined;
  }

  async runWithProbe<T>(
    permissionMode: SessionPermissionMode | undefined,
    task: (probe: AcpProcess, helpers: AcpProbeHelpers) => Promise<T>,
    signal?: AbortSignal,
    probeOptions?: AcpProbeRunOptions,
    accountId?: string,
  ): Promise<T> {
    const targetId = accountId?.trim() || this.resolveActiveAccountId();
    const entry = this.getOrCreatePoolEntry(targetId);
    this.reclaimOtherIdleProcesses(targetId);
    return entry.client.runWithProbe(permissionMode, task, signal, probeOptions);
  }

  async testConfig(accountId?: string): Promise<ProviderConfigTestResult> {
    const entry = this.getOrCreatePoolEntry(accountId);
    this.reclaimOtherIdleProcesses(entry.accountId);
    return entry.client.testConfig();
  }

  async warmup(permissionMode?: SessionPermissionMode, accountId?: string): Promise<void> {
    if (this.stopped) return;
    const entry = this.getOrCreatePoolEntry(accountId);
    this.reclaimOtherIdleProcesses(entry.accountId);
    return entry.client.warmup(permissionMode);
  }

  async modelOptions(accountId?: string): Promise<AcpModelOption[]> {
    const entry = this.getOrCreatePoolEntry(accountId);
    this.reclaimOtherIdleProcesses(entry.accountId);
    return entry.client.modelOptions();
  }

  async discoverModels(signal: AbortSignal, accountId?: string): Promise<RuntimeModelOption[]> {
    const entry = this.getOrCreatePoolEntry(accountId);
    this.reclaimOtherIdleProcesses(entry.accountId);
    return entry.client.discoverModels(signal);
  }

  async startTurn(input: AcpStartTurnInput): Promise<void> {
    // 显式指定槽位（如导入的宿主机 CLI 会话固定绑定 default）优先；否则沿用已有映射或当前激活账号。
    const explicitAccountId = input.accountId?.trim();
    const mappedId = this.sessionToAccountId.get(input.sessionId);
    const targetId = explicitAccountId
      || (mappedId && this.pools.has(mappedId) ? mappedId : this.resolveActiveAccountId());
    const entry = this.getOrCreatePoolEntry(targetId);
    const isNewBinding = !mappedId;
    this.bindSessionToAccount(input.sessionId, entry.accountId);
    this.reclaimOtherIdleProcesses(entry.accountId);
    try {
      await entry.client.startTurn(input);
    } catch (error) {
      if (isNewBinding && !entry.client.hasSession(input.sessionId)) {
        this.sessionToAccountId.delete(input.sessionId);
      }
      throw error;
    }
  }

  async steerTurn(input: AcpSteerTurnInput): Promise<void> {
    const entry = this.getEntryForSession(input.sessionId, input.accountId);
    return entry.client.steerTurn(input);
  }

  resolvePermission(
    sessionId: string,
    turnId: string | undefined,
    requestId: string,
    decision: ApprovalDecision,
    useAlways = false,
  ): boolean {
    return this.getEntryForSession(sessionId).client.resolvePermission(
      sessionId,
      turnId,
      requestId,
      decision,
      useAlways,
    );
  }

  resolveElicitation(
    sessionId: string,
    turnId: string | undefined,
    requestId: string,
    answers: Record<string, string[]>,
    skipped: string[],
    cancel: boolean,
  ): boolean {
    return this.getEntryForSession(sessionId).client.resolveElicitation(
      sessionId,
      turnId,
      requestId,
      answers,
      skipped,
      cancel,
    );
  }

  updatePermissionMode(sessionId: string, permissionMode?: SessionPermissionMode): void {
    this.getEntryForSession(sessionId).client.updatePermissionMode(sessionId, permissionMode);
  }

  async interruptSession(sessionId: string): Promise<void> {
    const mappedId = this.sessionToAccountId.get(sessionId);
    if (mappedId) {
      await this.pools.get(mappedId)?.client.interruptSession(sessionId);
      return;
    }
    await Promise.all([...this.pools.values()].map((entry) => entry.client.interruptSession(sessionId)));
  }

  deleteSession(sessionId: string): void {
    const mappedId = this.sessionToAccountId.get(sessionId);
    this.sessionToAccountId.delete(sessionId);
    if (mappedId) {
      this.pools.get(mappedId)?.client.deleteSession(sessionId);
      return;
    }
    for (const entry of this.pools.values()) {
      entry.client.deleteSession(sessionId);
    }
  }

  /**
   * 探测宿主机或指定槽位 Antigravity CLI 当前是否已完成账号认证：
   * - 未传 envOverrides 时按目标槽位池正式探测并刷新其套餐/模型/热待机缓存；
   * - 仅传 envOverrides 未传 accountId 时按临时隔离探针运行，不污染激活槽位状态；
   * - 传入 accountId 时在对应账号池内执行探测，与其它槽位完全隔离。
   */
  async probeAuthStatus(
    envOverrides?: NodeJS.ProcessEnv,
    accountId?: string,
  ): Promise<{ loggedIn: boolean; version?: string; tierName?: string }> {
    const activeId = this.resolveActiveAccountId();
    const targetId = accountId?.trim() || activeId;
    const isAdHocIsolatedProbe = accountId === undefined && envOverrides !== undefined;
    const isActivePoolProbe = !isAdHocIsolatedProbe && targetId === activeId;
    const entry = this.getOrCreatePoolEntry(targetId);
    this.reclaimOtherIdleProcesses(targetId);

    try {
      return await entry.client.runWithProbe(
        "ask",
        async (probe, helpers) => {
          const info = await probe.initialize();
          const version = info.agentInfo?.version?.slice(0, 80);
          try {
            const result = await probe.call<
              NewSessionResponse & { models?: AcpSessionModelsInfo; _meta?: unknown }
            >(
              (agent) => agent.request("session/new", { cwd: helpers.cwd, mcpServers: [] }),
              ACP_SESSION_OPEN_TIMEOUT,
            );
            const tier = extractAntigravityTier(result._meta);
            if (!isAdHocIsolatedProbe) {
              if (tier) entry.accountTier = tier;
              helpers.recordModels(result.configOptions ?? undefined, result.models ?? undefined);
            }
            if (result.sessionId && info.agentCapabilities?.sessionCapabilities?.close != null) {
              await probe
                .call((agent) => agent.request("session/close", { sessionId: result.sessionId }), 3000)
                .catch(() => undefined);
              if (isActivePoolProbe) {
                helpers.retainWarmStandby(info);
              }
            }
            const tierName = tier?.name ?? (isAdHocIsolatedProbe ? undefined : entry.accountTier?.name);
            return {
              loggedIn: true,
              ...(version ? { version } : {}),
              ...(tierName ? { tierName } : {}),
            };
          } catch (error) {
            const mapped = toAcpError(this.profile, error, "startup");
            if (mapped.code === "auth") {
              if (!isAdHocIsolatedProbe) {
                entry.accountTier = undefined;
              }
              return { loggedIn: false, ...(version ? { version } : {}) };
            }
            throw mapped;
          }
        },
        undefined,
        envOverrides !== undefined ? { envOverrides } : undefined,
      );
    } catch (error) {
      throw toAcpError(this.profile, error, "startup");
    }
  }

  /** 通过 ACP logout RPC 登出当前或指定槽位账号，并仅回收目标槽位的热待机与空闲进程。 */
  async logout(envOverrides?: NodeJS.ProcessEnv, accountId?: string): Promise<void> {
    const activeId = this.resolveActiveAccountId();
    const targetId = accountId?.trim() || activeId;
    const isAdHocIsolated = accountId === undefined && envOverrides !== undefined;
    const entry = this.getOrCreatePoolEntry(targetId);

    if (!isAdHocIsolated && entry.client.hasActiveTurn()) {
      throw new Error("antigravity_runtime_busy");
    }
    try {
      await entry.client.runWithProbe(
        undefined,
        async (probe) => {
          await probe.initialize();
          await probe.call((agent) => agent.request("logout", {}));
        },
        undefined,
        envOverrides !== undefined ? { envOverrides } : undefined,
      );
    } catch (error) {
      throw toAcpError(this.profile, error, "failed");
    }
    if (!isAdHocIsolated) {
      this.resetAuthState(targetId);
    }
  }

  /** 重置指定或当前激活账号槽位的运行态与空闲会话绑定，不影响其他槽位在途任务。 */
  resetAuthState(accountId?: string): void {
    const targetId = accountId?.trim() || this.resolveActiveAccountId();
    const entry = this.pools.get(targetId);
    if (!entry) return;
    entry.accountTier = undefined;
    entry.client.resetIdleState();
    for (const [sid, mappedId] of this.sessionToAccountId.entries()) {
      if (mappedId === targetId && !entry.client.hasSession(sid)) {
        this.sessionToAccountId.delete(sid);
      }
    }
  }

  /** 移除账号槽位时彻底关闭其独立运行时池，释放全部关联子进程。 */
  async disposeAccount(accountId: string): Promise<void> {
    const targetId = accountId.trim() || DEFAULT_ACCOUNT_ID;
    const entry = this.pools.get(targetId);
    for (const [sid, mappedId] of this.sessionToAccountId.entries()) {
      if (mappedId === targetId) {
        this.sessionToAccountId.delete(sid);
      }
    }
    if (!entry) return;
    this.pools.delete(targetId);
    await entry.client.shutdown();
  }

  async shutdown(): Promise<void> {
    this.stopped = true;
    const entries = [...this.pools.values()];
    this.pools.clear();
    this.sessionToAccountId.clear();
    await Promise.all(entries.map((entry) => entry.client.shutdown()));
  }
}
