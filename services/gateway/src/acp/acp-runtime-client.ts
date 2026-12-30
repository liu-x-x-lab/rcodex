import type { RuntimeInstance } from "../agent-resource-monitor.js";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import type {
  CreateElicitationRequest,
  InitializeResponse,
  McpServer,
  NewSessionResponse,
  RequestPermissionRequest,
  SessionConfigOption,
  SessionNotification,
} from "@agentclientprotocol/sdk";
import type { ApprovalDecision } from "../approval.js";
import type { PlatformSpawn } from "../platform-command.js";
import type { ProviderConfigTestResult } from "../provider-config.js";
import type { RuntimeModelOption } from "../runtime-models.js";
import type { SessionAttachment, SessionPermissionMode, SessionReasoningEffort } from "../session.js";
import {
  expireAcpTurnInteractions,
  handleAcpElicitationRequest,
  handleAcpPermissionRequest,
  resolvePendingAcpElicitation,
  resolvePendingAcpPermission,
  type AcpActiveTurnState,
  type AcpRuntimeEvent,
  type AcpTurnRef,
} from "./acp-interaction-handler.js";
import {
  buildAcpPromptContent,
  cloneAcpModelOptions,
  currentConfigValue,
  modelOptionsFromConfig,
  modelOptionsFromSessionResult,
  resolveEffectiveAcpModel,
  type AcpModelOption,
  type AcpSessionModelsInfo,
} from "./acp-model-catalog.js";
import { AcpOutputProjector } from "./acp-output-projector.js";
import { ACP_SESSION_OPEN_TIMEOUT, AcpProcess, cancelPermission } from "./acp-process.js";
import { AcpError, createAcpError, toAcpError, type AcpAgentProfile } from "./acp-profile.js";
import {
  applyAcpModel,
  applyAcpPermissionMode,
  applyAcpReasoningEffort,
  openAcpSession,
  type AcpSessionSlot,
} from "./acp-session-config.js";
import { cancelAcpTurnBounded, drainAcpTurns } from "./acp-turn-cancellation.js";
import { handleAcpSessionNotification, runAcpTurn } from "./acp-turn-executor.js";

const MODEL_OPTIONS_TTL_MS = 30 * 60_000;
const MODEL_OPTIONS_RETRY_MS = 30_000;
const WARM_STANDBY_IDLE_MS = 10 * 60_000;
const DEFAULT_ACP_IDLE_MS = 30 * 60_000;
export const DEFAULT_ACP_MAX_PROCESSES = 16;

interface WarmStandby {
  process: AcpProcess;
  info: InitializeResponse;
  permissionMode: SessionPermissionMode;
  timer: NodeJS.Timeout;
}

export interface AcpRuntimeClientOptions {
  command?: string;
  cwd?: string;
  spawn?: PlatformSpawn;
  maxProcesses?: number;
  maxIdleSlots?: number;
  idleMs?: number;
  warmStandbyIdleMs?: number;
  autoReplenishWarmStandby?: boolean;
  approvalMs?: number;
  interruptMs?: number;
  hardKillGraceMs?: number;
  shutdownGraceMs?: number;
  /** 动态解析拉起 ACP 子进程时注入的白名单环境变量覆写（如切换激活账号目录）。 */
  resolveEnvOverrides?: () => NodeJS.ProcessEnv | undefined;
}

export interface AcpProbeRunOptions {
  /** 显式传入此次探针使用的环境变量覆写；传入 `{}` 表示显式按宿主机环境执行隔离探针。 */
  envOverrides?: NodeJS.ProcessEnv;
}

export interface AcpStartTurnInput {
  sessionId: string;
  providerConfigId: string;
  providerSessionId?: string;
  /** 可选指定多账号运行时槽位 ID（如导入宿主机 CLI 会话固定绑定 "default"）。 */
  accountId?: string;
  cwd: string;
  prompt: string;
  attachments?: SessionAttachment[];
  model?: string;
  reasoningEffort?: SessionReasoningEffort;
  permissionMode?: SessionPermissionMode;
  mcpServers?: McpServer[];
  onBind?(turn: AcpTurnRef): Promise<void>;
  onSessionUpdate?(): void;
  onReady(turn: AcpTurnRef): void;
}

