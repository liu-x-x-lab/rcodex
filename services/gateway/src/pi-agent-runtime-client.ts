import type { RuntimeInstance } from "./agent-resource-monitor.js";
import { preparePiInputContext, piImageIdentity, PiInputError, type PiInputContext, type PiImageContent } from './pi-agent-input-context.js';
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { PiAgentDiffArchive } from "./pi-agent-diff-archive.js";
import { PiAgentContentArchive } from "./pi-agent-content-archive.js";
import type { AgentContentStore } from "./agent-content-store.js";
import { PiAgentInputQueue, type PiInputMode } from "./pi-agent-input-queue.js";
import { createPiWriteDiffTool } from "./pi-agent-write-diff.js";
import { PiAgentEventAdapter } from "./pi-agent-event-adapter.js";
import { PiAgentPermissions } from "./pi-agent-permissions.js";
import { PiAgentSessionStorage, piSessionId } from "./pi-agent-session-storage.js";
import { EventEmitter } from "node:events";
import { PiAgentConfigTester } from "./pi-agent-config-test.js";
import { configuredPiModelIds, createPiModelRuntime } from "./pi-agent-model-runtime.js";
import type { GatewayConfig } from "./config.js";
import {
  PiAgentSdkInstaller,
  type PiAgentSdkModule,
} from "./pi-agent-sdk-installer.js";
import type { PiAgentProviderConfig, ProviderConfigTestResult } from "./provider-config.js";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";
import type { RuntimeModelOption } from "./runtime-models.js";

// ---------------------------------------------------------------------------
// PI Agent Runtime Event Types
// ---------------------------------------------------------------------------

export type PiAgentRuntimeEvent =
  | {
      type: "started";
      sessionId: string;
      providerSessionId: string;
      activeTurnId: string;
    }
  | {
      type: "output";
      sessionId: string;
      providerSessionId: string;
      chunk: string;
      eventType: string;
      jsonPayload?: unknown;
    }
  | {
      type: "status";
      sessionId: string;
      providerSessionId: string;
      status: "running" | "idle";
    }
  | {
      type: "approval-requested";
      sessionId: string;
      providerSessionId: string;
      backendRequestId: string;
      toolName: string;
      providerConfigId?: string;
      approvalScope?: string;
      command?: string;
      reason?: string;
    }
  | {
      type: "approval-expired";
      sessionId: string;
      providerSessionId: string;
      backendRequestId: string;
    }
  | {
      type: "finished";
      sessionId: string;
      providerSessionId: string;
      activeTurnId: string;
      canResume?: boolean;
      exitStatus: "completed" | "error" | "cancelled";
      resultText?: string;
      errorMessage?: string;
    };

// ---------------------------------------------------------------------------
// Turn input
// ---------------------------------------------------------------------------

export interface PiAgentTurnInput {
  sessionId: string;
  workspacePath: string;
  prompt: string;
  attachments?: PiInputContext['attachments'];
  workspaceFileRefs?: PiInputContext['workspaceFileRefs'];
  model?: string;
  reasoningEffort?: string;
  providerSessionId?: string;
  /** 会话绑定的不可变配置快照；未提供时仅用于兼容旧调用。 */
  providerConfig?: PiAgentProviderConfig;
}

export interface PiAgentTurnStarted {
  providerSessionId: string;
  activeTurnId: string;
}

// ---------------------------------------------------------------------------
// Config test result
// ---------------------------------------------------------------------------

export type PiAgentConfigTestResult = ProviderConfigTestResult;

export interface PiAgentRuntimeClientOptions {
  contentStore?: AgentContentStore;
  configTestTimeoutMs?: number;
  sdkLoader?: () => Promise<PiAgentSdkModule>;
  sdkInstaller?: PiAgentSdkInstaller;
  sessionRoot?: string;
  approvalTimeoutMs?: number;
  agentDir?: string;
}

// ---------------------------------------------------------------------------
// PiAgentRuntimeClient
// ---------------------------------------------------------------------------

/**
 * 将 Runtime 内部异常转换为可展示给用户的固定提示。
 * npm 输出、文件路径和底层异常可能包含环境细节，不能直接透传到会话界面。
 */
