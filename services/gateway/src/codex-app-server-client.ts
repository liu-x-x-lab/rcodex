import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { MCP_OAUTH_TIMEOUT_SECS } from "./mcp-oauth-policy.js";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";
import type { GatewayConfig } from "./config.js";
import { spawnPlatformCommand } from "./platform-command.js";
import { buildCodexCommandInvocation } from "./codex-command.js";
import { normalizeCodexTurnTimestamp } from "./codex-turn-lifecycle.js";
import type {
  SessionAttachment,
  SessionPermissionMode,
  SessionServiceTier,
} from "./session.js";

interface JsonRpcSuccess {
  jsonrpc?: string;
  id: string | number;
  result?: unknown;
}

interface JsonRpcFailure {
  jsonrpc?: string;
  id: string | number;
  error?: {
    code?: number;
    message?: string;
    data?: unknown;
  };
}

export interface JsonRpcNotification {
  jsonrpc?: string;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id: string | number;
  method: string;
  params?: Record<string, unknown>;
}

export interface AppServerThread {
  id: string;
  sessionId?: string;
  preview?: string;
  cwd?: string;
  status?: unknown;
  createdAt?: number;
  updatedAt?: number;
  path?: string | null;
  name?: string | null;
}

export interface CodexActiveTurn {
  id: string;
  startedAt?: string;
}

export interface CodexActivePermissionProfile {
  id?: string | null;
  extends?: string | null;
}

interface ThreadListResponse {
  data?: AppServerThread[];
  nextCursor?: string | null;
}

export interface ThreadStartResponse {
  thread?: AppServerThread;
  activePermissionProfile?: CodexActivePermissionProfile | null;
  model?: string;
  modelProvider?: string;
  reasoningEffort?: string | null;
  serviceTier?: SessionServiceTier;
}

export interface ThreadResumeResponse {
  thread?: AppServerThread;
  activePermissionProfile?: CodexActivePermissionProfile | null;
  model?: string;
  modelProvider?: string;
  reasoningEffort?: string | null;
  serviceTier?: SessionServiceTier;
}

export interface ThreadForkResponse {
  thread?: AppServerThread;
  activePermissionProfile?: CodexActivePermissionProfile | null;
  model?: string;
  modelProvider?: string;
  reasoningEffort?: string | null;
  serviceTier?: SessionServiceTier;
}

interface TurnStartResponse {
  turn?: {
    id?: string;
  };
}

interface TurnSteerResponse {
  turnId?: string;
}

type CodexUserInput =
  | {
      type: "skill";
      name: string;
      path: string;
    }
  | {
      type: "text";
      text: string;
      text_elements: unknown[];
    }
  | {
      type: "localImage";
      path: string;
    };

export interface CodexTurnInput {
  clientUserMessageId?: string;
  threadId: string;
  prompt: string;
  gatewayMemoryReference?: string;
  attachments?: SessionAttachment[];
  cwd?: string;
  approvalPolicy?: CodexApprovalPolicy;
  approvalsReviewer?: CodexApprovalsReviewer;
  sandboxPolicy?: CodexSandboxPolicy;
  model?: string;
  reasoningEffort?: string;
  serviceTier?: SessionServiceTier | null;
  skill?: CodexSkillReference;
  permissions?: string;
  environments?: [];
  runtimeWorkspaceRoots?: string[];
}

export interface CodexSkillReference {
  name: string;
  path: string;
}

export interface CodexSkillToolDependency {
  type: string;
  value: string;
  command?: string | null;
  description?: string | null;
  transport?: string | null;
  url?: string | null;
}

export interface CodexSkillMetadata {
  name: string;
  description: string;
  enabled: boolean;
  path: string;
  scope: "user" | "repo" | "system" | "admin";
  shortDescription?: string | null;
  interface?: {
    displayName?: string | null;
    shortDescription?: string | null;
    defaultPrompt?: string | null;
    brandColor?: string | null;
    iconSmall?: string | null;
    iconLarge?: string | null;
  } | null;
  dependencies?: {
    tools: CodexSkillToolDependency[];
  } | null;
}

export interface CodexSkillsListEntry {
  cwd: string;
  skills: CodexSkillMetadata[];
  errors: Array<{ message: string; path: string }>;
}

export interface CodexSkillsListResponse {
  data: CodexSkillsListEntry[];
}

export interface CodexPluginLocator {
  pluginName: string;
  marketplacePath?: string | null;
  remoteMarketplaceName?: string | null;
}

export interface CodexPluginSummary {
  id: string;
  name: string;
  enabled: boolean;
  installed: boolean;
  installPolicy: string;
  authPolicy: string;
  availability?: string;
  version?: string | null;
  localVersion?: string | null;
  keywords?: string[];
  source?: Record<string, unknown>;
  interface?: Record<string, unknown> | null;
}

export interface CodexPluginMarketplace {
  name: string;
  path?: string | null;
  interface?: { displayName?: string | null } | null;
  plugins: CodexPluginSummary[];
}

export interface CodexPluginListResponse {
  marketplaces: CodexPluginMarketplace[];
  featuredPluginIds?: string[];
  marketplaceLoadErrors?: Array<{
    marketplacePath: string;
    message: string;
  }>;
}

export interface CodexHookMetadata {
  key: string;
  eventName: string;
  handlerType: string;
  enabled: boolean;
  isManaged: boolean;
  source: string;
  trustStatus: string;
  timeoutSec: number;
  displayOrder: number;
  pluginId?: string | null;
  matcher?: string | null;
  statusMessage?: string | null;
}

export interface CodexHooksListResponse {
  data: Array<{
    cwd: string;
    hooks: CodexHookMetadata[];
    errors: Array<{ message: string; path?: string }>;
    warnings: string[];
  }>;
}

export interface CodexPluginDetailResponse {
  plugin?: Record<string, unknown> | null;
}

