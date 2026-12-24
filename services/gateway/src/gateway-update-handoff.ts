import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { spawnPlatformCommand } from "./platform-command.js";

const MAC_UPDATE_LABEL = "org.rcodex.gateway.update";
const WINDOWS_UPDATE_TASK = "rCodexGatewayUpdate";
const LINUX_UPDATE_UNIT = "rcodex-gateway-update";
const OPENHARMONY_UPDATE_TASK = "rcodex-gateway-update";

interface GatewayRestartHandoffInput {
  packageRoot: string;
  nodePath: string;
  // OpenHarmony 定制 Node 的 process.platform 为 "openharmony"，官方类型未收录，故放宽为 string。
  platform: NodeJS.Platform | string;
  homeDirectory?: string;
  userId?: number;
  userName?: string;
  handoffDirectory?: string;
}

interface GatewayRestartHandoffDependencies {
  existsSync?: (candidate: string) => boolean;
  mkdir?: (directory: string) => Promise<void>;
  writeFile?: (filePath: string, content: string | Buffer) => Promise<void>;
  runCommand?: (
    command: string,
    args: string[],
    options?: { ignoreError?: boolean },
  ) => Promise<string>;
  /** OpenHarmony 无服务管理器，直接拉起分离进程；可注入便于单测。 */
  spawnDetached?: (
    command: string,
    args: string[],
    options: { cwd: string; stdio: "ignore"; detached: true },
  ) => { unref(): void };
}

export interface GatewayRestartHandoffResult {
  kind: "systemd-transient-unit" | "launch-agent" | "windows-task" | "openharmony-detached";
  taskName: string;
}

function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function buildMacUpdateLaunchAgent(input: {
  nodePath: string;
  cliPath: string;
}): string {
  const args = [input.nodePath, input.cliPath, "service", "restart-handoff"]
    .map((value) => `      <string>${xmlEscape(value)}</string>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${MAC_UPDATE_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>/dev/null</string>
  <key>StandardErrorPath</key>
  <string>/dev/null</string>
</dict>
</plist>
`;
}

export function buildWindowsUpdateTaskXml(input: {
  userName: string;
  nodePath: string;
  cliPath: string;
  workingDirectory: string;
}): string {
  const argumentsValue = `"${input.cliPath}" service restart-handoff`;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>${xmlEscape(input.userName)}</Author>
    <Description>rCodex Gateway update handoff</Description>
  </RegistrationInfo>
  <Triggers />
  <Principals>
    <Principal id="Author">
      <UserId>${xmlEscape(input.userName)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <AllowHardTerminate>true</AllowHardTerminate>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <ExecutionTimeLimit>PT5M</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xmlEscape(input.nodePath)}</Command>
      <Arguments>${xmlEscape(argumentsValue)}</Arguments>
      <WorkingDirectory>${xmlEscape(input.workingDirectory)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

function encodeWindowsTaskXml(xml: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, "utf16le")]);
}

