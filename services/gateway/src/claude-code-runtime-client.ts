import type { RuntimeInstance } from "./agent-resource-monitor.js";
import { tmpdir } from "node:os";
import { accountEnv } from "./claude-account-service.js";
import { randomUUID } from "node:crypto";
import { ClaudeSubagentStopController, type SubagentStopResult } from "./claude-subagent-stop.js";
import { EventEmitter } from "node:events";
import { execFile, spawn } from "node:child_process";
import { createRequire } from "node:module";
import type {
  query,
  CanUseTool,
  PermissionMode,
  SDKMessage,
  SDKUserMessage,
  Query,
} from "@anthropic-ai/claude-agent-sdk";
import { loadDefaultClaudeAgentSdkQuery } from "./claude-runtime-installer.js";
import type {
  AgentInfo,
  McpServerStatus,
  SlashCommand,
} from "@anthropic-ai/claude-agent-sdk";
import { buildClaudeCodeProcessEnv } from "./claude-code-config-service.js";
import { discoverLocalCli, isExecutableInProcessPath } from "./cli-discovery.js";
import { createClaudeSettingsOverlay, type ClaudeSettingsOverlay } from "./claude-code-settings-overlay.js";
import type { ClaudeCodeRuntimeConfig } from "./claude-code-config.js";
import type { GatewayConfig } from "./config.js";
import type { AgentRuntimeEvent } from "./agent-runtime-event.js";
import { ClaudeSdkTimelineAdapter } from "./claude-sdk-timeline-adapter.js";
import { buildClaudeCodeSystemPrompt } from "./claude-code-system-prompt.js";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";
import type { RuntimeModelOption } from "./runtime-models.js";
import type { ClaudeSubagentTaskUpdate } from "./claude-subagent-task-events.js";
import { ClaudeTaskDetailRouter, type ClaudeDetailBatch } from "./claude-task-detail-router.js";
import { ClaudeSessionProjection } from "./claude-code-session-projection.js";
import { ClaudeBackgroundActivity } from "./claude-background-activity.js";
import { ClaudeInputRequests } from "./claude-input-requests.js";
import { ClaudePermissionRequests } from "./claude-permission-requests.js";
import type { InputRequestQuestion } from "./input-request.js";
import { ClaudeToolDotFilter } from "./claude-tool-dot-filter.js";
import { ClaudeContextUsageObserver, extractClaudeContextWindow, type ClaudeContextUsage } from "./claude-context-usage.js";
import type { SessionPlanStep, SessionPlanStepStatus } from "./protocol.js";

const require = createRequire(import.meta.url);

function resolveClaudeSdkExecutable(command: string): string | undefined {
  if (command !== "claude") return command;
  // 在 launchd/systemd 最小 PATH 下若 PATH 中找不到 claude，则回退使用统一发现引擎命中的绝对路径。
  if (isExecutableInProcessPath("claude")) return undefined;
  return discoverLocalCli("claude-code").executable;
}

export interface ClaudeTurnInput {
  sessionId: string;
  workspacePath: string;
  prompt: string;
  providerSessionId?: string;
  model?: string;
  reasoningEffort?: string;
  /** 会话绑定的不可变配置快照；未提供时仅用于兼容旧调用。 */
  providerConfig?: ClaudeCodeRuntimeConfig;
  /** 可选注入 Gateway 级 stdio MCP Servers（如 rcodex_memory）。 */
  mcpServers?: Record<string, { command: string; args: string[]; env?: Record<string, string> }>;
}

const CLAUDE_EXTENSION_PROBE_TIMEOUT_MS = 8_000;

/** Claude CLI 控制通道返回的原始扩展目录，由扩展中心负责规范化和裁剪。 */
export interface ClaudeExtensionSnapshot {
  commands: SlashCommand[];
  agents: AgentInfo[];
  mcpServers: McpServerStatus[];
}

export interface ClaudeTurnStarted {
  providerSessionId: string;
  activeTurnId: string;
}

export type ClaudeRuntimeEvent =
  | { type: "input-requested"; sessionId: string; providerSessionId: string; turnId: string;
      backendRequestId: string; toolUseId: string; questions: InputRequestQuestion[] }
  | { type: "input-closed"; sessionId: string; providerSessionId: string; backendRequestId: string }
  | { type: "approval-closed"; sessionId: string; providerSessionId: string; backendRequestId: string }
  | {
      type: "agent-runtime";
      sessionId: string;
      providerSessionId: string;
      event: AgentRuntimeEvent;
    }
  | {
      type: "started";
      sessionId: string;
      providerSessionId: string;
      modelLabel?: string;
    }
  | {
      type: "output";
      sessionId: string;
      providerSessionId: string;
      chunk: string;
      eventType: string;
      jsonPayload: Record<string, unknown>;
    }
  | {
      type: "status";
      sessionId: string;
      providerSessionId: string;
      status:
        "running" | "waiting-approval" | "completed" | "failed" | "cancelled";
      activeTurnId?: string;
      modelLabel?: string;
    }
  | {
      type: "approval-requested";
      sessionId: string;
      providerSessionId: string;
      turnId: string;
      backendRequestId: string;
      toolName: string;
      summary: string;
      reason: string;
      command?: string;
      cwd?: string;
      rawEvent: Record<string, unknown>;
    }
  | {
      type: "finished";
      turnId?: string;
      sessionId: string;
      providerSessionId: string;
      status: "completed" | "failed" | "cancelled";
      exitCode: number | null;
    }
  | {
      type: "subagent-output";
      sessionId: string;
      providerSessionId: string;
      threadId: string;
      agentId: string;
      eventType: string;
      jsonPayload: Record<string, unknown>;
    }
  | {
      type: "plan";
      sessionId: string;
      providerSessionId: string;
      turnId: string;
      explanation: string | null;
      steps: SessionPlanStep[];
    }
  | {
      // Task/Agent 工具启动的子 Agent 生命周期，由 Session Manager 合并进子 Agent 快照。
      type: "subagent";
      sessionId: string;
      providerSessionId: string;
      turnId: string;
      update: ClaudeSubagentTaskUpdate;
    };

type ClaudeRuntimeListener = (event: ClaudeRuntimeEvent) => void;

/** 当前轮次已不再接收输入（未运行、正在收尾或已中断）时抛出，上层据此返回“暂时不能插话”。 */
export class ClaudeSteerUnavailableError extends Error {
  constructor(message = "当前 Claude Code 轮次已结束或正在收尾，暂时不能插话") {
    super(message);
    this.name = "ClaudeSteerUnavailableError";
  }
}

/**
 * 喂给 SDK 流式输入模式的用户消息队列。
 * 字符串 prompt 会让 SDK 在首个 result 后立即关闭 stdin，进程无法再接收插话；
 * 改为 AsyncIterable 后进程会一直等待输入，直到这里 close。
 */
class ClaudeInputQueue implements AsyncIterable<SDKUserMessage> {
  private readonly items: SDKUserMessage[] = [];
  private waiter?: () => void;
  private closed = false;

  get isClosed(): boolean {
    return this.closed;
  }

  push(message: SDKUserMessage): boolean {
    if (this.closed) {
      return false;
    }
    this.items.push(message);
    this.wake();
    return true;
  }

