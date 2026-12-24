import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { type ChildProcess, type spawn } from "node:child_process";
import type { query as ClaudeSdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { spawnPlatformCommand, type PlatformSpawn } from "./platform-command.js";

export const CLAUDE_SDK_PACKAGE_NAME = "@anthropic-ai/claude-agent-sdk";
export const CLAUDE_SDK_RECOMMENDED_VERSION = "0.3.311";
const DEFAULT_INSTALL_TIMEOUT_MS = 5 * 60 * 1_000;
const LATEST_VERSION_TTL_MS = 10 * 60 * 1_000;

const validVersion = (value: unknown): value is string =>
  typeof value === "string" && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(value);

export interface ManagedClaudeSdkEntry {
  entryPath: string;
  version: string;
  source: "managed" | "bundled";
}

export interface ClaudeRuntimeInstallerOptions {
  spawnCommand?: typeof spawn;
  installTimeoutMs?: number;
  now?: () => number;
  loadModule?: (entryPath: string) => Promise<{ query: typeof ClaudeSdkQuery }>;
}

export class ClaudeRuntimeNotInstalledError extends Error {
  readonly code = "claude_runtime_not_installed";

  constructor(
    message = "未启用 Claude Code 运行时。请在 Console 的 Provider 页面一键安装，或运行 `rcodex-gateway runtime install claude-code`。",
  ) {
    super(message);
    this.name = "ClaudeRuntimeNotInstalledError";
  }
}

const require = createRequire(import.meta.url);

function resolveSdkEntryInPackageDir(packageDir: string, expectedVersion?: string): { entryPath: string; version: string } | undefined {
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageDir, "package.json"), "utf8"),
    ) as { name?: unknown; version?: unknown; main?: unknown; exports?: unknown };
    if (manifest.name !== CLAUDE_SDK_PACKAGE_NAME || !validVersion(manifest.version)) return undefined;
    if (expectedVersion && manifest.version !== expectedVersion) return undefined;

    const rootExport =
      manifest.exports && typeof manifest.exports === "object" && !Array.isArray(manifest.exports)
        ? (manifest.exports as Record<string, unknown>)["."]
        : undefined;
    const candidate =
      typeof rootExport === "string"
        ? rootExport
        : rootExport && typeof rootExport === "object" && !Array.isArray(rootExport)
          ? ((rootExport as Record<string, unknown>).import ?? (rootExport as Record<string, unknown>).default)
          : manifest.main;
    if (typeof candidate !== "string" || !candidate.trim()) return undefined;
    const entryPath = path.resolve(packageDir, candidate);
    if (!fs.existsSync(entryPath)) return undefined;
    return { entryPath, version: manifest.version };
  } catch {
    return undefined;
  }
}

function findBundledClaudeSdkEntrySync(): ManagedClaudeSdkEntry | undefined {
  try {
    const pkgPath = require.resolve(`${CLAUDE_SDK_PACKAGE_NAME}/package.json`);
    const resolved = resolveSdkEntryInPackageDir(path.dirname(pkgPath));
    return resolved ? { ...resolved, source: "bundled" } : undefined;
  } catch {
    return undefined;
  }
}

