import { exactKeys, record, validComputerId, validSequence, parseComputerAction, type ComputerAction, type DisplaySize } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
export const VM_AGENT_VERSION = 1;
export const VM_AGENT_MAX_MESSAGE_BYTES = 2 * 1024 * 1024;
export type VmAgentRequest = { version: 1; sessionId: string; seq: number; token: string;
  operation: "health" | "action"; action?: ComputerAction };
export function parseVmAgentRequest(raw: unknown, display: DisplaySize): VmAgentRequest {
  if (!record(raw) || raw.version !== 1 || !validComputerId(raw.sessionId) || !validSequence(raw.seq)
    || typeof raw.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(raw.token)
    || !["health", "action"].includes(String(raw.operation))
    || !exactKeys(raw, raw.operation === "health" ? ["version", "sessionId", "seq", "token", "operation"]
      : ["version", "sessionId", "seq", "token", "operation", "action"]))
    throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  return { version: 1, sessionId: raw.sessionId, seq: raw.seq, token: raw.token, operation: raw.operation as "health" | "action",
    ...(raw.operation === "action" ? { action: parseComputerAction(raw.action, display) } : {}) };
}
