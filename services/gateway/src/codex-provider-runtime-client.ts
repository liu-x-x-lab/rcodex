import type { RuntimeInstance } from "./agent-resource-monitor.js";
import { EventEmitter } from "node:events";
import net from "node:net";
import { CodexAppServerClient, CodexAppServerTransientError,
  type AppServerThread, type CodexAppServerStopOptions, type CodexRequestOptions, type JsonRpcNotification, type JsonRpcRequest } from "./codex-app-server-client.js";
import { CodexNotInstalledError } from "./codex-command.js";
import { CodexProviderRuntimeConfig, formatCodexRuntimeKey, isolatedCodexEnvironment,
  parseCodexRuntimeKey, type CodexRuntimeProvider, type PreparedCodexRuntime } from "./codex-provider-runtime-config.js";
import { CodexProviderThreadIdle } from "./codex-provider-thread-idle.js";
import type { GatewayConfig } from "./config.js";
import { isProviderRuntimeEnabled, type StoredProviderConfig } from "./provider-config.js";
import { getModelReasoningPolicyRevision } from "./model-reasoning-policy.js";

const FRESH_POLICY_METHODS = new Set(["thread/start", "thread/resume", "thread/fork", "turn/start", "thread/settings/update"]);
const THREAD_LOAD_METHODS = new Set(["thread/start", "thread/resume", "thread/fork"]);
const NO_AUTO_RESUME_METHODS = new Set(["thread/resume", "thread/fork", "thread/read", "thread/items/list",
  "thread/turns/list", "thread/archive", "thread/unarchive", "thread/unsubscribe"]);
const ACTIVE_SESSION_STATUSES = new Set(["starting", "running", "waiting-approval"]);
const DEFAULT_CODEX_THREAD_IDLE_MS = 30 * 60_000;
const THREAD_UNSUBSCRIBE_TIMEOUT_MS = 5_000;

interface BoundSession {
  id: string; provider?: string; providerConfigId?: string; codexAccountId?: string;
  providerSessionId?: string; pastProviderSessionIds?: string[]; status?: string;
  workspacePath?: string; title?: string;
}
interface RuntimeEntry {
  runtimeKey: string; providerId: string; accountId?: string;
  client?: CodexAppServerClient; ready: Promise<CodexAppServerClient>;
  starting: boolean; inFlight: number; lastUsed: number; activeThreads: Set<string>;
  ephemeralThreads: Set<string>;
  loadedThreads: Set<string>; unsubscribe: Array<() => void>;
  threadIdle: CodexProviderThreadIdle; retiring?: boolean;
  policyRevision: string;
}
export interface CodexProviderRuntimeOptions {
  getProviders: () => StoredProviderConfig[];
  getProvider?: (id: string) => StoredProviderConfig | undefined;
  getSessions: () => BoundSession[];
  resolveActiveAccountId?: (providerId: string) => string | undefined;
  runtimeConfig?: {
    homePath: (runtimeKey: string) => string;
    prepare: (provider: CodexRuntimeProvider, runtimeKey?: string) => Promise<PreparedCodexRuntime>;
  };
  allocatePort?: () => Promise<number>;
  createClient?: (config: GatewayConfig, environment: Record<string, string>, provider: CodexRuntimeProvider) => CodexAppServerClient;
  refreshRuntimeConfig?: () => void;
  hasArchive?: (threadId: string) => Promise<boolean>;
  recoverArchive?: (threadId: string, providerId: string, homePath: string) => Promise<void>;
  resolveUnboundThread?: (threadId: string) => Promise<string | undefined>;
  maxInstances?: number;
  threadIdleMs?: number;
  getReasoningPolicyRevision?: () => string;
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = (server.address() as net.AddressInfo).port;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

/** 复用原客户端 API，但连接、认证与所有线程 RPC 都按 Provider ID 隔离。 */
export class CodexProviderRuntimeClient extends CodexAppServerClient {
  private readonly runtimes = new Map<string, RuntimeEntry>();
  private readonly threadOwners = new Map<string, string>();
  private readonly routerEvents = new EventEmitter().setMaxListeners(128);
  private readonly approvalOwners = new Map<string, { entry: RuntimeEntry; originalId: string | number; threadId?: string }>();
  private readonly nativeRequestIds = new Map<string, string>();
  private readonly changingProviders = new Set<string>();
  private readonly loginDeadlines = new Map<string, number>();
  private readonly awaitingRequests = new Map<string, number>();
  private readonly nonAccountReadRequests = new Map<string, number>();
  private readonly runtimeConfig: {
    homePath: (runtimeKey: string) => string;
    prepare: (provider: CodexRuntimeProvider, runtimeKey?: string) => Promise<PreparedCodexRuntime>;
  };
  private readonly maxInstances: number;
  private readonly threadIdleMs: number;
  private sequence = 0;
  private allocation: Promise<void> = Promise.resolve();