  close(): void {
    this.closed = true;
    this.wake();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<SDKUserMessage> {
    while (true) {
      const next = this.items.shift();
      if (next) {
        yield next;
        continue;
      }
      if (this.closed) {
        return;
      }
      await new Promise<void>((resolve) => {
        this.waiter = resolve;
      });
    }
  }

  private wake(): void {
    const waiter = this.waiter;
    this.waiter = undefined;
    waiter?.();
  }
}

/**
 * 一个会话的长驻 SDK 查询（一个 claude 进程）。插话写入同一进程；轮次结束后进程不立即退出，
 * 而是空闲待命，下一轮配置不变时直接把新消息写入，省掉进程冷启动与 resume 重新加载会话记录。
 */
interface ClaudeLiveTurn {
  startedAt: number;
  pid?: number;
  query: Query;
  /** 启动值仅作兜底，init/status 上报后以 SDK 实际模式为准。 */
  permissionMode: string;
  settingsOverlay: ClaudeSettingsOverlay;
  input: ClaudeInputQueue;
  /** 启动进程时的配置指纹；下一轮指纹不同（换模型/思考强度/Provider 配置等）则重启进程。 */
  warmKey: string;
  /** 允许轮次结束后常驻；中断、兜底收尾或旧版 CLI 时关闭。 */
  allowWarm: boolean;
  providerSessionId: string;
  modelLabel?: string;
  /** 当前轮次是否已发出 finished；常驻待命期间为 true。 */
  turnFinished: boolean;
  turnStatus: "completed" | "failed" | "cancelled";
  /** 进入空闲待命的时间，用于超出常驻上限时淘汰最久未用的进程。 */
  warmSince?: number;
  warmTimer?: NodeJS.Timeout;
  activeTurnId: string;
  /** 已写入的用户消息数（首条 prompt + 插话）。 */
  inputCount: number;
  /** 最近一次 result 到达时已写入的消息数；与 inputCount 相等说明之后没有新输入。 */
  inputCountAtLastResult: number;
  /** CLI 是否发出过 session_state_changed；旧版 CLI 不发时退回“result 即收尾”。 */
  sawSessionState: boolean;
  background: ClaudeBackgroundActivity;
  /** 后台结果可能自动唤醒主线程；旧 result 不能关闭这次续跑。 */
  awaitingContinuation: boolean;
  stopRequested: boolean;
  idleObserved: boolean;
  backgroundSettle?: NodeJS.Immediate;
  terminalError?: string;
  /** 旧版 session-output 管道的助手消息分段号；插话后的回复另起一段，避免覆盖插话前的文本。 */
  segment: number;
  rotateSegmentOnNextMessage: boolean;
  completedTextEmitted: boolean;
  /** 暖进程跨轮保留任务映射，迟到子输出不能污染下一轮。 */
  detailRouter: ClaudeTaskDetailRouter;
  projection: ClaudeSessionProjection;
  contextUsage: ClaudeContextUsageObserver;
  idleCeilingTimer?: NodeJS.Timeout;
  /** 按轮次记录最近发射的 TodoWrite 指纹，防止流式或重复 assistant 帧重复广播。 */
  lastPlanTurnId?: string;
  lastPlanFingerprint?: string;
}

function buildClaudeUserMessage(
  prompt: string,
  priority?: SDKUserMessage["priority"],
): SDKUserMessage {
  return {
    type: "user",
    session_id: "",
    uuid: randomUUID(),
    parent_tool_use_id: null,
    message: { role: "user", content: [{ type: "text", text: prompt }] },
    ...(priority ? { priority } : {}),
  };
}

/** result 之后迟迟等不到 idle（例如后台任务卡住）时的兜底收尾时间，与 SDK 自身上限一致。 */
const CLAUDE_IDLE_CEILING_MS = 10 * 60 * 1000;
const DEFAULT_CLAUDE_WARM_SESSION_MAX = 3;
const DEFAULT_CLAUDE_WARM_SESSION_IDLE_MS = 10 * 60 * 1000;

/** 影响进程启动参数的输入都纳入指纹；任一变化都不能复用旧进程。 */
function buildClaudeWarmKey(
  input: ClaudeTurnInput,
  runtimeConfig: ClaudeCodeRuntimeConfig,
): string {
  return JSON.stringify([
    input.workspacePath,
    input.model?.trim() || runtimeConfig.defaultModel || "",
    input.reasoningEffort ?? "",
    Object.keys(input.mcpServers ?? {}).sort(),
    runtimeConfig,
  ]);
}

interface ClaudeTokenUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timeout: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<T>((_resolve, reject) => {
    timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeout) {
      clearTimeout(timeout);
    }
  });
}

function createDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
} {
  let resolveValue: ((value: T) => void) | undefined;
  let rejectValue: ((error: Error) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveValue = resolve;
    rejectValue = reject;
  });

  return {
    promise,
    resolve: (value) => resolveValue?.(value),
    reject: (error) => rejectValue?.(error),
  };
}

function extractSessionId(message: SDKMessage): string | undefined {
  const sessionId = (message as { session_id?: unknown }).session_id;
  return typeof sessionId === "string" && sessionId.trim().length > 0
    ? sessionId
    : undefined;
}

function stringifyCompact(value: unknown): string {
  return JSON.stringify(value ?? {});
}

function textFromContentBlock(block: unknown): string {
  const item = block as Record<string, unknown>;
  if (typeof item.text === "string") {
    return item.text;
  }

  if (typeof item.content === "string") {
    return item.content;
  }

  return "";
}

function extractAssistantText(message: SDKMessage): string {
  if (message.type !== "assistant") {
    return "";
  }

  const content =
    (message as { message?: { content?: unknown[] } }).message?.content ?? [];
  return content
    .map(textFromContentBlock)
    .filter((item) => item.trim().length > 0)
    .join("\n\n")
    .trim();
}

function extractPartialText(message: SDKMessage): string {
  if (message.type !== "stream_event") {
    return "";
  }

  const event = (message as unknown as { event?: Record<string, unknown> })
    .event;
  const delta = event?.delta as Record<string, unknown> | undefined;
  if (typeof delta?.text === "string") {
    return delta.text;
  }

  return "";
}

function extractResultText(message: SDKMessage): string {
  if (message.type !== "result") {
    return "";
  }

  const result = (message as { result?: unknown }).result;
  return typeof result === "string" ? result.trim() : "";
}

function readUsageInt(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.trunc(value));
  }

  return Math.max(0, Number.parseInt(value?.toString() ?? "", 10) || 0);
}

function extractResultUsage(message: SDKMessage): ClaudeTokenUsage | undefined {
  if (message.type !== "result") {
    return undefined;
  }

  const usage = (message as { usage?: unknown }).usage;
  if (typeof usage !== "object" || usage === null) {
    return undefined;
  }

  const source = usage as Record<string, unknown>;
  const uncachedInputTokens = readUsageInt(source, "input_tokens");
  const cacheCreationInputTokens = readUsageInt(source, "cache_creation_input_tokens");
  const cachedInputTokens = readUsageInt(source, "cache_read_input_tokens");
  const outputTokens = readUsageInt(source, "output_tokens");
  // 与 UsageLedger 契约对齐：Anthropic 原生 input_tokens 不含缓存读写，inputTokens 须统计含缓存的总输入量。
  const inputTokens = uncachedInputTokens + cacheCreationInputTokens + cachedInputTokens;
  const totalTokens = inputTokens + outputTokens;
  if (totalTokens <= 0) {
    return undefined;
  }

  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    totalTokens,
  };
}

function normalizePermissionMode(
  mode: GatewayConfig["claudePermissionMode"],
): PermissionMode {
  return mode;
}

function defaultRuntimeConfig(config: GatewayConfig): ClaudeCodeRuntimeConfig {
  return {
    enabled: config.enableClaudeCode,
    command: config.claudeCommand,
    homePath: config.claudeHomePath,
    defaultModel: config.claudeDefaultModel,
    models: [...config.claudeAvailableModels],
    permissionMode: config.claudePermissionMode,
    autoApprove: config.claudeAutoApprove,
  };
}

function cloneRuntimeConfig(
  config: ClaudeCodeRuntimeConfig,
): ClaudeCodeRuntimeConfig {
  return {
    ...config,
    models: [...config.models],
  };
}

function resolveBundledClaudeExecutable(): string | undefined {
  try {
    return require.resolve("@anthropic-ai/claude-agent-sdk-linux-x64/claude");
  } catch {
    return undefined;
  }
}

const CLAUDE_AVAILABILITY_CACHE_MS = 30_000;
const CLAUDE_VERSION_PROBE_TIMEOUT_MS = 3_000;
const CLAUDE_VERSION_PROBE_MAX_OUTPUT_BYTES = 64 * 1024;

export interface ClaudeAvailability {
  enabled: boolean;
  command: string;
  available: boolean;
  version?: string;
  error?: string;
}

export function probeClaudeCommandVersion(
  command: string,
  env: NodeJS.ProcessEnv,
  timeoutMs = CLAUDE_VERSION_PROBE_TIMEOUT_MS,
): Promise<ClaudeAvailability> {
  return new Promise((resolve) => {
    execFile(
      command,
      ["--version"],
      { env, timeout: timeoutMs, maxBuffer: CLAUDE_VERSION_PROBE_MAX_OUTPUT_BYTES, windowsHide: true },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ enabled: true, command, available: true, version: String(stdout).trim() || undefined });
          return;
        }
        const failure = error as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
        const message = failure.killed
          ? `claude --version 超时（${timeoutMs}ms）`
          : typeof failure.code === "number"
            ? String(stderr).trim() || `claude --version exitCode=${failure.code}`
            : failure.message;
        resolve({ enabled: true, command, available: false, error: message });
      },
    );
  });
}

export class ClaudeCodeRuntimeClient {
  private readonly eventEmitter = new EventEmitter();
  private readonly liveTurns = new Map<string, ClaudeLiveTurn>();
  private readonly permissionRequests = new ClaudePermissionRequests();
  private readonly inputRequests = new ClaudeInputRequests();

  resolveInput(sessionId: string, turnId: string, id: string, answers: Record<string, string[]>, skipped: string[], cancel = false): boolean {
    return this.inputRequests.answer(sessionId, turnId, id, answers, skipped, cancel);
  }
  private readonly timelineAdapter = new ClaudeSdkTimelineAdapter();
  private availabilityCache?: { key: string; at: number; result: ClaudeAvailability };
  private availabilityProbe?: { key: string; promise: Promise<ClaudeAvailability> };

  constructor(
    private readonly config: GatewayConfig,
    private readonly queryFactory?: typeof query,
    private readonly runtimeConfigProvider?: () => ClaudeCodeRuntimeConfig,
  ) {}

  private async resolveQueryFactory(): Promise<typeof query> {
    return this.queryFactory ?? loadDefaultClaudeAgentSdkQuery();
  }

  onEvent(listener: ClaudeRuntimeListener): () => void {
    this.eventEmitter.on("runtime-event", listener);
    return () => {
      this.eventEmitter.off("runtime-event", listener);
    };
  }