export interface AcpSteerTurnInput {
  sessionId: string;
  providerConfigId: string;
  providerSessionId: string;
  accountId?: string;
  cwd: string;
  prompt: string;
  attachments?: SessionAttachment[];
  model?: string;
  reasoningEffort?: SessionReasoningEffort;
  permissionMode?: SessionPermissionMode;
  mcpServers?: McpServer[];
  /** 旧轮次已发出取消后通知调用方，便于后续失败时收敛会话终态。 */
  onCancelled?(): void;
  onSessionUpdate?(): void;
  onReady(turn: AcpTurnRef): void;
}

export interface AcpProbeHelpers {
  cwd: string;
  recordModels(configOptions?: SessionConfigOption[], modelsInfo?: AcpSessionModelsInfo): void;
  retainWarmStandby(info: InitializeResponse): boolean;
}

/**
 * 通用 ACP 运行时客户端：按 AcpAgentProfile 管理进程池、热待机、模型目录缓存、
 * 会话轮次、运行中插话、权限审批与可选 elicitation 结构化问答。
 */
export class AcpRuntimeClient {
  private readonly slots = new Map<string, AcpSessionSlot>();
  private readonly listeners = new Set<(event: AcpRuntimeEvent) => void>();
  private readonly probes = new Set<AcpProcess>();
  private readonly idleSince = new WeakMap<object, number>();
  private warmStandby?: WarmStandby;
  private warmStandbyInFlight?: Promise<void>;
  private modelOptionsCache?: { expiresAt: number; retryAt: number; models: AcpModelOption[] };
  private modelOptionsInFlight?: Promise<AcpModelOption[]>;
  private configuredMaxProcesses: number;
  private stopped = false;

  constructor(
    readonly profile: AcpAgentProfile,
    private readonly options: AcpRuntimeClientOptions = {},
  ) {
    const initial = options.maxProcesses;
    this.configuredMaxProcesses =
      typeof initial === "number" && Number.isFinite(initial) && initial >= 1
        ? Math.trunc(initial)
        : DEFAULT_ACP_MAX_PROCESSES;
  }

  resourceInstances(accountId?: string): RuntimeInstance[] {
    const provider = this.profile.provider;
    const prefix = provider + ":" + (accountId ?? "default");
    const items: RuntimeInstance[] = [];
    for (const [sessionId, slot] of this.slots) {
      const busy = () => !!(slot.active || slot.steering || !slot.process?.alive || !this.idleSince.has(slot));
      items.push({ provider, instanceId: prefix + ":" + sessionId, accountId, sessionId, owner: slot,
        kind: "session_runtime", pid: slot.process?.pid ?? null, startedAt: slot.process?.startedAt,
        busy: busy(), idleSince: this.idleSince.get(slot),
        release: () => {
          if (this.slots.get(sessionId) !== slot || busy()) return false;
          this.retire(slot);
          return true;
        } });
    }
    const standby = this.warmStandby;
    if (standby) items.push({ provider, instanceId: prefix + ":standby", accountId, owner: standby,
      kind: "warm_standby", pid: standby.process.pid ?? null, startedAt: standby.process.startedAt,
      busy: false, idleSince: this.idleSince.get(standby),
      release: () => {
        if (this.warmStandby !== standby) return false;
        this.clearWarmStandby();
        return true;
      } });
    return items;
  }

  getMaxProcesses(): number {
    return this.configuredMaxProcesses;
  }

  /** 热更新最大并发进程上限：调低时不强杀执行中会话，仅按需回收多余热待机或空闲进程。 */
  setMaxProcesses(nextMax: number): void {
    if (typeof nextMax !== "number" || !Number.isFinite(nextMax) || nextMax < 1) return;
    this.configuredMaxProcesses = Math.trunc(nextMax);
    if (this.totalProcesses <= this.configuredMaxProcesses) return;
    if (this.warmStandby) {
      this.clearWarmStandby();
    }
    while (this.totalProcesses > this.configuredMaxProcesses) {
      const idle = [...this.slots.values()].find((slot) => !slot.active && !slot.steering);
      if (!idle) break;
      this.retire(idle);
    }
  }

  onEvent(listener: (event: AcpRuntimeEvent) => void): void { this.listeners.add(listener); }