function toPiAgentUserErrorMessage(error: unknown): string {
  if (error instanceof PiInputError) return error.message;
  const message = error instanceof Error ? error.message : "";
  if (message === "pi_agent_install_failed") {
    return "PI Agent 组件安装失败，请检查网络连接或 Gateway 运行权限后重试。";
  }
  if (message === "pi_agent_install_invalid") {
    return "PI Agent 组件加载失败，请重试；若持续失败请联系管理员。";
  }
  if (message === "pi_agent_model_provider_required") {
    return "PI Agent Provider 配置不完整，请补充模型提供方后重试。";
  }
  if (message === "pi_agent_session_unavailable") {
    return "PI Agent 会话上下文不可恢复，请新建会话。";
  }
  if (message.startsWith("pi_agent_model_not_found:")) {
    return "PI Agent 配置的模型不可用，请检查模型提供方和模型名称后重试。";
  }
  if (message === "pi_agent_reasoning_effort_unsupported") {
    return "PI Agent 推理档位不可用或未生效，请检查模型的推理档位映射，或选择此模型支持的档位后重试。";
  }
  return "PI Agent 执行失败，请检查 Provider 配置后重试。";
}

type PiAgentRuntimeEventListener = (event: PiAgentRuntimeEvent) => void;

export class PiAgentRuntimeClient {
  private readonly eventEmitter = new EventEmitter();
  private readonly activeSessions = new Map<
    string,
    { startedAt: number; abortController: AbortController; providerSessionId: string; abort?: () => Promise<void>;
      normalizeImage?: PiInputContext['normalizeImage'];
      model?: unknown; workspacePath?: string;
      queue?: PiAgentInputQueue; sendInput?: (text: string, mode: PiInputMode, images: PiImageContent[]) => Promise<"queued" | "handled"> }
  >();
  resourceInstances(): RuntimeInstance[] {
    return [...this.activeSessions].map(([sessionId, owner]) => ({ sessionId, owner, pid: null, busy: true, startedAt: owner.startedAt,
      instanceId: "pi:" + sessionId, provider: "pi-agent", kind: "in_process" }));
  }

  private readonly branchLocks = new Set<string>();
  private readonly permissions: PiAgentPermissions;
  private readonly storage: PiAgentSessionStorage;

  constructor(
    private readonly _config: GatewayConfig,
    private readonly runtimeConfigProvider?: () => PiAgentProviderConfig | undefined,
    private readonly options: PiAgentRuntimeClientOptions = {},
  ) {
    this.sdkInstaller =
      options.sdkInstaller ?? new PiAgentSdkInstaller(_config.piAgentRuntimeDir);
    this.configTester = new PiAgentConfigTester(() => this.loadSdk(), options.configTestTimeoutMs);
    this.permissions = new PiAgentPermissions(options.approvalTimeoutMs);
    this.storage = new PiAgentSessionStorage(options.sessionRoot
      ?? path.join(_config.dataDir ?? path.join(os.homedir(), ".rcodex", "gateway"), "pi-agent-sessions"));
  }

  private readonly sdkInstaller: PiAgentSdkInstaller;
  private readonly configTester: PiAgentConfigTester;

  onEvent(listener: PiAgentRuntimeEventListener): () => void {
    this.eventEmitter.on("runtime-event", listener);
    return () => {
      this.eventEmitter.off("runtime-event", listener);
    };
  }

  private emit(event: PiAgentRuntimeEvent): void {
    this.eventEmitter.emit("runtime-event", event);
  }

  private getRuntimeConfig(): PiAgentProviderConfig | undefined {
    return this.runtimeConfigProvider?.();
  }

  private configValidations = 0;
  /** 配置保存只读已安装SDK目录，不安装、不刷新网络、不创建会话或修改在途模型。 */
  async validateSessionConfig(provider: PiAgentProviderConfig, modelId: string, effort: string): Promise<void> {
    if (!provider.enabled || !modelId || modelId.length > 256 || effort.length > 64) throw new Error('PI 会话模型不可用');
    if (this.configValidations >= 8) throw new Error('PI 配置校验繁忙，请稍后重试');
    this.configValidations++;
    try {
      const sdk = this.options.sdkLoader ? await this.options.sdkLoader() : await this.sdkInstaller.loadInstalled();
      if (!sdk) throw new Error('PI 组件未安装，请先启动会话');
      const { runtime } = await createPiModelRuntime(sdk, provider);
      const model = runtime.getModel(provider.modelProvider, modelId);
      if (!model) throw new Error('PI 会话模型不可用');
      if (!sdk.getSupportedThinkingLevels?.(model).includes(effort)) {
        throw new Error(toPiAgentUserErrorMessage(new Error("pi_agent_reasoning_effort_unsupported")));
      }
    } finally { this.configValidations--; }
  }