export interface CodexPluginAuthApp {
  id: string;
  name: string;
  category?: string | null;
  description?: string | null;
  installUrl?: string | null;
}

export interface CodexPluginInstallResult {
  authPolicy: "ON_INSTALL" | "ON_USE";
  appsNeedingAuth: CodexPluginAuthApp[];
}

export interface CodexAppInfo {
  id: string;
  name: string;
  description?: string | null;
  installUrl?: string | null;
  isAccessible: boolean;
  isEnabled: boolean;
  logoUrl?: string | null;
  logoUrlDark?: string | null;
  pluginDisplayNames?: string[];
}

interface CodexAppsListResponse {
  data: CodexAppInfo[];
  nextCursor?: string | null;
}

export interface CodexInstalledAppInfo {
  id: string;
  runtimeName?: string | null;
  enabled: boolean;
  callable: boolean;
}

export interface CodexAccountReadResponse {
  account?: {
    type?: string;
    email?: string | null;
    planType?: string | null;
  } | null;
  requiresOpenaiAuth?: boolean;
}

export interface CodexAccountRateLimitsResponse {
  rateLimits?: Record<string, unknown>;
  rateLimitsByLimitId?: Record<string, Record<string, unknown>> | null;
  rateLimitResetCredits?: Record<string, unknown> | null;
}

export interface CodexAccountUsageResponse {
  summary?: Record<string, unknown>;
  dailyUsageBuckets?: Array<Record<string, unknown>> | null;
}

export interface CodexMcpServerStatus {
  name: string;
  authStatus: string;
  serverInfo?: Record<string, unknown> | null;
  tools: Record<string, unknown>;
  resources: unknown[];
  resourceTemplates: unknown[];
}

interface CodexMcpServerStatusListResponse {
  data: CodexMcpServerStatus[];
  nextCursor?: string | null;
}

export interface CodexThreadOptions {
  /** 仅 thread/fork 使用，包含这一已结束轮次。 */
  lastTurnId?: string;
  /** Gateway 内部路由字段，不发送给 Codex 协议。 */
  providerConfigId?: string;
  /** Gateway 内部官方 Codex 多账号槽位路由字段，不发送给 Codex 协议。 */
  codexAccountId?: string;
  cwd?: string;
  approvalPolicy?: CodexApprovalPolicy;
  approvalsReviewer?: CodexApprovalsReviewer;
  sandbox?: CodexSandboxMode;
  model?: string;
  modelProvider?: string;
  serviceTier?: SessionServiceTier | null;
  permissions?: string;
  environments?: [];
  runtimeWorkspaceRoots?: string[];
  baseInstructions?: string;
  developerInstructions?: string;
  config?: Record<string, unknown>;
}

export interface CodexThreadSettingsInput {
  model?: string | null;
  reasoningEffort?: string | null;
  serviceTier?: SessionServiceTier | null;
}

export type CodexApprovalPolicy = "untrusted" | "on-request" | "never";
export type CodexApprovalsReviewer = "user" | "auto_review";
export type CodexSandboxMode =
  | "read-only"
  | "workspace-write"
  | "danger-full-access";
export type CodexSandboxPolicy =
  | { type: "dangerFullAccess" }
  | {
      type: "workspaceWrite";
      writableRoots: string[];
      networkAccess: boolean;
      excludeTmpdirEnvVar: boolean;
      excludeSlashTmp: boolean;
    };

export interface CodexPermissionSettings {
  approvalPolicy: CodexApprovalPolicy;
  approvalsReviewer: CodexApprovalsReviewer;
  sandbox: CodexSandboxMode;
  sandboxPolicy: CodexSandboxPolicy;
}

export function codexPermissionSettingsForMode(
  mode: SessionPermissionMode,
  workspacePath: string,
): CodexPermissionSettings {
  if (mode === "full") {
    return {
      approvalPolicy: "never",
      approvalsReviewer: "user",
      sandbox: "danger-full-access",
      sandboxPolicy: { type: "dangerFullAccess" },
    };
  }

  return {
    approvalPolicy: "on-request",
    approvalsReviewer: mode === "auto" ? "auto_review" : "user",
    sandbox: "workspace-write",
    sandboxPolicy: {
      type: "workspaceWrite",
      writableRoots: [workspacePath],
      networkAccess: false,
      excludeTmpdirEnvVar: false,
      excludeSlashTmp: false,
    },
  };
}

export type CodexThreadMemoryMode = "enabled" | "disabled";

export interface CodexConfigReadResponse {
  config?: Record<string, unknown>;
  origins?: Record<string, unknown>;
}

export interface CodexConfigEdit {
  keyPath: string;
  value: unknown;
}

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  socket: WebSocket;
  method: string;
  startedAt: number;
};

export interface CodexRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export function boundCodexRequestTimeoutMs(timeoutMs: number): number {
  return Number.isFinite(timeoutMs)
    ? Math.max(1, Math.min(300_000, timeoutMs)) : 60_000;
}

export class CodexAppServerTransientError extends Error {
  constructor(
    readonly kind: "timeout" | "disconnected" | "cancelled" | "overloaded",
    message: string,
    readonly requestSent = false,
  ) {
    super(message);
    this.name = "CodexAppServerTransientError";
  }
}

export function toCodexServiceTier(
  value: SessionServiceTier | null | undefined,
): "priority" | null | undefined {
  if (value === null) {
    return null;
  }
  return value === "fast" ? "priority" : undefined;
}

export function fromCodexServiceTier(
  value: unknown,
): SessionServiceTier | undefined {
  return value === "priority" || value === "fast" ? "fast" : undefined;
}

function normalizeThreadResponse<T extends {
  serviceTier?: unknown;
}>(response: T): Omit<T, "serviceTier"> & {
  serviceTier?: SessionServiceTier;
} {
  const { serviceTier: rawServiceTier, ...rest } = response;
  const serviceTier = fromCodexServiceTier(rawServiceTier);
  return {
    ...rest,
    ...(serviceTier ? { serviceTier } : {}),
  };
}