  labelForModel(modelId?: string): string | undefined {
    const selected = modelId?.trim();
    if (!selected) return undefined;
    const cached = this.modelOptionsCache?.models.find((item) => item.id === selected);
    if (cached) return cached.label;
    for (const slot of this.slots.values()) {
      const matched = modelOptionsFromConfig(slot.configOptions).find((item) => item.id === selected);
      if (matched) return matched.label;
    }
    return undefined;
  }

  hasActiveTurn(): boolean {
    for (const slot of this.slots.values()) if (slot.active || slot.steering) return true;
    return false;
  }

  hasSession(sessionId: string): boolean {
    return this.slots.has(sessionId);
  }

  get processCount(): number {
    return this.totalProcesses;
  }

  /** 尝试回收 1 个热待机或空闲会话进程（绝不触碰执行中轮次），供多账号池遵守全局进程上限。 */
  evictIdleProcess(): boolean {
    if (this.warmStandby) {
      this.clearWarmStandby();
      return true;
    }
    const idle = [...this.slots.values()].find((slot) => !slot.active && !slot.steering);
    if (idle) {
      this.retire(idle);
      return true;
    }
    return false;
  }

  /** 清除热待机、模型缓存并回收所有空闲会话进程（用于账号切换或登出后隔离凭据）。 */
  resetIdleState(): void {
    this.clearWarmStandby();
    this.modelOptionsCache = undefined;
    for (const slot of [...this.slots.values()]) {
      if (!slot.active && !slot.steering) this.retire(slot);
    }
  }

  /** 在进程容量保护下启动临时探针进程，供连通性测试、账号探测或登出等专属操作复用。 */
  async runWithProbe<T>(
    permissionMode: SessionPermissionMode | undefined,
    task: (probe: AcpProcess, helpers: AcpProbeHelpers) => Promise<T>,
    signal?: AbortSignal,
    probeOptions?: AcpProbeRunOptions,
  ): Promise<T> {
    if (this.stopped) {
      throw createAcpError(this.profile, "busy");
    }
    // 探针操作优先淘汰热待机或空闲会话让出名额，仅在全部进程均处于活动轮次时返回 busy。
    this.reserve();
    const cwd = this.options.cwd ?? homedir();
    const envOverrides = probeOptions && probeOptions.envOverrides !== undefined
      ? probeOptions.envOverrides
      : this.options.resolveEnvOverrides?.();
    const probe = new AcpProcess(
      this.profile,
      this.command,
      cwd,
      { update: () => {}, permission: async () => cancelPermission, close: () => {} },
      this.options.spawn,
      permissionMode,
      envOverrides,
    );
    let retainedAsStandby = false;
    const onAbort = () => probe.close(createAcpError(this.profile, "cancelled"));
    signal?.addEventListener("abort", onAbort, { once: true });
    this.probes.add(probe);
    try {
      const helpers: AcpProbeHelpers = {
        cwd,
        recordModels: (configOptions, modelsInfo) => {
          const models = modelOptionsFromSessionResult(this.profile, configOptions, modelsInfo);
          if (models.length > 0) this.recordModelOptions(models);
        },
        retainWarmStandby: (info) => {
          this.probes.delete(probe);
          retainedAsStandby = this.stashWarmStandby(probe, info, permissionMode ?? "ask");
          return retainedAsStandby;
        },
      };
      return await task(probe, helpers);
    } finally {
      signal?.removeEventListener("abort", onAbort);
      if (!retainedAsStandby) {
        probe.close();
        this.probes.delete(probe);
      }
    }
  }

  async testConfig(): Promise<ProviderConfigTestResult> {
    try {
      return await this.runWithProbe(undefined, async (probe) => {
        const result = await probe.initialize();
        return {
          ok: true,
          version: result.agentInfo?.version?.slice(0, 80),
          message: this.profile.testConfigSuccessMessage,
        };
      });
    } catch (error) {
      return { ok: false, message: toAcpError(this.profile, error, "startup").message };
    }
  }

  async warmup(permissionMode?: SessionPermissionMode): Promise<void> {
    if (this.stopped || this.totalProcesses >= this.configuredMaxProcesses) return;
    const requested = permissionMode ?? "ask";
    if (
      this.warmStandby?.process.alive
      && this.sameLaunchMode(this.warmStandby.permissionMode, requested)
      && this.modelOptionsCache && this.modelOptionsCache.models.length > 0
    ) {
      return;
    }
    if (this.warmStandbyInFlight) return this.warmStandbyInFlight;
    const task = this.discoverModelOptions(requested)
      .then((models) => { if (models.length > 0) this.recordModelOptions(models); })
      .catch(() => undefined);
    this.warmStandbyInFlight = task;
    try { await task; } finally {
      if (this.warmStandbyInFlight === task) this.warmStandbyInFlight = undefined;
    }
  }

