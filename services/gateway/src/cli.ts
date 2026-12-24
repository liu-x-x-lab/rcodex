#!/usr/bin/env node

import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";
import { gatewayProxyService } from "./network-proxy-service.js";
import { ProxyInputError } from "./network-proxy-types.js";
import { StorageGovernanceService } from "./storage-governance-service.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  createRandomAdminUsername,
  loadGatewayConfig,
  type GatewayConfig,
} from "./config.js";
import {
  loadGatewayEnvFile,
  readGatewayEnvFileValues,
} from "./gateway-env.js";
import { resolveWindowsServiceStartupTimeoutMs } from "./gateway-startup-context.js";
import { macServicePath } from "./macos-service-path.js";
import {
  resolveGatewayNpmPrefix,
  updateGatewayService,
} from "./gateway-self-update.js";
import { UpdateManifestService } from "./update-manifest.js";
import {
  startOpenHarmonyService,
  statusOpenHarmonyService,
  stopOpenHarmonyService,
  type OpenHarmonyServiceContext,
} from "./openharmony-service.js";
import {
  pathApiForPlatform,
  resolveGatewayUserDirectories,
  resolveUserHomeDirectory,
  resolveUserScopedPath,
} from "./user-paths.js";
import {
  buildWindowsLauncherConfig,
  buildWindowsServiceTaskXml,
  buildWindowsServicePaths,
  cleanupWindowsLauncherFiles,
  createWindowsServiceConsole,
  encodeWindowsLauncherConfig,
  encodeWindowsServiceTaskXml,
  installWindowsLauncherAsset,
  isGatewayHealthy,
  isProcessAlive,
  normalizeWindowsServiceEnvironment,
  readWindowsServiceState,
  removeWindowsLauncherArtifacts,
  removeWindowsServiceStateSync,
  resolveWindowsLauncherAssetPath,
  resolveWindowsTaskUser,
  waitForWindowsServiceReady,
  waitForWindowsServiceStopped,
  writeWindowsServiceState,
  type WindowsServicePaths,
  type WindowsServiceState,
} from "./windows-service.js";

import {
  CODEX_PLATFORM_UNSUPPORTED_MESSAGE,
  CODEX_RECOMMENDED_VERSION,
  CodexRuntimeInstaller,
  isCodexInstallUnsupportedPlatform,
  probeCodexCliVersion,
} from "./codex-runtime-installer.js";
import { resolveCurrentCodexRuntime } from "./codex-runtime-route.js";
import {
  CLAUDE_SDK_RECOMMENDED_VERSION,
  ClaudeRuntimeInstaller,
} from "./claude-runtime-installer.js";
import { AntigravityRuntimeInstaller } from "./antigravity-runtime-installer.js";
import { DevecoCodeRuntimeInstaller } from "./deveco-code-runtime-installer.js";
import { PiAgentSdkInstaller } from "./pi-agent-sdk-installer.js";

type Command = "start" | "setup" | "token" | "service" | "config" | "runtime" | "help" | "version";
type RuntimeAction = "status" | "install" | "update" | "remove";
type ServiceAction = "install" | "start" | "stop" | "restart" | "status" | "update" | "uninstall" | "run" | "restart-handoff";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = fileURLToPath(import.meta.url);
const serviceName = "rCodexGateway";
const launchdLabel = "org.rcodex.gateway";
const systemdUnitName = "rcodex-gateway.service";
const execFileAsync = promisify(execFile);
const packageJson = JSON.parse(
  fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"),
) as { version: string };

function defaultDataDirectory(): string {
  if (process.env.GATEWAY_DATA_DIR?.trim()) {
    return resolveUserScopedPath(
      process.env.GATEWAY_DATA_DIR,
      resolveUserHomeDirectory(process.env),
      process.platform,
    );
  }
  return resolveGatewayUserDirectories(process.env, {
    existsSync: fs.existsSync,
  }).dataDirectory;
}

function defaultReleaseDirectory(): string {
  return resolveGatewayUserDirectories(process.env, {
    existsSync: fs.existsSync,
  }).releaseDirectory;
}

function defaultManifestFilePath(): string {
  return process.env.GATEWAY_UPDATE_MANIFEST_FILE
    ?? path.join(defaultDataDirectory(), "version.json");
}

function defaultAllowedPath(): string {
  return resolveUserHomeDirectory(process.env);
}

function defaultEnvPath(): string {
  return resolveGatewayUserDirectories(process.env, {
    existsSync: fs.existsSync,
  }).envPath;
}

function defaultLogDirectory(): string {
  return path.join(defaultDataDirectory(), "logs");
}

function randomSecret(): string {
  return randomBytes(24).toString("base64url");
}

function assertNonRootUser(commandName: string): void {
  const getuid = process.getuid;
  if (
    process.platform !== "win32" &&
    typeof getuid === "function" &&
    getuid() === 0 &&
    process.env.RCODEX_GATEWAY_ALLOW_ROOT !== "true"
  ) {
    throw new Error(
      [
        `Refusing to run '${commandName}' as root.`,
        "Run rCodex Gateway as your normal login user so it can read that user's Codex credentials.",
        "If this is intentional, set RCODEX_GATEWAY_ALLOW_ROOT=true and run the command again.",
      ].join(" "),
    );
  }
}

function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.username) {
      url.username = "hidden";
    }
    if (url.password) {
      url.password = "hidden";
    }
    for (const key of Array.from(url.searchParams.keys())) {
      if (isSensitiveName(key)) {
        url.searchParams.set(key, "hidden");
      }
    }
    return url.toString();
  } catch {
    return value.replace(
      /((?:api[-_]?key|token|password|secret|credential)=)([^\s&]+)/gi,
      "$1[hidden]",
    );
  }
}