  constructor(private readonly gatewayConfig: GatewayConfig, private readonly options: CodexProviderRuntimeOptions) {
    super(gatewayConfig);
    this.runtimeConfig = options.runtimeConfig ?? new CodexProviderRuntimeConfig(gatewayConfig);
    this.maxInstances = Math.min(16, Math.max(1, options.maxInstances ?? 8));
    const idleMs = options.threadIdleMs ?? DEFAULT_CODEX_THREAD_IDLE_MS;
    this.threadIdleMs = Number.isFinite(idleMs) ? Math.min(idleMs, 2_147_483_647) : DEFAULT_CODEX_THREAD_IDLE_MS;
    this.refreshBindings();
  }

  override onNotification(listener: (message: JsonRpcNotification) => void): () => void {
    this.routerEvents.on("notification", listener);
    return () => { this.routerEvents.off("notification", listener); };
  }

  override onConnectionReady(listener: (providerConfigId?: string) => void): () => void {
    this.routerEvents.on("connection-ready", listener);
    return () => { this.routerEvents.off("connection-ready", listener); };
  }

  override onServerRequest(listener: (message: JsonRpcRequest) => void): () => void {
    this.routerEvents.on("server-request", listener);
    return () => { this.routerEvents.off("server-request", listener); };
  }

  override async start(): Promise<void> {
    if (this.gatewayConfig.codexRuntimeAvailable === false) return;
    const official = this.options.getProviders().find((p) => p.type === "codex" && isProviderRuntimeEnabled(p));
    if (official) await this.runtime(official.id);
  }

  getProviderHomePath(providerId: string, accountId?: string): string {
    return this.runtimeConfig.homePath(formatCodexRuntimeKey(providerId, accountId));
  }

  async resolveThreadProviderId(threadId: string): Promise<string | undefined> {
    this.refreshBindings();
    const id = this.threadOwners.get(threadId) ?? await this.options.resolveUnboundThread?.(threadId);
    if (id) this.bindThread(threadId, id);
    return id;
  }

  override async stop(options?: CodexAppServerStopOptions): Promise<void> {
    const entries = [...this.runtimes.values()];
    const results = await Promise.allSettled(entries.map(async (entry) => {
      entry.retiring = true;
      entry.threadIdle.reset();
      await entry.ready.catch(() => undefined);
      await this.removeEntry(entry, options);
    }));
    this.approvalOwners.clear();
    this.loginDeadlines.clear();
    if (!options?.forceKillOnTimeout) {
      const firstRejected = results.find((item): item is PromiseRejectedResult => item.status === "rejected");
      if (firstRejected) throw firstRejected.reason;
    }
  }

  override async restart(): Promise<void> {
    // 旧接口只能重启官方实例；不能再因修改一份兼容配置打断其他会话。
    await this.invalidateProvider(this.officialProvider().id);
    await this.start();
  }

  assertCanChangeProvider(providerId: string): void {
    if (this.changingProviders.has(providerId)) throw new Error("codex_provider_runtime_changing");
    const matchingEntries = [...this.runtimes.values()].filter((entry) => entry.providerId === providerId);
    const activeSession = this.options.getSessions().some((session) => session.providerConfigId === providerId
      && ["starting", "running", "waiting-approval"].includes(session.status ?? ""));
    const hasAwaiting = matchingEntries.some((entry) => (this.awaitingRequests.get(entry.runtimeKey) ?? 0) > 0)
      || (this.awaitingRequests.get(providerId) ?? 0) > 0;
    if (activeSession || hasAwaiting || matchingEntries.some((entry) => this.isBusy(entry))) {
      throw new Error("codex_provider_runtime_busy");
    }
  }

  /** 官方账号登录/退出仅需排除目标槽位上的活动会话、审批和非状态查询请求，支持多槽位独立运行互不干扰。 */
  assertCanManageOfficialAccount(providerId: string, _action: "login" | "logout", accountId?: string): void {
    if (this.changingProviders.has(providerId)) throw new Error("codex_provider_runtime_changing");
    this.provider(providerId);
    const targetAccountId = accountId?.trim() || this.options.resolveActiveAccountId?.(providerId) || "default";
    const runtimeKey = formatCodexRuntimeKey(providerId, targetAccountId);
    const entry = this.runtimes.get(runtimeKey);
    const activeSession = this.options.getSessions().some((session) => session.providerConfigId === providerId
      && (session.codexAccountId?.trim() || "default") === targetAccountId
      && ["starting", "running", "waiting-approval"].includes(session.status ?? ""));
    const hasApproval = entry ? [...this.approvalOwners.values()].some((approval) => approval.entry === entry) : false;
    if (activeSession || (this.nonAccountReadRequests.get(runtimeKey) ?? 0) > 0
      || (entry && (entry.activeThreads.size > 0 || hasApproval))) {
      throw new Error("codex_provider_runtime_busy");
    }
  }

