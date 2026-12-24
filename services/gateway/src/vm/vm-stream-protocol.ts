import { exactKeys, parseComputerAction, record, validComputerId, validDisplay, validSequence,
  type ComputerAction, type DisplaySize } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
export const VM_STREAM_LIMITS = Object.freeze({ maxFrameBytes: 1024 * 1024, maxCachedFrames: 2,
  inputBytesPerSecond: 256 * 1024, screenBytesPerSecond: 8 * 1024 * 1024, maxFps: 10 });
export const COMPUTER_USE_STATES = ["created", "starting", "agent_running", "waiting_user", "user_control",
  "handoff_back", "completed", "failed", "expired", "stopped"] as const;
export type ComputerUseState = typeof COMPUTER_USE_STATES[number];
export type UserInputEvent = Exclude<ComputerAction, { type: "screenshot" } | { type: "zoom"; region: unknown } | { type: "wait"; milliseconds: number }>;
export type ScreenFrame = { type: "screen-frame"; sessionId: string; seq: number; format: "jpeg" | "webp";
  width: number; height: number; dataBase64: string };
export type UserInputFrame = { type: "user-input"; sessionId: string; leaseId: string; seq: number; event: UserInputEvent };
export type VmStreamFrame = ScreenFrame | UserInputFrame
  | { type: "screen-state"; sessionId: string; seq: number; state: ComputerUseState; control: "agent" | "user" | "none"; sensitiveInput?: boolean; reason?: string }
  | { type: "control-event"; sessionId: string; seq: number;
      event: "lease-granted" | "lease-revoked" | "credential_input_started" | "credential_input_finished" }
  | { type: "control-event"; sessionId: string; seq: number; event: "input-ack"; inputSeq: number };
export function parseVmStreamFrame(value: unknown, display: DisplaySize): VmStreamFrame {
  const fail = (): never => { throw new ComputerUseError("COMPUTER_USE_LEASE_INVALID"); };
  if (!record(value) || !validComputerId(value.sessionId) || !validSequence(value.seq)) return fail();
  switch (value.type) {
    case "user-input": {
      if (!exactKeys(value, ["type", "sessionId", "leaseId", "seq", "event"]) || !validComputerId(value.leaseId)) return fail();
      const event = parseComputerAction(value.event, display);
      if (event.type === "screenshot" || event.type === "zoom" || event.type === "wait") return fail();
      return { type: value.type, sessionId: value.sessionId, leaseId: value.leaseId, seq: value.seq, event };
    }
    case "screen-frame": {
      if (!exactKeys(value, ["type", "sessionId", "seq", "format", "width", "height", "dataBase64"])
        || typeof value.width !== "number" || typeof value.height !== "number"
        || !validDisplay({ width: value.width, height: value.height })
        || !["jpeg", "webp"].includes(String(value.format)) || typeof value.dataBase64 !== "string"
        || value.dataBase64.length > Math.ceil(VM_STREAM_LIMITS.maxFrameBytes / 3) * 4
        || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.dataBase64)) return fail();
      const bytes = Buffer.from(value.dataBase64, "base64");
      if (!bytes.length || bytes.length > VM_STREAM_LIMITS.maxFrameBytes || bytes.toString("base64") !== value.dataBase64) return fail();
      break;
    }
    case "screen-state":
      if (!Object.keys(value).every(key => ["type", "sessionId", "seq", "state", "control", "sensitiveInput", "reason"].includes(key))
        || (value.sensitiveInput !== undefined && typeof value.sensitiveInput !== "boolean")
        || (value.reason !== undefined && (typeof value.reason !== "string" || value.reason.length > 500))
        || !COMPUTER_USE_STATES.includes(value.state as ComputerUseState)
        || !["agent", "user", "none"].includes(String(value.control))
        || value.control !== (value.state === "agent_running" ? "agent" : value.state === "user_control" ? "user" : "none")) return fail();
      break;
    case "control-event":
      if (value.event === "input-ack") {
        if (!exactKeys(value, ["type", "sessionId", "seq", "event", "inputSeq"]) || !validSequence(value.inputSeq)) return fail();
        break;
      }
      if (!exactKeys(value, ["type", "sessionId", "seq", "event"])
        || !["lease-granted", "lease-revoked", "credential_input_started", "credential_input_finished"].includes(String(value.event))) return fail();
      break;
    default: return fail();
  }
  return structuredClone(value) as VmStreamFrame;
}
// 每条已鉴权的单向流独立创建；输入要求连续，画面允许丢旧帧。
export class VmStreamSequence {
  private seq = 0;
  accept(seq: number, input = false): boolean {
    if (!validSequence(seq) || seq <= this.seq || (input && seq !== this.seq + 1)) return false;
    this.seq = seq; return true;
  }
}
export class VmFrameCache {
  private frames: ScreenFrame[] = [];
  constructor(private readonly capacity: 1 | 2 = 2) {}
  private sensitive = false;
  setSensitive(value: boolean): void { this.sensitive = value; this.frames = []; }
  push(frame: ScreenFrame): void {
    if (this.sensitive) return;
    const parsed = parseVmStreamFrame(frame, frame);
    if (parsed.type !== "screen-frame") return;
    if (this.frames.length && frame.seq <= this.frames[this.frames.length - 1].seq) return;
    this.frames.push(parsed); this.frames = this.frames.slice(-this.capacity);
  }
  snapshot(): ScreenFrame[] { return structuredClone(this.frames); }
}