function isSensitiveName(value: string): boolean {
  return /api[-_]?key|token|password|secret|credential/i.test(value);
}

function redactArguments(args: string[]): string[] {
  const redacted: string[] = [];
  let hideNext = false;

  // 命令行参数经常被复制到工单中，敏感 flag 的下一项和内联值都必须隐藏。
  for (const arg of args) {
    if (hideNext) {
      redacted.push("[hidden]");
      hideNext = false;
      continue;
    }

    const separator = arg.indexOf("=");
    if (separator > 0 && isSensitiveName(arg.slice(0, separator))) {
      redacted.push(`${arg.slice(0, separator)}=[hidden]`);
      continue;
    }

    redacted.push(arg);
    if (arg.startsWith("-") && isSensitiveName(arg)) {
      hideNext = true;
    }
  }

  return redacted;
}

function displayList(values: string[], emptyLabel = "none"): string {
  return values.length > 0 ? values.join(", ") : emptyLabel;
}

function displayArguments(values: string[]): string {
  return values.length > 0 ? values.join(" ") : "none";
}

function credentialStatus(generated: boolean): string {
  return generated
    ? "generated at startup (value hidden)"
    : "configured (value hidden)";
}

function formatEffectiveConfig(
  config: GatewayConfig,
  source: { envPath: string; exists: boolean },
): string {
  return [
    `rCodex Gateway ${config.gatewayVersion}`,
    "",
    "Effective configuration",
    "",
    "Gateway",
    `  Name: ${config.gatewayName}`,
    `  Listen: ${config.host}:${config.port}`,
    `  Update source: ${redactUrl(config.updateManifestUrl)}`,
    "",
    "Storage",
    `  Data directory: ${config.dataDir}`,
    `  Update manifest file: ${config.updateManifestFilePath}`,
    `  App release directory: ${config.appReleaseDirectory}`,
    `  Allowed roots: ${displayList(config.allowedFilesystemRoots)}`,
    "",
    "Codex",
    `  Command: ${config.codexCommandDisplay}`,
    `  Command prefix: ${displayArguments(redactArguments(config.codexCommandArgs))}`,
    `  Default arguments: ${displayArguments(redactArguments(config.codexDefaultArgs))}`,
    `  Models: ${displayList(config.codexAvailableModels)}`,
    `  Config file: ${config.codexConfigPath}`,
    `  App Server port: ${config.codexAppServerPort}`,
    `  Startup timeout: ${config.codexAppServerStartupTimeoutMs} ms`,
    "",
    "Claude Code",
    `  Enabled: ${config.enableClaudeCode}`,
    `  Command: ${config.claudeCommand}`,
    `  Home directory: ${config.claudeHomePath}`,
    `  Default model: ${config.claudeDefaultModel || "none"}`,
    `  Models: ${displayList(config.claudeAvailableModels)}`,
    `  Permission mode: ${config.claudePermissionMode}`,
    `  Auto approve: ${config.claudeAutoApprove}`,
    "",
    "Authentication",
    `  Username: ${config.authUsername}`,
    `  Password: ${credentialStatus(config.authPasswordGenerated)}`,
    `  Token: ${credentialStatus(config.authTokenGenerated)}`,
    "",
    "Relay",
    `  Configured: ${Boolean(config.relay)}`,
    `  URL: ${config.relay?.url ?? "none"}`,
    `  Gateway ID: ${config.relay?.gatewayId ?? "none"}`,
    "",
    "Source",
    `  File: ${source.envPath}`,
    `  Status: ${source.exists ? "loaded" : "not found; defaults and process environment applied"}`,
  ].join("\n");
}

async function proxyCommand(args:string[]) {
  await loadGatewayEnvFile(defaultEnvPath());
  const service = gatewayProxyService(loadGatewayConfig(process.env));
  const [action,...rest] = args;
  try {
    let result:unknown;
    if (!action) result = service.snapshot();
    else if (action === "test" && rest.length <= 1) result = await service.test({targetUrl:rest[0]});
    else if ((action === "off" || action === "env") && !rest.length) result = service.save({mode:action});
    else if (action === "set") {
      const str = {type:"string"} as const;
      const flag = {type:"boolean"} as const;
      const {values:v} = parseArgs({args:rest,options:{
        url:str,http:str,https:str,all:str,username:str,password:str,"no-proxy":str,"clear-auth":flag,
        "proxy-relay-ws":flag,"no-proxy-relay-ws":flag,"bypass-private":flag,"no-bypass-private":flag,
      }});
      result = service.save({
        mode:"manual", httpProxy:v.http ?? (v.url ? "" : undefined), httpsProxy:v.https ?? (v.url ? "" : undefined),
        allProxy:v.all ?? v.url, username:v.username,password:v.password,clearAuth:v["clear-auth"],
        noProxy:v["no-proxy"]?.split(",").map(item=>item.trim()).filter(Boolean),
        proxyRelayWs:v["no-proxy-relay-ws"] ? false : v["proxy-relay-ws"],
        bypassPrivateNetworks:v["no-bypass-private"] ? false : v["bypass-private"],
      });
    } else throw new Error();
    console.log(JSON.stringify(result,null,2));
  } catch(error) {
    // 参数解析错误可能带出用户粘贴的凭据。
    throw new Error(error instanceof ProxyInputError ? error.message : "代理配置失败，请检查参数和目录权限");
  }
}

async function showConfig(): Promise<void> {
  const envPath = defaultEnvPath();
  const exists = fs.existsSync(envPath);
  await loadGatewayEnvFile(envPath);
  console.log(formatEffectiveConfig(loadGatewayConfig(process.env), { envPath, exists }));
}

