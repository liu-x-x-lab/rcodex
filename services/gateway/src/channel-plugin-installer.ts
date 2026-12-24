import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnPlatformCommand } from "./platform-command.js";
import {
  validateOfficialChannelPluginManifest,
} from "./channel-plugin-manifest.js";
import {
  OFFICIAL_CHANNEL_PLUGINS,
  type OfficialChannelPluginId,
  type ValidatedChannelPluginManifest,
} from "./channel-plugin-protocol.js";
import type { InstalledChannelPluginState } from "./channel-plugin-state.js";

const EXACT_SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const MAX_NPM_DIAGNOSTIC_CHARS = 16 * 1024;

export interface ChannelPluginNpmRunner {
  run(executable: string, args: string[], cwd: string): Promise<void>;
}

export interface InstalledChannelPlugin {
  state: InstalledChannelPluginState;
  manifest: ValidatedChannelPluginManifest;
  projectRoot: string;
}

export interface ChannelPluginInstallerOptions {
  pluginsRoot: string;
  runner?: ChannelPluginNpmRunner;
  platform?: NodeJS.Platform;
  now?: () => Date;
  probe?: (plugin: InstalledChannelPlugin) => Promise<void>;
  beforeUninstall?: (pluginId: OfficialChannelPluginId) => Promise<void>;
}

interface JsonRecord {
  [key: string]: unknown;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJsonRecord(filePath: string, errorCode: string): JsonRecord {
  try {
    const value = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    if (!isRecord(value)) {
      throw new Error(errorCode);
    }
    return value;
  } catch (error) {
    if (error instanceof Error && error.message === errorCode) {
      throw error;
    }
    throw new Error(errorCode);
  }
}

function appendBounded(current: string, chunk: Buffer | string): string {
  const next = `${current}${chunk.toString()}`;
  return next.length <= MAX_NPM_DIAGNOSTIC_CHARS
    ? next
    : next.slice(next.length - MAX_NPM_DIAGNOSTIC_CHARS);
}

class DefaultChannelPluginNpmRunner implements ChannelPluginNpmRunner {
  run(executable: string, args: string[], cwd: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawnPlatformCommand(executable, args, {
        cwd,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let diagnostic = "";
      child.stdout?.on("data", (chunk: Buffer) => {
        diagnostic = appendBounded(diagnostic, chunk);
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        diagnostic = appendBounded(diagnostic, chunk);
      });
      child.once("error", () => reject(new Error("channel_plugin_npm_unavailable")));
      child.once("exit", (code, signal) => {
        if (code === 0) {
          resolve();
          return;
        }
        const suffix = diagnostic.trim().slice(-2_000);
        const error = new Error("channel_plugin_npm_install_failed");
        Object.assign(error, { code, signal, diagnostic: suffix });
        reject(error);
      });
    });
  }
}

export function npmExecutableName(platform: NodeJS.Platform): string {
  return platform === "win32" ? "npm.cmd" : "npm";
}

function assertExactVersion(version: string): void {
  if (!EXACT_SEMVER_PATTERN.test(version)) {
    throw new Error("channel_plugin_version_invalid");
  }
}

function packageRoot(projectRoot: string, packageName: string): string {
  const [scope, name] = packageName.split("/");
  if (!scope || !name) {
    throw new Error("channel_plugin_package_invalid");
  }
  return path.join(projectRoot, "node_modules", scope, name);
}

function assertNoSymbolicLinks(root: string): void {
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop() as string;
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) {
      throw new Error("channel_plugin_symlink_not_allowed");
    }
    if (!stat.isDirectory()) {
      continue;
    }
    for (const name of fs.readdirSync(current)) {
      pending.push(path.join(current, name));
    }
  }
}

function assertAllowedPackageContents(root: string): void {
  const allowed = new Set([
    "dist",
    "package.json",
    "README.md",
    "README.zh-CN.md",
    "LICENSE",
    "rcodex-plugin.json",
  ]);
  for (const name of fs.readdirSync(root)) {
    if (!allowed.has(name)) {
      throw new Error("channel_plugin_package_contents_invalid");
    }
  }
}

function lockfileIntegrity(
  projectRoot: string,
  packageName: string,
  version: string,
): string {
  const lockfile = readJsonRecord(
    path.join(projectRoot, "package-lock.json"),
    "channel_plugin_lockfile_invalid",
  );
  if (!isRecord(lockfile.packages)) {
    throw new Error("channel_plugin_lockfile_invalid");
  }
  const entry = lockfile.packages[`node_modules/${packageName}`];
  if (!isRecord(entry) || entry.version !== version) {
    throw new Error("channel_plugin_version_mismatch");
  }
  if (
    typeof entry.integrity !== "string"
    || !/^sha(?:256|384|512)-\S+$/.test(entry.integrity)
  ) {
    throw new Error("channel_plugin_integrity_missing");
  }
  return entry.integrity;
}

function validateInstalledProject(
  projectRoot: string,
  pluginId: OfficialChannelPluginId,
  version: string,
  now: Date,
): InstalledChannelPlugin {
  const definition = OFFICIAL_CHANNEL_PLUGINS[pluginId];
  const root = packageRoot(projectRoot, definition.packageName);
  const packageJson = readJsonRecord(
    path.join(root, "package.json"),
    "channel_plugin_package_invalid",
  );
  if (
    packageJson.name !== definition.packageName
    || packageJson.version !== version
  ) {
    throw new Error("channel_plugin_version_mismatch");
  }
  assertNoSymbolicLinks(root);
  assertAllowedPackageContents(root);
  const manifest = validateOfficialChannelPluginManifest({
    packageName: definition.packageName,
    installRoot: root,
    manifest: readJsonRecord(
      path.join(root, "rcodex-plugin.json"),
      "channel_plugin_manifest_invalid",
    ),
  });
  const timestamp = now.toISOString();
  return {
    projectRoot,
    manifest,
    state: {
      id: pluginId,
      packageName: definition.packageName,
      version,
      integrity: lockfileIntegrity(projectRoot, definition.packageName, version),
      enabled: true,
      installedAt: timestamp,
      updatedAt: timestamp,
    },
  };
}

