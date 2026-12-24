import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFile, type ChildProcess, type spawn } from "node:child_process";
import { spawnPlatformCommand, type PlatformSpawn } from "./platform-command.js";

export const CODEX_PACKAGE_NAME = "@openai/codex";
export const CODEX_RECOMMENDED_VERSION = "0.169.0";
const DEFAULT_INSTALL_TIMEOUT_MS = 5 * 60 * 1_000;
const VERSION_PROBE_TIMEOUT_MS = 4_000;
const LATEST_VERSION_TTL_MS = 10 * 60 * 1_000;
const MAX_NPM_ERROR_TAIL_BYTES = 1024;
const MAX_NPM_SUMMARY_CHARS = 400;

export class CodexRuntimeInstallerError extends Error {
  readonly detail?: string;

  constructor(code: string, detail?: string, options?: ErrorOptions) {
    super(code, options);
    this.name = "CodexRuntimeInstallerError";
    if (detail) this.detail = detail;
  }
}

function appendBoundedTail(current: string, chunk: Buffer | string, maxBytes = MAX_NPM_ERROR_TAIL_BYTES): string {
  const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
  if (!text) return current;
  let combined = current + text;
  if (Buffer.byteLength(combined, "utf8") <= maxBytes) {
    return combined;
  }
  combined = combined.slice(-maxBytes);
  while (combined.length > 0 && Buffer.byteLength(combined, "utf8") > maxBytes) {
    combined = combined.slice(1);
  }
  return combined;
}

/** 脱敏 npm 错误输出中的 token、密码、授权头与 URL 凭据，并收敛为单行可读摘要。 */
export function sanitizeCodexInstallerOutput(raw: string): string {
  if (!raw) return "";
  const cleaned = raw
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ")
    // URL 中的 user:pass@ 或 token@ 凭据
    .replace(/(https?:\/\/)([^\s/@:]+(?::[^\s/@]*)?)@/gi, "$1***@")
    // URL query 参数中的敏感凭据
    .replace(/([?&](?:token|auth|password|passwd|secret|key|api_?key|access_token|signature|sig)=)[^&\s"'`]+/gi, "$1***")
    // HTTP Authorization / Bearer / Basic 头
    .replace(/(authorization\s*[:=]\s*(?:bearer|basic|token)?\s*)([^\s,;]+)/gi, "$1***")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, "$1 ***")
    // npmrc / 环境变量 / CLI 键值形式的敏感凭据
    .replace(/(\b_?(?:auth(?:Token)?|password|passwd|token|secret|api_?key|access_token)\s*[:=]\s*["']?)[^\s"'`;,&]+(["']?)/gi, "$1***$2")
    // 常见明文令牌前缀
    .replace(/\b(?:npm_[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,})\b/g, "***");

  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return "";
  const errorLines = lines.filter((line) =>
    /(?:^npm (?:ERR!|error)|error:|E[A-Z]{3,}|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENOTFOUND|401|403|404|5\d\d)/i.test(line),
  );
  const picked = (errorLines.length > 0 ? errorLines : lines).slice(-4).join(" | ");
  if (picked.length <= MAX_NPM_SUMMARY_CHARS) return picked;
  return `...${picked.slice(-(MAX_NPM_SUMMARY_CHARS - 3))}`;
}

// 官方 @openai/codex 只分发 darwin/linux/win32 原生二进制，以下平台没有官方支持，
// 必须使用社区适配版（例如鸿蒙使用 harmonybrew 安装的 codex），禁止 Gateway 托管安装官方包。
// 鸿蒙平台标识不在 Node 的 Platform 联合类型里，这里用 string 集合承载。
const CODEX_INSTALL_UNSUPPORTED_PLATFORMS = new Set<string>(["openharmony"]);

export const CODEX_PLATFORM_UNSUPPORTED_MESSAGE =
  "Codex 官方运行时暂不支持当前系统（鸿蒙）。请使用鸿蒙社区适配版 Codex（例如通过 harmonybrew 安装并更新），Gateway 不提供在线安装与更新。";

export function isCodexInstallUnsupportedPlatform(
  platform: NodeJS.Platform = process.platform,
): boolean {
  return CODEX_INSTALL_UNSUPPORTED_PLATFORMS.has(platform);
}

const validVersion = (value: unknown): value is string =>
  typeof value === "string" && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(value);

export function parseCliVersionOutput(raw: string): string | undefined {
  const match = raw.match(/(?:^|[^\w.])v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)\b/i);
  return match?.[1];
}

