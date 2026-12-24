import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { spawn, type ChildProcess } from "node:child_process";
import type { GatewayConfig } from "./config.js";
import type { DeepSeekHarnessAgentPresetCatalog } from "./deepseek-harness-agent-preset.js";
import type { DeepSeekHarnessAuth } from "./deepseek-harness-auth.js";
import type { DeepSeekHarnessPromptPart } from "./deepseek-harness-prompt.js";
import {
  DeepSeekHarnessRemoteRuntimeClient,
  type DeepSeekHarnessRemoteRuntimeClientOptions,
} from "./deepseek-harness-remote-runtime-client.js";
import type { DeepSeekHarnessProviderConfig } from "./provider-config.js";
import type { SessionPermissionMode } from "./session.js";
import type { RuntimeModelOption } from "./runtime-models.js";

// ---------------------------------------------------------------------------
// DeepSeek Harness Runtime Event Types
// ---------------------------------------------------------------------------

export type DeepSeekHarnessRuntimeEvent =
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
      command?: string;
      reason?: string;
    }
  | {
      type: "finished";
      sessionId: string;
      providerSessionId: string;
      activeTurnId: string;
      exitStatus: "completed" | "error" | "cancelled";
      resultText?: string;
      errorMessage?: string;
    };

// ---------------------------------------------------------------------------
// Turn input
// ---------------------------------------------------------------------------

export interface DeepSeekHarnessTurnInput {
  sessionId: string;
  workspacePath: string;
  prompt: string;
  model?: string;
  reasoningEffort?: string;
  providerSessionId?: string;
  agentPreset?: string;
  permissionMode?: SessionPermissionMode;
  skillName?: string;
  content?: DeepSeekHarnessPromptPart[];
  /** 会话绑定的不可变配置快照；未提供时仅用于兼容旧调用。 */
  providerConfig?: DeepSeekHarnessProviderConfig;
}

export interface DeepSeekHarnessTurnStarted {
  providerSessionId: string;
  activeTurnId: string;
  agentPreset?: string;
}

// ---------------------------------------------------------------------------
// Config test result
// ---------------------------------------------------------------------------

export interface DeepSeekHarnessConfigTestResult {
  ok: boolean;
  command: string;
  models?: string[];
  version?: string;
  message?: string;
}

export interface DeepSeekHarnessRuntimeClientOptions {
  spawnCommand?: typeof spawn;
  configTestTimeoutMs?: number;
  remoteClient?: DeepSeekHarnessRemoteRuntimeClient;
  remoteOptions?: DeepSeekHarnessRemoteRuntimeClientOptions;
}

// ---------------------------------------------------------------------------
// DeepSeekHarnessRuntimeClient
//
// DeepSeek Harness 是子进程 + 事件流模式。
// 启动 `dsh` CLI，通过 stdin 发送 prompt，stdout 接收 JSON 事件流。
// ---------------------------------------------------------------------------

const DSH_CONFIG_TEST_TIMEOUT_MS = 5000;
const DSH_STARTUP_TIMEOUT_MS = 15000;

type DeepSeekHarnessRuntimeEventListener = (
  event: DeepSeekHarnessRuntimeEvent,
) => void;

export class DeepSeekHarnessRuntimeClient {
  private readonly eventEmitter = new EventEmitter();
  private readonly remoteClient: DeepSeekHarnessRemoteRuntimeClient;
  private readonly remoteSessionIds = new Set<string>();
  private readonly activeSessions = new Map<
    string,
    { process: ChildProcess; providerSessionId: string }
  >();
  private readonly pendingPermissions = new Map<
    string,
    { resolve: (decision: "approved" | "rejected") => void }
  >();

  constructor(
    private readonly _config: GatewayConfig,
    private readonly runtimeConfigProvider?: () =>
      | DeepSeekHarnessProviderConfig
      | undefined,
    private readonly options: DeepSeekHarnessRuntimeClientOptions = {},
  ) {
    this.remoteClient = options.remoteClient
      ?? new DeepSeekHarnessRemoteRuntimeClient(_config, options.remoteOptions);
    this.remoteClient.onEvent((event) => {
      if (event.type === "started") {
        this.remoteSessionIds.add(event.sessionId);
      } else if (event.type === "finished") {
        this.remoteSessionIds.delete(event.sessionId);
      }
      this.emit(event);
    });
  }