  async modelOptions(): Promise<AcpModelOption[]> {
    const now = Date.now();
    for (const slot of this.slots.values()) {
      const liveModels = modelOptionsFromSessionResult(this.profile, slot.configOptions, slot.modelsInfo);
      if (liveModels.length > 0) {
        this.recordModelOptions(liveModels, now);
        return cloneAcpModelOptions(liveModels);
      }
    }
    const cached = this.modelOptionsCache;
    if (cached && (cached.expiresAt > now || cached.retryAt > now)) return cloneAcpModelOptions(cached.models);
    if (this.stopped || this.totalProcesses >= this.configuredMaxProcesses) {
      return cached ? cloneAcpModelOptions(cached.models) : [];
    }
    let query = this.modelOptionsInFlight;
    if (!query) {
      query = this.refreshModelOptions();
      this.modelOptionsInFlight = query;
      void query.finally(() => { if (this.modelOptionsInFlight === query) this.modelOptionsInFlight = undefined; });
    }
    if (cached && cached.models.length > 0) return cloneAcpModelOptions(cached.models);
    return cloneAcpModelOptions(await query);
  }

  async discoverModels(signal: AbortSignal): Promise<RuntimeModelOption[]> {
    signal.throwIfAborted();
    if (this.stopped) {
      throw createAcpError(this.profile, "busy");
    }
    this.reserve();
    const models = await this.discoverModelOptions("ask", signal);
    signal.throwIfAborted();
    if (models.length > 0) this.recordModelOptions(models);
    return models.map((model) => ({
      id: model.id,
      label: model.label,
      source: "config" as const,
      supportedReasoningEfforts: model.supportedReasoningEfforts ?? [],
      supportedServiceTiers: [],
      reasoning: model.reasoning,
    }));
  }

  async startTurn(input: AcpStartTurnInput): Promise<void> {
    if (this.stopped || Buffer.byteLength(input.prompt) > 256 * 1024) {
      throw createAcpError(this.profile, this.stopped ? "gateway_restart" : "limit");
    }
    const requestedPermissionMode = input.permissionMode ?? "ask";
    let slot = this.slots.get(input.sessionId);
    if (slot) {
      if (slot.active || slot.steering) throw createAcpError(this.profile, "busy");
      if (
        slot.providerConfigId !== input.providerConfigId
        || slot.cwd !== input.cwd
        || slot.providerSessionId !== input.providerSessionId
      ) {
        throw createAcpError(this.profile, "resume");
      }
      slot.interruptRequested = false;
      if (!this.sameLaunchMode(slot.launchPermissionMode, requestedPermissionMode)) {
        this.retire(slot);
        this.reserve();
        slot = { sessionId: input.sessionId, providerConfigId: input.providerConfigId, cwd: input.cwd };
        this.slots.set(input.sessionId, slot);
      }
    } else {
      this.reserve();
      slot = { sessionId: input.sessionId, providerConfigId: input.providerConfigId, cwd: input.cwd };
      this.slots.set(input.sessionId, slot);
    }
    if (this.profile.permissionStrategy.mode === "gateway-proxy") slot.permissionMode = requestedPermissionMode;
    clearTimeout(slot.idleTimer);
    const active = this.createActiveTurn();
    active.onSessionUpdate = input.onSessionUpdate;
    slot.active = active;
    try {
      await this.prepareSlot(
        slot,
        input.providerSessionId,
        input.model,
        input.permissionMode,
        input.reasoningEffort,
        input.mcpServers,
      );
      if (active.cancelled) throw createAcpError(this.profile, "cancelled");
      const turn = this.turnRef(slot, active.id);
      if (input.onBind) await input.onBind(turn);
      if (active.cancelled) throw createAcpError(this.profile, "cancelled");
      const content = await buildAcpPromptContent(this.profile, input.prompt, input.attachments ?? [], slot.promptCapabilities);
      if (active.cancelled || slot.interruptRequested) throw createAcpError(this.profile, "cancelled");
      this.assertTurnProcessAlive(slot);
      input.onReady(turn);
      if (active.cancelled || slot.interruptRequested) throw createAcpError(this.profile, "cancelled");
      active.ready = turn;
      active.output = new AcpOutputProjector(this.profile, turn.turnId, (output) => this.emit({ ...turn, type: "output", output }));
      this.launchRun(slot, active, content);
    } catch (error) {
      this.retire(slot);
      active.settle();
      throw active.cancelled ? createAcpError(this.profile, "cancelled") : toAcpError(this.profile, error, "startup");
    }
  }

