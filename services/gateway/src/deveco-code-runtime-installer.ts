import { applyGatewayProxyEnv } from "./network-proxy-service.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseCliVersionOutput } from "./codex-runtime-installer.js";
import { spawnPlatformCommand, type PlatformSpawn } from "./platform-command.js";

const VERSION_PROBE_TIMEOUT_MS = 4_000;
const VERSION_CACHE_TTL_MS = 2 * 60_000;
const VERSION_PROBE_MAX_BYTES = 64 * 1024;
const PROBE_ENV_KEYS = new Set(
  "PATH PATHEXT COMSPEC SYSTEMROOT HOME USERPROFILE HOMEDRIVE HOMEPATH APPDATA LOCALAPPDATA XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME XDG_STATE_HOME XDG_RUNTIME_DIR TEMP TMP TMPDIR LANG LC_ALL HTTPS_PROXY HTTP_PROXY ALL_PROXY NO_PROXY SSL_CERT_FILE NODE_EXTRA_CA_CERTS DEVECO_RUNTIME".split(" "),
);

/**
 * DevEco Code 在鸿蒙 HAP 沙箱内的内置 CLI 路径。
 * Gateway 与 DevEco Code 同沙箱运行时该路径可直接执行；其他平台回落到 PATH 探测。
 */
export const HAP_BUILTIN_DEVECO_COMMAND = "/data/storage/el2/base/haps/entry/files/deveco-code/deveco/bin/deveco";

export interface DevecoCodeRuntimeStatus {
  installed: boolean;
  source: "env" | "system" | "bundled" | "none";
  executable?: string;
  version?: string;
  displayCommand: string;
  installing: boolean;
}

export interface DevecoCodeRuntimeInstallerOptions {
  timeoutMs?: number;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  spawn?: PlatformSpawn;
  probeVersion?: (executable: string) => Promise<string | undefined>;
  now?: () => number;
}

function isExecutableFile(candidate: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return false;
    if (platform !== "win32") fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function filterProbeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // 探测版本时仅透传路径与运行时白名单变量，不向子进程泄露 Gateway 密钥或 Provider Token。
  return applyGatewayProxyEnv(Object.fromEntries(
    Object.entries(env).filter(([key, value]) => value !== undefined && PROBE_ENV_KEYS.has(key.toUpperCase())),
  ));
}

/** 解析顺序：显式配置（RCODEX_DEVECO_CODE_COMMAND）> PATH 探测 > HAP 内置路径常量（非 Windows）。 */
export function findDevecoCodeExecutable(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): { executable: string; source: "env" | "system" | "bundled" } | undefined {
  const separator = platform === "win32" ? ";" : ":";
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const searchDirs = (env.PATH ?? env.Path ?? "")
    .split(separator)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);

  const home = env.HOME || env.USERPROFILE || os.homedir();
  if (home) {
    searchDirs.push(
      pathApi.join(home, ".local", "bin"),
      pathApi.join(home, "bin"),
    );
    // 仅在鸿蒙补查用户工具目录，保持其他系统原有的命令解析顺序。
    if (String(platform) === "openharmony") {
      searchDirs.push(
        pathApi.join(home, "opt", "bin"),
        pathApi.join(home, ".harmonybrew", "bin"),
        pathApi.join(home, "npm", "bin"),
      );
    }
  }

  const configured = env.RCODEX_DEVECO_CODE_COMMAND?.trim();
  if (configured && configured.toLowerCase() !== "deveco") {
    // 显式指定路径时必须验证目标文件存在且可执行，避免把无效路径误判为已安装。
    const hasPathSeparator = configured.includes("/") || configured.includes("\\");
    if (hasPathSeparator) {
      return isExecutableFile(configured, platform)
        ? { executable: configured, source: "env" }
        : undefined;
    }
    for (const dir of searchDirs) {
      const candidate = pathApi.join(dir, configured);
      if (isExecutableFile(candidate, platform)) {
        return { executable: candidate, source: "env" };
      }
    }
    return undefined;
  }

  const candidates = platform === "win32"
    ? ["deveco.exe", "deveco.cmd", "deveco.bat", "deveco"]
    : ["deveco"];

  for (const dir of searchDirs) {
    for (const name of candidates) {
      const candidate = pathApi.join(dir, name);
      if (isExecutableFile(candidate, platform)) {
        return { executable: candidate, source: "system" };
      }
    }
  }

  // 鸿蒙 PC：DevEco Code 随 HAP 分发且通常不在服务进程 PATH 中，非 Windows 平台回退到沙箱内置路径。
  if (platform !== "win32" && isExecutableFile(HAP_BUILTIN_DEVECO_COMMAND, platform)) {
    return { executable: HAP_BUILTIN_DEVECO_COMMAND, source: "bundled" };
  }
  return undefined;
}

