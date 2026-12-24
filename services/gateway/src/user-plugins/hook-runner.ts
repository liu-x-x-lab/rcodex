import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  UserPluginEventName,
  UserPluginHookDef,
  UserPluginScriptHookDef,
  UserPluginWebhookHookDef,
} from "./manifest.js";
import {
  PluginNetworkGuardError,
  assertSafePluginNetworkUrl,
  type NetworkGuardDnsLookup,
} from "./network-guard.js";
import { redactSecrets } from "./secret-store.js";

export const HOOK_MAX_CONCURRENCY = 2;
export const HOOK_GLOBAL_MAX_CONCURRENCY = 8;
export const HOOK_MAX_QUEUE = 10;
export const HOOK_CIRCUIT_FAILURE_THRESHOLD = 5;
export const HOOK_RING_LOG_LIMIT = 20;
export const HOOK_SCRIPT_OUTPUT_LIMIT_BYTES = 4 * 1024;
export const HOOK_WEBHOOK_BODY_LIMIT_BYTES = 16 * 1024;
export const HOOK_KILL_GRACE_MS = 500;
export const HOOK_SCRIPT_MAX_OLD_SPACE_MB = 128;

const SAFE_ENV_KEYS = [
  "PATH",
  "LANG",
  "LC_ALL",
  "NODE_ENV",
  "SystemRoot",
  "ComSpec",
] as const;

export interface UserPluginHookLogEntry {
  id: string;
  timestamp: string;
  hookId: string;
  event: UserPluginEventName;
  mode: "webhook" | "script";
  status: "ok" | "timeout" | "failed";
  durationMs: number;
  errorSummary?: string;
  error?: string;
}

export interface HookDispatchTarget {
  pluginId: string;
  pluginDir: string;
  hooks: UserPluginHookDef[];
  settings: Record<string, string | boolean>;
  secrets: Record<string, string>;
  allowPrivateNetwork?: boolean;
  circuitOpen: boolean;
  consecutiveFailures: number;
}

export interface HookExecutionStateUpdate {
  pluginId: string;
  consecutiveFailures: number;
  circuitOpen: boolean;
}

interface QueuedHookTask {
  pluginId: string;
  pluginDir: string;
  hook: UserPluginHookDef;
  event: UserPluginEventName;
  payload: Record<string, unknown>;
  settings: Record<string, string | boolean>;
  secrets: Record<string, string>;
  allowPrivateNetwork: boolean;
  timestamp: string;
}

interface PluginQueueState {
  running: number;
  queue: QueuedHookTask[];
  activeChildren: Set<ChildProcessWithoutNullStreams>;
  activeAborts: Set<AbortController>;
  consecutiveFailures: number;
  circuitOpen: boolean;
  logs: UserPluginHookLogEntry[];
}

export interface HookRunnerOptions {
  stateDir?: string;
  fetchImpl?: typeof fetch;
  dnsLookup?: NetworkGuardDnsLookup;
  allowedHosts?: string[];
  onStateChange?: (update: HookExecutionStateUpdate) => void;
  now?: () => number;
}

/**
 * 使用 ${settings.<key>} 进行模板插值（优先取 secrets，再取普通 settings）。
 */
export function interpolateSettingsTemplate(
  template: string,
  settings: Record<string, string | boolean>,
  secrets: Record<string, string>,
): string {
  return template.replace(/\$\{settings\.([A-Za-z0-9_.-]{1,64})\}/g, (_match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(secrets, key)) {
      return secrets[key]!;
    }
    if (Object.prototype.hasOwnProperty.call(settings, key)) {
      return String(settings[key]!);
    }
    return "";
  });
}

async function preparePluginSandboxDirs(stateDir: string, pluginId: string): Promise<{
  sandboxHome: string;
  tmpDir: string;
  dataDir: string;
}> {
  const sandboxHome = path.join(stateDir, "sandbox-home", pluginId);
  const tmpDir = path.join(stateDir, "tmp", pluginId);
  const dataDir = path.join(stateDir, "data", pluginId);
  await Promise.all([
    fs.mkdir(sandboxHome, { recursive: true, mode: 0o700 }),
    fs.mkdir(tmpDir, { recursive: true, mode: 0o700 }),
    fs.mkdir(dataDir, { recursive: true, mode: 0o700 }),
  ]);
  return { sandboxHome, tmpDir, dataDir };
}

