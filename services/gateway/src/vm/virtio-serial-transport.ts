import net from "node:net";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { record, exactKeys, validComputerId, type ComputerAction } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import { VM_AGENT_MAX_MESSAGE_BYTES } from "./agent-protocol.js";
import type { VmAgentTransport } from "./vm-agent-client.js";
export class VirtioSerialTransport implements VmAgentTransport {
  readonly kind = "virtio-serial" as const;
  private socket?: net.Socket;
  private opening?: Promise<void>;
  private buffer = Buffer.alloc(0);
  private seq = 0;
  private closed = false;
  private readonly token = randomBytes(32).toString("base64url");
  private readonly expiresAt = Date.now() + 30 * 60_000;
  private pending?: { seq: number; resolve: (result: unknown) => void; reject: (error: Error) => void };
  constructor(private readonly socketPath: string, private readonly sessionId: string) {
    if (!validComputerId(sessionId)) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  }
  async health(signal: AbortSignal): Promise<boolean> {
    const result = await this.call("health", undefined, signal);
    return record(result) && exactKeys(result, ["ready", "transport"]) && result.ready === true && result.transport === "virtio-serial";
  }
  request(action: ComputerAction, signal: AbortSignal): Promise<unknown> { return this.call("action", action, signal); }
  private async connect(signal: AbortSignal): Promise<void> {
    if (this.closed || signal.aborted || Date.now() >= this.expiresAt) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    if (this.opening) return this.opening;
    if (this.socket) return;
    this.opening = new Promise<void>((resolve, reject) => {
      const socket = net.createConnection(this.socketPath); this.socket = socket;
      const abort = () => { this.stop(); reject(new ComputerUseError("COMPUTER_USE_VM_FAILED")); };
      signal.addEventListener("abort", abort, { once: true });
      socket.on("error", () => { abort(); }); socket.on("close", () => { this.stop(); });
      socket.on("data", chunk => this.data(chunk));
      socket.once("connect", () => {
        signal.removeEventListener("abort", abort);
        socket.write(JSON.stringify({ version: 1, type: "bind", sessionId: this.sessionId, token: this.token, expiresAt: this.expiresAt }) + "\n");
        resolve();
      });
    });
    return this.opening;
  }
  private async call(operation: "health" | "action", action: ComputerAction | undefined, signal: AbortSignal): Promise<unknown> {
    if (this.pending) throw new ComputerUseError("COMPUTER_USE_BUSY");
    await this.connect(signal);
    if (this.pending || signal.aborted || !this.socket || this.closed) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    return new Promise((resolve, reject) => {
      const abort = () => this.stop(); const seq = ++this.seq;
      signal.addEventListener("abort", abort, { once: true });
      this.pending = { seq, resolve: value => { signal.removeEventListener("abort", abort); resolve(value); },
        reject: error => { signal.removeEventListener("abort", abort); reject(error); } };
      const request = { version: 1, sessionId: this.sessionId, seq, token: this.token, operation, ...(action ? { action } : {}) };
      const raw = JSON.stringify(request) + "\n";
      if (Buffer.byteLength(raw) > 64 * 1024 || this.socket!.writableLength > 64 * 1024) { this.stop(); return; }
      this.socket!.write(raw, error => { if (error) this.stop(); });
    });
  }
  private data(chunk: Buffer): void {
    if (this.buffer.length + chunk.length > VM_AGENT_MAX_MESSAGE_BYTES) { this.stop(); return; }
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const end = this.buffer.indexOf(10); if (end < 0) return;
    const raw = this.buffer.subarray(0, end); this.buffer = this.buffer.subarray(end + 1);
    try {
      const response = JSON.parse(raw.toString()); const p = this.pending;
      if (!p || !record(response) || !exactKeys(response, ["version", "sessionId", "seq", "token", "ok", "result"])
        || response.version !== 1 || response.sessionId !== this.sessionId || response.seq !== p.seq || response.ok !== true
        || typeof response.token !== "string" || response.token.length !== this.token.length
        || !timingSafeEqual(Buffer.from(response.token), Buffer.from(this.token))) throw new Error();
      this.pending = undefined; p.resolve(response.result);
      if (this.buffer.length) this.stop();
    } catch { this.stop(); }
  }
  private stop(): void {
    if (this.closed) return;
    this.closed = true; this.socket?.destroy(); this.socket = undefined; this.buffer = Buffer.alloc(0);
    const pending = this.pending; this.pending = undefined; pending?.reject(new ComputerUseError("COMPUTER_USE_VM_FAILED"));
  }
  async close(): Promise<void> { this.stop(); }
}
