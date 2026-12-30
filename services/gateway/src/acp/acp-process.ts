import type { ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";
import {
  client,
  ndJsonStream,
  PROTOCOL_VERSION,
  type ClientConnection,
  type ClientContext,
  type CreateElicitationRequest,
  type CreateElicitationResponse,
  type InitializeResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionNotification,
} from "@agentclientprotocol/sdk";
import { spawnPlatformCommand, type PlatformSpawn } from "../platform-command.js";
import type { SessionPermissionMode } from "../session.js";
import {
  AcpError,
  BASE_ACP_ENV_KEYS,
  createAcpError,
  type AcpAgentProfile,
} from "./acp-profile.js";

export const ACP_MESSAGE_LIMIT = 4 * 1024 * 1024;
export const ACP_REQUEST_TIMEOUT = 15_000;
export const ACP_SESSION_OPEN_TIMEOUT = 30_000;
const STDERR_TAIL_LIMIT = 4096;

export interface AcpProcessHandlers {
  update(notification: SessionNotification): void;
  permission(
    request: RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<RequestPermissionResponse>;
  elicitation?(
    request: CreateElicitationRequest,
    signal: AbortSignal,
  ): Promise<CreateElicitationResponse>;
  close(): void;
}

export const cancelPermission: RequestPermissionResponse = { outcome: { outcome: "cancelled" } };
export const cancelElicitation: CreateElicitationResponse = { action: "cancel" };

/**
 * 通用 ACP stdio 子进程与 JSON-RPC 连接封装。
 * 统一执行环境变量白名单隔离、4 MB 单帧限流、4 KB 有界 stderr 保留与跨平台进程树回收。
 */
export class AcpProcess {
  private readonly connection: ClientConnection;
  readonly startedAt = Date.now();
  get pid() { return this.child.pid; }
  private readonly child: ChildProcess;
  private closed?: AcpError;
  private readonly closeWaiters = new Set<(error: AcpError) => void>();
  private readonly spawned: Promise<void>;
  private stderrTail = "";
  private handlers: AcpProcessHandlers;

  constructor(
    private readonly profile: AcpAgentProfile,
    command: string,
    cwd: string,
    handlers: AcpProcessHandlers,
    spawn?: PlatformSpawn,
    permissionMode?: SessionPermissionMode,
    envOverrides?: NodeJS.ProcessEnv,
  ) {
    this.handlers = handlers;
    // 仅透传白名单环境变量，防止把 Gateway Token 或其他 Provider 密钥泄露给外部 CLI 子进程。
    const allowedEnvKeys = new Set(
      [...BASE_ACP_ENV_KEYS, ...(profile.extraEnvKeys ?? [])].map((key) => key.toUpperCase()),
    );
    const env = buildAcpProcessEnv(process.env, allowedEnvKeys, envOverrides);
    const args = profile.buildSpawnArgs(permissionMode);
    const child = (this.child = spawnPlatformCommand(
      command,
      args,
      { cwd, env, stdio: "pipe", detached: process.platform !== "win32" },
      spawn,
    ));

    this.spawned = new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.on("error", (error: NodeJS.ErrnoException) => {
        const reason = createAcpError(profile, error.code === "ENOENT" ? "missing" : "startup");
        reject(reason);
        this.close(reason);
      });
    });
    // 防止 spawn 报错早于 initialize() await 时触发未捕获的 Promise rejection。
    this.spawned.catch(() => {});
    child.once("exit", () => this.close());
    // 保留有界 stderr 尾部用于服务端排障，避免无界缓存或完全丢失错误线索。
    child.stderr!.on("data", (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      this.stderrTail = (this.stderrTail + text).slice(-STDERR_TAIL_LIMIT);
    });

    const builder = client({ name: "rcodex-gateway" })
      .onNotification("session/update", ({ params }) => this.handlers.update(params))
      .onRequest("session/request_permission", ({ params, signal }) =>
        this.handlers.permission(params, signal),
      );
    if (profile.supportsElicitation) {
      builder.onRequest("elicitation/create", ({ params, signal }) =>
        this.handlers.elicitation
          ? this.handlers.elicitation(params, signal)
          : Promise.resolve(cancelElicitation),
      );
    }

    this.connection = builder.connect(
      ndJsonStream(
        Writable.toWeb(child.stdin!) as unknown as WritableStream<Uint8Array>,
        Readable.toWeb(child.stdout!) as unknown as ReadableStream<Uint8Array>,
        { maxMessageBytes: ACP_MESSAGE_LIMIT },
      ),
    );
    this.connection.signal.addEventListener("abort", () => this.close(), { once: true });
  }

  /** 将热待机进程移交给具体会话槽位时替换回调，避免重新拉起子进程。 */
  setHandlers(handlers: AcpProcessHandlers): void {
    this.handlers = handlers;
  }

  get alive(): boolean {
    return this.closed === undefined;
  }

  get recentStderr(): string {
    return this.stderrTail.trim();
  }

  async initialize(): Promise<InitializeResponse> {
    await this.call(() => this.spawned);
    const result = await this.call<InitializeResponse>((agent) =>
      agent.request("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        clientInfo: { name: "rcodex-gateway", version: "1" },
        clientCapabilities: this.profile.clientCapabilities ?? { session: {} },
      }),
    );
    if (result?.protocolVersion !== PROTOCOL_VERSION) {
      throw createAcpError(this.profile, "startup");
    }
    return result;
  }

  async call<T>(call: (agent: ClientContext) => Promise<T>, timeout = ACP_REQUEST_TIMEOUT): Promise<T> {
    if (this.closed) throw this.closed;
    // timeout <= 0 或非有限数表示不设请求级墙钟超时（仅用于 session/prompt 长任务），仍由 cancel/断线/退出终止。
    const timer = Number.isFinite(timeout) && timeout > 0
      ? setTimeout(() => this.close(createAcpError(this.profile, "timeout")), timeout)
      : undefined;
    // 每个在途请求只订阅一次关闭，正常返回时解绑，避免长驻进程累积 race 回调。
    let rejectClosed!: (error: AcpError) => void;
    const closedPromise = new Promise<never>((_, reject) => { rejectClosed = reject; });
    this.closeWaiters.add(rejectClosed);
    try {
      const request = (async () => call(this.connection.agent))();
      return await Promise.race([request, closedPromise]);
    } catch (error) {
      throw this.closed ?? error;
    } finally {
      this.closeWaiters.delete(rejectClosed);
      if (timer) clearTimeout(timer);
    }
  }

  close(error = createAcpError(this.profile, "closed")): void {
    if (this.closed) return;
    this.closed = error;
    for (const reject of this.closeWaiters) reject(error);
    this.closeWaiters.clear();
    try {
      this.connection.close(error);
    } finally {
      try { terminateAcpProcess(this.child); }
      finally { this.handlers.close(); }
    }
  }
}

