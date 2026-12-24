import { randomUUID } from "node:crypto";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import type { ComputerUseService, ComputerUseHandle } from "../computer-use/computer-use-service.js";
import { parseVmStreamFrame, type ScreenFrame, VM_STREAM_LIMITS } from "./vm-stream-protocol.js";
export interface VmStreamPeer { send(raw: string): void; close(code: number, reason: string): void; bufferedBytes(): number }
interface Connection {
  id: string; ownerId: string; taskId: string; handle: ComputerUseHandle; peer: VmStreamPeer; seq: number;
  leaseId?: string; pending?: number; ackTimer?: NodeJS.Timeout; closed: boolean; unsubscribe: () => void;
  inputWindow: number; inputBytes: number; outputWindow: number; outputBytes: number; lastFrameAt: number;
}
export class VmStreamService {
  private readonly connections = new Map<string, Connection>();
  private readonly capturing = new Set<string>();
  constructor(
    private readonly service: ComputerUseService,
    private readonly now = Date.now,
    private readonly hasActiveVnc?: (taskId: string) => boolean,
  ) {}
  open(ownerId: string, taskId: string, peer: VmStreamPeer) {
    if (this.connections.size >= 8) throw new ComputerUseError("COMPUTER_USE_BUSY");
    const handle = this.service.get(ownerId, taskId), now = this.now();
    const c: Connection = { id: randomUUID(), ownerId, taskId, handle, peer, seq: 0, closed: false,
      unsubscribe: () => {}, inputWindow: now, inputBytes: 0, outputWindow: now, outputBytes: 0, lastFrameAt: -Infinity };
    c.unsubscribe = handle.session.subscribe(snapshot => {
      if (snapshot.status !== "user_control") { c.leaseId = undefined; clearTimeout(c.ackTimer); }
      this.state(c);
    });
    this.connections.set(c.id, c); this.state(c);
    return {
      receive: (raw: string) => this.receive(c, raw),
      close: (code = 1000) => this.disconnected(c, code),
      frame: (frame: ScreenFrame) => this.frame(c, frame),
    };
  }
  hasConnection(ownerId: string, taskId: string): boolean {
    for (const c of this.connections.values()) {
      if (!c.closed && c.ownerId === ownerId && c.taskId === taskId) return true;
    }
    return false;
  }
  emitControlEvent(ownerId: string, taskId: string, event: Record<string, unknown>): void {
    for (const c of this.connections.values()) {
      if (!c.closed && c.ownerId === ownerId && c.taskId === taskId) {
        this.send(c, { type: "control-event", sessionId: taskId, ...event });
      }
    }
  }
  bindLease(ownerId: string, taskId: string, leaseId: string): void {
    const candidates = [...this.connections.values()].filter(c => !c.closed && c.ownerId === ownerId && c.taskId === taskId);
    if (!candidates.length) throw new ComputerUseError("COMPUTER_USE_LEASE_INVALID");
    for (const c of this.connections.values()) if (c.taskId === taskId) { c.leaseId = undefined; clearTimeout(c.ackTimer); }
    // 租约只绑定最新的已鉴权连接；其他标签页可看，不能复用租约输入。
    candidates[candidates.length - 1].leaseId = leaseId;
  }
  private state(c: Connection): void {
    const s = c.handle.session.snapshot();
    this.send(c, { type: "screen-state", sessionId: c.taskId, state: s.status, control: s.control,
      sensitiveInput: s.sensitiveInput, ...(s.reason ? { reason: s.reason } : {}) });
  }
  private send(c: Connection, value: Record<string, unknown>, picture = false): boolean {
    if (c.closed) return false;
    if (c.peer.bufferedBytes() > 2 * 1024 * 1024) {
      if (picture) return false;
      void this.fail(c, false, 1013, "output_backpressure"); return false;
    }
    const raw = JSON.stringify({ ...value, seq: c.seq + 1 });
    try { c.peer.send(raw); c.seq++; return true; }
    catch { void this.fail(c, c.pending !== undefined, 1011, "stream_send_failed"); return false; }
  }
  private async receive(c: Connection, raw: string): Promise<void> {
    if (c.closed) return;
    const now = this.now(), bytes = Buffer.byteLength(raw);
    if (now - c.inputWindow >= 1000) { c.inputWindow = now; c.inputBytes = 0; }
    c.inputBytes += bytes;
    if (bytes > 64 * 1024 || c.inputBytes > VM_STREAM_LIMITS.inputBytesPerSecond)
      return this.fail(c, c.pending !== undefined, 1013, "input_backpressure");
    if (c.pending !== undefined) return this.fail(c, true, 1013, "input_inflight");
    try {
      this.service.get(c.ownerId, c.taskId);
      const frame = parseVmStreamFrame(JSON.parse(raw), c.handle.display);
      if (frame.type !== "user-input" || frame.sessionId !== c.taskId || !c.leaseId || frame.leaseId !== c.leaseId)
        throw new ComputerUseError("COMPUTER_USE_LEASE_INVALID");
      const lease = c.leaseId, seq = frame.seq;
      c.pending = seq;
      c.ackTimer = setTimeout(() => { void this.fail(c, true, 1013, "input_ack_timeout"); }, 5000);
      await c.handle.session.input(c.ownerId, frame);
      clearTimeout(c.ackTimer); c.ackTimer = undefined;
      if (c.closed || c.leaseId !== lease || c.handle.session.snapshot().status !== "user_control") return;
      c.pending = undefined;
      this.send(c, { type: "control-event", sessionId: c.taskId, event: "input-ack", inputSeq: seq });
    } catch { await this.fail(c, c.pending !== undefined, 1008, "input_rejected"); }
  }
  private frame(c: Connection, frame: ScreenFrame): boolean {
    if (c.closed || frame.sessionId !== c.taskId) return false;
    try { this.service.get(c.ownerId, c.taskId); } catch { void this.fail(c, false, 1008, "access_revoked"); return false; }
    const parsed = parseVmStreamFrame(frame, c.handle.display);
    if (parsed.type !== "screen-frame") return false;
    if (Buffer.byteLength(parsed.dataBase64, "base64") > 512 * 1024) return false;
    const now = this.now(); if (now - c.lastFrameAt < 200) return false;
    if (now - c.outputWindow >= 1000) { c.outputWindow = now; c.outputBytes = 0; }
    // 计入JSON、base64与加密封装的保守开销；只丢画面，不丢控制/ACK。
    const encodedBytes = Buffer.byteLength(JSON.stringify(parsed)) * 2.6 + 512;
    if (c.outputBytes + encodedBytes > VM_STREAM_LIMITS.screenBytesPerSecond) return false;
    const { seq: _seq, ...withoutSeq } = parsed;
    if (!this.send(c, withoutSeq, true)) return false;
    c.outputBytes += encodedBytes; c.lastFrameAt = now; return true;
  }
  private forget(c: Connection): boolean {
    if (c.closed) return false;
    c.closed = true; c.unsubscribe(); clearTimeout(c.ackTimer); c.leaseId = undefined;
    this.connections.delete(c.id); return true;
  }
  private async fail(c: Connection, uncertain: boolean, code: number, reason: string): Promise<void> {
    const controlled = !!c.leaseId;
    if (!this.forget(c)) return;
    try { if (controlled) await c.handle.session.revokeInput(uncertain); }
    catch { console.error("[computer-use] COMPUTER_USE_VM_FAILED"); }
    finally { try { c.peer.close(code, reason); } catch { /* 清理已完成；底层连接也会由owner销毁。 */ } }
  }
  private async disconnected(c: Connection, code: number): Promise<void> {
    const controlled = !!c.leaseId;
    if (!this.forget(c) || !controlled) return;
    if (c.pending !== undefined || [4001, 4002, 1013].includes(code)) await c.handle.session.revokeInput(c.pending !== undefined);
    else c.handle.session.disconnect(c.ownerId);
  }
  private hasPendingInput(taskId: string): boolean {
    for (const c of this.connections.values()) {
      if (!c.closed && c.taskId === taskId && c.pending !== undefined) return true;
    }
    return false;
  }
  async pump(): Promise<void> {
    const tasks = new Map([...this.connections.values()].map(c => [c.taskId, c.handle]));
    await Promise.all([...tasks].map(async ([id, h]) => {
      // 用户输入在途或存在活跃 VNC 观看连接时让路，避免 200ms 周期 JPEG 抓图抢占通道/CPU。
      if (this.capturing.has(id) || this.hasPendingInput(id) || this.hasActiveVnc?.(id)) return;
      this.capturing.add(id);
      const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 4000);
      try {
        const frame = await h.session.captureView(controller.signal);
        if (frame) for (const c of this.connections.values()) if (c.taskId === id) this.frame(c, frame);
      } catch { await h.session.revokeInput(true); }
      finally { clearTimeout(timer); this.capturing.delete(id); }
    }));
  }
  async relayDisconnected(): Promise<void> {
    const tasks = new Set([...this.connections.values()].map(c => c.handle.session));
    for (const c of [...this.connections.values()]) { this.forget(c); try { c.peer.close(1011, "relay_disconnected"); } catch {} }
    await Promise.all([...tasks].map(s => s.relayDisconnected()));
  }
  async shutdown(): Promise<void> { await this.relayDisconnected(); }
}
