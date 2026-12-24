import fs from "node:fs";
import path from "node:path";
import { spawnPlatformCommand } from "./platform-command.js";

export interface GatewayUpdateInput {
  packageRoot: string;
  nodePath: string;
  // OpenHarmony 定制 Node 的 process.platform 为 "openharmony"，官方类型未收录，故放宽为 string。
  platform: NodeJS.Platform | string;
  targetVersion: string;
}

export interface GatewayUpdateResult {
  previousVersion: string;
  currentVersion: string;
  npmPrefix: string;
  updatedCliPath: string;
}

const EXACT_SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function assertExactGatewayVersion(value: string): string {
  const version = String(value || "").trim();
  if (!EXACT_SEMVER_PATTERN.test(version)) {
    throw new Error(`Gateway update target must be an exact semantic version: ${version || "<empty>"}`);
  }
  return version;
}

export interface GatewayUpdateDependencies {
  runCommand?: (command: string, args: string[]) => Promise<string>;
  readPackageVersion?: (packageRoot: string) => Promise<string>;
  existsSync?: (candidate: string) => boolean;
  report?: (message: string) => void;
  onStage?: (stage: "installing" | "verifying") => void;
}

export function resolveGatewayNpmPrefix(
  packageRootInput: string,
  platform: NodeJS.Platform | string,
): string {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const packageRoot = pathApi.resolve(packageRootInput);
  const scopeDirectory = pathApi.dirname(packageRoot);
  const nodeModulesDirectory = pathApi.dirname(scopeDirectory);

  if (
    pathApi.basename(packageRoot) !== "gateway" ||
    pathApi.basename(scopeDirectory) !== "@rcodex-lab" ||
    pathApi.basename(nodeModulesDirectory) !== "node_modules"
  ) {
    throw new Error(
      `Gateway self-update requires a global npm installation: ${packageRoot}`,
    );
  }

  if (platform === "win32") {
    return pathApi.dirname(nodeModulesDirectory);
  }

  const libraryDirectory = pathApi.dirname(nodeModulesDirectory);
  if (pathApi.basename(libraryDirectory) !== "lib") {
    throw new Error(
      `Gateway self-update requires a global npm installation: ${packageRoot}`,
    );
  }
  return pathApi.dirname(libraryDirectory);
}

export async function installGatewayVersion(
  input: GatewayUpdateInput,
  dependencies: GatewayUpdateDependencies = {},
): Promise<GatewayUpdateResult> {
  const runCommand = dependencies.runCommand ?? runUpdateCommand;
  const readPackageVersion =
    dependencies.readPackageVersion ?? readGatewayPackageVersion;
  const existsSync = dependencies.existsSync ?? fs.existsSync;
  const report = dependencies.report ?? console.log;
  const npmPrefix = resolveGatewayNpmPrefix(input.packageRoot, input.platform);
  const previousVersion = await readPackageVersion(input.packageRoot);
  const targetVersion = assertExactGatewayVersion(input.targetVersion);
  const npmCommand = input.platform === "win32" ? "npm.cmd" : "npm";

  // npm 安装成功前不接触后台服务，避免网络或目录权限问题中断现有 Gateway。
  dependencies.onStage?.("installing");
  report(`Downloading rCodex Gateway ${targetVersion}`);
  const npmOutput = await runCommand(npmCommand, [
    "install",
    "--global",
    "--prefix",
    npmPrefix,
    `@rcodex-lab/gateway@${targetVersion}`,
    "--no-fund",
    "--no-audit",
  ]);
  if (npmOutput) {
    report(npmOutput);
  }

  dependencies.onStage?.("verifying");
  const pathApi = input.platform === "win32" ? path.win32 : path.posix;
  const updatedCliPath = pathApi.join(input.packageRoot, "dist", "cli.js");
  if (!existsSync(updatedCliPath)) {
    throw new Error(`The updated Gateway CLI is missing: ${updatedCliPath}`);
  }
  const currentVersion = await readPackageVersion(input.packageRoot);
  if (currentVersion !== targetVersion) {
    throw new Error(
      `The installed Gateway version does not match the target: expected ${targetVersion}, received ${currentVersion}`,
    );
  }

  return {
    previousVersion,
    currentVersion,
    npmPrefix,
    updatedCliPath,
  };
}

export async function updateGatewayService(
  input: GatewayUpdateInput,
  dependencies: GatewayUpdateDependencies = {},
): Promise<GatewayUpdateResult> {
  const runCommand = dependencies.runCommand ?? runUpdateCommand;
  const report = dependencies.report ?? console.log;
  const result = await installGatewayVersion(input, dependencies);

  for (const action of ["install", "restart", "status"] as const) {
    const output = await runCommand(input.nodePath, [
      result.updatedCliPath,
      "service",
      action,
    ]);
    if (output) {
      report(output);
    }
  }

  return result;
}

async function readGatewayPackageVersion(packageRoot: string): Promise<string> {
  const packageJson = JSON.parse(
    await fs.promises.readFile(path.join(packageRoot, "package.json"), "utf8"),
  ) as { version?: unknown };
  if (typeof packageJson.version !== "string" || !packageJson.version.trim()) {
    throw new Error(`Gateway package version is missing: ${packageRoot}`);
  }
  return packageJson.version.trim();
}

export async function runUpdateCommand(
  command: string,
  args: string[],
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawnPlatformCommand(command, args, {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    // 只保留输出尾部，避免 npm 长日志随安装时间无限占用内存。
    const outputLimit = 64 * 1024;
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout = (stdout + chunk.toString("utf8")).slice(-outputLimit);
    });
    child.stderr?.on("data", (chunk) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-outputLimit);
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) {
        resolve(`${stdout}${stderr}`.trim());
        return;
      }
      reject(
        new Error(
          stderr.trim() ||
            stdout.trim() ||
            `${command} exited with code ${code ?? "unknown"}`,
        ),
      );
    });
  });
}
