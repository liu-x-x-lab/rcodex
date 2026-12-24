import { ComputerUseError } from "../computer-use/computer-use-errors.js";
// 回收项数受 VM 硬配额约束；失败时保持占位并禁止创建，不能悄悄遗忘资源。
export class VmResourceJanitor {
  private readonly pending = new Set<string>();
  constructor(private readonly cleanup: (id: string) => Promise<void>,
    private readonly alarm: (event: { code: "COMPUTER_USE_VM_FAILED"; vmId: string }) => void) {}
  get blocked(): boolean { return this.pending.size > 0; }
  async reclaim(id: string): Promise<void> {
    if (!this.pending.has(id) && this.pending.size >= 2) throw new ComputerUseError("COMPUTER_USE_BUSY");
    this.pending.add(id);
    try { await this.cleanup(id); this.pending.delete(id); }
    catch { this.alarm({ code: "COMPUTER_USE_VM_FAILED", vmId: id }); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  }
  async retry(): Promise<void> { for (const id of [...this.pending]) await this.reclaim(id); }
}
