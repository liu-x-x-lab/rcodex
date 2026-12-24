/** Console 暂定契约；仅经过 Gateway，不包含 VM 地址或宿主路径。 */
export const COMPUTER_USE_STATUSES = [
  "created",
  "starting",
  "agent_running",
  "waiting_user",
  "user_control",
  "handoff_back",
  "completed",
  "failed",
  "expired",
  "stopped",
] as const
export type ComputerUseStatus = (typeof COMPUTER_USE_STATUSES)[number]
export type ComputerUseControl = "agent" | "user" | "none"
export type ComputerUseMode = "manual" | "direct" | "loop"
export interface ComputerUseCapabilities {
  available: boolean
  enabled?: boolean
  streamTransport?: "vnc" | "jpeg"
  vncAvailable?: boolean
  persistentProfile?: boolean
}
export interface ComputerUseLease {
  leaseId: string
  expiresAt: string
}
export interface ComputerUseSession {
  sessionId: string
  gatewaySessionId: string
  status: ComputerUseStatus
  control: ComputerUseControl
  mode?: ComputerUseMode
  incognito?: boolean
  prompt?: string
  reason?: string
  sensitiveInput: boolean
  expiresAt: string
}
export interface ComputerUseTakeoverSession extends ComputerUseSession {
  lease: ComputerUseLease
}
export type ComputerUseInput =
  | {
      type: "left_click" | "double_click" | "right_click"
      coordinate: [number, number]
    }
  | { type: "drag"; start: [number, number]; end: [number, number] }
  | {
      type: "scroll"
      direction: "up" | "down" | "left" | "right"
      amount: number
    }
  | { type: "type"; text: string }
  | { type: "keypress"; keys: string[] }
export interface ComputerUseInputEnvelope {
  type: "user-input"
  sessionId: string
  leaseId: string
  seq: number
  event: ComputerUseInput
}
export interface ComputerUseScreenFrame {
  type: "screen-frame"
  sessionId: string
  seq: number
  format: "jpeg" | "webp"
  width: number
  height: number
  dataBase64: string
}
export interface ComputerUseStateFrame {
  type: "screen-state"
  sessionId: string
  seq: number
  state: ComputerUseStatus
  control: ComputerUseControl
  sensitiveInput?: boolean
  reason?: string
}
export interface ComputerUseControlFrame {
  type: "control-event"
  sessionId: string
  seq: number
  event:
    | "input-ack"
    | "lease-revoked"
    | "lease-granted"
    | "credential_input_started"
    | "credential_input_finished"
  inputSeq?: number
}
export type ComputerUseFrame =
  ComputerUseScreenFrame | ComputerUseStateFrame | ComputerUseControlFrame
export const MAX_SCREEN_BYTES = 1024 * 1024
export const MAX_STREAM_MESSAGE_CHARS =
  Math.ceil(MAX_SCREEN_BYTES / 3) * 4 + 4096