  async discoverModels(
    runtimeConfig: ClaudeCodeRuntimeConfig,
    signal: AbortSignal,
  ): Promise<RuntimeModelOption[]> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.throwIfAborted();
    signal.addEventListener("abort", abort, { once: true });
    // 只打开控制通道，不向 SDK 输入用户消息，因此不会触发模型推理或计费。
    async function* metadataPrompt() {
      await new Promise<void>((resolve) => {
        if (controller.signal.aborted) resolve();
        else controller.signal.addEventListener("abort", () => resolve(), { once: true });
      });
    }
    let probe: Query | undefined;
    let settingsOverlay: ClaudeSettingsOverlay | undefined;
    try {
      settingsOverlay = await createClaudeSettingsOverlay(runtimeConfig);
      signal.throwIfAborted();
      const queryFn = await this.resolveQueryFactory();
      probe = queryFn({
        prompt: metadataPrompt(),
        options: {
          abortController: controller,
          ...settingsOverlay.options,
          pathToClaudeCodeExecutable: resolveClaudeSdkExecutable(runtimeConfig.command),
          env: buildClaudeCodeProcessEnv(runtimeConfig),
        },
      });
      const models = await withTimeout(probe.supportedModels(), 5000, "claude_models_timeout");
      signal.throwIfAborted();
      return modelOptionsFromMetadata(models, "claude-sdk");
    } finally {
      signal.removeEventListener("abort", abort);
      controller.abort();
      try { probe?.close(); } finally { await settingsOverlay?.dispose(); }
    }
  }

  /** 保持输入流打开，只发控制请求，不提交用户消息。 */
  async readPlanUsage(runtimeConfig: ClaudeCodeRuntimeConfig, timeoutMs = 15_000) {
    const controller = new AbortController();
    async function* prompt() {
      if (!controller.signal.aborted) {
        await new Promise<void>(resolve => controller.signal.addEventListener("abort", () => resolve(), { once: true }));
      }
    }
    let probe: Query | undefined;
    const read = async () => {
      const queryFn = await this.resolveQueryFactory();
      controller.signal.throwIfAborted();
      probe = queryFn({
        prompt: prompt(),
        options: {
          abortController: controller, cwd: tmpdir(), settingSources: ["user"],
          strictMcpConfig: true, persistSession: false, env: accountEnv(runtimeConfig),
          pathToClaudeCodeExecutable: runtimeConfig.command === "claude" ? undefined : runtimeConfig.command,
        },
      });
      // 部分 SDK 版本没有实验性额度接口，不能因此把已登录账号标成异常。
      if (typeof probe.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET !== "function") {
        throw Object.assign(new Error("claude_usage_unsupported"), { code: "claude_usage_unsupported" });
      }
      const [usage, email] = await Promise.all([
        probe.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
        probe.accountInfo?.().then(info => info.email, () => undefined),
      ]);
      return { usage, email };
    };
    try {
      return await withTimeout(read(), timeoutMs, "claude_usage_timeout");
    } finally {
      controller.abort();
      probe?.close();
    }
  }

  /**
   * 读取 Claude 在指定工作区可见的 Skills / Agents / MCP。与会话使用同一套设置层级和
   * Provider 注入，只打开控制通道、不发送用户消息，因此不会触发模型推理或计费。
   */
  async inspectExtensions(
    runtimeConfig: ClaudeCodeRuntimeConfig,
    workspacePath: string,
    timeoutMs = CLAUDE_EXTENSION_PROBE_TIMEOUT_MS,
  ): Promise<ClaudeExtensionSnapshot> {
    const controller = new AbortController();
    async function* metadataPrompt() {
      await new Promise<void>((resolve) => {
        if (controller.signal.aborted) resolve();
        else controller.signal.addEventListener("abort", () => resolve(), { once: true });
      });
    }
    let probe: Query | undefined;
    let settingsOverlay: ClaudeSettingsOverlay | undefined;
    try {
      settingsOverlay = await createClaudeSettingsOverlay(runtimeConfig);
      const queryFn = await this.resolveQueryFactory();
      probe = queryFn({
        prompt: metadataPrompt(),
        options: {
          abortController: controller,
          cwd: workspacePath,
          ...settingsOverlay.options,
          pathToClaudeCodeExecutable: resolveClaudeSdkExecutable(runtimeConfig.command),
          env: buildClaudeCodeProcessEnv(runtimeConfig),
        },
      });
      const active = probe;
      // 三个查询共享同一次进程初始化，整体给一个超时，避免 CLI 卡住时请求挂起。
      const [commands, agents, mcpServers] = await withTimeout(
        Promise.all([
          active.supportedCommands(),
          active.supportedAgents(),
          active.mcpServerStatus(),
        ]),
        timeoutMs,
        "claude_extensions_timeout",
      );
      return { commands, agents, mcpServers };
    } finally {
      controller.abort();
      try { probe?.close(); } finally { await settingsOverlay?.dispose(); }
    }
  }

  async checkAvailability(): Promise<ClaudeAvailability> {
    const runtimeConfig = this.getRuntimeConfig();
    const bundledExecutable = resolveBundledClaudeExecutable();
    if (!runtimeConfig.enabled) {
      return {
        enabled: false,
        command: runtimeConfig.command || "bundled-sdk",
        available: bundledExecutable != null,
        version: bundledExecutable ? "bundled Claude Agent SDK" : undefined,
        error: "Claude Code provider 未启用",
      };
    }

    if (runtimeConfig.command === "claude" && bundledExecutable) {
      return {
        enabled: true,
        command: "bundled-sdk",
        available: true,
        version: "bundled Claude Agent SDK",
      };
    }

    // Console 摘要与 WS 快照每次都会查询可用性；按命令缓存结果，并给子进程加超时，
    // 避免命令卡住时请求挂起、子进程堆积。
    const cacheKey = runtimeConfig.command;
    const cached = this.availabilityCache;
    const now = Date.now();
    if (cached && cached.key === cacheKey && now - cached.at < CLAUDE_AVAILABILITY_CACHE_MS) {
      return cached.result;
    }
    if (this.availabilityProbe && this.availabilityProbe.key === cacheKey) {
      return this.availabilityProbe.promise;
    }
    const promise = probeClaudeCommandVersion(
      runtimeConfig.command,
      buildClaudeCodeProcessEnv(runtimeConfig),
    ).then((result) => {
      this.availabilityCache = { key: cacheKey, at: Date.now(), result };
      return result;
    }).finally(() => {
      if (this.availabilityProbe?.promise === promise) {
        this.availabilityProbe = undefined;
      }
    });
    this.availabilityProbe = { key: cacheKey, promise };
    return promise;
  }

  async startTurn(input: ClaudeTurnInput): Promise<ClaudeTurnStarted> {
    const runtimeConfig = cloneRuntimeConfig(
      input.providerConfig ?? this.getRuntimeConfig(),
    );
    if (!runtimeConfig.enabled) {
      throw new Error(
        "Claude Code provider 未启用，请设置 GATEWAY_ENABLE_CLAUDE_CODE=true",
      );
    }

    const activeTurnId = randomUUID();
    const warmKey = buildClaudeWarmKey(input, runtimeConfig);
    const existing = this.liveTurns.get(input.sessionId);
    if (existing?.turnFinished) {
      const reused = this.reuseWarmTurn(existing, input, warmKey, activeTurnId);
      if (reused) {
        return reused;
      }
      // 配置已变化：结束旧进程再按新参数 resume，避免两个进程同时写同一份会话记录。
      this.retireLiveTurn(existing);
    }

    const abortController = new AbortController();
    const startup = createDeferred<ClaudeTurnStarted>();
    // 流式输入模式：进程在首个 result 后不会关闭 stdin，轮次内可以继续写入插话。
    const inputQueue = new ClaudeInputQueue();
    inputQueue.push(buildClaudeUserMessage(input.prompt));
    // 不传 systemPrompt 时 SDK 发送空的自定义提示词，模型拿不到 Claude Code 预设的工具与环境说明；
    // 显式使用 claude_code 预设，并追加语言与协作约定、项目说明。
    const systemPrompt = await buildClaudeCodeSystemPrompt(input.workspacePath);
    const settingsOverlay = await createClaudeSettingsOverlay(runtimeConfig);
    let startedAt = Date.now();
    let spawnedPid: number | undefined;
    let liveRef: ClaudeLiveTurn | undefined;
    let runtimeQuery: Query;
    try {
      const queryFn = await this.resolveQueryFactory();
      runtimeQuery = queryFn({
        prompt: inputQueue,
        options: {
          spawnClaudeCodeProcess: ({ command, args, cwd, env, signal }) => {
            const child = spawn(command, args, { cwd, env, signal, windowsHide: true, stdio: "pipe" });
            spawnedPid = child.pid;
            startedAt = Date.now();
            if (liveRef) {
              liveRef.pid = child.pid;
              liveRef.startedAt = startedAt;
            }
            return child;
          },
          abortController,
          cwd: input.workspacePath,
          resume: input.providerSessionId,
          model: input.model?.trim() || runtimeConfig.defaultModel || undefined,
          ...(input.reasoningEffort
            ? { effort: input.reasoningEffort as NonNullable<Parameters<typeof query>[0]["options"]>["effort"] }
            : {}),
          pathToClaudeCodeExecutable: resolveClaudeSdkExecutable(runtimeConfig.command),
          includePartialMessages: true,
          // 0.3.299 与 lock 的 0.3.311 均支持；以结构展开兼容较旧安装声明。
          ...{ forwardSubagentText: true },
          systemPrompt,
          permissionMode: normalizePermissionMode(runtimeConfig.permissionMode),
          allowDangerouslySkipPermissions:
            runtimeConfig.permissionMode === "bypassPermissions",
          // 加载用户级与工作区设置，Skills / Agents / MCP / 插件与终端里的 claude 一致；
          // Provider 连接信息锁在 flag 层，避免被用户 settings.json 的 env 覆盖。
          ...settingsOverlay.options,
          ...(input.mcpServers ? { mcpServers: input.mcpServers } : {}),
          // 进程会跨轮次复用，审批事件必须归属到当时正在执行的轮次。
          canUseTool: this.createPermissionHandler(
            input.sessionId,
            input.workspacePath,
            () => liveRef?.activeTurnId ?? activeTurnId,
            runtimeConfig,
          ),
          hooks: { PermissionDenied: [{ hooks: [async (event) => {
            if (event.hook_event_name !== "PermissionDenied" || !liveRef || liveRef.turnFinished) return {};
            // 仅采集，不返回 retry/allow，不改变 SDK 的拒绝决定。
            const frame = { type: "system", subtype: "permission_denied", tool_name: event.tool_name,
              tool_input: event.tool_input, tool_use_id: event.tool_use_id,
              decision_reason: event.reason, decision_reason_type: "classifier",
              permission_mode: event.permission_mode, agent_id: event.agent_id };
            this.emitPermissionDeniedFrame(input.sessionId, liveRef, frame);
            return {};
          }] }] },
          env: {
            ...buildClaudeCodeProcessEnv(runtimeConfig),
            // 默认 SDK 会吞掉 session_state_changed；显式打开后才能拿到权威的 idle 信号，
            // 用它判断“result 之后是否还有排队的插话”，再决定何时关闭输入结束进程。
            CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1",
          },
        },
      });
    } catch (error) {
      inputQueue.close();
      await settingsOverlay.dispose();
      throw error;
    }

    const contextUsage = new ClaudeContextUsageObserver(
      typeof runtimeQuery.getContextUsage === "function" ? runtimeQuery.getContextUsage.bind(runtimeQuery) : undefined,
      (usage, turnId) => {
        const current = this.liveTurns.get(input.sessionId);
        if (current?.contextUsage !== contextUsage || current.activeTurnId !== turnId) return;
        const payload = { threadId: current.providerSessionId || input.sessionId, turnId, contextUsage: usage };
        this.emit({ type: "output", sessionId: input.sessionId,
          providerSessionId: current.providerSessionId || input.sessionId,
          eventType: "thread/contextUsage/updated", jsonPayload: payload, chunk: stringifyCompact(payload) });
      },
    );
    const live: ClaudeLiveTurn = {
      pid: spawnedPid,
      startedAt,
      query: runtimeQuery,
      permissionMode: runtimeConfig.permissionMode,
      settingsOverlay,
      input: inputQueue,
      warmKey,
      allowWarm: true,
      providerSessionId: "",
      turnFinished: false,
      turnStatus: "completed",
      activeTurnId,
      inputCount: 1,
      inputCountAtLastResult: 0,
      sawSessionState: false,
      background: new ClaudeBackgroundActivity(),
      awaitingContinuation: false,
      stopRequested: false,
      idleObserved: false,
      segment: 0,
      rotateSegmentOnNextMessage: false,
      completedTextEmitted: false,
      detailRouter: new ClaudeTaskDetailRouter(),
      projection: new ClaudeSessionProjection(),
      contextUsage,
    };
    liveRef = live;
    this.liveTurns.set(input.sessionId, live);
    void this.consumeQuery(input.sessionId, live, startup);
    return withTimeout(
      startup.promise,
      15000,
      "Claude Code 启动超时，请确认 claude 命令、登录态和 provider 配置可用",
    );
  }

  /**
   * 复用空闲待命的进程开始新轮次：只要配置指纹与 provider session 一致，直接把消息写入输入队列，
   * 不再冷启动进程、不再 resume 重读会话记录。不满足条件返回 undefined，由调用方新起进程。
   */
  private reuseWarmTurn(
    live: ClaudeLiveTurn,
    input: ClaudeTurnInput,
    warmKey: string,
    activeTurnId: string,
  ): ClaudeTurnStarted | undefined {
    if (
      live.input.isClosed
      || live.warmKey !== warmKey
      || !live.providerSessionId
      || (input.providerSessionId !== undefined
        && input.providerSessionId !== live.providerSessionId)
    ) {
      return undefined;
    }
    this.clearWarmTimer(live);
    live.warmSince = undefined;
    live.turnFinished = false;
    live.turnStatus = "completed";
    live.awaitingContinuation = false;
    live.stopRequested = false;
    live.idleObserved = false;
    live.terminalError = undefined;
    live.activeTurnId = activeTurnId;
    live.segment = 0;
    live.rotateSegmentOnNextMessage = false;
    live.completedTextEmitted = false;
    live.lastPlanTurnId = undefined;
    live.lastPlanFingerprint = undefined;
    live.contextUsage.resetTurn();
    if (!live.input.push(buildClaudeUserMessage(input.prompt))) {
      return undefined;
    }
    live.inputCount += 1;
    this.emit({
      type: "status",
      sessionId: input.sessionId,
      providerSessionId: live.providerSessionId,
      status: "running",
      activeTurnId,
      modelLabel: live.modelLabel,
    });
    return { providerSessionId: live.providerSessionId, activeTurnId };
  }

  /** 结束 Gateway 轮次（发出 finished），进程本身是否保留由调用方决定。 */
  private finishTurn(sessionId: string, live: ClaudeLiveTurn): void {
    if (live.turnFinished) {
      return;
    }
    live.turnFinished = true;
    this.inputRequests.closeTurn(sessionId, live.activeTurnId);
    this.permissionRequests.closeTurn(sessionId, live.activeTurnId);
    if (live.backgroundSettle) clearImmediate(live.backgroundSettle);
    live.backgroundSettle = undefined;
    this.clearIdleCeiling(live);
    const providerSessionId = live.providerSessionId || sessionId;
    // 正常收尾已确认无后台活动；取消/失败或进程退出才为缺失的任务终态兜底。
    if (!live.allowWarm || live.turnStatus !== "completed") {
      this.emitDetailBatch(live.detailRouter.finalize(live.activeTurnId, live.turnStatus), sessionId, providerSessionId);
    }
    // 本轮不会再有 tool_result，把仍在运行的工具卡收尾，避免一直显示执行中。
    for (const event of this.timelineAdapter.finalizeTurn({
      sessionId,
      providerSessionId,
      turnId: live.activeTurnId,
    }, live.turnStatus)) {
      this.emit({ type: "agent-runtime", sessionId, providerSessionId, event });
    }
    const terminal = {
      eventId: `${live.activeTurnId}-settled`, sessionId, turnId: live.activeTurnId,
      occurredAt: new Date().toISOString(),
    };
    this.emit({ type: "agent-runtime", sessionId, providerSessionId, event:
      live.turnStatus === "failed" ? { ...terminal, type: "turn-failed", error: live.terminalError ?? "Claude Code 执行未完整结束" }
        : live.turnStatus === "cancelled" ? { ...terminal, type: "turn-cancelled" }
          : { ...terminal, type: "turn-completed" },
    });
    this.emit({
      type: "finished",
      turnId: live.activeTurnId,
      sessionId,
      providerSessionId,
      status: live.turnStatus,
      exitCode: live.turnStatus === "completed" ? 0 : 1,
    });
  }

  /** 轮次结束后让进程空闲待命；超过常驻上限时淘汰待命最久的进程。 */
  private parkWarmTurn(sessionId: string, live: ClaudeLiveTurn): boolean {
    const maxWarm = this.config.claudeWarmSessionMax ?? DEFAULT_CLAUDE_WARM_SESSION_MAX;
    if (!live.allowWarm || maxWarm <= 0 || live.turnStatus !== "completed") {
      return false;
    }
    this.finishTurn(sessionId, live);
    live.warmSince = Date.now();
    const idleMs = this.config.claudeWarmSessionIdleMs ?? DEFAULT_CLAUDE_WARM_SESSION_IDLE_MS;
    live.warmTimer = setTimeout(() => {
      live.warmTimer = undefined;
      this.retireLiveTurn(live);
    }, idleMs);
    live.warmTimer.unref?.();

    const warm = [...this.liveTurns.values()]
      .filter((item) => item.turnFinished && item.warmSince !== undefined)
      .sort((a, b) => (a.warmSince ?? 0) - (b.warmSince ?? 0));
    for (const stale of warm.slice(0, Math.max(0, warm.length - maxWarm))) {
      this.retireLiveTurn(stale);
    }
    return true;
  }

  /** 让常驻进程退出：只用于已无轮次在跑的进程，关闭输入后 CLI 会自然结束。 */
  resourceInstances(): RuntimeInstance[] {
    return [...this.liveTurns].map(([sessionId, live]) => {
      const busy = () => !live.turnFinished || !live.warmSince || !live.allowWarm || live.background.running
        || live.awaitingContinuation || !!live.backgroundSettle || live.input.isClosed;
      return { instanceId: "claude:" + sessionId, provider: "claude-code", sessionId, owner: live,
        kind: "session_runtime", pid: live.pid ?? null, startedAt: live.startedAt, idleSince: live.warmSince, busy: busy(),
        release: () => {
          if (this.liveTurns.get(sessionId) !== live || busy()) return false;
          this.retireLiveTurn(live);
          live.query.close();
          return true;
        } };
    });
  }

  private retireLiveTurn(live: ClaudeLiveTurn): void {
    live.allowWarm = false;
    live.contextUsage.dispose();
    this.clearWarmTimer(live);
    this.clearIdleCeiling(live);
    live.input.close();
  }

  private clearWarmTimer(live: ClaudeLiveTurn): void {
    if (live.warmTimer) {
      clearTimeout(live.warmTimer);
      live.warmTimer = undefined;
    }
  }

  /** Gateway 退出前关闭所有空闲待命的进程，避免遗留孤儿 claude 进程。 */
  closeWarmSessions(): void {
    for (const live of this.liveTurns.values()) {
      if (live.turnFinished) {
        this.retireLiveTurn(live);
        live.query.close?.();
      }
    }
  }

  /**
   * 向运行中的轮次追加一条用户消息（插话）。消息进入 CLI 的输入队列，按 next 优先级
   * 在下一个工具边界并入当前轮次；若当前回复已收尾，则由 CLI 在同一进程内接着执行。
   * 不使用 now 优先级：它会直接中断正在执行的工具。
   */
  steerSession(sessionId: string, prompt: string): { activeTurnId: string } {
    const live = this.liveTurns.get(sessionId);
    // 空闲待命的进程没有在跑的轮次，插话应走“继续对话”开新轮次。
    if (!live || live.input.isClosed || live.turnFinished) {
      throw new ClaudeSteerUnavailableError();
    }
    live.input.push(buildClaudeUserMessage(prompt, "next"));
    live.inputCount += 1;
    live.rotateSegmentOnNextMessage = true;
    this.clearIdleCeiling(live);
    return { activeTurnId: live.activeTurnId };
  }

  private readonly subagentStops = new WeakMap<Query, ClaudeSubagentStopController>();

  private subagentStopController(query: Query): ClaudeSubagentStopController {
    let controller = this.subagentStops.get(query);
    if (!controller) {
      controller = new ClaudeSubagentStopController();
      this.subagentStops.set(query, controller);
    }
    return controller;
  }

  getSubagentStopCapabilities(sessionId: string) {
    const live = this.liveTurns.get(sessionId);
    if (!live || live.input.isClosed || live.stopRequested || typeof live.query.stopTask !== "function") return [];
    return this.subagentStopController(live.query).capabilities(live.detailRouter.stoppableAgents());
  }

  async stopSubagent(sessionId: string, threadId: string): Promise<SubagentStopResult> {
    const live = this.liveTurns.get(sessionId);
    if (!live || live.input.isClosed || live.stopRequested || typeof live.query.stopTask !== "function") {
      return { threadId, status: "unavailable" };
    }
    const controller = this.subagentStopController(live.query);
    controller.capabilities(live.detailRouter.stoppableAgents());
    return controller.stop(threadId,
      () => live.detailRouter.stoppableAgents().find((target) => target.threadId === threadId),
      (taskId) => live.query.stopTask(taskId));
  }

  async interruptSession(sessionId: string): Promise<void> {
    const live = this.liveTurns.get(sessionId);
    if (!live || live.turnFinished) {
      throw new Error("当前 Claude Code 会话没有活动任务");
    }

    // 停止意味着连同已排队的插话一起取消：cancelQueued 让 CLI 丢弃已写入的插话。
    // 先发出中断请求再关闭输入，避免输入关闭触发 SDK 立刻结束 stdin、导致中断请求写不出去。
    // 中断后的进程状态不确定，不再常驻复用。
    live.allowWarm = false;
    live.stopRequested = true;
    live.turnStatus = "cancelled";
    const interrupt = live.query.interrupt as (options?: { cancelQueued?: boolean }) => Promise<unknown>;
    const pending = interrupt.call(live.query, { cancelQueued: true });
    live.input.close();
    this.clearIdleCeiling(live);
    await pending;
  }

  resolvePermission(
    backendRequestId: string | number,
    decision: "approved" | "rejected",
    remember = false,
  ): boolean {
    return this.permissionRequests.resolve(String(backendRequestId), decision, remember);
  }

  private createPermissionHandler(
    sessionId: string,
    workspacePath: string,
    currentTurnId: () => string,
    runtimeConfig: ClaudeCodeRuntimeConfig,
  ): CanUseTool {
    return async (toolName, input, options) => {
      // 自动授权只适用于工具权限，不能替用户回答问题。
      if (toolName === "AskUserQuestion") {
        const turnId = currentTurnId();
        return this.inputRequests.wait(sessionId, turnId, input, options.signal,
          (backendRequestId, questions) => this.emit({ type: "input-requested", sessionId,
            providerSessionId: this.liveTurns.get(sessionId)?.providerSessionId || sessionId,
            turnId, backendRequestId, toolUseId: options.toolUseID, questions }),
          (backendRequestId) => this.emit({ type: "input-closed", sessionId,
            providerSessionId: this.liveTurns.get(sessionId)?.providerSessionId || sessionId, backendRequestId }));
      }
      // 到达回调说明 SDK 要求人工决定；旧 autoApprove 不再吞掉原生审批。

      const turnId = currentTurnId();
      return this.permissionRequests.wait(
        sessionId,
        turnId,
        input,
        options,
        (backendRequestId, allowedDecisions) => {
          const live = this.liveTurns.get(sessionId);
          const providerSessionId = live?.providerSessionId || sessionId;
          this.emit({
            type: "approval-requested",
            sessionId,
            providerSessionId,
            turnId,
            backendRequestId,
            toolName,
            summary: options.displayName ?? `Claude Code 请求使用 ${toolName}`,
            reason:
              options.title ??
              options.description ??
              options.decisionReason ??
              "Claude Code 请求人工授权",
            command: extractCommandPreview(toolName, input),
            cwd: workspacePath,
            rawEvent: {
              toolName,
              toolUseId: options.toolUseID,
              input,
              title: options.title,
              displayName: options.displayName,
              description: options.description,
              blockedPath: options.blockedPath,
              decisionReason: options.decisionReason,
              suggestions: options.suggestions,
              allowedDecisions,
              permissionMode: live?.permissionMode ?? runtimeConfig.permissionMode,
            },
          });
        },
        (backendRequestId) => {
          const live = this.liveTurns.get(sessionId);
          this.emit({
            type: "approval-closed",
            sessionId,
            providerSessionId: live?.providerSessionId || sessionId,
            backendRequestId,
          });
        },
      );
    };
  }

  private getRuntimeConfig(): ClaudeCodeRuntimeConfig {
    return this.runtimeConfigProvider?.() ?? defaultRuntimeConfig(this.config);
  }

  private async consumeQuery(
    sessionId: string,
    live: ClaudeLiveTurn,
    startup: {
      promise: Promise<ClaudeTurnStarted>;
      resolve: (value: ClaudeTurnStarted) => void;
      reject: (error: Error) => void;
    },
  ): Promise<void> {
    const { query: runtimeQuery } = live;
    let providerSessionId = "";
    let startupSettled = false;
    let lastAssistantMessageId: string | undefined;
    // 只处理展示副本；工具路由、文件投影及用量始终消费未经改写的 SDK 原始消息。
    const dotFilter = new ClaudeToolDotFilter();
    const emitDisplayMessages = (records: Record<string, unknown>[]) => {
      const activeTurnId = live.activeTurnId;
      const currentProviderSessionId = providerSessionId || sessionId;
      for (const record of records) {
        const message = record as unknown as SDKMessage;
        // 插话之后的新一条模型消息另起一段旧版助手消息，避免覆盖插话前已展示的回复。
        const assistantMessageId = extractAssistantMessageId(message);
        if (
          live.rotateSegmentOnNextMessage
          && (isMessageStartEvent(message)
            || (assistantMessageId !== undefined
              && assistantMessageId !== lastAssistantMessageId))
        ) {
          live.segment += 1;
          live.rotateSegmentOnNextMessage = false;
          live.completedTextEmitted = false;
        }
        if (assistantMessageId !== undefined) {
          lastAssistantMessageId = assistantMessageId;
        }
        const assistantItemId = claudeAssistantItemId(activeTurnId, live.segment);

        for (const event of this.timelineAdapter.translate(message, {
          sessionId,
          providerSessionId: currentProviderSessionId,
          turnId: activeTurnId,
          permissionMode: live.permissionMode,
        })) {
          // SDK result 只是主回复边界；Timeline 与 session-finished 必须同一次真正收尾。
          if (event.type === "turn-failed") live.terminalError = event.error;
          if (event.type === "turn-completed") live.terminalError = undefined;
          if (event.type === "turn-completed" || event.type === "turn-failed" || event.type === "turn-cancelled") continue;
          this.emit({
            type: "agent-runtime",
            sessionId,
            providerSessionId: currentProviderSessionId,
            event,
          });
        }
        const partialText = extractPartialText(message);
        if (partialText.length > 0) {
          this.emit({
            type: "output",
            sessionId,
            providerSessionId: currentProviderSessionId,
            chunk: stringifyCompact({
              threadId: currentProviderSessionId,
              turnId: activeTurnId,
              itemId: assistantItemId,
              delta: partialText,
            }),
            eventType: "item/agentMessage/delta",
            jsonPayload: {
              threadId: currentProviderSessionId,
              turnId: activeTurnId,
              itemId: assistantItemId,
              delta: partialText,
            },
          });
        }

        const assistantText = extractAssistantText(message);
        if (assistantText.length > 0) {
          this.emitCompletedText(
            sessionId,
            currentProviderSessionId,
            activeTurnId,
            assistantItemId,
            assistantText,
          );
          live.completedTextEmitted = true;
        }

        const resultText = extractResultText(message);
        if (resultText.length > 0 && !live.completedTextEmitted) {
          this.emitCompletedText(
            sessionId,
            currentProviderSessionId,
            activeTurnId,
            assistantItemId,
            resultText,
          );
          live.completedTextEmitted = true;
        }
      }
    };

    try {
      for await (const message of runtimeQuery) {
        // 常驻进程跨轮次复用，每条消息都按当前轮次归属。
        let activeTurnId = live.activeTurnId;
        const rawMessage = message as unknown as Record<string, unknown>;
        // 必须先隔离子消息，再初始化主 session id，避免子 agent 的 session_id 冒充父会话。
        const isChild = typeof rawMessage.parent_tool_use_id === "string" && !!rawMessage.parent_tool_use_id
          || typeof rawMessage.agent_id === "string" && !!rawMessage.agent_id;
        const detectedSessionId = isChild ? undefined : extractSessionId(message);
        if (providerSessionId && detectedSessionId && detectedSessionId !== providerSessionId) continue;
        const currentProvider = providerSessionId || detectedSessionId || sessionId;
        if (!isChild && rawMessage.type === "system"
          && (rawMessage.subtype === "init" || rawMessage.subtype === "status")
          && typeof rawMessage.permissionMode === "string") {
          // 模型切换可能使 auto 回退；空闲暖进程也必须接收实际模式更新。
          live.permissionMode = rawMessage.permissionMode;
        }
        if (!isChild && live.turnFinished && live.allowWarm && !live.input.isClosed
          && isSessionStateMessage(message) && message.state === "running") {
          // 后台通知也可能在已完成的idle之后才唤醒CLI；用明确新轮次恢复，而非丢弃正文。
          this.clearWarmTimer(live);
          live.warmSince = undefined;
          live.turnFinished = false;
          live.turnStatus = "completed";
          live.terminalError = undefined;
          live.activeTurnId = activeTurnId = randomUUID();
          live.inputCountAtLastResult = -1;
          live.awaitingContinuation = true;
          live.segment = 0;
          live.rotateSegmentOnNextMessage = false;
          live.completedTextEmitted = false;
          live.lastPlanTurnId = undefined;
          live.lastPlanFingerprint = undefined;
          live.contextUsage.resetTurn();
          this.emit({ type: "status", sessionId, providerSessionId: currentProvider,
            status: "running", activeTurnId, modelLabel: live.modelLabel });
        }
        if (!isChild && !live.turnFinished) {
          const wasRunning = live.background.running;
          live.background.consume(rawMessage);
          if (wasRunning && !live.background.running && live.idleObserved && !live.backgroundSettle) {
            // 合并当前事件批次；不能依赖CLI在后台清空后重复发送idle。
            live.backgroundSettle = setImmediate(() => {
              live.backgroundSettle = undefined;
              if (live.idleObserved && !live.background.running && !live.input.isClosed) this.settleOnIdle(sessionId, live);
            });
          }
        }
        const details = live.detailRouter.consume(rawMessage, activeTurnId);
        this.emitDetailBatch(details, sessionId, currentProvider);
        // 投影独立于正文路由，子工具仍累计到父会话变更统计。
        for (const snapshot of live.projection.consume(message, live.detailRouter.ownerTurnId(rawMessage, activeTurnId))) {
          const payload = snapshot as unknown as Record<string, unknown>;
          this.emit({ type: "output", sessionId, providerSessionId: currentProvider,
            eventType: "claude-code/toolSnapshot", chunk: stringifyCompact(payload), jsonPayload: payload });
        }
        if (details.isolated || live.turnFinished) continue;
        if (detectedSessionId && !providerSessionId) {
          providerSessionId = detectedSessionId;
          live.providerSessionId = detectedSessionId;
          live.modelLabel = message.type === "system"
            ? (message as { model?: string }).model
            : undefined;
          startupSettled = true;
          startup.resolve({
            providerSessionId,
            activeTurnId,
          });
          this.emit({
            type: "started",
            sessionId,
            providerSessionId,
            modelLabel:
              message.type === "system"
                ? (message as { model?: string }).model
                : undefined,
          });
          this.emit({
            type: "status",
            sessionId,
            providerSessionId,
            status: "running",
            activeTurnId,
            modelLabel:
              message.type === "system"
                ? (message as { model?: string }).model
                : undefined,
          });
        }

        if (isSessionStateMessage(message)) {
          live.sawSessionState = true;
          live.idleObserved = message.state === "idle";
          if (message.state === "idle") {
            this.settleOnIdle(sessionId, live);
          } else {
            this.clearIdleCeiling(live);
            if (live.awaitingContinuation) {
              live.rotateSegmentOnNextMessage = true;
              live.inputCountAtLastResult = -1;
              this.armIdleCeiling(live);
            }
          }
          continue;
        }

        if (live.awaitingContinuation && (message.type === "assistant" || message.type === "stream_event")) {
          // 兼容未发 running 的 CLI：新正文也使旧 result 失效，必须等续跑的新 result。
          live.idleObserved = false;
          live.inputCountAtLastResult = -1;
          if (!live.idleCeilingTimer) this.armIdleCeiling(live);
        }

        const currentProviderSessionId = providerSessionId || detectedSessionId || sessionId;
        if (!isChild && rawMessage.type === "assistant") {
          for (const planSteps of extractClaudeTodoWriteCalls(rawMessage)) {
            const fingerprint = JSON.stringify(planSteps);
            if (live.lastPlanTurnId === activeTurnId && live.lastPlanFingerprint === fingerprint) {
              continue;
            }
            live.lastPlanTurnId = activeTurnId;
            live.lastPlanFingerprint = fingerprint;
            this.emit({
              type: "plan",
              sessionId,
              providerSessionId: currentProviderSessionId,
              turnId: activeTurnId,
              explanation: null,
              steps: planSteps,
            });
          }
        }
        emitDisplayMessages(dotFilter.push(rawMessage));

        live.contextUsage.observe(rawMessage, activeTurnId, live.modelLabel);
        const resultUsage = extractResultUsage(message);
        if (resultUsage) {
          this.emitTokenUsage(
            sessionId,
            currentProviderSessionId,
            activeTurnId,
            resultUsage,
            extractClaudeContextWindow(message, live.modelLabel),
            live.contextUsage.latest,
          );
        }

        // --- 扩展翻译：工具执行、命令输出、文件变更等 ---
        this.translateExtendedSdkMessage(
          message,
          sessionId,
          currentProviderSessionId,
          activeTurnId,
        );

        if (message.type === "result") {
          // 一个 Gateway 轮次可能包含多次 result（插话在回复收尾后才到达时）；以最后一次为准。
          live.turnStatus = live.stopRequested ? "cancelled"
            : live.terminalError || (message as { is_error?: boolean }).is_error ? "failed" : "completed";
          live.awaitingContinuation = live.background.running;
          if (live.awaitingContinuation) live.rotateSegmentOnNextMessage = true;
          live.inputCountAtLastResult = live.inputCount;
          if (!live.sawSessionState && !live.background.running) {
            // 旧版 CLI 不发 idle 信号：保持原来的“result 即收尾”，不再接收插话，也不常驻。
            live.allowWarm = false;
            live.input.close();
          } else {
            this.armIdleCeiling(live);
          }
        }
      }
    } catch (error) {
      const activeTurnId = live.activeTurnId;
      live.turnStatus =
        live.stopRequested || (error instanceof Error && error.name === "AbortError")
          ? "cancelled"
          : "failed";
      live.terminalError = error instanceof Error ? error.message : "Claude Code 执行失败";
      if (!startupSettled) {
        startup.reject(
          error instanceof Error ? error : new Error("Claude Code 启动失败"),
        );
      }
      this.emit({
        type: "output",
        sessionId,
        providerSessionId: providerSessionId || sessionId,
        chunk: stringifyCompact({
          threadId: providerSessionId || sessionId,
          turnId: activeTurnId,
          item: {
            type: "error",
            text:
              error instanceof Error ? error.message : "Claude Code 执行失败",
          },
        }),
        eventType: "error/claude-code",
        jsonPayload: {
          threadId: providerSessionId || sessionId,
          turnId: activeTurnId,
          error:
            error instanceof Error ? error.message : "Claude Code 执行失败",
        },
      });
    } finally {
      // EOF/异常时没有足够工具证据的点仍按原文输出，且必须早于 Timeline 收尾。
      emitDisplayMessages(dotFilter.flush());
      // 输入流断开不等于后台成功；任务缺失终态或主线程续跑缺失 result 都不能报成功。
      const detailStatus = live.turnStatus;
      if (!live.turnFinished && live.turnStatus === "completed"
        && (live.background.running || live.awaitingContinuation)) {
        live.turnStatus = "failed";
      }
      live.allowWarm = false;
      live.contextUsage.dispose();
      live.input.close();
      this.clearIdleCeiling(live);
      this.clearWarmTimer(live);
      await live.settingsOverlay.dispose();
      if (this.liveTurns.get(sessionId) === live) {
        this.liveTurns.delete(sessionId);
      }
      if (!startupSettled) {
        startup.reject(new Error("Claude Code 未返回有效 session id"));
      }
      this.emitDetailBatch(live.detailRouter.finalize(undefined, detailStatus), sessionId, providerSessionId || sessionId);
      live.projection.reset();
      // 常驻待命的进程退出时轮次早已结束，finishTurn 会直接跳过。
      this.finishTurn(sessionId, live);
    }
  }

  /**
   * CLI 进入 idle：最近一次 result 之后没有新插话时本轮结束。能常驻就保留进程待命，
   * 否则关闭输入让进程自然退出。
   */
  private settleOnIdle(sessionId: string, live: ClaudeLiveTurn): void {
    if (live.inputCountAtLastResult !== live.inputCount || live.turnFinished) {
      return;
    }
    if (live.turnStatus === "completed" && live.background.running) {
      live.awaitingContinuation = true;
      // 不将本轮停放成暖进程，否则后台结果唤醒的助手正文会被 turnFinished 丢弃。
      if (!live.idleCeilingTimer) this.armIdleCeiling(live);
      return;
    }
    live.awaitingContinuation = false;
    this.clearIdleCeiling(live);
    if (!this.parkWarmTurn(sessionId, live)) {
      live.input.close();
    }
  }

  /**
   * CLI 进入 idle 且最近一次 result 之后没有新的插话写入时，关闭输入让进程自然退出。
   * 有新插话时保持输入打开，CLI 会在同一进程内继续处理排队消息。
   */
  private closeInputIfSettled(live: ClaudeLiveTurn): void {
    if (live.inputCountAtLastResult === live.inputCount || live.awaitingContinuation) {
      this.clearIdleCeiling(live);
      live.turnStatus = "failed";
      live.terminalError = "等待 Claude Code 完成状态超时";
      live.input.close();
    }
  }

  private armIdleCeiling(live: ClaudeLiveTurn): void {
    this.clearIdleCeiling(live);
    live.idleCeilingTimer = setTimeout(() => {
      live.idleCeilingTimer = undefined;
      // 迟迟等不到 idle 说明进程状态异常（如后台任务卡住），不再常驻复用。
      live.allowWarm = false;
      this.closeInputIfSettled(live);
    }, CLAUDE_IDLE_CEILING_MS);
    live.idleCeilingTimer.unref?.();
  }

  private clearIdleCeiling(live: ClaudeLiveTurn): void {
    if (live.idleCeilingTimer) {
      clearTimeout(live.idleCeilingTimer);
      live.idleCeilingTimer = undefined;
    }
  }

  private emitCompletedText(
    sessionId: string,
    providerSessionId: string,
    activeTurnId: string,
    itemId: string,
    text: string,
  ): void {
    this.emit({
      type: "output",
      sessionId,
      providerSessionId,
      chunk: stringifyCompact({
        threadId: providerSessionId,
        turnId: activeTurnId,
        item: {
          type: "agentMessage",
          id: itemId,
          text,
        },
      }),
      eventType: "item/completed",
      jsonPayload: {
        threadId: providerSessionId,
        turnId: activeTurnId,
        item: {
          type: "agentMessage",
          id: itemId,
          text,
        },
      },
    });
  }

  private emitTokenUsage(
    sessionId: string,
    providerSessionId: string,
    activeTurnId: string,
    usage: ClaudeTokenUsage,
    modelContextWindow?: number,
    contextUsage?: ClaudeContextUsage,
  ): void {
    const payload = {
      threadId: providerSessionId,
      turnId: activeTurnId,
      tokenUsage: {
        mode: "delta",
        total: usage,
        // 整轮计账与上下文快照不能混用。保留 last 给旧客户端读取占用，新客户端用 turnUsage 算本轮消耗。
        turnUsage: usage,
        last: { inputTokens: contextUsage?.usedTokens ?? 0, cachedInputTokens: 0,
          outputTokens: 0, totalTokens: contextUsage?.usedTokens ?? 0 },
        modelContextWindow: contextUsage?.modelContextWindow || modelContextWindow || 0,
      },
    };

    this.emit({
      type: "output",
      sessionId,
      providerSessionId,
      chunk: stringifyCompact(payload),
      eventType: "thread/tokenUsage/updated",
      jsonPayload: payload,
    });
  }

  /**
   * 翻译 Claude Code SDK 扩展消息类型（工具执行、命令输出、文件变更等）。
   * 这些消息在之前被静默丢弃，现在发射为 session-output 事件。
   */
  private translateExtendedSdkMessage(
    message: unknown,
    sessionId: string,
    providerSessionId: string,
    activeTurnId: string,
  ): void {
    const msg = message as Record<string, unknown>;
    const type = msg.type as string;
    const subtype = msg.subtype as string | undefined;

    // tool_progress 只有工具名和耗时，不再转成旧版 outputDelta：客户端会把整段 JSON 当作
    // “实时输出”并另建一张空命令卡。工具进度由 Timeline 工具卡的 elapsedSeconds 承载。
    if (type === "tool_progress") {
      return;
    }

    // -- 工具使用摘要 (tool_use_summary) --
    if (type === "tool_use_summary") {
      const summary = typeof msg.summary === "string" ? msg.summary : "";
      if (summary) {
        const toolIds = Array.isArray(msg.preceding_tool_use_ids)
          ? msg.preceding_tool_use_ids
          : [];
        const itemId = `tool-summary-${toolIds[0] || activeTurnId}`;
        const payload = {
          threadId: providerSessionId,
          turnId: activeTurnId,
          itemId,
          sourceProvider: "claude-code",
          item: {
            type: "agentMessage" as const,
            id: itemId,
            text: summary,
          },
          summary,
        };
        this.emit({
          type: "output",
          sessionId,
          providerSessionId,
          chunk: stringifyCompact(payload),
          eventType: "item/completed",
          jsonPayload: payload,
        });
      }
      return;
    }

    if (type !== "system" || !subtype) {
      // rate_limit_event 也需要处理
      if (type === "rate_limit_event") {
        const info = msg.rate_limit_info as Record<string, unknown> | undefined;
        const status = info?.status as string | undefined;
        const resetsAt = info?.resetsAt as number | undefined;
        const text = status === "rejected"
          ? `速率限制：请求被拒绝${resetsAt ? `，${Math.ceil((resetsAt - Date.now() / 1000) / 60)} 分钟后恢复` : ""}`
          : status === "allowed_warning"
            ? `速率限制警告：接近上限${resetsAt ? `，${Math.ceil((resetsAt - Date.now() / 1000) / 60)} 分钟后重置` : ""}`
            : "";
        if (text) {
          this.emit({
            type: "output",
            sessionId,
            providerSessionId,
            chunk: stringifyCompact({
              threadId: providerSessionId,
              turnId: activeTurnId,
              message: text,
            }),
            eventType: "warning/rate-limit",
            jsonPayload: {
              threadId: providerSessionId,
              turnId: activeTurnId,
              message: text,
              rateLimitStatus: status,
            },
          });
        }
      }
      return;
    }

    // -- 命令输出 (local_command_output) --
    if (subtype === "local_command_output") {
      const content = typeof msg.content === "string" ? msg.content : "";
      if (content) {
        this.emit({
          type: "output",
          sessionId,
          providerSessionId,
          chunk: content,
          eventType: "item/commandExecution/outputDelta",
          jsonPayload: {
            threadId: providerSessionId,
            turnId: activeTurnId,
            delta: content,
          },
        });
      }
      return;
    }

    // -- 文件变更 (files_persisted) --
    if (subtype === "files_persisted") {
      const files = Array.isArray(msg.files)
        ? (msg.files as Array<{ filename?: string; file_id?: string }>)
        : [];
      for (const file of files) {
        const filename = typeof file.filename === "string" ? file.filename : "";
        if (filename) {
          const itemId = typeof file.file_id === "string"
            ? file.file_id
            : `file-${activeTurnId}-${filename}`;
          const payload = {
            threadId: providerSessionId,
            turnId: activeTurnId,
            itemId,
            item: {
              type: "fileChange" as const,
              filePath: filename,
            },
          };
          this.emit({
            type: "output",
            sessionId,
            providerSessionId,
            chunk: stringifyCompact(payload),
            eventType: "item/completed",
            jsonPayload: payload,
          });
        }
      }
      return;
    }

    // -- 思考 token (thinking_tokens) --
    if (subtype === "thinking_tokens") {
      const estimatedTokens = typeof msg.estimated_tokens === "number" ? msg.estimated_tokens : 0;
      const delta = typeof msg.estimated_tokens_delta === "number" ? msg.estimated_tokens_delta : 0;
      if (delta > 0) {
        this.emit({
          type: "output",
          sessionId,
          providerSessionId,
          chunk: stringifyCompact({
            threadId: providerSessionId,
            turnId: activeTurnId,
            thinkingTokens: estimatedTokens,
            thinkingTokensDelta: delta,
          }),
          eventType: "item/agentMessage/thinking",
          jsonPayload: {
            threadId: providerSessionId,
            turnId: activeTurnId,
            thinkingTokens: estimatedTokens,
            thinkingTokensDelta: delta,
          },
        });
      }
      return;
    }

    // -- 任务开始 (task_started) --
    if (subtype === "task_started") {
      const taskId = typeof msg.task_id === "string" ? msg.task_id : "";
      const description = typeof msg.description === "string" ? msg.description : "";
      const subagentType = typeof msg.subagent_type === "string" ? msg.subagent_type : undefined;
      const payload = {
        threadId: providerSessionId,
        turnId: activeTurnId,
        itemId: taskId || `task-${activeTurnId}`,
        item: {
          type: "subAgentActivity" as const,
          agentId: taskId,
          agentDescription: description,
          subagentType,
        },
      };
      this.emit({
        type: "output",
        sessionId,
        providerSessionId,
        chunk: stringifyCompact(payload),
        eventType: "item/started",
        jsonPayload: payload,
      });
      return;
    }

    // -- 任务更新 (task_updated) --
    if (subtype === "task_updated") {
      return; // 静默跳过，避免噪音
    }

    // -- 内存回忆 (memory_recall) --
    if (subtype === "memory_recall") {
      const memories = Array.isArray(msg.memories) ? msg.memories : [];
      const mode = typeof msg.mode === "string" ? msg.mode : "select";
      const payload = {
        threadId: providerSessionId,
        turnId: activeTurnId,
        memoryRecall: { mode, count: memories.length },
      };
      this.emit({
        type: "output",
        sessionId,
        providerSessionId,
        chunk: stringifyCompact(payload),
        eventType: "session/memory-recall",
        jsonPayload: payload,
      });
      return;
    }

    // -- 通知 (notification) --
    if (subtype === "notification") {
      const text = typeof msg.text === "string" ? msg.text : "";
      const priority = typeof msg.priority === "string" ? msg.priority : "low";
      if (text && priority !== "low") {
        this.emit({
          type: "output",
          sessionId,
          providerSessionId,
          chunk: stringifyCompact({
            threadId: providerSessionId,
            turnId: activeTurnId,
            message: text,
          }),
          eventType: `info/notification`,
          jsonPayload: {
            threadId: providerSessionId,
            turnId: activeTurnId,
            message: text,
            priority,
          },
        });
      }
      return;
    }

    // -- 信息性消息 (informational) --
    if (subtype === "informational") {
      const content = typeof msg.content === "string" ? msg.content : "";
      const level = typeof msg.level === "string" ? msg.level : "info";
      if (content && level !== "info") {
        const eventType = level === "warning" ? "warning/informational" : "info/informational";
        this.emit({
          type: "output",
          sessionId,
          providerSessionId,
          chunk: stringifyCompact({
            threadId: providerSessionId,
            turnId: activeTurnId,
            message: content,
          }),
          eventType,
          jsonPayload: {
            threadId: providerSessionId,
            turnId: activeTurnId,
            message: content,
            level,
          },
        });
      }
      return;
    }

    // -- 状态变更 (status) --
    if (subtype === "status") {
      // status 事件已经被 consumeQuery 的其他逻辑处理，此处可跳过
      return;
    }

    // -- Hook 相关 (hook_started/hook_progress/hook_response) --
    if (subtype === "hook_started" || subtype === "hook_progress" || subtype === "hook_response") {
      return; // Hook 事件暂不向 UI 暴露
    }

    // -- 其他 system subtype 作为通用信息输出 --
    // 避免完全丢弃未知消息类型
  }

  private emitDetailBatch(batch: ClaudeDetailBatch, sessionId: string, providerSessionId: string): void {
    for (const { turnId, update } of batch.updates) {
      this.emit({ type: "subagent", sessionId, providerSessionId, turnId, update });
    }
    for (const output of batch.outputs) {
      this.emit({ type: "subagent-output", sessionId, providerSessionId, ...output });
    }
  }

  private emitPermissionDeniedFrame(
    sessionId: string,
    live: ClaudeLiveTurn,
    frame: Record<string, unknown>,
  ): void {
    const providerSessionId = live.providerSessionId || sessionId;
    // 子 Agent hook 走既有隔离路由，不能冒充主线程的工具调用。
    const details = live.detailRouter.consume(frame, live.activeTurnId);
    this.emitDetailBatch(details, sessionId, providerSessionId);
    if (details.isolated) return;
    for (const event of this.timelineAdapter.translate(frame, {
      sessionId,
      providerSessionId,
      turnId: live.activeTurnId,
      permissionMode: live.permissionMode,
    })) {
      if (event.type === "turn-completed" || event.type === "turn-failed" || event.type === "turn-cancelled") {
        continue;
      }
      this.emit({ type: "agent-runtime", sessionId, providerSessionId, event });
    }
  }

  private emit(event: ClaudeRuntimeEvent): void {
    this.eventEmitter.emit("runtime-event", event);
  }
}