export async function scheduleGatewayRestartHandoff(
  input: GatewayRestartHandoffInput,
  dependencies: GatewayRestartHandoffDependencies = {},
): Promise<GatewayRestartHandoffResult> {
  const pathApi = input.platform === "win32" ? path.win32 : path.posix;
  const cliPath = pathApi.join(input.packageRoot, "dist", "cli.js");
  const existsSync = dependencies.existsSync ?? fs.existsSync;
  if (!existsSync(cliPath)) {
    throw new Error(`The updated Gateway CLI is missing: ${cliPath}`);
  }
  const runCommand = dependencies.runCommand ?? runHandoffCommand;
  const mkdir = dependencies.mkdir
    ?? ((directory) => fs.promises.mkdir(directory, { recursive: true }).then(() => undefined));
  const writeFile = dependencies.writeFile
    ?? ((filePath, content) => fs.promises.writeFile(filePath, content).then(() => undefined));
  const homeDirectory = input.homeDirectory || os.homedir();

  if (input.platform === "linux") {
    await runCommand("systemd-run", [
      "--user",
      `--unit=${LINUX_UPDATE_UNIT}`,
      "--collect",
      "--on-active=1s",
      input.nodePath,
      cliPath,
      "service",
      "restart-handoff",
    ]);
    return { kind: "systemd-transient-unit", taskName: LINUX_UPDATE_UNIT };
  }

  if (input.platform === "darwin") {
    const userId = input.userId ?? process.getuid?.();
    if (!Number.isInteger(userId)) {
      throw new Error("Unable to resolve the macOS user id for Gateway restart.");
    }
    const launchAgentsDirectory = path.posix.join(homeDirectory, "Library", "LaunchAgents");
    const plistPath = path.posix.join(launchAgentsDirectory, `${MAC_UPDATE_LABEL}.plist`);
    await mkdir(launchAgentsDirectory);
    await runCommand(
      "launchctl",
      ["bootout", `gui/${userId}/${MAC_UPDATE_LABEL}`],
      { ignoreError: true },
    );
    await writeFile(plistPath, buildMacUpdateLaunchAgent({ nodePath: input.nodePath, cliPath }));
    await runCommand("launchctl", ["bootstrap", `gui/${userId}`, plistPath]);
    return { kind: "launch-agent", taskName: MAC_UPDATE_LABEL };
  }

  if (input.platform === "win32") {
    const userName = input.userName
      || (await runCommand("whoami.exe", [])).trim();
    if (!userName) {
      throw new Error("Unable to resolve the Windows user for Gateway restart.");
    }
    const handoffDirectory = input.handoffDirectory
      || path.win32.join(homeDirectory, ".rcodex");
    const taskXmlPath = path.win32.join(handoffDirectory, "windows-update-task.xml");
    await mkdir(handoffDirectory);
    await runCommand("schtasks.exe", ["/End", "/TN", WINDOWS_UPDATE_TASK], { ignoreError: true });
    await runCommand("schtasks.exe", ["/Delete", "/TN", WINDOWS_UPDATE_TASK, "/F"], { ignoreError: true });
    await writeFile(taskXmlPath, encodeWindowsTaskXml(buildWindowsUpdateTaskXml({
      userName,
      nodePath: input.nodePath,
      cliPath,
      workingDirectory: homeDirectory,
    })));
    await runCommand("schtasks.exe", ["/Create", "/TN", WINDOWS_UPDATE_TASK, "/XML", taskXmlPath, "/F"]);
    await runCommand("schtasks.exe", ["/Run", "/TN", WINDOWS_UPDATE_TASK]);
    return { kind: "windows-task", taskName: WINDOWS_UPDATE_TASK };
  }

  if (input.platform === "openharmony") {
    // OpenHarmony 无 systemd/launchd/计划任务：以分离进程拉起 restart-handoff，
    // 由它在旧进程退出后完成 stop -> start 交接，不阻塞当前请求。
    const spawnDetached = dependencies.spawnDetached ?? spawnHandoffProcess;
    spawnDetached(input.nodePath, [cliPath, "service", "restart-handoff"], {
      cwd: homeDirectory,
      stdio: "ignore",
      detached: true,
    }).unref();
    return { kind: "openharmony-detached", taskName: OPENHARMONY_UPDATE_TASK };
  }

  throw new Error(`Gateway restart handoff is not supported on ${input.platform}`);
}

function spawnHandoffProcess(
  command: string,
  args: string[],
  options: { cwd: string; stdio: "ignore"; detached: true },
): { unref(): void } {
  return spawn(command, args, options);
}

async function runHandoffCommand(
  command: string,
  args: string[],
  options: { ignoreError?: boolean } = {},
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawnPlatformCommand(command, args, {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => { stdout += chunk.toString("utf8"); });
    child.stderr?.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
    child.once("error", (error) => {
      if (options.ignoreError) {
        resolve("");
        return;
      }
      reject(error);
    });
    child.once("close", (code) => {
      if (code === 0 || options.ignoreError) {
        resolve(`${stdout}${stderr}`.trim());
        return;
      }
      reject(new Error(stderr.trim() || stdout.trim() || `${command} exited with code ${code ?? "unknown"}`));
    });
  });
}
