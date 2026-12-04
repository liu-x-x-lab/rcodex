import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import {
  type CreateElicitationRequest, type CreateElicitationResponse,
  type InitializeResponse, type NewSessionResponse, type PromptResponse, type RequestPermissionRequest, type RequestPermissionResponse,
  type ResumeSessionResponse, type SessionConfigOption, type SessionNotification, type Usage as AcpUsage,
} from "@agentclientprotocol/sdk";
import type { ApprovalDecision } from "./approval.js";
import type { InputRequestQuestion } from "./input-request.js";
import type { ModelReasoningCapabilities } from "./model-reasoning-capabilities.js";
import type { ProviderConfigTestResult } from "./provider-config.js";
import type { RuntimeModelOption } from "./runtime-models.js";
import type { PlatformSpawn } from "./platform-command.js";
import { MAX_INLINE_ATTACHMENT_BYTES } from "./attachment.js";
import { truncateUtf8Text } from "./agent-runtime-sanitize.js";
import type { SessionAttachment, SessionPermissionMode, SessionReasoningEffort } from "./session.js";
import {
  buildAntigravityElicitationResponse,
  parseAntigravityElicitation,
  type ParsedAntigravityElicitation,
} from "./antigravity-acp-elicitation.js";
import { AntigravityAcpOutput, type AntigravityOutput } from "./antigravity-acp-output.js";
import {
  ACP_SESSION_OPEN_TIMEOUT, AntigravityAcpProcess, AntigravityError, antigravityError, cancelElicitation, cancelPermission,
} from "./antigravity-acp-process.js";

const MODEL_OPTIONS_TTL_MS = 30 * 60_000;
const MODEL_OPTIONS_RETRY_MS = 30_000;
const WARM_STANDBY_IDLE_MS = 10 * 60_000;
const MAX_PERMISSION_SUMMARY_BYTES = 1024;
const MAX_PERMISSION_COMMAND_BYTES = 4000;
const CANONICAL_EFFORT_ORDER = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
const MAX_CONFIG_MODEL_OPTIONS = 256;
const MAX_THOUGHT_OPTIONS = 32;
const MAX_AVAILABLE_MODELS = 1024;

export interface AntigravityTurn {
  sessionId: string;
  turnId: string;
  providerSessionId: string;
}

export interface AntigravityModelOption {
  id: string;
  label: string;
  supportedReasoningEfforts?: SessionReasoningEffort[];
  reasoning?: ModelReasoningCapabilities;
}

interface AntigravitySessionModelsInfo {
  availableModels?: Array<{ modelId?: string; name?: string }>;
  currentModelId?: string;
}

export interface AntigravityAccountTierInfo {
  name?: string;
  id?: string;
}

function extractAntigravityTier(meta: unknown): AntigravityAccountTierInfo | undefined {
  if (!meta || typeof meta !== "object") return undefined;
  const antigravity = (meta as { antigravity?: unknown }).antigravity;
  if (!antigravity || typeof antigravity !== "object") return undefined;
  const tier = (antigravity as { tier?: unknown }).tier;
  if (!tier || typeof tier !== "object") return undefined;
  const rawName = (tier as { name?: unknown }).name;
  const rawId = (tier as { id?: unknown }).id;
  const name = typeof rawName === "string" && rawName.trim() ? rawName.trim().slice(0, 80) : undefined;
  const id = typeof rawId === "string" && rawId.trim() ? rawId.trim().slice(0, 80) : undefined;
  return name || id ? { ...(name ? { name } : {}), ...(id ? { id } : {}) } : undefined;
}

interface WarmStandby {
  process: AntigravityAcpProcess;
  info: InitializeResponse;
  permissionMode: SessionPermissionMode;
  timer: NodeJS.Timeout;
}

interface AntigravityPromptCapabilities {
  image?: boolean;
  embeddedContext?: boolean;
}

type RuntimeEvent =
  | (AntigravityTurn & { type: "model"; model: string })
  | (AntigravityTurn & { type: "output"; output: AntigravityOutput })
  | (AntigravityTurn & { type: "finished"; status: "completed" | "cancelled" | "failed"; error?: string })
  | (AntigravityTurn & {
    type: "approval"; requestId: string; summary: string; toolKind?: string; command?: string;
    canApprove: boolean; canAlwaysApprove: boolean;
  })
  | (AntigravityTurn & { type: "approval-expired"; requestId: string })
  | (AntigravityTurn & {
    type: "input-requested"; requestId: string; toolCallId?: string; summary: string; questions: InputRequestQuestion[];
  })
  | (AntigravityTurn & { type: "input-expired"; requestId: string });
export type AntigravityRuntimeEvent = RuntimeEvent;

interface PendingApproval {
  allow?: string;
  always?: string;
  reject?: string;
  finish(response: RequestPermissionResponse, expired: boolean): void;
}

interface PendingElicitation {
  parsed: ParsedAntigravityElicitation;
  finish(response: CreateElicitationResponse, expired: boolean): void;
}

interface ActiveTurn {
  id: string;
  cancelled: boolean;
  /** 被同会话插话取代的旧轮次不发 finished 事件，避免会话被提前置为 cancelled。 */
  steered?: boolean;
  setupUpdates: number;
  permissionCount: number;
  elicitationCount: number;
  done: Promise<void>;
  settle(): void;
  ready?: AntigravityTurn;
  output?: AntigravityAcpOutput;
  approvals: Map<string, PendingApproval>;
  elicitations: Map<string, PendingElicitation>;
}

interface SessionSlot {
  sessionId: string;
  providerConfigId: string;
  cwd: string;
  providerSessionId?: string;
  model?: string;
  reasoningEffort?: SessionReasoningEffort;
  permissionMode?: SessionPermissionMode;
  launchPermissionMode?: SessionPermissionMode;
  contextWindow?: number;
  contextUsedTokens?: number;
  configOptions?: SessionConfigOption[];
  modelsInfo?: AntigravitySessionModelsInfo;
  modelUpdates?: number;
  promptCapabilities?: AntigravityPromptCapabilities;
  process?: AntigravityAcpProcess;
  active?: ActiveTurn;
  /** 单飞插话锁，避免并发插话互相打断。 */
  steering?: boolean;
  /** 插话等待旧轮次取消期间若收到外部中断，则终止插话并收敛会话。 */
  interruptRequested?: boolean;
  idleTimer?: NodeJS.Timeout;
}

interface Options {
  command?: string;
  cwd?: string;
  spawn?: PlatformSpawn;
  maxProcesses?: number;
  idleMs?: number;
  warmStandbyIdleMs?: number;
  autoReplenishWarmStandby?: boolean;
  approvalMs?: number;
  interruptMs?: number;
}

interface StartTurnInput {
  sessionId: string;
  providerConfigId: string;
  providerSessionId?: string;
  cwd: string;
  prompt: string;
  attachments?: SessionAttachment[];
  model?: string;
  reasoningEffort?: SessionReasoningEffort;
  permissionMode?: SessionPermissionMode;
  onBind?(turn: AntigravityTurn): Promise<void>;
  onReady(turn: AntigravityTurn): void;
}

export interface SteerTurnInput {
  sessionId: string;
  providerConfigId: string;
  providerSessionId: string;
  cwd: string;
  prompt: string;
  attachments?: SessionAttachment[];
  model?: string;
  reasoningEffort?: SessionReasoningEffort;
  permissionMode?: SessionPermissionMode;
  /** 旧轮次已发出取消后通知调用方，便于后续失败时收敛会话终态。 */
  onCancelled?(): void;
  onReady(turn: AntigravityTurn): void;
}

