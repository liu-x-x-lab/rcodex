import { redactMemorySecrets } from "../gateway-memory-validation.js";
import { parseComputerActionBatch, record, type ComputerAction, type DisplaySize } from "./computer-action.js";
import { ComputerUseError } from "./computer-use-errors.js";
import type { HumanInputRisk } from "./computer-use-session.js";
import type { ScreenFrame } from "../vm/vm-stream-protocol.js";
export const MAX_COMPLETION_SUMMARY_CHARS = 2000;
export function sanitizeCompletionSummary(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = redactMemorySecrets(raw.replace(/\0/g, ""))
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, MAX_COMPLETION_SUMMARY_CHARS);
}
export interface ComputerActionHistoryEntry { turn: number; action: ComputerAction }
export interface ComputerModelInput {
  prompt: string; frame: ScreenFrame; providerId: string; model: string; turn: number;
  recentActions?: ComputerActionHistoryEntry[];
}
export interface ComputerModel { complete(input: ComputerModelInput, signal: AbortSignal): Promise<unknown> }
export type ComputerDecision = { kind: "actions"; actions: ComputerAction[] }
  | { kind: "human"; risk: HumanInputRisk } | { kind: "completed"; summary?: string };

const HARMLESS_DECISION_META_KEYS = new Set(["thought", "reasoning", "explanation", "summary", "note"]);

function onlyAllowedDecisionKeys(raw: Record<string, unknown>, requiredKeys: string[], allowTypeActions = false): boolean {
  for (const key of Object.keys(raw)) {
    if (requiredKeys.includes(key)) continue;
    if (allowTypeActions && key === "type" && raw.type === "actions") continue;
    if (HARMLESS_DECISION_META_KEYS.has(key) && typeof raw[key] === "string") continue;
    return false;
  }
  return requiredKeys.every(k => Object.hasOwn(raw, k));
}

export function parseComputerDecision(raw: unknown, display: DisplaySize): ComputerDecision {
  const fail = (reason: string): never => {
    console.warn("[computer-use-adapter] invalid_decision", {
      reason,
      shape: record(raw) ? Object.keys(raw).slice(0, 8) : typeof raw,
    });
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  };
  if (!record(raw) || JSON.stringify(raw).length > 64 * 1024) return fail("oversized_or_non_object");
  if (raw.type === "completed" && onlyAllowedDecisionKeys(raw, ["type"])) {
    const summary = sanitizeCompletionSummary(raw.summary);
    return { kind: "completed", ...(summary ? { summary } : {}) };
  }
  if (raw.type === "human_input" && onlyAllowedDecisionKeys(raw, ["type", "risk"])
    && ["login", "mfa", "captcha", "payment", "download"].includes(String(raw.risk))) return { kind: "human", risk: raw.risk as HumanInputRisk };
  if (Array.isArray(raw.actions) && onlyAllowedDecisionKeys(raw, ["actions"], true))
    return { kind: "actions", actions: parseComputerActionBatch(raw.actions, display) };
  // 各厂商仅在边界转换为白名单动作，原始工具调用不能穿透到VM Runtime。
  let action: Record<string, unknown> | undefined;
  if (raw.type === "computer_call" && record(raw.action)) {
    const native = raw.action;
    switch (native.type) {
      case "click": action = { type: native.button === "right" ? "right_click" : "left_click", coordinate: [native.x, native.y] }; break;
      case "double_click": action = { type: "double_click", coordinate: [native.x, native.y] }; break;
      case "type": action = { type: "type", text: native.text }; break;
      case "keypress": action = { type: "keypress", keys: native.keys }; break;
      default: return fail("unsupported_computer_call");
    }
  } else if (raw.type === "tool_use" && record(raw.input)) {
    const { action: type, ...fields } = raw.input; action = { type, ...fields };
  } else if (record(raw.functionCall) && raw.functionCall.name === "computer_action" && record(raw.functionCall.args)) action = raw.functionCall.args;
  if (!action) return fail("unrecognized_decision");
  return { kind: "actions", actions: parseComputerActionBatch([action], display) };
}
export class ComputerUseProviderAdapter {
  constructor(private readonly provider: ComputerModel, private readonly display: DisplaySize) {}
  async next(input: ComputerModelInput, signal: AbortSignal): Promise<ComputerDecision> {
    try { return parseComputerDecision(await this.provider.complete(input, signal), this.display); }
    catch (error) {
      if (error instanceof ComputerUseError) {
        console.warn("[computer-use-adapter] model_turn_rejected", {
          providerId: input.providerId,
          model: input.model,
          turn: input.turn,
          code: error.code,
        });
        throw error;
      }
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
  }
}