async function setup(): Promise<void> {
  assertNonRootUser("setup");
  const envPath = defaultEnvPath();
  const dataDir = defaultDataDirectory();
  const releaseDir = defaultReleaseDirectory();
  const manifestFilePath = defaultManifestFilePath();
  const homeDirectory = resolveUserHomeDirectory(process.env);
  const platformPath = pathApiForPlatform(process.platform);
  const codexHome = platformPath.join(homeDirectory, ".codex");
  const claudeHome = platformPath.join(homeDirectory, ".claude");

  await fs.promises.mkdir(path.dirname(envPath), { recursive: true });
  await fs.promises.mkdir(dataDir, { recursive: true });
  await fs.promises.mkdir(releaseDir, { recursive: true });

  if (!fs.existsSync(envPath)) {
    const content = [
      "GATEWAY_HOST=0.0.0.0",
      "GATEWAY_PORT=8787",
      "GATEWAY_NAME=rcodex-gateway",
      `GATEWAY_DATA_DIR=${dataDir}`,
      `GATEWAY_APP_RELEASE_DIR=${releaseDir}`,
      `GATEWAY_UPDATE_MANIFEST_FILE=${manifestFilePath}`,
      `GATEWAY_ALLOWED_PATHS=${defaultAllowedPath()}`,
      "GATEWAY_UPDATE_MANIFEST_URL=https://dl.rcodex.org/rcodex/version.json",
      "",
      `CODEX_HOME=${codexHome}`,
      "CODEX_APP_SERVER_PORT=8899",
      "CODEX_APP_SERVER_STARTUP_TIMEOUT_MS=60000",
      "",
      "GATEWAY_ENABLE_CLAUDE_CODE=true",
      "CLAUDE_COMMAND=claude",
      `CLAUDE_HOME=${claudeHome}`,
      "CLAUDE_DEFAULT_MODEL=",
      "CLAUDE_PERMISSION_MODE=default",
      "CLAUDE_AUTO_APPROVE=false",
      "",
      `GATEWAY_AUTH_USERNAME=${createRandomAdminUsername()}`,
      `GATEWAY_AUTH_PASSWORD=${randomSecret()}`,
      `GATEWAY_AUTH_TOKEN=${randomSecret()}`,
      "",
      "GATEWAY_RELAY_URL=wss://relay.rcodex.org/relay/gateway",
      "GATEWAY_RELAY_GATEWAY_ID=",
      "GATEWAY_RELAY_GATEWAY_TOKEN=",
      "GATEWAY_RELAY_PUBLIC_BASE_URL=",
      "",
    ].join("\n");
    await fs.promises.writeFile(envPath, content, "utf8");
  }

  // 内置运行时要求 Home 在启动前真实存在；优先使用持久配置，重复 setup 不触碰既有登录态。
  const persistedEnv = await readGatewayEnvFileValues(envPath);
  const effectiveCodexHome = resolveUserScopedPath(
    persistedEnv.CODEX_HOME || codexHome,
    homeDirectory,
    process.platform,
  );
  const effectiveClaudeHome = resolveUserScopedPath(
    persistedEnv.CLAUDE_HOME || claudeHome,
    homeDirectory,
    process.platform,
  );
  await fs.promises.mkdir(effectiveCodexHome, { recursive: true });
  await fs.promises.mkdir(effectiveClaudeHome, { recursive: true });

  console.log(`rCodex Gateway config is ready: ${envPath}`);
  console.log(`Data directory: ${dataDir}`);
  console.log(`Release directory: ${releaseDir}`);
  console.log("Start in foreground: rcodex-gateway start");
  console.log("Install background service: rcodex-gateway service install");
  console.log("Get login token: rcodex-gateway token");
}

function resolveGatewayPortFromEnvValues(values: Record<string, string>): number {
  const raw = values.GATEWAY_PORT?.trim();
  if (raw) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 65535) {
      return parsed;
    }
  }
  return 8787;
}

function findPrimaryLanIpv4(): string | undefined {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      const isIpv4 = entry.family === "IPv4" || (entry.family as unknown) === 4;
      if (isIpv4 && !entry.internal && entry.address) {
        return entry.address;
      }
    }
  }
  return undefined;
}

async function showToken(args: string[]): Promise<void> {
  let rawMode = false;
  let urlMode = false;
  for (const arg of args) {
    if (arg === "--raw") {
      rawMode = true;
    } else if (arg === "--url") {
      urlMode = true;
    } else if (arg.trim()) {
      throw new Error(`Unsupported token flag: ${arg}. Supported flags: --raw, --url`);
    }
  }
  if (rawMode && urlMode) {
    throw new Error("The --raw and --url flags cannot be used together.");
  }

  const envPath = defaultEnvPath();
  const envExists = fs.existsSync(envPath);
  const values = envExists ? await readGatewayEnvFileValues(envPath) : {};
  const token = values.GATEWAY_AUTH_TOKEN?.trim() ?? "";
  if (!envExists || !token) {
    console.error("未找到 Gateway 配置，请先执行: rcodex-gateway setup");
    process.exitCode = 1;
    return;
  }

  if (rawMode) {
    console.log(token);
    return;
  }

  const port = resolveGatewayPortFromEnvValues(values);
  const encodedToken = encodeURIComponent(token);
  const localUrl = `http://127.0.0.1:${port}/console/#token=${encodedToken}`;
  const relayBase = values.GATEWAY_RELAY_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") ?? "";
  const publicUrl = relayBase ? `${relayBase}/console/#token=${encodedToken}` : "";

  if (urlMode) {
    console.log(publicUrl || localUrl);
    return;
  }

  const lanIp = findPrimaryLanIpv4();
  const lines = [
    `Access Token: ${token}`,
    `Local Console: ${localUrl}`,
  ];
  if (lanIp) {
    lines.push(`LAN Console: http://${lanIp}:${port}/console/#token=${encodedToken}`);
  }
  if (publicUrl) {
    lines.push(`Public Console: ${publicUrl}`);
  }
  console.log(lines.join("\n"));
}