export class AntigravityRuntimeClient {
  private readonly slots = new Map<string, SessionSlot>();
  private readonly listeners = new Set<(event: RuntimeEvent) => void>();
  private readonly probes = new Set<AntigravityAcpProcess>();
  private warmStandby?: WarmStandby;
  private warmStandbyInFlight?: Promise<void>;
  private modelOptionsCache?: { expiresAt: number; retryAt: number; models: AntigravityModelOption[] };
  private modelOptionsInFlight?: Promise<AntigravityModelOption[]>;
  private accountTier?: AntigravityAccountTierInfo;
  private stopped = false;

  constructor(private readonly options: Options = {}) {}

  onEvent(listener: (event: RuntimeEvent) => void): void { this.listeners.add(listener); }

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

  async testConfig(): Promise<ProviderConfigTestResult> {
    if (this.stopped || this.totalProcesses >= (this.options.maxProcesses ?? 8)) {
      return { ok: false, message: new AntigravityError("busy").message };
    }
    let probe: AntigravityAcpProcess | undefined;
    try {
      const cwd = this.options.cwd ?? homedir();
      probe = new AntigravityAcpProcess(this.command, cwd, {
        update: () => {}, permission: async () => cancelPermission, close: () => {},
      }, this.options.spawn);
      this.probes.add(probe);
      const result = await probe.initialize();
      return { ok: true, version: result.agentInfo?.version?.slice(0, 80), message: "Antigravity CLI 连接成功；登录状态将在首次会话时验证。" };
    } catch (error) { return { ok: false, message: antigravityError(error, "startup").message }; }
    finally {
      if (probe) {
        probe.close();
        this.probes.delete(probe);
      }
    }
  }

  /** 检查当前是否存在正在执行或插话中的会话轮次，防止任务进行中切换登录态。 */
  hasActiveTurn(): boolean {
    for (const slot of this.slots.values()) {
      if (slot.active || slot.steering) return true;
    }
    return false;
  }

  /** 返回最近一次 ACP 会话响应中顺带缓存的套餐等级（零额外子进程开销）。 */
  getCachedAccountTier(): AntigravityAccountTierInfo | undefined {
    return this.accountTier ? { ...this.accountTier } : undefined;
  }

  /**
   * 探测宿主机 Antigravity CLI 当前是否已完成账号认证。
   * 成功建立空会话后若 CLI 支持 session/close，会顺手关闭空会话并保留为热待机进程，避免重复冷启动。
   */
  async probeAuthStatus(): Promise<{ loggedIn: boolean; version?: string; tierName?: string }> {
    if (this.stopped || this.totalProcesses >= (this.options.maxProcesses ?? 8)) {
      throw new AntigravityError("busy");
    }
    let probe: AntigravityAcpProcess | undefined;
    let retainedAsStandby = false;
    try {
      const cwd = this.options.cwd ?? homedir();
      probe = new AntigravityAcpProcess(this.command, cwd, {
        update: () => {}, permission: async () => cancelPermission, close: () => {},
      }, this.options.spawn, "ask");
      this.probes.add(probe);
      const info = await probe.initialize();
      const version = info.agentInfo?.version?.slice(0, 80);
      try {
        const result = await probe.call<NewSessionResponse & { models?: AntigravitySessionModelsInfo; _meta?: unknown }>(
          (agent) => agent.request("session/new", { cwd, mcpServers: [] }),
          ACP_SESSION_OPEN_TIMEOUT,
        );
        const tier = extractAntigravityTier(result._meta);
        if (tier) this.accountTier = tier;
        const models = modelOptionsFromSessionResult(result.configOptions ?? undefined, result.models ?? undefined);
        if (models.length > 0) this.recordModelOptions(models);
        const supportsClose = info.agentCapabilities?.sessionCapabilities?.close != null;
        if (result.sessionId && supportsClose) {
          await probe.call((agent) => agent.request("session/close", { sessionId: result.sessionId }), 3000).catch(() => undefined);
          this.probes.delete(probe);
          retainedAsStandby = this.stashWarmStandby(probe, info, "ask");
        }
        const tierName = tier?.name ?? this.accountTier?.name;
        return { loggedIn: true, ...(version ? { version } : {}), ...(tierName ? { tierName } : {}) };
      } catch (error) {
        const mapped = antigravityError(error, "startup");
        if (mapped.code === "auth") {
          this.accountTier = undefined;
          return { loggedIn: false, ...(version ? { version } : {}) };
        }
        throw mapped;
      }
    } catch (error) {
      throw antigravityError(error, "startup");
    } finally {
      if (probe && !retainedAsStandby) {
        probe.close();
        this.probes.delete(probe);
      }
    }
  }

  /** 通过 ACP logout RPC 登出当前宿主机账号，并回收旧的热待机和空闲进程。 */
  async logout(): Promise<void> {
    if (this.hasActiveTurn()) {
      throw new Error("antigravity_runtime_busy");
    }
    if (this.stopped || this.totalProcesses >= (this.options.maxProcesses ?? 8)) {
      throw new AntigravityError("busy");
    }
    let probe: AntigravityAcpProcess | undefined;
    try {
      const cwd = this.options.cwd ?? homedir();
      probe = new AntigravityAcpProcess(this.command, cwd, {
        update: () => {}, permission: async () => cancelPermission, close: () => {},
      }, this.options.spawn);
      this.probes.add(probe);
      await probe.initialize();
      await probe.call((agent) => agent.request("logout", {}));
    } catch (error) {
      throw antigravityError(error, "failed");
    } finally {
      if (probe) {
        probe.close();
        this.probes.delete(probe);
      }
    }
    this.resetAuthState();
  }

  /**
   * 账号登录或登出后重置运行时状态：
   * 清除热待机进程、模型目录缓存并回收全部空闲会话进程，防止后续会话沿用旧账号凭据。
   */
  resetAuthState(): void {
    this.clearWarmStandby();
    this.modelOptionsCache = undefined;
    this.accountTier = undefined;
    for (const slot of [...this.slots.values()]) {
      if (!slot.active && !slot.steering) {
        this.retire(slot);
      }
    }
  }

  /** 启动期预热模型目录并保留 1 个热待机 ACP 进程，把首轮新建/恢复冷启动从数秒降至数十毫秒。 */
  async warmup(permissionMode?: SessionPermissionMode): Promise<void> {
    if (this.stopped || this.totalProcesses >= (this.options.maxProcesses ?? 8)) return;
    const requested = permissionMode ?? "ask";
    if (this.warmStandby?.process.alive && sameLaunchMode(this.warmStandby.permissionMode, requested)
      && this.modelOptionsCache && this.modelOptionsCache.models.length > 0) {
      return;
    }
    if (this.warmStandbyInFlight) return this.warmStandbyInFlight;
    const task = this.discoverModelOptions(requested).then((models) => {
      if (models.length > 0) this.recordModelOptions(models);
    }).catch(() => undefined);
    this.warmStandbyInFlight = task;
    try { await task; }
    finally {
      if (this.warmStandbyInFlight === task) this.warmStandbyInFlight = undefined;
    }
  }

  async modelOptions(): Promise<AntigravityModelOption[]> {
    const now = Date.now();
    // 优先复用存活会话已拿到的 configOptions，避免额外拉起探针进程和创建临时会话。
    for (const slot of this.slots.values()) {
      const liveModels = modelOptionsFromSessionResult(slot.configOptions, slot.modelsInfo);
      if (liveModels.length > 0) {
        this.recordModelOptions(liveModels, now);
        return cloneModelOptions(liveModels);
      }
    }
    const cached = this.modelOptionsCache;
    if (cached && (cached.expiresAt > now || cached.retryAt > now)) {
      return cloneModelOptions(cached.models);
    }
    if (this.stopped || this.totalProcesses >= (this.options.maxProcesses ?? 8)) {
      return cached ? cloneModelOptions(cached.models) : [];
    }
    let query = this.modelOptionsInFlight;
    if (!query) {
      query = this.refreshModelOptions();
      this.modelOptionsInFlight = query;
      void query.finally(() => {
        if (this.modelOptionsInFlight === query) this.modelOptionsInFlight = undefined;
      });
    }
    // 已有历史快照时立即返回并在后台刷新，避免阻塞 /models 与 Console 摘要接口。
    if (cached && cached.models.length > 0) {
      return cloneModelOptions(cached.models);
    }
    const models = await query;
    return cloneModelOptions(models);
  }