  onEvent(listener: DeepSeekHarnessRuntimeEventListener): () => void {
    this.eventEmitter.on("runtime-event", listener);
    return () => {
      this.eventEmitter.off("runtime-event", listener);
    };
  }

  getAuth(): DeepSeekHarnessAuth {
    return this.remoteClient.getAuth();
  }

  invalidateModelCatalogCache(providerConfig: DeepSeekHarnessProviderConfig): void {
    this.remoteClient.invalidateModelCatalogCache?.(providerConfig);
  }

  private emit(event: DeepSeekHarnessRuntimeEvent): void {
    this.eventEmitter.emit("runtime-event", event);
  }

  private getRuntimeConfig():
    | DeepSeekHarnessProviderConfig
    | undefined {
    return this.runtimeConfigProvider?.();
  }

  async discoverModels(
    provider: DeepSeekHarnessProviderConfig,
    signal: AbortSignal,
  ): Promise<RuntimeModelOption[]> {
    if (!provider.baseUrl?.trim()) throw new Error("harness_model_discovery_remote_only");
    signal.throwIfAborted();
    const models = await this.remoteClient.discoverModels(provider, signal);
    signal.throwIfAborted();
    return models;
  }

  async startTurn(
    input: DeepSeekHarnessTurnInput,
  ): Promise<DeepSeekHarnessTurnStarted> {
    const runtimeConfig = cloneDeepSeekHarnessRuntimeConfig(
      input.providerConfig ?? this.getRuntimeConfig(),
    );
    if (!runtimeConfig?.enabled) {
      throw new Error(
        "DeepSeek Harness provider 未启用，请在 Console 的 Provider 配置中启用。",
      );
    }
    if (input.reasoningEffort && !runtimeConfig.baseUrl?.trim()) {
      throw new Error("本地 DeepSeek Harness 不支持会话推理档位");
    }

    if (runtimeConfig.baseUrl?.trim()) {
      this.remoteSessionIds.add(input.sessionId);
      try {
        return await this.remoteClient.startTurn({
          ...input,
          providerConfig: runtimeConfig,
        });
      } catch (error) {
        this.remoteSessionIds.delete(input.sessionId);
        throw error;
      }
    }

    const activeTurnId = randomUUID();
    const providerSessionId = input.providerSessionId || randomUUID();
    const command = runtimeConfig.command || "dsh";

    // 启动 DSH 子进程
    const spawnCommand = this.options.spawnCommand ?? spawn;
    const dshProcess = spawnCommand(
      command,
      [
        "--mode",
        "json",
        ...(input.model ? ["--model", input.model] : []),
        ...(runtimeConfig.defaultModel && !input.model
          ? ["--model", runtimeConfig.defaultModel]
          : []),
      ],
      {
        cwd: input.workspacePath,
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...process.env,
          ...(runtimeConfig.homePath
            ? { DSH_HOME: runtimeConfig.homePath }
            : {}),
        },
      },
    );

    this.activeSessions.set(input.sessionId, {
      process: dshProcess,
      providerSessionId,
    });

    // 异步消费事件流
    void this.consumeProcess(
      input,
      activeTurnId,
      providerSessionId,
      dshProcess,
    );