  /** 回收指定闲置槽位进程（如非激活槽位查完额度后释放内存与端口），运行中槽位不受影响。 */
  async disposeAccountRuntime(providerId: string, accountId?: string): Promise<void> {
    const runtimeKey = formatCodexRuntimeKey(providerId, accountId);
    const entry = this.runtimes.get(runtimeKey);
    if (!entry || this.isBusy(entry)) return;
    await this.removeEntry(entry);
  }

  async invalidateProvider(providerId: string): Promise<void> {
    this.assertCanChangeProvider(providerId);
    this.changingProviders.add(providerId);
    try {
      const entries = [...this.runtimes.values()].filter((entry) => entry.providerId === providerId);
      await Promise.all(entries.map((entry) => this.removeEntry(entry)));
    } finally { this.changingProviders.delete(providerId); }
  }

  async withProviderMutation<T>(providerId: string, operation: () => T | Promise<T>): Promise<T> {
    if (this.changingProviders.has(providerId)) throw new Error("codex_provider_runtime_changing");
    this.assertCanChangeProvider(providerId);
    this.changingProviders.add(providerId);
    try {
      return await operation();
    } finally {
      const entries = [...this.runtimes.values()].filter((entry) => entry.providerId === providerId);
      try { await Promise.all(entries.map((entry) => this.removeEntry(entry))); }
      finally { this.changingProviders.delete(providerId); }
    }
  }