function defaultProbeDevecoVersion(
  executable: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  spawn?: PlatformSpawn,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    let settled = false;
    let totalBytes = 0;
    const chunks: Buffer[] = [];
    const finish = (value: string | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const child = spawnPlatformCommand(
      executable,
      ["--version"],
      { env: filterProbeEnv(env), stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
      spawn,
    );
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* 忽略已退出进程 */ }
      finish(undefined);
    }, timeoutMs);
    timer.unref?.();

    const collect = (chunk: Buffer | string) => {
      const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      const remaining = VERSION_PROBE_MAX_BYTES - totalBytes;
      if (remaining <= 0) return;
      chunks.push(buffer.subarray(0, remaining));
      totalBytes += Math.min(buffer.byteLength, remaining);
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    child.once("error", () => finish(undefined));
    child.once("close", (code) => {
      if (code !== 0) {
        finish(undefined);
        return;
      }
      finish(parseCliVersionOutput(Buffer.concat(chunks).toString("utf8")));
    });
  });
}

/**
 * DevEco Code CLI（deveco）运行时探测器：
 * CLI 随 DevEco Code HAP 分发，Gateway 不负责安装与更新，仅提供带缓存与并发去重的路径和版本探测。
 */
export class DevecoCodeRuntimeInstaller {
  private versionCache: { executable: string; version?: string; checkedAt: number } | undefined;
  private probeInFlight: { executable: string; promise: Promise<string | undefined> } | undefined;

  constructor(private readonly options: DevecoCodeRuntimeInstallerOptions = {}) {}

  get installing(): boolean {
    return false;
  }

  async getStatus(forceProbe = false): Promise<DevecoCodeRuntimeStatus> {
    const env = this.options.env ?? process.env;
    const platform = this.options.platform ?? process.platform;
    const found = findDevecoCodeExecutable(env, platform);
    if (!found) {
      return {
        installed: false,
        source: "none",
        displayCommand: "deveco (未安装)",
        installing: false,
      };
    }

    const now = this.options.now?.() ?? Date.now();
    const cacheValid = !forceProbe
      && this.versionCache?.executable === found.executable
      && now - this.versionCache.checkedAt < VERSION_CACHE_TTL_MS;

    let version: string | undefined;
    if (cacheValid) {
      version = this.versionCache?.version;
    } else if (!forceProbe && this.probeInFlight?.executable === found.executable) {
      version = await this.probeInFlight.promise;
    } else {
      const timeoutMs = this.options.timeoutMs ?? VERSION_PROBE_TIMEOUT_MS;
      const promise = (
        this.options.probeVersion
          ? this.options.probeVersion(found.executable)
          : defaultProbeDevecoVersion(found.executable, env, timeoutMs, this.options.spawn)
      ).then((probed) => {
        this.versionCache = {
          executable: found.executable,
          version: probed,
          checkedAt: this.options.now?.() ?? Date.now(),
        };
        return probed;
      });
      const entry = { executable: found.executable, promise };
      this.probeInFlight = entry;
      try {
        version = await promise;
      } finally {
        if (this.probeInFlight === entry) this.probeInFlight = undefined;
      }
    }

    return {
      installed: true,
      source: found.source,
      executable: found.executable,
      ...(version ? { version } : {}),
      displayCommand: version ? `deveco ${version}` : found.executable,
      installing: false,
    };
  }

  /** DevEco Code CLI 随 HAP 分发，Gateway 内不提供安装与更新。 */
  install(): Promise<DevecoCodeRuntimeStatus> {
    return Promise.reject(new Error("deveco_code_install_unsupported"));
  }

  update(): Promise<DevecoCodeRuntimeStatus> {
    return Promise.reject(new Error("deveco_code_install_unsupported"));
  }
}
