import { createHash, randomUUID } from "node:crypto";
import { validComputerId } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import { VmResourceJanitor } from "./vm-resource-janitor.js";
import { vmLimits, type CreateVmInput, type VmCapabilities, type VmInstance,
  type VmResourceLimits, type VmRuntime } from "./vm-runtime.js";
export interface QemuVmHost {
  capabilities(): Promise<VmCapabilities["reason"] | undefined>;
  prepare(id: string, input: CreateVmInput, limits: VmResourceLimits): Promise<void>;
  start(id: string, limits: VmResourceLimits): Promise<void>;
  health(id: string): Promise<boolean>;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  // 必须只删任务目录；持久盘由显式删除工作空间接口处理。
  cleanup(id: string): Promise<void>;
}
export class QemuKvmVmRuntime implements VmRuntime {
  private readonly instances = new Map<string, VmInstance>();
  private readonly limits: VmResourceLimits;
  readonly janitor: VmResourceJanitor;
  private tail: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private closed = false;
  constructor(private readonly host: QemuVmHost, private readonly enabled = false,
    limits: Partial<VmResourceLimits> = {}, alarm: (event: { code: "COMPUTER_USE_VM_FAILED"; vmId: string }) => void = event => {
      console.error("[computer-use]", event.code, createHash("sha256").update(event.vmId).digest("hex").slice(0, 16));
    }) {
    this.limits = vmLimits(limits);
    this.janitor = new VmResourceJanitor(async id => {
      await host.stop(id); await host.cleanup(id); this.instances.delete(id);
    }, alarm);
  }
  async capabilities(): Promise<VmCapabilities> {
    let reason: VmCapabilities["reason"];
    try { reason = !this.enabled ? "disabled" : this.janitor.blocked ? "cleanup-pending" : await this.host.capabilities(); }
    catch { reason = "host-unavailable"; }
    return { available: !reason, reason, backend: "qemu-kvm", transport: "virtio-serial", maxConcurrent: this.limits.maxConcurrent };
  }
  create(input: CreateVmInput): Promise<VmInstance> {
    return this.serial(async () => {
      if (this.closed) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
      if (!validComputerId(input.ownerId) || (input.persistentBrowserSpaceId !== undefined
        && !validComputerId(input.persistentBrowserSpaceId))) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
      if (this.janitor.blocked || this.instances.size >= this.limits.maxConcurrent) throw new ComputerUseError("COMPUTER_USE_BUSY");
      if (!(await this.capabilities()).available) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
      const id = randomUUID();
      const instance: VmInstance = { id, status: "created", persistent: !!input.persistentBrowserSpaceId };
      this.instances.set(id, instance);
      try { await this.host.prepare(id, input, this.limits); return { ...instance }; }
      catch (error) {
        await this.janitor.reclaim(id);
        throw error instanceof ComputerUseError ? error : new ComputerUseError("COMPUTER_USE_VM_FAILED");
      }
    });
  }
  start(id: string): Promise<VmInstance> {
    return this.serial(async () => {
      const vm = this.get(id);
      if (vm.status === "running") return { ...vm };
      if (vm.status !== "created" && vm.status !== "stopped") throw new ComputerUseError("COMPUTER_USE_BUSY");
      try {
        await this.host.start(id, this.limits);
        if (!await this.host.health(id)) throw new Error();
        vm.status = "running"; return { ...vm };
      } catch { await this.janitor.reclaim(id); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
    });
  }
  pause(id: string): Promise<void> { return this.serial(async () => {
    const vm = this.get(id); if (vm.status === "paused") return;
    if (vm.status !== "running") throw new ComputerUseError("COMPUTER_USE_BUSY");
    try { await this.host.pause(id); vm.status = "paused"; }
    catch { await this.janitor.reclaim(id); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  }); }
  resume(id: string): Promise<void> { return this.serial(async () => {
    const vm = this.get(id); if (vm.status === "running") return;
    if (vm.status !== "paused") throw new ComputerUseError("COMPUTER_USE_BUSY");
    try { await this.host.resume(id); if (!await this.host.health(id)) throw new Error(); vm.status = "running"; }
    catch { await this.janitor.reclaim(id); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  }); }
  stop(id: string): Promise<void> { return this.serial(async () => {
    const vm = this.instances.get(id); if (!vm || vm.status === "stopped") return;
    try { await this.host.stop(id); vm.status = "stopped"; }
    catch { await this.janitor.reclaim(id); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  }); }
  destroy(id: string): Promise<void> { return this.serial(async () => {
    if (!this.instances.has(id)) return; await this.janitor.reclaim(id);
  }); }
  async shutdown(): Promise<void> {
    this.closed = true;
    const results = await Promise.allSettled([...this.instances.keys()].map(id => this.destroy(id)));
    if (results.some(result => result.status === "rejected")) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  }
  private get(id: string): VmInstance {
    const vm = this.instances.get(id); if (!vm) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND"); return vm;
  }
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    // 限制等待队列，防止客户端请求堆积；生命周期变更统一串行避免超卖配额。
    if (this.queued >= 16) return Promise.reject(new ComputerUseError("COMPUTER_USE_BUSY"));
    this.queued++;
    const result = this.tail.then(operation).finally(() => { this.queued--; });
    this.tail = result.catch(() => undefined); return result;
  }
}