  async discoverModels(
    provider: PiAgentProviderConfig,
    signal: AbortSignal,
  ): Promise<RuntimeModelOption[]> {
    const sdk = await this.sdkInstaller.loadInstalled();
    if (!sdk) throw new Error("pi_agent_not_installed");
    signal.throwIfAborted();
    const { runtime } = await createPiModelRuntime(sdk, provider, signal);
    await runtime.refresh?.({ allowNetwork: true, providers: [provider.modelProvider], signal });
    signal.throwIfAborted();
    const models = runtime.getModels?.(provider.modelProvider) ?? [];
    const configuredIds = new Set(configuredPiModelIds(provider));
    const visibleModels = configuredIds.size === 0
      ? models
      : models.filter((model) => configuredIds.has(String((model as Record<string, unknown>).id ?? "").trim()));
    return modelOptionsFromMetadata(visibleModels.slice(0, 256).map((value) => {
      const model = value as Record<string, unknown>;
      return {
        ...model,
        ...(sdk.getSupportedThinkingLevels
          ? { supportedEffortLevels: sdk.getSupportedThinkingLevels(value) }
          : {}),
      };
    }), "pi-sdk");
  }

  async startTurn(input: PiAgentTurnInput): Promise<PiAgentTurnStarted> {
    const runtimeConfig = clonePiAgentRuntimeConfig(
      input.providerConfig ?? this.getRuntimeConfig(),
    );
    if (!runtimeConfig?.enabled) {
      throw new Error(
        "PI Agent provider 未启用，请在 Console 的 Provider 配置中启用。",
      );
    }

    if (this.branchLocks.has(input.sessionId)) throw new Error('PI 历史正在分支，请稍后继续');
    if (this.activeSessions.has(input.sessionId)) throw new Error("PI Agent 会话已有活动任务");
    if (this.activeSessions.size >= 16) throw new Error("PI Agent 活动任务已达上限，请稍后重试");
    if (input.prompt.length > 1_048_576) throw new Error("PI Agent 输入过长");
    const activeTurnId = randomUUID();
    const providerSessionId = input.providerSessionId || piSessionId(input.sessionId);
    const abortController = new AbortController();

    this.activeSessions.set(input.sessionId, {
      startedAt: Date.now(),
      abortController,
      providerSessionId,
    });

    // 下一事件循环启动，确保 Gateway 先保存 turn ID，极快失败不被 running 覆盖。
    setImmediate(() => void this.runAgentSession(
      { ...input }, runtimeConfig, activeTurnId, providerSessionId, abortController,
    ));

    return { providerSessionId, activeTurnId };
  }

  async steerSession(sessionId: string, prompt: string, inputId: string = randomUUID(), mode: PiInputMode = "steer", context: Pick<PiInputContext, 'attachments' | 'workspaceFileRefs'> = {}): Promise<void> {
    const active = this.activeSessions.get(sessionId);
    if (!active?.queue || !active.sendInput || active.abortController.signal.aborted) {
      throw new Error("当前 PI Agent 轮次暂不可插话，请等待启动或继续对话");
    }
    const prepared = await preparePiInputContext({ ...context, sessionId, workspacePath: active.workspacePath!,
      prompt, model: active.model, normalizeImage: active.normalizeImage, signal: active.abortController.signal, maxPromptChars: 65_536 });
    await active.queue.submit(inputId, prepared.prompt, mode,
      () => active.sendInput!(prepared.prompt, mode, prepared.images), piImageIdentity(prepared.images));
  }

  async interruptSession(sessionId: string): Promise<void> {
    const active = this.activeSessions.get(sessionId);
    if (!active) {
      throw new Error("当前 PI Agent 会话没有活动任务");
    }
    active.queue?.close();
    active.abortController.abort();
    // 不是只停止转发：SDK abort 会向模型请求和内置工具传播取消。
    await active.abort?.();
  }