export function inspectInstalledChannelPlugin(options: {
  pluginsRoot: string;
  pluginId: OfficialChannelPluginId;
  version: string;
  now?: Date;
}): InstalledChannelPlugin {
  assertExactVersion(options.version);
  return validateInstalledProject(
    path.join(path.resolve(options.pluginsRoot), options.pluginId),
    options.pluginId,
    options.version,
    options.now ?? new Date(),
  );
}

function ensureContainedChild(root: string, target: string): void {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (
    relative.length === 0
    || relative === ".."
    || relative.startsWith(`..${path.sep}`)
    || path.isAbsolute(relative)
  ) {
    throw new Error("channel_plugin_path_invalid");
  }
}

export class ChannelPluginInstaller {
  private readonly pluginsRoot: string;
  private readonly runner: ChannelPluginNpmRunner;
  private readonly platform: NodeJS.Platform;
  private readonly now: () => Date;
  private readonly probe?: (plugin: InstalledChannelPlugin) => Promise<void>;
  private readonly beforeUninstall?: (
    pluginId: OfficialChannelPluginId,
  ) => Promise<void>;
  private operationActive = false;

  constructor(options: ChannelPluginInstallerOptions) {
    this.pluginsRoot = path.resolve(options.pluginsRoot);
    this.runner = options.runner ?? new DefaultChannelPluginNpmRunner();
    this.platform = options.platform ?? process.platform;
    this.now = options.now ?? (() => new Date());
    this.probe = options.probe;
    this.beforeUninstall = options.beforeUninstall;
  }

  async install(
    pluginId: OfficialChannelPluginId,
    version: string,
  ): Promise<InstalledChannelPlugin> {
    return await this.withOperation(async () => {
      assertExactVersion(version);
      const definition = OFFICIAL_CHANNEL_PLUGINS[pluginId];
      if (!definition) {
        throw new Error("channel_plugin_not_allowed");
      }
      fs.mkdirSync(this.pluginsRoot, { recursive: true, mode: 0o700 });
      const operationId = randomUUID();
      const stagingRoot = path.join(
        this.pluginsRoot,
        ".staging",
        operationId,
      );
      const backupRoot = path.join(
        this.pluginsRoot,
        ".backup",
        `${pluginId}-${operationId}`,
      );
      const targetRoot = path.join(this.pluginsRoot, pluginId);
      ensureContainedChild(this.pluginsRoot, stagingRoot);
      ensureContainedChild(this.pluginsRoot, backupRoot);
      ensureContainedChild(this.pluginsRoot, targetRoot);
      fs.mkdirSync(stagingRoot, { recursive: true, mode: 0o700 });
      fs.writeFileSync(
        path.join(stagingRoot, "package.json"),
        JSON.stringify({ private: true, name: `rcodex-${pluginId}-plugin-runtime` }),
        { encoding: "utf8", mode: 0o600 },
      );

      let backupCreated = false;
      let targetSwapped = false;
      try {
        await this.runner.run(
          npmExecutableName(this.platform),
          [
            "install",
            `${definition.packageName}@${version}`,
            "--ignore-scripts",
            "--omit=dev",
            "--no-audit",
            "--no-fund",
            "--save-exact",
          ],
          stagingRoot,
        );
        validateInstalledProject(stagingRoot, pluginId, version, this.now());

        fs.mkdirSync(path.dirname(backupRoot), { recursive: true, mode: 0o700 });
        if (fs.existsSync(targetRoot)) {
          fs.renameSync(targetRoot, backupRoot);
          backupCreated = true;
        }
        fs.renameSync(stagingRoot, targetRoot);
        targetSwapped = true;

        const installed = validateInstalledProject(
          targetRoot,
          pluginId,
          version,
          this.now(),
        );
        await this.probe?.(installed);
        if (backupCreated) {
          fs.rmSync(backupRoot, { recursive: true, force: true });
          backupCreated = false;
        }
        return installed;
      } catch (error) {
        if (targetSwapped) {
          fs.rmSync(targetRoot, { recursive: true, force: true });
        }
        if (backupCreated && fs.existsSync(backupRoot)) {
          fs.renameSync(backupRoot, targetRoot);
          backupCreated = false;
        }
        throw error;
      } finally {
        fs.rmSync(stagingRoot, { recursive: true, force: true });
        if (backupCreated) {
          fs.rmSync(backupRoot, { recursive: true, force: true });
        }
      }
    });
  }

  async uninstall(pluginId: OfficialChannelPluginId): Promise<void> {
    await this.withOperation(async () => {
      const definition = OFFICIAL_CHANNEL_PLUGINS[pluginId];
      if (!definition) {
        throw new Error("channel_plugin_not_allowed");
      }
      await this.beforeUninstall?.(pluginId);
      const targetRoot = path.join(this.pluginsRoot, pluginId);
      ensureContainedChild(this.pluginsRoot, targetRoot);
      fs.rmSync(targetRoot, { recursive: true, force: true });
    });
  }

  private async withOperation<T>(operation: () => Promise<T>): Promise<T> {
    if (this.operationActive) {
      throw new Error("channel_plugin_operation_in_progress");
    }
    this.operationActive = true;
    try {
      return await operation();
    } finally {
      this.operationActive = false;
    }
  }
}
