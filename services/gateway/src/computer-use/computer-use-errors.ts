export const COMPUTER_USE_ERROR_CODES = [
  "COMPUTER_USE_UNAVAILABLE", "COMPUTER_USE_BUSY", "COMPUTER_USE_NOT_FOUND",
  "COMPUTER_USE_CONTROL_REQUIRED", "COMPUTER_USE_LEASE_INVALID",
  "COMPUTER_USE_SENSITIVE_INPUT_BLOCKED", "COMPUTER_USE_VM_FAILED",
] as const;
export type ComputerUseErrorCode = typeof COMPUTER_USE_ERROR_CODES[number];
export class ComputerUseError extends Error {
  constructor(readonly code: ComputerUseErrorCode) { super(code); this.name = "ComputerUseError"; }
}
// 绝不把底层错误 cause、动作文本或截图传给客户端。
export function computerUseErrorResponse(error: unknown) {
  const code = error instanceof ComputerUseError ? error.code : "COMPUTER_USE_VM_FAILED";
  const status = code === "COMPUTER_USE_NOT_FOUND" ? 404
    : code === "COMPUTER_USE_UNAVAILABLE" ? 503
    : code === "COMPUTER_USE_BUSY" ? 429
    : code === "COMPUTER_USE_VM_FAILED" ? 502 : 409;
  return { status, headers: { "Cache-Control": "no-store" }, body: { error: code } };
}
export function invalidControl(): never { throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED"); }
