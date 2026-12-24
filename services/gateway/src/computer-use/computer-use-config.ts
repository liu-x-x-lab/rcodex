import { vmLimits, type VmResourceLimits } from "../vm/vm-runtime.js";
export interface ComputerUseConfig {
  enabled: boolean; limits: VmResourceLimits; imagePath?: string; imageSha256?: string; agentManifestPath?: string;
  defaultProvider?: string; defaultModel?: string;
  remote?: { enabled: boolean; vmId: string; host: string; user: string; port: number; identityFile: string; knownHostsFile: string; initialUrl?: string };
}
export function readComputerUseConfig(env: NodeJS.ProcessEnv): ComputerUseConfig {
  const enabled = env.COMPUTER_USE_ENABLED === "true";
  // 关闭可选能力时不让遗留 VM 参数影响普通会话启动。
  if (!enabled) return { enabled: false, limits: vmLimits() };
  const limits: Partial<VmResourceLimits> = {};
  const fields = { maxConcurrent: "MAX_CONCURRENT", memoryMiB: "MEMORY_MIB", cpus: "CPUS", diskGiB: "DISK_GIB",
    taskTimeoutMs: "TASK_TIMEOUT_MS", maxActions: "MAX_ACTIONS", actionTimeoutMs: "ACTION_TIMEOUT_MS", idleTimeoutMs: "IDLE_TIMEOUT_MS" };
  for (const [key, suffix] of Object.entries(fields)) {
    const raw = env[`COMPUTER_USE_${suffix}`]; if (raw !== undefined) limits[key as keyof VmResourceLimits] = Number(raw);
  }
  const remoteEnabled = env.COMPUTER_USE_REMOTE_ENABLED === "true";
  if (remoteEnabled) {
    limits.maxConcurrent = 1;
    limits.taskTimeoutMs = Math.min(limits.taskTimeoutMs ?? 1800000, 1800000);
  }
  const remote = remoteEnabled ? {
    enabled: true, vmId: env.COMPUTER_USE_REMOTE_VM_ID ?? "", host: env.COMPUTER_USE_REMOTE_HOST ?? "",
    user: env.COMPUTER_USE_REMOTE_USER ?? "browser", port: Number(env.COMPUTER_USE_REMOTE_PORT ?? 22),
    identityFile: env.COMPUTER_USE_REMOTE_IDENTITY_FILE ?? "", knownHostsFile: env.COMPUTER_USE_REMOTE_KNOWN_HOSTS_FILE ?? "",
    initialUrl: env.COMPUTER_USE_INITIAL_URL,
  } : undefined;
  return { enabled, limits: vmLimits(limits), remote,
    defaultProvider: env.COMPUTER_USE_DEFAULT_PROVIDER?.trim() || undefined,
    defaultModel: env.COMPUTER_USE_DEFAULT_MODEL?.trim() || undefined,
    imagePath: env.COMPUTER_USE_IMAGE_PATH, imageSha256: env.COMPUTER_USE_IMAGE_SHA256, agentManifestPath: env.COMPUTER_USE_AGENT_MANIFEST };
}
