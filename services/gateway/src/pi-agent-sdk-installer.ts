import type { PiImageContent } from './pi-agent-input-context.js';
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { type ChildProcess, type spawn } from "node:child_process";
import { spawnPlatformCommand, type PlatformSpawn } from "./platform-command.js";
import {
  access,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const PI_AGENT_PACKAGE_NAME = "@earendil-works/pi-coding-agent";
export const PI_AGENT_PACKAGE_SPEC = `${PI_AGENT_PACKAGE_NAME}@latest`;
const UPDATE_CHECK_TTL_MS = 6 * 60 * 60 * 1_000;
const validVersion = (value: unknown): value is string => typeof value === "string"
  && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(value);

const DEFAULT_INSTALL_TIMEOUT_MS = 5 * 60 * 1_000;

export interface PiAgentSdkModule {
  resizeImage?: (bytes: Uint8Array, mimeType: string, options?: { maxWidth?: number; maxHeight?: number; maxBytes?: number }) => Promise<{ data: string; mimeType: string } | null>;
  createWriteToolDefinition?: import("./pi-agent-write-diff.js").PiWriteFactory["createWriteToolDefinition"];
  createAgentSession: (options: Record<string, unknown>) => Promise<{
    session: {
      subscribe: (listener: (event: any) => void) => () => void;
      prompt: (prompt: string, options?: { images?: PiImageContent[] }) => Promise<void>;
      steer?: (text: string, images?: PiImageContent[]) => Promise<"queued" | "handled">;
      followUp?: (text: string, images?: PiImageContent[]) => Promise<"queued" | "handled">;
      isStreaming?: boolean;
      dispose?: () => void;
      abort?: () => Promise<void>;
      bindExtensions?: (bindings: Record<string, unknown>) => Promise<void>;
      getAvailableThinkingLevels?: () => string[];
      thinkingLevel?: string;
    };
  }>;
  ModelRuntime: {
    create: (options?: Record<string, unknown>) => Promise<{
      registerProvider: (
        providerId: string,
        config: Record<string, unknown>,
      ) => void;
      setRuntimeApiKey: (providerId: string, apiKey: string) => Promise<void>;
      getModel: (providerId: string, modelId: string) => unknown;
      completeSimple?: (model: unknown, context: Record<string, unknown>, options: Record<string, unknown>) => Promise<{
        stopReason?: string; errorMessage?: string; content?: Array<{ type: string; text?: string }>;
      }>;
      getModels?: (providerId?: string) => readonly unknown[];
      refresh?: (options: Record<string, unknown>) => Promise<unknown>;
    }>;
  };
  SessionManager: {
    inMemory: (cwd?: string) => unknown;
    create?: (cwd: string, directory: string) => { getSessionFile(): string | undefined };
    open?: (file: string, directory?: string, cwd?: string) => unknown;
  };
  DefaultResourceLoader?: new (options: Record<string, unknown>) => { reload(): Promise<void> };
  SettingsManager?: { inMemory: (settings?: Record<string, unknown>) => unknown };
  InMemoryCredentialStore?: new () => unknown;
  getSupportedThinkingLevels?: (model: unknown) => string[];
}

// pi-ai 只导出 import 条件；按 SDK 最近的依赖定位，不锁定版本。
export async function resolvePiAiEntry(sdkEntry: string, subpath = "index"): Promise<string> {
  const require = createRequire(sdkEntry);
  for (const directory of require.resolve.paths("@earendil-works/pi-ai") ?? []) {
    const root = path.join(directory, "@earendil-works/pi-ai");
    try {
      const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
      if (manifest.name !== "@earendil-works/pi-ai" || !validVersion(manifest.version)) continue;
      return pathToFileURL(path.join(root, "dist", `${subpath}.js`)).href;
    } catch { /* 继续查找 SDK 的 npm hoist 路径。 */ }
  }
  throw new Error("pi_agent_install_invalid");
}

export interface PiAgentSdkInstallerOptions {
  spawnCommand?: typeof spawn;
  installTimeoutMs?: number;
  loadModule?: (entryPath: string) => Promise<PiAgentSdkModule>;
  now?: () => number;
}

interface PackageManifest {
  name?: unknown;
  version?: unknown;
  main?: unknown;
  exports?: unknown;
}

/**
 * PI Agent 是可选 Runtime。安装器把它放到用户级版本目录，避免 npm 同步
 * Gateway 主项目时把按需插件当成生产硬依赖清理掉。
 */
export class PiAgentSdkInstaller {
  private installPromise: Promise<string> | undefined;

  constructor(
    private readonly runtimeDir: string,
    private readonly options: PiAgentSdkInstallerOptions = {},
  ) {}

  async isInstalled(): Promise<boolean> {
    return Boolean(await this.findInstalledEntry());
  }

  async findInstalledPackageDirectory(): Promise<string | undefined> {
    const entryPath = await this.findInstalledEntry();
    return entryPath ? path.dirname(path.dirname(entryPath)) : undefined;
  }

  async load(): Promise<PiAgentSdkModule> {
    const entryPath = await this.ensureInstalled();
    return this.loadModule(entryPath);
  }

  /** 能力发现不允许安装依赖，也不创建 AgentSession。 */
  async loadInstalled(): Promise<PiAgentSdkModule | undefined> {
    const entryPath = await this.findInstalledEntry();
    if (!entryPath) return undefined;
    return this.loadModule(entryPath);
  }

  private loadModule(entryPath: string): Promise<PiAgentSdkModule> {
    if (this.options.loadModule) {
      return this.options.loadModule(entryPath);
    }
    return (async () => {
      const sdk = await import(pathToFileURL(entryPath).href);
      const ai = await import(await resolvePiAiEntry(entryPath));
      if (typeof sdk.createAgentSession !== "function" || typeof sdk.ModelRuntime?.create !== "function"
        || typeof sdk.SessionManager?.open !== "function" || typeof sdk.SessionManager?.create !== "function"
        || typeof sdk.DefaultResourceLoader !== "function" || typeof sdk.SettingsManager?.inMemory !== "function"
        || typeof ai.InMemoryCredentialStore !== "function"
        || typeof ai.getSupportedThinkingLevels !== "function") throw new Error("pi_agent_install_invalid");
      // 发现和执行共用同一 SDK 能力入口，防止执行路径遗漏默认档位校验。
      return { ...sdk, InMemoryCredentialStore: ai.InMemoryCredentialStore,
        getSupportedThinkingLevels: ai.getSupportedThinkingLevels } as PiAgentSdkModule;
    })();
  }

  private ensureInstalled(): Promise<string> {
    if (this.installPromise) {
      return this.installPromise;
    }

    const promise = this.installOrReuse();
    this.installPromise = promise;
    void promise.then(
      () => this.clearInstallPromise(promise),
      () => this.clearInstallPromise(promise),
    );
    return promise;
  }

  private clearInstallPromise(promise: Promise<string>): void {
    if (this.installPromise === promise) {
      this.installPromise = undefined;
    }
  }

  private async current(): Promise<{ version: string; checkedAt: number } | undefined> {
    try {
      const value = JSON.parse(await readFile(path.join(this.runtimeDir, "current.json"), "utf8"));
      return validVersion(value.version) && Number.isFinite(value.checkedAt) ? value : undefined;
    } catch { return undefined; }
  }

  private async installOrReuse(): Promise<string> {
    const current = await this.current();
    const now = this.options.now?.() ?? Date.now();
    const existingEntry = await this.findInstalledEntry();
    if (current && existingEntry && now >= current.checkedAt && now - current.checkedAt < UPDATE_CHECK_TTL_MS) return existingEntry;
    // 仅实际会话加载时检查 latest；健康检查和目录浏览永不联网。
    const version = JSON.parse(await this.runNpm(["view", PI_AGENT_PACKAGE_SPEC, "version", "--json"], this.runtimeDir, true));
    if (!validVersion(version)) throw new Error("pi_agent_install_invalid");
    const directory = this.versionDirectory(version);
    const entry = await this.findInstalledEntry(directory) ?? await this.installToVersionDirectory(version);
    await this.loadModule(entry);
    const temporary = path.join(this.runtimeDir, `.current-${randomUUID()}.json`);
    try {
      await writeFile(temporary, JSON.stringify({ version, checkedAt: now }), { mode: 0o600 });
      await rename(temporary, path.join(this.runtimeDir, "current.json"));
    } finally { await rm(temporary, { force: true }); }
    return entry;
  }

  private versionDirectory(version: string): string {
    return path.join(this.runtimeDir, "versions", version);
  }

  private packageDirectory(rootDirectory: string): string {
    return path.join(
      rootDirectory,
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
    );
  }

  private async findInstalledEntry(
    rootDirectory?: string,
  ): Promise<string | undefined> {
    try {
      if (!rootDirectory) {
        const current = await this.current();
        if (!current) return undefined;
        rootDirectory = this.versionDirectory(current.version);
      }
      const packageDirectory = this.packageDirectory(rootDirectory);
      const manifest = JSON.parse(
        await readFile(path.join(packageDirectory, "package.json"), "utf8"),
      ) as PackageManifest;
      if (
        manifest.name !== PI_AGENT_PACKAGE_NAME
        || !validVersion(manifest.version)
        || (!path.basename(rootDirectory).startsWith(".") && manifest.version !== path.basename(rootDirectory))
      ) {
        return undefined;
      }

      const entryPath = resolvePackageEntry(packageDirectory, manifest);
      if (!entryPath) {
        return undefined;
      }
      await access(entryPath);
      return entryPath;
    } catch {
      return undefined;
    }
  }

  private async installToVersionDirectory(version: string): Promise<string> {
    const versionsDirectory = path.join(this.runtimeDir, "versions");
    const versionDirectory = this.versionDirectory(version);
    const stagingDirectory = path.join(
      versionsDirectory,
      `.${version}.staging-${randomUUID()}`,
    );
    let promoted = false;

    try {
      await mkdir(stagingDirectory, { recursive: true });
      await writeFile(
        path.join(stagingDirectory, "package.json"),
        JSON.stringify(
          {
            name: "rcodex-pi-agent-runtime",
            private: true,
            type: "module",
          },
          null,
          2,
        ),
      );
      // version 是本次 latest 查询结果，只用于原子安装追溯，不是固定版本。
      await this.runNpm(["install", "--no-save", "--package-lock=false", "--no-audit", "--no-fund",
        `${PI_AGENT_PACKAGE_NAME}@${version}`], stagingDirectory);

      const stagingEntry = await this.findInstalledEntry(stagingDirectory);
      const stagingManifest = JSON.parse(await readFile(path.join(this.packageDirectory(stagingDirectory), "package.json"), "utf8"));
      if (!stagingEntry || stagingManifest.version !== version) {
        throw new Error("pi_agent_install_invalid");
      }

      // 先从临时目录加载一次，确认 npm 产物确实能被当前 Node 运行时使用。
      await this.loadModule(stagingEntry);
      await rm(versionDirectory, { recursive: true, force: true });
      await rename(stagingDirectory, versionDirectory);
      promoted = true;

      const installedEntry = await this.findInstalledEntry(versionDirectory);
      if (!installedEntry) {
        throw new Error("pi_agent_install_invalid");
      }
      return installedEntry;
    } catch (error) {
      if (
        error instanceof Error
        && (error.message === "pi_agent_install_failed"
          || error.message === "pi_agent_install_invalid")
      ) {
        throw error;
      }
      throw new Error("pi_agent_install_failed", { cause: error });
    } finally {
      if (!promoted) {
        await rm(stagingDirectory, { recursive: true, force: true });
      }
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
          env: {
            ...process.env,
            npm_config_update_notifier: "false",
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
        this.options.spawnCommand as PlatformSpawn | undefined,
      );
    } catch (error) {
      throw new Error("pi_agent_install_failed", { cause: error });
    }

    // 持续消费输出但不保存原文，避免 npm 日志或潜在凭据进入 Gateway 内存和日志。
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
        reject(new Error("pi_agent_install_failed"));
      }, capture ? 10_000 : this.options.installTimeoutMs ?? DEFAULT_INSTALL_TIMEOUT_MS);

      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };

      child.once("error", (error) => {
        finish(new Error("pi_agent_install_failed", { cause: error }));
      });
      child.once("exit", (code) => {
        if (code === 0) {
          finish();
        } else {
          finish(new Error("pi_agent_install_failed"));
        }
      });
    });
    return output;
  }
}

function resolvePackageEntry(
  packageDirectory: string,
  manifest: PackageManifest,
): string | undefined {
  const relativeEntry = resolveExportEntry(manifest.exports) ??
    (typeof manifest.main === "string" ? manifest.main : undefined);
  if (!relativeEntry) {
    return undefined;
  }

  const entryPath = path.resolve(packageDirectory, relativeEntry);
  const relativePath = path.relative(packageDirectory, entryPath);
  if (
    relativePath.startsWith(".." + path.sep)
    || relativePath === ".."
    || path.isAbsolute(relativePath)
  ) {
    return undefined;
  }
  return entryPath;
}

function resolveExportEntry(exportsValue: unknown): string | undefined {
  if (typeof exportsValue === "string") {
    return exportsValue;
  }
  if (!exportsValue || typeof exportsValue !== "object") {
    return undefined;
  }

  const root = (exportsValue as Record<string, unknown>)["."];
  if (typeof root === "string") {
    return root;
  }
  if (!root || typeof root !== "object") {
    return undefined;
  }

  const conditions = root as Record<string, unknown>;
  for (const condition of ["import", "default", "node"]) {
    if (typeof conditions[condition] === "string") {
      return conditions[condition] as string;
    }
  }
  return undefined;
}
