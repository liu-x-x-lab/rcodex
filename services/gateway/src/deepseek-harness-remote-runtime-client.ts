import { createWebSocketProxyAgent } from "./network-proxy-dispatcher.js";
import { randomUUID } from "node:crypto";
import {
  asRecord,
  boundedHarnessText,
  boundedOptionalHarnessText,
  buildHarnessToolItem,
  compactRemoteError,
  harnessAssistantItemId,
  harnessAssistantMessageHasToolCalls,
  harnessAssistantMessageText,
  harnessAssistantReasoningText,
  harnessEventCoordinate,
  harnessEventItemId,
  harnessReasoningItemId,
  harnessStepKey,
  historyEvents,
  normalizeHarnessContextInjection,
  normalizeHarnessToolCall,
  normalizeHarnessToolResult,
  readNumber,
  readPositiveInteger,
  readString,
  readTextChunk,
} from "./deepseek-harness-event-projector.js";
import { readBoundedModelsJson } from "./provider-model-discovery-adapters.js";
import { parseModelReasoningCapabilities, type ModelReasoningCapabilities } from "./model-reasoning-capabilities.js";
import type { RuntimeModelOption } from "./runtime-models.js";
import { EventEmitter } from "node:events";
import WebSocket, { type ClientOptions } from "ws";
import { DeepSeekHarnessAuth, harnessAuthKey } from "./deepseek-harness-auth.js";
import { harnessV2Request } from "./deepseek-harness-v2-protocol.js";
import { HarnessV2Socket, HARNESS_MAX_FRAME_BYTES, type HarnessSocket, type HarnessStreamState } from "./deepseek-harness-v2-stream.js";
import type { GatewayConfig } from "./config.js";
import {
  cloneDeepSeekHarnessAgentPresetCatalog,
  normalizeDeepSeekHarnessAgentPresetCatalog,
  type DeepSeekHarnessAgentPresetCatalog,
} from "./deepseek-harness-agent-preset.js";
import {
  deepSeekHarnessPermissionPreset,
  deepSeekHarnessSkillExists,
  withDeepSeekHarnessSkillGesture,
  type DeepSeekHarnessPromptPart,
} from "./deepseek-harness-prompt.js";
import {
  deepSeekHarnessUsageCoordinate,
  normalizeDeepSeekHarnessUsage,
  type DeepSeekHarnessTokenBlock,
} from "./deepseek-harness-token-usage.js";
import type {
  DeepSeekHarnessRuntimeEvent,
  DeepSeekHarnessTurnInput,
  DeepSeekHarnessTurnStarted,
} from "./deepseek-harness-runtime-client.js";
import {
  normalizeModels,
  type DeepSeekHarnessProviderConfig,
  type ProviderConfigTestResult,
} from "./provider-config.js";

const HTTP_TIMEOUT_MS = 5_000;
const MAX_RECONNECT_ATTEMPTS = 3;
const MAX_HISTORY_EVENTS = 1_000;
const MAX_SEEN_EVENTS = 2_000;
// 每个连接记录各 provider 会话的最大 seq；会话结束后仍保留以防重连补偿重放旧事件，故按 LRU 限量。
const MAX_TRACKED_SEQ_SESSIONS = 512;
const MAX_ACTIVE_SESSIONS_PER_CONNECTION = 256;
const MAX_WORKSPACE_PATH_CACHE_SIZE = 256;
const MAX_TRACKED_TOOL_CALLS_PER_SESSION = 256;
const MAX_TRACKED_USAGE_COORDINATES_PER_SESSION = 512;
export const MAX_HARNESS_TOOL_OUTPUT_CHARS = 12_000;
const AGENT_PRESET_CACHE_TTL_MS = 30_000;
const MAX_AGENT_PRESET_CACHE_ENTRIES = 128;
export const HARNESS_TOOL_OUTPUT_TRUNCATION_NOTICE = "\n\n[DeepSeek Harness 工具输出已截断]";
const WS_OPEN = 1;
const MAX_CONNECTIONS = 64;

class DeepSeekHarnessRpcError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "DeepSeekHarnessRpcError";
  }
}

type RemoteWebSocket = HarnessSocket;

export interface DeepSeekHarnessRemoteRuntimeClientOptions {
  fetch?: typeof fetch;
  webSocketFactory?: (url: string, options?: ClientOptions) => RemoteWebSocket;
  requestTimeoutMs?: number;
  maxReconnectAttempts?: number;
  now?: () => number;
}

interface AgentPresetCacheEntry {
  expiresAt: number;
  catalog: DeepSeekHarnessAgentPresetCatalog;
}

interface RemoteConnection {
  key: string;
  config: DeepSeekHarnessProviderConfig;
  socket?: RemoteWebSocket;
  connecting?: Promise<void>;
  reconnectAttempts: number;
  reconnectTimer?: ReturnType<typeof setTimeout>;
  sessionIds: Set<string>;
  lastSeqBySession: Map<string, number>;
  seenEventKeys: Set<string>;
  workspaceIdsByPath: Map<string, string>;
  workspaceResolutions: Map<string, Promise<string>>;
}

interface ActiveRemoteSession {
  sessionId: string;
  providerSessionId: string;
  activeTurnId: string;
  providerConfig: DeepSeekHarnessProviderConfig;
  connection: RemoteConnection;
  toolCallsById: Map<string, HarnessToolCallSummary>;
  activeReasoningByStep: Map<string, { itemId: string; text: string }>;
  contextWindow?: number;
  usageSamplesByCoordinate: Map<string, DeepSeekHarnessTokenBlock>;
  pendingChunkUsageByCoordinate: Map<string, DeepSeekHarnessTokenBlock>;
  streamState: HarnessStreamState;
  finished: boolean;
}

export interface HarnessToolCallSummary {
  sourceProvider: "deepseek-harness";
  turnId: string;
  itemId: string;
  itemType: "commandExecution" | "dynamicToolCall";
  toolName: string;
  summary?: string;
  command?: string;
  path?: string;
}

export interface HarnessContextInjectionSummary {
  sourceProvider: "deepseek-harness";
  contextType: string;
  label: string;
  path?: string;
  itemId: string;
  turnId: string;
}

interface PendingPermission {
  rpcId: string;
  sessionId: string;
  providerSessionId: string;
  approvalId: string;
  providerConfig: DeepSeekHarnessProviderConfig;
  clientId?: string;
}

type RuntimeEventListener = (event: DeepSeekHarnessRuntimeEvent) => void;

/**
 * DeepSeek Harness 的远程 RPC 运行时。
 *
 * Harness 的 unary 请求和 mux 事件分别使用 HTTP POST 与 WebSocket；连接按 Provider
 * 配置复用，避免每个 rCodex 会话都建立一条长连接。所有映射表都以远端 sessionId
 * 为边界，防止多个 Provider 或会话互相消费事件。
 */