  resolvePermission(sessionId: string, turnId: string | undefined, requestId: string, decision: ApprovalDecision, useAlways = false): boolean {
    return resolvePendingAcpPermission(this.slots.get(sessionId)?.active, turnId, requestId, decision, useAlways);
  }

  resolveElicitation(sessionId: string, turnId: string | undefined, requestId: string, answers: Record<string, string[]>, skipped: string[], cancel: boolean): boolean {
    return resolvePendingAcpElicitation(this.slots.get(sessionId)?.active, turnId, requestId, answers, skipped, cancel);
  }

  updatePermissionMode(sessionId: string, permissionMode?: SessionPermissionMode): void {
    if (this.profile.permissionStrategy.mode !== "gateway-proxy") return;
    const slot = this.slots.get(sessionId);
    if (slot) slot.permissionMode = permissionMode ?? "ask";
  }

  async steerTurn(input: AcpSteerTurnInput): Promise<void> {
    if (this.stopped || Buffer.byteLength(input.prompt) > 256 * 1024) {
      throw createAcpError(this.profile, this.stopped ? "gateway_restart" : "limit");
    }
    const existingSlot = this.slots.get(input.sessionId);
    if (!existingSlot) throw createAcpError(this.profile, "cancelled");
    if (existingSlot.steering) throw createAcpError(this.profile, "busy");
    const current = existingSlot.active;
    if (!current || !current.ready || current.cancelled) throw createAcpError(this.profile, "cancelled");
    if (
      existingSlot.providerConfigId !== input.providerConfigId
      || existingSlot.cwd !== input.cwd
      || existingSlot.providerSessionId !== input.providerSessionId
    ) {
      throw createAcpError(this.profile, "resume");
    }
    existingSlot.steering = true;
    existingSlot.interruptRequested = false;
    clearTimeout(existingSlot.idleTimer);
    current.cancelled = true;
    current.steered = true;
    input.onCancelled?.();
    await this.cancelRunningTurn(existingSlot, current);
    if (this.stopped) {
      existingSlot.steering = false;
      throw createAcpError(this.profile, "gateway_restart");
    }
    if (existingSlot.interruptRequested) { existingSlot.steering = false; throw createAcpError(this.profile, "cancelled"); }

    let slot = this.slots.get(input.sessionId);
    // 插话同样需要隔离 full 进程，切回普通权限时不能复用跳过审批的启动参数。
    if (!slot || !slot.process?.alive || !this.sameLaunchMode(slot.launchPermissionMode, input.permissionMode)) {
      if (slot) this.retire(slot);
      this.reserve();
      slot = { sessionId: input.sessionId, providerConfigId: input.providerConfigId, cwd: input.cwd, steering: true };
      this.slots.set(input.sessionId, slot);
    } else {
      slot.steering = true;
      slot.interruptRequested = false;
      clearTimeout(slot.idleTimer);
    }
    if (this.profile.permissionStrategy.mode === "gateway-proxy") {
      slot.permissionMode = input.permissionMode ?? slot.permissionMode ?? "ask";
    }
    const nextActive = this.createActiveTurn();
    nextActive.onSessionUpdate = input.onSessionUpdate;
    slot.active = nextActive;
    try {
      await this.prepareSlot(
        slot,
        input.providerSessionId,
        input.model,
        input.permissionMode,
        input.reasoningEffort,
        input.mcpServers,
      );
      if (nextActive.cancelled || slot.interruptRequested) throw createAcpError(this.profile, "cancelled");
      this.assertTurnProcessAlive(slot);
      const content = await buildAcpPromptContent(this.profile, input.prompt, input.attachments ?? [], slot.promptCapabilities);
      if (nextActive.cancelled || slot.interruptRequested) throw createAcpError(this.profile, "cancelled");
      this.assertTurnProcessAlive(slot);
      const turn = this.turnRef(slot, nextActive.id);
      input.onReady(turn);
      if (nextActive.cancelled || slot.interruptRequested) throw createAcpError(this.profile, "cancelled");
      nextActive.ready = turn;
      nextActive.output = new AcpOutputProjector(this.profile, turn.turnId, (output) => this.emit({ ...turn, type: "output", output }));
      slot.steering = false;
      existingSlot.steering = false;
      this.launchRun(slot, nextActive, content);
    } catch (error) {
      slot.steering = false;
      existingSlot.steering = false;
      this.retire(slot);
      nextActive.settle();
      throw nextActive.cancelled || slot.interruptRequested
        ? createAcpError(this.profile, "cancelled")
        : toAcpError(this.profile, error, "startup");
    }
  }