export function terminateAcpProcess(
  child: ChildProcess,
  platform = process.platform,
  spawn: PlatformSpawn = spawnPlatformCommand,
  timeoutMs = 2000,
): void {
  child.stdin?.destroy();
  child.stdout?.destroy();
  child.stderr?.destroy();
  if (!child.pid) return;
  if (platform !== "win32") {
    try { process.kill(-child.pid, "SIGKILL"); }
    catch { child.kill("SIGKILL"); }
    return;
  }
  let finished = false;
  let timer: NodeJS.Timeout | undefined;
  const finish = (code: number | string | null) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (code === 0 || code === 128) return;
    console.warn("[acp] taskkill 失败，回退 SIGKILL", { pid: child.pid, code });
    child.kill("SIGKILL");
  };
  try {
    const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    killer.once("error", () => finish("error"));
    killer.once("exit", finish);
    killer.unref();
    timer = setTimeout(() => {
      finish("timeout");
      killer.kill("SIGKILL");
    }, timeoutMs);
    timer.unref();
  } catch {
    finish("spawn");
  }
}

function buildAcpProcessEnv(
  source: NodeJS.ProcessEnv,
  allowedEnvKeys: Set<string>,
  envOverrides?: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && allowedEnvKeys.has(key.toUpperCase())) {
      env[key] = value;
    }
  }
  if (!envOverrides) return env;
  for (const [key, value] of Object.entries(envOverrides)) {
    const upper = key.toUpperCase();
    if (!allowedEnvKeys.has(upper)) continue;
    // 清理同名的大小写变体（Windows 下 PATH/Path 等），保证覆写确定生效。
    for (const existingKey of Object.keys(env)) {
      if (existingKey.toUpperCase() === upper) {
        delete env[existingKey];
      }
    }
    if (value !== undefined) {
      env[key] = value;
    }
  }
  return env;
}
