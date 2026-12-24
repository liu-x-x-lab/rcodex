import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import { vmLimits, type CreateVmInput, type VmCapabilities, type VmInstance, type VmResourceLimits, type VmRuntime } from "./vm-runtime.js";
import { SshVmAgentTransport, type RemoteVmHostProbeResult, type SshVmAgentOptions } from "./ssh-vm-agent-transport.js";
export interface RemoteVmLease { vmId: string; persistent: boolean }
export interface RemoteVmLeaseCapabilities {
  available: boolean;
  reason?: VmCapabilities["reason"];
  vnc?: boolean;
  persistentProfile?: boolean;
}
export interface RemoteVmLeaseProvider {
  capabilities(): Promise<RemoteVmLeaseCapabilities>;
  lease(input: CreateVmInput): Promise<RemoteVmLease>;
  start(vmId: string): Promise<void>;
  pause(vmId: string): Promise<void>;
  resume(vmId: string): Promise<void>;
  stop(vmId: string): Promise<void>;
  // 仅释放任务租约/临时浏览器空间，不得销毁宿主 VM。
  release(vmId: string): Promise<void>;
}
export interface RemoteVmRuntimeOptions { provider: RemoteVmLeaseProvider; agent: Omit<SshVmAgentOptions, "vmId" | "sessionId">; limits?: Partial<VmResourceLimits> }
export class RemoteVmRuntime implements VmRuntime {
  private readonly limits: VmResourceLimits;
  private readonly instances = new Map<string, VmInstance>();
  private readonly queued = new Set<string>();
  private closed = false;
  private channel?: SshVmAgentTransport;
  constructor(private readonly options: RemoteVmRuntimeOptions) { this.limits = vmLimits(options.limits); }
  async capabilities(): Promise<VmCapabilities> {
    if (this.closed) {
      return {
        available: false, reason: "disabled", backend: "remote", transport: "ssh-stdio",
        maxConcurrent: this.limits.maxConcurrent, vncAvailable: false, persistentProfile: false,
      };
    }
    try {
      const result = await this.options.provider.capabilities();
      return {
        available: result.available,
        ...(result.reason ? { reason: result.reason } : {}),
        backend: "remote",
        transport: "ssh-stdio",
        maxConcurrent: 1,
        vncAvailable: result.available && result.vnc === true,
        persistentProfile: result.available && result.persistentProfile === true,
      };
    } catch {
      return {
        available: false, reason: "host-unavailable", backend: "remote", transport: "ssh-stdio",
        maxConcurrent: 1, vncAvailable: false, persistentProfile: false,
      };
    }
  }
  async create(input: CreateVmInput): Promise<VmInstance> {
    if (input.persistentBrowserSpaceId) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    if (this.closed || this.instances.size >= 1 || this.queued.size >= 1) throw new ComputerUseError("COMPUTER_USE_BUSY");
    this.queued.add(input.ownerId);
    try {
      const capability = await this.capabilities(); if (!capability.available) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
      const lease = await this.options.provider.lease(input);
      if (this.closed || !lease.vmId || lease.persistent !== false) {
        await this.safeRelease(lease.vmId);
        throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
      }
      const vm = { id: lease.vmId, status: "created" as const, persistent: false }; this.instances.set(vm.id, vm); return { ...vm };
    } finally { this.queued.delete(input.ownerId); }
  }
  async start(id: string): Promise<VmInstance> { const vm = this.get(id); if (vm.status === "running") return { ...vm }; if (vm.status !== "created" && vm.status !== "stopped") throw new ComputerUseError("COMPUTER_USE_BUSY"); try { await this.options.provider.start(id); vm.status = "running"; return { ...vm }; } catch { await this.safeRelease(id); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); } }
  async pause(id: string): Promise<void> { const vm = this.get(id); if (vm.status === "paused") return; if (vm.status !== "running") throw new ComputerUseError("COMPUTER_USE_BUSY"); await this.options.provider.pause(id); vm.status = "paused"; }
  async resume(id: string): Promise<void> { const vm = this.get(id); if (vm.status === "running") return; if (vm.status !== "paused") throw new ComputerUseError("COMPUTER_USE_BUSY"); await this.options.provider.resume(id); vm.status = "running"; }
  async stop(id: string): Promise<void> { const vm = this.instances.get(id); if (!vm || vm.status === "stopped") return; await this.options.provider.stop(id); vm.status = "stopped"; }
  async destroy(id: string): Promise<void> { if (!this.instances.has(id)) return; await this.safeRelease(id); }
  agent(
    vmId: string,
    sessionId: string,
    initialUrl?: string,
    options?: { persistentBrowserSpaceId?: string; incognito?: boolean },
  ): SshVmAgentTransport {
    this.get(vmId);
    if (this.closed || this.channel) throw new ComputerUseError("COMPUTER_USE_BUSY");
    return this.channel = new SshVmAgentTransport({
      ...this.options.agent,
      ...(initialUrl ? { initialUrl } : {}),
      ...(options?.persistentBrowserSpaceId && !options.incognito
        ? { persistentBrowserSpaceId: options.persistentBrowserSpaceId }
        : {}),
      ...(options?.incognito ? { incognito: true } : {}),
      vmId,
      sessionId,
    });
  }
  async shutdown(): Promise<void> { this.closed = true; const results = await Promise.allSettled([...this.instances.keys()].map(id => this.destroy(id))); if (results.some(r => r.status === "rejected")) throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  private get(id: string): VmInstance { const vm = this.instances.get(id); if (!vm) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND"); return vm; }
  private async safeRelease(id: string): Promise<void> {
    try {
      await this.channel?.close();
      await this.options.provider.release(id);
      this.channel = undefined;
      this.instances.delete(id);
    } catch { throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  }
}
export interface FixedRemoteVmProbeOptions {
  cacheTtlMs?: number;
  now?: () => number;
}
export class FixedRemoteVmLeaseProvider implements RemoteVmLeaseProvider {
  private leased = false;
  private cached?: { result: RemoteVmHostProbeResult; expiresAt: number };
  private inflight?: Promise<RemoteVmHostProbeResult>;
  private readonly cacheTtlMs: number;
  private readonly now: () => number;
  constructor(
    private readonly vmId: string,
    private readonly probe: () => Promise<boolean | RemoteVmHostProbeResult> = async () => true,
    options: FixedRemoteVmProbeOptions = {},
  ) {
    this.cacheTtlMs = Math.max(0, options.cacheTtlMs ?? 12_000);
    this.now = options.now ?? Date.now;
  }
  private normalizeProbeResult(raw: boolean | RemoteVmHostProbeResult): RemoteVmHostProbeResult {
    if (typeof raw === "boolean") {
      return { available: raw, vnc: false, persistentProfile: false };
    }
    return {
      available: raw.available === true,
      vnc: raw.available === true && raw.vnc === true,
      persistentProfile: raw.available === true && raw.persistentProfile === true,
    };
  }
  private async checkAvailable(): Promise<RemoteVmHostProbeResult> {
    if (this.cacheTtlMs > 0 && this.cached && this.now() < this.cached.expiresAt) {
      return this.cached.result;
    }
    if (!this.inflight) {
      let probePromise: Promise<boolean | RemoteVmHostProbeResult>;
      try {
        probePromise = Promise.resolve(this.probe());
      } catch (error) {
        probePromise = Promise.reject(error);
      }
      this.inflight = probePromise
        .then((res) => this.normalizeProbeResult(res), () => ({ available: false, vnc: false, persistentProfile: false }))
        .then((normalized) => {
          if (this.cacheTtlMs > 0) {
            this.cached = { result: normalized, expiresAt: this.now() + this.cacheTtlMs };
          }
          return normalized;
        })
        .finally(() => {
          this.inflight = undefined;
        });
    }
    return this.inflight;
  }
  async capabilities(): Promise<RemoteVmLeaseCapabilities> {
    const probed = await this.checkAvailable();
    return probed.available
      ? { available: true, vnc: probed.vnc, persistentProfile: probed.persistentProfile }
      : { available: false, reason: "host-unavailable" as const, vnc: false, persistentProfile: false };
  }
  async lease(_input: CreateVmInput) { if (this.leased) throw new ComputerUseError("COMPUTER_USE_BUSY"); this.leased = true; return { vmId: this.vmId, persistent: false }; }
  async start(_id: string) {}
  async pause(_id: string) {}
  async resume(_id: string) {}
  async stop(_id: string) {}
  async release(id: string) { if (id !== this.vmId) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND"); this.leased = false; }
}

export class UnavailableRemoteVmLeaseProvider implements RemoteVmLeaseProvider {
  async capabilities() { return { available: false, reason: "host-unavailable" as const }; }
  async lease(_input: CreateVmInput): Promise<RemoteVmLease> { throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE"); }
  async start(_id: string) {} async pause(_id: string) {} async resume(_id: string) {} async stop(_id: string) {}
  async release(_id: string) {}
}