    return { providerSessionId, activeTurnId };
  }

  async interruptSession(sessionId: string): Promise<void> {
    if (this.remoteSessionIds.has(sessionId)) {
      await this.remoteClient.interruptSession(sessionId);
      return;
    }
    const active = this.activeSessions.get(sessionId);
    if (!active) {
      throw new Error("当前 DeepSeek Harness 会话没有活动任务");
    }
    active.process.kill("SIGINT");
  }

  resolvePermission(
    backendRequestId: string | number,
    decision: "approved" | "rejected",
  ): boolean | Promise<boolean> {
    const pending = this.pendingPermissions.get(String(backendRequestId));
    if (pending) {
      this.pendingPermissions.delete(String(backendRequestId));
      pending.resolve(decision);
      return true;
    }
    if (!this.remoteClient.hasPendingPermission(backendRequestId)) {
      return false;
    }
    return this.remoteClient.resolvePermission(backendRequestId, decision);
  }

  /**
   * 测试 DSH CLI 是否可用。
   */
  async testConfig(
    commandOrConfig: string | DeepSeekHarnessProviderConfig = "dsh",
  ): Promise<DeepSeekHarnessConfigTestResult> {
    if (typeof commandOrConfig !== "string") {
      const runtimeConfig = cloneDeepSeekHarnessRuntimeConfig(commandOrConfig);
      if (runtimeConfig?.baseUrl?.trim()) {
        const result = await this.remoteClient.testConfig(runtimeConfig);
        return {
          command: runtimeConfig.command || "remote-harness",
          ...result,
        };
      }
      return this.testLocalConfig(runtimeConfig?.command || "dsh");
    }
    return this.testLocalConfig(commandOrConfig);
  }

  async refreshModels(
    providerConfig: DeepSeekHarnessProviderConfig,
  ): Promise<string[]> {
    if (!providerConfig.baseUrl?.trim()) {
      return [];
    }
    return this.remoteClient.refreshModels(
      cloneDeepSeekHarnessRuntimeConfig(providerConfig)!,
    );
  }

  async listAgentPresets(
    providerConfig: DeepSeekHarnessProviderConfig,
    forceRefresh = false,
  ): Promise<DeepSeekHarnessAgentPresetCatalog> {
    const runtimeConfig = cloneDeepSeekHarnessRuntimeConfig(providerConfig);
    if (!runtimeConfig?.baseUrl?.trim()) {
      throw new Error("agent_presets_remote_provider_required");
    }
    return this.remoteClient.listAgentPresets(runtimeConfig, forceRefresh);
  }

  async listSkills(
    providerConfig: DeepSeekHarnessProviderConfig,
    sessionId: string,
  ): Promise<unknown> {
    const runtimeConfig = cloneDeepSeekHarnessRuntimeConfig(providerConfig);
    if (!runtimeConfig?.baseUrl?.trim()) {
      throw new Error("skills_remote_provider_required");
    }
    return this.remoteClient.listSkills(runtimeConfig, sessionId);
  }

  private async testLocalConfig(
    command: string,
  ): Promise<DeepSeekHarnessConfigTestResult> {
    return new Promise((resolve) => {
      const spawnCommand = this.options.spawnCommand ?? spawn;
      const child = spawnCommand(command, ["--version"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      let settled = false;
      let output = "";
      let errorOutput = "";
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        resolve({
          ok: false,
          command,
          message: "dsh_test_timeout",
        });
      }, this.options.configTestTimeoutMs ?? DSH_CONFIG_TEST_TIMEOUT_MS);

      child.stdout?.on("data", (chunk: Buffer) => {
        output += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        errorOutput += chunk.toString("utf8");
      });
      child.on("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          ok: false,
          command,
          message: error.message,
        });
      });
      child.on("exit", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          ok: code === 0,
          command,
          version: output.trim() || undefined,
          message:
            code === 0
              ? undefined
              : errorOutput.trim() ||
                `${command} --version exitCode=${code ?? -1}`,
        });
      });
    });
  }

  // -----------------------------------------------------------------------
  // Internal — subprocess lifecycle
  // -----------------------------------------------------------------------

  private async consumeProcess(
    input: DeepSeekHarnessTurnInput,
    activeTurnId: string,
    providerSessionId: string,
    dshProcess: ChildProcess,
  ): Promise<void> {
    const sessionId = input.sessionId;

    // 发射启动事件
    this.emit({
      type: "started",
      sessionId,
      providerSessionId,
      activeTurnId,
    });
    this.emit({
      type: "status",
      sessionId,
      providerSessionId,
      status: "running",
    });

    // 通过 stdin 发送 prompt
    if (dshProcess.stdin) {
      dshProcess.stdin.write(`${input.prompt}\n`);
      dshProcess.stdin.end();
    }

    // 读取 stdout JSON 事件流
    let buffer = "";
    dshProcess.stdout?.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        this.handleOutputLine(sessionId, providerSessionId, trimmed);
      }
    });

    // stderr 作为文本输出
    dshProcess.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (text.trim()) {
        this.emit({
          type: "output",
          sessionId,
          providerSessionId,
          chunk: text,
          eventType: "item/commandExecution/outputDelta",
        });
      }
    });

    // 等待进程退出
    await new Promise<void>((resolve) => {
      dshProcess.on("error", (error) => {
        this.emit({
          type: "finished",
          sessionId,
          providerSessionId,
          activeTurnId,
          exitStatus: "error",
          errorMessage: error.message,
        });
        this.activeSessions.delete(sessionId);
        resolve();
      });

      dshProcess.on("exit", (code, signal) => {
        const exitStatus =
          signal === "SIGINT" || signal === "SIGTERM"
            ? "cancelled"
            : code === 0
              ? "completed"
              : "error";
        this.emit({
          type: "finished",
          sessionId,
          providerSessionId,
          activeTurnId,
          exitStatus,
          errorMessage:
            exitStatus === "error"
              ? `dsh exited with code ${code ?? -1}`
              : undefined,
        });
        this.activeSessions.delete(sessionId);
        resolve();
      });
    });
  }

  private handleOutputLine(
    sessionId: string,
    providerSessionId: string,
    line: string,
  ): void {
    // 尝试解析为 JSON 事件
    try {
      const event = JSON.parse(line);
      if (event && typeof event === "object" && typeof event.type === "string") {
        this.handleJsonEvent(sessionId, providerSessionId, event);
        return;
      }
    } catch {
      // 不是 JSON，作为纯文本输出
    }

    // 纯文本行
    this.emit({
      type: "output",
      sessionId,
      providerSessionId,
      chunk: `${line}\n`,
      eventType: "item/agentMessage/delta",
    });
  }

  private handleJsonEvent(
    sessionId: string,
    providerSessionId: string,
    event: Record<string, unknown>,
  ): void {
    const eventType = event.type as string;

    switch (eventType) {
      case "message":
      case "text":
      case "assistant_message": {
        const text =
          typeof event.text === "string"
            ? event.text
            : typeof event.content === "string"
              ? event.content
              : typeof event.delta === "string"
                ? event.delta
                : "";
        if (text) {
          this.emit({
            type: "output",
            sessionId,
            providerSessionId,
            chunk: text,
            eventType: "item/agentMessage/delta",
          });
        }
        break;
      }

      case "tool_call":
      case "tool_start": {
        const toolName =
          typeof event.name === "string" ? event.name : "tool";
        this.emit({
          type: "output",
          sessionId,
          providerSessionId,
          chunk: `[tool: ${toolName}]`,
          eventType: "item/started",
          jsonPayload: { toolName },
        });
        break;
      }

      case "tool_output":
      case "tool_result": {
        const output =
          typeof event.output === "string"
            ? event.output
            : typeof event.result === "string"
              ? event.result
              : "";
        if (output) {
          this.emit({
            type: "output",
            sessionId,
            providerSessionId,
            chunk: output,
            eventType: "item/commandExecution/outputDelta",
          });
        }
        break;
      }

      case "error": {
        const message =
          typeof event.message === "string"
            ? event.message
            : "unknown error";
        this.emit({
          type: "output",
          sessionId,
          providerSessionId,
          chunk: `Error: ${message}`,
          eventType: "item/completed",
          jsonPayload: { error: message },
        });
        break;
      }

      default: {
        // 未知事件类型，输出原始 JSON
        this.emit({
          type: "output",
          sessionId,
          providerSessionId,
          chunk: JSON.stringify(event),
          eventType: "item/agentMessage/delta",
          jsonPayload: event,
        });
        break;
      }
    }
  }
}

function cloneDeepSeekHarnessRuntimeConfig(
  config: DeepSeekHarnessProviderConfig | undefined,
): DeepSeekHarnessProviderConfig | undefined {
  if (!config) {
    return undefined;
  }
  return {
    ...config,
    models: [...config.models],
    plugins: config.plugins ? [...config.plugins] : undefined,
  };
}
