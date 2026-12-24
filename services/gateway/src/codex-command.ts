import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { findManagedCodexCliEntrySync, type ManagedCodexEntry } from "./codex-runtime-installer.js";

export type CodexRuntimeSource = "env" | "managed" | "bundled" | "system" | "none";

export interface ResolvedCodexCommand {
  executable: string;
  argumentPrefix: string[];
  displayCommand: string;
  bundled: boolean;
  available: boolean;
  source: CodexRuntimeSource;
  version?: string;
}

export interface CodexCommandConfig {
  codexCommand: string;
  codexCommandArgs?: readonly string[];
  codexCommandDisplay?: string;
  codexRuntimeAvailable?: boolean;
}

export interface CodexCommandInvocation {
  executable: string;
  args: string[];
  displayCommand: string;
}

export interface ResolveCodexCommandDependencies {
  nodePath?: string;
  codexRuntimeDir?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: NodeJS.ProcessEnv;
  resolveConfiguredCommand?: (configuredCommand: string) => string | undefined;
  resolveManagedEntry?: () => ManagedCodexEntry | undefined;
  resolveBundledCliPath?: () => string;
  findSystemCodex?: () => string | undefined;
  findAutoDiscoveredCodex?: () => string | undefined;
}

export class CodexNotInstalledError extends Error {
  readonly code = "codex_not_installed";

  constructor(
    message = "未启用 Codex 运行时。请在 Console 的 Provider 页面一键安装，或运行 `rcodex-gateway runtime install codex`（也可手动安装全局 `@openai/codex`）。",
  ) {
    super(message);
    this.name = "CodexNotInstalledError";
  }
}

const require = createRequire(import.meta.url);
let cachedBundledCodexCliPath: string | null | undefined;

export function resolveBundledCodexCliPath(): string {
  if (cachedBundledCodexCliPath) {
    return cachedBundledCodexCliPath;
  }
  if (cachedBundledCodexCliPath === null) {
    throw new Error("@openai/codex is not bundled.");
  }

  try {
    const packageJsonPath = require.resolve("@openai/codex/package.json");
    const packageJson = JSON.parse(
      fs.readFileSync(packageJsonPath, "utf8"),
    ) as {
      bin?: string | Record<string, unknown>;
    };
    const configuredBin =
      typeof packageJson.bin === "string"
        ? packageJson.bin
        : packageJson.bin?.codex;
    if (typeof configuredBin !== "string" || !configuredBin.trim()) {
      throw new Error("The installed @openai/codex package does not declare bin.codex.");
    }

    const cliPath = path.resolve(path.dirname(packageJsonPath), configuredBin);
    if (!fs.existsSync(cliPath)) {
      throw new Error(`The installed @openai/codex CLI entry does not exist: ${cliPath}`);
    }

    cachedBundledCodexCliPath = cliPath;
    return cliPath;
  } catch (error) {
    cachedBundledCodexCliPath = null;
    throw error;
  }
}

const AUTO_DISCOVERY_CACHE_TTL_MS = 10_000;
const MAX_AUTO_DISCOVERY_CACHE_ENTRIES = 8;
const MAX_VSCODE_EXTENSION_DIRS = 64;
const MAX_WARNED_INVALID_COMMANDS = 16;

const autoDiscoveryCache = new Map<string, { executable: string | undefined; expiresAt: number }>();
const warnedInvalidConfiguredCommands = new Set<string>();

export function invalidateCodexCommandDiscoveryCache(): void {
  autoDiscoveryCache.clear();
}

function warnInvalidConfiguredCodexCommand(command: string): void {
  if (warnedInvalidConfiguredCommands.has(command)) return;
  if (warnedInvalidConfiguredCommands.size >= MAX_WARNED_INVALID_COMMANDS) {
    const oldest = warnedInvalidConfiguredCommands.values().next().value;
    if (oldest !== undefined) warnedInvalidConfiguredCommands.delete(oldest);
  }
  warnedInvalidConfiguredCommands.add(command);
  console.warn(`[codex-command] 配置的 CODEX_COMMAND 无效或文件不存在，已自动回退探寻可用运行时: ${command}`);
}

