import fs from "node:fs";
import os from "node:os";

/**
 * 匿名使用统计里的 Gateway 设备信息。
 * 只取粗粒度的系统、硬件和运行环境，不读取主机名、用户名、网卡、路径等可识别信息。
 */
export interface GatewayDeviceInfo {
  platform: string;
  osVersion: string;
  arch: string;
  cpuModel: string;
  memoryTier: string;
  nodeMajor: string;
  runtimeEnv: "native" | "docker" | "wsl";
}

export interface GatewayDeviceProbe {
  // OpenHarmony 定制 Node 运行时 process.platform 为 "openharmony"，官方类型声明未收录，故放宽为 string
  platform: NodeJS.Platform | string;
  release: string;
  arch: string;
  cpuModel: string;
  totalMemoryBytes: number;
  nodeVersion: string;
  osReleaseText?: string;
  dockerEnv: boolean;
}

export function probeGatewayDevice(): GatewayDeviceProbe {
  const platform = process.platform;
  return {
    platform,
    release: os.release(),
    arch: os.arch(),
    cpuModel: os.cpus()[0]?.model ?? "",
    totalMemoryBytes: os.totalmem(),
    nodeVersion: process.versions.node,
    osReleaseText: platform === "linux" ? readTextQuietly("/etc/os-release") : undefined,
    dockerEnv: platform === "linux" && fs.existsSync("/.dockerenv"),
  };
}

export function describeGatewayDevice(probe: GatewayDeviceProbe = probeGatewayDevice()): GatewayDeviceInfo {
  const platform = ["darwin", "linux", "win32", "freebsd", "openharmony"].includes(probe.platform)
    ? probe.platform
    : "other";
  return {
    platform,
    osVersion: describeOsVersion(probe).slice(0, 64),
    arch: probe.arch.slice(0, 16),
    cpuModel: simplifyCpuModel(probe.cpuModel).slice(0, 96),
    memoryTier: memoryTier(probe.totalMemoryBytes),
    nodeMajor: probe.nodeVersion.split(".", 1)[0] ?? "",
    runtimeEnv: probe.dockerEnv
      ? "docker"
      : probe.platform === "linux" && /microsoft|wsl/i.test(probe.release)
        ? "wsl"
        : "native",
  };
}

function describeOsVersion(probe: GatewayDeviceProbe): string {
  const [major = 0, minor = 0] = probe.release.split(".").map((part) => Number.parseInt(part, 10) || 0);
  if (probe.platform === "darwin") {
    // Darwin 20~24 对应 macOS 11~15；Darwin 25 起与 macOS 26 版本号对齐（+1）。
    const macMajor = major >= 25 ? major + 1 : major - 9;
    return macMajor > 0 ? `macOS ${macMajor}.${minor}` : "macOS";
  }
  if (probe.platform === "win32") {
    const build = Number.parseInt(probe.release.split(".")[2] ?? "", 10) || 0;
    return build >= 22000 ? "Windows 11" : major >= 10 ? "Windows 10" : "Windows";
  }
  if (probe.platform === "linux" && probe.osReleaseText) {
    const fields = parseOsRelease(probe.osReleaseText);
    const name = fields.NAME?.replace(/\s*(GNU\/)?Linux$/i, "") || "Linux";
    return fields.VERSION_ID ? `${name} ${fields.VERSION_ID}` : name;
  }
  // OpenHarmony 的 os.release() 形如 "HongMeng Kernel 1.13.0"，无数字版本号可解析
  if (probe.platform === "openharmony") {
    return "OpenHarmony";
  }
  return probe.platform === "linux" ? "Linux" : probe.platform;
}

function parseOsRelease(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const matched = line.match(/^([A-Z_]+)=(.*)$/);
    if (matched) {
      result[matched[1]] = matched[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  return result;
}

export function simplifyCpuModel(model: string): string {
  return model
    .replace(/\((R|TM|tm|r)\)/g, "")
    .replace(/\s+CPU\s+@.*$/i, "")
    .replace(/\s+@\s+[\d.]+\s*GHz$/i, "")
    .replace(/\s+\d+-Core Processor$/i, "")
    .replace(/\s+Processor$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function memoryTier(bytes: number): string {
  const gib = bytes / 1024 ** 3;
  if (gib < 7) return "<8G";
  if (gib < 12) return "8G";
  if (gib < 24) return "16G";
  if (gib < 48) return "32G";
  return "64G+";
}

function readTextQuietly(filePath: string): string | undefined {
  try {
    return fs.readFileSync(filePath, "utf8").slice(0, 8 * 1024);
  } catch {
    return undefined;
  }
}