export function probeCodexCliVersion(
  executable: string,
  argumentPrefix: readonly string[] = [],
  timeoutMs = VERSION_PROBE_TIMEOUT_MS,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      executable,
      [...argumentPrefix, "--version"],
      { timeout: timeoutMs, maxBuffer: 64 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          resolve(undefined);
          return;
        }
        resolve(parseCliVersionOutput(`${stdout}\n${stderr}`));
      },
    );
  });
}

export interface ManagedCodexEntry {
  cliPath: string;
  version: string;
}

export interface CodexRuntimeInstallerOptions {
  spawnCommand?: typeof spawn;
  installTimeoutMs?: number;
  now?: () => number;
  /** 覆盖平台判断，默认 process.platform；测试与特殊环境可注入。 */
  platform?: NodeJS.Platform;
}

interface PackageManifest {
  name?: unknown;
  version?: unknown;
  bin?: string | Record<string, unknown>;
}

/**
 * 同步读取 Gateway 托管目录中已安装的 @openai/codex 入口，供配置加载与按需解析复用。
 * 官方包不支持的平台（如鸿蒙）直接返回 undefined，让解析链回退到系统 PATH 中的社区适配版，
 * 避免历史上误装的官方托管版本持续遮蔽可用的社区版。
 */
export function findManagedCodexCliEntrySync(
  runtimeDir: string,
  platform: NodeJS.Platform = process.platform,
): ManagedCodexEntry | undefined {
  if (!runtimeDir?.trim()) return undefined;
  if (isCodexInstallUnsupportedPlatform(platform)) return undefined;
  try {
    const currentPath = path.join(runtimeDir, "current.json");
    const current = JSON.parse(fs.readFileSync(currentPath, "utf8")) as { version?: unknown };
    if (!validVersion(current.version)) return undefined;
    const versionDir = path.join(runtimeDir, "versions", current.version);
    return resolveCodexBinInRootSync(versionDir, current.version);
  } catch {
    return undefined;
  }
}

function resolveCodexBinInRootSync(rootDirectory: string, expectedVersion?: string): ManagedCodexEntry | undefined {
  try {
    const packageDir = path.join(rootDirectory, "node_modules", "@openai", "codex");
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageDir, "package.json"), "utf8"),
    ) as PackageManifest;
    if (manifest.name !== CODEX_PACKAGE_NAME || !validVersion(manifest.version)) {
      return undefined;
    }
    if (expectedVersion && manifest.version !== expectedVersion) {
      return undefined;
    }
    const configuredBin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.codex;
    if (typeof configuredBin !== "string" || !configuredBin.trim()) {
      return undefined;
    }
    const cliPath = path.resolve(packageDir, configuredBin);
    if (!fs.existsSync(cliPath)) {
      return undefined;
    }
    return { cliPath, version: manifest.version };
  } catch {
    return undefined;
  }
}

/**
 * Codex 可选运行时安装器：按需将 @openai/codex 安装到用户级插件目录，
 * 与 Gateway npm 主包解耦，避免主包升级覆盖或强迫未使用的用户下载大体积二进制。
 */
export class CodexRuntimeInstaller {
  private installPromise: Promise<ManagedCodexEntry> | undefined;
  private latestVersionCache: { version: string; checkedAt: number } | undefined;

  constructor(
    readonly runtimeDir: string,
    private readonly options: CodexRuntimeInstallerOptions = {},
  ) {}

  onVersionChanged?: () => Promise<void>;

  get installing(): boolean {
    return Boolean(this.installPromise);
  }

  /** 当前环境是否为官方 @openai/codex 不支持的平台（鸿蒙等）。 */
  get platformInstallUnsupported(): boolean {
    return isCodexInstallUnsupportedPlatform(this.options.platform ?? process.platform);
  }

  /** 托管目录是否残留安装内容（如不支持平台上历史误装的版本），供卸载入口判断。 */
  hasManagedContentSync(): boolean {
    try {
      fs.statSync(path.join(this.runtimeDir, "current.json"));
      return true;
    } catch {
      return false;
    }
  }

  findInstalledSync(): ManagedCodexEntry | undefined {
    return findManagedCodexCliEntrySync(this.runtimeDir, this.options.platform ?? process.platform);
  }