export const MAX_INPUT_BYTES_PER_SECOND = 256 * 1024
export const MAX_PENDING_INPUTS = 1
export const COMPUTER_USE_KEYS = new Set([
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Space",
  "Control",
  "Alt",
  "Shift",
  "Meta",
  ..."abcdefghijklmnopqrstuvwxyz0123456789",
])
export function computerUseExpiry(value: string): number {
  return Date.parse(value)
}
export function isComputerUseStatus(
  value: unknown
): value is ComputerUseStatus {
  return COMPUTER_USE_STATUSES.some((status) => status === value)
}
export function isTerminalComputerUseStatus(
  status: ComputerUseStatus
): boolean {
  return ["completed", "failed", "expired", "stopped"].includes(status)
}
export function isComputerUseAvailable(
  value: ComputerUseCapabilities | null
): boolean {
  return value?.available === true && value.enabled !== false
}
export function parseComputerUseFrame(
  raw: unknown,
  sessionId: string
): ComputerUseFrame | null {
  if (typeof raw !== "string" || raw.length > MAX_STREAM_MESSAGE_CHARS)
    return null
  let value: Record<string, unknown>
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (
    !value ||
    typeof value !== "object" ||
    value.sessionId !== sessionId ||
    !Number.isSafeInteger(value.seq) ||
    (value.seq as number) < 1
  )
    return null
  const { seq } = value as { seq: number }
  if (value.type === "screen-frame") {
    const { width, height, dataBase64, format } = value
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      (width as number) < 1 ||
      (height as number) < 1 ||
      (width as number) > 1920 ||
      (height as number) > 1200 ||
      (format !== "jpeg" && format !== "webp") ||
      typeof dataBase64 !== "string" ||
      !dataBase64.length ||
      dataBase64.length > Math.ceil(MAX_SCREEN_BYTES / 3) * 4 ||
      dataBase64.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64)
    )
      return null
    const bytes =
      (dataBase64.length / 4) * 3 -
      (dataBase64.endsWith("==") ? 2 : dataBase64.endsWith("=") ? 1 : 0)
    if (bytes > MAX_SCREEN_BYTES) return null
    return {
      type: "screen-frame",
      sessionId,
      seq,
      width: width as number,
      height: height as number,
      format,
      dataBase64,
    }
  }
  if (
    value.type === "screen-state" &&
    isComputerUseStatus(value.state) &&
    value.control ===
      (value.state === "agent_running"
        ? "agent"
        : value.state === "user_control"
          ? "user"
          : "none") &&
    (value.reason === undefined ||
      (typeof value.reason === "string" && value.reason.length <= 500))
  ) {
    return {
      type: "screen-state",
      sessionId,
      seq,
      state: value.state,
      control: value.control as ComputerUseControl,
      sensitiveInput: value.sensitiveInput === true,
      reason: value.reason as string | undefined,
    }
  }
  if (
    value.type === "control-event" &&
    [
      "lease-revoked",
      "lease-granted",
      "credential_input_started",
      "credential_input_finished",
    ].includes(value.event as string)
  ) {
    return {
      type: "control-event",
      sessionId,
      seq,
      event: value.event as ComputerUseControlFrame["event"],
    }
  }
  if (
    value.type === "control-event" &&
    value.event === "input-ack" &&
    Number.isSafeInteger(value.inputSeq) &&
    (value.inputSeq as number) > 0
  ) {
    return {
      type: "control-event",
      sessionId,
      seq,
      event: "input-ack",
      inputSeq: value.inputSeq as number,
    }
  }
  return null
}
export function isValidComputerUseInput(
  event: ComputerUseInput,
  width: number,
  height: number
): boolean {
  const coordinate = (p: [number, number]) =>
    Array.isArray(p) &&
    p.length === 2 &&
    p.every(Number.isInteger) &&
    p[0] >= 0 &&
    p[1] >= 0 &&
    p[0] < width &&
    p[1] < height
  switch (event.type) {
    case "left_click":
    case "double_click":
    case "right_click":
      return coordinate(event.coordinate)
    case "drag":
      return coordinate(event.start) && coordinate(event.end)
    case "scroll":
      return (
        ["up", "down", "left", "right"].includes(event.direction) &&
        Number.isInteger(event.amount) &&
        event.amount >= 1 &&
        event.amount <= 20
      )
    case "type":
      return (
        typeof event.text === "string" &&
        event.text.length > 0 &&
        event.text.length <= 4096
      )
    case "keypress":
      return (
        Array.isArray(event.keys) &&
        event.keys.length > 0 &&
        event.keys.length <= 8 &&
        new Set(event.keys).size === event.keys.length &&
        event.keys.every((key) => COMPUTER_USE_KEYS.has(key)) &&
        event.keys.filter(
          (key) => !["Control", "Alt", "Shift", "Meta"].includes(key)
        ).length === 1
      )
    default:
      return false
  }
}
/** 画布自身保持比例，拒绝画面外的点，避免无意点击屏幕边缘。 */
export function computerUseCoordinate(
  x: number,
  y: number,
  rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
  width: number,
  height: number
): [number, number] | null {
  if (
    ![x, y, rect.left, rect.top, rect.width, rect.height, width, height].every(
      Number.isFinite
    ) ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    width <= 0 ||
    height <= 0
  )
    return null
  const px = (x - rect.left) / rect.width,
    py = (y - rect.top) / rect.height
  return px >= 0 && py >= 0 && px < 1 && py < 1
    ? [Math.floor(px * width), Math.floor(py * height)]
    : null
}
