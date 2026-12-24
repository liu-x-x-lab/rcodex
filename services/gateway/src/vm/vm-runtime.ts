export type VmBackend = "qemu-kvm" | "remote";
export interface VmCapabilities {
  available: boolean; backend: VmBackend;
  reason?: "disabled" | "host-unavailable" | "image-invalid" | "agent-missing" | "cleanup-pending";
  transport: "virtio-serial" | "ssh-stdio"; maxConcurrent: number;
  vncAvailable?: boolean; persistentProfile?: boolean;
}
export interface CreateVmInput { ownerId: string; persistentBrowserSpaceId?: string }
export interface VmInstance { id: string; status: "created" | "running" | "paused" | "stopped"; persistent: boolean }
export interface VmRuntime {
  capabilities(): Promise<VmCapabilities>;
  create(input: CreateVmInput): Promise<VmInstance>;
  start(vmId: string): Promise<VmInstance>;
  pause(vmId: string): Promise<void>;
  resume(vmId: string): Promise<void>;
  stop(vmId: string): Promise<void>;
  destroy(vmId: string): Promise<void>;
}
export interface VmResourceLimits {
  maxConcurrent: number; memoryMiB: number; cpus: number; diskGiB: number;
  taskTimeoutMs: number; maxActions: number; actionTimeoutMs: number; idleTimeoutMs: number;
}
export const DEFAULT_VM_LIMITS: Readonly<VmResourceLimits> = Object.freeze({ maxConcurrent: 1,
  memoryMiB: 4096, cpus: 2, diskGiB: 10, taskTimeoutMs: 30 * 60_000, maxActions: 100,
  actionTimeoutMs: 15_000, idleTimeoutMs: 10 * 60_000 });
export const HARD_VM_LIMITS: Readonly<VmResourceLimits> = Object.freeze({ maxConcurrent: 2,
  memoryMiB: 8192, cpus: 4, diskGiB: 30, taskTimeoutMs: 2 * 60 * 60_000, maxActions: 300,
  actionTimeoutMs: 60_000, idleTimeoutMs: 30 * 60_000 });
export function vmLimits(input: Partial<VmResourceLimits> = {}): VmResourceLimits {
  const out = { ...DEFAULT_VM_LIMITS };
  for (const key of Object.keys(out) as (keyof VmResourceLimits)[]) {
    const v = input[key] ?? out[key];
    if (!Number.isSafeInteger(v) || v < 1 || v > HARD_VM_LIMITS[key]) throw new Error("computer_use_limits_invalid");
    out[key] = v;
  }
  return out;
}
