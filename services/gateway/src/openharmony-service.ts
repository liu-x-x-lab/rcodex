import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

// OpenHarmony PC 后台服务：无 systemd/launchd/计划任务，采用「PID 文件 + 分离进程」管理。
// 关键安全边界：
// 1. 任何 kill 前必须通过 /proc/<pid>/cmdline 校验进程身份（含 cli.js 或 rcodex-gateway），
//    避免设备重启后 PID 复用导致误杀无关进程；无 /proc 环境才降级为存活探测。
// 2. stop 等待旧进程真正退出（SIGTERM 最多 10s，超时 SIGKILL 再补等 2s）后才删除 PID 文件，
//    保证 start 拉起新进程时端口已释放，规避 EADDRINUSE 竞态。
// 3. service.log 超过 5 MiB 轮转到 .1 备份，控制磁盘占用。
// 4. start 轮询进程存活与 /healthz 就绪（上限 15s），失败清理无效 PID 文件并提示查看日志。

export const OPENHARMONY_STOP_TIMEOUT_MS = 10_000;
export const OPENHARMONY_STOP_POLL_INTERVAL_MS = 150;
export const OPENHARMONY_KILL_GRACE_MS = 2_000;
export const OPENHARMONY_START_TIMEOUT_MS = 15_000;
export const OPENHARMONY_START_POLL_INTERVAL_MS = 250;
export const OPENHARMONY_LOG_MAX_BYTES = 5 * 1024 * 1024;

export interface OpenHarmonyServiceContext {
  nodePath: string;
  cliPath: string;
  pidPath: string;
  logPath: string;
  port: number;
  homeDirectory: string;
}

export interface DetachedChildProcess {
  pid?: number;
  unref(): void;
}

export interface OpenHarmonyServiceDependencies {
  existsSync?: (candidate: string) => boolean;
  statFile?: (filePath: string) => Promise<{ size: number }>;
  readFile?: (filePath: string) => Promise<string>;
  writeFile?: (filePath: string, content: string) => Promise<void>;
  renameFile?: (fromPath: string, toPath: string) => Promise<void>;
  removeFile?: (filePath: string) => Promise<void>;
  makeDirectory?: (directory: string) => Promise<void>;
  openLogFile?: (filePath: string) => number;
  closeLogFile?: (fileDescriptor: number) => void;
  spawnDetached?: (
    command: string,
    args: string[],
    options: { cwd: string; stdio: ["ignore", number, number]; detached: true },
  ) => DetachedChildProcess;
  isProcessAlive?: (pid: number) => boolean;
  readCmdline?: (pid: number) => string | undefined;
  hasProcFileSystem?: () => boolean;
  killProcess?: (pid: number, signal: NodeJS.Signals) => void;
  isGatewayHealthy?: (port: number) => Promise<boolean>;
  delay?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (message: string) => void;
}

export interface StopOpenHarmonyServiceOptions {
  /** start/restart 内部复用 stop 时不重复打印「未在运行」，避免 restart 输出重复噪音。 */
  silentWhenNotRunning?: boolean;
}

function defaultDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultIsProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function defaultReadCmdline(pid: number): string | undefined {
  try {
    // Linux 内核以 NUL 分隔参数；读取失败（进程不存在、权限不足）统一返回 undefined。
    return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
  } catch {
    return undefined;
  }
}