  resolvePermission(
    backendRequestId: string | number,
    decision: "approved" | "rejected",
  ): boolean {
    return this.permissions.resolve(String(backendRequestId), decision === "approved");
  }

  async branchSession(input: { sourceSessionId: string; providerSessionId: string; targetSessionId: string;
    providerId: string; workspacePath: string; entryId?: string }): Promise<{ providerSessionId: string; entryId: string }> {
    const ids = [input.sourceSessionId, input.targetSessionId];
    if (ids[0] === ids[1] || ids.some(id => this.activeSessions.has(id) || this.branchLocks.has(id))) {
      throw new Error('PI 请等待会话空闲后再分支');
    }
    if (this.branchLocks.size >= 4) throw new Error('PI 历史分支正在处理中，请稍后重试');
    ids.forEach(id => this.branchLocks.add(id));
    try {
      const sdk = this.options.sdkLoader ? await this.options.sdkLoader() : await this.sdkInstaller.loadInstalled();
      if (!sdk) throw new Error('PI 组件未安装，请先启动会话');
      return await this.storage.branch(sdk, input.sourceSessionId, input.providerSessionId, input.targetSessionId,
        input.providerId, input.workspacePath, input.entryId);
    } finally { ids.forEach(id => this.branchLocks.delete(id)); }
  }

  async canResume(sessionId: string, providerSessionId: string | undefined, providerId: string, cwd: string): Promise<boolean> {
    return Boolean(await this.storage.locate(sessionId, providerSessionId, providerId, cwd));
  }

  /**
   * 检查 PI Agent SDK 是否已安装。
   */
  async isSdkInstalled(): Promise<boolean> {
    return this.sdkInstaller.isInstalled();
  }

  /** 测试当前草稿的真实模型连接；显式测试可按需安装 SDK，不依赖全局 CLI。 */
  async testConfig(provider?: PiAgentProviderConfig): Promise<PiAgentConfigTestResult> {
    return this.configTester.test(provider ?? this.getRuntimeConfig());
  }

  // -----------------------------------------------------------------------
  // Internal — SDK session lifecycle
  // -----------------------------------------------------------------------