export class CodexAppServerRequestError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = "CodexAppServerRequestError";
  }
}


function createWsUrl(config: GatewayConfig): string {
  return `ws://127.0.0.1:${config.codexAppServerPort}`;
}

async function waitForServerReady(config: GatewayConfig): Promise<void> {
  const readyUrl = `http://127.0.0.1:${config.codexAppServerPort}/readyz`;
  const timeoutMs = Math.max(1_000, config.codexAppServerStartupTimeoutMs);
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(readyUrl, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) {
        return;
      }
    } catch {
      // 启动早期还未监听是正常现象，这里继续轮询即可。
    }

    await delay(250);
  }

  throw new Error(`Codex app-server 启动超时（等待 ${timeoutMs}ms）`);
}

async function isServerReady(config: GatewayConfig): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${config.codexAppServerPort}/readyz`, {
      signal: AbortSignal.timeout(2_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function buildCodexInput(
  prompt: string,
  attachments: SessionAttachment[] = [],
  skill?: CodexSkillReference,
  gatewayMemoryReference?: string,
): CodexUserInput[] {
  const input: CodexUserInput[] = [];
  if (skill) {
    input.push({
      type: "skill",
      name: skill.name,
      path: skill.path,
    });
  }

  if (gatewayMemoryReference) {
    input.push({ type: "text", text: gatewayMemoryReference, text_elements: [] });
  }
  input.push(
    {
      type: "text",
      text: prompt,
      text_elements: [],
    },
  );

  for (const attachment of attachments) {
    if (attachment.kind !== "image") {
      continue;
    }

    // Codex app-server 能直接读取本机图片路径；普通文件仍通过 prompt 中的相对路径让 agent 自行读取。
    input.push({
      type: "localImage",
      path: attachment.absolutePath,
    });
  }

  return input;
}

export interface CodexAppServerStopOptions {
  /** 退出超时后是否升级为 SIGKILL 强杀进程组/进程（默认 false，保留自有进程跟踪供配置热切换核对）。 */
  forceKillOnTimeout?: boolean;
  /** 发送 SIGKILL 后等待 exit 确认的宽限毫秒数（默认 1000ms）。 */
  forceKillGraceMs?: number;
}

function signalProcessTree(
  child: ChildProcess,
  detached: boolean,
  signal: NodeJS.Signals,
): boolean {
  const pid = child.pid;
  if (
    detached
    && typeof pid === "number"
    && pid > 1
    && pid !== process.pid
    && process.platform !== "win32"
  ) {
    try {
      process.kill(-pid, signal);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") {
        return child.kill(signal);
      }
      return false;
    }
  }
  return child.kill(signal);
}

export class CodexAppServerClient {
  private readonly eventEmitter = new EventEmitter();
  private readonly pendingRequests = new Map<string, PendingRequest>();
  private process?: ChildProcess;
  private processDetached = false;
  private processStartedAt?: number;
  private socket?: WebSocket;
  private initializedSocket?: WebSocket;
  private startTask?: Promise<void>;
  private stopTask?: Promise<void>;
  private stoppingProcess = false;
  private extraEnv: Record<string, string>;
  private requestCounter = 1;
  private readonly appServerStdout: string[] = [];
  private readonly appServerStderr: string[] = [];

  constructor(
    private readonly config: GatewayConfig,
    initialExtraEnv: Record<string, string> = {},
    private readonly processOptions: { isolated?: boolean; environment?: NodeJS.ProcessEnv; stopTimeoutMs?: number } = {},
  ) {
    this.extraEnv = { ...initialExtraEnv };
  }

  onNotification(listener: (message: JsonRpcNotification) => void): () => void {
    this.eventEmitter.on("notification", listener);
    return () => {
      this.eventEmitter.off("notification", listener);
    };
  }

  onConnectionReady(listener: (providerConfigId?: string) => void): () => void {
    this.eventEmitter.on("connection-ready", listener);
    return () => { this.eventEmitter.off("connection-ready", listener); };
  }

  onServerRequest(listener: (message: JsonRpcRequest) => void): () => void {
    this.eventEmitter.on("server-request", listener);
    return () => {
      this.eventEmitter.off("server-request", listener);
    };
  }

  async start(): Promise<void> {
    if (this.stopTask) await this.stopTask;
    if (this.startTask) {
      return await this.startTask;
    }
    if (
      this.socket?.readyState === WebSocket.OPEN
      && this.initializedSocket === this.socket
    ) {
      return;
    }

    // 初始化是连接级操作，并发业务请求必须等待同一个连接完成握手。
    let attemptedSocket: WebSocket | undefined;
    const task = (async () => {
      await this.ensureServerProcess();
      await this.connectSocket();
      const socket = this.socket;
      attemptedSocket = socket;
      await this.initialize();
      if (socket?.readyState !== WebSocket.OPEN || this.socket !== socket) {
        throw new CodexAppServerTransientError("disconnected", "Codex 初始化连接已关闭");
      }
      this.initializedSocket = socket;
      this.eventEmitter.emit("connection-ready");
    })();
    this.startTask = task;
    try {
      await task;
    } catch (error) {
      if (attemptedSocket && this.initializedSocket !== attemptedSocket) {
        if (this.socket === attemptedSocket) this.socket = undefined;
        attemptedSocket.terminate();
      }
      throw error;
    } finally {
      if (this.startTask === task) this.startTask = undefined;
    }
  }

  async restart(extraEnv: Record<string, string> = {}): Promise<void> {
    this.extraEnv = { ...extraEnv };
    await this.stop();
    await this.start();
  }

  async stop(options?: CodexAppServerStopOptions): Promise<void> {
    if (this.stopTask) {
      if (!options?.forceKillOnTimeout) return this.stopTask;
      await this.stopTask.catch(() => undefined);
      if (!this.process || this.process.exitCode !== null || this.process.signalCode !== null) {
        return;
      }
    }
    const task = this.stopOwnedProcess(options);
    this.stopTask = task;
    try { await task; } finally { if (this.stopTask === task) this.stopTask = undefined; }
  }

  private async stopOwnedProcess(options?: CodexAppServerStopOptions): Promise<void> {
    await this.startTask?.catch(() => undefined);
    this.socket?.close();
    this.socket = undefined;
    this.initializedSocket = undefined;

    for (const pending of this.pendingRequests.values()) {
      pending.reject(new CodexAppServerTransientError("disconnected", "Codex app-server 正在重启"));
    }
    this.pendingRequests.clear();

    const processToStop = this.process;
    const detached = this.processDetached;
    const waitForExit = (timeoutMs: number, sendSignal: () => boolean) =>
      new Promise<void>((resolve, reject) => {
        const finish = (error?: Error) => {
          clearTimeout(timer);
          processToStop!.removeListener("exit", exited);
          if (error) reject(error); else resolve();
        };
        const exited = () => finish();
        const timer = setTimeout(() => finish(new Error("codex_provider_process_stop_timeout")), timeoutMs);
        processToStop!.once("exit", exited);
        if (!sendSignal()) finish(new Error("codex_provider_process_stop_failed"));
      });
    if (processToStop && processToStop.exitCode === null && processToStop.signalCode === null) {
      this.stoppingProcess = true;
      try {
        await waitForExit(
          this.processOptions.stopTimeoutMs ?? 2_000,
          () => (processToStop.killed ? true : signalProcessTree(processToStop, detached, "SIGTERM")),
        );
      } catch (error) {
        const shouldForceKill = Boolean(
          options?.forceKillOnTimeout
          && error instanceof Error
          && error.message === "codex_provider_process_stop_timeout"
          && processToStop.exitCode === null
          && processToStop.signalCode === null,
        );
        if (!shouldForceKill) {
          throw error;
        }
        console.warn(
          `[codex-app-server] 子进程正常退出超时，升级发送 SIGKILL（pid=${processToStop.pid ?? "unknown"}）`,
        );
        await waitForExit(
          options?.forceKillGraceMs ?? 1_000,
          () => signalProcessTree(processToStop, detached, "SIGKILL"),
        );
      }
    }
    if (this.process === processToStop) {
      this.process = undefined;
      this.processDetached = false;
    }
    this.stoppingProcess = false;
  }

  async request<TResponse>(
    method: string,
    params: Record<string, unknown>,
    options: CodexRequestOptions = {},
  ): Promise<TResponse> {
    const startedAt = Date.now();
    const timeoutMs = boundCodexRequestTimeoutMs(
      options.timeoutMs ?? this.config.codexAppServerRequestTimeoutMs ?? 60_000,
    );
    const cancelled = () => new CodexAppServerTransientError(
      "cancelled", `Codex 请求已取消：${method}`,
    );
    if (options.signal?.aborted) throw cancelled();
    if (method !== "initialize") {
      try {
        const startup = this.start();
        // 总预算包含等待共享初始化；请求超时后不能在连接就绪时迟到发送。
        await new Promise<void>((resolve, reject) => {
          const signal = options.signal;
          const abort = () => finish(cancelled());
          const timer = setTimeout(() => {
            finish(new CodexAppServerTransientError("timeout", `Codex 请求超时：${method}`));
          }, timeoutMs);
          timer.unref();
          let settled = false;
          const finish = (error?: Error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
            if (error) reject(error);
            else resolve();
          };
          signal?.addEventListener("abort", abort, { once: true });
          startup.then(
            () => finish(),
            (error) => finish(error),
          );
          if (signal?.aborted) abort();
        });
      } catch (error) {
        if (error instanceof CodexAppServerTransientError) throw error;
        throw new CodexAppServerTransientError("disconnected", "Codex 连接初始化失败");
      }
    }

    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new CodexAppServerTransientError("disconnected", "Codex app-server 连接不可用");
    }
    if (options.signal?.aborted) throw cancelled();
    if (this.pendingRequests.size >= 512) {
      throw new CodexAppServerTransientError("overloaded", "Codex 请求过多，请稍后重试");
    }
    const socket = this.socket;

    const id = String(this.requestCounter);
    this.requestCounter += 1;

    const payload = {
      jsonrpc: "2.0",
      id,
      method,
      params,
    };

    return new Promise<TResponse>((resolve, reject) => {
      let settled = false;
      let requestSent = false;
      const signal = options.signal;
      const abort = () => finish(cancelled());
      const timer = setTimeout(() => {
        console.warn("[codex-rpc]", JSON.stringify({ event: "request_timeout", id, method, timeoutMs }));
        finish(new CodexAppServerTransientError("timeout", `Codex 请求超时：${method}`));
      }, Math.max(1, timeoutMs - (Date.now() - startedAt)));
      timer.unref();
      const finish = (error?: Error, value?: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        this.pendingRequests.delete(id);
        if (error instanceof CodexAppServerTransientError) {
          reject(new CodexAppServerTransientError(error.kind, error.message, requestSent));
        } else if (error) reject(error);
        else resolve(value as TResponse);
      };
      this.pendingRequests.set(id, {
        resolve: (value) => finish(undefined, value),
        reject: (error) => finish(error),
        socket,
        method,
        startedAt: Date.now(),
      });
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) {
        abort();
        return;
      }
      let serialized: string;
      try {
        serialized = JSON.stringify(payload);
      } catch (error) {
        finish(error instanceof Error ? error : new Error("Codex 请求无法序列化"));
        return;
      }
      try {
        requestSent = true;
        socket.send(serialized, (error) => {
          if (error) {
            finish(new CodexAppServerTransientError("disconnected", `Codex 请求发送失败：${method}`));
          }
        });
      } catch {
        finish(new CodexAppServerTransientError("disconnected", `Codex 请求发送失败：${method}`));
      }
    });
  }

  async respond(requestId: string | number, result: Record<string, unknown>): Promise<void> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new CodexAppServerTransientError("disconnected", "Codex app-server 连接不可用", false);
    }

    const payload = {
      jsonrpc: "2.0",
      id: requestId,
      result,
    };

    await new Promise<void>((resolve, reject) => {
      this.socket!.send(JSON.stringify(payload), (error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });
  }

  async listThreads(maxThreads = Number.POSITIVE_INFINITY): Promise<AppServerThread[]> {
    const threads = new Map<string, AppServerThread>();
    let cursor: string | null | undefined;
    const seenCursors = new Set<string>();
    const limit = Math.max(1, maxThreads);
    // 总量不截断，仍串行读取每页最多 200 条；异常重复游标显式失败，避免死循环。
    do {
      const response = await this.request<ThreadListResponse>("thread/list", {
        cursor,
        limit: Math.min(200, limit - threads.size),
        archived: false,
      });
      for (const thread of response.data ?? []) {
        threads.set(thread.id, thread);
        if (threads.size >= limit) break;
      }
      cursor = response.nextCursor ?? null;
      if (cursor && threads.size < limit) {
        if (seenCursors.has(cursor)) throw new Error("codex_thread_list_cursor_repeated");
        seenCursors.add(cursor);
      }
    } while (cursor && threads.size < limit);
    return [...threads.values()];
  }

  async startThread(
    options?: CodexThreadOptions,
    requestOptions?: CodexRequestOptions,
  ): Promise<ThreadStartResponse> {
    const response = await this.request<ThreadStartResponse>("thread/start", {
      cwd: options?.cwd,
      approvalPolicy: options?.approvalPolicy,
      approvalsReviewer: options?.approvalsReviewer,
      ...(options?.permissions
        ? { permissions: options.permissions }
        : { sandbox: options?.sandbox }),
      // 空数组是 app-server 的显式无执行环境模式；resume/fork 当前不接受该字段。
      environments: options?.environments,
      runtimeWorkspaceRoots: options?.runtimeWorkspaceRoots,
      baseInstructions: options?.baseInstructions,
      developerInstructions: options?.developerInstructions,
      config: options?.config,
      ephemeral: false,
      model: options?.model,
      modelProvider: options?.modelProvider,
      ...(options?.providerConfigId ? { providerConfigId: options.providerConfigId } : {}),
      ...(options?.codexAccountId ? { codexAccountId: options.codexAccountId } : {}),
      serviceTier: toCodexServiceTier(options?.serviceTier),
    }, requestOptions);
    return normalizeThreadResponse(response);
  }

  async resumeThread(
    threadId: string,
    options?: CodexThreadOptions,
    requestOptions?: CodexRequestOptions,
  ): Promise<ThreadResumeResponse> {
    const response = await this.request<ThreadResumeResponse>("thread/resume", {
      threadId,
      // 恢复只消费元数据，不能把整个长会话历史作为单条 RPC 响应传回。
      excludeTurns: true,
      cwd: options?.cwd,
      approvalPolicy: options?.approvalPolicy,
      approvalsReviewer: options?.approvalsReviewer,
      ...(options?.permissions
        ? { permissions: options.permissions }
        : { sandbox: options?.sandbox }),
      runtimeWorkspaceRoots: options?.runtimeWorkspaceRoots,
      baseInstructions: options?.baseInstructions,
      developerInstructions: options?.developerInstructions,
      config: options?.config,
      model: options?.model,
      modelProvider: options?.modelProvider,
      ...(options?.providerConfigId ? { providerConfigId: options.providerConfigId } : {}),
      ...(options?.codexAccountId ? { codexAccountId: options.codexAccountId } : {}),
      serviceTier: toCodexServiceTier(options?.serviceTier),
    }, requestOptions);

    return normalizeThreadResponse(response);
  }

  async forkThread(
    threadId: string,
    options?: CodexThreadOptions,
    requestOptions?: CodexRequestOptions,
  ): Promise<ThreadForkResponse> {
    const response = await this.request<ThreadForkResponse>("thread/fork", {
      threadId,
      ...(options?.lastTurnId ? { lastTurnId: options.lastTurnId } : {}),
      excludeTurns: true,
      cwd: options?.cwd,
      approvalPolicy: options?.approvalPolicy,
      approvalsReviewer: options?.approvalsReviewer,
      ...(options?.permissions
        ? { permissions: options.permissions }
        : { sandbox: options?.sandbox }),
      runtimeWorkspaceRoots: options?.runtimeWorkspaceRoots,
      baseInstructions: options?.baseInstructions,
      developerInstructions: options?.developerInstructions,
      config: options?.config,
      model: options?.model,
      modelProvider: options?.modelProvider,
      ...(options?.providerConfigId ? { providerConfigId: options.providerConfigId } : {}),
      ...(options?.codexAccountId ? { codexAccountId: options.codexAccountId } : {}),
      serviceTier: toCodexServiceTier(options?.serviceTier),
      ephemeral: false,
    }, requestOptions);
    return normalizeThreadResponse(response);
  }

  async readLatestCompletedTurnId(threadId: string): Promise<string | undefined> {
    const response = await this.request<{ data?: Array<{ id: string; status: string }> }>("thread/turns/list", {
      threadId, limit: 2, sortDirection: "desc", itemsView: "notLoaded",
    });
    return response.data?.find((turn) => ["completed", "failed", "interrupted"].includes(turn.status))?.id;
  }

  async startTurn(input: CodexTurnInput): Promise<string | undefined> {
    const response = await this.request<TurnStartResponse>("turn/start", {
      threadId: input.threadId,
      ...(input.clientUserMessageId ? { clientUserMessageId: input.clientUserMessageId } : {}),
      input: buildCodexInput(input.prompt, input.attachments ?? [], input.skill, input.gatewayMemoryReference),
      cwd: input.cwd,
      approvalPolicy: input.approvalPolicy,
      approvalsReviewer: input.approvalsReviewer,
      ...(input.permissions
        ? { permissions: input.permissions }
        : { sandboxPolicy: input.sandboxPolicy }),
      environments: input.environments,
      runtimeWorkspaceRoots: input.runtimeWorkspaceRoots,
      model: input.model,
      effort: input.reasoningEffort,
      serviceTier: toCodexServiceTier(input.serviceTier),
    });

    return response.turn?.id;
  }

  async listSkills(
    cwd: string,
    forceReload = false,
  ): Promise<CodexSkillsListResponse> {
    return await this.request<CodexSkillsListResponse>("skills/list", {
      cwds: [cwd],
      forceReload,
    });
  }

  async writeSkillConfig(path: string, enabled: boolean): Promise<void> {
    await this.request("skills/config/write", { path, enabled });
  }

  async listPlugins(
    cwds?: string[],
    forceRefetch = false,
  ): Promise<CodexPluginListResponse> {
    return await this.request<CodexPluginListResponse>("plugin/list", {
      ...(cwds && cwds.length > 0 ? { cwds } : {}),
      forceRefetch,
    });
  }

  async readPlugin(locator: CodexPluginLocator): Promise<CodexPluginDetailResponse> {
    return await this.request<CodexPluginDetailResponse>("plugin/read", {
      ...locator,
    });
  }

  async installPlugin(
    locator: CodexPluginLocator,
  ): Promise<CodexPluginInstallResult> {
    return await this.request<CodexPluginInstallResult>("plugin/install", {
      ...locator,
    });
  }

  async uninstallPlugin(pluginId: string): Promise<void> {
    await this.request("plugin/uninstall", { pluginId });
  }

  async listMcpServerStatuses(maxServers = 500): Promise<CodexMcpServerStatus[]> {
    const statuses: CodexMcpServerStatus[] = [];
    let cursor: string | null = null;
    const boundedMax = Math.max(1, maxServers);

    do {
      const response: CodexMcpServerStatusListResponse =
        await this.request<CodexMcpServerStatusListResponse>(
        "mcpServerStatus/list",
        {
          cursor,
          detail: "toolsAndAuthOnly",
          limit: Math.min(200, boundedMax - statuses.length),
        },
      );
      statuses.push(...response.data);
      cursor = response.nextCursor ?? null;
    } while (cursor && statuses.length < boundedMax);

    return statuses.slice(0, boundedMax);
  }

  async listApps(maxApps = 500, forceRefetch = false): Promise<CodexAppInfo[]> {
    const apps: CodexAppInfo[] = [];
    let cursor: string | null = null;
    const boundedMax = Math.max(1, maxApps);
    do {
      const response: CodexAppsListResponse =
        await this.request<CodexAppsListResponse>("app/list", {
          cursor,
          forceRefetch,
          limit: Math.min(200, boundedMax - apps.length),
        });
      apps.push(...response.data);
      cursor = response.nextCursor ?? null;
    } while (cursor && apps.length < boundedMax);
    return apps.slice(0, boundedMax);
  }

  async listInstalledApps(forceRefresh = false): Promise<CodexInstalledAppInfo[]> {
    const response = await this.request<{ apps?: CodexInstalledAppInfo[] }>(
      "app/installed",
      { forceRefresh },
    );
    return response.apps ?? [];
  }

  async listHooks(cwd: string): Promise<CodexHooksListResponse> {
    return await this.request<CodexHooksListResponse>("hooks/list", {
      cwds: [cwd],
    });
  }

  async refreshMcpServers(): Promise<void> {
    await this.request("mcpServer/refresh", {});
  }

  async readAccount(
    options?: { providerConfigId?: string; codexAccountId?: string; refreshToken?: boolean },
  ): Promise<CodexAccountReadResponse> {
    return await this.request<CodexAccountReadResponse>("account/read", {
      refreshToken: options?.refreshToken === true,
      ...(options?.providerConfigId ? { providerConfigId: options.providerConfigId } : {}),
      ...(options?.codexAccountId ? { codexAccountId: options.codexAccountId } : {}),
    });
  }

  async readAccountRateLimits(
    options?: { providerConfigId?: string; codexAccountId?: string },
  ): Promise<CodexAccountRateLimitsResponse> {
    return await this.request<CodexAccountRateLimitsResponse>(
      "account/rateLimits/read",
      {
        ...(options?.providerConfigId ? { providerConfigId: options.providerConfigId } : {}),
        ...(options?.codexAccountId ? { codexAccountId: options.codexAccountId } : {}),
      },
    );
  }

  async readAccountUsage(
    options?: { providerConfigId?: string; codexAccountId?: string },
  ): Promise<CodexAccountUsageResponse> {
    return await this.request<CodexAccountUsageResponse>("account/usage/read", {
      ...(options?.providerConfigId ? { providerConfigId: options.providerConfigId } : {}),
      ...(options?.codexAccountId ? { codexAccountId: options.codexAccountId } : {}),
    });
  }

  async startMcpOauth(name: string): Promise<string> {
    const response = await this.request<{ authorizationUrl: string }>(
      "mcpServer/oauth/login",
      { name, timeoutSecs: MCP_OAUTH_TIMEOUT_SECS },
    );
    return response.authorizationUrl;
  }

  async interruptTurn(threadId: string, turnId: string): Promise<void> {
    await this.request("turn/interrupt", {
      threadId,
      turnId,
    });
  }

  async setThreadMemoryMode(
    threadId: string,
    mode: CodexThreadMemoryMode,
    options?: CodexRequestOptions,
  ): Promise<void> {
    await this.request("thread/memoryMode/set", { threadId, mode }, options);
  }

  async readActiveTurnId(
    threadId: string,
    options?: CodexRequestOptions,
  ): Promise<string | undefined> {
    return (await this.readActiveTurn(threadId, options))?.id;
  }

  async readActiveTurn(
    threadId: string,
    options?: CodexRequestOptions,
  ): Promise<CodexActiveTurn | undefined> {
    const response = await this.request<{
      data?: Array<{ id?: string; status?: string; startedAt?: unknown }>;
    }>("thread/turns/list", {
      threadId, limit: 1, sortDirection: "desc", itemsView: "notLoaded",
    }, options);
    const turn = response.data?.find((item) => item.status === "inProgress");
    const id = turn?.id?.trim();
    if (!id) return undefined;
    return { id, startedAt: normalizeCodexTurnTimestamp(turn?.startedAt) };
  }

  async updateThreadSettings(
    threadId: string,
    input: CodexThreadSettingsInput,
    options?: CodexRequestOptions,
  ): Promise<void> {
    await this.request("thread/settings/update", {
      threadId,
      ...(input.model !== undefined ? { model: input.model } : {}),
      ...(input.reasoningEffort !== undefined
        ? { effort: input.reasoningEffort }
        : {}),
      ...(input.serviceTier !== undefined
        ? { serviceTier: toCodexServiceTier(input.serviceTier) }
        : {}),
    }, options);
  }

  async resetMemory(): Promise<void> {
    await this.request("memory/reset", {});
  }

  async readConfig(): Promise<CodexConfigReadResponse> {
    return await this.request<CodexConfigReadResponse>("config/read", {
      includeLayers: false,
    });
  }

  async writeConfigValues(edits: CodexConfigEdit[]): Promise<void> {
    await this.request("config/batchWrite", {
      edits: edits.map((edit) => ({
        keyPath: edit.keyPath,
        value: edit.value,
        mergeStrategy: "replace",
      })),
      reloadUserConfig: true,
    });
  }

  async steerTurn(
    threadId: string,
    expectedTurnId: string,
    prompt: string,
    attachments: SessionAttachment[] = [],
    clientUserMessageId?: string,
    gatewayMemoryReference?: string,
  ): Promise<string | undefined> {
    const response = await this.request<TurnSteerResponse>("turn/steer", {
      threadId,
      expectedTurnId,
      ...(clientUserMessageId ? { clientUserMessageId } : {}),
      input: buildCodexInput(prompt, attachments, undefined, gatewayMemoryReference),
    });

    return response.turnId;
  }

  private async ensureServerProcess(): Promise<void> {
    if (this.stoppingProcess && this.process) throw new Error("codex_provider_process_stop_incomplete");
    if (this.process && !this.process.killed) {
      return;
    }

    // 如果本机已经有可用 app-server，就直接复用，避免重复拉起把自己撞死。
    if (await isServerReady(this.config)) {
      if (this.processOptions.isolated) throw new Error("codex_provider_port_in_use");
      return;
    }

    const invocation = buildCodexCommandInvocation(this.config, [
      "app-server",
      "--listen",
      createWsUrl(this.config),
    ]);
    const detached = process.platform !== "win32";
    this.process = spawnPlatformCommand(
      invocation.executable,
      invocation.args,
      {
        env: {
          ...(this.processOptions.environment ?? process.env),
          ...this.extraEnv,
        },
        stdio: ["ignore", "pipe", "pipe"],
        ...(detached ? { detached: true } : {}),
      },
    );
    this.processDetached = detached;
    this.processStartedAt = Date.now();
    const appServerProcess = this.process;

    this.appServerStdout.length = 0;
    this.appServerStderr.length = 0;

    this.process.stdout?.on("data", (chunk) => {
      const content = chunk.toString("utf-8").trim();
      if (content.length > 0) {
        this.recordAppServerOutput(this.appServerStdout, content);
        this.eventEmitter.emit("notification", {
          method: "gateway/app-server/stdout",
          params: {
            text: content,
          },
        } satisfies JsonRpcNotification);
      }
    });

    this.process.stderr?.on("data", (chunk) => {
      const content = chunk.toString("utf-8").trim();
      if (content.length > 0) {
        this.recordAppServerOutput(this.appServerStderr, content);
        this.eventEmitter.emit("notification", {
          method: "gateway/app-server/stderr",
          params: {
            text: content,
          },
        } satisfies JsonRpcNotification);
      }
    });

    this.process.on("exit", (code) => {
      if (this.process !== appServerProcess) return;
      this.socket?.close();
      this.socket = undefined;
      this.initializedSocket = undefined;
      if (this.process === appServerProcess) {
        this.process = undefined;
        this.processDetached = false;
      }

      for (const pending of this.pendingRequests.values()) {
        pending.reject(new CodexAppServerTransientError(
          "disconnected", `Codex app-server 已退出，exitCode=${code ?? -1}`,
        ));
      }
      this.pendingRequests.clear();
    });

    this.process.on("error", (error) => {
      if (this.process !== appServerProcess) return;
      this.socket?.close();
      this.socket = undefined;
      this.initializedSocket = undefined;
      if (this.process === appServerProcess) {
        this.process = undefined;
        this.processDetached = false;
      }

      const message = `Codex app-server 启动失败：${error.message}`;
      this.recordAppServerOutput(this.appServerStderr, message);
      this.eventEmitter.emit("notification", {
        method: "gateway/app-server/stderr",
        params: {
          text: message,
        },
      } satisfies JsonRpcNotification);

      for (const pending of this.pendingRequests.values()) {
        pending.reject(new CodexAppServerTransientError("disconnected", message));
      }
      this.pendingRequests.clear();
    });

    let startupExitHandler:
      | ((code: number | null, signal: NodeJS.Signals | null) => void)
      | undefined;
    let startupErrorHandler: ((error: Error) => void) | undefined;
    const appServerExitDuringStartup = new Promise<void>((_, reject) => {
      startupExitHandler = (code, signal) => {
        reject(
          new Error(
            [
              `Codex app-server 已退出，exitCode=${code ?? -1}${
                signal ? `, signal=${signal}` : ""
              }`,
              this.formatAppServerOutputSummary(),
            ]
              .filter((item) => item.length > 0)
              .join("；"),
          ),
        );
      };
      appServerProcess.once("exit", startupExitHandler);
    });
    const appServerErrorDuringStartup = new Promise<void>((_, reject) => {
      startupErrorHandler = (error) => {
        reject(
          new Error(
            [
              `Codex app-server 启动失败：${error.message}`,
              this.formatAppServerOutputSummary(),
            ]
              .filter((item) => item.length > 0)
              .join("；"),
          ),
        );
      };
      appServerProcess.once("error", startupErrorHandler);
    });

    try {
      await Promise.race([
        waitForServerReady(this.config),
        appServerExitDuringStartup,
        appServerErrorDuringStartup,
      ]);
    } finally {
      if (startupExitHandler) {
        appServerProcess.off("exit", startupExitHandler);
      }
      if (startupErrorHandler) {
        appServerProcess.off("error", startupErrorHandler);
      }
    }
  }

  private recordAppServerOutput(target: string[], content: string): void {
    target.push(content);
    while (target.join("\n").length > 4_000) {
      target.shift();
    }
  }

  private formatAppServerOutputSummary(): string {
    const stderr = this.appServerStderr.join("\n").trim();
    const stdout = this.appServerStdout.join("\n").trim();
    if (stderr.length > 0) {
      return `stderr=${stderr.slice(-1_500)}`;
    }
    if (stdout.length > 0) {
      return `stdout=${stdout.slice(-1_500)}`;
    }
    return "";
  }

  private async connectSocket(): Promise<void> {
    const socket = new WebSocket(createWsUrl(this.config), {
      handshakeTimeout: this.config.codexAppServerStartupTimeoutMs,
    });
    this.bindSocketHandlers(socket);
    try {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          socket.off("open", opened);
          socket.off("error", failed);
          socket.off("close", closed);
        };
        const opened = () => { cleanup(); resolve(); };
        const failed = (error: Error) => { cleanup(); reject(error); };
        const closed = () => failed(new CodexAppServerTransientError(
          "disconnected", "Codex 连接握手期间关闭",
        ));
        socket.once("open", opened);
        socket.once("error", failed);
        socket.once("close", closed);
      });
    } catch (error) {
      socket.terminate();
      throw error;
    }
    this.socket = socket;
  }

  private bindSocketHandlers(socket: WebSocket): void {
    const failConnection = (error: Error) => {
      // 旧连接迟到的 close/error 只收尾自己的请求，不能影响已重连的连接。
      if (this.socket === socket) {
        this.socket = undefined;
        this.initializedSocket = undefined;
      }
      for (const pending of this.pendingRequests.values()) {
        if (pending.socket === socket) pending.reject(error);
      }
    };
    socket.on("error", () => {
      console.warn("[codex-rpc]", JSON.stringify({ event: "connection_error" }));
      failConnection(new CodexAppServerTransientError("disconnected", "Codex 连接异常"));
    });
    socket.on("close", (code, reason) => {
      console.warn("[codex-rpc]", JSON.stringify({
        event: "connection_closed", code, reasonBytes: reason.length,
      }));
      failConnection(new CodexAppServerTransientError(
        "disconnected", `Codex 连接已关闭，code=${code}`,
      ));
    });

    socket.on("message", (buffer) => {
      const rawMessage = buffer.toString();
      let message:
        | JsonRpcSuccess
        | JsonRpcFailure
        | JsonRpcNotification
        | JsonRpcRequest;
      try {
        message = JSON.parse(rawMessage);
        if (!message || typeof message !== "object") throw new Error("invalid_rpc");
      } catch {
        failConnection(new CodexAppServerTransientError("disconnected", "Codex 返回无效 RPC 数据"));
        socket.terminate();
        return;
      }

      if (this.socket !== socket) return;
      if ("id" in message && "method" in message) {
        this.eventEmitter.emit("server-request", message);
        return;
      }

      if ("id" in message) {
        const pending = this.pendingRequests.get(String(message.id));
        if (!pending) {
          return;
        }

        if ("error" in message && message.error) {
          pending.reject(
            new CodexAppServerRequestError(
              message.error.message ?? "Codex app-server 请求失败",
              message.error.code,
              message.error.data,
            ),
          );
          return;
        }

        const successMessage = message as JsonRpcSuccess;
        pending.resolve(successMessage.result);
        return;
      }

      if ("method" in message) {
        this.eventEmitter.emit("notification", message);
      }
    });

  }

  get ownedProcessStartedAt() {
    return this.ownedProcessId ? this.processStartedAt : undefined;
  }

  get ownedProcessId() {
    return this.process?.exitCode === null && !this.process.signalCode ? this.process.pid : undefined;
  }

  getRequestDiagnostics() {
    const now = Date.now();
    const requests: Array<{ id: string; method: string; ageMs: number }> = [];
    for (const [id, pending] of this.pendingRequests) {
      requests.push({ id, method: pending.method, ageMs: now - pending.startedAt });
      if (requests.length === 20) break;
    }
    return {
      connected: this.socket?.readyState === WebSocket.OPEN,
      pendingCount: this.pendingRequests.size,
      requests,
    };
  }

  private async initialize(): Promise<void> {
    await this.request("initialize", {
      clientInfo: {
        name: "remote-vibecoding-gateway",
        version: "0.1.0",
      },
      // Memory 模式等实验协议要求客户端在初始化阶段显式声明能力。
      capabilities: {
        experimentalApi: true,
      },
    });
  }
}