function isExistingExecutableFile(
  candidate: string,
  platform: NodeJS.Platform,
): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return false;
    if (platform !== "win32") {
      fs.accessSync(candidate, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function isExecutablePathLike(
  command: string,
  platform: NodeJS.Platform,
): boolean {
  return (
    command.includes("/") ||
    command.includes("\\") ||
    (platform === "win32" && /^[a-zA-Z]:/.test(command))
  );
}

function findCommandInDirectories(
  directories: readonly string[],
  candidates: readonly string[],
  platform: NodeJS.Platform,
): string | undefined {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  for (const rawDir of directories) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, "$1");
    if (!dir) continue;
    for (const name of candidates) {
      const candidate = pathApi.join(dir, name);
      if (isExistingExecutableFile(candidate, platform)) {
        return candidate;
      }
    }
  }
  return undefined;
}

function windowsCommandCandidates(commandName: string): string[] {
  const ext = path.win32.extname(commandName);
  if (ext) {
    return [commandName];
  }
  return [`${commandName}.cmd`, `${commandName}.exe`, `${commandName}.bat`, commandName];
}

function resolveConfiguredCodexCommand(
  configuredCommand: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string | undefined {
  if (isExecutablePathLike(configuredCommand, platform)) {
    return isExistingExecutableFile(configuredCommand, platform)
      ? configuredCommand
      : undefined;
  }

  const pathValue = env.PATH ?? env.Path ?? "";
  if (!pathValue.trim()) return undefined;
  const separator = platform === "win32" ? ";" : ":";
  const candidates = platform === "win32"
    ? windowsCommandCandidates(configuredCommand)
    : [configuredCommand];
  return findCommandInDirectories(pathValue.split(separator), candidates, platform)
    ? configuredCommand
    : undefined;
}

function resolveDiscoveryHomeDirectory(env: NodeJS.ProcessEnv): string | undefined {
  if ("HOME" in env || "USERPROFILE" in env) {
    const configured = env.HOME?.trim() || env.USERPROFILE?.trim();
    return configured || undefined;
  }
  return os.homedir();
}

function parseExtensionVersionSegments(dirName: string): number[] {
  const match = dirName.match(/^openai\.chatgpt-(\d+(?:\.\d+)*)/i);
  if (!match?.[1]) return [];
  return match[1].split(".").map((part) => Number.parseInt(part, 10) || 0);
}

function compareExtensionDirsDesc(left: string, right: string): number {
  const a = parseExtensionVersionSegments(left);
  const b = parseExtensionVersionSegments(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (b[index] ?? 0) - (a[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return right.localeCompare(left);
}

function vsCodeExtensionBinarySubpaths(platform: NodeJS.Platform, arch: string): string[] {
  if (platform === "win32") {
    return arch === "arm64"
      ? [
          "bin/windows-arm64/codex.exe",
          "bin/windows-aarch64/codex.exe",
          "bin/windows-x86_64/codex.exe",
        ]
      : [
          "bin/windows-x86_64/codex.exe",
          "bin/windows-arm64/codex.exe",
          "bin/windows-aarch64/codex.exe",
        ];
  }
  if (platform === "darwin") {
    return arch === "arm64"
      ? [
          "bin/macos-aarch64/codex",
          "bin/macos-arm64/codex",
          "bin/macos-x86_64/codex",
        ]
      : [
          "bin/macos-x86_64/codex",
          "bin/macos-aarch64/codex",
          "bin/macos-arm64/codex",
        ];
  }
  return arch === "arm64"
    ? [
        "bin/linux-aarch64/codex",
        "bin/linux-arm64/codex",
        "bin/linux-x86_64/codex",
      ]
    : [
        "bin/linux-x86_64/codex",
        "bin/linux-aarch64/codex",
        "bin/linux-arm64/codex",
      ];
}

function findVsCodeExtensionCodex(
  home: string,
  platform: NodeJS.Platform,
  arch: string,
): string | undefined {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const subpaths = vsCodeExtensionBinarySubpaths(platform, arch);
  const extensionRoots = [
    pathApi.join(home, ".vscode", "extensions"),
    pathApi.join(home, ".vscode-insiders", "extensions"),
  ];

  for (const root of extensionRoots) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    // 限制单次扫描上限并按版本号倒序排列，优先命中最新扩展，避免遍历大量无关目录。
    const candidates = entries
      .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && /^openai\.chatgpt-/i.test(entry.name))
      .slice(0, MAX_VSCODE_EXTENSION_DIRS)
      .map((entry) => entry.name)
      .sort(compareExtensionDirsDesc);

    for (const dirName of candidates) {
      for (const rel of subpaths) {
        const candidate = pathApi.join(root, dirName, ...rel.split("/"));
        if (isExistingExecutableFile(candidate, platform)) {
          return candidate;
        }
      }
    }
  }
  return undefined;
}

/**
 * 在系统 PATH 中探测本机已安装的 codex 可执行文件，仅做本地文件系统检查，不拉起子进程。
 */
export function findSystemCodexInPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const pathValue = env.PATH ?? env.Path ?? "";
  if (!pathValue.trim()) return undefined;
  const separator = platform === "win32" ? ";" : ":";
  const candidates = platform === "win32"
    ? ["codex.cmd", "codex.exe", "codex.bat", "codex"]
    : ["codex"];
  return findCommandInDirectories(pathValue.split(separator), candidates, platform);
}

/**
 * 在服务进程 PATH 未包含用户安装目录或 VS Code 扩展更新路径时，自动探寻常见用户级安装位置。
 */
export function findAutoDiscoveredSystemCodex(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string | undefined {
  const home = resolveDiscoveryHomeDirectory(env);
  if (!home && !env.APPDATA?.trim() && !env.LOCALAPPDATA?.trim()) {
    return undefined;
  }

  const cacheKey = [
    platform,
    arch,
    home ?? "",
    env.APPDATA?.trim() ?? "",
    env.LOCALAPPDATA?.trim() ?? "",
  ].join("\0");
  const now = Date.now();
  const cached = autoDiscoveryCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    if (!cached.executable || isExistingExecutableFile(cached.executable, platform)) {
      return cached.executable;
    }
    autoDiscoveryCache.delete(cacheKey);
  }

  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const candidateDirs: string[] = [];
  if (platform === "win32") {
    if (env.APPDATA?.trim()) {
      candidateDirs.push(pathApi.join(env.APPDATA.trim(), "npm"));
    } else if (home) {
      candidateDirs.push(pathApi.join(home, "AppData", "Roaming", "npm"));
    }
    if (env.LOCALAPPDATA?.trim()) {
      candidateDirs.push(pathApi.join(env.LOCALAPPDATA.trim(), "Programs", "codex"));
    }
    if (home) {
      candidateDirs.push(pathApi.join(home, ".local", "bin"));
    }
  } else if (home) {
    candidateDirs.push(
      pathApi.join(home, ".npm-global", "bin"),
      pathApi.join(home, ".local", "bin"),
    );
    // 仅在鸿蒙补查用户工具目录，保持其他系统原有的命令解析顺序。
    if (String(platform) === "openharmony") {
      candidateDirs.push(
        pathApi.join(home, "opt", "bin"),
        pathApi.join(home, ".harmonybrew", "bin"),
        pathApi.join(home, "npm", "bin"),
        pathApi.join(home, "bin"),
      );
    }
  }

  const binaryNames = platform === "win32"
    ? ["codex.cmd", "codex.exe", "codex.bat", "codex"]
    : ["codex"];
  let discovered = findCommandInDirectories(candidateDirs, binaryNames, platform);
  if (!discovered && home) {
    discovered = findVsCodeExtensionCodex(home, platform, arch);
  }

  if (autoDiscoveryCache.size >= MAX_AUTO_DISCOVERY_CACHE_ENTRIES) {
    const oldestKey = autoDiscoveryCache.keys().next().value;
    if (oldestKey !== undefined) autoDiscoveryCache.delete(oldestKey);
  }
  autoDiscoveryCache.set(cacheKey, {
    executable: discovered,
    expiresAt: now + AUTO_DISCOVERY_CACHE_TTL_MS,
  });
  return discovered;
}

/**
 * 多来源解析 Codex CLI，未安装时优雅返回 available=false，不再阻断 Gateway 启动：
 * 1. 显式配置的 CODEX_COMMAND（校验存在性，失效时自动回退）；
 * 2. Gateway 托管目录（~/.rcodex/gateway/plugins/codex）；
 * 3. 向后兼容开发/旧环境 node_modules 中存在的 @openai/codex；
 * 4. 本机 PATH 中已安装的全局 codex；
 * 5. 常见用户级安装目录与 VS Code 扩展自动探寻。
 */
export function resolveCodexCommand(
  configuredCommand?: string,
  dependencies: ResolveCodexCommandDependencies = {},
): ResolvedCodexCommand {
  const nodePath = dependencies.nodePath ?? process.execPath;
  const env = dependencies.env ?? process.env;
  const platform = dependencies.platform ?? process.platform;
  const arch = dependencies.arch ?? process.arch;
  const trimmedConfigured = configuredCommand?.trim();

  if (trimmedConfigured && trimmedConfigured.toLowerCase() !== "codex") {
    const verifiedConfigured = dependencies.resolveConfiguredCommand
      ? dependencies.resolveConfiguredCommand(trimmedConfigured)
      : resolveConfiguredCodexCommand(trimmedConfigured, env, platform);
    if (verifiedConfigured) {
      return {
        executable: verifiedConfigured,
        argumentPrefix: [],
        displayCommand: trimmedConfigured,
        bundled: false,
        available: true,
        source: "env",
      };
    }
    warnInvalidConfiguredCodexCommand(trimmedConfigured);
  }

  const managedEntry = dependencies.resolveManagedEntry
    ? dependencies.resolveManagedEntry()
    : dependencies.codexRuntimeDir
      ? findManagedCodexCliEntrySync(dependencies.codexRuntimeDir, platform)
      : undefined;
  if (managedEntry) {
    return {
      executable: nodePath,
      argumentPrefix: [managedEntry.cliPath],
      displayCommand: `managed @openai/codex@${managedEntry.version}`,
      bundled: false,
      available: true,
      source: "managed",
      version: managedEntry.version,
    };
  }

  try {
    const cliPath = (dependencies.resolveBundledCliPath ?? resolveBundledCodexCliPath)();
    return {
      executable: nodePath,
      argumentPrefix: [cliPath],
      displayCommand: "bundled @openai/codex",
      bundled: true,
      available: true,
      source: "bundled",
    };
  } catch {
    // 主包不再硬依赖 @openai/codex 时正常落到系统 PATH 探测。
  }

  const systemCodex = dependencies.findSystemCodex
    ? dependencies.findSystemCodex()
    : (
        findSystemCodexInPath(env, platform) ??
        (dependencies.findAutoDiscoveredCodex
          ? dependencies.findAutoDiscoveredCodex()
          : findAutoDiscoveredSystemCodex(env, platform, arch))
      );
  if (systemCodex) {
    return {
      executable: systemCodex,
      argumentPrefix: [],
      displayCommand: "system codex",
      bundled: false,
      available: true,
      source: "system",
    };
  }

  return {
    executable: "codex",
    argumentPrefix: [],
    displayCommand: "codex (未安装)",
    bundled: false,
    available: false,
    source: "none",
  };
}

export function buildCodexCommandArgs(
  argumentPrefix: readonly string[] | undefined,
  args: readonly string[],
): string[] {
  return [...(argumentPrefix ?? []), ...args];
}

export function buildCodexCommandInvocation(
  config: CodexCommandConfig,
  args: readonly string[],
): CodexCommandInvocation {
  if (config.codexRuntimeAvailable === false) {
    throw new CodexNotInstalledError();
  }
  return {
    executable: config.codexCommand,
    args: buildCodexCommandArgs(config.codexCommandArgs, args),
    displayCommand:
      config.codexCommandDisplay?.trim() || config.codexCommand,
  };
}