async function start(macService = false): Promise<void> {
  assertNonRootUser("start");
  await loadGatewayEnvFile(defaultEnvPath());
  if (macService) process.env.PATH = macServicePath(process.env.PATH, process.execPath);
  await import("./index.js");
}

async function runWindowsService(): Promise<void> {
  await loadGatewayEnvFile(defaultEnvPath());
  const homeDirectory = resolveUserHomeDirectory(process.env);
  Object.assign(
    process.env,
    normalizeWindowsServiceEnvironment(process.env, homeDirectory),
  );
  process.chdir(homeDirectory);

  const paths = buildWindowsServicePaths(defaultDataDirectory());
  globalThis.console = await createWindowsServiceConsole(paths);
  const state: WindowsServiceState = {
    pid: process.pid,
    port: Number(process.env.GATEWAY_PORT ?? "8787"),
    version: packageJson.version,
    startedAt: new Date().toISOString(),
    homeDirectory,
  };
  await writeWindowsServiceState(paths.statePath, state);
  registerWindowsServiceCleanup(paths, state);

  process.on("uncaughtException", (error) => {
    console.error(
      `[gateway-service] uncaught exception: ${
        error instanceof Error ? error.stack || error.message : String(error)
      }`,
    );
    process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    console.error(
      `[gateway-service] unhandled rejection: ${
        reason instanceof Error ? reason.stack || reason.message : String(reason)
      }`,
    );
    process.exit(1);
  });

  console.log(
    `[gateway-service] starting PID=${state.pid} HOME=${homeDirectory}`,
  );
  await import("./index.js");
}

function registerWindowsServiceCleanup(
  paths: WindowsServicePaths,
  state: WindowsServiceState,
): void {
  process.once("exit", () => {
    removeWindowsServiceStateSync(paths.statePath, state.pid);
  });
}

async function runCommand(command: string, args: string[], options: { ignoreError?: boolean } = {}): Promise<string> {
  try {
    const result = await execFileAsync(command, args, { windowsHide: true });
    return `${result.stdout}${result.stderr}`.trim();
  } catch (error) {
    if (options.ignoreError) {
      return "";
    }
    if (error && typeof error === "object" && "stderr" in error) {
      const stderr = String((error as { stderr?: unknown }).stderr || "").trim();
      const stdout = String((error as { stdout?: unknown }).stdout || "").trim();
      throw new Error(stderr || stdout || (error instanceof Error ? error.message : String(error)));
    }
    throw error;
  }
}

function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function plistValue(value: string): string {
  return `    <string>${xmlEscape(value)}</string>`;
}

