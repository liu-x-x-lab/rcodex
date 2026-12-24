import { randomUUID } from "node:crypto";
import { validComputerId, validSequence } from "./computer-action.js";
import { ComputerUseError } from "./computer-use-errors.js";
export const LEASE_DEFAULT_MS = 10 * 60_000;
export const LEASE_MAX_MS = 30 * 60_000;
export const LEASE_DISCONNECT_MS = 30_000;
export interface ControlLeaseSnapshot { leaseId: string; expiresAt: string }
interface Lease { leaseId: string; expiresAt: number; ownerId: string; startedAt: number; seq: number; disconnectedAt?: number }
export class ControlLease {
  private lease?: Lease;
  constructor(private readonly now: () => number = Date.now, private readonly deadline = Number.MAX_SAFE_INTEGER) {}
  private invalid(): never { throw new ComputerUseError("COMPUTER_USE_LEASE_INVALID"); }
  acquire(ownerId: string): ControlLeaseSnapshot {
    this.expire();
    if (this.lease || !validComputerId(ownerId)) return this.invalid();
    const startedAt = this.now();
    this.lease = { leaseId: randomUUID(), ownerId, startedAt, expiresAt: Math.min(startedAt + LEASE_DEFAULT_MS, this.deadline), seq: 0 };
    return this.snapshot()!;
  }
  validate(ownerId: string, leaseId: string): void {
    this.expire();
    if (!this.lease || this.lease.ownerId !== ownerId || this.lease.leaseId !== leaseId
      || this.lease.disconnectedAt !== undefined) this.invalid();
  }
  consume(ownerId: string, leaseId: string, seq: number): void {
    this.validate(ownerId, leaseId);
    if (!validSequence(seq) || seq !== this.lease!.seq + 1) this.invalid();
    // 先消耗序号再调用执行器；超时动作不会被客户端重试重复执行。
    this.lease!.seq = seq;
  }
  renew(ownerId: string, leaseId: string): ControlLeaseSnapshot {
    this.validate(ownerId, leaseId);
    this.lease!.expiresAt = Math.min(this.now() + LEASE_DEFAULT_MS, this.lease!.startedAt + LEASE_MAX_MS, this.deadline);
    return this.snapshot()!;
  }
  disconnect(ownerId: string): void {
    if (this.lease?.ownerId === ownerId && this.lease.disconnectedAt === undefined)
      this.lease.disconnectedAt = this.now();
  }
  reconnect(ownerId: string, leaseId: string): void {
    this.expire();
    if (!this.lease || this.lease.ownerId !== ownerId || this.lease.leaseId !== leaseId) this.invalid();
    delete this.lease!.disconnectedAt;
  }
  expire(): boolean {
    if (this.lease && (this.now() >= this.lease.expiresAt || (this.lease.disconnectedAt !== undefined
      && this.now() - this.lease.disconnectedAt >= LEASE_DISCONNECT_MS))) {
      this.revoke(); return true;
    }
    return false;
  }
  revoke(): void { this.lease = undefined; }
  snapshot(): ControlLeaseSnapshot | undefined {
    return this.lease && { leaseId: this.lease.leaseId, expiresAt: new Date(this.lease.expiresAt).toISOString() };
  }
}