  async interruptSession(sessionId: string): Promise<void> {
    const slot = this.slots.get(sessionId);
    const active = slot?.active;
    if (!slot) return;
    slot.interruptRequested = true;
    if (active) await this.cancelRunningTurn(slot, active);
  }

  deleteSession(sessionId: string): void {
    const slot = this.slots.get(sessionId);
    if (slot) this.retire(slot);
  }

  async shutdown(): Promise<void> {
    this.stopped = true;
    this.clearWarmStandby();
    for (const probe of this.probes) probe.close();
    const slots = [...this.slots.values()];
    const restart = createAcpError(this.profile, "gateway_restart");
    for (const slot of slots) this.retire(slot, restart);
    await drainAcpTurns(slots, restart, event => this.emit(event), this.options.shutdownGraceMs);
  }

  private get command(): string { return this.profile.resolveCommand(this.options.command); }
  private get totalProcesses(): number { return this.slots.size + this.probes.size + (this.warmStandby ? 1 : 0); }
  private sameLaunchMode(a?: SessionPermissionMode, b?: SessionPermissionMode): boolean {
    const checker = this.profile.permissionStrategy.requiresProcessRestart;
    return checker ? !checker(a, b) : true;
  }

  private createActiveTurn(): AcpActiveTurnState {
    let settle!: () => void;
    const done = new Promise<void>((resolve) => { settle = resolve; });
    return { id: randomUUID(), cancelled: false, setupUpdates: 0, permissionCount: 0, elicitationCount: 0, done, settle, approvals: new Map(), elicitations: new Map() };
  }

  private cancelRunningTurn(slot: AcpSessionSlot, active: AcpActiveTurnState): Promise<void> {
    return cancelAcpTurnBounded({
      profile: this.profile, options: this.options,
      retire: (s, error) => this.retire(s, error), emit: event => this.emit(event),
    }, slot, active);
  }

  private async prepareSlot(
    slot: AcpSessionSlot,
    restoreId?: string,
    model?: string,
    permissionMode?: SessionPermissionMode,
    reasoningEffort?: SessionReasoningEffort,
    mcpServers?: McpServer[],
  ): Promise<void> {
    const sync = (s: AcpSessionSlot, c?: SessionConfigOption[], m?: AcpSessionModelsInfo) => this.syncConfigOptions(s, c, m);
    if (!slot.process) {
      const handlers = {
        update: (notification: SessionNotification) => handleAcpSessionNotification({
          profile: this.profile, isCurrentSlot: (s) => this.slots.get(s.sessionId) === s,
          syncConfigOptions: sync, emit: (event) => this.emit(event),
        }, slot, notification),
        permission: (request: RequestPermissionRequest, signal: AbortSignal) => handleAcpPermissionRequest({
          profile: this.profile, slot, isCurrentSlot: () => this.slots.get(slot.sessionId) === slot,
          request, signal, approvalMs: this.options.approvalMs ?? 10 * 60_000, emit: (event) => this.emit(event),
        }),
        ...(this.profile.supportsElicitation ? {
          elicitation: (request: CreateElicitationRequest, signal: AbortSignal) => handleAcpElicitationRequest({
            slot, isCurrentSlot: () => this.slots.get(slot.sessionId) === slot,
            request, signal, approvalMs: this.options.approvalMs ?? 10 * 60_000, emit: (event) => this.emit(event),
          }),
        } : {}),
        close: () => this.retire(slot),
      };
      await openAcpSession({
        profile: this.profile, handlers,
        takeWarmStandby: (mode) => this.takeWarmStandby(mode),
        spawnProcess: (cwd, h, mode) => new AcpProcess(
          this.profile,
          this.command,
          cwd,
          h,
          this.options.spawn,
          mode,
          this.options.resolveEnvOverrides?.(),
        ),
        syncConfigOptions: sync,
        scheduleWarmStandby: (mode) => this.scheduleWarmStandby(mode),
      }, slot, restoreId, model, permissionMode, reasoningEffort, mcpServers);
      return;
    }
    await applyAcpModel(this.profile, slot, model, slot.configOptions, sync);
    await applyAcpReasoningEffort(this.profile, slot, reasoningEffort, slot.configOptions, sync);
    await applyAcpPermissionMode(this.profile, slot, permissionMode, slot.configOptions, sync);
  }