export class DeepSeekHarnessRemoteRuntimeClient {
  private readonly auth: DeepSeekHarnessAuth;
  private readonly eventEmitter = new EventEmitter();
  private readonly connections = new Map<string, RemoteConnection>();
  private readonly activeSessions = new Map<string, ActiveRemoteSession>();
  private readonly pendingPermissions = new Map<string, PendingPermission>();
  private readonly agentPresetCache = new Map<string, AgentPresetCacheEntry>();
  private readonly modelCatalogCache = new Map<string, { expiresAt: number; value: unknown }>();
  private readonly modelCatalogQueries = new Map<string, Promise<unknown>>();
  private readonly agentPresetQueries = new Map<
    string,
    Promise<DeepSeekHarnessAgentPresetCatalog>
  >();

  constructor(
    private readonly _config: GatewayConfig,
    private readonly options: DeepSeekHarnessRemoteRuntimeClientOptions = {},
  ) { this.auth = new DeepSeekHarnessAuth(options); }

  onEvent(listener: RuntimeEventListener): () => void {
    this.eventEmitter.on("runtime-event", listener);
    return () => this.eventEmitter.off("runtime-event", listener);
  }

  getAuth(): DeepSeekHarnessAuth {
    return this.auth;
  }

  invalidateModelCatalogCache(providerConfig: DeepSeekHarnessProviderConfig): void {
    const key = harnessAuthKey(providerConfig);
    this.modelCatalogCache.delete(key);
    this.modelCatalogQueries.delete(key);
  }

  async startTurn(input: DeepSeekHarnessTurnInput): Promise<DeepSeekHarnessTurnStarted> {
    const providerConfig = cloneRuntimeConfig(input.providerConfig);
    if (!providerConfig?.enabled) {
      throw new Error("DeepSeek Harness provider 未启用");
    }
    const baseUrl = normalizeRemoteBaseUrl(providerConfig.baseUrl);
    if (!baseUrl) {
      throw new Error("DeepSeek Harness 远程 Provider 缺少 baseUrl");
    }
    const workspacePath = input.workspacePath.trim();
    if (!workspacePath) {
      throw new Error("DeepSeek Harness 会话缺少工作区路径");
    }

    const connection = await this.ensureConnection(providerConfig);
    if (connection.sessionIds.size >= MAX_ACTIVE_SESSIONS_PER_CONNECTION) {
      throw new Error(
        `DeepSeek Harness 远程活动会话已达到上限（${MAX_ACTIVE_SESSIONS_PER_CONNECTION}）`,
      );
    }

    const harnessSession = await this.ensureHarnessSession(
      connection,
      providerConfig,
      input.providerSessionId,
      workspacePath,
      input.agentPreset,
    );
    const providerSessionId = harnessSession.sessionId;
    const model = input.model?.trim() || providerConfig.defaultModel.trim();
    if (model) {
      await this.selectHarnessModel(
        providerConfig,
        providerSessionId,
        model,
        input.reasoningEffort,
      );
    }
    const activeTurnId = randomUUID();
    const active: ActiveRemoteSession = {
      sessionId: input.sessionId,
      providerSessionId,
      activeTurnId,
      providerConfig,
      connection,
      toolCallsById: new Map(),
      activeReasoningByStep: new Map(),
      usageSamplesByCoordinate: new Map(),
      pendingChunkUsageByCoordinate: new Map(),
      streamState: {},
      finished: false,
    };
    this.activeSessions.set(input.sessionId, active);
    connection.sessionIds.add(providerSessionId);

    void this.submitPrompt(active, input);
    return {
      providerSessionId,
      activeTurnId,
      ...(harnessSession.agentPreset
        ? { agentPreset: harnessSession.agentPreset }
        : {}),
    };
  }

  async interruptSession(sessionId: string): Promise<void> {
    const active = this.activeSessions.get(sessionId);
    if (!active || active.finished) {
      throw new Error("当前远程 DeepSeek Harness 会话没有活动任务");
    }

    await this.callUnary(active.providerConfig, "session.cancel", {
      sessionId: active.providerSessionId,
    });
    this.finishSession(active, "cancelled");
  }

  async resolvePermission(
    backendRequestId: string | number,
    decision: "approved" | "rejected",
  ): Promise<boolean> {
    const pending = this.pendingPermissions.get(String(backendRequestId));
    if (!pending) {
      return false;
    }

    const outcome = decision === "approved" ? "allowed-once" : "rejected";
    if (pending.clientId) {
      await this.callUnary(pending.providerConfig, "$events/result", {
        clientId: pending.clientId, eventId: pending.rpcId,
        outcome: { kind: "result", value: outcome },
      });
    } else await this.postJson(pending.providerConfig, "/api/respond", {
      type: "client-response",
      rpcId: pending.rpcId,
      result: {
        ok: true,
        value: {
          approvalId: pending.approvalId,
          outcome,
        },
      },
    });
    this.pendingPermissions.delete(String(backendRequestId));
    return true;
  }

  hasPendingPermission(backendRequestId: string | number): boolean {
    return this.pendingPermissions.has(String(backendRequestId));
  }

  async testConfig(
    providerConfig: DeepSeekHarnessProviderConfig,
  ): Promise<ProviderConfigTestResult> {
    if (!providerConfig.enabled) {
      return { ok: false, message: "deepseek_harness_disabled" };
    }
    if (!normalizeRemoteBaseUrl(providerConfig.baseUrl)) {
      return { ok: false, message: "no_base_url" };
    }

    try {
      const value = await this.callUnary(providerConfig, "llm.models", {});
      return {
        ok: true,
        version: "DeepSeek Harness RPC",
        models: modelsFromHarnessResponse(value),
      };
    } catch (error) {
      return {
        ok: false,
        message: compactRemoteError(error),
      };
    }
  }

  async refreshModels(
    providerConfig: DeepSeekHarnessProviderConfig,
  ): Promise<string[]> {
    const value = await this.modelCatalog(providerConfig, true);
    return modelsFromHarnessResponse(value);
  }

  async discoverModels(
    providerConfig: DeepSeekHarnessProviderConfig,
    signal?: AbortSignal,
  ): Promise<RuntimeModelOption[]> {
    const value = await this.modelCatalog(providerConfig, true, signal);
    return harnessModelSelections(value).map((selection) => ({
      id: selection.model, label: selection.label, source: "config",
      reasoning: selection.reasoning,
      supportedReasoningEfforts: selection.reasoning.efforts.map((effort) => effort.id),
    }));
  }

  private async modelCatalog(
    providerConfig: DeepSeekHarnessProviderConfig,
    force = false,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const key = harnessAuthKey(providerConfig);
    const now = this.options.now?.() ?? Date.now();
    const cached = this.modelCatalogCache.get(key);
    if (!force && cached && cached.expiresAt > now) return cached.value;
    const existing = this.modelCatalogQueries.get(key);
    if (existing) return existing;
    const query = this.callUnary(providerConfig, "llm.models", {}, signal).then((value) => {
      this.modelCatalogCache.set(key, { value, expiresAt: now + 30 * 60 * 1000 });
      while (this.modelCatalogCache.size > 64) {
        this.modelCatalogCache.delete(this.modelCatalogCache.keys().next().value!);
      }
      return value;
    });
    this.modelCatalogQueries.set(key, query);
    try { return await query; }
    finally {
      if (this.modelCatalogQueries.get(key) === query) this.modelCatalogQueries.delete(key);
    }
  }

