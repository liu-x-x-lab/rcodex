import type { ComputerAction, DisplaySize } from "../computer-use/computer-action.js";
import { parseComputerAction } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import { parseVmStreamFrame, type ScreenFrame } from "./vm-stream-protocol.js";
export interface VmAgentTransport {
  readonly disconnected?: AbortSignal;
  readonly kind: "virtio-serial" | "ssh-stdio";
  // 凭据只由 Task 4 的通道实现持有；动作禁止进入错误或日志。
  request(action: ComputerAction, signal: AbortSignal): Promise<unknown>;
  health(signal: AbortSignal): Promise<boolean>;
  close(): Promise<void>;
}
export interface VmExecutor {
  readonly disconnected?: AbortSignal;
  health(signal: AbortSignal): Promise<boolean>;
  execute(action: ComputerAction, signal: AbortSignal): Promise<void>;
  screenshot(signal: AbortSignal): Promise<ScreenFrame>;
}
export class VmAgentClient implements VmExecutor {
  get disconnected() { return this.transport.disconnected; }
  constructor(private readonly transport: VmAgentTransport, private readonly display: DisplaySize,
    private readonly sessionId: string, private readonly channelSessionId = sessionId) {}
  async health(signal: AbortSignal): Promise<boolean> {
    try { return await this.transport.health(signal); }
    catch { throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  }
  async execute(action: ComputerAction, signal: AbortSignal): Promise<void> {
    const validated = parseComputerAction(action, this.display);
    try { await this.transport.request(validated, signal); }
    catch { throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  }
  async screenshot(signal: AbortSignal): Promise<ScreenFrame> {
    try {
      const frame = parseVmStreamFrame(await this.transport.request({ type: "screenshot" }, signal), this.display);
      if (frame.type !== "screen-frame" || frame.sessionId !== this.channelSessionId) throw new Error();
      return { ...frame, sessionId: this.sessionId };
    } catch { throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  }
}