  override async request<TResponse>(method: string, params: Record<string, unknown>, options: CodexRequestOptions = {}): Promise<TResponse> {
    if (options.signal?.aborted) throw new CodexAppServerTransientError("cancelled", "Codex 请求已取消");
    const startedAt = Date.now();
    const timeoutMs = Math.min(300_000, Math.max(1, options.timeoutMs ?? this.gatewayConfig.codexAppServerRequestTimeoutMs ?? 60_000));
    const remaining = () => {
      if (options.signal?.aborted) throw new CodexAppServerTransientError("cancelled", "Codex 请求已取消");
      const budget = timeoutMs - (Date.now() - startedAt);
      if (budget <= 0) throw new CodexAppServerTransientError("timeout", `Codex 请求超时：${method}`);
      return budget;
    };
    const threadId = typeof params.threadId === "string" ? params.threadId : undefined;
    let providerId = typeof params.providerConfigId === "string" ? params.providerConfigId : undefined;
    const requestedAccountId = typeof params.codexAccountId === "string" && params.codexAccountId.trim()
      ? params.codexAccountId.trim()
      : undefined;
    let runtimeKey: string;
    if (threadId) {
      let owner = this.threadOwners.get(threadId);
      if (!owner) { this.refreshBindings(); owner = this.threadOwners.get(threadId); }
      if (!owner && this.options.resolveUnboundThread) owner = await this.waitWithinBudget(
        this.options.resolveUnboundThread(threadId), remaining(), options.signal);
      if (!owner) throw new Error("codex_thread_provider_unknown");
      const parsedOwner = parseCodexRuntimeKey(owner);
      if (providerId && parsedOwner.providerId !== providerId) throw new Error("codex_thread_provider_mismatch");
      if (
        requestedAccountId
        && (parsedOwner.accountId ?? "default") !== (requestedAccountId === "default" ? "default" : requestedAccountId)
      ) {
        throw new Error("codex_thread_provider_mismatch");
      }
      providerId = parsedOwner.providerId;
      runtimeKey = owner;
      this.bindThread(threadId, owner);
    } else {
      if (!providerId && typeof params.modelProvider === "string") {
        providerId = this.options.getProviders().find((p) => (p.type === "codex" || p.type === "openai-compatible")
          && p.providerName === params.modelProvider)?.id;
        if (!providerId) throw new Error("session_provider_config_missing");
      }
      providerId ??= this.officialProvider().id;
      const targetProvider = this.provider(providerId);
      const effectiveAccountId = targetProvider.type === "codex"
        ? (requestedAccountId ?? this.options.resolveActiveAccountId?.(providerId) ?? "default")
        : undefined;
      runtimeKey = formatCodexRuntimeKey(providerId, effectiveAccountId);
    }
    const provider = this.provider(providerId);
    const startupBudget = remaining();
    const isAccountRead = method === "account/read";
    this.awaitingRequests.set(runtimeKey, (this.awaitingRequests.get(runtimeKey) ?? 0) + 1);
    if (!isAccountRead) this.nonAccountReadRequests.set(runtimeKey, (this.nonAccountReadRequests.get(runtimeKey) ?? 0) + 1);
    let entry: RuntimeEntry;
    try { entry = await this.waitWithinBudget(this.runtime(runtimeKey, FRESH_POLICY_METHODS.has(method)), startupBudget, options.signal); }
    catch (error) {
      this.releaseAwaitingRequest(runtimeKey);
      if (!isAccountRead) this.releaseNonAccountReadRequest(runtimeKey);
      throw error;
    }
    if (options.signal?.aborted) {
      this.releaseAwaitingRequest(runtimeKey);
      if (!isAccountRead) this.releaseNonAccountReadRequest(runtimeKey);
      throw new CodexAppServerTransientError("cancelled", "Codex 请求已取消");
    }
    if (this.runtimes.get(runtimeKey) !== entry
      || (FRESH_POLICY_METHODS.has(method) && entry.policyRevision !== this.reasoningPolicyRevision())) {
      this.releaseAwaitingRequest(runtimeKey);
      if (!isAccountRead) this.releaseNonAccountReadRequest(runtimeKey);
      throw this.reasoningUpdatePending();
    }
    const routed = { ...params };
    delete routed.providerConfigId;
    delete routed.codexAccountId;
    const loadsThread = THREAD_LOAD_METHODS.has(method);
    const autoResume = !NO_AUTO_RESUME_METHODS.has(method);
    if (loadsThread) routed.modelProvider = provider.providerName;
    entry.inFlight++;
    entry.lastUsed = Date.now();
    let usingThread = false;
    let markedActive = false;
    try {
      if (threadId && (autoResume || loadsThread || method === "thread/unsubscribe")) {
        const closing = entry.threadIdle.closingThreads.get(threadId);
        // 已发出的退订不能与新回合并行；等它收尾后再判断是否要恢复线程。
        if (closing) await this.waitWithinBudget(closing, remaining(), options.signal);
        if (entry.retiring) throw new CodexAppServerTransientError("disconnected", "Codex 实例正在关闭");
        entry.threadIdle.beginRequest(threadId);
        usingThread = true;
      }
      if (threadId && loadsThread && !autoResume) {
        if (this.options.recoverArchive) await this.waitWithinBudget(
          this.options.recoverArchive(threadId, providerId, this.runtimeConfig.homePath(runtimeKey)), remaining(), options.signal);
      }
      // 空闲实例被回收后，仅重连是不够的：执行类 RPC 前先恢复它自己的线程。
      if (threadId && autoResume && !entry.loadedThreads.has(threadId)) {
        if (this.options.recoverArchive) await this.waitWithinBudget(
          this.options.recoverArchive(threadId, providerId, this.runtimeConfig.homePath(runtimeKey)), remaining(), options.signal);
        await entry.client!.resumeThread(threadId, { modelProvider: provider.providerName },
          { ...options, timeoutMs: remaining() });
        entry.loadedThreads.add(threadId);
      }
      if (threadId && (method === "turn/start" || method === "turn/steer") && !entry.activeThreads.has(threadId)) {
        entry.activeThreads.add(threadId);
        markedActive = true;
      }
      const response = await entry.client!.request<TResponse>(method, routed,
        { ...options, timeoutMs: remaining() });
      const resultThread = (response as { thread?: AppServerThread } | undefined)?.thread;
      if (method === "account/login/start") this.loginDeadlines.set(runtimeKey, Date.now() + 10 * 60 * 1000);
      if (method === "account/login/cancel" || method === "account/logout") this.loginDeadlines.delete(runtimeKey);
      if (method === "account/read" && (response as { account?: unknown } | undefined)?.account) this.loginDeadlines.delete(runtimeKey);
      if (resultThread?.id) {
        this.bindThread(resultThread.id, runtimeKey);
        if (method === "thread/start" && params.ephemeral === true) entry.ephemeralThreads.add(resultThread.id);
        if (loadsThread) {
          entry.loadedThreads.add(resultThread.id);
          this.scheduleThreadIdleClose(entry, resultThread.id);
        }
      }
      if (threadId && method === "thread/unsubscribe") this.forgetThread(entry, threadId);
      return response;
    } catch (error) {
      if (threadId && markedActive && (!(error instanceof CodexAppServerTransientError) || !error.requestSent)) {
        entry.activeThreads.delete(threadId);
      }
      throw error;
    } finally {
      if (threadId && usingThread) {
        entry.threadIdle.endRequest(threadId);
        this.scheduleThreadIdleClose(entry, threadId);
      }
      entry.inFlight--;
      entry.lastUsed = Date.now();
      this.releaseAwaitingRequest(runtimeKey);
      if (!isAccountRead) this.releaseNonAccountReadRequest(runtimeKey);
    }
  }

  override async respond(requestId: string | number, result: Record<string, unknown>): Promise<void> {
    const approval = typeof requestId === "string" ? this.approvalOwners.get(requestId) : undefined;
    if (!approval?.entry.client) throw new Error("codex_approval_provider_unknown");
    await approval.entry.client.respond(approval.originalId, result);
    this.clearApprovalOwner(String(requestId));
  }