  async listAgentPresets(
    providerConfig: DeepSeekHarnessProviderConfig,
    forceRefresh = false,
  ): Promise<DeepSeekHarnessAgentPresetCatalog> {
    const config = cloneRuntimeConfig(providerConfig);
    if (!config?.enabled) {
      throw new Error("deepseek_harness_disabled");
    }
    const baseUrl = normalizeRemoteBaseUrl(config.baseUrl);
    if (!baseUrl) {
      throw new Error("agent_presets_remote_provider_required");
    }
    const cacheKey = [harnessAuthKey(config), config.updatedAt].join("\0");
    const now = this.options.now?.() ?? Date.now();
    const cached = this.agentPresetCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > now) {
      return cloneDeepSeekHarnessAgentPresetCatalog(cached.catalog);
    }

    const activeQuery = this.agentPresetQueries.get(cacheKey);
    if (activeQuery) {
      return cloneDeepSeekHarnessAgentPresetCatalog(await activeQuery);
    }

    const query = this.callUnary(config, "agentPreset.list", {})
      .then(normalizeDeepSeekHarnessAgentPresetCatalog)
      .then((catalog) => {
        this.rememberAgentPresetCatalog(cacheKey, catalog);
        return catalog;
      });
    this.agentPresetQueries.set(cacheKey, query);
    try {
      return cloneDeepSeekHarnessAgentPresetCatalog(await query);
    } finally {
      if (this.agentPresetQueries.get(cacheKey) === query) {
        this.agentPresetQueries.delete(cacheKey);
      }
    }
  }

  async listSkills(
    providerConfig: DeepSeekHarnessProviderConfig,
    sessionId: string,
  ): Promise<unknown> {
    const config = cloneRuntimeConfig(providerConfig);
    if (!config?.enabled) {
      throw new Error("deepseek_harness_disabled");
    }
    if (!normalizeRemoteBaseUrl(config.baseUrl)) {
      throw new Error("skills_remote_provider_required");
    }
    const normalizedSessionId = sessionId.trim();
    if (!normalizedSessionId) {
      throw new Error("DeepSeek Harness Skill 查询缺少 sessionId");
    }
    return await this.callUnary(config, "skill.list", {
      sessionId: normalizedSessionId,
    });
  }

  private rememberAgentPresetCatalog(
    cacheKey: string,
    catalog: DeepSeekHarnessAgentPresetCatalog,
  ): void {
    const now = this.options.now?.() ?? Date.now();
    for (const [key, entry] of this.agentPresetCache) {
      if (entry.expiresAt <= now) this.agentPresetCache.delete(key);
    }
    this.agentPresetCache.delete(cacheKey);
    this.agentPresetCache.set(cacheKey, {
      expiresAt: now + AGENT_PRESET_CACHE_TTL_MS,
      catalog: cloneDeepSeekHarnessAgentPresetCatalog(catalog),
    });
    while (this.agentPresetCache.size > MAX_AGENT_PRESET_CACHE_ENTRIES) {
      const oldestKey = this.agentPresetCache.keys().next().value;
      if (typeof oldestKey !== "string") break;
      this.agentPresetCache.delete(oldestKey);
    }
  }

  private emit(event: DeepSeekHarnessRuntimeEvent): void {
    this.eventEmitter.emit("runtime-event", event);
  }

  private async ensureHarnessSession(
    connection: RemoteConnection,
    providerConfig: DeepSeekHarnessProviderConfig,
    providerSessionId: string | undefined,
    workspacePath: string,
    agentPreset: string | undefined,
  ): Promise<{ sessionId: string; agentPreset?: string }> {
    const normalizedWorkspacePath = workspacePath.trim();
    if (!normalizedWorkspacePath) {
      throw new Error("DeepSeek Harness 会话缺少工作区路径");
    }

    if (providerConfig.authToken) {
      const existingId = providerSessionId?.trim();
      if (existingId) {
        try {
          // DSH 0.2 的 session/create 仅复用尚未执行过 turn/start 的空白会话；
          // 续聊已有会话时改用 session/state 确认会话存在后直接复用，由后续 selectModel/follow/prompt 自动 resume，
          // 防止每轮都被重建空会话导致上下文全丢与 turn 序号重置。
          await this.callUnary(providerConfig, "session.state", {
            sessionId: existingId,
          });
          return {
            sessionId: existingId,
            ...(agentPreset ? { agentPreset } : {}),
          };
        } catch (error) {
          // 通用 HTTP 404 也可能来自代理或路由异常，不能据此丢弃原会话。
          if (!(error instanceof DeepSeekHarnessRpcError && error.code === "session/not-found")) {
            throw error;
          }
        }
      }
      const response = asRecord(await this.callUnary(providerConfig, "session.create", {
        cwd: normalizedWorkspacePath,
        ...(existingId ? { sessionId: existingId } : {}),
        ...(!existingId && agentPreset?.trim() ? { agentPreset: agentPreset.trim() } : {}),
      }));
      const sessionId = readString(response, "sessionId");
      if (!sessionId) throw new Error("DSH session/create 未返回 sessionId");
      return { sessionId, agentPreset: readString(response, "agentPreset") ?? agentPreset };
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const workspaceId = await this.ensureHarnessWorkspace(
        connection,
        providerConfig,
        normalizedWorkspacePath,
      );
      try {
        const value = await this.callUnary(providerConfig, "session.create", {
          workspaceId,
          ...(providerSessionId ? { sessionId: providerSessionId } : {}),
          ...(!providerSessionId && agentPreset?.trim()
            ? { agentPreset: agentPreset.trim() }
            : {}),
        });
        const response = asRecord(value);
        const returnedId = readString(response, "sessionId");
        const sessionId = returnedId ?? providerSessionId?.trim();
        if (!sessionId) {
          throw new Error("DeepSeek Harness session.create 未返回 sessionId");
        }
        const actualAgentPreset = readString(response, "agentPreset")
          ?? (!providerSessionId ? agentPreset?.trim() : undefined);
        return {
          sessionId,
          ...(actualAgentPreset ? { agentPreset: actualAgentPreset } : {}),
        };
      } catch (error) {
        if (
          attempt === 0
          && error instanceof DeepSeekHarnessRpcError
          && error.code === "workspace-not-found"
        ) {
          // Harness 外部删除工作区后，连接内缓存可能短暂失效。只清理并重试一次，
          // 避免异常服务端状态造成无界重试或重复提交 prompt。
          this.forgetHarnessWorkspace(connection, workspaceId);
          continue;
        }
        throw error;
      }
    }
    throw new Error("DeepSeek Harness 工作区恢复失败");
  }

  private async ensureHarnessWorkspace(
    connection: RemoteConnection,
    providerConfig: DeepSeekHarnessProviderConfig,
    workspacePath: string,
  ): Promise<string> {
    const cachedWorkspaceId = this.readCachedWorkspaceId(
      connection,
      workspacePath,
    );
    if (cachedWorkspaceId) {
      return cachedWorkspaceId;
    }

    const activeResolution = connection.workspaceResolutions.get(workspacePath);
    if (activeResolution) {
      return activeResolution;
    }

    // workspace.create 在 Harness 端按规范路径幂等。这里按输入路径单飞，避免同一
    // Provider 并发创建多个会话时重复发送目录登记请求。
    const resolution = this.createHarnessWorkspace(
      connection,
      providerConfig,
      workspacePath,
    );
    connection.workspaceResolutions.set(workspacePath, resolution);
    try {
      return await resolution;
    } finally {
      if (connection.workspaceResolutions.get(workspacePath) === resolution) {
        connection.workspaceResolutions.delete(workspacePath);
      }
    }
  }

  private async createHarnessWorkspace(
    connection: RemoteConnection,
    providerConfig: DeepSeekHarnessProviderConfig,
    workspacePath: string,
  ): Promise<string> {
    const value = await this.callUnary(providerConfig, "workspace.create", {
      path: workspacePath,
    });
    const workspace = asRecord(asRecord(value)?.workspace);
    const workspaceId = readString(workspace, "workspaceId");
    if (!workspaceId) {
      throw new Error("DeepSeek Harness workspace.create 未返回 workspaceId");
    }

    this.rememberHarnessWorkspace(connection, workspacePath, workspaceId);
    const canonicalPath = readString(workspace, "path");
    if (canonicalPath) {
      // 同时记录 Harness 返回的规范路径，兼容尾斜杠和符号链接等不同输入写法。
      this.rememberHarnessWorkspace(connection, canonicalPath, workspaceId);
    }
    return workspaceId;
  }

  private readCachedWorkspaceId(
    connection: RemoteConnection,
    workspacePath: string,
  ): string | undefined {
    const workspaceId = connection.workspaceIdsByPath.get(workspacePath);
    if (!workspaceId) return undefined;
    connection.workspaceIdsByPath.delete(workspacePath);
    connection.workspaceIdsByPath.set(workspacePath, workspaceId);
    return workspaceId;
  }

  private rememberHarnessWorkspace(
    connection: RemoteConnection,
    workspacePath: string,
    workspaceId: string,
  ): void {
    connection.workspaceIdsByPath.delete(workspacePath);
    connection.workspaceIdsByPath.set(workspacePath, workspaceId);
    while (connection.workspaceIdsByPath.size > MAX_WORKSPACE_PATH_CACHE_SIZE) {
      const oldestPath = connection.workspaceIdsByPath.keys().next().value;
      if (typeof oldestPath !== "string") break;
      connection.workspaceIdsByPath.delete(oldestPath);
    }
  }

  private forgetHarnessWorkspace(
    connection: RemoteConnection,
    workspaceId: string,
  ): void {
    for (const [workspacePath, cachedWorkspaceId] of connection.workspaceIdsByPath) {
      if (cachedWorkspaceId === workspaceId) {
        connection.workspaceIdsByPath.delete(workspacePath);
      }
    }
  }

  private async selectHarnessModel(
    providerConfig: DeepSeekHarnessProviderConfig,
    providerSessionId: string,
    model: string,
    reasoningEffort?: string,
  ): Promise<void> {
    // Harness 的模型选择需要 provider + model 两个字段；先从当前服务的模型分组
    // 解析 provider，避免把 rCodex 的 Provider 配置 ID 错当成 Harness provider。
    const value = await this.modelCatalog(providerConfig);
    const selection = findHarnessModelSelection(value, model);
    if (!selection) {
      throw new Error(`DeepSeek Harness 模型不可用: ${model}`);
    }
    // DSH 在没有 reasoning 声明时拒绝任何显式档位；旧客户端/历史会话中的
    // 残留值在发送边界清除。已声明能力的模型仍严格校验，不猜测替代档位。
    if (selection.reasoning.status === "unsupported") reasoningEffort = undefined;
    if (reasoningEffort && !selection.reasoning.efforts.some((effort) => effort.id === reasoningEffort)) {
      throw new Error(`当前 DeepSeek Harness 模型不支持 ${reasoningEffort} 推理强度`);
    }
    await this.callUnary(providerConfig, "session.selectModel", {
      sessionId: providerSessionId,
      provider: selection.provider,
      model: selection.model,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    });
  }

  private async submitPrompt(
    active: ActiveRemoteSession,
    input: DeepSeekHarnessTurnInput,
  ): Promise<void> {
    this.emit({
      type: "started",
      sessionId: active.sessionId,
      providerSessionId: active.providerSessionId,
      activeTurnId: active.activeTurnId,
    });
    this.emit({
      type: "status",
      sessionId: active.sessionId,
      providerSessionId: active.providerSessionId,
      status: "running",
    });

    try {
      if (active.connection.socket instanceof HarnessV2Socket) {
        // 先确认快照边界，避免旧 turn/end 结束新一轮，或遗漏首次回复。
        await active.connection.socket.followSession(active.providerSessionId, active.streamState);
      }
      if (active.finished) return;
      if (input.permissionMode) {
        const permission = deepSeekHarnessPermissionPreset(input.permissionMode);
        // DSH Web Console 通过 Typert Remote 执行斜杠命令；session.prompt 会把
        // “/permission”当作普通用户消息交给模型，不能真正切换沙箱和审批策略。
        const permissionCommand = asRecord(await this.callUnary(
          active.providerConfig,
          "commands/execute",
          {
            args: {
              agentId: active.providerSessionId,
              line: `/permission ${permission}`,
              images: [],
            },
          },
        ));
        const commandResult = asRecord(permissionCommand?.result);
        if (commandResult?.kind !== "success") {
          throw new Error("DeepSeek Harness 权限模式应用失败");
        }
      }

      const skillName = input.skillName?.trim();
      if (skillName) {
        const skills = await this.callUnary(active.providerConfig, "skill.list", {
          sessionId: active.providerSessionId,
        });
        if (!deepSeekHarnessSkillExists(skills, skillName)) {
          throw new Error(`DeepSeek Harness Skill 不存在: ${skillName}`);
        }
      }

      const content = clonePromptContent(
        input.content ?? [{ type: "text", text: input.prompt }],
      );
      if (skillName) {
        const textPart = content.find(
          (part): part is Extract<DeepSeekHarnessPromptPart, { type: "text" }> =>
            part.type === "text",
        );
        if (textPart) {
          textPart.text = withDeepSeekHarnessSkillGesture(textPart.text, skillName);
        } else {
          content.unshift({ type: "text", text: `/${skillName}` });
        }
      }

      if (active.finished) return;
      await this.callUnary(active.providerConfig, "session.prompt", {
        sessionId: active.providerSessionId,
        mode: "queue",
        content,
      });
    } catch (error) {
      if (active.finished) return;
      this.emitOutput(
        active,
        compactRemoteError(error),
        "error/deepseek-harness",
      );
      this.finishSession(active, "error", compactRemoteError(error));
    }
  }

  private async callUnary(
    providerConfig: DeepSeekHarnessProviderConfig,
    method: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const rpcId = randomUUID();
    const wire = providerConfig.authToken ? harnessV2Request(method, payload) : { method, payload };
    const message = {
      type: "client-request",
      rpcId,
      ...wire,
    };
    const response = await this.postJson(
      providerConfig,
      `/api/${wire.method}`,
      message,
      signal,
    );
    const full = await readBoundedModelsJson(response) as Record<string, unknown>;
    if (full.rpcId !== rpcId) {
      throw new Error(`DeepSeek Harness ${method} rpcId 不匹配`);
    }
    const result = asRecord(full.result) ?? full;
    if (result.ok === false) {
      const error = asRecord(result.error);
      throw new DeepSeekHarnessRpcError(
        String(error?.message ?? `DeepSeek Harness ${method} 调用失败`),
        readString(error, "code"),
      );
    }
    return result.value;
  }

  private async postJson(
    providerConfig: DeepSeekHarnessProviderConfig,
    path: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Response> {
    const baseUrl = normalizeRemoteBaseUrl(providerConfig.baseUrl);
    if (!baseUrl) {
      throw new Error("DeepSeek Harness 远程 Provider 缺少 baseUrl");
    }
    const headers: Record<string, string> = {
      Accept: "application/json",
      "content-type": "application/json",
    };
    const response = await this.auth.fetch(providerConfig, path, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      throw new Error(`DeepSeek Harness ${path} HTTP ${response.status}`);
    }
    return response;
  }

  private async ensureConnection(
    providerConfig: DeepSeekHarnessProviderConfig,
  ): Promise<RemoteConnection> {
    const baseUrl = normalizeRemoteBaseUrl(providerConfig.baseUrl);
    if (!baseUrl) {
      throw new Error("DeepSeek Harness 远程 Provider 缺少 baseUrl");
    }
    const key = harnessAuthKey(providerConfig);
    let connection = this.connections.get(key);
    if (!connection) {
      if (this.connections.size >= MAX_CONNECTIONS) {
        const idle = [...this.connections.values()].find((entry) => !entry.sessionIds.size && !entry.connecting);
        if (!idle) throw new Error("DSH 活动连接已达到上限，请稍后重试。");
        this.connections.delete(idle.key);
        if (idle.reconnectTimer) clearTimeout(idle.reconnectTimer);
        idle.socket?.close();
      }
      connection = {
        key,
        config: cloneRuntimeConfig(providerConfig)!,
        reconnectAttempts: 0,
        sessionIds: new Set(),
        lastSeqBySession: new Map(),
        seenEventKeys: new Set(),
        workspaceIdsByPath: new Map(),
        workspaceResolutions: new Map(),
      };
      this.connections.set(key, connection);
    } else {
      connection.config = cloneRuntimeConfig(providerConfig)!;
    }

    if (connection.socket?.readyState === WS_OPEN) {
      return connection;
    }
    if (connection.connecting) {
      await connection.connecting;
      return connection;
    }

    // singleflight 包含认证步骤，避免并发启动在登录等待期间各建一条 WS。
    connection.connecting = this.openConnection(connection).finally(() => {
      connection!.connecting = undefined;
    });
    await connection.connecting;
    return connection;
  }

  private async openConnection(connection: RemoteConnection): Promise<void> {
    const config = connection.config;
    const modern = Boolean(config.authToken);
    for (let attempt = 0; attempt < 2; attempt++) {
      const cookie = await this.auth.cookie(config);
      const factory = this.options.webSocketFactory ?? ((url: string, options?: ClientOptions) => new WebSocket(url, options));
      const wsUrl = toWebSocketUrl(config.baseUrl!, modern);
      const agent = createWebSocketProxyAgent(wsUrl);
      const raw = factory(wsUrl, {
        ...(agent ? { agent } : {}),
        ...(cookie ? { headers: { Cookie: cookie } } : {}),
        handshakeTimeout: this.options.requestTimeoutMs ?? HTTP_TIMEOUT_MS,
        maxPayload: HARNESS_MAX_FRAME_BYTES,
      });
      const socket = modern ? new HarnessV2Socket(raw, this.options.requestTimeoutMs ?? HTTP_TIMEOUT_MS) : raw;
      connection.socket = socket;
      let unauthorized = false;
      try {
        await new Promise<void>((resolve, reject) => {
          let opened = false;
          const timeout = setTimeout(() => {
            reject(new Error("DSH 事件连接超时。")); socket.close();
          }, this.options.requestTimeoutMs ?? HTTP_TIMEOUT_MS);
          const fail = (error: Error) => { clearTimeout(timeout); reject(error); };
          raw.on("unexpected-response", (_request: unknown, response: { statusCode?: number; resume?: () => void }) => {
            unauthorized = response.statusCode === 401;
            response.resume?.();
            fail(new Error(unauthorized ? "DSH 需要有效的启动 Token。" : "DSH WebSocket 握手失败。"));
            socket.close();
          });
          socket.on("open", () => {
            opened = true; clearTimeout(timeout); connection.reconnectAttempts = 0;
            resolve(); void this.replayActiveSessions(connection);
          });
          socket.on("message", (data: unknown) => this.handleSocketMessage(connection, data));
          socket.on("error", (error: unknown) => {
            if (!opened) { fail(error instanceof Error ? error : new Error("DSH 事件连接失败。")); socket.close(); }
          });
          socket.on("close", () => {
            if (!opened) fail(new Error("DSH 事件连接关闭。"));
            if (connection.socket === socket) connection.socket = undefined;
            if (opened) this.scheduleReconnect(connection);
          });
          if (socket instanceof HarnessV2Socket) {
            socket.on("remote-event", (value: Record<string, unknown>) => void this.handleRemoteEvent(connection, socket.clientId!, value));
            socket.on("session-error", (id: string, error: Error) => {
              const active = this.findActiveSession(connection, id);
              if (active) this.finishSession(active, "error", error.message);
            });
          }
        });
        return;
      } catch (error) {
        if (connection.socket === socket) connection.socket = undefined;
        if (!unauthorized || !modern || attempt > 0) throw error;
        this.auth.invalidate(config, cookie);
      }
    }
  }

  private scheduleReconnect(connection: RemoteConnection): void {
    if (connection.sessionIds.size === 0 || connection.reconnectTimer) {
      return;
    }
    const maxAttempts = this.options.maxReconnectAttempts
      ?? MAX_RECONNECT_ATTEMPTS;
    if (connection.reconnectAttempts >= maxAttempts) {
      for (const active of this.activeSessions.values()) {
        if (active.connection !== connection) continue;
        this.finishSession(
          active,
          "error",
          "DeepSeek Harness events.mux 重连失败",
        );
      }
      return;
    }

    connection.reconnectAttempts += 1;
    const delayMs = Math.min(2_000, 250 * 2 ** (connection.reconnectAttempts - 1));
    connection.reconnectTimer = setTimeout(() => {
      connection.reconnectTimer = undefined;
      void this.ensureConnection(connection.config).catch(() => {
        this.scheduleReconnect(connection);
      });
    }, delayMs);
    connection.reconnectTimer.unref?.();
  }

  private async replayActiveSessions(connection: RemoteConnection): Promise<void> {
    for (const active of this.activeSessions.values()) {
      if (active.connection !== connection || active.finished) continue;
      try {
        if (connection.socket instanceof HarnessV2Socket) {
          await connection.socket.followSession(active.providerSessionId, active.streamState,
            connection.lastSeqBySession.get(active.providerSessionId));
          continue;
        }
        const value = await this.callUnary(
          active.providerConfig,
          "session.history",
          {
            sessionId: active.providerSessionId,
            maxMessages: MAX_HISTORY_EVENTS,
          },
        );
        const events = historyEvents(value);
        for (const event of events.slice(-MAX_HISTORY_EVENTS)) {
          this.handleSessionEvent(connection, active, event);
        }
      } catch (error) {
        if (connection.config.authToken) {
          this.finishSession(active, "error", compactRemoteError(error));
          continue;
        }
        // 历史补偿是断线恢复的附加能力，失败时保留实时重连结果，避免重复提交 prompt。
        console.warn(
          `[deepseek-harness] 断线重连后补偿会话历史失败: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private handleSocketMessage(connection: RemoteConnection, data: unknown): void {
    let message: Record<string, unknown>;
    try {
      const text = typeof data === "string"
        ? data
        : Buffer.isBuffer(data)
          ? data.toString("utf8")
          : String(data);
      message = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }

    const payload = asRecord(message.payload);
    if (!payload) return;
    const type = readString(payload, "type");
    const providerSessionId = readString(payload, "sessionId");
    if (type === "session/baseline" && providerSessionId) {
      const cursor = readNumber(payload, "cursor");
      if (cursor !== undefined) this.rememberSeq(connection, providerSessionId, cursor);
      return;
    }
    if (type === "approval/requested" && providerSessionId) {
      this.handleApprovalRequest(connection, message, payload, providerSessionId);
      return;
    }
    if (type !== "session/event" || !providerSessionId) {
      return;
    }

    const active = this.findActiveSession(connection, providerSessionId);
    if (!active) return;
    this.handleSessionEvent(connection, active, asRecord(payload.event) ?? {});
  }

  private async handleRemoteEvent(connection: RemoteConnection, clientId: string, event: Record<string, unknown>): Promise<void> {
    const eventId = readString(event, "eventId");
    if (!eventId) return;
    if (event.type === "cancel") { this.pendingPermissions.delete(eventId); return; }
    if (event.type !== "waterfall") return;
    const sessionId = readString(event, "agentId");
    const active = sessionId ? this.findActiveSession(connection, sessionId) : undefined;
    if (event.event === "approval/request" && active && this.pendingPermissions.size < 512) {
      const request = asRecord(event.request);
      this.pendingPermissions.set(eventId, {
        rpcId: eventId, approvalId: eventId, clientId, sessionId: active.sessionId,
        providerSessionId: active.providerSessionId, providerConfig: active.providerConfig,
      });
      this.emit({ type: "approval-requested", sessionId: active.sessionId,
        providerSessionId: active.providerSessionId, backendRequestId: eventId,
        toolName: readString(request, "toolName") ?? "tool",
        reason: readString(request, "reason") ?? readString(asRecord(request?.displayReason), "zh-CN"),
      });
      return;
    }
    // 未归属本连接的审批或暂不支持的问题交回回答链，避免抢占 DSH Web UI。
    try {
      await this.callUnary(connection.config, "$events/result", { clientId, eventId, outcome: { kind: "next" } });
    } catch { /* 远端可能已取消该事件，无需重试或输出敏感请求。 */ }
  }

  private rememberSeq(connection: RemoteConnection, sessionId: string, seq: number): void {
    const last = connection.lastSeqBySession.get(sessionId) ?? -1;
    connection.lastSeqBySession.delete(sessionId);
    connection.lastSeqBySession.set(sessionId, Math.max(seq, last));
    while (connection.lastSeqBySession.size > MAX_TRACKED_SEQ_SESSIONS) {
      connection.lastSeqBySession.delete(connection.lastSeqBySession.keys().next().value!);
    }
  }

  private handleApprovalRequest(
    connection: RemoteConnection,
    message: Record<string, unknown>,
    payload: Record<string, unknown>,
    providerSessionId: string,
  ): void {
    const active = this.findActiveSession(connection, providerSessionId);
    const rpcId = readString(message, "rpcId");
    const approvalId = readString(payload, "approvalId");
    if (!active || !rpcId || !approvalId) return;

    this.pendingPermissions.set(rpcId, {
      rpcId,
      sessionId: active.sessionId,
      providerSessionId,
      approvalId,
      providerConfig: active.providerConfig,
    });
    this.emit({
      type: "approval-requested",
      sessionId: active.sessionId,
      providerSessionId,
      backendRequestId: rpcId,
      toolName: readString(payload, "toolName") ?? "tool",
      reason: readString(payload, "reason"),
    });
  }

  private handleSessionEvent(
    connection: RemoteConnection,
    active: ActiveRemoteSession,
    event: Record<string, unknown>,
  ): void {
    const seq = readNumber(event, "seq");
    const eventType = readString(event, "type") ?? "unknown";
    // 有 seq 时 seq 本身就是唯一标识（下面还会按 seq 单调过滤），无需再序列化整段 data；
    // 只有缺少 seq 的事件才退回用类型 + 内容去重。
    const eventKey = seq !== undefined
      ? `${active.providerSessionId}:seq:${seq}`
      : `${active.providerSessionId}:${eventType}:${JSON.stringify(event.data ?? {})}`;
    if (connection.seenEventKeys.has(eventKey)) return;
    connection.seenEventKeys.add(eventKey);
    if (connection.seenEventKeys.size > MAX_SEEN_EVENTS) {
      const first = connection.seenEventKeys.values().next().value;
      if (typeof first === "string") connection.seenEventKeys.delete(first);
    }
    if (seq !== undefined) {
      const lastSeq = connection.lastSeqBySession.get(active.providerSessionId) ?? -1;
      if (seq <= lastSeq) return;
      // 先删后写，让最近活跃的会话排到 Map 末尾，超量时淘汰最久未活跃的记录。
      this.rememberSeq(connection, active.providerSessionId, seq);
    }

    const data = asRecord(event.data) ?? {};
    const chunk = asRecord(data.chunk);
    if (eventType === "request/context") {
      const contextWindow = readPositiveInteger(data, "contextWindow");
      if (contextWindow !== undefined) active.contextWindow = contextWindow;
      return;
    }

    if (eventType === "assistant/chunk") {
      const chunkType = readString(chunk, "type")?.toLowerCase();
      if (chunkType === "usage") {
        const coordinate = deepSeekHarnessUsageCoordinate(data.turn, data.step);
        const usage = normalizeDeepSeekHarnessUsage(chunk?.usage);
        if (coordinate && usage && !active.usageSamplesByCoordinate.has(coordinate)) {
          this.rememberPendingUsage(active, coordinate, usage);
        }
        return;
      }
      if (chunkType === "reasoning-delta" || chunkType === "reasoning") {
        const text = readTextChunk(chunk, "text");
        if (text !== undefined) {
          const stepKey = harnessStepKey(data, active.activeTurnId);
          const itemId = harnessReasoningItemId(data, active.activeTurnId);
          this.appendActiveReasoning(active, stepKey, itemId, text);
          this.emitOutput(active, text, "item/reasoning/textDelta", {
            ...event,
            sourceProvider: "deepseek-harness",
            turnId: active.activeTurnId,
            itemId,
            delta: text,
          });
        }
        return;
      }
      if (!chunkType || chunkType === "text-delta" || chunkType === "text") {
        const text = readTextChunk(chunk, "text");
        if (text !== undefined) {
          const itemId = harnessAssistantItemId(data, active.activeTurnId);
          this.emitOutput(active, text, "item/agentMessage/delta", {
            ...event,
            sourceProvider: "deepseek-harness",
            turnId: active.activeTurnId,
            itemId,
          });
        }
      }
      return;
    }

    if (eventType === "assistant/message") {
      const coordinate = deepSeekHarnessUsageCoordinate(data.turn, data.step);
      if (coordinate) {
        const usage = normalizeDeepSeekHarnessUsage(data.usage)
          ?? active.pendingChunkUsageByCoordinate.get(coordinate);
        if (usage) this.emitHarnessUsage(active, coordinate, usage);
      }
      const stepKey = harnessStepKey(data, active.activeTurnId);
      const messageReasoning = harnessAssistantReasoningText(data);
      this.completeActiveReasoning(active, stepKey, data, messageReasoning);

      const text = harnessAssistantMessageText(data);
      const phase = harnessAssistantMessageHasToolCalls(data) ? "commentary" : "final_answer";
      if (text?.trim()) {
        const itemId = harnessAssistantItemId(data, active.activeTurnId);
        this.emitOutput(active, text, "item/completed", {
          sourceProvider: "deepseek-harness",
          turnId: active.activeTurnId,
          itemId,
          item: {
            id: itemId,
            type: "agentMessage",
            phase,
            text,
          },
        });
      }
      // 工具步骤的 assistant/message 常常只有 tool-call content，不创建空助手卡片。
      return;
    }

    if (eventType === "step/end") {
      const stepKey = harnessStepKey(data, active.activeTurnId);
      this.completeActiveReasoning(active, stepKey, data);
      const coordinate = deepSeekHarnessUsageCoordinate(data.turn, data.step);
      if (coordinate) this.flushPendingHarnessUsage(active, coordinate);
      return;
    }

    if (eventType === "user/message") {
      const context = normalizeHarnessContextInjection(
        data,
        seq,
        active.activeTurnId,
      );
      if (context) {
        this.emitOutput(
          active,
          context.label,
          "provider/contextInjected",
          context,
        );
      }
      // 用户原始输入已经由 Gateway 自己记录，这里只接收 Harness 注入的附加上下文。
      return;
    }

    if (eventType === "turn/end") {
      this.completeAllActiveReasoning(active);
      this.flushPendingHarnessUsage(active);
      const reason = asRecord(data.reason);
      const kind = readString(reason, "kind");
      this.finishSession(
        active,
        kind === "cancelled"
          || kind === "canceled"
          || kind === "aborted"
          || kind === "interrupted"
          ? "cancelled"
          : kind === "error" || kind === "failed" || kind === "blocked"
            ? "error"
            : "completed",
        readString(asRecord(reason?.error), "message") ?? readString(reason, "message"),
      );
      return;
    }

    if (eventType === "tool/start" || eventType === "tool/call") {
      const toolCall = normalizeHarnessToolCall(
        data,
        seq,
        active.activeTurnId,
      );
      this.rememberToolCall(active, toolCall);
      this.emitOutput(
        active,
        `[tool: ${toolCall.toolName}]`,
        "item/started",
        {
          ...toolCall,
          item: buildHarnessToolItem(toolCall, "in_progress"),
        },
      );
      return;
    }

    if (eventType === "tool/output" || eventType === "tool/result") {
      const result = normalizeHarnessToolResult(
        data,
        seq,
        active.activeTurnId,
        active.toolCallsById,
      );
      if (result) {
        active.toolCallsById.delete(result.payload.itemId);
        this.emitOutput(
          active,
          result.text,
          "item/commandExecution/outputDelta",
          result.payload,
        );
        this.emitOutput(
          active,
          result.text,
          "item/completed",
          {
            ...result.payload,
            item: buildHarnessToolItem(
              result.payload,
              result.isError ? "failed" : "completed",
              result.text,
            ),
          },
        );
      }
      return;
    }

    if (eventType === "error") {
      this.emitOutput(active, readString(data, "message") ?? "DeepSeek Harness 执行失败", "error/deepseek-harness", event);
    }
  }

  private appendActiveReasoning(
    active: ActiveRemoteSession,
    stepKey: string,
    itemId: string,
    delta: string,
  ): void {
    const existing = active.activeReasoningByStep.get(stepKey);
    const nextText = `${existing?.text ?? ""}${delta}`.slice(-2_000);
    active.activeReasoningByStep.delete(stepKey);
    active.activeReasoningByStep.set(stepKey, { itemId, text: nextText });
    while (active.activeReasoningByStep.size > MAX_TRACKED_TOOL_CALLS_PER_SESSION) {
      const oldest = active.activeReasoningByStep.keys().next().value;
      if (typeof oldest !== "string") break;
      active.activeReasoningByStep.delete(oldest);
    }
  }

  private completeActiveReasoning(
    active: ActiveRemoteSession,
    stepKey: string,
    data: Record<string, unknown>,
    explicitText?: string,
  ): void {
    const tracked = active.activeReasoningByStep.get(stepKey);
    active.activeReasoningByStep.delete(stepKey);
    const text = (explicitText?.trim() ? explicitText : tracked?.text ?? "").trim();
    if (!text) return;
    const itemId = tracked?.itemId ?? harnessReasoningItemId(data, active.activeTurnId);
    this.emitOutput(active, text, "item/reasoning/completed", {
      sourceProvider: "deepseek-harness",
      turnId: active.activeTurnId,
      itemId,
      text: boundedHarnessText(text, 2_000),
    });
  }

  private completeAllActiveReasoning(active: ActiveRemoteSession): void {
    for (const [stepKey, entry] of active.activeReasoningByStep) {
      active.activeReasoningByStep.delete(stepKey);
      const text = entry.text.trim();
      if (!text) continue;
      this.emitOutput(active, text, "item/reasoning/completed", {
        sourceProvider: "deepseek-harness",
        turnId: active.activeTurnId,
        itemId: entry.itemId,
        text: boundedHarnessText(text, 2_000),
      });
    }
  }

  private rememberToolCall(
    active: ActiveRemoteSession,
    toolCall: HarnessToolCallSummary,
  ): void {
    // Harness 的长任务可能执行大量工具；只保留最近调用用于结果关联，避免无界增长。
    active.toolCallsById.delete(toolCall.itemId);
    active.toolCallsById.set(toolCall.itemId, toolCall);
    while (active.toolCallsById.size > MAX_TRACKED_TOOL_CALLS_PER_SESSION) {
      const oldest = active.toolCallsById.keys().next().value;
      if (typeof oldest !== "string") break;
      active.toolCallsById.delete(oldest);
    }
  }

  private rememberPendingUsage(
    active: ActiveRemoteSession,
    coordinate: string,
    usage: DeepSeekHarnessTokenBlock,
  ): void {
    active.pendingChunkUsageByCoordinate.delete(coordinate);
    active.pendingChunkUsageByCoordinate.set(coordinate, usage);
    while (
      active.pendingChunkUsageByCoordinate.size
      > MAX_TRACKED_USAGE_COORDINATES_PER_SESSION
    ) {
      const oldest = active.pendingChunkUsageByCoordinate.keys().next().value;
      if (typeof oldest !== "string") break;
      // 超长会话达到边界时先提交最旧流式样本，避免为了限内存而丢失用量。
      this.flushPendingHarnessUsage(active, oldest);
    }
  }

  private flushPendingHarnessUsage(
    active: ActiveRemoteSession,
    coordinate?: string,
  ): void {
    const coordinates = coordinate
      ? [coordinate]
      : [...active.pendingChunkUsageByCoordinate.keys()];
    for (const current of coordinates) {
      const usage = active.pendingChunkUsageByCoordinate.get(current);
      if (usage) this.emitHarnessUsage(active, current, usage);
    }
  }

  private emitHarnessUsage(
    active: ActiveRemoteSession,
    coordinate: string,
    usage: DeepSeekHarnessTokenBlock,
  ): void {
    active.pendingChunkUsageByCoordinate.delete(coordinate);
    if (active.usageSamplesByCoordinate.has(coordinate)) return;

    active.usageSamplesByCoordinate.set(coordinate, usage);
    while (
      active.usageSamplesByCoordinate.size
      > MAX_TRACKED_USAGE_COORDINATES_PER_SESSION
    ) {
      const oldest = active.usageSamplesByCoordinate.keys().next().value;
      if (typeof oldest !== "string") break;
      active.usageSamplesByCoordinate.delete(oldest);
    }

    this.emitOutput(active, "", "thread/tokenUsage/updated", {
      threadId: active.providerSessionId,
      turnId: active.activeTurnId,
      tokenUsage: {
        mode: "delta",
        total: usage,
        last: usage,
        ...(active.contextWindow
          ? { modelContextWindow: active.contextWindow }
          : {}),
      },
    });
  }

  private emitOutput(
    active: ActiveRemoteSession,
    chunk: string,
    eventType: string,
    jsonPayload?: unknown,
  ): void {
    this.emit({
      type: "output",
      sessionId: active.sessionId,
      providerSessionId: active.providerSessionId,
      chunk,
      eventType,
      jsonPayload,
    });
  }

  private finishSession(
    active: ActiveRemoteSession,
    exitStatus: "completed" | "error" | "cancelled",
    errorMessage?: string,
  ): void {
    if (active.finished) return;
    active.finished = true;
    active.connection.sessionIds.delete(active.providerSessionId);
    if (active.connection.socket instanceof HarnessV2Socket) {
      active.connection.socket.unfollowSession(active.providerSessionId);
    }
    for (const [rpcId, pending] of this.pendingPermissions) {
      if (pending.sessionId === active.sessionId) this.pendingPermissions.delete(rpcId);
    }
    active.toolCallsById.clear();
    active.activeReasoningByStep.clear();
    active.usageSamplesByCoordinate.clear();
    active.pendingChunkUsageByCoordinate.clear();
    this.activeSessions.delete(active.sessionId);
    this.emit({
      type: "finished",
      sessionId: active.sessionId,
      providerSessionId: active.providerSessionId,
      activeTurnId: active.activeTurnId,
      exitStatus,
      errorMessage,
    });
  }

  private findActiveSession(
    connection: RemoteConnection,
    providerSessionId: string,
  ): ActiveRemoteSession | undefined {
    for (const active of this.activeSessions.values()) {
      if (
        active.connection === connection
        && active.providerSessionId === providerSessionId
        && !active.finished
      ) {
        return active;
      }
    }
    return undefined;
  }
}

function normalizeRemoteBaseUrl(value: string | undefined): string | undefined {
  const normalized = value?.trim().replace(/\/+$/, "");
  return normalized || undefined;
}

function toWebSocketUrl(baseUrl: string, modern = false): string {
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}/api/${modern ? "remote" : "events"}.mux`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

function cloneRuntimeConfig(
  config: DeepSeekHarnessProviderConfig | undefined,
): DeepSeekHarnessProviderConfig | undefined {
  if (!config) return undefined;
  return {
    ...config,
    models: [...config.models],
    plugins: config.plugins ? [...config.plugins] : undefined,
  };
}

function clonePromptContent(
  content: DeepSeekHarnessPromptPart[],
): DeepSeekHarnessPromptPart[] {
  return content.map((part) => ({ ...part }));
}

function modelsFromHarnessResponse(value: unknown): string[] {
  return normalizeModels(
    harnessModelSelections(value).map((selection) => selection.model),
  );
}

interface HarnessModelSelection {
  provider: string;
  model: string;
  label: string;
  reasoning: ModelReasoningCapabilities;
}

function findHarnessModelSelection(
  value: unknown,
  model: string,
): HarnessModelSelection | undefined {
  return harnessModelSelections(value).find(
    (selection) => selection.model === model,
  );
}

function harnessModelSelections(
  value: unknown,
): HarnessModelSelection[] {
  const record = asRecord(value);
  const groups = Array.isArray(record?.groups) ? record.groups.slice(0, 64) : [];
  const selections: HarnessModelSelection[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    const groupRecord = asRecord(group);
    const provider =
      readString(groupRecord, "provider")
      ?? readString(groupRecord, "id");
    const models = groupRecord?.models;
    if (!provider || !Array.isArray(models)) continue;
    for (const model of models.slice(0, 256)) {
      const modelId = typeof model === "string"
        ? model.trim()
        : readString(asRecord(model), "id");
      if (!modelId || modelId.length > 256 || seen.has(modelId)) continue;
      seen.add(modelId);
      const metadata = asRecord(model);
      // 这里是 DSH 的原生协议含义：reasoning 缺省即不接受参数，不能套用通用三档。
      const reasoning = parseModelReasoningCapabilities(metadata?.reasoning == null
        ? { supportsEffort: false } : metadata, "harness");
      selections.push({ provider, model: modelId,
        label: (readString(metadata, "name") ?? modelId).slice(0, 160), reasoning });
      if (selections.length >= 256) return selections;
    }
  }
  return selections;
}