  private launchRun(slot: AcpSessionSlot, active: AcpActiveTurnState, content: Array<Record<string, unknown>>): void {
    void runAcpTurn({
      profile: this.profile,
      idleMs: this.options.idleMs ?? DEFAULT_ACP_IDLE_MS,
      emit: (event) => this.emit(event),
      isCurrentSlot: (s) => this.slots.get(s.sessionId) === s,
      onTurnSettled: (s, idleMs) => {
        this.slots.delete(s.sessionId);
        this.slots.set(s.sessionId, s);
        this.idleSince.set(s, Date.now());
        s.idleTimer = setTimeout(() => {
          if (!s.active && !s.steering) this.retire(s);
        }, idleMs);
        s.idleTimer.unref();
        this.trimIdleSlots();
      },
    }, slot, active, content).catch(() => {
      console.warn("[acp] 轮次结算回调失败", { sessionId: slot.sessionId, turnId: active.id });
    });
  }

  private trimIdleSlots(): void {
    const maxIdle = this.options.maxIdleSlots;
    if (typeof maxIdle !== "number" || !Number.isFinite(maxIdle) || maxIdle < 0) return;
    const idleSlots = [...this.slots.values()].filter((slot) => !slot.active && !slot.steering);
    for (const stale of idleSlots.slice(0, Math.max(0, idleSlots.length - maxIdle))) {
      this.retire(stale);
    }
  }

  private reserve(): void {
    const max = this.configuredMaxProcesses;
    if (this.totalProcesses < max) return;
    if (this.warmStandby) {
      this.clearWarmStandby();
      if (this.totalProcesses < max) return;
    }
    const idle = [...this.slots.values()].find((slot) => !slot.active && !slot.steering);
    if (idle) this.retire(idle);
    else {
      throw new AcpError(
        "busy",
        `${this.profile.shortName} CLI 并发进程已达上限（${max} 路），可在「系统 → 环境与版本 → CLI 并发上限」中调整或稍后再试。`,
        this.profile.provider,
      );
    }
  }

  private clearWarmStandby(): void {
    const standby = this.warmStandby;
    if (!standby) return;
    this.warmStandby = undefined;
    clearTimeout(standby.timer);
    standby.process.close();
  }

  private stashWarmStandby(proc: AcpProcess, info: InitializeResponse, permissionMode: SessionPermissionMode): boolean {
    if (this.stopped || !proc.alive || this.warmStandby || this.totalProcesses >= this.configuredMaxProcesses) {
      return false;
    }
    const timer = setTimeout(() => this.clearWarmStandby(), this.options.warmStandbyIdleMs ?? WARM_STANDBY_IDLE_MS);
    timer.unref();
    const standby: WarmStandby = { process: proc, info, permissionMode, timer };
    proc.setHandlers({
      update: () => {},
      permission: async () => cancelPermission,
      close: () => { if (this.warmStandby === standby) { this.warmStandby = undefined; clearTimeout(standby.timer); } },
    });
    this.idleSince.set(standby, Date.now());
    this.warmStandby = standby;
    return true;
  }

  private takeWarmStandby(permissionMode?: SessionPermissionMode): { process: AcpProcess; info: InitializeResponse } | undefined {
    const standby = this.warmStandby;
    const requested = permissionMode ?? "ask";
    if (!standby || !this.sameLaunchMode(standby.permissionMode, requested)) return undefined;
    this.warmStandby = undefined;
    clearTimeout(standby.timer);
    if (!standby.process.alive) return undefined;
    return { process: standby.process, info: standby.info };
  }