  /** 兼容 Provider 模型刷新接口；目录来源仍是 ACP 的真实 session/new 配置。 */
  async discoverModels(signal: AbortSignal): Promise<RuntimeModelOption[]> {
    signal.throwIfAborted();
    const models = await this.discoverModelOptions("ask", signal);
    signal.throwIfAborted();
    return models.map((model) => ({
      id: model.id,
      label: model.label,
      source: "config" as const,
      supportedReasoningEfforts: model.supportedReasoningEfforts ?? [],
      supportedServiceTiers: [],
      reasoning: model.reasoning,
    }));
  }

  private async refreshModelOptions(): Promise<AntigravityModelOption[]> {
    const models = await this.discoverModelOptions();
    const now = Date.now();
    if (models.length > 0) {
      this.recordModelOptions(models, now);
      return models;
    }
    // 探测失败或返回空列表时不把空结果缓存 30 分钟，仅短退避并保留已有旧快照。
    const previous = this.modelOptionsCache?.models ?? [];
    this.modelOptionsCache = { expiresAt: 0, retryAt: now + MODEL_OPTIONS_RETRY_MS, models: previous };
    return previous;
  }

  private recordModelOptions(models: AntigravityModelOption[], now = Date.now()): void {
    if (models.length === 0) return;
    this.modelOptionsCache = {
      expiresAt: now + MODEL_OPTIONS_TTL_MS,
      retryAt: 0,
      models: cloneModelOptions(models),
    };
  }

  private syncConfigOptions(
    slot: SessionSlot,
    configOptions?: SessionConfigOption[],
    modelsInfo?: AntigravitySessionModelsInfo,
  ): void {
    if (modelsInfo) slot.modelsInfo = modelsInfo;
    if (!configOptions) return;
    slot.configOptions = configOptions;
    this.recordModelOptions(modelOptionsFromSessionResult(configOptions, slot.modelsInfo));
  }