async function defaultIsGatewayHealthy(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`, {
      signal: AbortSignal.timeout(1_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** 校验 PID 是否属于本 Gateway 服务进程；ENOENT/EACCES 一律视为非本服务，严禁误杀。 */
export function isOpenHarmonyGatewayProcess(
  pid: number,
  dependencies: Pick<
    OpenHarmonyServiceDependencies,
    "isProcessAlive" | "readCmdline" | "hasProcFileSystem"
  > = {},
): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  const hasProcFileSystem = dependencies.hasProcFileSystem ?? (() => fs.existsSync("/proc"));
  const readCmdline = dependencies.readCmdline ?? defaultReadCmdline;
  if (hasProcFileSystem()) {
    const cmdline = readCmdline(pid);
    return cmdline !== undefined
      && (cmdline.includes("cli.js") || cmdline.includes("rcodex-gateway"));
  }
  // 无 /proc 环境降级为存活探测（无法校验身份）。
  return (dependencies.isProcessAlive ?? defaultIsProcessAlive)(pid);
}

type ServicePidEntry =
  | { kind: "missing" }
  | { kind: "invalid" }
  | { kind: "pid"; pid: number };

async function readServicePidFile(
  pidPath: string,
  dependencies: Required<OpenHarmonyServiceDependencies>,
): Promise<ServicePidEntry> {
  if (!dependencies.existsSync(pidPath)) {
    return { kind: "missing" };
  }
  let pidText = "";
  try {
    pidText = (await dependencies.readFile(pidPath)).trim();
  } catch {
    return { kind: "invalid" };
  }
  const pid = Number.parseInt(pidText, 10);
  return Number.isInteger(pid) && pid > 0 && String(pid) === pidText
    ? { kind: "pid", pid }
    : { kind: "invalid" };
}

function resolveDependencies(dependencies: OpenHarmonyServiceDependencies = {}): Required<OpenHarmonyServiceDependencies> {
  return {
    existsSync: dependencies.existsSync ?? ((candidate) => fs.existsSync(candidate)),
    statFile: dependencies.statFile ?? (async (filePath) => fs.promises.stat(filePath)),
    readFile: dependencies.readFile ?? (async (filePath) => fs.promises.readFile(filePath, "utf8")),
    writeFile: dependencies.writeFile
      ?? (async (filePath, content) => { await fs.promises.writeFile(filePath, content, "utf8"); }),
    renameFile: dependencies.renameFile
      ?? (async (fromPath, toPath) => { await fs.promises.rename(fromPath, toPath); }),
    removeFile: dependencies.removeFile
      ?? (async (filePath) => { await fs.promises.rm(filePath, { force: true }); }),
    makeDirectory: dependencies.makeDirectory
      ?? (async (directory) => { await fs.promises.mkdir(directory, { recursive: true }); }),
    openLogFile: dependencies.openLogFile ?? ((filePath) => fs.openSync(filePath, "a")),
    closeLogFile: dependencies.closeLogFile ?? ((fileDescriptor) => fs.closeSync(fileDescriptor)),
    spawnDetached: dependencies.spawnDetached
      ?? ((command, args, options) => spawn(command, args, options) as DetachedChildProcess),
    isProcessAlive: dependencies.isProcessAlive ?? defaultIsProcessAlive,
    readCmdline: dependencies.readCmdline ?? defaultReadCmdline,
    hasProcFileSystem: dependencies.hasProcFileSystem ?? (() => fs.existsSync("/proc")),
    killProcess: dependencies.killProcess ?? ((pid, signal) => process.kill(pid, signal)),
    isGatewayHealthy: dependencies.isGatewayHealthy ?? defaultIsGatewayHealthy,
    delay: dependencies.delay ?? defaultDelay,
    now: dependencies.now ?? Date.now,
    log: dependencies.log ?? console.log,
  };
}

/** 等待进程退出；超时返回 false。轮询节奏 150ms，上限由 timeoutMs 控制。 */
async function waitForProcessExit(
  pid: number,
  timeoutMs: number,
  pollIntervalMs: number,
  dependencies: Required<OpenHarmonyServiceDependencies>,
): Promise<boolean> {
  const deadline = dependencies.now() + timeoutMs;
  while (true) {
    if (!dependencies.isProcessAlive(pid)) {
      return true;
    }
    if (dependencies.now() >= deadline) {
      return false;
    }
    await dependencies.delay(pollIntervalMs);
  }
}

/** 轮询进程存活与 /healthz 就绪；进程提前退出或超时返回 false。 */
async function waitForServiceReady(
  pid: number,
  port: number,
  timeoutMs: number,
  pollIntervalMs: number,
  dependencies: Required<OpenHarmonyServiceDependencies>,
): Promise<boolean> {
  const deadline = dependencies.now() + timeoutMs;
  while (true) {
    if (!dependencies.isProcessAlive(pid)) {
      return false;
    }
    if (await dependencies.isGatewayHealthy(port)) {
      return true;
    }
    if (dependencies.now() >= deadline) {
      return false;
    }
    await dependencies.delay(pollIntervalMs);
  }
}

export async function stopOpenHarmonyService(
  context: OpenHarmonyServiceContext,
  dependencies: OpenHarmonyServiceDependencies = {},
  options: StopOpenHarmonyServiceOptions = {},
): Promise<void> {
  const deps = resolveDependencies(dependencies);
  const entry = await readServicePidFile(context.pidPath, deps);
  if (entry.kind === "missing") {
    if (!options.silentWhenNotRunning) {
      deps.log("OpenHarmony 后台服务未在运行。");
    }
    return;
  }
  if (entry.kind === "invalid") {
    await deps.removeFile(context.pidPath);
    if (!options.silentWhenNotRunning) {
      deps.log("OpenHarmony 后台服务 PID 文件无效，已清理。");
    }
    return;
  }
  const pid = entry.pid;
  // 身份校验：PID 指向无关进程时只清理 PID 文件，绝不发送任何信号。
  if (!isOpenHarmonyGatewayProcess(pid, deps)) {
    await deps.removeFile(context.pidPath);
    deps.log(`OpenHarmony 后台服务 PID 文件指向无关进程（PID ${pid}），已清理，未发送停止信号。`);
    return;
  }
  deps.killProcess(pid, "SIGTERM");
  const stoppedGracefully = await waitForProcessExit(
    pid,
    OPENHARMONY_STOP_TIMEOUT_MS,
    OPENHARMONY_STOP_POLL_INTERVAL_MS,
    deps,
  );
  if (stoppedGracefully) {
    deps.log(`OpenHarmony 后台服务已停止（PID ${pid}）。`);
  } else {
    deps.killProcess(pid, "SIGKILL");
    const stoppedForcibly = await waitForProcessExit(
      pid,
      OPENHARMONY_KILL_GRACE_MS,
      OPENHARMONY_STOP_POLL_INTERVAL_MS,
      deps,
    );
    if (!stoppedForcibly) {
      // 无法停止时保留 PID 文件，便于下次重试或人工排查。
      throw new Error(`OpenHarmony 后台服务进程（PID ${pid}）未能停止，请检查系统状态后重试。`);
    }
    deps.log(`OpenHarmony 后台服务已强制停止（PID ${pid}）。`);
  }
  // 确认进程退出后才删除 PID 文件。
  await deps.removeFile(context.pidPath);
}

export async function startOpenHarmonyService(
  context: OpenHarmonyServiceContext,
  dependencies: OpenHarmonyServiceDependencies = {},
): Promise<void> {
  const deps = resolveDependencies(dependencies);
  // 先完成旧进程停止并等待退出，确保端口释放后再拉起新进程，规避 EADDRINUSE 竞态。
  await stopOpenHarmonyService(context, deps, { silentWhenNotRunning: true });

  await deps.makeDirectory(path.dirname(context.logPath));
  // 日志超过上限时轮转保留一个 .1 备份，控制磁盘占用。
  if (deps.existsSync(context.logPath)) {
    const stats = await deps.statFile(context.logPath);
    if (stats.size >= OPENHARMONY_LOG_MAX_BYTES) {
      await deps.removeFile(`${context.logPath}.1`);
      await deps.renameFile(context.logPath, `${context.logPath}.1`);
    }
  }

  const logFile = deps.openLogFile(context.logPath);
  let child: DetachedChildProcess;
  try {
    // 与 Linux/macOS/Windows 一致以 service run 启动，由 CLI 在前台托管 Gateway 进程。
    child = deps.spawnDetached(context.nodePath, [context.cliPath, "service", "run"], {
      cwd: context.homeDirectory,
      stdio: ["ignore", logFile, logFile],
      detached: true,
    });
  } finally {
    deps.closeLogFile(logFile);
  }
  const pid = child.pid;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
    throw new Error(`OpenHarmony 后台服务启动失败：无法获取新进程 PID，详情查看 ${context.logPath}`);
  }
  child.unref();
  await deps.writeFile(context.pidPath, `${pid}\n`);

  const ready = await waitForServiceReady(
    pid,
    context.port,
    OPENHARMONY_START_TIMEOUT_MS,
    OPENHARMONY_START_POLL_INTERVAL_MS,
    deps,
  );
  if (!ready) {
    // 进程提前退出或就绪超时：清理无效 PID 文件并显式失败，避免留下假运行状态。
    await deps.removeFile(context.pidPath);
    throw new Error(`OpenHarmony 后台服务启动超时或进程提前退出（PID ${pid}），详情查看 ${context.logPath}`);
  }
  deps.log(`OpenHarmony 后台服务已启动（PID ${pid}），日志: ${context.logPath}`);
  deps.log("鸿蒙 PC 上请将终端最小化。关闭最后一个终端窗口或清理终端应用会停止 Gateway。");
}

export async function statusOpenHarmonyService(
  context: OpenHarmonyServiceContext,
  dependencies: OpenHarmonyServiceDependencies = {},
): Promise<void> {
  const deps = resolveDependencies(dependencies);
  const entry = await readServicePidFile(context.pidPath, deps);
  if (entry.kind === "missing") {
    deps.log("OpenHarmony 后台服务未在运行（PID 文件不存在）。");
    throw new Error("OpenHarmony 后台服务未在运行。");
  }
  if (entry.kind === "invalid") {
    await deps.removeFile(context.pidPath);
    deps.log("OpenHarmony 后台服务状态异常（PID 文件无效，已清理）。");
    throw new Error("OpenHarmony 后台服务 PID 文件无效。");
  }
  const pid = entry.pid;
  if (!isOpenHarmonyGatewayProcess(pid, deps)) {
    await deps.removeFile(context.pidPath);
    deps.log(`OpenHarmony 后台服务未在运行（PID 文件指向 ${pid}，进程已退出或非本服务，已清理）。`);
    throw new Error("OpenHarmony 后台服务未在运行。");
  }
  if (!(await deps.isGatewayHealthy(context.port))) {
    deps.log(`OpenHarmony 后台服务进程存在（PID ${pid}）但 /healthz 未就绪（端口 ${context.port}）。`);
    throw new Error(`OpenHarmony 后台服务健康检查失败（端口 ${context.port}），详情查看 ${context.logPath}`);
  }
  deps.log(`OpenHarmony 后台服务运行中（PID ${pid}），健康检查正常。`);
}