  async isInstalled(): Promise<boolean> {
    return Boolean(this.findInstalledSync());
  }

  /** 查询 npm 上 @openai/codex 最新版本（默认缓存 10 分钟，避免频繁联网）。 */
  async checkLatestVersion(force = false): Promise<string | undefined> {
    if (this.platformInstallUnsupported) return undefined;
    const result = await this.fetchLatestVersion(force);
    return result.version ?? this.latestVersionCache?.version;
  }

  /** 在 Gateway 内一键更新托管版 Codex 到 npm 最新版本。 */
  async updateToLatest(): Promise<ManagedCodexEntry> {
    // 直接调用更新接口也要先判断平台，避免离线时误报 npm 查询失败。
    if (this.platformInstallUnsupported) throw new Error("codex_install_platform_unsupported");
    const result = await this.fetchLatestVersion(true);
    if (!result.version) {
      throw new CodexRuntimeInstallerError("codex_update_check_failed", result.errorDetail);
    }
    return this.ensureInstalled(result.version);
  }

  private async fetchLatestVersion(
    force = false,
  ): Promise<{ version?: string; errorDetail?: string }> {
    const now = this.options.now?.() ?? Date.now();
    if (!force && this.latestVersionCache && now - this.latestVersionCache.checkedAt < LATEST_VERSION_TTL_MS) {
      return { version: this.latestVersionCache.version };
    }
    try {
      const raw = await this.runNpm(["view", `${CODEX_PACKAGE_NAME}@latest`, "version", "--json"], this.runtimeDir, true);
      const parsed = JSON.parse(raw.trim());
      if (validVersion(parsed)) {
        this.latestVersionCache = { version: parsed, checkedAt: now };
        return { version: parsed };
      }
      return { errorDetail: "npm 返回版本号格式无效" };
    } catch (error) {
      const detail = error instanceof CodexRuntimeInstallerError
        ? error.detail
        : error instanceof Error
          ? sanitizeCodexInstallerOutput(error.message)
          : undefined;
      return { errorDetail: detail };
    }
  }

  /**
   * 按需安装指定版本（默认 Gateway 验收版本）的 @openai/codex。
   * 使用单飞锁与临时目录原子切换，防止并发重复安装或半成品污染。
   */
  ensureInstalled(version = CODEX_RECOMMENDED_VERSION): Promise<ManagedCodexEntry> {
    if (!validVersion(version)) {
      return Promise.reject(new Error("codex_install_invalid_version"));
    }
    // 鸿蒙等平台没有官方原生二进制，npm 安装必然产出不可运行的运行时，直接拒绝并提示社区版。
    if (this.platformInstallUnsupported) {
      return Promise.reject(new Error("codex_install_platform_unsupported"));
    }
    if (this.installPromise) {
      return this.installPromise;
    }
    const promise = this.installVersion(version);
    this.installPromise = promise;
    void promise.then(
      () => this.clearInstallPromise(promise),
      () => this.clearInstallPromise(promise),
    );
    return promise;
  }

  /** 卸载托管目录中的 Codex 运行时以释放磁盘空间。 */
  async remove(): Promise<boolean> {
    if (this.installPromise) {
      throw new Error("codex_install_in_progress");
    }
    const existed = Boolean(this.findInstalledSync());
    await rm(path.join(this.runtimeDir, "current.json"), { force: true });
    await rm(path.join(this.runtimeDir, "versions"), { recursive: true, force: true });
    return existed;
  }

  private clearInstallPromise(promise: Promise<ManagedCodexEntry>): void {
    if (this.installPromise === promise) {
      this.installPromise = undefined;
    }
  }