  async startTurn(input: StartTurnInput): Promise<void> {
    if (this.stopped || Buffer.byteLength(input.prompt) > 256 * 1024) {
      throw new AntigravityError(this.stopped ? "closed" : "limit");
    }
    let slot = this.slots.get(input.sessionId);
    if (slot) {
      if (slot.active || slot.steering) throw new AntigravityError("busy");
      if (slot.providerConfigId !== input.providerConfigId || slot.cwd !== input.cwd
        || slot.providerSessionId !== input.providerSessionId) throw new AntigravityError("resume");
      slot.interruptRequested = false;
      const requestedPermissionMode = input.permissionMode ?? "ask";
      if (requiresProcessRestart(slot, requestedPermissionMode)) {
        // --dangerously-skip-permissions 是 CLI 启动参数；切换 full 与普通模式时
        // 重建 ACP 进程，并用原生会话 ID 恢复，下一轮即可使用新权限。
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
    clearTimeout(slot.idleTimer);
    let settle!: () => void;
    const done = new Promise<void>((resolve) => { settle = resolve; });
    const active: ActiveTurn = {
      id: randomUUID(), cancelled: false, setupUpdates: 0, permissionCount: 0, elicitationCount: 0,
      done, settle, approvals: new Map(), elicitations: new Map(),
    };
    slot.active = active;
    try {
      if (!slot.process) {
        await this.open(slot, input.providerSessionId, input.model, input.permissionMode, input.reasoningEffort);
      } else {
        await this.setModel(slot, input.model, slot.configOptions);
        await this.setReasoningEffort(slot, input.reasoningEffort, slot.configOptions);
        await this.setPermissionMode(slot, input.permissionMode, slot.configOptions);
      }
      if (active.cancelled) throw new AntigravityError("cancelled");
      const turn: AntigravityTurn = { sessionId: slot.sessionId, turnId: active.id, providerSessionId: slot.providerSessionId! };
      if (input.onBind) await input.onBind(turn);
      if (active.cancelled) throw new AntigravityError("cancelled");
      if (!slot.process?.alive) throw new AntigravityError("closed");
      input.onReady(turn);
      active.ready = turn;
      active.output = new AntigravityAcpOutput(turn.turnId, (output) => this.emit({ ...turn, type: "output", output }));
      const content = await buildAntigravityPromptContent(
        input.prompt,
        input.attachments ?? [],
        slot.promptCapabilities,
      );
      void this.run(slot, active, content);
    } catch (error) {
      this.retire(slot);
      active.settle();
      throw active.cancelled ? new AntigravityError("cancelled") : antigravityError(error, "startup");
    }
  }

  resolvePermission(sessionId: string, turnId: string | undefined, requestId: string,
    decision: ApprovalDecision, useAlways = false): boolean {
    const active = this.slots.get(sessionId)?.active;
    const pending = active?.id === turnId ? active?.approvals.get(requestId) : undefined;
    if (!pending || active?.cancelled || (decision === "approved" && (useAlways ? !pending.always : !pending.allow))) return false;
    const optionId = decision === "approved" ? (useAlways ? pending.always : pending.allow) : pending.reject;
    pending.finish(optionId ? { outcome: { outcome: "selected", optionId } } : cancelPermission, false);
    return true;
  }

  /** 将用户对 Antigravity 结构化提问的回答或取消决议写回悬挂的 ACP elicitation/create 请求。 */
  resolveElicitation(
    sessionId: string,
    turnId: string | undefined,
    requestId: string,
    answers: Record<string, string[]>,
    skipped: string[],
    cancel: boolean,
  ): boolean {
    const active = this.slots.get(sessionId)?.active;
    const pending = active?.id === turnId ? active?.elicitations.get(requestId) : undefined;
    if (!pending || active?.cancelled) return false;
    // 先校验并构造响应，校验失败时抛出 InputRequestError 且不销毁挂起状态，允许用户修正后重新提交。
    const response = buildAntigravityElicitationResponse(pending.parsed, answers, skipped, cancel);
    pending.finish(response, false);
    return true;
  }

  /**
   * Antigravity（ACP）运行中插话：
   * ACP 协议不支持并发 session/prompt，这里在单飞锁保护下向当前轮次发送 session/cancel，
   * 静默结束旧轮次（不向外发射 session finished），随后在同一 ACP 会话上立即发起新轮次。
   */
  async steerTurn(input: SteerTurnInput): Promise<void> {
    if (this.stopped || Buffer.byteLength(input.prompt) > 256 * 1024) {
      throw new AntigravityError(this.stopped ? "closed" : "limit");
    }
    const existingSlot = this.slots.get(input.sessionId);
    if (!existingSlot) throw new AntigravityError("cancelled");
    if (existingSlot.steering) throw new AntigravityError("busy");
    const current = existingSlot.active;
    if (!current || !current.ready || current.cancelled) throw new AntigravityError("cancelled");
    if (existingSlot.providerConfigId !== input.providerConfigId || existingSlot.cwd !== input.cwd
      || existingSlot.providerSessionId !== input.providerSessionId) {
      throw new AntigravityError("resume");
    }

    existingSlot.steering = true;
    existingSlot.interruptRequested = false;
    clearTimeout(existingSlot.idleTimer);
    current.cancelled = true;
    current.steered = true;
    this.expireApprovals(current);
    input.onCancelled?.();

    const activeProcess = existingSlot.process;
    const nativeId = current.ready.providerSessionId;
    if (activeProcess?.alive) {
      const timeout = this.options.interruptMs ?? 3000;
      const deadline = setTimeout(() => activeProcess.close(new AntigravityError("cancelled")), timeout);
      try {
        await activeProcess.call((agent) => agent.notify("session/cancel", { sessionId: nativeId }), timeout);
      } catch {
        activeProcess.close(new AntigravityError("cancelled"));
      } finally {
        void current.done.then(() => clearTimeout(deadline));
      }
    } else {
      this.retire(existingSlot);
    }
    await current.done;

    if (this.stopped) {
      existingSlot.steering = false;
      throw new AntigravityError("closed");
    }
    if (existingSlot.interruptRequested) {
      existingSlot.steering = false;
      throw new AntigravityError("cancelled");
    }

    let slot = this.slots.get(input.sessionId);
    if (!slot || !slot.process?.alive) {
      if (slot) this.retire(slot);
      this.reserve();
      slot = {
        sessionId: input.sessionId,
        providerConfigId: input.providerConfigId,
        cwd: input.cwd,
        steering: true,
      };
      this.slots.set(input.sessionId, slot);
    } else {
      slot.steering = true;
      slot.interruptRequested = false;
      clearTimeout(slot.idleTimer);
    }

    let settle!: () => void;
    const done = new Promise<void>((resolve) => { settle = resolve; });
    const nextActive: ActiveTurn = {
      id: randomUUID(), cancelled: false, setupUpdates: 0, permissionCount: 0, elicitationCount: 0,
      done, settle, approvals: new Map(), elicitations: new Map(),
    };
    slot.active = nextActive;
    try {
      if (!slot.process) {
        await this.open(slot, input.providerSessionId, input.model, input.permissionMode, input.reasoningEffort);
      } else {
        await this.setModel(slot, input.model, slot.configOptions);
        await this.setReasoningEffort(slot, input.reasoningEffort, slot.configOptions);
        await this.setPermissionMode(slot, input.permissionMode, slot.configOptions);
      }
      if (nextActive.cancelled || slot.interruptRequested) throw new AntigravityError("cancelled");
      if (!slot.process?.alive) throw new AntigravityError("closed");
      const content = await buildAntigravityPromptContent(
        input.prompt,
        input.attachments ?? [],
        slot.promptCapabilities,
      );
      if (nextActive.cancelled || slot.interruptRequested) throw new AntigravityError("cancelled");
      if (!slot.process?.alive) throw new AntigravityError("closed");
      const turn: AntigravityTurn = {
        sessionId: slot.sessionId,
        turnId: nextActive.id,
        providerSessionId: slot.providerSessionId!,
      };
      input.onReady(turn);
      nextActive.ready = turn;
      nextActive.output = new AntigravityAcpOutput(turn.turnId, (output) => this.emit({ ...turn, type: "output", output }));
      slot.steering = false;
      existingSlot.steering = false;
      void this.run(slot, nextActive, content);
    } catch (error) {
      slot.steering = false;
      existingSlot.steering = false;
      this.retire(slot);
      nextActive.settle();
      throw nextActive.cancelled || slot.interruptRequested
        ? new AntigravityError("cancelled")
        : antigravityError(error, "startup");
    }
  }

  async interruptSession(sessionId: string): Promise<void> {
    const slot = this.slots.get(sessionId);
    const active = slot?.active;
    if (!slot) return;
    slot.interruptRequested = true;
    if (!active) return;
    if (!active.cancelled) {
      active.cancelled = true;
      this.expireApprovals(active);
      if (active.ready && slot.process) {
        const process = slot.process;
        const nativeId = active.ready.providerSessionId;
        const timeout = this.options.interruptMs ?? 3000;
        const deadline = setTimeout(() => process.close(new AntigravityError("cancelled")), timeout);
        try { await process.call((agent) => agent.notify("session/cancel", { sessionId: nativeId }), timeout); }
        catch { process.close(new AntigravityError("cancelled")); }
        finally { void active.done.then(() => clearTimeout(deadline)); }
      } else this.retire(slot);
    }
    await active.done;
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
    const pending = slots.map((slot) => slot.active?.done);
    for (const slot of slots) this.retire(slot);
    await Promise.all(pending);
  }

  private get command(): string {
    return this.options.command ?? (process.env.RCODEX_ANTIGRAVITY_COMMAND?.trim() || "agy");
  }

  private get totalProcesses(): number {
    return this.slots.size + this.probes.size + (this.warmStandby ? 1 : 0);
  }

  private reserve(): void {
    const max = this.options.maxProcesses ?? 8;
    if (this.totalProcesses < max) return;
    if (this.warmStandby) {
      this.clearWarmStandby();
      if (this.totalProcesses < max) return;
    }
    const idle = [...this.slots.values()].find((slot) => !slot.active);
    if (idle) this.retire(idle);
    else throw new AntigravityError("busy");
  }

  private clearWarmStandby(): void {
    const standby = this.warmStandby;
    if (!standby) return;
    this.warmStandby = undefined;
    clearTimeout(standby.timer);
    standby.process.close();
  }

  private stashWarmStandby(
    process: AntigravityAcpProcess,
    info: InitializeResponse,
    permissionMode: SessionPermissionMode,
  ): boolean {
    if (this.stopped || !process.alive || this.warmStandby
      || this.totalProcesses >= (this.options.maxProcesses ?? 8)) {
      return false;
    }
    const timer = setTimeout(() => this.clearWarmStandby(), this.options.warmStandbyIdleMs ?? WARM_STANDBY_IDLE_MS);
    timer.unref();
    const standby: WarmStandby = { process, info, permissionMode, timer };
    process.setHandlers({
      update: () => {},
      permission: async () => cancelPermission,
      close: () => {
        if (this.warmStandby === standby) {
          this.warmStandby = undefined;
          clearTimeout(standby.timer);
        }
      },
    });
    this.warmStandby = standby;
    return true;
  }

  private takeWarmStandby(permissionMode?: SessionPermissionMode): { process: AntigravityAcpProcess; info: InitializeResponse } | undefined {
    const standby = this.warmStandby;
    const requested = permissionMode ?? "ask";
    if (!standby || !sameLaunchMode(standby.permissionMode, requested)) return undefined;
    this.warmStandby = undefined;
    clearTimeout(standby.timer);
    if (!standby.process.alive) return undefined;
    return { process: standby.process, info: standby.info };
  }

  private scheduleWarmStandby(permissionMode?: SessionPermissionMode): void {
    if (!this.options.autoReplenishWarmStandby || this.stopped || this.warmStandby || this.warmStandbyInFlight) return;
    const max = this.options.maxProcesses ?? 8;
    // 至少保留 1 个余量给真实会话，避免待机进程抢占并发名额。
    if (this.totalProcesses + 1 >= max) return;
    void this.warmup(permissionMode);
  }

  private async open(
    slot: SessionSlot,
    restoreId?: string,
    model?: string,
    permissionMode?: SessionPermissionMode,
    reasoningEffort?: SessionReasoningEffort,
  ): Promise<void> {
    const handlers = {
      update: (notification: SessionNotification) => this.update(slot, notification),
      permission: (request: RequestPermissionRequest, signal: AbortSignal) => this.requestPermission(slot, request, signal),
      elicitation: (request: CreateElicitationRequest, signal: AbortSignal) => this.requestElicitation(slot, request, signal),
      close: () => this.retire(slot),
    };
    const warmed = this.takeWarmStandby(permissionMode);
    let process: AntigravityAcpProcess;
    let info: InitializeResponse;
    if (warmed) {
      process = slot.process = warmed.process;
      process.setHandlers(handlers);
      info = warmed.info;
    } else {
      process = slot.process = new AntigravityAcpProcess(this.command, slot.cwd, handlers, this.options.spawn, permissionMode);
      info = await process.initialize();
    }
    slot.launchPermissionMode = permissionMode ?? "ask";
    slot.promptCapabilities = readPromptCapabilities(info);
    const args = { cwd: slot.cwd, mcpServers: [] };
    let configOptions: SessionConfigOption[] | undefined;
    let modelsInfo: AntigravitySessionModelsInfo | undefined;
    if (restoreId) {
      // 不发送历史或创建替代会话；load 的旧通知也不会进入当前轮次。
      try {
        if (info.agentCapabilities?.sessionCapabilities?.resume != null) {
          const result = await process.call<ResumeSessionResponse & { models?: AntigravitySessionModelsInfo }>(
            (agent) => agent.request("session/resume", { ...args, sessionId: restoreId }),
            ACP_SESSION_OPEN_TIMEOUT,
          );
          configOptions = result.configOptions ?? undefined;
          modelsInfo = result.models ?? undefined;
        } else if (info.agentCapabilities?.loadSession === true) {
          const result = await process.call<ResumeSessionResponse & { models?: AntigravitySessionModelsInfo }>(
            (agent) => agent.request("session/load", { ...args, sessionId: restoreId }),
            ACP_SESSION_OPEN_TIMEOUT,
          );
          configOptions = result.configOptions ?? undefined;
          modelsInfo = result.models ?? undefined;
        } else throw new AntigravityError("resume");
      } catch (error) { throw antigravityError(error, "resume"); }
      slot.providerSessionId = restoreId;
    } else {
      const result = await process.call<NewSessionResponse & { models?: AntigravitySessionModelsInfo; _meta?: unknown }>(
        (agent) => agent.request("session/new", args),
        ACP_SESSION_OPEN_TIMEOUT,
      );
      if (typeof result?.sessionId !== "string" || !result.sessionId.trim()
        || result.sessionId.length > 512) throw new AntigravityError("startup");
      const tier = extractAntigravityTier(result._meta);
      if (tier) this.accountTier = tier;
      slot.providerSessionId = result.sessionId;
      configOptions = result.configOptions ?? undefined;
      modelsInfo = result.models ?? undefined;
    }
    this.syncConfigOptions(slot, configOptions, modelsInfo);
    if (model) await this.setModel(slot, model, slot.configOptions);
    if (reasoningEffort) await this.setReasoningEffort(slot, reasoningEffort, slot.configOptions);
    await this.setPermissionMode(slot, permissionMode, slot.configOptions);
    if (warmed && info.agentCapabilities?.sessionCapabilities?.close != null) {
      this.scheduleWarmStandby(permissionMode);
    }
  }

  private async setModel(slot: SessionSlot, model?: string, configOptions?: SessionConfigOption[]): Promise<void> {
    const selected = model?.trim();
    if (!selected || selected === slot.model) return;
    // 未提供模型配置或目标模型不在可选列表中时直接拒绝，避免静默沿用旧模型发送 prompt。
    if (!configOptions || !hasModelOption(configOptions, selected)) throw new AntigravityError("failed");
    // 会话当前已处于目标模型时跳过冗余 RPC，减少冷启动往返耗时。
    if (currentConfigValue(configOptions, "model") === selected) {
      slot.model = selected;
      return;
    }
    const configId = configOptionId(configOptions, "model") ?? "model";
    const result = await slot.process!.call<{ configOptions?: SessionConfigOption[] }>((agent) => agent.request("session/set_config_option", {
      sessionId: slot.providerSessionId!, configId, value: selected,
    }));
    // 必须校验 ACP 回包确认当前模型已切换为目标值，避免未确认切换时误发 prompt。
    if (currentConfigValue(result?.configOptions, "model") !== selected) {
      throw new AntigravityError("failed");
    }
    slot.model = selected;
    this.syncConfigOptions(slot, result?.configOptions);
    // 切换模型后以 ACP 返回的最新思考档位为准，避免跨模型沿用旧缓存档位。
    slot.reasoningEffort = currentConfigValue(slot.configOptions, "thought_level");
  }

  private async setReasoningEffort(
    slot: SessionSlot,
    reasoningEffort?: SessionReasoningEffort,
    configOptions?: SessionConfigOption[],
  ): Promise<void> {
    const selected = reasoningEffort?.trim();
    if (!selected || selected === slot.reasoningEffort) return;
    if (!configOptions || !hasConfigOptionId(configOptions, "thought_level")) return;
    if (!hasConfigOptionValue(configOptions, "thought_level", selected)) {
      throw new AntigravityError("failed");
    }
    if (currentConfigValue(configOptions, "thought_level") === selected) {
      slot.reasoningEffort = selected;
      return;
    }
    const configId = configOptionId(configOptions, "thought_level") ?? "thought_level";
    const result = await slot.process!.call<{ configOptions?: SessionConfigOption[] }>((agent) => agent.request("session/set_config_option", {
      sessionId: slot.providerSessionId!, configId, value: selected,
    }));
    slot.reasoningEffort = selected;
    this.syncConfigOptions(slot, result?.configOptions);
  }

  private async setPermissionMode(
    slot: SessionSlot,
    permissionMode?: SessionPermissionMode,
    configOptions?: SessionConfigOption[],
  ): Promise<void> {
    if (permissionMode === "full") {
      slot.permissionMode = "full";
      return;
    }
    const nativeMode = nativePermissionMode(permissionMode);
    if (!nativeMode || permissionMode === slot.permissionMode) return;
    if (!configOptions || !hasConfigOptionId(configOptions, "mode")) return;
    if (!hasConfigOptionValue(configOptions, "mode", nativeMode)) throw new AntigravityError("failed");
    // ACP 会话当前已是目标权限模式时跳过冗余 RPC，减少冷启动往返耗时。
    if (currentConfigValue(configOptions, "mode") === nativeMode) {
      slot.permissionMode = permissionMode;
      return;
    }
    const configId = configOptionId(configOptions, "mode") ?? "mode";
    const result = await slot.process!.call<{ configOptions?: SessionConfigOption[] }>((agent) => agent.request("session/set_config_option", {
      sessionId: slot.providerSessionId!, configId, value: nativeMode,
    }));
    slot.permissionMode = permissionMode;
    this.syncConfigOptions(slot, result?.configOptions);
  }

  private async discoverModelOptions(permissionMode: SessionPermissionMode = "ask", signal?: AbortSignal): Promise<AntigravityModelOption[]> {
    signal?.throwIfAborted();
    let probe: AntigravityAcpProcess | undefined;
    let retainedAsStandby = false;
    const abort = () => probe?.close(new AntigravityError("cancelled"));
    signal?.addEventListener("abort", abort, { once: true });
    try {
      const cwd = this.options.cwd ?? homedir();
      probe = new AntigravityAcpProcess(this.command, cwd, {
        update: () => {}, permission: async () => cancelPermission, close: () => {},
      }, this.options.spawn, permissionMode);
      this.probes.add(probe);
      const info = await probe.initialize();
      signal?.throwIfAborted();
      const result = await probe.call<NewSessionResponse & { models?: AntigravitySessionModelsInfo; _meta?: unknown }>(
        (agent) => agent.request("session/new", { cwd, mcpServers: [] }),
        ACP_SESSION_OPEN_TIMEOUT,
      );
      signal?.throwIfAborted();
      const tier = extractAntigravityTier(result._meta);
      if (tier) this.accountTier = tier;
      const models = modelOptionsFromSessionResult(result.configOptions ?? undefined, result.models ?? undefined);
      // 探测只为读取模型目录；若 CLI 支持 session/close，立即关闭空会话并保留热进程给下一条真实会话复用。
      const supportsClose = info.agentCapabilities?.sessionCapabilities?.close != null;
      if (result.sessionId && supportsClose) {
        await probe.call((agent) => agent.request("session/close", { sessionId: result.sessionId }), 3000).catch(() => undefined);
        this.probes.delete(probe);
        retainedAsStandby = this.stashWarmStandby(probe, info, permissionMode);
      }
      return models;
    } catch (error) {
      if (signal?.aborted) throw new AntigravityError("cancelled");
      return [];
    } finally {
      signal?.removeEventListener("abort", abort);
      if (probe && !retainedAsStandby) {
        probe.close();
        this.probes.delete(probe);
      }
    }
  }

  private async run(slot: SessionSlot, active: ActiveTurn, prompt: Array<Record<string, unknown>>): Promise<void> {
    const turn = active.ready!;
    let status: "completed" | "failed" | "cancelled" = "failed";
    let error: string | undefined;
    try {
      const result = await slot.process!.call<PromptResponse>((agent) => agent.request("session/prompt", {
        sessionId: turn.providerSessionId, prompt,
      }), 60 * 60_000);
      if (result?.usage) {
        const tokenUsage = normalizeAntigravityTurnTokenUsage(
          result.usage,
          slot.contextWindow,
          slot.contextUsedTokens,
        );
        if (tokenUsage) {
          this.emit({
            ...turn,
            type: "output",
            output: {
              eventType: "thread/tokenUsage/updated",
              chunk: "",
              jsonPayload: {
                sourceProvider: "antigravity",
                turnId: turn.turnId,
                tokenUsage,
              },
            },
          });
        }
      }
      switch (result?.stopReason) {
        case "cancelled": status = "cancelled"; break;
        case "end_turn": status = "completed"; break;
        case "max_tokens": error = new AntigravityError("max_tokens").message; break;
        case "max_turn_requests": error = new AntigravityError("max_turn_requests").message; break;
        case "refusal": error = new AntigravityError("refusal").message; break;
        default: error = new AntigravityError("failed").message;
      }
    } catch (failure) {
      status = active.cancelled ? "cancelled" : "failed";
      if (!active.cancelled) error = antigravityError(failure, "failed").message;
    } finally {
      this.expireApprovals(active);
      try {
        active.output!.finish(status);
        if (!active.steered) {
          this.emit({ ...turn, type: "finished", status, error });
        }
      } finally {
        if (slot.active === active) slot.active = undefined;
        active.settle();
        if (!active.steered && this.slots.get(slot.sessionId) === slot) {
          // 把最近使用的进程放在队尾，满额时优先释放最旧的空闲进程。
          this.slots.delete(slot.sessionId);
          this.slots.set(slot.sessionId, slot);
          slot.idleTimer = setTimeout(() => this.retire(slot), this.options.idleMs ?? 30 * 60_000);
          slot.idleTimer.unref();
        }
      }
    }
  }

  private update(slot: SessionSlot, notification: SessionNotification): void {
    if (notification.sessionId === slot.providerSessionId && notification.update.sessionUpdate === "config_option_update") {
      try {
        slot.modelUpdates = (slot.modelUpdates ?? 0) + 1;
        if (slot.modelUpdates > 256) throw new AntigravityError("limit");
        const previousModel = currentConfigValue(slot.configOptions, "model") ?? slot.model;
        this.syncConfigOptions(slot, notification.update.configOptions);
        const nextModel = currentConfigValue(slot.configOptions, "model") ?? slot.model;
        if (nextModel && nextModel !== previousModel && slot.active?.ready && !slot.active.cancelled) {
          slot.model = nextModel;
          this.emit({ ...slot.active.ready, type: "model", model: nextModel });
        }
      } catch (error) {
        slot.process?.close(antigravityError(error, "failed"));
      }
      return;
    }
    const active = slot.active;
    if (!active || active.cancelled || this.slots.get(slot.sessionId) !== slot) return;
    if (!active.ready) {
      if (++active.setupUpdates > 8192) slot.process?.close(new AntigravityError("limit"));
      return;
    }
    if (notification.sessionId !== slot.providerSessionId) return;
    if (notification.update.sessionUpdate === "usage_update") {
      if (Number.isFinite(notification.update.size) && notification.update.size > 0) {
        slot.contextWindow = Math.trunc(notification.update.size);
      }
      if (Number.isFinite(notification.update.used) && notification.update.used >= 0) {
        slot.contextUsedTokens = Math.trunc(notification.update.used);
      }
    }
    try { active.output?.update(notification.update); }
    catch (error) { slot.process?.close(antigravityError(error, "failed")); }
  }

  private async requestPermission(slot: SessionSlot, request: RequestPermissionRequest, signal: AbortSignal): Promise<RequestPermissionResponse> {
    const active = slot.active;
    const turn = active?.ready;
    if (!turn || !active || active.cancelled || signal.aborted || this.slots.get(slot.sessionId) !== slot
      || turn.providerSessionId !== request.sessionId || active.approvals.size >= 16
      || ++active.permissionCount > 128
      || request.options.length === 0 || request.options.length > 32) return cancelPermission;
    const single = (kind: "allow_once" | "allow_always" | "reject_once"): string | undefined => {
      const candidates = request.options.filter((option) => option.kind === kind);
      const id = candidates.length === 1 ? candidates[0]?.optionId : undefined;
      return id && id.length <= 512 && request.options.filter((option) => option.optionId === id).length === 1 ? id : undefined;
    };
    const allow = single("allow_once");
    const always = single("allow_always");
    const reject = single("reject_once");
    // 不把长期选项降格成单次授权；没有足够明确的操作说明也不弹批准按钮。
    let tool: { title: string; kind: string; command?: string } | undefined;
    try { tool = active.output?.permissionTool(request.toolCall); }
    catch (error) { slot.process?.close(antigravityError(error, "failed")); return cancelPermission; }
    const rawSummary = tool?.title?.trim();
    if (!rawSummary || rawSummary === "工具") return cancelPermission;
    // 超长命令标题（如多文件 git add/commit）不能静默取消，否则 ACP 会直接中止整轮且无报错；
    // 改为按 UTF-8 字节边界截断摘要，并在命令被截断时把有界命令内容保留到 command 供人工审查。
    const summaryTruncated = truncateUtf8Text(rawSummary, MAX_PERMISSION_SUMMARY_BYTES);
    const summary = summaryTruncated.truncated
      ? `${truncateUtf8Text(rawSummary, MAX_PERMISSION_SUMMARY_BYTES - 3).text}...`
      : summaryTruncated.text;
    const rawCommand = tool?.command?.trim()
      || (tool?.kind === "execute" && summaryTruncated.truncated ? rawSummary : undefined);
    const command = rawCommand
      ? truncateUtf8Text(rawCommand, MAX_PERMISSION_COMMAND_BYTES).text
      : undefined;
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const expire = () => finish(cancelPermission, true);
      const timer = setTimeout(expire, this.options.approvalMs ?? 10 * 60_000);
      const finish = (response: RequestPermissionResponse, expired: boolean) => {
        if (!active.approvals.delete(requestId)) return;
        clearTimeout(timer);
        signal.removeEventListener("abort", expire);
        resolve(response);
        if (expired) this.emit({ ...turn, type: "approval-expired", requestId });
      };
      active.approvals.set(requestId, { allow, always, reject, finish });
      signal.addEventListener("abort", expire, { once: true });
      try {
        this.emit({ ...turn, type: "approval", requestId, summary, toolKind: tool?.kind, command,
          canApprove: Boolean(allow), canAlwaysApprove: Boolean(always) });
      }
      catch { expire(); }
    });
  }