  override async listThreads(maxThreads = Number.POSITIVE_INFINITY): Promise<AppServerThread[]> {
    this.refreshBindings();
    const limit = Math.max(1, maxThreads);
    const threads = new Map<string, AppServerThread>();
    // 只读取已经启动的实例，不因历史列表请求拉起全部 65 份配置。
    for (const entry of this.runtimes.values()) {
      if (entry.starting || !entry.client) continue;
      for (const thread of await entry.client.listThreads(limit - threads.size)) {
        this.bindThread(thread.id, entry.runtimeKey);
        threads.set(thread.id, thread);
        if (threads.size >= limit) return [...threads.values()];
      }
    }
    for (const session of this.options.getSessions()) {
      if (threads.size >= limit) break;
      if ((session.provider ?? "codex") !== "codex" || !session.providerConfigId) continue;
      const config = this.options.getProviders().find((p) => p.id === session.providerConfigId);
      if (!config || !isProviderRuntimeEnabled(config)) continue;
      const id = session.providerSessionId || session.id;
      if (!threads.has(id) && (!this.options.hasArchive || await this.options.hasArchive(id))) {
        threads.set(id, { id, preview: session.title, cwd: session.workspacePath });
      }
    }
    return [...threads.values()];
  }

  override getRequestDiagnostics() {
    const snapshots = [...this.runtimes.entries()].map(([id, entry]) => ({ id, diagnostics: entry.client?.getRequestDiagnostics() }));
    return { connected: snapshots.some((s) => s.diagnostics?.connected),
      pendingCount: snapshots.reduce((count, s) => count + (s.diagnostics?.pendingCount ?? 0), 0),
      requests: snapshots.flatMap((s) => (s.diagnostics?.requests ?? []).map((r) => ({ ...r, id: `${s.id}:${r.id}` }))).slice(0, 20) };
  }

  private provider(id: string): CodexRuntimeProvider {
    const provider = this.options.getProvider ? this.options.getProvider(id) : this.options.getProviders().find((p) => p.id === id);
    if (!provider || (provider.type !== "codex" && provider.type !== "openai-compatible")) throw new Error("session_provider_config_missing");
    if (!isProviderRuntimeEnabled(provider)) throw new Error("session_provider_config_disabled");
    return provider;
  }

  private officialProvider(): CodexRuntimeProvider {
    const provider = this.options.getProviders().find((p) => p.type === "codex");
    if (!provider) throw new Error("official_codex_provider_missing");
    return this.provider(provider.id);
  }

  private refreshBindings(): void {
    for (const session of this.options.getSessions()) {
      if ((session.provider ?? "codex") !== "codex" || !session.providerConfigId) continue;
      const key = formatCodexRuntimeKey(session.providerConfigId, session.codexAccountId);
      this.bindThread(session.providerSessionId || session.id, key);
      for (const id of session.pastProviderSessionIds ?? []) this.bindThread(id, key);
    }
  }

  private bindThread(threadId: string, runtimeKey: string): void {
    const owner = this.threadOwners.get(threadId);
    if (owner && owner !== runtimeKey) throw new Error("codex_thread_provider_mismatch");
    this.threadOwners.set(threadId, runtimeKey);
  }

  resourceInstances(): RuntimeInstance[] {
    return [...this.runtimes.values()].map(entry => {
      const pid = entry.client?.ownedProcessId;
      const busy = () => !!(entry.retiring || this.isBusy(entry) || !pid || entry.client?.getRequestDiagnostics().pendingCount);
      return { instanceId: "codex:" + entry.runtimeKey, provider: "codex", providerId: entry.providerId,
        accountId: entry.accountId, kind: "shared_runtime", owner: entry, pid: pid ?? null,
        startedAt: entry.client?.ownedProcessStartedAt, busy: busy(), idleSince: entry.lastUsed, threads: entry.loadedThreads,
        release: async () => {
          if (this.runtimes.get(entry.runtimeKey) !== entry || busy() || pid !== entry.client?.ownedProcessId) return false;
          await this.removeEntry(entry);
          return true;
        } };
    });
  }

  private isBusy(entry: RuntimeEntry): boolean {
    return entry.starting || entry.inFlight > 0 || entry.activeThreads.size > 0
      || (this.awaitingRequests.get(entry.runtimeKey) ?? 0) > 0
      || (this.loginDeadlines.get(entry.runtimeKey) ?? 0) > Date.now()
      || [...this.approvalOwners.values()].some((approval) => approval.entry === entry);
  }