export function findManagedClaudeSdkEntrySync(runtimeDir: string): ManagedClaudeSdkEntry | undefined {
  if (!runtimeDir?.trim()) return undefined;
  try {
    const current = JSON.parse(
      fs.readFileSync(path.join(runtimeDir, "current.json"), "utf8"),
    ) as { version?: unknown };
    if (!validVersion(current.version)) return undefined;
    const packageDir = path.join(runtimeDir, "versions", current.version, "node_modules", "@anthropic-ai", "claude-agent-sdk");
    const resolved = resolveSdkEntryInPackageDir(packageDir, current.version);
    return resolved ? { ...resolved, source: "managed" } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Claude Code SDK 按需安装器：将 @anthropic-ai/claude-agent-sdk 放到用户级插件目录，
 * 避免将其随 Gateway npm 主包打包，并在首次使用时动态加载。
 */
export class ClaudeRuntimeInstaller {
  private installPromise: Promise<ManagedClaudeSdkEntry> | undefined;
  private latestVersionCache: { version: string; checkedAt: number } | undefined;

  constructor(
    readonly runtimeDir: string,
    private readonly options: ClaudeRuntimeInstallerOptions = {},
  ) {}

  onVersionChanged?: () => Promise<void>;

  get installing(): boolean {
    return Boolean(this.installPromise);
  }

  findInstalledSync(): ManagedClaudeSdkEntry | undefined {
    return findManagedClaudeSdkEntrySync(this.runtimeDir) ?? findBundledClaudeSdkEntrySync();
  }

  async isInstalled(): Promise<boolean> {
    return Boolean(this.findInstalledSync());
  }

  async loadQuery(): Promise<typeof ClaudeSdkQuery> {
    const entry = this.findInstalledSync();
    if (!entry) {
      throw new ClaudeRuntimeNotInstalledError();
    }
    const mod = this.options.loadModule
      ? await this.options.loadModule(entry.entryPath)
      : (await import(pathToFileURL(entry.entryPath).href) as { query?: typeof ClaudeSdkQuery });
    if (typeof mod?.query !== "function") {
      throw new Error("claude_runtime_install_invalid");
    }
    return mod.query;
  }

  async checkLatestVersion(force = false): Promise<string | undefined> {
    const now = this.options.now?.() ?? Date.now();
    if (!force && this.latestVersionCache && now - this.latestVersionCache.checkedAt < LATEST_VERSION_TTL_MS) {
      return this.latestVersionCache.version;
    }
    try {
      const raw = await this.runNpm(["view", `${CLAUDE_SDK_PACKAGE_NAME}@latest`, "version", "--json"], this.runtimeDir, true);
      const parsed = JSON.parse(raw.trim());
      if (validVersion(parsed)) {
        this.latestVersionCache = { version: parsed, checkedAt: now };
        return parsed;
      }
    } catch {
      // 离线时不阻断状态查询。
    }
    return this.latestVersionCache?.version;
  }

  async updateToLatest(): Promise<ManagedClaudeSdkEntry> {
    const latest = await this.checkLatestVersion(true);
    if (!latest) {
      throw new Error("claude_runtime_update_check_failed");
    }
    return this.ensureInstalled(latest);
  }

  ensureInstalled(version = CLAUDE_SDK_RECOMMENDED_VERSION): Promise<ManagedClaudeSdkEntry> {
    if (!validVersion(version)) {
      return Promise.reject(new Error("claude_runtime_install_invalid_version"));
    }
    if (this.installPromise) {
      return this.installPromise;
    }
    const promise = this.installVersion(version);
    this.installPromise = promise;
    void promise.then(
      () => { if (this.installPromise === promise) this.installPromise = undefined; },
      () => { if (this.installPromise === promise) this.installPromise = undefined; },
    );
    return promise;
  }

  async remove(): Promise<boolean> {
    if (this.installPromise) {
      throw new Error("claude_runtime_install_in_progress");
    }
    const existed = Boolean(findManagedClaudeSdkEntrySync(this.runtimeDir));
    await rm(path.join(this.runtimeDir, "current.json"), { force: true });
    await rm(path.join(this.runtimeDir, "versions"), { recursive: true, force: true });
    return existed;
  }

  private async installVersion(version: string): Promise<ManagedClaudeSdkEntry> {
    const existing = findManagedClaudeSdkEntrySync(this.runtimeDir);
    if (existing && existing.version === version) return existing;

    const versionsDir = path.join(this.runtimeDir, "versions");
    const targetDir = path.join(versionsDir, version);
    const stagingDir = path.join(versionsDir, `.${version}.staging-${randomUUID()}`);
    let promoted = false;
    try {
      await mkdir(stagingDir, { recursive: true });
      await writeFile(
        path.join(stagingDir, "package.json"),
        JSON.stringify({ name: "rcodex-claude-runtime", private: true, type: "module" }, null, 2),
      );
      await this.runNpm(
        ["install", "--no-save", "--package-lock=false", "--no-audit", "--no-fund", `${CLAUDE_SDK_PACKAGE_NAME}@${version}`],
        stagingDir,
      );
      const stagedPkgDir = path.join(stagingDir, "node_modules", "@anthropic-ai", "claude-agent-sdk");
      if (!resolveSdkEntryInPackageDir(stagedPkgDir, version)) {
        throw new Error("claude_runtime_install_invalid");
      }
      await rm(targetDir, { recursive: true, force: true });
      await rename(stagingDir, targetDir);
      promoted = true;

      const installed = resolveSdkEntryInPackageDir(
        path.join(targetDir, "node_modules", "@anthropic-ai", "claude-agent-sdk"),
        version,
      );
      if (!installed) throw new Error("claude_runtime_install_invalid");
      await this.writeCurrentVersion(version);
      return { ...installed, source: "managed" };
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("claude_runtime_")) throw error;
      throw new Error("claude_runtime_install_failed", { cause: error });
    } finally {
      if (!promoted) await rm(stagingDir, { recursive: true, force: true });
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
      throw new Error("claude_runtime_install_failed", { cause: error });
    }

    let output = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      if (capture) output = (output + chunk.toString("utf8")).slice(0, 4096);
    });
    child.stderr?.on("data", () => undefined);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(new Error("claude_runtime_install_failed"));
      }, this.options.installTimeoutMs ?? DEFAULT_INSTALL_TIMEOUT_MS);

      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error("claude_runtime_install_failed", { cause: error }));
      });
      child.once("exit", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error("claude_runtime_install_failed"));
      });
    });
    return output;
  }
}

let defaultClaudeInstaller: ClaudeRuntimeInstaller | undefined;

export function setDefaultClaudeRuntimeInstaller(installer: ClaudeRuntimeInstaller): void {
  defaultClaudeInstaller = installer;
}

export async function loadDefaultClaudeAgentSdkQuery(): Promise<typeof ClaudeSdkQuery> {
  if (defaultClaudeInstaller) {
    return defaultClaudeInstaller.loadQuery();
  }
  const bundled = findBundledClaudeSdkEntrySync();
  if (!bundled) {
    throw new ClaudeRuntimeNotInstalledError();
  }
  const mod = await import(pathToFileURL(bundled.entryPath).href) as { query?: typeof ClaudeSdkQuery };
  if (typeof mod?.query !== "function") {
    throw new Error("claude_runtime_install_invalid");
  }
  return mod.query;
}