function buildSanitizedEnv(
  pluginId: string,
  event: UserPluginEventName,
  sandboxDirs: { sandboxHome: string; tmpDir: string; dataDir: string },
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    RCODEX_PLUGIN_ID: pluginId,
    RCODEX_EVENT: event,
    HOME: sandboxDirs.sandboxHome,
    USERPROFILE: sandboxDirs.sandboxHome,
    TMPDIR: sandboxDirs.tmpDir,
    TEMP: sandboxDirs.tmpDir,
    TMP: sandboxDirs.tmpDir,
    RCODEX_PLUGIN_DATA_DIR: sandboxDirs.dataDir,
  };
  for (const key of SAFE_ENV_KEYS) {
    const val = process.env[key];
    if (typeof val === "string") {
      env[key] = val;
    }
  }
  return env;
}

function killProcessGroup(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform !== "win32") {
    try {
      process.kill(-pid, signal);
      return;
    } catch {
      // 进程组已退出或不支持时回退单进程 kill
    }
  }
  try {
    child.kill(signal);
  } catch {
    // 进程已结束
  }
}

async function readResponseWithLimit(
  response: Response,
  limitBytes: number,
): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < limitBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = limitBytes - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (value.byteLength >= remaining) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
  } catch {
    // 截断或流关闭时忽略尾部错误
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

function summarizeError(raw: string, secretValues: string[]): string {
  const cleaned = redactSecrets(raw.replace(/\s+/g, " ").trim(), secretValues);
  return cleaned.length > 1024 ? `${cleaned.slice(0, 1021)}...` : cleaned;
}

/**
 * 隔离的异步 Hook 执行器：
 * - Webhook：原生 fetch + 10s 超时 + 16KB 响应限流
 * - Script：独立子进程 + 白名单 env + stdin 传参 + 10s 进程组强杀 + 4KB 输出截断
 * - 并发上限 2、队列上限 10、连续失败 5 次熔断、20 条环形日志
 */
export class UserPluginHookRunner {
  private readonly states = new Map<string, PluginQueueState>();
  private readonly stateDir: string;
  private readonly fetchImpl: typeof fetch;
  private readonly hasCustomFetch: boolean;
  private readonly dnsLookup?: NetworkGuardDnsLookup;
  private readonly allowedHosts?: string[];
  private readonly onStateChange?: (update: HookExecutionStateUpdate) => void;
  private readonly now: () => number;
  private readonly activeDrains = new Set<Promise<void>>();
  private globalRunning = 0;

  constructor(options: HookRunnerOptions = {}) {
    this.stateDir = options.stateDir
      ? path.resolve(options.stateDir)
      : path.join(os.tmpdir(), "rcodex-user-plugins-hooks");
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.dnsLookup = options.dnsLookup;
    this.allowedHosts = options.allowedHosts;
    this.onStateChange = options.onStateChange;
    this.now = options.now ?? Date.now;
  }

  private getOrCreateState(pluginId: string): PluginQueueState {
    let state = this.states.get(pluginId);
    if (!state) {
      state = {
        running: 0,
        queue: [],
        activeChildren: new Set(),
        activeAborts: new Set(),
        consecutiveFailures: 0,
        circuitOpen: false,
        logs: [],
      };
      this.states.set(pluginId, state);
    }
    return state;
  }

  syncPersistedCircuitState(
    pluginId: string,
    consecutiveFailures: number,
    circuitOpen: boolean,
  ): void {
    const state = this.getOrCreateState(pluginId);
    state.consecutiveFailures = consecutiveFailures;
    state.circuitOpen = circuitOpen;
  }

  resetCircuit(pluginId: string): void {
    const state = this.getOrCreateState(pluginId);
    state.consecutiveFailures = 0;
    state.circuitOpen = false;
    this.onStateChange?.({
      pluginId,
      consecutiveFailures: 0,
      circuitOpen: false,
    });
  }

  clearLogs(pluginId: string): void {
    const state = this.states.get(pluginId);
    if (state) {
      state.logs = [];
    }
  }

  removePluginState(pluginId: string): void {
    this.abortPlugin(pluginId);
    this.states.delete(pluginId);
  }

  /**
   * 强行终止指定插件的排队任务与在途 Hook 子进程/请求，用于热禁用与升级回滚防残余副作用。
   */
  abortPlugin(pluginId: string): void {
    const state = this.states.get(pluginId);
    if (!state) return;
    state.queue.length = 0;
    for (const controller of state.activeAborts) {
      try {
        controller.abort(new Error("plugin_aborted"));
      } catch {}
    }
    for (const child of state.activeChildren) {
      killProcessGroup(child, "SIGTERM");
      const forceTimer = setTimeout(() => {
        killProcessGroup(child, "SIGKILL");
      }, HOOK_KILL_GRACE_MS);
      forceTimer.unref();
    }
  }

  getPluginSnapshot(pluginId: string): {
    consecutiveFailures: number;
    circuitOpen: boolean;
    recentLogs: UserPluginHookLogEntry[];
  } {
    const state = this.states.get(pluginId);
    if (!state) {
      return { consecutiveFailures: 0, circuitOpen: false, recentLogs: [] };
    }
    return {
      consecutiveFailures: state.consecutiveFailures,
      circuitOpen: state.circuitOpen,
      recentLogs: [...state.logs],
    };
  }

  /**
   * 异步派发事件，绝不抛异常或阻塞调用方主链路。
   */
  dispatch(
    targets: HookDispatchTarget[],
    event: UserPluginEventName,
    payload: Record<string, unknown>,
  ): void {
    if (targets.length === 0) return;
    const timestamp = new Date(this.now()).toISOString();
    setImmediate(() => {
      try {
        for (const target of targets) {
          this.enqueueTargetHooks(target, event, payload, timestamp);
        }
      } catch {
        // 隔离保护：吞掉任何意外调度异常，绝不波及 Gateway 主进程
      }
    });
  }

  /** 测试辅助：等待当前所有已入队的 Hook 任务执行完成。 */
  async drain(): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
    while (this.activeDrains.size > 0) {
      await Promise.all(Array.from(this.activeDrains));
    }
  }

  private enqueueTargetHooks(
    target: HookDispatchTarget,
    event: UserPluginEventName,
    payload: Record<string, unknown>,
    timestamp: string,
  ): void {
    const state = this.getOrCreateState(target.pluginId);
    if (target.circuitOpen || state.circuitOpen) {
      state.circuitOpen = true;
      return;
    }

    const matchingHooks = target.hooks.filter((hook) => hook.events.includes(event));
    if (matchingHooks.length === 0) return;

    for (const hook of matchingHooks) {
      const task: QueuedHookTask = {
        pluginId: target.pluginId,
        pluginDir: target.pluginDir,
        hook,
        event,
        payload,
        settings: target.settings,
        secrets: target.secrets,
        allowPrivateNetwork: Boolean(target.allowPrivateNetwork),
        timestamp,
      };
      if (state.running < HOOK_MAX_CONCURRENCY && this.globalRunning < HOOK_GLOBAL_MAX_CONCURRENCY) {
        this.startTask(state, task);
      } else if (state.queue.length < HOOK_MAX_QUEUE) {
        state.queue.push(task);
      } else {
        this.recordLog(state, {
          id: randomUUID(),
          timestamp,
          hookId: hook.id,
          event,
          mode: hook.mode,
          status: "failed",
          durationMs: 0,
          errorSummary: `排队任务数已达上限（${HOOK_MAX_QUEUE}），已丢弃本次触发`,
          error: `排队任务数已达上限（${HOOK_MAX_QUEUE}），已丢弃本次触发`,
        });
      }
    }
  }

  private pumpQueues(): void {
    if (this.globalRunning >= HOOK_GLOBAL_MAX_CONCURRENCY) return;
    for (const state of this.states.values()) {
      while (
        this.globalRunning < HOOK_GLOBAL_MAX_CONCURRENCY
        && state.running < HOOK_MAX_CONCURRENCY
        && state.queue.length > 0
        && !state.circuitOpen
      ) {
        const next = state.queue.shift()!;
        this.startTask(state, next);
      }
      if (this.globalRunning >= HOOK_GLOBAL_MAX_CONCURRENCY) break;
    }
  }

  private startTask(state: PluginQueueState, task: QueuedHookTask): void {
    state.running += 1;
    this.globalRunning += 1;
    const promise = this.executeTask(state, task)
      .catch(() => undefined)
      .finally(() => {
        state.running = Math.max(0, state.running - 1);
        this.globalRunning = Math.max(0, this.globalRunning - 1);
        this.pumpQueues();
      });
    this.activeDrains.add(promise);
    void promise.finally(() => {
      this.activeDrains.delete(promise);
    });
  }

  private recordLog(state: PluginQueueState, entry: UserPluginHookLogEntry): void {
    state.logs.unshift(entry);
    if (state.logs.length > HOOK_RING_LOG_LIMIT) {
      state.logs.length = HOOK_RING_LOG_LIMIT;
    }
  }

  private async executeTask(state: PluginQueueState, task: QueuedHookTask): Promise<void> {
    const startedAt = this.now();
    const secretValues = Object.values(task.secrets);

    let result: { status: "ok" | "timeout" | "failed"; errorSummary?: string };
    try {
      result = task.hook.mode === "webhook"
        ? await this.runWebhook(state, task.hook, task, secretValues)
        : await this.runScript(state, task.hook, task, secretValues);
    } catch (error) {
      result = {
        status: "failed",
        errorSummary: summarizeError(
          error instanceof Error ? error.message : String(error),
          secretValues,
        ),
      };
    }

    const durationMs = Math.max(0, this.now() - startedAt);
    this.recordLog(state, {
      id: randomUUID(),
      timestamp: task.timestamp,
      hookId: task.hook.id,
      event: task.event,
      mode: task.hook.mode,
      status: result.status,
      durationMs,
      ...(result.errorSummary ? { errorSummary: result.errorSummary, error: result.errorSummary } : {}),
    });

    if (result.status === "ok") {
      if (state.consecutiveFailures !== 0 || state.circuitOpen) {
        state.consecutiveFailures = 0;
        state.circuitOpen = false;
        this.onStateChange?.({
          pluginId: task.pluginId,
          consecutiveFailures: 0,
          circuitOpen: false,
        });
      }
    } else {
      state.consecutiveFailures += 1;
      if (state.consecutiveFailures >= HOOK_CIRCUIT_FAILURE_THRESHOLD) {
        state.circuitOpen = true;
        // 熔断后清空尚未执行的积压队列，避免继续累积
        state.queue.length = 0;
      }
      this.onStateChange?.({
        pluginId: task.pluginId,
        consecutiveFailures: state.consecutiveFailures,
        circuitOpen: state.circuitOpen,
      });
    }
  }

  private async runWebhook(
    state: PluginQueueState,
    hook: UserPluginWebhookHookDef,
    task: QueuedHookTask,
    secretValues: string[],
  ): Promise<{ status: "ok" | "timeout" | "failed"; errorSummary?: string }> {
    const resolvedUrl = interpolateSettingsTemplate(hook.url, task.settings, task.secrets).trim();
    let parsedUrl: URL;
    try {
      parsedUrl = await assertSafePluginNetworkUrl(resolvedUrl, {
        allowPrivateNetwork: task.allowPrivateNetwork,
        allowHttp: true,
        allowedHosts: this.allowedHosts,
        dnsLookup: this.dnsLookup,
        skipDnsOnUnresolvedWhenMocked: this.hasCustomFetch && !this.dnsLookup,
      });
    } catch (error) {
      const msg = error instanceof PluginNetworkGuardError || error instanceof Error
        ? error.message
        : `Webhook URL 校验失败: ${resolvedUrl}`;
      return {
        status: "failed",
        errorSummary: summarizeError(msg, secretValues),
      };
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (hook.headers) {
      for (const [k, v] of Object.entries(hook.headers)) {
        headers[k] = interpolateSettingsTemplate(v, task.settings, task.secrets);
      }
    }

    const body = JSON.stringify({
      event: task.event,
      timestamp: task.timestamp,
      pluginId: task.pluginId,
      hookId: hook.id,
      payload: task.payload,
    });

    const controller = new AbortController();
    state.activeAborts.add(controller);
    const timeoutSignal = AbortSignal.timeout(hook.timeoutMs);
    const combinedSignal = AbortSignal.any([controller.signal, timeoutSignal]);

    try {
      const response = await this.fetchImpl(parsedUrl.toString(), {
        method: hook.method,
        headers,
        body,
        redirect: "manual",
        signal: combinedSignal,
      });
      const responseText = await readResponseWithLimit(response, HOOK_WEBHOOK_BODY_LIMIT_BYTES);
      if (!response.ok) {
        return {
          status: "failed",
          errorSummary: summarizeError(
            `HTTP ${response.status} ${response.statusText}${responseText ? `: ${responseText}` : ""}`,
            secretValues,
          ),
        };
      }
      return { status: "ok" };
    } catch (error) {
      const errName = error instanceof Error ? error.name : "";
      const errMsg = error instanceof Error ? error.message : String(error);
      const isTimeout = errName === "TimeoutError"
        || errName === "AbortError"
        || /timed out|timeout|aborted/i.test(errMsg);
      return {
        status: isTimeout ? "timeout" : "failed",
        errorSummary: summarizeError(
          isTimeout ? `Webhook 请求超时（>${hook.timeoutMs}ms）` : errMsg,
          secretValues,
        ),
      };
    } finally {
      state.activeAborts.delete(controller);
    }
  }

  private async runScript(
    state: PluginQueueState,
    hook: UserPluginScriptHookDef,
    task: QueuedHookTask,
    secretValues: string[],
  ): Promise<{ status: "ok" | "timeout" | "failed"; errorSummary?: string }> {
    const sandboxDirs = await preparePluginSandboxDirs(this.stateDir, task.pluginId);
    return new Promise((resolve) => {
      let settled = false;
      let timedOut = false;
      let stdoutBytes = 0;
      let stderrBytes = 0;
      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];

      const child = spawn(
        process.execPath,
        [`--max-old-space-size=${HOOK_SCRIPT_MAX_OLD_SPACE_MB}`, hook.scriptPath],
        {
          cwd: task.pluginDir,
          env: buildSanitizedEnv(task.pluginId, task.event, sandboxDirs),
          detached: process.platform !== "win32",
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      state.activeChildren.add(child);

      let killTimer: NodeJS.Timeout | undefined;
      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        killProcessGroup(child, "SIGTERM");
        killTimer = setTimeout(() => {
          killProcessGroup(child, "SIGKILL");
        }, HOOK_KILL_GRACE_MS);
        killTimer.unref();
      }, hook.timeoutMs);
      timeoutTimer.unref();

      const cleanupTimers = () => {
        clearTimeout(timeoutTimer);
        if (killTimer) clearTimeout(killTimer);
      };

      const finish = (status: "ok" | "timeout" | "failed", rawSummary?: string) => {
        if (settled) return;
        settled = true;
        state.activeChildren.delete(child);
        cleanupTimers();
        resolve({
          status,
          ...(rawSummary ? { errorSummary: summarizeError(rawSummary, secretValues) } : {}),
        });
      };

      const appendChunk = (
        target: Buffer[],
        currentBytes: number,
        chunk: Buffer,
      ): number => {
        if (currentBytes >= HOOK_SCRIPT_OUTPUT_LIMIT_BYTES) return currentBytes;
        const remaining = HOOK_SCRIPT_OUTPUT_LIMIT_BYTES - currentBytes;
        const slice = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
        target.push(slice);
        return currentBytes + slice.byteLength;
      };

      child.stdout.on("data", (chunk: Buffer) => {
        stdoutBytes = appendChunk(stdoutChunks, stdoutBytes, chunk);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderrBytes = appendChunk(stderrChunks, stderrBytes, chunk);
      });

      child.stdin.on("error", () => undefined);
      child.on("error", (error) => {
        finish("failed", `子进程启动失败: ${error.message}`);
      });
      child.on("close", (code, signal) => {
        const stderrText = Buffer.concat(stderrChunks).toString("utf8").trim();
        const stdoutText = Buffer.concat(stdoutChunks).toString("utf8").trim();
        if (timedOut) {
          finish(
            "timeout",
            `脚本执行超时（>${hook.timeoutMs}ms）已强制终止${stderrText ? `: ${stderrText}` : ""}`,
          );
          return;
        }
        if (code === 0) {
          finish("ok");
          return;
        }
        const detail = stderrText || stdoutText || (signal ? `信号 ${signal}` : `退出码 ${String(code)}`);
        finish("failed", `退出码 ${String(code)}: ${detail}`);
      });

      try {
        const inputJson = JSON.stringify({
          event: task.event,
          timestamp: task.timestamp,
          pluginId: task.pluginId,
          hookId: hook.id,
          payload: task.payload,
          settings: {
            ...task.settings,
            ...task.secrets,
          },
        });
        child.stdin.end(inputJson);
      } catch (error) {
        killProcessGroup(child, "SIGKILL");
        finish("failed", error instanceof Error ? error.message : String(error));
      }
    });
  }
}