  private async requestElicitation(
    slot: SessionSlot,
    request: CreateElicitationRequest,
    signal: AbortSignal,
  ): Promise<CreateElicitationResponse> {
    const active = slot.active;
    const turn = active?.ready;
    const requestSessionId = "sessionId" in request && typeof request.sessionId === "string"
      ? request.sessionId
      : undefined;
    if (
      !turn || !active || active.cancelled || signal.aborted || this.slots.get(slot.sessionId) !== slot
      || (requestSessionId && turn.providerSessionId !== requestSessionId)
      || active.elicitations.size >= 16
      || ++active.elicitationCount > 64
    ) {
      return cancelElicitation;
    }
    const parsed = parseAntigravityElicitation(request);
    if (!parsed) return cancelElicitation;

    const toolCallId = "toolCallId" in request && typeof request.toolCallId === "string" && request.toolCallId.trim()
      ? request.toolCallId.trim().slice(0, 256)
      : undefined;
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const expire = () => finish(cancelElicitation, true);
      const timer = setTimeout(expire, this.options.approvalMs ?? 10 * 60_000);
      const finish = (response: CreateElicitationResponse, expired: boolean) => {
        if (!active.elicitations.delete(requestId)) return;
        clearTimeout(timer);
        signal.removeEventListener("abort", expire);
        resolve(response);
        if (expired) this.emit({ ...turn, type: "input-expired", requestId });
      };
      active.elicitations.set(requestId, { parsed, finish });
      signal.addEventListener("abort", expire, { once: true });
      try {
        this.emit({
          ...turn,
          type: "input-requested",
          requestId,
          ...(toolCallId ? { toolCallId } : {}),
          summary: parsed.summary,
          questions: parsed.questions,
        });
      } catch {
        expire();
      }
    });
  }

  private expireApprovals(active: ActiveTurn): void {
    for (const pending of active.approvals.values()) pending.finish(cancelPermission, true);
    for (const pending of active.elicitations.values()) pending.finish(cancelElicitation, true);
  }

  private retire(slot: SessionSlot): void {
    if (this.slots.get(slot.sessionId) !== slot) return;
    this.slots.delete(slot.sessionId);
    clearTimeout(slot.idleTimer);
    if (slot.active) this.expireApprovals(slot.active);
    slot.process?.close();
  }

  private emit(event: RuntimeEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

function cloneModelOptions(models: AntigravityModelOption[]): AntigravityModelOption[] {
  return models.map((model) => ({
    ...model,
    ...(model.supportedReasoningEfforts ? { supportedReasoningEfforts: [...model.supportedReasoningEfforts] } : {}),
    ...(model.reasoning ? { reasoning: structuredClone(model.reasoning) } : {}),
  }));
}

function selectConfigValues(option: SessionConfigOption | undefined): Array<{ value: string; name: string }> {
  if (!option || option.type !== "select" || !Array.isArray(option.options)) return [];
  return option.options.flatMap((item) => "value" in item ? [item] : item.options)
    .map((item) => ({ value: item.value.trim(), name: item.name.trim() || item.value.trim() }))
    .filter((item) => Boolean(item.value));
}

function splitModelVariantEffort(
  modelId: string,
  sortedKnownEfforts: readonly string[],
): { baseId: string; effort: string } | undefined {
  for (const effort of sortedKnownEfforts) {
    if (modelId.length <= effort.length + 1) continue;
    const separator = modelId[modelId.length - effort.length - 1];
    if ((separator === "-" || separator === ":") && modelId.endsWith(effort)) {
      return {
        baseId: modelId.slice(0, modelId.length - effort.length - 1),
        effort,
      };
    }
  }
  return undefined;
}

function extractVariantLabelBase(
  rawName: string | undefined,
  effort: string,
  effortLabel: string | undefined,
): string | undefined {
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (!name || !name.endsWith(")")) return undefined;
  const openParen = name.lastIndexOf(" (");
  if (openParen <= 0) return undefined;
  const suffixLabel = name.slice(openParen + 2, -1).trim().toLowerCase();
  if (!suffixLabel) return undefined;
  if (
    suffixLabel !== effort.toLowerCase()
    && suffixLabel !== effortLabel?.trim().toLowerCase()
  ) {
    return undefined;
  }
  const baseLabel = name.slice(0, openParen).trim();
  return baseLabel || undefined;
}

function appendBoundedEffort(
  target: Map<string, string[]>,
  key: string,
  effort: string,
): void {
  let list = target.get(key);
  if (!list) {
    list = [];
    target.set(key, list);
  }
  if (list.length < MAX_THOUGHT_OPTIONS && !list.includes(effort)) {
    list.push(effort);
  }
}

function sortEfforts(efforts: string[]): string[] {
  return efforts.slice().sort((a, b) => {
    const ai = CANONICAL_EFFORT_ORDER.indexOf(a as (typeof CANONICAL_EFFORT_ORDER)[number]);
    const bi = CANONICAL_EFFORT_ORDER.indexOf(b as (typeof CANONICAL_EFFORT_ORDER)[number]);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
}

export function modelOptionsFromSessionResult(
  options: SessionConfigOption[] | undefined,
  modelsInfo?: AntigravitySessionModelsInfo,
): AntigravityModelOption[] {
  const baseModels = modelOptionsFromConfig(options).slice(0, MAX_CONFIG_MODEL_OPTIONS);
  if (baseModels.length === 0) return [];
  const thoughtOption = options?.find((option) => option.type === "select"
    && (option.category === "thought_level" || option.id === "thought_level"));
  const thoughtValues = selectConfigValues(thoughtOption).slice(0, MAX_THOUGHT_OPTIONS);
  const effortLabels = new Map<string, string>(thoughtValues.map((item) => [item.value, item.name]));
  const knownEfforts = new Set<string>([...CANONICAL_EFFORT_ORDER, ...effortLabels.keys()]);
  const sortedKnownEfforts = [...knownEfforts].sort((a, b) => b.length - a.length);
  const currentModelId = currentConfigValue(options, "model");
  const currentThought = currentConfigValue(options, "thought_level");

  // 单趟预索引 availableModels：同时兼容 `<modelId>-<effort>`、`<modelId>:<effort>`
  // 以及 agy 自定义/路由模型在 configOptions 中使用显示名 slug 聚合变体的协议格式。
  const availableIds = new Set<string>();
  const effortsById = new Map<string, string[]>();
  const effortsByLabel = new Map<string, string[]>();
  for (const item of (modelsInfo?.availableModels ?? []).slice(0, MAX_AVAILABLE_MODELS)) {
    const modelId = typeof item.modelId === "string" ? item.modelId.trim() : "";
    if (!modelId || modelId.length > 256) continue;
    availableIds.add(modelId);
    const variant = splitModelVariantEffort(modelId, sortedKnownEfforts);
    if (!variant) continue;
    appendBoundedEffort(effortsById, variant.baseId, variant.effort);
    const labelBase = extractVariantLabelBase(item.name, variant.effort, effortLabels.get(variant.effort));
    if (labelBase) appendBoundedEffort(effortsByLabel, labelBase, variant.effort);
  }

  const labelCounts = new Map<string, number>();
  for (const model of baseModels) {
    labelCounts.set(model.label, (labelCounts.get(model.label) ?? 0) + 1);
  }

  return baseModels.map((model) => {
    let matchedEfforts: string[] = [];
    if (availableIds.size > 0) {
      const byId = effortsById.get(model.id);
      const byLabel = !byId && labelCounts.get(model.label) === 1
        ? effortsByLabel.get(model.label)
        : undefined;
      const rawMatched = byId ?? byLabel;
      if (rawMatched && rawMatched.length > 0) {
        matchedEfforts = sortEfforts(rawMatched);
      } else if (model.id === currentModelId && thoughtValues.length > 0) {
        // 当前模型在 configOptions 中已直接暴露 thought_level，即使变体列表未能对齐也按真实配置开放。
        matchedEfforts = thoughtValues.map((item) => item.value);
      }
    } else if (thoughtValues.length > 0) {
      matchedEfforts = thoughtValues.map((item) => item.value);
    }

    if (matchedEfforts.length > 0) {
      const defaultEffort = model.id === currentModelId && currentThought && matchedEfforts.includes(currentThought)
        ? currentThought
        : undefined;
      return {
        ...model,
        supportedReasoningEfforts: matchedEfforts,
        reasoning: {
          status: "supported",
          source: "antigravity-acp",
          efforts: matchedEfforts.map((effort) => ({ id: effort, label: effortLabels.get(effort) ?? effort })),
          ...(defaultEffort ? { defaultEffort } : {}),
        },
      };
    }
    if (availableIds.has(model.id)) {
      return {
        ...model,
        supportedReasoningEfforts: [],
        reasoning: { status: "unsupported", source: "antigravity-acp", efforts: [] },
      };
    }
    return model;
  });
}

function modelOptionsFromConfig(options: SessionConfigOption[] | undefined): AntigravityModelOption[] {
  const result: AntigravityModelOption[] = [];
  const seen = new Set<string>();
  for (const option of options ?? []) {
    if (option.type !== "select" || (option.category !== "model" && option.id !== "model")) continue;
    for (const value of selectConfigValues(option)) {
      if (seen.has(value.value)) continue;
      seen.add(value.value);
      result.push({ id: value.value, label: value.name });
    }
  }
  return result;
}

function readPromptCapabilities(info: { agentCapabilities?: unknown }): AntigravityPromptCapabilities | undefined {
  const capabilities = info.agentCapabilities;
  if (!capabilities || typeof capabilities !== "object") return undefined;
  const prompt = (capabilities as { promptCapabilities?: unknown }).promptCapabilities;
  if (!prompt || typeof prompt !== "object") return undefined;
  const value = prompt as Record<string, unknown>;
  return { image: value.image === true || (value.image !== null && typeof value.image === "object"),
    embeddedContext: value.embeddedContext === true || (value.embeddedContext !== null && typeof value.embeddedContext === "object") };
}

function nativePermissionMode(value?: SessionPermissionMode): "default" | "auto" | undefined {
  if (value === "ask") return "default";
  if (value === "auto") return "auto";
  return undefined;
}

function sameLaunchMode(a?: SessionPermissionMode, b?: SessionPermissionMode): boolean {
  return (a === "full") === (b === "full");
}

function requiresProcessRestart(slot: SessionSlot, requested: SessionPermissionMode): boolean {
  return !sameLaunchMode(slot.launchPermissionMode, requested);
}

function hasConfigOptionId(options: SessionConfigOption[], id: string): boolean {
  return options.some((option) => option.type === "select" && (option.id === id || option.category === id));
}

function configOptionId(options: SessionConfigOption[] | undefined, id: string): string | undefined {
  return options?.find((option) => option.type === "select" && (option.id === id || option.category === id))?.id;
}

function hasConfigOptionValue(options: SessionConfigOption[], id: string, value: string): boolean {
  const target = options.find((option) => option.type === "select" && (option.id === id || option.category === id));
  return selectConfigValues(target).some((item) => item.value === value);
}

function currentConfigValue(options: SessionConfigOption[] | undefined, id: string): string | undefined {
  const target = options?.find((option) => option.type === "select" && (option.id === id || option.category === id));
  return target && typeof target.currentValue === "string" ? target.currentValue : undefined;
}

const ANTIGRAVITY_INLINE_IMAGE_BYTES = 2 * 1024 * 1024;

async function buildAntigravityPromptContent(
  prompt: string,
  attachments: SessionAttachment[],
  capabilities?: AntigravityPromptCapabilities,
): Promise<Array<Record<string, unknown>>> {
  const content: Array<Record<string, unknown>> = [{ type: "text", text: prompt }];
  let inlineImageBytes = 0;
  for (const attachment of attachments) {
    const uri = pathToFileURL(attachment.absolutePath).href;
    if (attachment.kind === "image" && capabilities?.image && attachment.size > 0
      && attachment.size <= MAX_INLINE_ATTACHMENT_BYTES
      && inlineImageBytes + attachment.size <= ANTIGRAVITY_INLINE_IMAGE_BYTES) {
      const stat = await fs.stat(attachment.absolutePath);
      if (stat.size !== attachment.size) throw new AntigravityError("failed");
      const bytes = await fs.readFile(attachment.absolutePath);
      if (bytes.byteLength !== attachment.size) throw new AntigravityError("failed");
      content.push({ type: "image", mimeType: attachment.mimeType, data: bytes.toString("base64"), uri });
      inlineImageBytes += attachment.size;
      continue;
    }
    content.push({ type: "resource_link", name: attachment.originalName, uri,
      mimeType: attachment.mimeType, size: attachment.size,
      description: "rCodex 上传的附件，请按需读取。" });
    if (attachment.extractedTextAbsolutePath) {
      content.push({ type: "resource_link", name: `${attachment.originalName}.extracted.txt`,
        uri: pathToFileURL(attachment.extractedTextAbsolutePath).href,
        mimeType: "text/plain" });
    }
  }
  return content;
}

function hasModelOption(options: SessionConfigOption[], model: string): boolean {
  return modelOptionsFromConfig(options).some((option) => option.id === model);
}


function nonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

/**
 * 将 ACP `session/prompt` 返回的单轮 `usage` 归一化为 Gateway 统一的 `thread/tokenUsage/updated` 载荷。
 * 注意：agy acp 的 `inputTokens` 在有缓存命中时仅代表未命中缓存的输入量（与 `cachedReadTokens` 互斥），
 * 而 Gateway `usage-ledger` 约定 `inputTokens` 为包含 `cachedInputTokens` 的总输入量，因此需在此对齐。
 */
export function normalizeAntigravityTurnTokenUsage(
  usage: AcpUsage | null | undefined,
  modelContextWindow?: number,
  contextUsedTokens?: number,
): Record<string, unknown> | undefined {
  if (!usage || typeof usage !== "object") return undefined;
  const rawInput = nonNegativeInt(usage.inputTokens);
  const cachedRead = nonNegativeInt(usage.cachedReadTokens);
  const cachedWrite = nonNegativeInt(usage.cachedWriteTokens);
  const output = nonNegativeInt(usage.outputTokens);
  const reasoning = nonNegativeInt(usage.thoughtTokens);
  const explicitTotal = nonNegativeInt(usage.totalTokens);

  if (rawInput === 0 && cachedRead === 0 && cachedWrite === 0 && output === 0 && explicitTotal === 0) {
    return undefined;
  }

  // agy acp 实测：rawInput + cachedRead + output === explicitTotal，说明 rawInput 不含 cachedRead。
  const inputExcludesCache = cachedRead > 0 && (explicitTotal === 0 || rawInput + cachedRead + output <= explicitTotal);
  const inputTokens = inputExcludesCache ? rawInput + cachedRead + cachedWrite : rawInput + cachedWrite;
  const totalTokens = explicitTotal > 0 ? explicitTotal : inputTokens + output;

  const block = {
    totalTokens,
    inputTokens,
    cachedInputTokens: cachedRead,
    outputTokens: output,
    reasoningOutputTokens: reasoning,
  };
  const contextTokens = nonNegativeInt(contextUsedTokens);
  return {
    mode: "delta",
    total: block,
    // 整轮计账与当前上下文快照不能混用：turnUsage 记录整轮消耗，last 仅保留上下文占用快照，避免把 3M 整轮累计当成上下文占用。
    turnUsage: block,
    last: {
      inputTokens: contextTokens,
      cachedInputTokens: 0,
      outputTokens: 0,
      totalTokens: contextTokens,
    },
    ...(modelContextWindow && modelContextWindow > 0 ? { modelContextWindow } : {}),
  };
}