  private scheduleWarmStandby(permissionMode?: SessionPermissionMode): void {
    if (!this.options.autoReplenishWarmStandby || this.stopped || this.warmStandby || this.warmStandbyInFlight) return;
    if (this.totalProcesses + 1 >= this.configuredMaxProcesses) return;
    void this.warmup(permissionMode);
  }

  private async refreshModelOptions(): Promise<AcpModelOption[]> {
    const models = await this.discoverModelOptions();
    const now = Date.now();
    if (models.length > 0) { this.recordModelOptions(models, now); return models; }
    const previous = this.modelOptionsCache?.models ?? [];
    this.modelOptionsCache = { expiresAt: 0, retryAt: now + MODEL_OPTIONS_RETRY_MS, models: previous };
    return previous;
  }

  private recordModelOptions(models: AcpModelOption[], now = Date.now()): void {
    if (models.length === 0) return;
    this.modelOptionsCache = { expiresAt: now + MODEL_OPTIONS_TTL_MS, retryAt: 0, models: cloneAcpModelOptions(models) };
  }

  private syncConfigOptions(slot: AcpSessionSlot, configOptions?: SessionConfigOption[], modelsInfo?: AcpSessionModelsInfo): void {
    if (modelsInfo) slot.modelsInfo = modelsInfo;
    if (!configOptions) return;
    slot.configOptions = configOptions;
    slot.model = currentConfigValue(configOptions, "model")?.trim() || slot.model;
    this.recordModelOptions(modelOptionsFromSessionResult(this.profile, configOptions, slot.modelsInfo));
  }

  private turnRef(slot: AcpSessionSlot, turnId: string): AcpTurnRef {
    const effective = resolveEffectiveAcpModel(slot.configOptions, slot.modelsInfo);
    // 部分 ACP 端确认显式切换但不回传新目录；旧目录不得覆盖已确认的模型。
    const model = slot.model || effective?.id;
    const modelLabel = effective && effective.id === model && effective.label !== model
      ? effective.label : this.labelForModel(model) ?? model;
    return {
      sessionId: slot.sessionId, turnId, providerSessionId: slot.providerSessionId!, model, modelLabel,
      ...(this.profile.permissionStrategy.mode === "native-config-option"
        ? { effectivePermissionMode: slot.permissionMode }
        : {}),
    };
  }

  private async discoverModelOptions(permissionMode: SessionPermissionMode = "ask", signal?: AbortSignal): Promise<AcpModelOption[]> {
    signal?.throwIfAborted();
    try {
      return await this.runWithProbe(permissionMode, async (probe, helpers) => {
        const info = await probe.initialize();
        signal?.throwIfAborted();
        const result = await probe.call<NewSessionResponse & { models?: AcpSessionModelsInfo; _meta?: unknown }>(
          (agent) => agent.request("session/new", { cwd: helpers.cwd, mcpServers: [] }),
          ACP_SESSION_OPEN_TIMEOUT,
        );
        signal?.throwIfAborted();
        this.profile.hooks?.onSessionMeta?.(result._meta);
        const models = modelOptionsFromSessionResult(this.profile, result.configOptions ?? undefined, result.models ?? undefined);
        if (result.sessionId && info.agentCapabilities?.sessionCapabilities?.close != null) {
          await probe.call((agent) => agent.request("session/close", { sessionId: result.sessionId }), 3000).catch(() => undefined);
          helpers.retainWarmStandby(info);
        }
        return models;
      }, signal);
    } catch {
      if (signal?.aborted) throw createAcpError(this.profile, "cancelled");
      return [];
    }
  }

  private assertTurnProcessAlive(slot: AcpSessionSlot): void {
    if (this.stopped || !slot.process?.alive) {
      throw createAcpError(this.profile, this.stopped ? "gateway_restart" : "closed");
    }
  }

  private retire(slot: AcpSessionSlot, error?: AcpError): void {
    if (this.slots.get(slot.sessionId) !== slot) return;
    this.slots.delete(slot.sessionId);
    clearTimeout(slot.idleTimer);
    try {
      if (slot.active) expireAcpTurnInteractions(slot.active);
    } finally {
      slot.process?.close(error);
    }
  }

  private emit(event: AcpRuntimeEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