  private async waitWithinBudget<T>(operation: Promise<T>, timeoutMs: number, signal?: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new CodexAppServerTransientError("timeout", "Codex 请求等待超时")), timeoutMs);
      timer.unref();
      const abort = () => finish(new CodexAppServerTransientError("cancelled", "Codex 请求已取消"));
      let settled = false;
      const finish = (error?: unknown, value?: T) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal?.removeEventListener("abort", abort);
        if (error) reject(error); else resolve(value!);
      };
      signal?.addEventListener("abort", abort, { once: true });
      operation.then((value) => finish(undefined, value), (error) => finish(error));
      if (signal?.aborted) abort();
    });
  }

  private reasoningPolicyRevision(): string {
    return this.options.getReasoningPolicyRevision?.() ?? getModelReasoningPolicyRevision("codex");
  }

  private reasoningUpdatePending(): CodexAppServerTransientError {
    return new CodexAppServerTransientError("overloaded", "codex_model_reasoning_update_pending: 模型推理级别正在应用，请在当前任务结束后重试。");
  }

  private policyUpdateBlocked(entry: RuntimeEntry): boolean {
    // 排队的新请求可以共同等待单飞刷新；执行、审批和账号授权不能被重建打断。
    return entry.starting || entry.inFlight > 0 || entry.activeThreads.size > 0
      || (this.loginDeadlines.get(entry.runtimeKey) ?? 0) > Date.now()
      || [...this.approvalOwners.values()].some((approval) => approval.entry === entry);
  }

  private async runtime(runtimeKey: string, requireFreshPolicy = false): Promise<RuntimeEntry> {
    const { providerId, accountId } = parseCodexRuntimeKey(runtimeKey);
    if (this.changingProviders.has(providerId)) throw new CodexAppServerTransientError("overloaded", "codex_provider_runtime_changing");
    const provider = this.provider(providerId);
    const existing = this.runtimes.get(runtimeKey);
    if (existing) {
      if (existing.retiring) throw new CodexAppServerTransientError("disconnected", "Codex 实例正在关闭");
      await existing.ready;
      const stale = existing.policyRevision !== this.reasoningPolicyRevision();
      if (!stale || this.policyUpdateBlocked(existing)) {
        if (stale && requireFreshPolicy) throw this.reasoningUpdatePending();
        if (!existing.client?.getRequestDiagnostics().connected) {
          existing.threadIdle.reset();
          existing.loadedThreads.clear();
          await existing.client?.start();
        }
        return existing;
      }
    }
    // 只串行化名额预留/回收；不同 Provider 或账号槽位的进程握手可以并行。
    let release!: () => void;
    const previous = this.allocation;
    this.allocation = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    let entry: RuntimeEntry;
    try {
      if (this.changingProviders.has(providerId)) throw new CodexAppServerTransientError("overloaded", "codex_provider_runtime_changing");
      let raced = this.runtimes.get(runtimeKey);
      if (raced && raced.policyRevision !== this.reasoningPolicyRevision()) {
        if (this.policyUpdateBlocked(raced)) {
          if (requireFreshPolicy) throw this.reasoningUpdatePending();
        } else {
          await this.removeEntry(raced);
          raced = undefined;
        }
      }
      if (raced) entry = raced;
      else {
        if (this.runtimes.size >= this.maxInstances) {
          const idle = [...this.runtimes.values()].filter((candidate) => !this.isBusy(candidate))
            .sort((a, b) => a.lastUsed - b.lastUsed)[0];
          if (!idle) throw new CodexAppServerTransientError("overloaded", "codex_provider_runtime_capacity");
          await this.removeEntry(idle);
        }
        entry = { runtimeKey, providerId, ...(accountId ? { accountId } : {}), starting: true, inFlight: 0,
          lastUsed: Date.now(), activeThreads: new Set(), ephemeralThreads: new Set(), loadedThreads: new Set(), unsubscribe: [],
          threadIdle: new CodexProviderThreadIdle(),
          policyRevision: this.reasoningPolicyRevision(), ready: undefined as unknown as Promise<CodexAppServerClient> };
        this.runtimes.set(runtimeKey, entry);
        entry.ready = this.createRuntime(entry, this.provider(providerId)).catch(async (error) => {
          await this.removeEntry(entry); throw error;
        }).finally(() => { entry.starting = false; });
      }
    } finally { release(); }
    await entry.ready;
    return entry;
  }

  private isRuntimeUnavailable(): boolean {
    return this.gatewayConfig.codexRuntimeAvailable === false;
  }

  private async createRuntime(entry: RuntimeEntry, provider: CodexRuntimeProvider): Promise<CodexAppServerClient> {
    if (this.isRuntimeUnavailable()) {
      this.options.refreshRuntimeConfig?.();
      if (this.isRuntimeUnavailable()) {
        throw new CodexNotInstalledError();
      }
    }
    const prepared: PreparedCodexRuntime = await this.runtimeConfig.prepare(provider, entry.runtimeKey);
    // 只有首份官方配置的 default 槽位优先使用固定健康检查端口；若被残留孤儿/其他实例占用则回退至空闲回环端口。
    const primaryOfficialId = this.options.getProviders().find((item) => item.type === "codex")?.id;
    const preferFixedPort = entry.runtimeKey === primaryOfficialId && this.gatewayConfig.codexAppServerPort > 0;
    const port = preferFixedPort
      ? this.gatewayConfig.codexAppServerPort : await (this.options.allocatePort ?? freePort)();
    try {
      return await this.startIsolatedClient(entry, provider, prepared, port);
    } catch (error) {
      if (preferFixedPort && error instanceof Error && error.message === "codex_provider_port_in_use") {
        const fallbackPort = await (this.options.allocatePort ?? freePort)();
        if (fallbackPort !== port) {
          console.warn(
            `[codex-provider] 默认端口 ${port} 已被占用，自动回退至空闲回环端口 ${fallbackPort}（runtimeKey=${entry.runtimeKey}）`,
          );
          return await this.startIsolatedClient(entry, provider, prepared, fallbackPort);
        }
      }
      if (!isMissingCodexExecutableError(error)) {
        throw error;
      }
      const previousCommand = this.gatewayConfig.codexCommand;
      const previousArgs = JSON.stringify(this.gatewayConfig.codexCommandArgs ?? []);
      this.options.refreshRuntimeConfig?.();
      const commandChanged = !this.isRuntimeUnavailable()
        && (
          this.gatewayConfig.codexCommand !== previousCommand
          || JSON.stringify(this.gatewayConfig.codexCommandArgs ?? []) !== previousArgs
        );
      if (!commandChanged) {
        throw new CodexNotInstalledError();
      }
      return this.startIsolatedClient(entry, provider, prepared, port);
    }
  }

  private async startIsolatedClient(
    entry: RuntimeEntry,
    provider: CodexRuntimeProvider,
    prepared: PreparedCodexRuntime,
    port: number,
  ): Promise<CodexAppServerClient> {
    const config = { ...this.gatewayConfig, codexAppServerPort: port, codexConfigPath: prepared.configPath,
      codexCommandArgs: [...(this.gatewayConfig.codexCommandArgs ?? []), ...prepared.commandOverrides] };
    const client = this.options.createClient?.(config, prepared.environment, provider)
      ?? new CodexAppServerClient(config, prepared.environment, { isolated: true,
        environment: isolatedCodexEnvironment(process.env, prepared.environment) });
    entry.client = client;
    if (typeof client.onConnectionReady === "function") {
      entry.unsubscribe.push(client.onConnectionReady(() => {
        entry.threadIdle.reset();
        for (const id of entry.ephemeralThreads) this.forgetThread(entry, id);
        entry.loadedThreads.clear();
        this.routerEvents.emit("connection-ready", provider.id);
      }));
    }
    entry.unsubscribe.push(client.onNotification((message) => this.receiveNotification(entry, message)));
    entry.unsubscribe.push(client.onServerRequest((message) => {
      if (this.approvalOwners.size >= this.maxInstances * 128) {
        void client.stop();
        return;
      }
      const id = `codex:${entry.runtimeKey}:${++this.sequence}`;
      const threadId = typeof message.params?.threadId === "string" ? message.params.threadId : undefined;
      if (threadId) entry.threadIdle.cancel(threadId);
      this.approvalOwners.set(id, { entry, originalId: message.id, threadId });
      // 已回应但未收到 resolved 的历史关联有上限，活动请求仍由 approvalOwners 保护。
      if (this.nativeRequestIds.size >= this.maxInstances * 128) {
        for (const [key, mapped] of this.nativeRequestIds) {
          if (!this.approvalOwners.has(mapped)) { this.nativeRequestIds.delete(key); break; }
        }
      }
      this.nativeRequestIds.set(JSON.stringify([entry.runtimeKey, message.id]), id);
      this.routerEvents.emit("server-request", { ...message, id });
    }));
    try {
      await client.start();
      return client;
    } catch (error) {
      entry.unsubscribe.splice(0).forEach((unsubscribe) => unsubscribe());
      entry.client = undefined;
      await client.stop().catch(() => undefined);
      throw error;
    }
  }

  private receiveNotification(entry: RuntimeEntry, message: JsonRpcNotification): void {
    if (message.method === "serverRequest/resolved") {
      const key = JSON.stringify([entry.runtimeKey, message.params?.requestId]);
      const routedId = this.nativeRequestIds.get(key);
      if (routedId) {
        message = { ...message, params: { ...message.params, requestId: routedId } };
        this.nativeRequestIds.delete(key);
        this.clearApprovalOwner(routedId);
      }
    }
    if (message.method === "account/login/completed") this.loginDeadlines.delete(entry.runtimeKey);
    const thread = message.params?.thread as AppServerThread | undefined;
    const threadId = typeof message.params?.threadId === "string" ? message.params.threadId : thread?.id;
    if (threadId) {
      // 临时线程退订后仍可能收到关闭事件，不能再为其建立永久归属。
      if (message.method !== "thread/closed" || this.threadOwners.has(threadId)) {
        try { this.bindThread(threadId, entry.runtimeKey); } catch { return; }
      }
      if (message.method === "turn/started") {
        entry.threadIdle.cancel(threadId);
        entry.loadedThreads.add(threadId);
        entry.activeThreads.add(threadId);
      }
      if (message.method === "turn/completed"
        || (message.method === "thread/status/changed" && (message.params?.status as { type?: string })?.type === "idle")) {
        entry.activeThreads.delete(threadId);
        this.scheduleThreadIdleClose(entry, threadId);
      }
      if (message.method === "thread/closed") this.forgetThread(entry, threadId);
      if (message.method === "thread/started") entry.loadedThreads.add(threadId);
    }
    if (message.method.startsWith("account/") && this.options.getProviders().find((p) => p.id === entry.providerId)?.type !== "codex") return;
    this.routerEvents.emit("notification", {
      ...message,
      params: {
        ...message.params,
        providerConfigId: entry.providerId,
        ...(entry.accountId ? { codexAccountId: entry.accountId } : {}),
      },
    });
  }

  private async removeEntry(entry: RuntimeEntry, options?: CodexAppServerStopOptions): Promise<void> {
    // 确认自有进程退出后才释放名额；停止失败不能丢失 PID 跟踪或复用端口。
    entry.retiring = true;
    entry.threadIdle.reset();
    try { await entry.client?.stop(options); }
    catch (error) { entry.retiring = false; throw error; }
    for (const id of entry.ephemeralThreads) this.forgetThread(entry, id);
    if (this.runtimes.get(entry.runtimeKey) === entry) this.runtimes.delete(entry.runtimeKey);
    entry.unsubscribe.splice(0).forEach((unsubscribe) => unsubscribe());
    for (const [id, approval] of this.approvalOwners) if (approval.entry === entry) this.approvalOwners.delete(id);
    for (const [key] of this.nativeRequestIds) {
      if (JSON.parse(key)[0] === entry.runtimeKey) this.nativeRequestIds.delete(key);
    }
    this.loginDeadlines.delete(entry.runtimeKey);
  }

  private clearApprovalOwner(id: string): void {
    const approval = this.approvalOwners.get(id);
    if (!approval) return;
    this.approvalOwners.delete(id);
    const { entry, threadId } = approval;
    if (threadId) this.scheduleThreadIdleClose(entry, threadId);
  }

  private forgetThread(entry: RuntimeEntry, threadId: string): void {
    entry.threadIdle.cancel(threadId);
    // 只有临时线程不支持恢复；普通线程仍需保留账号绑定。
    if (entry.ephemeralThreads.delete(threadId) && this.threadOwners.get(threadId) === entry.runtimeKey)
      this.threadOwners.delete(threadId);
    entry.loadedThreads.delete(threadId);
    entry.activeThreads.delete(threadId);
  }

  private scheduleThreadIdleClose(entry: RuntimeEntry, threadId: string): void {
    if (entry.retiring || !entry.loadedThreads.has(threadId) || entry.activeThreads.has(threadId)) return;
    entry.threadIdle.schedule(threadId, this.threadIdleMs, (epoch) => this.closeIdleThread(entry, threadId, epoch));
  }

  private closeIdleThread(entry: RuntimeEntry, threadId: string, epoch: number): void {
    const { client, threadIdle } = entry;
    if (entry.retiring || this.runtimes.get(entry.runtimeKey) !== entry || !client?.getRequestDiagnostics().connected
      || !threadIdle.isCurrent(threadId, epoch) || !entry.loadedThreads.has(threadId)
      || entry.activeThreads.has(threadId) || threadIdle.isInUse(threadId)) return;
    const hasPendingApproval = [...this.approvalOwners.values()].some((approval) =>
      approval.entry === entry && (!approval.threadId || approval.threadId === threadId));
    const hasActiveSession = this.options.getSessions().some((session) =>
      (session.provider ?? "codex") === "codex" && (session.providerSessionId || session.id) === threadId
      && ACTIVE_SESSION_STATUSES.has(session.status ?? ""));
    if (hasPendingApproval || hasActiveSession) {
      this.scheduleThreadIdleClose(entry, threadId);
      return;
    }
    const closing = client.request("thread/unsubscribe", { threadId }, { timeoutMs: THREAD_UNSUBSCRIBE_TIMEOUT_MS })
      .then(() => true, (error: unknown) => error instanceof CodexAppServerTransientError && error.requestSent)
      .then((released) => {
        if (threadIdle.closingThreads.get(threadId) !== closing) return;
        threadIdle.closingThreads.delete(threadId);
        if (!threadIdle.isCurrent(threadId, epoch) || entry.activeThreads.has(threadId)) return;
        // 已发送却未收到确认时也视为可能退订，下一次执行先恢复线程。
        if (released) this.forgetThread(entry, threadId);
        else this.scheduleThreadIdleClose(entry, threadId);
      });
    threadIdle.closingThreads.set(threadId, closing);
  }

  private releaseAwaitingRequest(runtimeKey: string): void {
    const count = (this.awaitingRequests.get(runtimeKey) ?? 1) - 1;
    if (count > 0) this.awaitingRequests.set(runtimeKey, count);
    else this.awaitingRequests.delete(runtimeKey);
  }

  private releaseNonAccountReadRequest(runtimeKey: string): void {
    const count = (this.nonAccountReadRequests.get(runtimeKey) ?? 1) - 1;
    if (count > 0) this.nonAccountReadRequests.set(runtimeKey, count);
    else this.nonAccountReadRequests.delete(runtimeKey);
  }
}

function isMissingCodexExecutableError(error: unknown): boolean {
  if (error instanceof CodexNotInstalledError) return true;
  if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /\bENOENT\b|系统找不到指定的路径|系统找不到指定的文件|is not recognized as an internal or external command/i.test(message);
}