  private async runAgentSession(
    input: PiAgentTurnInput,
    runtimeConfig: PiAgentProviderConfig,
    activeTurnId: string,
    providerSessionId: string,
    abortController: AbortController,
  ): Promise<void> {
    let cleanup: (() => void) | undefined;
    let unsubscribe: (() => void) | undefined;
    let inputQueue: PiAgentInputQueue | undefined;
    let adapter: PiAgentEventAdapter | undefined;
    let contentArchive: PiAgentContentArchive | undefined;
    try {
      abortController.signal.throwIfAborted();
      const sdk = await this.loadSdk();
      abortController.signal.throwIfAborted();
      const { createAgentSession } = sdk;
      const { runtime: modelRuntime, providerId } = await createPiModelRuntime(sdk, runtimeConfig, abortController.signal);
      const modelId = input.model?.trim() || runtimeConfig.defaultModel.trim();
      const model = modelId
        ? modelRuntime.getModel(providerId, modelId)
        : modelRuntime.getModels?.(providerId)?.[0];
      if (modelId && !model) {
        throw new Error(`pi_agent_model_not_found:${providerId}/${modelId}`);
      }
      const thinkingLevel = input.reasoningEffort || runtimeConfig.thinkingLevel || "medium";
      // 默认值和显式选择都必须先通过原生能力校验，避免创建会话后被 SDK 静默降档。
      if (model && sdk.getSupportedThinkingLevels && !sdk.getSupportedThinkingLevels(model).includes(thinkingLevel)) {
        throw new Error("pi_agent_reasoning_effort_unsupported");
      }

      const normalizeImage: NonNullable<PiInputContext['normalizeImage']> = async (bytes, mimeType) => {
        if (!sdk.resizeImage) throw new PiInputError('当前SDK不支持图片预检，请更新组件');
        const resize = (model as { inputLimits?: { images?: { resize?: Record<string, number> } } })?.inputLimits?.images?.resize;
        const bounded = (name: string, fallback: number) => Number.isFinite(resize?.[name]) && resize![name] > 0
          ? Math.min(resize![name], fallback) : fallback;
        return sdk.resizeImage(bytes, mimeType, { maxWidth: bounded('maxWidth', 2000),
          maxHeight: bounded('maxHeight', 2000), maxBytes: bounded('maxBytes', 512 * 1024) });
      };
      const prepared = await preparePiInputContext({ ...input, model, normalizeImage, signal: abortController.signal });
      abortController.signal.throwIfAborted();
      const sessionManager = await this.storage.open(sdk, input.sessionId,
        input.providerSessionId, runtimeConfig.id, input.workspacePath);
      if (!sdk.DefaultResourceLoader) throw new Error("pi_agent_install_invalid");
      const agentDir = this.options.agentDir ?? process.env.PI_CODING_AGENT_DIR
        ?? path.join(os.homedir(), ".pi", "agent");
      // 不自动加载或安装用户/项目扩展；只有 Gateway 审批挂钩进入执行链。
      const settingsManager = sdk.SettingsManager?.inMemory({});
      const resourceLoader = new sdk.DefaultResourceLoader({
        cwd: input.workspacePath, agentDir, settingsManager,
        noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
        extensionFactories: [(pi: { on: (name: string, handler: (event: any) => Promise<unknown>) => void }) => {
          pi.on("tool_call", async (event) => {
            if (abortController.signal.aborted || runtimeConfig.trustMode === "never") {
              return { block: true, reason: "工具执行未获授权" };
            }
            if (runtimeConfig.approvedTools && !runtimeConfig.approvedTools.includes(event.toolName)) {
              return { block: true, reason: "工具不在允许范围内" };
            }
            if (runtimeConfig.trustMode === "always") return undefined;
            let requestId: string | undefined;
            const approved = await this.permissions.request(abortController.signal, (id) => {
              requestId = id;
              this.emit({ type: "approval-requested", sessionId: input.sessionId, providerSessionId,
                backendRequestId: id, toolName: String(event.toolName).slice(0, 128), providerConfigId: runtimeConfig.id,
                // 保留完整摘要用于审计和兼容旧精确规则；新规则按绑定Provider及工具类型复用。
                approvalScope: createHash("sha256").update(JSON.stringify([runtimeConfig.id,
                  event.toolName, event.input ?? null])).digest("hex"),
                command: typeof event.input?.command === "string" ? event.input.command.slice(0, 8192) : undefined,
                reason: "请确认是否允许执行此工具", });
            });
            if (!approved || abortController.signal.aborted) {
              if (requestId) this.emit({ type: "approval-expired", sessionId: input.sessionId,
                providerSessionId, backendRequestId: requestId });
              return { block: true, reason: "工具执行被拒绝或授权已过期" };
            }
            return undefined;
          });
        }],
      });
      await resourceLoader.reload();
      abortController.signal.throwIfAborted();
      const writeDiffTool = createPiWriteDiffTool(sdk, input.workspacePath);
      const { session } = await createAgentSession({
        ...(writeDiffTool ? { customTools: [writeDiffTool] } : {}),
        cwd: input.workspacePath, agentDir, sessionManager, resourceLoader, settingsManager,
        modelRuntime, model,
        thinkingLevel,
        ...(runtimeConfig.approvedTools ? { tools: [...runtimeConfig.approvedTools] } : {}),
      });
      cleanup = () => session.dispose?.();
      if (!session.abort) throw new Error("pi_agent_install_invalid");
      const active = this.activeSessions.get(input.sessionId)!;
      active.abort = () => session.abort!();
      abortController.signal.throwIfAborted();
      await session.bindExtensions?.({ mode: "json" });
      abortController.signal.throwIfAborted();

      // 续聊和 SDK 初始化都可能调整档位；在发出模型请求前复核实际采用的值。
      if ((session.getAvailableThinkingLevels && !session.getAvailableThinkingLevels().includes(thinkingLevel))
        || (session.thinkingLevel !== undefined && session.thinkingLevel !== thinkingLevel)) {
        throw new Error("pi_agent_reasoning_effort_unsupported");
      }

      // 发射启动事件
      this.emit({
        type: "started",
        sessionId: input.sessionId,
        providerSessionId,
        activeTurnId,
      });
      this.emit({
        type: "status",
        sessionId: input.sessionId,
        providerSessionId,
        status: "running",
      });

      contentArchive = new PiAgentContentArchive(this.options.contentStore, input.sessionId, activeTurnId,
        output => this.emit({ type: 'output', sessionId: input.sessionId, providerSessionId, ...output }));
      adapter = new PiAgentEventAdapter(activeTurnId, (output, source) => contentArchive!.handle(output, source));
      inputQueue = new PiAgentInputQueue(update => this.emit({ type: "output",
        sessionId: input.sessionId, providerSessionId, eventType: "pi-agent/inputStatus", chunk: "",
        jsonPayload: { ...update, turnId: activeTurnId },
      }));
      active.queue = inputQueue;
      active.model = model; active.workspacePath = input.workspacePath; active.normalizeImage = normalizeImage;
      active.sendInput = async (text, mode, images) => {
        // SDK 接口在 idle 时也会入队，但不会自动启动；必须拒绝收尾窗口的输入。
        if (!session.isStreaming || abortController.signal.aborted) throw new Error("当前轮次已结束，请继续对话");
        const send = mode === "steer" ? session.steer : session.followUp;
        if (!send) throw new Error("当前 SDK 不支持插话");
        return send.call(session, text, images);
      };
      const diffArchive = new PiAgentDiffArchive(this.options.contentStore, input.sessionId, activeTurnId);
      unsubscribe = session.subscribe((event: any) => {
        if (event.type === "agent_settled") inputQueue?.close();
        if (event.type === "message_start" && event.message?.role === "user") {
          const content = event.message.content;
          const text = typeof content === "string" ? content
            : Array.isArray(content) ? content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("") : "";
          const images = Array.isArray(content) ? content.filter((b: any) => b.type === 'image') : [];
          inputQueue?.consume(text, piImageIdentity(images).fingerprint);
        }
        if (!abortController.signal.aborted) diffArchive.handle(event, saved => {
          if (!abortController.signal.aborted) adapter?.handle(saved);
        });
      });
      try { await session.prompt(prepared.prompt, { images: prepared.images }); }
      finally { await diffArchive.flush(); }
      inputQueue.close();
      adapter.close(abortController.signal.aborted);
      await contentArchive.flush();
      abortController.signal.throwIfAborted();
      if (adapter.aborted) throw new Error("pi_agent_aborted");
      if (adapter.failed) throw new Error("pi_agent_model_failed");
      unsubscribe(); unsubscribe = undefined;
      cleanup(); cleanup = undefined;
      const canResume = await this.canResume(input.sessionId, providerSessionId, runtimeConfig.id, input.workspacePath);
      this.activeSessions.delete(input.sessionId);
      this.emit({ type: "finished", sessionId: input.sessionId, providerSessionId,
        activeTurnId, canResume, exitStatus: "completed" });
    } catch (error) {
      inputQueue?.close();
      adapter?.close(abortController.signal.aborted);
      await contentArchive?.flush();
      unsubscribe?.(); unsubscribe = undefined;
      cleanup?.(); cleanup = undefined;
      const canResume = await this.canResume(input.sessionId, providerSessionId, runtimeConfig.id, input.workspacePath);
      this.activeSessions.delete(input.sessionId);
      if (abortController.signal.aborted || (error instanceof Error && error.message === "pi_agent_aborted")) {
        this.emit({
          type: "finished",
          sessionId: input.sessionId,
          providerSessionId,
          activeTurnId,
          canResume, exitStatus: "cancelled",
        });
      } else {
        this.emit({
          type: "finished",
          sessionId: input.sessionId,
          providerSessionId,
          activeTurnId,
          canResume, exitStatus: "error",
          errorMessage: toPiAgentUserErrorMessage(error),
        });
      }
    } finally {
      // 取消所有仍等待的审批；不会误删 finished 回调中新启动的下一轮。
      abortController.abort();
      unsubscribe?.();
      cleanup?.();
      if (this.activeSessions.get(input.sessionId)?.abortController === abortController) {
        this.activeSessions.delete(input.sessionId);
      }
    }
  }

  private async loadSdk(): Promise<
    PiAgentSdkModule
  > {
    if (this.options.sdkLoader) {
      return this.options.sdkLoader();
    }
    return this.sdkInstaller.load();
  }
}

function clonePiAgentRuntimeConfig(
  config: PiAgentProviderConfig | undefined,
): PiAgentProviderConfig | undefined {
  if (!config) {
    return undefined;
  }
  // 模型定义含嵌套兼容项；在途轮次必须与后续表单修改完全隔离。
  return structuredClone(config);
}