  private async installVersion(version: string): Promise<ManagedCodexEntry> {
    const existing = this.findInstalledSync();
    if (existing && existing.version === version) {
      return existing;
    }

    const versionsDir = path.join(this.runtimeDir, "versions");
    const targetDir = path.join(versionsDir, version);
    const alreadyInVersionDir = resolveCodexBinInRootSync(targetDir, version);
    if (alreadyInVersionDir) {
      await this.writeCurrentVersion(version);
      return alreadyInVersionDir;
    }

    const stagingDir = path.join(versionsDir, `.${version}.staging-${randomUUID()}`);
    let promoted = false;
    try {
      await mkdir(stagingDir, { recursive: true });
      await writeFile(
        path.join(stagingDir, "package.json"),
        JSON.stringify({ name: "rcodex-codex-runtime", private: true, type: "module" }, null, 2),
      );
      await this.runNpm(
        ["install", "--no-save", "--package-lock=false", "--no-audit", "--no-fund", `${CODEX_PACKAGE_NAME}@${version}`],
        stagingDir,
      );
      const stagedEntry = resolveCodexBinInRootSync(stagingDir, version);
      if (!stagedEntry) {
        throw new Error("codex_install_invalid");
      }
      await rm(targetDir, { recursive: true, force: true });
      await rename(stagingDir, targetDir);
      promoted = true;

      const installed = resolveCodexBinInRootSync(targetDir, version);
      if (!installed) {
        throw new Error("codex_install_invalid");
      }
      await this.writeCurrentVersion(version);
      return installed;
    } catch (error) {
      if (
        error instanceof Error
        && (error.message === "codex_install_failed" || error.message === "codex_install_invalid")
      ) {
        throw error;
      }
      const detail = error instanceof Error ? sanitizeCodexInstallerOutput(error.message) : undefined;
      throw new CodexRuntimeInstallerError("codex_install_failed", detail, { cause: error });
    } finally {
      if (!promoted) {
        await rm(stagingDir, { recursive: true, force: true });
      }
    }
  }

  private async writeCurrentVersion(version: string): Promise<void> {
    await mkdir(this.runtimeDir, { recursive: true });
    const now = this.options.now?.() ?? Date.now();
    const temporary = path.join(this.runtimeDir, `.current-${randomUUID()}.json`);
    try {
      await writeFile(temporary, JSON.stringify({ version, installedAt: now }), { mode: 0o600 });
      await rename(temporary, path.join(this.runtimeDir, "current.json"));
      try {
        await this.onVersionChanged?.();
      } catch (error) {
        console.warn("[runtime] 旧版本裁剪失败", (error as NodeJS.ErrnoException).code);
      }
    } finally {
      await rm(temporary, { force: true });
    }
  }

  private async runNpm(args: string[], cwd: string, capture = false): Promise<string> {
    await mkdir(cwd, { recursive: true });
    const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
    let child: ChildProcess;
    try {
      child = spawnPlatformCommand(
        npmCommand,
        args,
        {
          cwd,
          env: { ...process.env, npm_config_update_notifier: "false" },
          stdio: ["ignore", "pipe", "pipe"],
        },
        this.options.spawnCommand as PlatformSpawn | undefined,
      );
    } catch (error) {
      const detail = error instanceof Error ? sanitizeCodexInstallerOutput(error.message) : undefined;
      throw new CodexRuntimeInstallerError("codex_install_failed", detail, { cause: error });
    }

    // 持续消费输出防止管道阻塞；仅保留最后 1KB 脱敏摘要用于故障排障，绝不透出明文凭据。
    let output = "";
    let stdoutTail = "";
    let stderrTail = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      if (capture) output = (output + chunk.toString("utf8")).slice(0, 4096);
      stdoutTail = appendBoundedTail(stdoutTail, chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrTail = appendBoundedTail(stderrTail, chunk);
    });

    const summarizeFailure = (prefix?: string): string | undefined => {
      const body = sanitizeCodexInstallerOutput(stderrTail || stdoutTail);
      if (prefix && body) return `${prefix} (${body})`;
      return body || prefix;
    };

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(new CodexRuntimeInstallerError("codex_install_failed", summarizeFailure("npm 命令执行超时")));
      }, this.options.installTimeoutMs ?? DEFAULT_INSTALL_TIMEOUT_MS);

      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const detail = summarizeFailure(sanitizeCodexInstallerOutput(error.message));
        reject(new CodexRuntimeInstallerError("codex_install_failed", detail, { cause: error }));
      });
      child.once("exit", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new CodexRuntimeInstallerError(
          "codex_install_failed",
          summarizeFailure(code !== null ? `npm 退出码 ${code}` : undefined),
        ));
      });
    });
    return output;
  }
}

export async function readManagedCodexVersion(runtimeDir: string): Promise<string | undefined> {
  try {
    const content = JSON.parse(await readFile(path.join(runtimeDir, "current.json"), "utf8")) as { version?: unknown };
    return validVersion(content.version) ? content.version : undefined;
  } catch {
    return undefined;
  }
}
