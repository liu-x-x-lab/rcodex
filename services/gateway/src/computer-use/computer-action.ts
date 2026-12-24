import { ComputerUseError } from "./computer-use-errors.js";
export type Point = [number, number];
export type ComputerAction =
  | { type: "screenshot" }
  | { type: "zoom"; region: [number, number, number, number] }
  | { type: "left_click" | "double_click" | "right_click"; coordinate: Point }
  | { type: "drag"; start: Point; end: Point }
  | { type: "scroll"; direction: "up" | "down" | "left" | "right"; amount: number }
  | { type: "type"; text: string }
  | { type: "keypress"; keys: string[] }
  | { type: "wait"; milliseconds: number };
export interface DisplaySize { width: number; height: number }
export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function exactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}
export function validComputerId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/.test(value);
}
export function validSequence(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}
export function validDisplay(d: DisplaySize): boolean {
  return Number.isInteger(d.width) && Number.isInteger(d.height)
    && d.width > 0 && d.height > 0 && d.width <= 1920 && d.height <= 1200;
}
const keys = new Set(["Enter", "Tab", "Escape", "Backspace", "Delete", "Space", "ArrowUp",
  "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown",
  ..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("")]);
const modifiers = new Set(["Control", "Alt", "Shift", "Meta"]);
export function parseComputerAction(value: unknown, display: DisplaySize): ComputerAction {
  const reject = (): never => { throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED"); };
  if (!record(value) || !validDisplay(display)) return reject();
  const point = (v: unknown): v is Point => Array.isArray(v) && v.length === 2
    && v.every(Number.isInteger) && v[0] >= 0 && v[0] < display.width && v[1] >= 0 && v[1] < display.height;
  let fields: string[];
  switch (value.type) {
    case "screenshot": fields = []; break;
    case "left_click": case "double_click": case "right_click":
      if (!point(value.coordinate)) return reject(); fields = ["coordinate"]; break;
    case "drag":
      if (!point(value.start) || !point(value.end)) return reject(); fields = ["start", "end"]; break;
    case "zoom": {
      const r = value.region;
      if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isInteger)
        || !point(r.slice(0, 2)) || r[2] <= 0 || r[3] <= 0
        || r[0] + r[2] > display.width || r[1] + r[3] > display.height) return reject();
      fields = ["region"]; break;
    }
    case "scroll":
      if (!["up", "down", "left", "right"].includes(String(value.direction))
        || !Number.isInteger(value.amount) || Number(value.amount) < 1 || Number(value.amount) > 20) return reject();
      fields = ["direction", "amount"]; break;
    case "type":
      if (typeof value.text !== "string" || value.text.length > 4096) return reject();
      fields = ["text"]; break;
    case "keypress": {
      const k = value.keys;
      if (!Array.isArray(k) || k.length < 1 || k.length > 8 || new Set(k).size !== k.length
        || !k.every(v => typeof v === "string" && (keys.has(v) || modifiers.has(v)))
        || k.filter(v => !modifiers.has(v)).length !== 1) return reject();
      fields = ["keys"]; break;
    }
    case "wait":
      if (!Number.isInteger(value.milliseconds) || Number(value.milliseconds) < 50 || Number(value.milliseconds) > 10000) return reject();
      fields = ["milliseconds"]; break;
    default: return reject();
  }
  if (!exactKeys(value, ["type", ...fields])) return reject();
  // 返回隔离副本，调用者修改原始请求不会改变已校验的动作。
  return structuredClone(value) as ComputerAction;
}
export function parseComputerActionBatch(value: unknown, display: DisplaySize): ComputerAction[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 5)
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  return value.map(v => parseComputerAction(v, display));
}