function systemdQuote(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function systemdWorkingDirectory(value: string): string {
  // WorkingDirectory 是路径指令，不使用参数式双引号，兼容会把引号保留进路径值的 systemd 版本。
  if (!path.isAbsolute(value) || /[\n\r\0]/.test(value)) {
    throw new Error("Linux systemd WorkingDirectory must be a safe absolute path.");
  }
  return value.replaceAll("%", "%%");
}

function buildLinuxSystemdUnit(input: {
  nodePath: string;
  gatewayCliPath: string;
  workingDirectory: string;
  pathEnvironment: string;
  gatewayEnvPath: string;
}): string {
  return `[Unit]
Description=rCodex Gateway
After=network-online.target

[Service]
Type=simple
ExecStart=${systemdQuote(input.nodePath)} ${systemdQuote(input.gatewayCliPath)} service run
Restart=always
RestartSec=3
WorkingDirectory=${systemdWorkingDirectory(input.workingDirectory)}
Environment=${systemdQuote(`PATH=${input.pathEnvironment}`)}
Environment=${systemdQuote(`RCODEX_GATEWAY_ENV=${input.gatewayEnvPath}`)}

[Install]
WantedBy=default.target
`;
}

function servicePathEnvironment(): string {
  const paths = [
    path.join(os.homedir(), ".npm-global", "bin"),
    path.join(os.homedir(), ".local", "bin"),
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/local/sbin",
    "/usr/sbin",
    "/sbin",
    "/snap/bin",
  ];
  return Array.from(new Set(paths)).join(":");
}

async function installWindowsService(): Promise<void> {
  await setup();
  const directories = resolveGatewayUserDirectories(process.env, {
    existsSync: fs.existsSync,
  });
  await loadGatewayEnvFile(directories.envPath);
  const homeDirectory = resolveUserHomeDirectory(process.env);
  const servicePaths = buildWindowsServicePaths(
    defaultDataDirectory(),
  );
  const taskUser =
    resolveWindowsTaskUser(process.env) ||
    (await runCommand("whoami.exe", [])).trim();
  if (!taskUser) {
    throw new Error("Unable to resolve the current Windows task user.");
  }
  const taskXmlPath = path.join(
    directories.configDirectory,
    "windows-service-task.xml",
  );
  const configPath = path.join(
    directories.configDirectory,
    "windows-launcher.json",
  );
  const legacyLauncherPath = path.join(
    directories.configDirectory,
    "windows-service-launcher.ps1",
  );
  const launcherAssetPath = resolveWindowsLauncherAssetPath(
    process.arch,
    cliPath,
  );
  const launcherPath = await installWindowsLauncherAsset({
    architecture: process.arch,
    assetPath: launcherAssetPath,
    configDirectory: directories.configDirectory,
  });
  const launcherConfig = buildWindowsLauncherConfig({
    nodePath: process.execPath,
    cliPath,
    workingDirectory: homeDirectory,
    outputLogPath: servicePaths.outputLogPath,
    errorLogPath: servicePaths.errorLogPath,
  });
  const taskXml = buildWindowsServiceTaskXml({
    author: taskUser,
    userId: taskUser,
    launcherPath,
    configPath,
    workingDirectory: homeDirectory,
  });
  await fs.promises.mkdir(directories.configDirectory, {
    recursive: true,
  });
  await fs.promises.writeFile(
    configPath,
    encodeWindowsLauncherConfig(launcherConfig),
    { mode: 0o600 },
  );
  await fs.promises.writeFile(
    taskXmlPath,
    encodeWindowsServiceTaskXml(taskXml),
  );
  await runCommand("schtasks.exe", [
    "/Create",
    "/TN",
    serviceName,
    "/XML",
    taskXmlPath,
    "/F",
  ]);
  await fs.promises.rm(legacyLauncherPath, { force: true });
  await cleanupWindowsLauncherFiles(
    directories.configDirectory,
    launcherPath,
  );
  console.log(`Windows startup task installed: ${serviceName}`);
  console.log(`Task definition: ${taskXmlPath}`);
  console.log(`Windows native launcher: ${launcherPath}`);
  console.log("Start the service: rcodex-gateway service start");
}

async function startWindowsService(): Promise<void> {
  const runtime = await loadWindowsServiceRuntime();
  const previousState = await readWindowsServiceState(
    runtime.paths.statePath,
  );
  if (
    previousState &&
    isProcessAlive(previousState.pid) &&
    (await isGatewayHealthy(previousState.port))
  ) {
    console.log(
      `Windows Gateway service is already running: PID=${previousState.pid}`,
    );
    return;
  }

  const startupTimeoutMs = resolveWindowsServiceStartupTimeoutMs(
    loadGatewayConfig(process.env).codexAppServerStartupTimeoutMs,
  );
  await runCommand("schtasks.exe", ["/Run", "/TN", serviceName]);
  try {
    const state = await waitForWindowsServiceReady(
      {
        previousState,
        timeoutMs: startupTimeoutMs,
        pollIntervalMs: 250,
      },
      {
        readState: () =>
          readWindowsServiceState(runtime.paths.statePath),
        isProcessAlive,
        isHealthy: isGatewayHealthy,
      },
    );
    console.log(
      `Windows Gateway service started: PID=${state.pid}, port=${state.port}`,
    );
  } catch (error) {
    throw new Error(
      [
        error instanceof Error ? error.message : String(error),
        `Output log: ${runtime.paths.outputLogPath}`,
        `Error log: ${runtime.paths.errorLogPath}`,
      ].join(" "),
    );
  }
}

async function stopWindowsService(): Promise<void> {
  const runtime = await loadWindowsServiceRuntime();
  const state = await readWindowsServiceState(runtime.paths.statePath);
  await runCommand("schtasks.exe", ["/End", "/TN", serviceName], { ignoreError: true });
  await waitForWindowsServiceStopped(
    {
      state,
      timeoutMs: 10_000,
      pollIntervalMs: 250,
    },
    {
      isProcessAlive,
    },
  );
  console.log(`Windows Gateway service stopped: ${serviceName}`);
}

async function statusWindowsService(): Promise<void> {
  const runtime = await loadWindowsServiceRuntime();
  const taskInstalled = await windowsTaskExists();
  const state = await readWindowsServiceState(runtime.paths.statePath);
  const processAlive = state ? isProcessAlive(state.pid) : false;
  const healthy =
    state && processAlive ? await isGatewayHealthy(state.port) : false;
  console.log("Mode: current-user native background task");
  console.log(`Task installed: ${taskInstalled ? "yes" : "no"}`);
  console.log(
    `Process: ${
      state
        ? `${processAlive ? "running" : "stopped"} (PID=${state.pid})`
        : "no state"
    }`,
  );
  console.log(`HTTP health: ${healthy ? "healthy" : "unavailable"}`);
  console.log(`Config: ${runtime.envPath}`);
  console.log(`Data: ${runtime.dataDirectory}`);
  console.log(`Output log: ${runtime.paths.outputLogPath}`);
  console.log(`Error log: ${runtime.paths.errorLogPath}`);
}

async function uninstallWindowsService(): Promise<void> {
  await stopWindowsService();
  await runCommand("schtasks.exe", ["/Delete", "/TN", serviceName, "/F"], { ignoreError: true });
  const runtime = await loadWindowsServiceRuntime();
  await fs.promises.rm(runtime.paths.statePath, { force: true });
  const directories = resolveGatewayUserDirectories(process.env, {
    existsSync: fs.existsSync,
  });
  await removeWindowsLauncherArtifacts(
    directories.configDirectory,
  );
  console.log(`Windows startup task removed: ${serviceName}`);
}

async function loadWindowsServiceRuntime(): Promise<{
  envPath: string;
  dataDirectory: string;
  paths: WindowsServicePaths;
}> {
  const envPath = defaultEnvPath();
  await loadGatewayEnvFile(envPath);
  const dataDirectory = defaultDataDirectory();
  return {
    envPath,
    dataDirectory,
    paths: buildWindowsServicePaths(dataDirectory),
  };
}

async function windowsTaskExists(): Promise<boolean> {
  try {
    await runCommand("schtasks.exe", ["/Query", "/TN", serviceName]);
    return true;
  } catch {
    return false;
  }
}

async function installMacService(): Promise<void> {
  await setup();
  const launchAgentsDir = path.join(os.homedir(), "Library", "LaunchAgents");
  const logDir = defaultLogDirectory();
  const plistPath = path.join(launchAgentsDir, `${launchdLabel}.plist`);
  await fs.promises.mkdir(launchAgentsDir, { recursive: true });
  await fs.promises.mkdir(logDir, { recursive: true });
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
${plistValue(launchdLabel)}
  <key>ProgramArguments</key>
  <array>
${plistValue(process.execPath)}
${plistValue(cliPath)}
${plistValue("service")}
${plistValue("run")}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>WorkingDirectory</key>
${plistValue(os.homedir())}
  <key>StandardOutPath</key>
${plistValue(path.join(logDir, "service.log"))}
  <key>StandardErrorPath</key>
${plistValue(path.join(logDir, "service-error.log"))}
</dict>
</plist>
`;
  await fs.promises.writeFile(plistPath, plist, "utf8");
  await runCommand("launchctl", ["unload", plistPath], { ignoreError: true });
  await runCommand("launchctl", ["load", "-w", plistPath]);
  console.log(`macOS LaunchAgent installed: ${plistPath}`);
}

async function startMacService(): Promise<void> {
  await runCommand("launchctl", ["start", launchdLabel], { ignoreError: true });
  console.log(`macOS LaunchAgent started: ${launchdLabel}`);
}

async function stopMacService(): Promise<void> {
  await runCommand("launchctl", ["stop", launchdLabel], { ignoreError: true });
  console.log(`macOS LaunchAgent stopped: ${launchdLabel}`);
}

async function statusMacService(): Promise<void> {
  const output = await runCommand("launchctl", ["list", launchdLabel]);
  console.log(output);
}

async function uninstallMacService(): Promise<void> {
  const plistPath = path.join(os.homedir(), "Library", "LaunchAgents", `${launchdLabel}.plist`);
  await runCommand("launchctl", ["unload", "-w", plistPath], { ignoreError: true });
  await fs.promises.rm(plistPath, { force: true });
  console.log(`macOS LaunchAgent removed: ${launchdLabel}`);
}

async function installLinuxService(): Promise<void> {
  await setup();
  const userSystemdDir = path.join(os.homedir(), ".config", "systemd", "user");
  const unitPath = path.join(userSystemdDir, systemdUnitName);
  await fs.promises.mkdir(userSystemdDir, { recursive: true });
  const unit = buildLinuxSystemdUnit({
    nodePath: process.execPath,
    gatewayCliPath: cliPath,
    workingDirectory: os.homedir(),
    pathEnvironment: servicePathEnvironment(),
    gatewayEnvPath: defaultEnvPath(),
  });
  await fs.promises.writeFile(unitPath, unit, "utf8");
  await runCommand("systemctl", ["--user", "daemon-reload"]);
  await runCommand("systemctl", ["--user", "enable", systemdUnitName]);
  console.log(`Linux user systemd service installed: ${unitPath}`);
  console.log("To keep it running after logout, ask an administrator to run: loginctl enable-linger <username>");
}

async function startLinuxService(): Promise<void> {
  await runCommand("systemctl", ["--user", "start", systemdUnitName]);
  console.log(`Linux user systemd service started: ${systemdUnitName}`);
}

async function stopLinuxService(): Promise<void> {
  await runCommand("systemctl", ["--user", "stop", systemdUnitName], { ignoreError: true });
  console.log(`Linux user systemd service stopped: ${systemdUnitName}`);
}

async function statusLinuxService(): Promise<void> {
  const output = await runCommand("systemctl", ["--user", "status", systemdUnitName, "--no-pager"]);
  console.log(output);
}

async function uninstallLinuxService(): Promise<void> {
  await stopLinuxService();
  await runCommand("systemctl", ["--user", "disable", systemdUnitName], { ignoreError: true });
  await fs.promises.rm(path.join(os.homedir(), ".config", "systemd", "user", systemdUnitName), { force: true });
  await runCommand("systemctl", ["--user", "daemon-reload"], { ignoreError: true });
  console.log(`Linux user systemd service removed: ${systemdUnitName}`);
}

// OpenHarmony 应用沙箱没有 systemd/launchd，后台服务用「PID 文件 + 分离进程」管理；
// 设备重启后无法自动拉起，需要用户手动执行 service start。
function openHarmonyServicePidPath(): string {
  return path.join(defaultDataDirectory(), "service.pid");
}

// 统一构造 OpenHarmony 服务上下文：先加载 gateway.env，保证 PID/日志路径与端口
// 和运行中的服务进程（启动时同样加载 gateway.env）一致。
async function openHarmonyServiceContext(): Promise<OpenHarmonyServiceContext> {
  await loadGatewayEnvFile(defaultEnvPath());
  const config = loadGatewayConfig(process.env);
  return {
    nodePath: process.execPath,
    cliPath,
    pidPath: openHarmonyServicePidPath(),
    logPath: path.join(defaultLogDirectory(), "service.log"),
    port: config.port,
    homeDirectory: os.homedir(),
  };
}

async function installOpenHarmonyService(): Promise<void> {
  await setup();
  console.log("OpenHarmony 后台服务已就绪（无开机自启，设备重启后请手动执行 rcodex-gateway service start）。");
}

async function uninstallOpenHarmonyService(): Promise<void> {
  await stopOpenHarmonyService(await openHarmonyServiceContext());
  console.log("OpenHarmony 后台服务已移除。");
}

async function service(action: ServiceAction): Promise<void> {
  if (["install", "start", "restart", "update", "run", "restart-handoff"].includes(action)) {
    assertNonRootUser(`service ${action}`);
  }

  if (action === "run") {
    if (process.platform === "win32") {
      await runWindowsService();
    } else {
      await start(process.platform === "darwin");
    }
    return;
  }

  if (action === "restart-handoff") {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await service("restart");
    return;
  }

  if (action === "update") {
    // 在访问版本清单前先拒绝源码目录，避免开发环境误触发网络和全局安装。
    resolveGatewayNpmPrefix(packageRoot, process.platform);
    await loadGatewayEnvFile(defaultEnvPath());
    const config = loadGatewayConfig(process.env);
    gatewayProxyService(config).start();
    const updateSnapshot = await new UpdateManifestService({
      manifestUrl: config.updateManifestUrl,
      currentGatewayVersion: packageJson.version,
      manifestFilePath: config.updateManifestFilePath,
      cacheTtlMs: 0,
    }).getSnapshot();
    const targetVersion = updateSnapshot.gatewayUpdate?.latestVersion || "";
    if (updateSnapshot.gatewayUpdate?.errorMessage) {
      throw new Error(updateSnapshot.gatewayUpdate.errorMessage);
    }
    if (!targetVersion) {
      throw new Error("The Gateway update manifest does not contain an exact target version.");
    }
    if (!updateSnapshot.gatewayUpdate?.hasUpdate) {
      console.log(`rCodex Gateway is already current: ${packageJson.version}`);
      return;
    }
    const result = await updateGatewayService({
      packageRoot,
      nodePath: process.execPath,
      platform: process.platform,
      targetVersion,
    });
    console.log(
      `rCodex Gateway updated: ${result.previousVersion} -> ${result.currentVersion}`,
    );
    return;
  }

  const handlers = {
    win32: {
      install: installWindowsService,
      start: startWindowsService,
      stop: stopWindowsService,
      restart: async () => {
        await stopWindowsService();
        await startWindowsService();
      },
      status: statusWindowsService,
      uninstall: uninstallWindowsService,
    },
    darwin: {
      install: installMacService,
      start: startMacService,
      stop: stopMacService,
      restart: async () => {
        await stopMacService();
        await startMacService();
      },
      status: statusMacService,
      uninstall: uninstallMacService,
    },
    linux: {
      install: installLinuxService,
      start: startLinuxService,
      stop: stopLinuxService,
      restart: async () => {
        await stopLinuxService();
        await startLinuxService();
      },
      status: statusLinuxService,
      uninstall: uninstallLinuxService,
    },
    openharmony: {
      install: installOpenHarmonyService,
      start: async () => {
        await startOpenHarmonyService(await openHarmonyServiceContext());
      },
      stop: async () => {
        await stopOpenHarmonyService(await openHarmonyServiceContext());
      },
      restart: async () => {
        const context = await openHarmonyServiceContext();
        await stopOpenHarmonyService(context);
        await startOpenHarmonyService(context);
      },
      status: async () => {
        await statusOpenHarmonyService(await openHarmonyServiceContext());
      },
      uninstall: uninstallOpenHarmonyService,
    },
  } as const;

  const platformHandlers = handlers[process.platform as "win32" | "darwin" | "linux" | "openharmony"];
  if (!platformHandlers) {
    throw new Error(`The service command is not supported on this platform: ${process.platform}`);
  }
  await platformHandlers[action]();
}

function printHelp(): void {
  console.log(`rCodex Gateway ${packageJson.version}

Usage:
  rcodex-gateway setup              Create local config
  rcodex-gateway token [--raw] [--url]
                                    Show login token & direct Console URLs (Get login token: rcodex-gateway token)
  rcodex-gateway config             Show effective config (secrets hidden)
  rcodex-gateway config proxy [set --url URL | off | env | test [targetUrl]]
  rcodex-gateway start              Start Gateway in the foreground
  rcodex-gateway service install    Install the background service
  rcodex-gateway service start      Start the background service
  rcodex-gateway service stop       Stop the background service
  rcodex-gateway service restart    Restart the background service
  rcodex-gateway service update     Update Gateway and refresh the background service
  rcodex-gateway service status     Show background service status
  rcodex-gateway service uninstall  Remove the background service
  rcodex-gateway runtime status     Show optional runtime status & versions
  rcodex-gateway runtime install <codex|claude-code|pi-agent|antigravity> [--version <ver>]
                                    Install an optional runtime on demand
  rcodex-gateway runtime update <codex|claude-code|pi-agent|antigravity>
                                    Update an installed runtime to latest
  rcodex-gateway runtime remove <codex|claude-code>
                                    Remove a managed runtime to free disk space
  rcodex-gateway --version          Print version

Install:
  npm install -g @rcodex-lab/gateway
`);
}

async function manageRuntime(action: RuntimeAction, target?: string, extraArgs: string[] = []): Promise<void> {
  await loadGatewayEnvFile(defaultEnvPath());
  const config = loadGatewayConfig();
  gatewayProxyService(config).start();
  const codexDir = config.codexRuntimeDir ?? path.join(path.dirname(config.piAgentRuntimeDir), "codex");
  const claudeDir = config.claudeRuntimeDir ?? path.join(path.dirname(config.piAgentRuntimeDir), "claude-code");
  const codexInstaller = new CodexRuntimeInstaller(codexDir);
  const claudeInstaller = new ClaudeRuntimeInstaller(claudeDir);
  new StorageGovernanceService({ dataDir: config.dataDir, runtimes: [codexInstaller, claudeInstaller] });
  const piInstaller = new PiAgentSdkInstaller(config.piAgentRuntimeDir);
  const agyInstaller = new AntigravityRuntimeInstaller();
  const devecoInstaller = new DevecoCodeRuntimeInstaller();

  if (action === "status") {
    const codex = resolveCurrentCodexRuntime(codexDir);
    const codexVersion = codex.version ?? (codex.available ? await probeCodexCliVersion(codex.executable, codex.argumentPrefix) : undefined);
    const claude = claudeInstaller.findInstalledSync();
    const piInstalled = await piInstaller.isInstalled();
    const agy = await agyInstaller.getStatus();
    const deveco = await devecoInstaller.getStatus();
    console.log("Optional runtimes:");
    console.log(
      `  codex: ${codex.available ? "installed" : "not installed"} (source=${codex.source}${codexVersion ? `, version=${codexVersion}` : ""})`,
    );
    console.log(
      `  claude-code: ${claude ? "installed" : "not installed"} (source=${claude?.source ?? "none"}${claude?.version ? `, version=${claude.version}` : ""})`,
    );
    console.log(`  pi-agent: ${piInstalled ? "installed" : "not installed"} (${config.piAgentRuntimeDir})`);
    console.log(
      `  antigravity: ${agy.installed ? "installed" : "not installed"} (source=${agy.source}${agy.version ? `, version=${agy.version}` : ""})`,
    );
    console.log(
      `  deveco-code: ${deveco.installed ? "installed" : "not installed"} (source=${deveco.source}${deveco.version ? `, version=${deveco.version}` : ""})`,
    );
    return;
  }

  const versionFlagIndex = extraArgs.indexOf("--version");
  const requestedVersion =
    versionFlagIndex >= 0 && extraArgs[versionFlagIndex + 1]?.trim()
      ? extraArgs[versionFlagIndex + 1]!.trim()
      : undefined;

  if (action === "install" || action === "update") {
    if (target === "codex") {
      // 鸿蒙等平台无官方原生二进制，安装/更新必然产出不可运行版本，直接提示使用社区适配版。
      if (isCodexInstallUnsupportedPlatform()) {
        throw new Error(CODEX_PLATFORM_UNSUPPORTED_MESSAGE);
      }
      const entry = action === "update"
        ? await codexInstaller.updateToLatest()
        : await codexInstaller.ensureInstalled(requestedVersion ?? CODEX_RECOMMENDED_VERSION);
      console.log(`Codex runtime ready: @openai/codex@${entry.version} (${entry.cliPath})`);
      return;
    }
    if (target === "claude-code") {
      const entry = action === "update"
        ? await claudeInstaller.updateToLatest()
        : await claudeInstaller.ensureInstalled(requestedVersion ?? CLAUDE_SDK_RECOMMENDED_VERSION);
      console.log(`Claude Code runtime ready: @anthropic-ai/claude-agent-sdk@${entry.version} (${entry.entryPath})`);
      return;
    }
    if (target === "pi-agent") {
      await piInstaller.load();
      console.log(`Pi Agent runtime ready (${config.piAgentRuntimeDir})`);
      return;
    }
    if (target === "antigravity") {
      const status = action === "update" ? await agyInstaller.update() : await agyInstaller.install();
      console.log(`Antigravity CLI ready: ${status.displayCommand}`);
      return;
    }
    if (target === "deveco-code") {
      // DevEco Code CLI 随 DevEco Code 分发，不提供 CLI 安装/更新通道。
      throw new Error("DevEco Code 不支持通过 Gateway 安装或更新，请通过 DevEco Code 自身渠道维护。");
    }
    throw new Error("Supported runtime targets: codex, claude-code, pi-agent, antigravity");
  }

  if (target === "codex") {
    const removed = await codexInstaller.remove();
    console.log(removed ? `Removed managed Codex runtime from ${codexDir}.` : "Managed Codex runtime was not installed.");
    return;
  }
  if (target === "claude-code") {
    const removed = await claudeInstaller.remove();
    console.log(removed ? `Removed managed Claude Code runtime from ${claudeDir}.` : "Managed Claude Code runtime was not installed.");
    return;
  }
  throw new Error("The runtime remove command supports: codex, claude-code");
}

async function main(): Promise<void> {
  const rawCommand = process.argv[2] ?? "help";
  const command: Command =
    rawCommand === "start" || rawCommand === "setup" || rawCommand === "token" || rawCommand === "service" || rawCommand === "config" || rawCommand === "runtime"
      ? rawCommand
      : rawCommand === "--version" || rawCommand === "version"
        ? "version"
        : "help";

  if (command === "setup") {
    await setup();
    if (process.stdin.isTTY && process.stdout.isTTY) {
      const rl = createInterface({input:process.stdin,output:process.stdout});
      try {
        const url = (await rl.question("全局网络代理地址（如 http://127.0.0.1:7890 或 socks5h://127.0.0.1:7891，直接回车跳过）：")).trim();
        if (url) await proxyCommand(["set","--url",url]);
      } finally { rl.close(); }
    }
    return;
  }

  if (command === "token") {
    await showToken(process.argv.slice(3));
    return;
  }

  if (command === "start") {
    await start();
    return;
  }

  if (command === "config") {
    if (process.argv[3] === "proxy") return proxyCommand(process.argv.slice(4));
    await showConfig();
    return;
  }

  if (command === "service") {
    const action = (process.argv[3] ?? "status") as ServiceAction;
    if (!["install", "start", "stop", "restart", "status", "update", "uninstall", "run", "restart-handoff"].includes(action)) {
      throw new Error("The service command only supports install, start, stop, restart, status, update, and uninstall.");
    }
    await service(action);
    return;
  }

  if (command === "runtime") {
    const action = (process.argv[3] ?? "status") as RuntimeAction;
    if (!["status", "install", "update", "remove"].includes(action)) {
      throw new Error("The runtime command only supports status, install, update, and remove.");
    }
    await manageRuntime(action, process.argv[4], process.argv.slice(5));
    return;
  }

  if (command === "version") {
    console.log(packageJson.version);
    return;
  }

  printHelp();
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