function claudeAssistantItemId(activeTurnId: string, segment = 0): string {
  // 首段沿用旧 id，保证未插话的轮次与历史数据完全一致。
  return segment === 0
    ? `claude-message-${activeTurnId}`
    : `claude-message-${activeTurnId}-${segment}`;
}

function isSessionStateMessage(
  message: SDKMessage,
): message is SDKMessage & { state: "idle" | "running" | "requires_action" } {
  const raw = message as { type?: unknown; subtype?: unknown };
  return raw.type === "system" && raw.subtype === "session_state_changed";
}

function isMessageStartEvent(message: SDKMessage): boolean {
  if (message.type !== "stream_event") {
    return false;
  }
  const event = (message as unknown as { event?: { type?: unknown } }).event;
  return event?.type === "message_start";
}

function extractAssistantMessageId(message: SDKMessage): string | undefined {
  if (message.type !== "assistant") {
    return undefined;
  }
  const id = (message as { message?: { id?: unknown } }).message?.id;
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

function extractCommandPreview(
  toolName: string,
  input: Record<string, unknown>,
): string | undefined {
  if (typeof input.command === "string" && input.command.trim().length > 0) {
    return input.command.trim();
  }

  if (
    typeof input.file_path === "string" &&
    input.file_path.trim().length > 0
  ) {
    return `${toolName} ${input.file_path.trim()}`;
  }

  if (typeof input.path === "string" && input.path.trim().length > 0) {
    return `${toolName} ${input.path.trim()}`;
  }

  const compact = JSON.stringify(input);
  if (!compact || compact === "{}") {
    return toolName;
  }

  return `${toolName} ${compact.length > 240 ? `${compact.slice(0, 237)}...` : compact}`;
}

function mapClaudeTodoStatus(rawStatus: unknown): SessionPlanStepStatus {
  const status = typeof rawStatus === "string" ? rawStatus.trim() : "";
  if (status === "in_progress" || status === "inProgress") return "inProgress";
  if (status === "completed") return "completed";
  return "pending";
}

/**
 * 从 Claude Code 主会话 `assistant` 消息的 `content[]` 中提取 `TodoWrite` 工具调用并归一化为 `SessionPlanStep[]`。
 * 保留 `todos: []`（空数组）以允许清空/隐藏托盘；过滤 `status === "deleted"` 与非对象条目。
 */
export function extractClaudeTodoWriteCalls(
  rawMessage: Record<string, unknown>,
): SessionPlanStep[][] {
  if (rawMessage.type !== "assistant") return [];
  const nested = rawMessage.message;
  const contentBlocks =
    nested && typeof nested === "object" && !Array.isArray(nested)
      ? (nested as { content?: unknown }).content
      : rawMessage.content;
  if (!Array.isArray(contentBlocks)) return [];

  const batches: SessionPlanStep[][] = [];
  for (const block of contentBlocks) {
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    const tool = block as Record<string, unknown>;
    if (tool.type !== "tool_use") continue;
    const toolName = typeof tool.name === "string" ? tool.name.trim().toLowerCase() : "";
    if (toolName !== "todowrite") continue;
    const input = tool.input;
    if (!input || typeof input !== "object" || Array.isArray(input)) continue;
    const rawTodos = (input as Record<string, unknown>).todos;
    if (!Array.isArray(rawTodos)) continue;

    const steps: SessionPlanStep[] = [];
    for (const item of rawTodos) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const todo = item as Record<string, unknown>;
      const rawStatus = typeof todo.status === "string" ? todo.status.trim().toLowerCase() : "";
      if (rawStatus === "deleted") continue;
      const content = typeof todo.content === "string" ? todo.content.trim() : "";
      const activeForm = typeof todo.activeForm === "string" ? todo.activeForm.trim() : "";
      const step = content || activeForm;
      if (!step) continue;
      steps.push({
        step,
        status: mapClaudeTodoStatus(todo.status),
      });
    }
    batches.push(steps);
  }
  return batches;
}
